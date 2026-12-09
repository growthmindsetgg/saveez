"use client";

import Link from "next/link";
import { cardActionClass } from "@/components/styles";
import { PriceChart } from "@/components/price-chart";
import { AssetSelect } from "@/components/asset-select";
import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { useViewer } from "@/components/providers";
import { AmountInput } from "@/components/app/amount-input";
import { EligibilityNotice, useBuyEligibility } from "@/components/app/eligibility";
import { fireConfettiFrom } from "@/components/fx/confetti";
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
  Notice,
  PageHeader,
  ReviewPanel,
  Segmented,
  Skeleton,
  Stat,
  TxStatus,
  cx,
  type ReviewItem,
} from "@/components/ui";
import { PlanRunners } from "@/components/app/plan-runners";
import { SignedOutNotice } from "@/components/wallet/signed-out-notice";
import { PortfolioReadNotice } from "@/components/portfolio-read-notice";
import { factoryAbi, vaultAbi } from "@/lib/abis";
import {
  BUY_PRESETS,
  KEEPER_NOTE,
  MAX_BUY_SLIPPAGE_BPS,
  MAX_PLAN_BUYS,
  MIN_PLAN_USDC,
  PLAN_APPROVAL_NOTE,
  PLAN_END_NOTE,
  PLAN_SLIPPAGE_BPS,
  approveExactCall,
  cancelPlanCalls,
  executePlanCall,
  isUnlimited,
  lastBuyDue,
  planSetupCalls,
  plansOf,
  stillToSpend,
  validBuyCount,
} from "@/lib/actions";
import { ADDR, ASSETS, CASH, EARN_FEE_BPS, MAX_UINT, SELL_ROUTER, SIP_FEE_BPS, feeLabel } from "@/lib/contracts";
import { IS_TESTNET, NETWORK_NAME } from "@/lib/network";
import { TestnetFaucet } from "@/components/app/testnet-faucet";
import { DotGrid, dotScaleNote } from "@/components/charts/dot-grid";
import { fmtAsset, fmtPct, fmtPrice, fmtUsdc, intervalLabel, until, usdcInput } from "@/lib/format";
import { usePortfolio, type Position } from "@/lib/usePortfolio";
import { readMoney, readWhole } from "@/lib/money-input";
import { oneTimeMinOut } from "@/lib/pool-fee";
import { saveezOnceCalls, saveezOnceProblem, saveezOnceQuote } from "@/lib/saveez-once";
import { buildRouteList, resolveRoute, SAVEEZ_ROUTE_NAME, type RouteId } from "@/lib/route-options";
import { RoutePicker } from "@/components/markets/route-picker";
import { useRouteQuotes } from "@/components/markets/use-route-quotes";
import { PreparedBuyReview, usePreparedBuy } from "@/components/markets/prepared-buy";
import { planFirstBuy } from "@/lib/first-buy";
import { usePoolFees } from "@/lib/usePoolFees";
import { planCardStatus, slotName } from "@/lib/plan-status";
import { useTx, type Call } from "@/lib/useTx";
import { BRAND } from "@/lib/brand";
import { guideHref } from "@/lib/guide";
import { DEFAULT_SLOT, MARKET_TZ, SLOT_DAYS, slotDayOf } from "@/lib/slots";

type Mode = "schedule" | "once";

/** Short visible labels for the three-column switch on phones; the full words go to screen readers. */
const INTERVALS = [
  { value: "7", label: "Weekly", ariaLabel: "Weekly" },
  { value: "14", label: "2 weeks", ariaLabel: "Every 2 weeks" },
  { value: "28", label: "4 weeks", ariaLabel: "Every 4 weeks" },
];
/** "How many buys?" chips: the presets plus a custom count (1 to 520). */
const BUY_CHOICES = [...BUY_PRESETS.map((n) => ({ value: String(n), label: `${n} buys` })), { value: "custom", label: "Custom" }];

/** Where the reference price comes from, in words (a settable test feed on testnet, never "Chainlink" there). */
const PRICE_SOURCE = IS_TESTNET ? "test feed" : "Chainlink";
/** Gas line for the Network row. */
const GAS_NOTE = IS_TESTNET ? "Gas paid in test ETH" : "Gas paid in ETH";

/** Register a plan with the SaveEZ keeper so its buys run on time. Optional: works without the database. */
const registerWithKeeper = (wallet: string, token: string) =>
  fetch("/api/keeper/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet, asset: token }),
  }).catch(() => {});

/** The first plan a wallet ever starts gets the one celebration, once (remembered in this browser). */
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
    /* storage blocked: at worst the burst plays again for a later first plan */
  }
}

/** The wall clock in seconds, read at click time (event handlers only, never during render). */
const clockSeconds = () => Math.floor(Date.now() / 1000);

/** "Mon, Dec 1" in New York time, the clock scheduled buys run on. */
const nyDate = (unix: number) =>
  new Date(unix * 1000).toLocaleDateString("en-US", { timeZone: MARKET_TZ, weekday: "short", month: "short", day: "numeric" });

/**
 * A fee in dollars: up to 4 decimals so a small nonzero fee never reads $0.00 (fmtUsdc truncates), with
 * trailing zeros past the cents trimmed ("0.015", "1.20").
 */
const feeUsd = (v: bigint) => fmtUsdc(v, 4).replace(/^(.*\.\d{2}\d*?)0+$/, "$1");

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

/** Small muted paragraph for a plan's waiting or skipped reason. */
function PlanNote({ tone = "quiet", children }: { tone?: "quiet" | "warn"; children: ReactNode }) {
  return <p className={cx("rounded-md px-3 py-2 text-caption", tone === "warn" ? "bg-warn-soft text-warn" : "bg-sunken text-ink-soft")}>{children}</p>;
}

export default function InvestPage() {
  return (
    <Suspense fallback={<div aria-hidden className="skeleton h-[420px] rounded-lg" />}>
      <InvestFromUrl />
    </Suspense>
  );
}

