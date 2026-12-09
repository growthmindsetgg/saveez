"use client";

import Link from "next/link";
import { LaunchingSoon } from "@/components/app/launching-soon";
import { AmountInput } from "@/components/app/amount-input";
import { AssetSelect } from "@/components/asset-select";
import { GeoNotice } from "@/components/geo-notice";
import { CollateralBasket, RepayUnlockOffer, type Tab } from "@/components/collateral-basket";
import { ConnectButton } from "@/components/wallet/connect-button";
import { useSearchParams } from "next/navigation";
import { Suspense, useId, useState, type ReactNode } from "react";
import { useViewer } from "@/components/providers";
import { useAccountState } from "@/lib/useAccount";
import { Badge, Button, Card, Field, FillAmount, LabelTip, Notice, PageHeader, ReviewPanel, Select, TxStatus, type ReviewItem } from "@/components/ui";
import { cardActionClass } from "@/components/styles";
import { EMERGENCY_SLIPPAGE_BPS, MIN_EMERGENCY_SLIPPAGE_BPS, emergencyRuleCall, emergencySlippageError, withdrawCall } from "@/lib/actions";
import { ADDR, ASSETS, BORROWABLE, CASH, SIP_FEE_BPS, assetByToken, feeLabel } from "@/lib/contracts";
import { amountProblem, fmtAsset, fmtHealth, fmtPct, fmtUsdc, parseAmount } from "@/lib/format";
import { PortfolioReadNotice } from "@/components/portfolio-read-notice";
import { IS_TESTNET, NETWORK_NAME } from "@/lib/network";
import { cancelOrdersCalls, holdingOf, reservedBlock } from "@/lib/sell";
import { ReservedHint } from "@/components/app/reserved-hint";
import { healthOf, summarize } from "@/lib/basket";
import { needsRepayToUnlock, repayAllApproval, repayAllPlan, repayAndUnlockCalls } from "@/lib/borrow-legs";
import { vaultBatch } from "@/lib/batch";
import { portfolioReady } from "@/lib/portfolio-ready";
import { useBorrowBasket } from "@/lib/useBorrowBasket";
import { usePortfolio, type Portfolio } from "@/lib/usePortfolio";
import { useSellState } from "@/lib/useSellState";
import { useTx, type Call } from "@/lib/useTx";
import { withdrawLimit } from "@/lib/withdraw-limit";

/** Gas line for the Network row. */
const GAS_NOTE = IS_TESTNET ? "Gas paid in test ETH" : "Gas paid in ETH";
/** One name and one tip for the price guard everywhere (audit SL-2). */
const PRICE_DROP_TIP = "The most below the reference price you accept. If the exchange pays less, nothing happens.";
/** A salary share in percent: 1 to 3 digits, up to 2 decimals (audit B-05). */
const SHARE_RE = /^\d{1,3}(\.\d{1,2})?$/;
const ALL_TOKENS = ASSETS.map((a) => a.token);

/** A token amount as plain text for an input (no thousands commas, every decimal kept). */
const tokenInput = (v: bigint, decimals: number) => fmtAsset(v, decimals, decimals).replace(/,/g, "");

type Sell = ReturnType<typeof useSellState>;
type BasketState = ReturnType<typeof useBorrowBasket>;

/** Reads ?tab=repay or ?tab=collateral so links can open the panel on that action. */
function BasketFromUrl({ p, head, b, sell }: { p: Portfolio; head: ReactNode; b: BasketState; sell: Sell }) {
  const q = useSearchParams().get("tab");
  const tab: Tab = q === "repay" ? "repay" : q === "collateral" || q === "lock" ? "lock" : "borrow";
  return <CollateralBasket key={tab} p={p} head={head} initialTab={tab} b={b} sell={sell} />;
}

