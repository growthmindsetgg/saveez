"use client";

import Link from "next/link";
import { PriceChart } from "@/components/price-chart";
import { AssetSelect } from "@/components/asset-select";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useViewer } from "@/components/providers";
import { AmountInput } from "@/components/app/amount-input";
import { EligibilityNotice, useBuyEligibility } from "@/components/app/eligibility";
import { fireConfetti, fireConfettiFrom } from "@/components/fx/confetti";
import {
  AssetIcon,
  Badge,
  Button,
  Card,
  Chip,
  Empty,
  Field,
  FillAmount,
  InfoTip,
  LabelTip,
  Notice,
  PageHeader,
  Row,
  Segmented,
  Stat,
  TxStatus,
} from "@/components/ui";
import { PlanRunners } from "@/components/app/plan-runners";
import { factoryAbi, vaultAbi } from "@/lib/abis";
import {
  BUY_PRESETS,
  KEEPER_NOTE,
  MAX_BUY_SLIPPAGE_BPS,
  MAX_PLAN_BUYS,
  MIN_PLAN_USDC,
  PLAN_APPROVAL_NOTE,
  PLAN_END_NOTE,
  approveExactCall,
  cancelPlanCalls,
  executePlanCall,
  investCall,
  isUnlimited,
  lastBuyDue,
  minOutAfterSlippage,
  oneTimeBuyApproval,
  planSetupCalls,
  plansOf,
  stillToSpend,
  validBuyCount,
} from "@/lib/actions";
import { ADDR, ASSETS, CASH, EARN_FEE_BPS, MAX_UINT, SIP_FEE_BPS, feeLabel } from "@/lib/contracts";
import { NETWORK_NAME } from "@/lib/network";
import { assetForUsdc, fmtAsset, fmtPct, fmtPrice, fmtUsdc, intervalLabel, parseUsdc, until, usdcInput } from "@/lib/format";
import { usePortfolio, type Position } from "@/lib/usePortfolio";
import { planCardStatus, slotName } from "@/lib/plan-status";
import { useTx, type Call } from "@/lib/useTx";
import { BRAND } from "@/lib/brand";
import { guideHref } from "@/lib/guide";
import { DEFAULT_SLOT, MARKET_TZ, SLOT_DAYS, nextSlot, slotLabel } from "@/lib/slots";

type Mode = "schedule" | "once";

/** Short visible labels for the three-column switch on phones; the full words go to screen readers. */
const INTERVALS = [
  { value: "7", label: "Weekly", ariaLabel: "Weekly" },
  { value: "14", label: "2 weeks", ariaLabel: "Every 2 weeks" },
  { value: "28", label: "4 weeks", ariaLabel: "Every 4 weeks" },
];
/** "How many buys?" chips: the presets plus a custom count (1 to 520). */
const BUY_CHOICES = [...BUY_PRESETS.map((n) => ({ value: String(n), label: `${n} buys` })), { value: "custom", label: "Custom" }];

/** Register a plan with the SaveEZ keeper so its buys run on time. Optional: works without the database. */
const registerWithKeeper = (wallet: string, token: string) =>
  fetch("/api/keeper/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet, asset: token }),
  }).catch(() => {});

/** The first plan a wallet ever starts gets the bigger celebration, once (remembered in this browser). */
const firstPlanKey = (wallet: string) => `saveez-first-plan-${wallet.toLowerCase()}`;
function firstPlanCelebrated(wallet: string) {
  try {
    return localStorage.getItem(firstPlanKey(wallet)) === "1";
  } catch {
    return false;
  }
}
function markFirstPlan(wallet: string) {
  try {
    localStorage.setItem(firstPlanKey(wallet), "1");
  } catch {
    /* storage blocked: at worst the bigger burst plays again for a later first plan */
  }
}

/** The wall clock in seconds, read at click time (event handlers only, never during render). */
const clockSeconds = () => Math.floor(Date.now() / 1000);

/** "Mon, Dec 1" in New York time, the clock scheduled buys run on. */
const nyDate = (unix: number) =>
  new Date(unix * 1000).toLocaleDateString("en-US", { timeZone: MARKET_TZ, weekday: "short", month: "short", day: "numeric" });