/** Reads ?asset=NVDA and ?mode=once so Portfolio, Markets and asset pages open the right buy. */
function InvestFromUrl() {
  const q = useSearchParams();
  const want = (q.get("asset") ?? "").toLowerCase();
  const asset = want ? (ASSETS.find((a) => a.symbol.toLowerCase() === want) ?? ASSETS.find((a) => a.realTicker.toLowerCase() === want)) : undefined;
  const mode: Mode = q.get("mode") === "once" ? "once" : "schedule";
  // A new wallet starts a fresh form: typed values and results belong to the wallet that made them (audit I-12).
  const who = useViewer().address ?? "none";
  return <InvestInner key={`${asset?.symbol}-${mode}-${who}`} initialSymbol={asset?.symbol} initialMode={mode} />;
}

function InvestInner({ initialSymbol, initialMode }: { initialSymbol?: string; initialMode: Mode }) {
  const viewer = useViewer();
  const p = usePortfolio(viewer.address);
  // Unread data is never zero: until balances, plans and allowance are read, money buttons wait (audit I-03).
  const ready = p.ready;
  const fees = usePoolFees();
  // One transaction hook per card that sends (audit IN-2), so each status shows next to its own button.
  const buyTx = useTx();
  const plansTx = useTx();
  const approvalTx = useTx();
  const runnersTx = useTx();
  const earnTx = useTx();
  // A one-time buy through KyberSwap or Velora (the route picker): the checked Markets buy, into the vault.
  const routeBuy = usePreparedBuy();
  // Every approval below is worked out from one snapshot of the allowance, so only one send at a time.
  const anyBusy = buyTx.state.busy || plansTx.state.busy || approvalTx.state.busy || runnersTx.state.busy || earnTx.state.busy || routeBuy.state.busy;
  const me = viewer.address;
  // Buys, plans and new deposits need the jurisdiction attestation from /start and an allowed country.
  // Only for the connected wallet: a read-only "?view=" visitor is never asked to attest for someone else.
  // The notice and the disabled buttons below are for display; the check itself runs at send time in
  // useTx (lib/tx-eligibility.ts) for every page, with a link to /start when the attestation is missing.
  const elig = useBuyEligibility(viewer.canAct ? me : undefined);
  const [symbol, setSymbol] = useState(initialSymbol ?? ASSETS[0].symbol);
  const [mode, setMode] = useState<Mode>(initialMode);
  const [amt, setAmt] = useState("");
  const [perBuy, setPerBuy] = useState("");
  const [interval, setIntervalDays] = useState("7");
  /** The weekday the person picked. Until they pick one, an existing plan keeps its own weekday (audit I-05). */
  const [slotPicked, setSlotPicked] = useState<string>();
  const [buyChoice, setBuyChoice] = useState("12");
  const [customBuys, setCustomBuys] = useState("");
  const [earnAmt, setEarnAmt] = useState("");
  const [showChart, setShowChart] = useState(false);
  /** Which plan row the last Run now or Cancel came from, so its status shows under that row. */
  const [planRow, setPlanRow] = useState<string>();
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
  // What was typed: a good amount, or a plain sentence about what is wrong (negative, text, too many decimals, huge).
  const amountIn = readMoney(amt);
  const amount = amountIn.value;
  const recurringIn = readMoney(perBuy);
  const recurringAmount = recurringIn.value;
  const plans = p.positions.filter((x) => x.recurring);
  const budgets = plansOf(p.positions);
  const poolFee = fees.feeOf(asset.token);

  // Why no money action can be sent right now, before looking at the form. Same order as the checks below.
  const baseReason = !viewer.canAct
    ? me
      ? "Connect your own wallet to buy"
      : "Connect a wallet"
    : !elig.canBuy
      ? elig.geoBlocked
        ? "Buying is off in your country"
        : "Confirm where you live first"
      : !ready
        ? "Loading your balances…"
        : !pos.known
          ? `Could not read your ${asset.symbol} balance`
          : anyBusy
          ? "Waiting for your wallet…"
          : undefined;

  // ---- one-time buy
  // The SaveEZ pool route (lib/saveez-once.ts): the estimate comes from the oracle price; the buy itself
  // refuses to fill below `minOnce` (checked in the contract), after the pool's fee (audit P-02). The review
  // row and the call use this one value, so what the person reads is what is sent.
  const onceQuote = saveezOnceQuote(amount, pos.price, asset.decimals, poolFee);
  const estOut = onceQuote?.afterFee;
  const minOnce = onceQuote?.min ?? 0n;
  const overWallet = ready && amount > p.walletUsdc;
  // The route picker: live estimates on mainnet (KyberSwap and Velora pickable only while Markets buying is
  // on and the vault exists, since Invest buys go into the vault); on testnet only the SaveEZ pool route.
  const live = useRouteQuotes(IS_TESTNET || mode !== "once" ? null : asset.realTicker, amountIn.error ? 0n : amount);
  const routes = buildRouteList({
    quotes: live.quotes,
    typedUnits: amountIn.error ? 0n : amount,
    decimals: asset.decimals,
    ticker: asset.symbol,
    tokenPriceUsd: live.tokenPriceUsd ?? (pos.price ? Number(pos.price) / 1e8 : null),
    buyEnabled: live.buyEnabled,
    tokenBuyable: live.market?.token.buyable ?? false,
    aggregatorBlocked: ready && !p.vault ? "Needs your vault first. Your first buy through the SaveEZ pool opens it." : undefined,
    saveez: { available: true, priceOut: estOut },
    cash: CASH.symbol,
  });
  const [pickedRoute, setPickedRoute] = useState<RouteId | null>(null);
  const route = resolveRoute(routes, pickedRoute);
  const viaRouter = route?.id === "kyberswap" || route?.id === "paraswap" ? route.id : undefined;
  const onceReason =
    baseReason ??
    (amountIn.error
      ? "Fix the amount"
      : amount === 0n
        ? "Enter an amount"
        : overWallet
          ? `Not enough ${CASH.symbol} in your wallet`
          : viaRouter
            ? !p.vault
              ? "Open your vault first"
              : undefined
            : saveezOnceProblem({ symbol: asset.symbol, transfersPaused: pos.transfersPaused, price: pos.price, poolFee, feesFailed: fees.failed, minOut: minOnce }));
  const canBuy = onceReason === undefined;

  async function buyOnce() {
    if (!canBuy) return;
    if (viaRouter) {
      // The checked Markets buy for exactly this router, into this wallet's own vault (the server reads
      // VaultFactory.vaultOf; the browser checks the swap pays that same vault before the wallet opens).
      // The route is latched, so a re-quote cannot swap it under the review.
      setPickedRoute(viaRouter);
      await routeBuy.prepare({ ticker: asset.realTicker, usdgIn: amount, usdgAmount: usdcInput(amount), to: "vault", router: viaRouter, expectRecipient: p.vault });
      return;
    }
    const calls: Call[] = saveezOnceCalls(asset, amount, minOnce, budgets, p.routerAllowance, `Allow ${BRAND.name} to take the ${CASH.symbol} for this buy`);
    // A one-time buy is routine: the check mark in the status, no confetti (docs/DESIGN.md section 6).
    if (await buyTx.run(calls, `Bought. The ${asset.name} is in your vault.`)) setAmt("");
  }

  // ---- recurring plan
  // How long a plan runs: a set number of buys (SipRouter v2, 1 to 520), after which it ends by itself.
  const buyCount = buyChoice === "custom" ? (readWhole(customBuys, 1, MAX_PLAN_BUYS) ?? 0) : Number(buyChoice);
  const buyCountOk = validBuyCount(buyCount);
  const intervalSeconds = Number(interval) * 86400;
  const planBudget = recurringAmount * BigInt(buyCountOk ? buyCount : 0);
  const unlimitedApproval = isUnlimited(p.routerAllowance);
  // The approval is set to exactly what every plan needs: this plan's buys plus each other plan's buys left
  // (the shared builder in lib/actions.ts, the same one the chat card and the agent API use).
  const otherPlansNeed = stillToSpend(budgets, [asset.token]);
  const planApproval = otherPlansNeed + planBudget;
  // The first buy the way SipRouter.setPlan really schedules it (lib/first-buy.ts): never sooner than one interval
  // after the last buy of this asset, and an edit on the same weekday keeps the plan's current slot (audit I-04, I-05).
  const planNow = pos.recurring;
  const planDay = planNow ? slotDayOf(planNow.nextBuyAt) : undefined;
  const slotDay = slotPicked ?? (planDay !== undefined && SLOT_DAYS.some((d) => d.value === planDay) ? String(planDay) : String(DEFAULT_SLOT.day));
  const keepSlot = planNow && slotDayOf(planNow.nextBuyAt) === Number(slotDay) ? { nextBuyAt: planNow.nextBuyAt } : undefined;
  const firstBuyFor = (at: number) => planFirstBuy({ day: Number(slotDay), time: DEFAULT_SLOT.time, now: at, lastBuyAt: pos.lastBuyAt, intervalSeconds, keepSlot });
  const firstBuy = now > 0 ? firstBuyFor(now) : undefined;
  const firstPreview = firstBuy?.due ?? 0;
  const lastPreview = firstPreview > 0 && buyCountOk ? lastBuyDue(firstPreview, intervalSeconds, buyCount) : 0;
  // The keeper only runs buys of at least 1 per buy (audit W-02), so smaller plans would never run on their own.
  const belowBotMinimum = recurringAmount > 0n && recurringAmount < MIN_PLAN_USDC;
  // The SIP fee exactly as SipRouter takes it from each recurring buy: amount x fee / 10,000, rounded down.
  const feePerBuy = (recurringAmount * SIP_FEE_BPS) / 10_000n;
  const feeTotal = feePerBuy * BigInt(buyCountOk ? buyCount : 0);
  // About what one buy delivers: after the SaveEZ fee and the pool fee (each buy's real minimum is set on chain).
  const planQuote = recurringAmount > 0n ? oneTimeMinOut(recurringAmount - feePerBuy, pos.price, asset.decimals, poolFee, PLAN_SLIPPAGE_BPS) : undefined;
  const estPerBuy = planQuote?.afterFee;
  const planReason =
    baseReason ??
    (recurringIn.error
      ? "Fix the amount"
      : recurringAmount === 0n
        ? "Enter an amount"
        : belowBotMinimum
          ? `Enter at least 1 ${CASH.symbol} per buy`
          : !buyCountOk
            ? `Choose 1 to ${MAX_PLAN_BUYS} buys`
            : undefined);
  const canPlan = planReason === undefined;
  /** A finished buy or plan result belongs to the form it came from: clear it when the asset or mode changes. */
  const clearBuyStatus = () => {
    if (!buyTx.state.busy) buyTx.reset();
    // A prepared route buy belongs to the asset and amount it was made for.
    if (!routeBuy.state.busy) routeBuy.clear();
  };

  async function savePlan() {
    if (!canPlan) return;
    // Decided before sending: the plan list refreshes once the transaction lands.
    const isFirstPlan = !!me && plans.length === 0 && !firstPlanCelebrated(me);
    // The first buy is the next chosen weekday at 11:00 New York time (or later, if the last buy is too recent);
    // later buys keep that slot. 0 keeps an active plan's own slot.
    const fb = firstBuyFor(clockSeconds());
    const firstBuyAt = fb.firstBuyAt;
    const setup = planSetupCalls([{ asset, usdcPerBuy: recurringAmount, intervalSeconds, buys: buyCount, firstBuyAt }], budgets, p.routerAllowance);
    if (await buyTx.run(setup.calls, `Recurring plan saved: ${buyCount} ${buyCount === 1 ? "buy" : "buys"}. First buy ${fb.due <= clockSeconds() ? "is due now" : `on ${nyDate(fb.due)}`}, around 11:00 am New York time.`)) {
      // Confirmed on chain. The very first plan is a milestone: one burst, once (audit IN-7).
      if (isFirstPlan) fireConfettiFrom(confirmRef.current, 60);
      if (me) markFirstPlan(me);
      setPerBuy("");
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
    // An interval that is not in the list (a plan made elsewhere) is kept, as its own choice, never swapped silently.
    setIntervalDays(days);
    // The plan's own weekday is used until another is picked, so changing only the amount never moves the plan.
    setSlotPicked(undefined);
    const left = String(x.recurring!.buysLeft);
    if (BUY_CHOICES.some((c) => c.value === left)) setBuyChoice(left);
    else {
      setBuyChoice("custom");
      setCustomBuys(left);
    }
    window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };

  /** What all plans still need (each amount x buys left): the approval the plans should have. */
  const plansNeed = stillToSpend(budgets);
  const lowerApproval = () =>
    approvalTx.run(
      [approveExactCall(plansNeed, plansNeed === 0n ? "Remove the unlimited approval" : "Lower the approval to what your plans still need")],
      plansNeed === 0n ? "Approval removed." : "Approval lowered to what your plans still need.",
    );
  /** Sets the approval back to exactly what the plans need (for example after a one-time buy used part of it). */
  const fixApproval = () =>
    approvalTx.run([approveExactCall(plansNeed, "Approve what your plans still need")], "Approval set to what your plans still need.");

  const runPlan = (x: Position) => {
    if (!me) return;
    setPlanRow(x.asset.symbol);
    void plansTx.run([executePlanCall(me, x.asset)], "Recurring buy done.");
  };

  const cancelPlan = (x: Position) => {
    setPlanRow(x.asset.symbol);
    void plansTx.run(cancelPlanCalls(x.asset, budgets, p.routerAllowance), "Recurring plan cancelled.");
  };
  // A cancelled plan leaves the list, so its status then shows at the bottom of the card instead.
  const planRowShown = plans.some((x) => x.asset.symbol === planRow);
  // Which approval box (unlimited, or short of what the plans need) is on screen, if any.
  const approvalShort = !unlimitedApproval && plans.length > 0 && p.routerAllowance < plansNeed;
  const approvalBoxShown = unlimitedApproval || approvalShort;

  /** After the keeper is switched back on, tell it about every running plan again. */
  const registerAllPlans = () => {
    if (me) for (const x of plans) void registerWithKeeper(me, x.asset.token);
  };

  // ---- interest on idle cash
  const earnIn = readMoney(earnAmt);
  const earn = earnIn.value;
  const vault = p.vault ?? p.predictedVault;
  const fromWallet = earn > p.vaultUsdc ? earn - p.vaultUsdc : 0n;
  const earnOver = ready && fromWallet > p.walletUsdc;
  const earnReason = !viewer.canAct
    ? "Connect your own wallet"
    : !elig.canBuy
      ? "Confirm where you live first"
      : !ready
        ? "Loading your balances…"
        : earnIn.error
          ? "Fix the amount"
          : earn === 0n
            ? "Enter an amount"
            : earnOver
              ? `Not enough ${CASH.symbol}`
              : anyBusy
                ? "Waiting for your wallet…"
                : undefined;

  async function startEarning() {
    if (!vault || !me || earnReason) return;
    const calls: Call[] = [];
    if (!p.vault) calls.push({ label: "Create your vault", address: ADDR.factory, abi: factoryAbi, functionName: "createVault", args: [me] });
    calls.push(...(await earnTx.withApproval(ADDR.cash, vault, fromWallet, `Allow your vault to take the ${CASH.symbol}`)));
    calls.push({ label: "Start earning interest", address: vault, abi: vaultAbi, functionName: "earn", args: [earn] });
    if (await earnTx.run(calls, `Your ${CASH.symbol} is now earning interest.`)) setEarnAmt("");
  }

  const stopEarning = () =>
    p.vault &&
    me &&
    earnTx.run(
      [{ label: `Take all earning ${CASH.symbol} back`, address: p.vault, abi: vaultAbi, functionName: "stopEarning", args: [MAX_UINT, me] }],
      `${CASH.symbol} and its interest are back in your wallet.`,
    );

  // A plan made elsewhere can have a rhythm that is not in the list: it shows as its own choice, never swapped silently.
  const intervalOptions = INTERVALS.some((i) => i.value === interval)
    ? INTERVALS
    : [...INTERVALS, { value: interval, label: `${interval} days`, ariaLabel: `Every ${interval} days` }];
  const intervalText = intervalOptions.find((i) => i.value === interval)?.ariaLabel ?? "";
  const dayText = SLOT_DAYS.find((d) => String(d.value) === slotDay)?.label ?? "";
  const network: ReviewItem = { label: "Network", value: NETWORK_NAME, hint: GAS_NOTE };

  // ---- the always-visible review rows (commit pattern, docs/DESIGN.md section 7; audit IN-1)
  // The SaveEZ pool route's estimate: the pool's live quote on mainnet when there is one, else the oracle estimate.
  const saveezOut = route?.id === "saveez" && route.amountOut > 0n ? route.amountOut : estOut;
  const onceItems: ReviewItem[] = viaRouter
    ? [
        { label: "You pay", value: amount > 0n ? `$${fmtUsdc(amount)}` : "-", hint: `${CASH.symbol} from your wallet`, emphasis: true },
        {
          label: "Estimated receive",
          value: route && route.amountOut > 0n ? `${fmtAsset(route.amountOut, asset.decimals)} ${asset.symbol}` : "-",
          tip: `${route?.name}'s live quote for your amount. Not guaranteed: the swap can give a little more or less, never below the minimum.`,
        },
        {
          label: "Minimum received",
          value: "Shown when you review",
          tip: "Set from the live Chainlink price when SaveEZ builds the swap, and checked inside it. If the swap would give less, it does not go through.",
        },
        { label: "Route", value: route?.name ?? "-", hint: route?.feeNote },
        { label: "Fee", value: "$0.00 (0%)", hint: `One-time buys have no ${BRAND.name} fee` },
        { label: "Goes to", value: "Your vault", hint: `${route?.name} sends it straight there` },
        network,
      ]
    : [
        { label: "You pay", value: amount > 0n ? `$${fmtUsdc(amount)}` : "-", hint: `${CASH.symbol} from your wallet`, emphasis: true },
        {
          label: "Estimated receive",
          value: saveezOut !== undefined && amount > 0n ? `${fmtAsset(saveezOut, asset.decimals)} ${asset.symbol}` : "-",
          hint: route?.basis === "live" ? "From the pool's live quote" : pos.price ? `At $${fmtPrice(pos.price)} each` : undefined,
          tip:
            route?.basis === "live"
              ? "From the pool's live quote for your amount. Not guaranteed: the pool may fill a little higher or lower."
              : `Estimated from the ${PRICE_SOURCE} price right now, after the exchange pool's own fee${poolFee !== undefined ? ` (${fmtPct(poolFee / 100)})` : ""}. The pool may fill a little higher or lower.`,
        },
        {
          label: "Minimum received",
          value: amount > 0n && pos.price ? `${fmtAsset(minOnce, asset.decimals)} ${asset.symbol}` : "-",
          tip: `The least this buy accepts: the ${PRICE_SOURCE} price, minus the exchange pool's fee, minus ${fmtPct(MAX_BUY_SLIPPAGE_BPS)}. Checked on chain. If the pool would give less, the buy fails and nothing is taken.`,
        },
        { label: "Route", value: SAVEEZ_ROUTE_NAME, hint: "The asset's own Uniswap pool" },
        { label: "Fee", value: "$0.00 (0%)", hint: `One-time buys have no ${BRAND.name} fee` },
        {
          label: "Max price drop",
          value: fmtPct(MAX_BUY_SLIPPAGE_BPS),
          tip: `The buy fails instead of filling more than ${fmtPct(MAX_BUY_SLIPPAGE_BPS)} below the ${PRICE_SOURCE} price.`,
        },
        { label: "Goes to", value: "Your vault" },
        network,
      ];

  const planItems: ReviewItem[] = [
    {
      label: "You pay",
      value: recurringAmount > 0n ? `$${fmtUsdc(recurringAmount)} per buy` : "-",
      hint: recurringAmount > 0n && buyCountOk ? `$${fmtUsdc(planBudget)} in total over ${buyCount} ${buyCount === 1 ? "buy" : "buys"}` : undefined,
      emphasis: true,
    },
    {
      label: "You get about",
      value: estPerBuy !== undefined ? `${fmtAsset(estPerBuy, asset.decimals)} ${asset.symbol} per buy` : "-",
      hint: "At today's price, after the pool fee. Each buy uses the price when it runs.",
    },
    {
      label: "Each buy gets at least",
      value: `The ${PRICE_SOURCE} price minus ${fmtPct(PLAN_SLIPPAGE_BPS)}`,
      hint: "After the pool fee, checked at every buy",
      tip: `Worked out on chain at every buy from a fresh ${PRICE_SOURCE} price, minus the pool fee and ${fmtPct(PLAN_SLIPPAGE_BPS)}. If the pool would give less, that buy waits or is skipped and nothing is taken from your wallet.`,
    },
    {
      label: "Fee",
      value: recurringAmount > 0n ? `$${feeUsd(feePerBuy)} per buy` : "-",
      hint:
        recurringAmount > 0n && buyCountOk
          ? `Taken out of each buy, not added. $${feeUsd(feeTotal)} in total (${fmtPct(SIP_FEE_BPS)})`
          : `${fmtPct(SIP_FEE_BPS)} of each recurring buy, taken out of it`,
    },
    {
      label: "Schedule",
      value: `${intervalText}, ${dayText}s`,
      hint: "Around 11:00 am New York time",
      tip: "Scheduled buys run while the US market is open, when prices move least. The hour follows New York's clock, so it can shift by an hour when the clocks change.",
    },
    // Shown from the page clock (ticks every 10s); the transaction recomputes it at send time.
    {
      label: "First buy",
      value: firstPreview > 0 ? (firstPreview <= now ? "Now" : nyDate(firstPreview)) : "-",
      hint: firstBuy?.offSlot
        ? `The earliest this plan allows, one interval after your last buy of ${asset.symbol}. It may not fall on your chosen day.`
        : firstBuy?.waitsForLastBuy
          ? `Waits one interval after your last buy of ${asset.symbol}`
          : undefined,
    },
    {
      label: "Ends after",
      value: buyCountOk ? `${buyCount} ${buyCount === 1 ? "buy" : "buys"}` : "-",
      // The date never breaks across lines (no-break spaces inside it).
      hint: lastPreview > 0 ? `Last buy ${nyDate(lastPreview).replace(/ /g, "\u00a0")}, then it stops` : undefined,
      tip: PLAN_END_NOTE,
    },
    {
      label: "Wallet approval",
      tip: PLAN_APPROVAL_NOTE,
      value:
        planApproval === p.routerAllowance
          ? `No change: exactly $${fmtUsdc(planApproval)}`
          : unlimitedApproval
            ? `Lowered from unlimited to exactly $${fmtUsdc(planApproval)}`
            : `Exactly $${fmtUsdc(planApproval)}`,
      hint:
        planApproval !== p.routerAllowance && !unlimitedApproval && otherPlansNeed > 0n
          ? `$${fmtUsdc(planBudget)} for this plan + $${fmtUsdc(otherPlansNeed)} for your other plans`
          : undefined,
    },
    {
      label: "Runs buys",
      tip: KEEPER_NOTE,
      value: p.keeper ? (p.keeperAllowed ? `${BRAND.name} keeper, or you` : "You or your executors (keeper off)") : "You or your executors",
    },
    ...(pos.recurring
      ? [
          {
            label: "Replaces",
            value: `$${fmtUsdc(pos.recurring.usdcPerBuy)} ${intervalLabel(pos.recurring.interval).toLowerCase()}`,
            hint: `${pos.recurring.buysLeft} ${pos.recurring.buysLeft === 1 ? "buy" : "buys"} left`,
          },
        ]
      : []),
    network,
  ];

  return (
    <>
      <PageHeader
        title="Invest"
        lead="Buy into your own vault, once or on a schedule."
        aside={
          <a href={guideHref("individuals")} className={cardActionClass}>
            How investing works
          </a>
        }
      />

      <SignedOutNotice>Connect a wallet to invest.</SignedOutNotice>
      <PortfolioReadNotice p={p} networkName={NETWORK_NAME} />
      <EligibilityNotice address={viewer.canAct ? me : undefined} attested={elig.attested} geoBlocked={elig.geoBlocked} />
      {/* Testnet only (renders nothing on mainnet): free test ETH and tUSDG. */}
      {!viewer.readOnly && <TestnetFaucet />}

      <div className="grid items-start gap-4 sm:gap-6 lg:grid-cols-12">
        <Card title="Place your buy" className="lg:col-span-7">
          <AssetPicker
            positions={p.positions}
            value={symbol}
            onChange={(s) => {
              setSymbol(s);
              clearBuyStatus();
            }}
          />
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-caption text-muted">
            <span className="tabular-nums">
              In your vault: {fmtAsset(pos.idle + pos.collateral, asset.decimals)} {asset.symbol}. Wallet: ${fmtUsdc(p.walletUsdc)} {CASH.symbol}.
            </span>
            {SELL_ROUTER && viewer.canAct && pos.idle + pos.wallet > 0n && (
              <Link href={`/sell?asset=${asset.symbol}`} className="hit font-medium text-brand-ink underline-offset-4 hover:underline">
                Sell {asset.symbol}
              </Link>
            )}
            {!asset.borrowable && (
              <span className="inline-flex items-center gap-1">
                <Badge>Invest only</Badge>
                <InfoTip label="Invest only">No lending market yet, so you can&apos;t borrow against it.</InfoTip>
              </span>
            )}
          </div>

          <div className="mt-6">
            {/* The main mode switch: the "strong" tone (primary fill), DIRECTION-V3 6.3. */}
            <Segmented<Mode>
              ariaLabel="How to buy"
              tone="strong"
              value={mode}
              onChange={(m) => {
                setMode(m);
                clearBuyStatus();
              }}
              options={[
                { value: "schedule", label: "Buy on a schedule" },
                { value: "once", label: "Buy once" },
              ]}
            />
          </div>

          {mode === "once" && routeBuy.tx && !routeBuy.stale ? (
            // The checked aggregator buy, prepared for this wallet: every number from the server, then one button.
            <div className="mt-6">
              <PreparedBuyReview
                p={routeBuy}
                onBack={() => {
                  if (routeBuy.state.done) setAmt("");
                  routeBuy.clear();
                }}
              />
            </div>
          ) : mode === "once" ? (
            <div className="mt-6 grid gap-4">
              <AmountInput
                label="Amount"
                value={amt}
                onChange={setAmt}
                invalid={overWallet || !!amountIn.error}
                hint={
                  amountIn.error ? (
                    <span role="alert" className="font-medium text-danger">
                      {amountIn.error}
                    </span>
                  ) : overWallet ? (
                    <span className="font-medium text-danger">
                      Not enough {CASH.symbol} in your wallet. Lower the amount or add {CASH.symbol}.
                    </span>
                  ) : (
                    <>
                      Wallet:{" "}
                      {ready ? (
                        <FillAmount onFill={() => setAmt(usdcInput(p.walletUsdc))} label={`Use all ${CASH.symbol} in your wallet`}>
                          ${fmtUsdc(p.walletUsdc)}
                        </FillAmount>
                      ) : (
                        "…"
                      )}
                      .
                    </>
                  )
                }
              />
              <RoutePicker
                list={routes}
                selected={route?.id ?? null}
                onSelect={(id) => {
                  setPickedRoute(id);
                  routeBuy.clear();
                  clearBuyStatus();
                }}
                ticker={asset.symbol}
                decimals={asset.decimals}
                refresh={IS_TESTNET ? null : live.refresh}
                tip={
                  IS_TESTNET
                    ? `Estimated from the ${PRICE_SOURCE} price, after the pool's fee. Not guaranteed: the minimum you get is shown below. Bought straight into your vault.`
                    : undefined
                }
                loading={live.loading}
                error={live.error}
                empty={amount > 0n && !amountIn.error ? undefined : "Enter an amount to see your estimate."}
              />
              <ReviewPanel title="Your buy" items={onceItems} />
              {routeBuy.stale && <Notice tone="info">Your wallet or network changed, so the prepared buy was cleared. Review it again.</Notice>}
              {routeBuy.error && (
                <Notice tone="danger">
                  <span role="alert">{routeBuy.error}</span>
                </Notice>
              )}
              <div>
                <Button ref={confirmRef} size="lg" className="w-full" disabled={!canBuy || routeBuy.loading} onClick={buyOnce}>
                  {routeBuy.loading ? `Checking ${route?.name}…` : (onceReason ?? (viaRouter ? `Review buy via ${route?.name}` : `Buy ${asset.symbol} for $${fmtUsdc(amount)}`))}
                </Button>
                <TxStatus state={buyTx.state} />
              </div>
            </div>
          ) : (
            <div className="mt-6 grid gap-5">
              <AmountInput
                label="Each time"
                value={perBuy}
                onChange={setPerBuy}
                invalid={belowBotMinimum || !!recurringIn.error}
                hint={
                  recurringIn.error ? (
                    <span role="alert" className="font-medium text-danger">
                      {recurringIn.error}
                    </span>
                  ) : belowBotMinimum ? (
                    <span className="font-medium text-danger">Recurring buys start at 1 {CASH.symbol} per buy.</span>
                  ) : undefined
                }
              />
              <Segmented label="How often" value={interval} onChange={setIntervalDays} options={intervalOptions} />
              <Segmented
                label="Day"
                compact
                value={slotDay}
                onChange={setSlotPicked}
                options={SLOT_DAYS.map((d) => ({ value: String(d.value), label: d.label.slice(0, 3), ariaLabel: d.label }))}
              />
              <div>
                <span className="mb-1.5 block text-small font-medium text-ink-soft" id="plan-length">
                  How many buys?
                </span>
                <div role="group" aria-labelledby="plan-length" className="flex flex-wrap gap-2">
                  {BUY_CHOICES.map((d) => (
                    <Chip key={d.value} size="sm" active={buyChoice === d.value} onClick={() => setBuyChoice(d.value)}>
                      {d.label}
                    </Chip>
                  ))}
                </div>
                {buyChoice === "custom" && (
                  <div className="mt-3 max-w-56">
                    <Field
                      label="Number of buys"
                      inputMode="numeric"
                      placeholder={`1 to ${MAX_PLAN_BUYS}`}
                      suffix="buys"
                      value={customBuys}
                      onChange={(e) => setCustomBuys(e.target.value.replace(/[^\d]/g, "").slice(0, 3))}
                      aria-invalid={customBuys !== "" && !buyCountOk}
                      hint={customBuys !== "" && !buyCountOk ? <span className="font-medium text-danger">Choose 1 to {MAX_PLAN_BUYS} buys.</span> : undefined}
                    />
                  </div>
                )}
                {/* A picture of the plan's length (DIRECTION-V3 6.7.1): one dot per buy, up to 52. Decorative;
                    the count is in the chips and in the review below. */}
                {buyCountOk && (
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2" aria-hidden>
                    {/* 26 dots a row is 308px wide: more than a 320px phone's card. Phones get 13 a row. */}
                    <span className="sm:hidden">
                      <DotGrid done={0} left={buyCount} perRow={13} />
                    </span>
                    <span className="hidden sm:block">
                      <DotGrid done={0} left={buyCount} perRow={26} />
                    </span>
                    {dotScaleNote(buyCount) && <span className="text-caption text-muted">{dotScaleNote(buyCount)}</span>}
                  </div>
                )}
              </div>
              <ReviewPanel title={pos.recurring ? "Your new plan" : "Your plan"} items={planItems} />
              <div>
                <Button ref={confirmRef} size="lg" className="w-full" disabled={!canPlan} onClick={savePlan}>
                  {planReason ?? (pos.recurring ? "Replace plan" : "Start plan")}
                </Button>
                <TxStatus state={buyTx.state} />
              </div>
            </div>
          )}
        </Card>

        {/* The chart sits beside the form on large screens and behind "Show chart" on phones (audit IN-3).
            While hidden it loads nothing: the TradingView frame mounts only once its box is in view. */}
        <div className="grid gap-4 lg:sticky lg:top-28 lg:col-span-5">
          <Button
            variant="secondary"
            className="w-full lg:hidden"
            aria-expanded={showChart}
            aria-controls="invest-chart"
            onClick={() => setShowChart((v) => !v)}
          >
            {showChart ? "Hide chart" : `Show ${asset.symbol} chart`}
          </Button>
          <div id="invest-chart" className={cx(showChart ? "block" : "hidden", "lg:block")}>
            <Card>
              <PriceChart key={asset.symbol} asset={asset} testnetPrice={pos.price} />
            </Card>
          </div>
        </div>
      </div>

      <Card title="Your recurring buys" badge={plans.length > 0 ? <Badge>{plans.length} running</Badge> : undefined}>
        {unlimitedApproval && (
          <div className="mb-4">
            <Notice tone="warn">
              <p className="font-semibold">
                Your wallet lets {BRAND.name}&apos;s plan contract take an unlimited amount of your {CASH.symbol}.
              </p>
              <p className="mt-1">
                {plansNeed === 0n
                  ? "You have no plans running, so you can remove it."
                  : `Lower it to exactly what your plans still need ($${fmtUsdc(plansNeed)}). Your plans keep running.`}
              </p>
              <Button className="mt-3" size="sm" variant="secondary" disabled={!viewer.canAct || !ready || anyBusy} onClick={lowerApproval}>
                {plansNeed === 0n ? "Remove approval" : "Lower approval"}
              </Button>
            </Notice>
            <TxStatus state={approvalTx.state} />
          </div>
        )}
        {/* The approval box goes away once the approval is fixed, so its result then shows here. */}
        {!approvalBoxShown && <TxStatus state={approvalTx.state} />}
        {me && !ready ? (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              Loading your plans…
            </p>
            <Skeleton className="h-16" />
          </div>
        ) : plans.length === 0 ? (
          <Empty>No recurring buys yet. Start one above and it runs on its own.</Empty>
        ) : (
          <div className="divide-y divide-line">
            <p className="pb-3 text-caption text-muted">
              {PLAN_END_NOTE} Your plans still need ${fmtUsdc(plansNeed)} in total.
              {!unlimitedApproval && ` Approved: $${fmtUsdc(p.routerAllowance)}.`}
            </p>
            {approvalShort && (
              <div className="py-3">
                <Notice tone="warn">
                  Your wallet approval is ${fmtUsdc(plansNeed - p.routerAllowance)} short of what your plans still need, so the last buys would not run.{" "}
                  <Button size="sm" variant="secondary" disabled={!viewer.canAct || !ready || anyBusy} onClick={fixApproval}>
                    Approve ${fmtUsdc(plansNeed)}
                  </Button>
                </Notice>
                <TxStatus state={approvalTx.state} />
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
                <div key={x.asset.symbol} className="grid gap-2 py-3 first:pt-1 last:pb-1">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <AssetIcon asset={x.asset} size={32} />
                      <div>
                        <div className="text-small font-semibold tabular-nums text-ink">
                          ${fmtUsdc(r.usdcPerBuy)} into {x.asset.name} · {intervalLabel(r.interval)}
                        </div>
                        <div className="text-caption tabular-nums text-muted">
                          {r.buysLeft} {r.buysLeft === 1 ? "buy" : "buys"} left · {x.runsDone} done · {due ? "a buy is due now" : `next buy ${until(nextAt, now)}`}
                          {now > 0 && ` · last buy ${nyDate(last)}`}
                        </div>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      {/* Run now waits while the price is not fresh, the wallet holds less than one buy, or the approval is
                          smaller than one buy: the page already says why below, and the buy would only revert (audit I-10). */}
                      <Button
                        size="sm"
                        variant="secondary"
                        aria-label={`Run the ${x.asset.name} buy now`}
                        disabled={!viewer.canAct || !elig.canBuy || !ready || !due || !!waiting || short || (!unlimitedApproval && p.routerAllowance < r.usdcPerBuy) || anyBusy}
                        onClick={() => runPlan(x)}
                      >
                        Run now
                      </Button>
                      <Button size="sm" variant="ghost" aria-label={`Change the ${x.asset.name} plan`} disabled={!viewer.canAct || anyBusy} onClick={() => editPlan(x)}>
                        Change
                      </Button>
                      {/* Cancelling also lowers the approval to what the other plans need, so it waits for the plans to be read. */}
                      <Button size="sm" variant="danger" aria-label={`Cancel the ${x.asset.name} plan`} disabled={!viewer.canAct || !ready || anyBusy} onClick={() => cancelPlan(x)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                  {/* Calm, plain reasons a due buy is waiting (PriceGuard on chain decides; nothing is lost). */}
                  {waiting === "network" && status?.kind === "due" && (
                    <PlanNote>
                      The network is paused for a moment. This buy waits and runs once it is back (buys also wait an hour after a restart). If it is still paused on{" "}
                      {nyDate(status.until)}, this buy is skipped and the next one is on {nyDate(status.next + r.interval)}. Nothing is lost.
                    </PlanNote>
                  )}
                  {waiting === "paused" && status?.kind === "due" && (
                    <PlanNote>
                      Waiting for the price feed. The issuer of {x.asset.name} has paused its price feed for a corporate action, such as a stock split. The buy runs once the pause ends. If it is still paused on{" "}
                      {nyDate(status.until)}, this buy is skipped and the next one is on {nyDate(status.next + r.interval)}. Nothing is lost.
                    </PlanNote>
                  )}
                  {waiting === "stale" && status?.kind === "due" && (
                    <PlanNote>
                      Waiting for a fresh price. The reference price for {x.asset.name} is older than this plan allows, usually because its market is closed. The buy runs once a fresh price arrives. If there is none by{" "}
                      {nyDate(status.until)}, this buy is skipped and the next one is on {nyDate(status.next + r.interval)}. Nothing is lost.
                    </PlanNote>
                  )}
                  {skipped && (
                    <PlanNote>
                      {slotName(r.interval)} was skipped
                      {skipped.why === "paused"
                        ? " because the price feed was paused"
                        : skipped.why === "stale"
                          ? " because the price feed was stale"
                          : skipped.why === "network"
                            ? " because the network was paused"
                            : " because it did not run in time"}
                      ; the next one is on {nyDate(skipped.next)}. Missed buys are skipped, not caught up. Nothing was taken from your wallet.
                    </PlanNote>
                  )}
                  {due && short && <PlanNote tone="warn">Your wallet holds less than one buy. Add {CASH.symbol} to your wallet so this buy can run.</PlanNote>}
                  {planRow === x.asset.symbol && <TxStatus state={plansTx.state} />}
                </div>
              );
            })}
          </div>
        )}
        {!planRowShown && <TxStatus state={plansTx.state} />}
      </Card>

      {me && (plans.length > 0 || !p.keeperAllowed) && (
        <PlanRunners p={p} tx={runnersTx} canAct={viewer.canAct} busy={anyBusy} onKeeperOn={registerAllPlans} />
      )}

      {/* A separate product, so it waits folded at the bottom (audit IN-6). What is earning shows on the closed row. */}
      <details className="group rounded-lg border border-line bg-surface">
        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-4 py-3 sm:px-6 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0">
            <span className="block text-subhead font-semibold text-ink">Earn interest on idle {CASH.symbol}</span>
            <span className="block text-caption tabular-nums text-muted">
              {p.earning > 0n ? `Earning now: $${fmtUsdc(p.earning, 4)}. ` : ""}Variable, not guaranteed.
            </span>
          </span>
          <svg aria-hidden viewBox="0 0 20 20" className="h-4 w-4 shrink-0 text-ink transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none">
            <path d="M5 7.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" />
          </svg>
        </summary>
        <div className="border-t border-line px-4 py-4 sm:px-6 sm:pb-6">
          <p className="max-w-prose text-small text-muted">
            {IS_TESTNET
              ? `Lends idle vault ${CASH.symbol} to a SaveEZ test vault that stands in for the Steakhouse ${CASH.symbol} vault on ${NETWORK_NAME}. Test money only. Variable, not guaranteed.`
              : `Lends idle vault ${CASH.symbol} to the Steakhouse ${CASH.symbol} vault, a Morpho vault on ${NETWORK_NAME} run by an outside curator. Variable, not guaranteed.`}
            {EARN_FEE_BPS > 0n ? ` ${BRAND.name} fee ${feeLabel(EARN_FEE_BPS)} a year, taken only from the interest.` : ""}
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
              aria-invalid={!!earnIn.error || earnOver || undefined}
              hint={
                earnIn.error ? (
                  <span role="alert" className="font-medium text-danger">
                    {earnIn.error}
                  </span>
                ) : earnOver ? (
                  <span role="alert" className="font-medium text-danger">
                    Your vault and wallet together hold ${fmtUsdc(p.vaultUsdc + p.walletUsdc)} {CASH.symbol}. Lower the amount.
                  </span>
                ) : (
                <>
                  {fromWallet > 0n ? `${fmtUsdc(fromWallet)} ${CASH.symbol} will come from your wallet.` : `Uses ${CASH.symbol} already in your vault first.`}{" "}
                  {p.vaultUsdc > 0n && (
                    <>
                      Idle in vault: <FillAmount onFill={() => setEarnAmt(usdcInput(p.vaultUsdc))}>${fmtUsdc(p.vaultUsdc)}</FillAmount>{" "}
                    </>
                  )}
                  Vault and wallet:{" "}
                  <FillAmount onFill={() => setEarnAmt(usdcInput(p.vaultUsdc + p.walletUsdc))}>${fmtUsdc(p.vaultUsdc + p.walletUsdc)}</FillAmount>
                </>
                )
              }
            />
            <Button variant="secondary" disabled={earnReason !== undefined} onClick={startEarning}>
              {earnReason === "Waiting for your wallet…" || earnReason === undefined ? "Start earning" : earnReason}
            </Button>
            <Button variant="secondary" disabled={!viewer.canAct || !ready || p.earning === 0n || anyBusy} onClick={stopEarning}>
              Take it all back
            </Button>
          </div>
          <TxStatus state={earnTx.state} />
        </div>
      </details>

      {/* The old "Compare prices on Markets" line is gone (declutter): Markets is one click away in the sidebar. */}
    </>
  );
}
