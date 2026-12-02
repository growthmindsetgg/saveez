"use client";

import Link from "next/link";
import { LaunchingSoon } from "@/components/app/launching-soon";
import { AmountInput } from "@/components/app/amount-input";
import { AssetSelect } from "@/components/asset-select";
import { GeoNotice } from "@/components/geo-notice";
import { CollateralBasket, type Tab } from "@/components/collateral-basket";
import { useSearchParams } from "next/navigation";
import { Suspense, useState, type ReactNode } from "react";
import { useViewer } from "@/components/providers";
import { useAccountState } from "@/lib/useAccount";
import { Badge, Button, Card, Field, FillAmount, Notice, PageHeader, ReviewPanel, Select, TxStatus, type ReviewItem } from "@/components/ui";
import { vaultAbi } from "@/lib/abis";
import { EMERGENCY_SLIPPAGE_BPS, MIN_EMERGENCY_SLIPPAGE_BPS, emergencyRuleCall, emergencySlippageError } from "@/lib/actions";
import { ASSETS, BORROWABLE, CASH, SIP_FEE_BPS, assetByToken, feeLabel } from "@/lib/contracts";
import { fmtAsset, fmtHealth, fmtPct, fmtUsdc, parseAmount } from "@/lib/format";
import { IS_TESTNET, NETWORK_NAME } from "@/lib/network";
import { usePortfolio, type Portfolio } from "@/lib/usePortfolio";
import { useTx } from "@/lib/useTx";

/** Gas line for the Network row. */
const GAS_NOTE = IS_TESTNET ? "Gas paid in test ETH" : "Gas paid in ETH";
/** One name and one tip for the price guard everywhere (audit SL-2). */
const PRICE_DROP_TIP = "The most below the reference price you accept. If the exchange pays less, nothing happens.";

/** Reads ?tab=repay or ?tab=collateral so links can open the panel on that action. */
function BasketFromUrl({ p, head }: { p: Portfolio; head: ReactNode }) {
  const q = useSearchParams().get("tab");
  const tab: Tab = q === "repay" ? "repay" : q === "collateral" || q === "lock" ? "lock" : "borrow";
  return <CollateralBasket key={tab} p={p} head={head} initialTab={tab} />;
}