function AssetPicker({ positions, value, onChange }: { positions: Position[]; value: string; onChange: (s: string) => void }) {
  return (
    <AssetSelect
      label="Asset"
      assets={positions.map((p) => p.asset)}
      value={value}
      onChange={onChange}
      detail={(a) => `$${fmtPrice(positions.find((p) => p.asset.symbol === a.symbol)?.price)}`}
    />
  );
}

/** The review panel: plain, static figures (no count-ups, no entrance) and the two final buttons. */
function Review({ title, children, actions }: { title: string; children: ReactNode; actions: ReactNode }) {
  return (
    <section aria-label={title} className="rounded-[16px] border-2 border-outline bg-brand-soft p-4 sm:p-5">
      <h3 className="font-display text-[20px] leading-none text-ink">{title}</h3>
      <div className="mt-3 rounded-[12px] border-2 border-outline bg-popover px-3.5 py-1">{children}</div>
      <div className="mt-4 grid grid-cols-[auto_1fr] gap-2.5">{actions}</div>
    </section>
  );
}

export default function InvestPage() {
  const viewer = useViewer();
  const p = usePortfolio(viewer.address);
  const tx = useTx();
  const me = viewer.address;
  // Buys, plans and new deposits need the jurisdiction attestation from /start and an allowed country.
  // Only for the connected wallet: a read-only "?view=" visitor is never asked to attest for someone else.
  // The notice and the disabled buttons below are for display; the check itself runs at send time in
  // useTx (lib/tx-eligibility.ts) for every page, with a link to /start when the attestation is missing.
  const elig = useBuyEligibility(viewer.canAct ? me : undefined);
  const [symbol, setSymbol] = useState(ASSETS[0].symbol);
  const [mode, setMode] = useState<Mode>("schedule");
  const [reviewing, setReviewing] = useState(false);
  const [amt, setAmt] = useState("");
  const [perBuy, setPerBuy] = useState("");
  const [interval, setIntervalDays] = useState("7");
  const [slotDay, setSlotDay] = useState(String(DEFAULT_SLOT.day));
  const [buyChoice, setBuyChoice] = useState("12");
  const [customBuys, setCustomBuys] = useState("");
  const [earnAmt, setEarnAmt] = useState("");
  const [now, setNow] = useState(0);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    tick();
    const id = setInterval(tick, 10_000);
    return () => clearInterval(id);
  }, []);

  const pos = p.positions.find((x) => x.asset.symbol === symbol) ?? p.positions[0];
  const asset = pos.asset;
  const amount = parseUsdc(amt);
  const recurringAmount = parseUsdc(perBuy);
  const plans = p.positions.filter((x) => x.recurring);
  const budgets = plansOf(p.positions);
  // A one-time buy is free; only recurring buys pay the SIP fee (SipRouter.sol).
  const min = (v: bigint) => (pos.price ? minOutAfterSlippage(assetForUsdc(v, pos.price, asset.decimals), MAX_BUY_SLIPPAGE_BPS) : 0n);

  // Manual buys work at any hour. The estimate comes from the Chainlink price; the buy itself refuses to
  // fill more than MAX_BUY_SLIPPAGE_BPS worse than that (the minimum output is checked in the contract).
  const estOut = amount > 0n && pos.price ? assetForUsdc(amount, pos.price, asset.decimals) : undefined;
  const overWallet = amount > p.walletUsdc;
  const canBuy = viewer.canAct && elig.canBuy && amount > 0n && !overWallet && !tx.state.busy;

  async function buyOnce() {
    // Recurring plans spend the same router allowance: the approval covers exactly what the plans still
    // need plus this buy (lib/actions.ts, the same rule as the chat card), so a buy never eats plan budget.
    const approval = oneTimeBuyApproval(amount, budgets, p.routerAllowance, `Allow ${BRAND.name} to take the ${CASH.symbol} for this buy`);
    const calls: Call[] = [...approval, investCall(asset, amount, min(amount))];
    // tx.run resolves truthy only after every receipt came back successful: celebrate then, never on submit.
    if (await tx.run(calls, `Bought. The ${asset.name} is in your vault.`)) {
      fireConfettiFrom(confirmRef.current);
      setAmt("");
      setReviewing(false);
    }
  }

  // How long a plan runs: a set number of buys (SipRouter v2, 1 to 520), after which it ends by itself.
  const buyCount = buyChoice === "custom" ? (/^\d{1,3}$/.test(customBuys.trim()) ? Number(customBuys.trim()) : 0) : Number(buyChoice);
  const buyCountOk = validBuyCount(buyCount);
  const intervalSeconds = Number(interval) * 86400;
  const planBudget = recurringAmount * BigInt(buyCountOk ? buyCount : 0);
  const unlimitedApproval = isUnlimited(p.routerAllowance);
  // The approval is set to exactly what every plan needs: this plan's buys plus each other plan's buys left
  // (the shared builder in lib/actions.ts, the same one the chat card and the agent API use).
  const otherPlansNeed = stillToSpend(budgets, [asset.token]);
  const planApproval = otherPlansNeed + planBudget;
  const firstPreview = now > 0 ? nextSlot(Number(slotDay), DEFAULT_SLOT.time, now) : 0;
  const lastPreview = firstPreview > 0 && buyCountOk ? lastBuyDue(firstPreview, intervalSeconds, buyCount) : 0;
  // The keeper only runs buys of at least 1 per buy (audit W-02), so smaller plans would never run on their own.
  const belowBotMinimum = recurringAmount > 0n && recurringAmount < MIN_PLAN_USDC;
  const canPlan = viewer.canAct && elig.canBuy && recurringAmount > 0n && !belowBotMinimum && recurringAmount < 10n ** 15n && buyCountOk && !tx.state.busy;

  async function savePlan() {
    if (!buyCountOk) return;
    // Decided before sending: the plan list refreshes once the transaction lands.
    const isFirstPlan = !!me && plans.length === 0 && !firstPlanCelebrated(me);
    // The first buy is the next chosen weekday at 11:00 New York time; later buys keep that slot.
    const firstBuyAt = nextSlot(Number(slotDay), DEFAULT_SLOT.time, clockSeconds());
    const setup = planSetupCalls([{ asset, usdcPerBuy: recurringAmount, intervalSeconds, buys: buyCount, firstBuyAt }], budgets, p.routerAllowance);
    if (await tx.run(setup.calls, `Recurring plan saved: ${buyCount} ${buyCount === 1 ? "buy" : "buys"}, ${slotLabel(Number(slotDay), DEFAULT_SLOT.time)} New York time.`)) {
      // Confirmed on chain. The very first plan gets a bigger, two-part burst.
      fireConfettiFrom(confirmRef.current, isFirstPlan ? 60 : 36);
      if (isFirstPlan) window.setTimeout(() => fireConfetti({ pieces: 60 }), 180);
      if (me) markFirstPlan(me);
      setPerBuy("");
      setReviewing(false);
      // Let the keeper know, so future buys run on time (it skips wallets that switched it off).
      if (me && p.keeperAllowed) void registerWithKeeper(me, asset.token);
    }
  }

  /** Loads a plan into the form, to change its amount, rhythm or number of buys (saving replaces it). */
  const editPlan = (x: Position) => {
    setSymbol(x.asset.symbol);
    setMode("schedule");
    setPerBuy(usdcInput(x.recurring!.usdcPerBuy));
    const days = String(Math.round(x.recurring!.interval / 86400));
    if (INTERVALS.some((i) => i.value === days)) setIntervalDays(days);
    const left = String(x.recurring!.buysLeft);
    if (BUY_CHOICES.some((c) => c.value === left)) setBuyChoice(left);
    else {
      setBuyChoice("custom");
      setCustomBuys(left);
    }
    setReviewing(false);
    window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };

  /** What all plans still need (each amount x buys left): the approval the plans should have. */
  const plansNeed = stillToSpend(budgets);
  const lowerApproval = () =>
    tx.run(
      [approveExactCall(plansNeed, plansNeed === 0n ? "Remove the unlimited approval" : "Lower the approval to what your plans still need")],
      plansNeed === 0n ? "Approval removed." : "Approval lowered to what your plans still need.",
    );
  /** Sets the approval back to exactly what the plans need (for example after a one-time buy used part of it). */
  const fixApproval = () =>
    tx.run([approveExactCall(plansNeed, "Approve what your plans still need")], "Approval set to what your plans still need.");

  const runPlan = (x: Position) => me && tx.run([executePlanCall(me, x.asset)], "Recurring buy done.");

  const cancelPlan = (x: Position) => tx.run(cancelPlanCalls(x.asset, budgets, p.routerAllowance), "Recurring plan cancelled.");

  /** After the keeper is switched back on, tell it about every running plan again. */
  const registerAllPlans = () => {
    if (me) for (const x of plans) void registerWithKeeper(me, x.asset.token);
  };

  // ---- interest on idle cash
  const earn = parseUsdc(earnAmt);
  const vault = p.vault ?? p.predictedVault;
  const fromWallet = earn > p.vaultUsdc ? earn - p.vaultUsdc : 0n;

  async function startEarning() {
    if (!vault || !me) return;
    const calls: Call[] = [];
    if (!p.vault) calls.push({ label: "Create your vault", address: ADDR.factory, abi: factoryAbi, functionName: "createVault", args: [me] });
    calls.push(...(await tx.withApproval(ADDR.cash, vault, fromWallet, `Allow your vault to take the ${CASH.symbol}`)));
    calls.push({ label: "Start earning interest", address: vault, abi: vaultAbi, functionName: "earn", args: [earn] });
    if (await tx.run(calls, `Your ${CASH.symbol} is now earning interest.`)) setEarnAmt("");
  }

  const stopEarning = () =>
    p.vault &&
    me &&
    tx.run(
      [{ label: `Take all earning ${CASH.symbol} back`, address: p.vault, abi: vaultAbi, functionName: "stopEarning", args: [MAX_UINT, me] }],
      `${CASH.symbol} and its interest are back in your wallet.`,
    );

  const intervalText = INTERVALS.find((i) => i.value === interval)?.ariaLabel ?? "";
  const dayText = SLOT_DAYS.find((d) => String(d.value) === slotDay)?.label ?? "";

  return (
    <>
      <PageHeader
        title="Invest"
        lead="Buy into your own vault, once or on a schedule."
        aside={
          <a href={guideHref("individuals")} className="text-xs font-bold text-ink underline decoration-2 underline-offset-4 transition-colors hover:text-brand-ink">
            How investing works
          </a>
        }
      />

      {!me && <Notice>Connect a wallet to invest.</Notice>}
      <EligibilityNotice address={viewer.canAct ? me : undefined} attested={elig.attested} geoBlocked={elig.geoBlocked} />

      <Card title="Choose what to buy">
        <AssetPicker
          positions={p.positions}
          value={symbol}
          onChange={(s) => {
            setSymbol(s);
            setReviewing(false);
          }}
        />
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted">
          <span className="tabular-nums">
            In your vault: {fmtAsset(pos.idle + pos.collateral, asset.decimals)} {asset.symbol}. Wallet: {fmtUsdc(p.walletUsdc)} {CASH.symbol}.
          </span>
          {!asset.borrowable && (
            <span className="inline-flex items-center gap-1">
              <Badge>Invest only</Badge>
              <InfoTip label="Invest only">No lending market yet, so you can&apos;t borrow against it.</InfoTip>
            </span>
          )}
        </div>
        <PriceChart key={asset.symbol} asset={asset} testnetPrice={pos.price} />
        <Link
          href="/markets"
          className="group mt-4 flex items-center gap-3 rounded-[12px] border-2 border-dashed border-line-strong px-3 py-2.5 text-[13px] transition-colors duration-150 hover:border-outline hover:bg-brand-soft"
        >
          <span className="shrink-0 rounded-[7px] border-2 border-outline bg-cobalt px-1.5 py-0.5 text-[11px] font-bold text-on-cobalt">Best price</span>
          <span className="min-w-0 flex-1 font-semibold text-ink-soft">Compare prices for {asset.symbol} across {NETWORK_NAME} venues on Markets.</span>
          <span aria-hidden className="font-bold text-ink transition-transform duration-150 group-hover:translate-x-0.5">
            →
          </span>
        </Link>
      </Card>

      <Card title="Place your buy">
        <Segmented<Mode>
          ariaLabel="How to buy"
          value={mode}
          onChange={(m) => {
            setMode(m);
            setReviewing(false);
          }}
          options={[
            { value: "schedule", label: "Buy on a schedule" },
            { value: "once", label: "Buy once" },
          ]}
        />

        <div className="mt-5">
          {mode === "once" &&
            (!reviewing ? (
              <div className="grid gap-4">
                <AmountInput
                  label="Amount"
                  value={amt}
                  onChange={setAmt}
                  invalid={overWallet}
                  hint={
                    overWallet ? (
                      <span className="font-semibold text-danger">
                        Not enough {CASH.symbol} in your wallet. Lower the amount or add {CASH.symbol}.
                      </span>
                    ) : (
                      <>
                        {estOut !== undefined ? `≈ ${fmtAsset(estOut, asset.decimals)} ${asset.symbol}. ` : ""}
                        Wallet:{" "}
                        <FillAmount onFill={() => setAmt(usdcInput(p.walletUsdc))} label={`Use all ${CASH.symbol} in your wallet`}>
                          ${fmtUsdc(p.walletUsdc)}
                        </FillAmount>
                      </>
                    )
                  }
                />
                <Button size="lg" className="w-full" disabled={!canBuy} onClick={() => setReviewing(true)}>
                  Review buy
                </Button>
                <p className="text-center text-xs text-muted">One-time buys have no {BRAND.name} fee.</p>
              </div>
            ) : (
              <Review
                title="Review your buy"
                actions={
                  <>
                    <Button variant="secondary" size="lg" disabled={tx.state.busy} onClick={() => setReviewing(false)}>
                      Edit
                    </Button>
                    <Button ref={confirmRef} size="lg" disabled={!canBuy} onClick={buyOnce}>
                      Confirm buy
                    </Button>
                  </>
                }
              >
                <Row label="Asset">{asset.name}</Row>
                <Row label="You pay">
                  ${fmtUsdc(amount)} {CASH.symbol}
                </Row>
                <Row label="You get about" tip="Estimated from the Chainlink price right now. The buy fails instead of filling more than 1% worse.">
                  {estOut !== undefined ? `${fmtAsset(estOut, asset.decimals)} ${asset.symbol}` : "-"}
                </Row>
                <Row label="Price">{pos.price ? `$${fmtPrice(pos.price)}` : "-"}</Row>
                <Row label="Fee">Free</Row>
                <Row label="Max price move">{fmtPct(MAX_BUY_SLIPPAGE_BPS)}</Row>
                <Row label="Goes to">Your vault</Row>
                {overWallet && (
                  <p className="py-2 text-xs font-semibold text-danger">
                    Not enough {CASH.symbol} in your wallet now. Edit the amount or add {CASH.symbol}.
                  </p>
                )}
              </Review>
            ))}

          {mode === "schedule" &&
            (!reviewing ? (
              <div className="grid gap-5">
                <AmountInput
                  label="Each time"
                  value={perBuy}
                  onChange={setPerBuy}
                  invalid={belowBotMinimum}
                  hint={belowBotMinimum ? <span className="font-semibold text-danger">Recurring buys start at 1 {CASH.symbol} per buy.</span> : undefined}
                />
                <Segmented
                  label="How often"
                  value={interval}
                  onChange={setIntervalDays}
                  options={INTERVALS}
                />
                <Segmented
                  label="Day (11:00 am New York)"
                  compact
                  value={slotDay}
                  onChange={setSlotDay}
                  options={SLOT_DAYS.map((d) => ({ value: String(d.value), label: d.label.slice(0, 3), ariaLabel: d.label }))}
                />
                <div>
                  <span className="mb-1.5 block text-[13px] font-bold text-ink-soft" id="plan-length">
                    How many buys?
                  </span>
                  <div role="group" aria-labelledby="plan-length" className="flex flex-wrap gap-2">
                    {BUY_CHOICES.map((d) => (
                      <Chip key={d.value} size="sm" active={buyChoice === d.value} aria-pressed={buyChoice === d.value} onClick={() => setBuyChoice(d.value)}>
                        {d.label}
                      </Chip>
                    ))}
                  </div>
                  {buyChoice === "custom" && (
                    <div className="mt-3 max-w-[220px]">
                      <Field
                        label="Number of buys"
                        inputMode="numeric"
                        placeholder={`1 to ${MAX_PLAN_BUYS}`}
                        suffix="buys"
                        value={customBuys}
                        onChange={(e) => setCustomBuys(e.target.value.replace(/[^\d]/g, "").slice(0, 3))}
                        aria-invalid={customBuys !== "" && !buyCountOk}
                        hint={customBuys !== "" && !buyCountOk ? <span className="font-semibold text-danger">Choose 1 to {MAX_PLAN_BUYS} buys.</span> : undefined}
                      />
                    </div>
                  )}
                </div>
                {recurringAmount > 0n && buyCountOk && (
                  <p className="rounded-[12px] border-2 border-outline bg-sunken px-3.5 py-2.5 text-[13px] font-semibold tabular-nums text-ink">
                    {buyCount} {buyCount === 1 ? "buy" : "buys"} of ${fmtUsdc(recurringAmount)}, ${fmtUsdc(planBudget)} in total.
                    {lastPreview > 0 && ` Ends after the buy on ${nyDate(lastPreview)}.`}
                    <span className="mt-1 block text-xs font-normal text-muted">{PLAN_END_NOTE}</span>
                  </p>
                )}
                <Button size="lg" className="w-full" disabled={!canPlan} onClick={() => setReviewing(true)}>
                  Review plan
                </Button>
                <p className="text-center text-xs text-muted">
                  <LabelTip label={`${fmtPct(SIP_FEE_BPS)} fee on each recurring buy.`} tip="Scheduled buys run while the US market is open, when prices move least." />
                </p>
              </div>
            ) : (
              <Review
                title={pos.recurring ? "Review your new plan" : "Review your plan"}
                actions={
                  <>
                    <Button variant="secondary" size="lg" disabled={tx.state.busy} onClick={() => setReviewing(false)}>
                      Edit
                    </Button>
                    <Button ref={confirmRef} size="lg" disabled={!canPlan} onClick={savePlan}>
                      {pos.recurring ? "Replace plan" : "Start plan"}
                    </Button>
                  </>
                }
              >
                <Row label="Asset">{asset.name}</Row>
                <Row label="Each buy">${fmtUsdc(recurringAmount)}</Row>
                <Row label="How often">{intervalText}</Row>
                <Row label="When">{dayText}s, 11:00 am New York</Row>
                {/* Shown from the page clock (ticks every 10s); the transaction recomputes it at send time. */}
                <Row label="First buy">{firstPreview > 0 ? nyDate(firstPreview) : "-"}</Row>
                <Row label="Number of buys">{buyCount}</Row>
                <Row label="Last buy" tip={PLAN_END_NOTE}>
                  {lastPreview > 0 ? `${nyDate(lastPreview)}, then it ends` : "-"}
                </Row>
                <Row label="In total">${fmtUsdc(planBudget)}</Row>
                <Row label="Wallet approval" tip={PLAN_APPROVAL_NOTE}>
                  {planApproval === p.routerAllowance
                    ? `No change: exactly $${fmtUsdc(planApproval)}`
                    : unlimitedApproval
                      ? `Lowered from unlimited to exactly $${fmtUsdc(planApproval)}`
                      : otherPlansNeed > 0n
                        ? `Exactly $${fmtUsdc(planApproval)} ($${fmtUsdc(planBudget)} for this plan + $${fmtUsdc(otherPlansNeed)} for your other plans)`
                        : `Exactly $${fmtUsdc(planApproval)}`}
                </Row>
                <Row label="Fee">{fmtPct(SIP_FEE_BPS)} of each buy</Row>
                <Row label="Runs buys" tip={KEEPER_NOTE}>
                  {p.keeper ? (p.keeperAllowed ? "SaveEZ keeper, or you" : "You or your executors (keeper off)") : "You or your executors"}
                </Row>
                {pos.recurring && (
                  <Row label="Replaces">
                    ${fmtUsdc(pos.recurring.usdcPerBuy)} {intervalLabel(pos.recurring.interval).toLowerCase()}, {pos.recurring.buysLeft} left
                  </Row>
                )}
              </Review>
            ))}
        </div>
        <TxStatus state={tx.state} />
      </Card>

      <Card title="Your recurring buys" badge={plans.length > 0 ? <Badge tone="brand">{plans.length} on autopilot</Badge> : undefined}>
        {unlimitedApproval && (
          <div className="mb-4 rounded-[12px] border-2 border-outline bg-brand-soft px-3.5 py-3 text-[13px] text-ink">
            <p className="font-bold">
              Your wallet lets {BRAND.name}&apos;s plan contract take an unlimited amount of your {CASH.symbol}.
            </p>
            <p className="mt-1 text-ink-soft">
              {plansNeed === 0n
                ? "You have no plans running, so you can remove it."
                : `Lower it to exactly what your plans still need ($${fmtUsdc(plansNeed)}). Your plans keep running.`}
            </p>
            <Button className="mt-3" size="sm" disabled={!viewer.canAct || tx.state.busy} onClick={lowerApproval}>
              {plansNeed === 0n ? "Remove approval" : "Lower approval"}
            </Button>
          </div>
        )}
        {plans.length === 0 ? (
          <Empty>No recurring buys yet. Start one above and it runs on its own.</Empty>
        ) : (
          <div className="divide-y-2 divide-line">
            <p className="pb-3 text-xs text-muted">
              {PLAN_END_NOTE} Your plans still need ${fmtUsdc(plansNeed)} in total.
              {!unlimitedApproval && ` Approved: $${fmtUsdc(p.routerAllowance)}.`}
            </p>
            {!unlimitedApproval && p.routerAllowance < plansNeed && (
              <div className="pb-3">
                <Notice tone="warn">
                  Your wallet approval is ${fmtUsdc(plansNeed - p.routerAllowance)} short of what your plans still need, so the last buys would not run.{" "}
                  <Button size="sm" variant="secondary" disabled={!viewer.canAct || tx.state.busy} onClick={fixApproval}>
                    Approve ${fmtUsdc(plansNeed)}
                  </Button>
                </Notice>
              </div>
            )}
            {plans.map((x) => {
              const r = x.recurring!;
              const check = x.planCheck;
              // The chain decides (planView.due): a slot more than half an interval old is skipped, not caught up,
              // and nextBuyAt only moves on at the next buy, so the next slot is worked out the contract's way.
              const status = now > 0 ? planCardStatus(r, check, now) : undefined;
              const due = status?.kind === "due";
              const skipped = status?.kind === "skipped" ? status : undefined;
              const nextAt = status ? status.next : r.nextBuyAt;
              const last = lastBuyDue(nextAt, r.interval, r.buysLeft);
              const waiting = status?.kind === "due" ? status.waiting : undefined;
              const short = p.walletUsdc < r.usdcPerBuy;
              return (
                <div key={x.asset.symbol} className="-mx-2 grid gap-2 rounded-[12px] px-2 py-3 transition-colors duration-150 first:pt-1 last:pb-1 hover:bg-hover">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <AssetIcon asset={x.asset} size={32} />
                      <div>
                        <div className="text-[13px] font-bold tabular-nums">
                          ${fmtUsdc(r.usdcPerBuy)} into {x.asset.name} · {intervalLabel(r.interval)}
                        </div>
                        <div className="text-xs tabular-nums text-muted">
                          {r.buysLeft} {r.buysLeft === 1 ? "buy" : "buys"} left · {x.runsDone} done · {due ? "a buy is due now" : `next buy ${until(nextAt, now)}`}
                          {now > 0 && ` · last buy ${nyDate(last)}`}
                        </div>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" variant="secondary" disabled={!viewer.canAct || !elig.canBuy || !due || tx.state.busy} onClick={() => runPlan(x)}>
                        Run now
                      </Button>
                      <Button size="sm" variant="ghost" disabled={!viewer.canAct || tx.state.busy} onClick={() => editPlan(x)}>
                        Change
                      </Button>
                      <Button size="sm" variant="danger" disabled={!viewer.canAct || tx.state.busy} onClick={() => cancelPlan(x)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                  {/* Calm, plain reasons a due buy is waiting (PriceGuard on chain decides; nothing is lost). */}
                  {waiting === "network" && status?.kind === "due" && (
                    <p className="rounded-[10px] bg-sunken px-3 py-2 text-xs text-ink-soft">
                      The network is paused for a moment. This buy waits and runs once it is back (buys also wait an hour after a restart). If it is still paused on{" "}
                      {nyDate(status.until)}, this buy is skipped and the next one is on {nyDate(status.next + r.interval)}. Nothing is lost.
                    </p>
                  )}
                  {waiting === "paused" && status?.kind === "due" && (
                    <p className="rounded-[10px] bg-sunken px-3 py-2 text-xs text-ink-soft">
                      Waiting for the price feed. The issuer of {x.asset.name} has paused its price feed for a corporate action, such as a stock split. The buy runs once the pause ends. If it is still paused on{" "}
                      {nyDate(status.until)}, this buy is skipped and the next one is on {nyDate(status.next + r.interval)}. Nothing is lost.
                    </p>
                  )}
                  {waiting === "stale" && status?.kind === "due" && (
                    <p className="rounded-[10px] bg-sunken px-3 py-2 text-xs text-ink-soft">
                      Waiting for a fresh price. The reference price for {x.asset.name} is older than this plan allows, usually because its market is closed. The buy runs once a fresh price arrives. If there is none by{" "}
                      {nyDate(status.until)}, this buy is skipped and the next one is on {nyDate(status.next + r.interval)}. Nothing is lost.
                    </p>
                  )}
                  {skipped && (
                    <p className="rounded-[10px] bg-sunken px-3 py-2 text-xs text-ink-soft">
                      {slotName(r.interval)} was skipped
                      {skipped.why === "paused"
                        ? " because the price feed was paused"
                        : skipped.why === "stale"
                          ? " because the price feed was stale"
                          : skipped.why === "network"
                            ? " because the network was paused"
                            : " because it did not run in time"}
                      ; the next one is on {nyDate(skipped.next)}. Missed buys are skipped, not caught up. Nothing was taken from your wallet.
                    </p>
                  )}
                  {due && short && (
                    <p className="rounded-[10px] bg-warn-soft px-3 py-2 text-xs text-warn">Your wallet holds less than one buy. Add {CASH.symbol} to your wallet so this buy can run.</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {me && (plans.length > 0 || !p.keeperAllowed) && (
        <PlanRunners p={p} run={tx.run} canAct={viewer.canAct} busy={tx.state.busy} onKeeperOn={registerAllPlans} />
      )}

      <Card
        title={`Earn interest on idle ${CASH.symbol}`}
        tip={`Lends idle vault ${CASH.symbol} to the Steakhouse ${CASH.symbol} vault, a Morpho vault on ${NETWORK_NAME} run by an outside curator.${EARN_FEE_BPS > 0n ? ` ${BRAND.name} fee: ${feeLabel(EARN_FEE_BPS)} a year, taken only from the interest.` : ""}`}
      >
        <p className="text-[13px] text-muted">
          Variable, not guaranteed.{EARN_FEE_BPS > 0n ? ` ${BRAND.name} fee ${feeLabel(EARN_FEE_BPS)} a year, only from interest.` : ""}
        </p>
        <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Stat label="Earning now" value={`$${fmtUsdc(p.earning, 4)}`} />
          <Stat label="Idle in your vault" value={`$${fmtUsdc(p.vaultUsdc)}`} />
          <Stat label="In your wallet" value={`$${fmtUsdc(p.walletUsdc)}`} />
        </div>
        <div className="mt-5 grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end">
          <Field
            label="Amount to put to work"
            inputMode="decimal"
            placeholder="0.00"
            suffix={CASH.symbol}
            value={earnAmt}
            onChange={(e) => setEarnAmt(e.target.value)}
            hint={
              <>
                {fromWallet > 0n ? `${fmtUsdc(fromWallet)} ${CASH.symbol} will come from your wallet.` : `Uses ${CASH.symbol} already in your vault first.`}{" "}
                {p.vaultUsdc > 0n && (
                  <>
                    Idle in vault:{" "}
                    <FillAmount onFill={() => setEarnAmt(usdcInput(p.vaultUsdc))}>${fmtUsdc(p.vaultUsdc)}</FillAmount>{" "}
                  </>
                )}
                Vault and wallet:{" "}
                <FillAmount onFill={() => setEarnAmt(usdcInput(p.vaultUsdc + p.walletUsdc))}>${fmtUsdc(p.vaultUsdc + p.walletUsdc)}</FillAmount>
              </>
            }
          />
          <Button disabled={!viewer.canAct || !elig.canBuy || earn === 0n || fromWallet > p.walletUsdc || tx.state.busy} onClick={startEarning}>
            Start earning
          </Button>
          <Button variant="secondary" disabled={!viewer.canAct || p.earning === 0n || tx.state.busy} onClick={stopEarning}>
            Take it all back
          </Button>
        </div>
      </Card>
    </>
  );
}