function BorrowPageInner() {
  const personal = useAccountState().mode === "personal";
  const viewer = useViewer();
  const p = usePortfolio(viewer.address);
  const b = useBorrowBasket(p);

  // Open sell orders: what they hold is not available to take out or lock (lib/sell.ts holdingOf).
  const sell = useSellState(viewer.address, p.vault, ALL_TOKENS);
  const now = b.now;
  // One transaction hook per card that sends (audit IN-2), so each status shows next to its own button.
  const withdrawTx = useTx();
  const ruleTx = useTx();
  const anyBusy = withdrawTx.state.busy || ruleTx.state.busy;
  const me = viewer.address;
  const shareId = useId();
  const [symbol, setSymbol] = useState(ASSETS[0].symbol);
  const [ruleChoiceSymbol, setRuleSymbol] = useState<string | undefined>(undefined);
  const [withdrawAmt, setWithdrawAmt] = useState("");
  const [share, setShare] = useState("50");
  const [threshold, setThreshold] = useState("1.5");
  // Payroll v2: how far below a fresh oracle price the emergency buy may fill (0.5% to 10%, default 1%;
  // below 0.5% the contract refuses the rule, delta audit D-C-06).
  const [ruleSlippage, setRuleSlippage] = useState(String(EMERGENCY_SLIPPAGE_BPS / 100));

  // usePortfolio's per-asset flags (one source of truth): withdrawing one asset never waits for another
  // asset's read or for any price (red audit R2-A04, R2-B01).
  const pos = b.positions.find((x) => x.asset.symbol === symbol) ?? b.positions[0];
  const posRead = b.exit.get(pos.asset.token);
  const ready = b.exit.settled && posRead.balancesKnown && posRead.loanKnown;
  const asset = pos.asset;
  const vault = p.vault;
  const totalHeld = pos.idle + pos.collateral;
  const withdraw = parseAmount(withdrawAmt, asset.decimals);
  // Red audit R2-A03: "0,5" is refused with a reason, never read as 0 or 5.
  const withdrawIssue = amountProblem(withdrawAmt, asset.decimals);
  // Audit B-01: the real amount that can come out with the loan open (EmployeeVault._checkCap), with a margin.
  const limit = withdrawLimit({ idle: pos.idle, collateral: pos.collateral, debt: pos.debt, fee: pos.fee, maxDebt: pos.maxDebt, capBps: p.borrowCapBps });
  const overHeld = withdraw > totalHeld;
  const overLimit = !overHeld && withdraw > limit.withdrawable;
  // The exchange model: free vault stock held by open vault orders is not available to take out. Free stock
  // comes out before locked stock, so with any order holding tokens the most is Available itself. Orders not
  // read yet hold nothing here (taking assets out is an exit: a failed read never blocks it).
  const vaultHolding = ready && sell.known ? holdingOf(sell.orders, asset.token, "vault", pos.idle, now) : undefined;
  const reserved = vaultHolding?.reserved ?? 0n;
  const maxOut = vaultHolding && reserved > 0n && vaultHolding.available < limit.withdrawable ? vaultHolding.available : limit.withdrawable;
  const block = vaultHolding && withdraw > 0n && !overHeld && !overLimit ? reservedBlock(withdraw, vaultHolding, sell.orders, asset.token, "vault", now, asset.symbol, asset.decimals) : undefined;
  // This asset's market price is refused (paused or stale) while its loan is open: locked stock cannot come out on its
  // own (the health check needs that price), so offer one step that repays this loan and unlocks it (lib/borrow-legs.ts).
  const repayUnlock = ready && needsRepayToUnlock(pos, limit.limitUnknown);
  const repayUnlockPlan = repayUnlock ? repayAllPlan([pos], now) : undefined;

  // ---- emergency rule: defaults to the weakest loan (docs/BORROW-BASKET.md 2.7)
  const sum = summarize(b.basket.legs, p.borrowCapBps);
  const weakestPos = sum.weakestIndex !== undefined ? b.basket.positions[sum.weakestIndex] : undefined;
  const rule = p.emergencyRule;
  const ruleAsset = assetByToken(rule?.asset);
  const ruleSymbol = ruleChoiceSymbol ?? ruleAsset?.symbol ?? weakestPos?.asset.symbol ?? BORROWABLE[0].symbol;
  const ruleChoice = BORROWABLE.find((a) => a.symbol === ruleSymbol) ?? BORROWABLE[0];
  const ruleToken = ruleChoice.token;
  const shareOk = SHARE_RE.test(share.trim());
  const ruleBps = shareOk ? Math.round(Number(share.trim()) * 100) : NaN;
  const shareValid = shareOk && Number.isInteger(ruleBps) && ruleBps > 0 && ruleBps <= 10000;
  const slippageBps = /^\d{0,2}(\.\d{0,2})?$/.test(ruleSlippage.trim()) && ruleSlippage.trim() !== "" ? Math.round(Number(ruleSlippage) * 100) : -1;
  const slippageError = emergencySlippageError(slippageBps);
  const slippageOk = !slippageError;
  const legHealth = b.basket.positions.map((x, i) => ({ x, h: healthOf(b.basket.legs[i]), status: b.basket.status[i] })).filter((l) => l.x.debt > 0n);
  // The rule protects one stock (Payroll.EmergencyRule.stock): nudge when it is no longer the weakest loan.
  const ruleNotWeakest = rule && ruleAsset && weakestPos && weakestPos.asset.token.toLowerCase() !== ruleAsset.token.toLowerCase() && legHealth.length > 1;

  async function doWithdraw() {
    if (!vault || !me) return;
    const ok = await withdrawTx.run([withdrawCall(vault, asset, withdraw, me)], `${asset.symbol} sent to your wallet.`);
    if (ok) setWithdrawAmt("");
  }

  /** "Cancel the order to free it": one tap, an exit. The typed amount stays, so it fits once done. */
  const freeByCancelling = (ids: bigint[]) =>
    void withdrawTx.run(cancelOrdersCalls(ids, sell.orders, sell.allowanceOf), ids.length === 1 ? "Order cancelled. Its tokens are available again." : `${ids.length} orders cancelled. Their tokens are available again.`);

  async function doRepayUnlock() {
    if (!vault || !repayUnlock) return;
    const { approve, calls } = repayAndUnlockCalls(vault, pos, now);
    const steps: Call[] = [...(await withdrawTx.withApproval(ADDR.usdc, vault, approve, `Allow your vault to take the ${CASH.symbol}`)), ...calls];
    if (await withdrawTx.run(vaultBatch(vault, steps, `Repay your ${asset.symbol} loan and unlock`), `${asset.symbol} loan repaid. All your ${asset.symbol} is free: you can withdraw it now.`))
      setWithdrawAmt("");
  }

  const saveRule = (off: boolean, stock = ruleToken) =>
    ruleTx.run(
      [emergencyRuleCall(off ? null : { stock, bps: ruleBps, thresholdWad: BigInt(Math.round(Number(threshold) * 100)) * 10n ** 16n, slippageBps })],
      off ? "Emergency rule turned off." : "Emergency rule saved.",
    );
  const switchRule = () =>
    rule &&
    weakestPos &&
    ruleTx.run([emergencyRuleCall({ stock: weakestPos.asset.token, bps: Number(rule.bps), thresholdWad: rule.threshold, slippageBps: rule.slippageBps })], `The rule now protects your ${weakestPos.asset.symbol} loan.`);

  const connectReason = !viewer.canAct ? (me ? "Connect your own wallet" : "Connect a wallet") : anyBusy ? "Waiting for your wallet…" : undefined;

  // Withdrawing is an exit: never gated by the attestation, the country check or a paused price.
  const withdrawReason =
    connectReason ??
    (!vault
      ? "No vault yet"
      : !ready
        ? b.exit.settled
          ? `Could not read your ${pos.asset.symbol} balance`
          : "Loading your balances…"
        : withdrawIssue
          ? "Fix the amount"
          : withdraw <= 0n
          ? "Enter an amount"
          : overHeld
            ? "More than you hold"
            : overLimit
              ? "More than your loan allows"
              : block
                ? "More than is available"
                : undefined);
  // Judged on what is expected to be owed (never on the upper bound allowed for a fee that could not be read).
  const walletKnown = portfolioReady(p) || p.walletUsdc > 0n;
  const repayUnlockReason =
    connectReason ??
    (!vault ? "No vault yet" : repayUnlockPlan && walletKnown && repayAllApproval(repayUnlockPlan.owed) > p.walletUsdc ? `Not enough ${CASH.symbol} in your wallet` : undefined);
  const fromHint = limit.limitedByLoan
    ? `${fmtAsset(pos.idle, asset.decimals)} free, ${fmtAsset(limit.unlockable, asset.decimals)} can be unlocked, ${fmtAsset(limit.stays, asset.decimals)} stays locked for your loan`
    : `${fmtAsset(pos.idle, asset.decimals)} free, ${fmtAsset(pos.collateral, asset.decimals)} locked`;
  const heldHint = reserved > 0n ? `. ${fmtAsset(reserved, asset.decimals)} is held by your open orders` : "";
  const withdrawItems: ReviewItem[] = [
    { label: "You withdraw", value: withdraw > 0n ? `${fmtAsset(withdraw, asset.decimals)} ${asset.symbol}` : "-", emphasis: true },
    { label: "From", value: "Your vault", hint: fromHint + heldHint },
    ...(pos.debt > 0n
      ? [
          {
            label: `Loan against ${asset.symbol}`,
            value: `$${fmtUsdc(pos.debt)}, health ${fmtHealth(pos.health)}`,
            hint: limit.limitUnknown
              ? `Locked ${asset.symbol} comes out once this loan is repaid.`
              : `You can take out up to ${fmtAsset(maxOut, asset.decimals)} ${asset.symbol} now.${maxOut < limit.withdrawable ? " Your open orders hold the rest of the free stock." : ""} Repay first to take everything.`,
          },
        ]
      : []),
    { label: "Goes to", value: "Your wallet" },
    { label: "Fee", value: "None" },
    { label: "Network", value: NETWORK_NAME, hint: GAS_NOTE },
  ];

  // The emergency rule (opt in): the price guard error in this page's words (audit SL-2).
  const slippageHint = slippageError
    ? slippageBps >= 0 && slippageBps < MIN_EMERGENCY_SLIPPAGE_BPS
      ? "Use at least 0.5%, or the buy could never go through."
      : "Choose 0.5% to 10%."
    : undefined;
  const ruleReason = connectReason ?? (!shareValid ? "Enter a salary share of 1 to 100%" : !slippageOk ? "Fix the max price drop" : undefined);
  const ruleItems: ReviewItem[] = [
    { label: "Protects", value: `Your loan against ${ruleChoice.symbol}` },
    { label: "Starts when", value: `Its health is ${Number(threshold).toFixed(2)} or lower` },
    {
      label: "Share of salary",
      value: shareValid ? `At least ${fmtPct(ruleBps)} of your next salary` : "-",
      hint: `Buys more ${ruleChoice.symbol}, locked as collateral. If your payday stock share is larger, all of it goes here.`,
    },
    { label: "Max price drop", value: slippageOk ? fmtPct(slippageBps) : "-", tip: PRICE_DROP_TIP },
    // A short label so the value column keeps its room on a phone (red audit R2-B13); the detail is in the tip.
    { label: "No fresh price", value: `Paid in ${CASH.symbol}`, tip: "If the price is old, paused or too far off, the rule cannot buy, and you get that share in cash instead." },
    {
      label: "Fee",
      value: SIP_FEE_BPS > 0n ? `${feeLabel(SIP_FEE_BPS)} of that share` : "None",
      hint: SIP_FEE_BPS > 0n ? "Only when you claim with your every-payday plan, the same as its other buys. None on a one-time choice at claim." : undefined,
    },
  ];

  const head = (
    <div>
      {/* PageHeader like every other app page (audit BR-2). */}
      <PageHeader
        title="Borrow"
        lead={`Borrow ${CASH.symbol} against your stocks instead of selling them.`}
        aside={
          <>
            <Badge>Variable rate</Badge>
            <Link href="/risk" className={cardActionClass}>
              See the risks
            </Link>
          </>
        }
      />
      <div className="mt-4">
        <GeoNotice />
        {me && (
          <div className="mt-3">
            <PortfolioReadNotice p={p} networkName={NETWORK_NAME} />
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* While a returning wallet reconnects, no "connect a wallet" flash (viewer.connecting). */}
      {!me && viewer.connecting && (
        <>
          {head}
          <div aria-hidden className="skeleton h-[420px] rounded-lg" />
        </>
      )}
      {!me && !viewer.connecting && (
        <>
          {head}
          <Notice>
            <span className="flex flex-wrap items-center justify-between gap-3">
              <span>Connect a wallet to borrow.</span>
              <ConnectButton size="sm" />
            </span>
          </Notice>
        </>
      )}

      {me && (
        <Suspense fallback={<CollateralBasket p={p} head={head} b={b} sell={sell} />}>
          <BasketFromUrl p={p} head={head} b={b} sell={sell} />
        </Suspense>
      )}

      {/* Only with a wallet (audit BR-3): nothing here a visitor could use. */}
      {me && (
        <div className="grid items-start gap-4 sm:gap-6 lg:grid-cols-2">
          <Card title="Take assets out" tip="Sends assets from your vault to your wallet. Free stock comes out first; locked stock only as far as your loan allows.">
            <AssetSelect
              label="Asset"
              assets={p.positions.map((x) => x.asset)}
              value={symbol}
              onChange={(v) => {
                setSymbol(v);
                setWithdrawAmt("");
              }}
              detail={(a) => {
                const debt = p.positions.find((x) => x.asset.symbol === a.symbol)?.debt ?? 0n;
                return debt > 0n ? <span className="text-warn">Loan ${fmtUsdc(debt)}</span> : null;
              }}
            />
            <div className="mt-5 grid gap-4">
              <AmountInput
                label="Amount to withdraw"
                unit={asset.symbol}
                quick={[]}
                value={withdrawAmt}
                onChange={setWithdrawAmt}
                invalid={overHeld || overLimit || !!withdrawIssue}
                hint={
                  withdrawIssue ? (
                    <span className="font-medium text-danger">{withdrawIssue}</span>
                  ) : overHeld ? (
                    <span className="font-medium text-danger">That is more than your vault holds.</span>
                  ) : overLimit ? (
                    <span className="font-medium text-danger">
                      {/* The smaller of the loan limit and Available (open orders hold the rest of the free stock). */}
                      {limit.limitUnknown
                        ? `With your ${asset.symbol} loan open and its price not available, only free ${asset.symbol} can come out (${fmtAsset(maxOut, asset.decimals)}). Repay the loan in full to take everything.`
                        : `With your loan open you can take out up to ${fmtAsset(maxOut, asset.decimals)} ${asset.symbol}. Repay some first to take more.`}
                      {reserved > 0n ? ` ${fmtAsset(reserved, asset.decimals)} ${asset.symbol} is held by your open orders.` : ""}
                    </span>
                  ) : block ? (
                    <ReservedHint block={block} onCancel={freeByCancelling} disabled={!viewer.canAct || anyBusy} />
                  ) : !ready ? (
                    b.exit.settled ? (
                      <span className="font-medium text-warn">
                        Could not read your {asset.symbol} balance just now.{" "}
                        <button type="button" className="hit underline underline-offset-4" onClick={b.exit.refetch}>
                          Try again
                        </button>
                      </span>
                    ) : (
                      "Loading your balances…"
                    )
                  ) : (
                    <>
                      {reserved > 0n ? "Available: " : limit.limitedByLoan ? "You can take out up to " : "In your vault: "}
                      <FillAmount onFill={() => setWithdrawAmt(tokenInput(maxOut, asset.decimals))} label={`Withdraw the most ${asset.symbol} you can`}>
                        {fmtAsset(maxOut, asset.decimals)} {asset.symbol}
                      </FillAmount>
                      {reserved > 0n
                        ? `. ${fmtAsset(reserved, asset.decimals)} is held by your open orders.`
                        : limit.limitedByLoan
                          ? ` of ${fmtAsset(totalHeld, asset.decimals)}. The rest backs your loan.`
                          : ""}
                    </>
                  )
                }
              />
              {repayUnlock && repayUnlockPlan ? (
                <RepayUnlockOffer
                  pos={pos}
                  plan={repayUnlockPlan}
                  reason={repayUnlockReason}
                  onGo={doRepayUnlock}
                  network={{ label: "Network", value: NETWORK_NAME, hint: GAS_NOTE }}
                />
              ) : (
                limit.limitUnknown &&
                pos.collateral > 0n && (
                  <Notice tone="warn">
                    The price for {asset.symbol} is paused or not available right now, so locked {asset.symbol} can only come out once the {asset.symbol} loan is
                    repaid. Repay it in full to take everything, or wait for the price to return. Free {asset.symbol} can be withdrawn now.
                  </Notice>
                )
              )}
              <ReviewPanel title="Your withdrawal" items={withdrawItems} />
              <div>
                {/* Secondary, so the borrow panel keeps the one primary button on this page. */}
                <Button variant="secondary" size="lg" className="w-full" disabled={withdrawReason !== undefined} onClick={doWithdraw}>
                  {withdrawReason ?? `Withdraw ${fmtAsset(withdraw, asset.decimals)} ${asset.symbol}`}
                </Button>
                <TxStatus state={withdrawTx.state} />
              </div>
            </div>
          </Card>

          {!personal && (
            <Card
              title="Emergency rule"
              tip="Optional, and off until you save it. It acts only when you claim a salary and uses only that salary, never money already in your vault. Turn it off any time."
              badge={rule && ruleAsset ? <Badge tone={p.emergencyActive ? "warn" : "neutral"}>{p.emergencyActive ? "Active" : "Not triggered"}</Badge> : undefined}
            >
              {/* Two plain sentences visible, the details in the tips (audit BR-8). */}
              <p className="max-w-prose text-small text-ink-soft">
                <LabelTip
                  label="If one loan's health drops to your threshold, this share of your next salary buys more of that stock as collateral."
                  tip="If the price is old or too far off, you get the cash instead."
                />
              </p>
              {rule && ruleAsset && (
                <p className="mt-3 rounded-md bg-sunken px-3 py-2 text-caption text-ink-soft">
                  Now on: if your {ruleAsset.symbol} loan&apos;s health is {fmtHealth(rule.threshold)} or lower, at least {fmtPct(rule.bps)} of your next salary buys
                  more {ruleAsset.symbol}. Max price drop {fmtPct(rule.slippageBps)}.
                </p>
              )}
              {ruleNotWeakest && weakestPos && ruleAsset && (
                <div className="mt-3">
                  <Notice tone="warn">
                    <span className="flex flex-wrap items-center justify-between gap-3">
                      <span>
                        Your rule protects {ruleAsset.symbol}, but {weakestPos.asset.symbol} is now your weakest loan ({fmtHealth(sum.weakest)}). Switch the rule to{" "}
                        {weakestPos.asset.symbol}?
                      </span>
                      <Button variant="secondary" size="sm" disabled={!viewer.canAct || anyBusy} onClick={switchRule}>
                        Switch to {weakestPos.asset.symbol}
                      </Button>
                    </span>
                  </Notice>
                </div>
              )}
              {legHealth.length > 0 && (
                <ul className="mt-3 grid gap-1 text-caption tabular-nums text-muted" aria-label="Health of each loan">
                  {legHealth.map((l) => (
                    <li key={l.x.asset.symbol}>
                      {l.x.asset.symbol} loan: health {fmtHealth(l.h)}
                      {!l.status.usable ? " (price paused: the rule cannot buy now)" : l.status.stale ? " (price from the last market close)" : ""}
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-5 grid items-start gap-4 sm:grid-cols-2">
                <Select
                  label="Protect the loan on"
                  value={ruleSymbol}
                  onChange={setRuleSymbol}
                  options={BORROWABLE.map((a) => ({ value: a.symbol, label: weakestPos?.asset.symbol === a.symbol ? `${a.symbol} (weakest loan)` : a.symbol }))}
                />
                <Select
                  label="Health at or below"
                  value={threshold}
                  onChange={setThreshold}
                  options={[
                    { value: "1.25", label: "1.25 (late)" },
                    { value: "1.5", label: "1.50 (balanced)" },
                    { value: "2", label: "2.00 (early)" },
                  ]}
                />
                <Field
                  id={shareId}
                  label="Salary share"
                  inputMode="decimal"
                  autoComplete="off"
                  suffix="%"
                  value={share}
                  onChange={(e) => setShare(e.target.value)}
                  aria-invalid={!shareValid}
                  hint={!shareValid ? <span className="font-medium text-danger">Enter a share of 1 to 100%, for example 25 or 12.5.</span> : undefined}
                />
                <Field
                  label="Max price drop"
                  tip={`${PRICE_DROP_TIP} Choose 0.5% to 10%. If the price is too old (for example a stock on a weekend) or the market is further away, the buy is skipped and that share is paid to you in ${CASH.symbol} instead.`}
                  inputMode="decimal"
                  autoComplete="off"
                  suffix="%"
                  value={ruleSlippage}
                  onChange={(e) => setRuleSlippage(e.target.value)}
                  aria-invalid={!slippageOk}
                  hint={slippageHint ? <span className="font-medium text-danger">{slippageHint}</span> : undefined}
                />
              </div>
              <ReviewPanel title="Your rule" items={ruleItems} className="mt-5" />
              <div className="mt-4 flex flex-wrap gap-2">
                <Button variant="secondary" disabled={ruleReason !== undefined} onClick={() => saveRule(false)}>
                  {ruleReason ?? (rule ? "Save changes" : "Turn on the rule")}
                </Button>
                {/* Turning the rule off is an exit. */}
                {rule && (
                  <Button variant="secondary" disabled={!viewer.canAct || anyBusy} onClick={() => saveRule(true)}>
                    Turn off
                  </Button>
                )}
              </div>
              <TxStatus state={ruleTx.state} />
            </Card>
          )}
        </div>
      )}
    </>
  );
}

export default function BorrowPage() {
  if (BORROWABLE.length === 0) return <LaunchingSoon title="Borrow" what={`Borrow ${CASH.symbol} against your holdings instead of selling.`} />;
  return <BorrowPageInner />;
}