function BorrowPageInner() {
  const personal = useAccountState().mode === "personal";
  const viewer = useViewer();
  const p = usePortfolio(viewer.address);
  // One transaction hook per card that sends (audit IN-2), so each status shows next to its own button.
  const withdrawTx = useTx();
  const ruleTx = useTx();
  const anyBusy = withdrawTx.state.busy || ruleTx.state.busy;
  const me = viewer.address;
  const [symbol, setSymbol] = useState(ASSETS[0].symbol);
  const [ruleSymbol, setRuleSymbol] = useState(BORROWABLE[0].symbol);
  const [withdrawAmt, setWithdrawAmt] = useState("");
  const [share, setShare] = useState("50");
  const [threshold, setThreshold] = useState("1.5");
  // Payroll v2: how far below a fresh oracle price the emergency buy may fill (0.5% to 10%, default 1%;
  // below 0.5% the contract refuses the rule, delta audit D-C-06).
  const [ruleSlippage, setRuleSlippage] = useState(String(EMERGENCY_SLIPPAGE_BPS / 100));

  const pos = p.positions.find((x) => x.asset.symbol === symbol) ?? p.positions[0];
  const asset = pos.asset;
  const vault = p.vault;
  const totalHeld = pos.idle + pos.collateral;
  const withdraw = parseAmount(withdrawAmt, asset.decimals);
  const rule = p.emergencyRule;
  const ruleAsset = assetByToken(rule?.asset);
  const ruleChoice = BORROWABLE.find((a) => a.symbol === ruleSymbol) ?? BORROWABLE[0];
  const ruleToken = ruleChoice.token;
  const ruleBps = Math.round(Number(share || "0") * 100);
  const slippageBps = /^\d{0,2}(\.\d{0,2})?$/.test(ruleSlippage.trim()) && ruleSlippage.trim() !== "" ? Math.round(Number(ruleSlippage) * 100) : -1;
  const slippageError = emergencySlippageError(slippageBps);
  const slippageOk = !slippageError;

  async function doWithdraw() {
    if (!vault || !me) return;
    const ok = await withdrawTx.run(
      [{ label: `Withdraw ${asset.name} to your wallet`, address: vault, abi: vaultAbi, functionName: "withdraw", args: [asset.token, withdraw, me] }],
      `${asset.name} sent to your wallet.`,
    );
    if (ok) setWithdrawAmt("");
  }

  const saveRule = (off: boolean) =>
    ruleTx.run(
      [emergencyRuleCall(off ? null : { stock: ruleToken, bps: ruleBps, thresholdWad: BigInt(Math.round(Number(threshold) * 100)) * 10n ** 16n, slippageBps })],
      off ? "Emergency rule turned off." : "Emergency rule saved.",
    );

  const connectReason = !viewer.canAct ? (me ? "Connect your own wallet" : "Connect a wallet") : anyBusy ? "Waiting for your wallet…" : undefined;

  // Withdrawing is an exit: never gated by the attestation or the country check.
  const withdrawReason =
    connectReason ??
    (!vault ? "No vault yet" : withdraw === 0n ? "Enter an amount" : withdraw > totalHeld ? "More than you hold" : undefined);
  const withdrawItems: ReviewItem[] = [
    { label: "You withdraw", value: withdraw > 0n ? `${fmtAsset(withdraw, asset.decimals)} ${asset.symbol}` : "-", emphasis: true },
    { label: "From", value: "Your vault", hint: `${fmtAsset(pos.idle, asset.decimals)} free, ${fmtAsset(pos.collateral, asset.decimals)} locked` },
    ...(pos.debt > 0n
      ? [
          {
            label: `Loan against ${asset.name}`,
            value: `$${fmtUsdc(pos.debt)}, health ${fmtHealth(pos.health)}`,
            hint: "Locked stock comes out only as far as the loan allows. Repay first to take everything.",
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
  const ruleReason =
    connectReason ?? (ruleBps <= 0 || ruleBps > 10000 ? "Enter a salary share of 1 to 100%" : !slippageOk ? "Fix the max price drop" : undefined);
  const ruleItems: ReviewItem[] = [
    { label: "Protects", value: `Your loan against ${ruleChoice.name}` },
    { label: "Starts when", value: `Health is ${Number(threshold).toFixed(2)} or lower` },
    {
      label: "Share of salary",
      value: ruleBps > 0 && ruleBps <= 10000 ? `At least ${fmtPct(ruleBps)} of your next salary` : "-",
      hint: `Buys more ${ruleChoice.name}, locked as collateral. If your payday stock share is larger, all of it goes here.`,
    },
    { label: "Max price drop", value: slippageOk ? fmtPct(slippageBps) : "-", tip: PRICE_DROP_TIP },
    { label: "If the price is old or too far off", value: `You get that share in ${CASH.symbol}` },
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
            <Link href="/risk" className="hit text-small font-semibold text-ink underline underline-offset-4 transition-colors hover:text-brand-ink">
              See the risks
            </Link>
          </>
        }
      />
      <div className="mt-4">
        <GeoNotice />
      </div>
    </div>
  );

  return (
    <>
      {!me && (
        <>
          {head}
          <Notice>Connect a wallet to borrow.</Notice>
        </>
      )}

      {me && (
        <Suspense fallback={<CollateralBasket p={p} head={head} />}>
          <BasketFromUrl p={p} head={head} />
        </Suspense>
      )}

      {/* Only with a wallet (audit BR-3): nothing here a visitor could use. */}
      {me && (
        <div className="grid items-start gap-4 sm:gap-6 lg:grid-cols-2">
          <Card title="Take assets out" tip="Sends assets from your vault to your wallet. Locked assets are released only as far as your loan allows.">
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
                invalid={withdraw > totalHeld}
                hint={
                  withdraw > totalHeld ? (
                    <span className="font-medium text-danger">That is more than your vault holds.</span>
                  ) : (
                    <>
                      In your vault:{" "}
                      <FillAmount onFill={() => setWithdrawAmt(fmtAsset(totalHeld, asset.decimals, asset.decimals).replace(/,/g, ""))} label={`Withdraw all ${asset.name}`}>
                        {fmtAsset(totalHeld, asset.decimals)} {asset.symbol}
                      </FillAmount>
                    </>
                  )
                }
              />
              <ReviewPanel title="Your withdrawal" items={withdrawItems} />
              <div>
                {/* Ink, so the borrow panel keeps the one chartreuse button on this page. */}
                <Button variant="ink" size="lg" className="w-full" disabled={withdrawReason !== undefined} onClick={doWithdraw}>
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
                If your loan health drops to your threshold, this share of your next salary buys more collateral. If the price is old or too far off, you get the
                cash instead.
              </p>
              {rule && ruleAsset && (
                <p className="mt-3 rounded-md bg-sunken px-3 py-2 text-caption text-ink-soft">
                  Now on: if {ruleAsset.name} health is {fmtHealth(rule.threshold)} or lower, at least {fmtPct(rule.bps)} of your next salary buys more {ruleAsset.name}.
                  Max price drop {fmtPct(rule.slippageBps)}.
                </p>
              )}
              <div className="mt-5 grid items-start gap-4 sm:grid-cols-2">
                <Select
                  label="Protect the loan on"
                  value={ruleSymbol}
                  onChange={setRuleSymbol}
                  options={BORROWABLE.map((a) => ({ value: a.symbol, label: a.name }))}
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
                <Field label="Salary share" inputMode="numeric" suffix="%" value={share} onChange={(e) => setShare(e.target.value)} />
                <Field
                  label="Max price drop"
                  tip={`${PRICE_DROP_TIP} Choose 0.5% to 10%. If the price is too old (for example a stock on a weekend) or the market is further away, the buy is skipped and that share is paid to you in ${CASH.symbol} instead.`}
                  inputMode="decimal"
                  suffix="%"
                  value={ruleSlippage}
                  onChange={(e) => setRuleSlippage(e.target.value)}
                  aria-invalid={!slippageOk}
                  hint={slippageHint ? <span className="font-medium text-danger">{slippageHint}</span> : undefined}
                />
              </div>
              <ReviewPanel title="Your rule" items={ruleItems} className="mt-5" />
              <div className="mt-4 flex flex-wrap gap-2">
                <Button variant="ink" disabled={ruleReason !== undefined} onClick={() => saveRule(false)}>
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
