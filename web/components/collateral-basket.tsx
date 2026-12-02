"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AmountInput } from "@/components/app/amount-input";
import { SuccessCheck } from "@/components/fx/game-ui";
import { useViewer } from "@/components/providers";
import {
  AssetIcon,
  Badge,
  BeforeAfter,
  Button,
  Card,
  Chip,
  DimCents,
  FillAmount,
  LabelTip,
  Notice,
  ReviewPanel,
  RiskNote,
  Segmented,
  SplitBar,
  Stat,
  TxStatus,
  cx,
  splitColor,
  type ReviewItem,
} from "@/components/ui";
import { BRAND } from "@/lib/brand";
import { HIGH_CAP_BPS, LEVELS, borrowCalls, createVaultCall, legOf, lockCalls, repayApprovalAmount, repayCalls, type Level } from "@/lib/actions";
import { apyPpm, splitBorrow, splitRepay, summarize, yearly } from "@/lib/basket";
import { MAX_UINT, ADDR, BORROW_FEE_BPS, feeLabel } from "@/lib/contracts";
import { CASH, IS_TESTNET, NETWORK_NAME } from "@/lib/network";
import { assetForUsdc, assetValue, fmtAsset, fmtHealth, fmtUsdc, parseUsdc, usdcInput } from "@/lib/format";
import type { Portfolio, Position } from "@/lib/usePortfolio";
import { vaultBatch } from "@/lib/batch";
import { useTx, type Call } from "@/lib/useTx";

/**
 * Approximate yearly dividend of the listed share each Robinhood token tracks, in basis points (gross),
 * keyed on the asset symbol. Robinhood stock tokens pass dividends on through an on-chain multiplier
 * (uiMultiplier: the token's feed price already includes it), so locked tokens keep earning them.
 * Rough figures for an estimate only. What reaches holders is less: see NET_DIVIDEND_PER_MILLE.
 */
const DIVIDEND_BPS: Record<string, number> = {
  AAPL: 40,
  NVDA: 2,
  GOOGL: 30,
  SPY: 120,
  SPCX: 0,
  META: 30,
  MSFT: 70,
  QQQ: 55,
  AMD: 0,
  TSLA: 0,
};

/**
 * Share of a gross dividend assumed to reach a token holder: US withholding tax (up to 30%, lower under
 * some tax treaties) and any issuer costs are taken before it is reinvested through the multiplier.
 * 66.5% is the cautious case; Robinhood's exact deductions are not published per token.
 */
const NET_DIVIDEND_PER_MILLE = 665;

export type Tab = "lock" | "borrow" | "repay";

/**
 * Borrow presets as a share of the liquidation limit (the loan size at which Morpho liquidates).
 * Borrowing that share leaves the loan safe until prices fall by the rest: 30% survives a 70% drop.
 *
 * Why these numbers (research, November 16, 2026): brokers lend up to 50% of a stock's value with
 * a call at 75% (about 67% of the call line), and less for a single stock; banks lend 30 to 50%
 * against one stock. Morpho's liquidation bonus is fixed per market, about 12.7% of the seized
 * collateral at a 62.5% limit, and tokenized stocks do not trade at weekends. So the top level stays
 * at 65%, below the broker line. The vault default cap is 50% (Mid); High raises it to 65% only when
 * the amount needs it. The contract allows up to 85% for someone who types their own setting.
 */
// LEVELS and HIGH_CAP_BPS live in lib/actions.ts, shared with the chat assistant.
const WAD = 10n ** 18n;
/** Price fall a loan survives, in whole percent, from its health (WAD). */
const dropOf = (health: bigint | undefined) => (health === undefined || health === 0n ? 100 : Math.max(0, 100 - Number((100n * WAD) / health)));

const toNum = (v: bigint | undefined) => (v === undefined ? undefined : Number(v / 10n ** 14n) / 10_000);

/** Gas line for the Network row. */
const GAS_NOTE = IS_TESTNET ? "Gas paid in test ETH" : "Gas paid in ETH";

/**
 * A fee in dollars: up to 4 decimals so a small nonzero fee never reads $0.00 (fmtUsdc truncates), with
 * trailing zeros past the cents trimmed ("0.015", "1.20"). Same as Invest.
 */
const feeUsd = (v: bigint) => fmtUsdc(v, 4).replace(/^(.*\.\d{2}\d*?)0+$/, "$1");

/** Dollars with thousands separators and two decimals, for display only. */
const usd2 = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** One market of the basket, as the basket maths sees it (lib/actions.ts). Re-exported so Portfolio shows the same numbers. */
export { legOf };

/** What a collateral row offers: its status, or a way to lock more. Says where the tokens come from. */
function UseAction({ x, free, onAdd }: { x: Position; free: bigint; onAdd: () => void }) {
  const from = x.idle === 0n ? "from wallet" : x.wallet === 0n ? "" : "from vault and wallet";
  if (x.collateral > 0n)
    return (
      <span className="inline-flex items-center gap-2">
        {free > 0n && (
          <button type="button" onClick={onAdd} className="hit text-caption font-semibold text-ink hover:text-brand-ink">
            Add more
          </button>
        )}
        <Badge>Collateral</Badge>
      </span>
    );
  if (x.transfersPaused) return <span className="text-caption text-warn">Transfers paused by the issuer</span>;
  if (free > 0n)
    return (
      <button type="button" onClick={onAdd} className="press-flat min-h-11 whitespace-nowrap rounded-md px-2 text-small font-semibold text-ink hover:bg-hover sm:min-h-9">
        {from ? `Add ${from}` : "Add"}
      </button>
    );
  return <span className="text-caption text-muted">None free</span>;
}

/** Free tokens the person can lock: idle in the vault, then the wallet. Nothing while transfers are paused. */
function freeOf(pos: Position) {
  return pos.transfersPaused ? 0n : pos.idle + pos.wallet;
}

export function CollateralBasket({
  p,
  head,
  initialTab = "borrow",
}: {
  p: Portfolio;
  /** Breadcrumb and title, shown above the figures. */
  head?: ReactNode;
  /** Which action the panel opens on, for links such as /borrow?tab=repay. */
  initialTab?: Tab;
}) {
  const viewer = useViewer();
  const tx = useTx();
  const me = viewer.address;
  const vault = p.vault;
  const cap = p.borrowCapBps;
  const levelId = useId();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [lockUsd, setLockUsd] = useState<Record<string, string>>({});
  const [borrowAmt, setBorrowAmt] = useState("");
  const [level, setLevel] = useState<Level | null>(null);
  const [repayAmt, setRepayAmt] = useState("");
  // Set once a full repayment is confirmed on chain: shows the check until the next edit.
  const [repaidAll, setRepaidAll] = useState(false);

  // Only assets with a lending market can be locked and borrowed against.
  const positions = p.positions.filter((x) => x.asset.borrowable);
  const legs = positions.map((x) => legOf(x));
  const now = summarize(legs, cap);
  // True when market cash, not the borrow cap, is what stops a bigger loan.
  const cashLimited = now.locked > 0n && now.available < (now.limit > now.debt ? now.limit - now.debt : 0n);
  const earnings = yearly(positions.map((x, i) => ({ ...legs[i], dividendBps: ((DIVIDEND_BPS[x.asset.symbol] ?? 0) * NET_DIVIDEND_PER_MILLE) / 1000, ratePerSecond: x.ratePerSecond })), BORROW_FEE_BPS);
  const feesOwed = p.totalBorrowFees;
  const owedTotal = now.debt + feesOwed;

  // ---- lock: dollars per asset to token amounts, capped by what is free
  const lockPlan = positions.map((x) => {
    const usd = parseUsdc(lockUsd[x.asset.symbol] ?? "");
    const free = freeOf(x);
    let wanted = x.price ? assetForUsdc(usd, x.price, x.asset.decimals) : 0n;
    // Round up by the smallest unit so "$10" locks $10.00, not $9.99.
    if (x.price && usd > 0n && assetValue(wanted, x.price, x.asset.decimals) < usd) wanted += 1n;
    const amount = wanted > free ? free : wanted;
    const value = x.price ? assetValue(amount, x.price, x.asset.decimals) : 0n;
    return { pos: x, usd, amount, value, tooMuch: wanted > free + 1n };
  });
  const lockTotal = lockPlan.reduce((a, l) => a + l.value, 0n);
  const afterLock = summarize(positions.map((x, i) => legOf(x, lockPlan[i].value)), cap);

  // ---- borrow and repay: one amount, split across the markets
  const highCap = cap > HIGH_CAP_BPS ? cap : HIGH_CAP_BPS;
  const highRoom = summarize(legs, highCap).available;
  // Each level: its full size (max borrow, loan-to-value, the fall it survives) and what the market's
  // cash allows right now. Clicking fills in what can actually be borrowed.
  const levelInfo = LEVELS.map((l) => {
    const target = (now.maxDebt * l.pct) / 100n;
    const want = target > now.debt ? target - now.debt : 0n;
    const room = l.pct * 100n > cap ? highRoom : now.available;
    const amount = want < room ? want : room;
    const split = amount > 0n ? splitBorrow(amount, legs, highCap) : undefined;
    const after = split ? summarize(positions.map((x, i) => legOf(x, 0n, split[i])), highCap) : undefined;
    return {
      ...l,
      want,
      amount,
      ltv: now.locked > 0n ? Number((target * 1000n) / now.locked) / 10 : 0,
      reached: want <= 10_000n,
      cashShort: room + 10_000n < want,
      drop: dropOf(after?.weakest),
    };
  });
  function pickLevel(key: Level, amount: bigint) {
    setLevel(key);
    setBorrowAmt(usdcInput(amount));
  }
  const borrow = parseUsdc(borrowAmt);
  // The vault cap is raised to 65% only for High risk, and only when the amount needs it.
  const raiseCap = level === "high" && borrow > now.available && cap < HIGH_CAP_BPS;
  const borrowCap = raiseCap ? HIGH_CAP_BPS : cap;
  const upTo = level === "high" ? highRoom : now.available;
  const borrowSplit = splitBorrow(borrow, legs, borrowCap);
  const afterBorrow = borrowSplit ? summarize(positions.map((x, i) => legOf(x, 0n, borrowSplit[i])), borrowCap) : undefined;
  const repayAll = repayAmt.trim() === "" ? false : parseUsdc(repayAmt) >= owedTotal;
  const repay = parseUsdc(repayAmt);
  const repaySplit = splitRepay(repay, legs, cap);

  const parts = positions
    .map((x, i) => ({ key: x.asset.symbol, value: Number(legs[i].value), color: x.asset.color, label: x.asset.name }))
    .filter((x) => x.value > 0);

  function fillEach(dollars: string) {
    setLockUsd(Object.fromEntries(positions.filter((x) => freeOf(x) > 0n && x.price).map((x) => [x.asset.symbol, dollars])));
  }

  function fillMax() {
    setLockUsd(
      Object.fromEntries(
        positions
          .filter((x) => freeOf(x) > 0n && x.price)
          .map((x) => [x.asset.symbol, fmtUsdc(assetValue(freeOf(x), x.price!, x.asset.decimals)).replace(/,/g, "")]),
      ),
    );
  }

  async function doLock() {
    // The vault's address is known before it exists, so a first lock can create it in the same flow.
    const vault = p.vault ?? p.predictedVault;
    if (!vault || !me) return;
    const calls: Call[] = [];
    if (!p.vault) calls.push(createVaultCall(me));
    for (const l of lockPlan) {
      if (l.amount === 0n) continue;
      const a = l.pos.asset;
      const fromIdle = l.amount < l.pos.idle ? l.amount : l.pos.idle;
      const fromWallet = l.amount - fromIdle;
      const approval = fromWallet > 0n ? await tx.withApproval(a.token, vault, fromWallet, `Allow your vault to take your ${a.name}`) : [];
      // Deposits never lock themselves, so lock everything chosen here.
      calls.push(...lockCalls(vault, a, fromIdle, fromWallet, approval));
    }
    const lockLabel = `Lock $${fmtUsdc(lockTotal)} as collateral`;
    if (await tx.run(vaultBatch(vault, calls, lockLabel), `Locked $${fmtUsdc(lockTotal)} as collateral.`)) setLockUsd({});
  }

  async function doBorrow() {
    if (!vault || !me || !borrowSplit) return;
    const calls: Call[] = borrowCalls(vault, positions.map((x, i) => ({ asset: x.asset, usdc: borrowSplit[i] })), me, raiseCap);
    if (await tx.run(vaultBatch(vault, calls, "Borrow across your locked assets"), `Borrowed. The ${CASH.symbol} is in your wallet.`)) {
      setBorrowAmt("");
      setLevel(null);
    }
  }

  async function doRepay(all: boolean) {
    if (!vault) return;
    // Repaying all covers each loan plus its SaveEZ fee (paid first), with room for interest that
    // builds up until the transaction lands.
    const amounts = all ? positions.map((x) => x.debt + x.fee) : repaySplit;
    const total = amounts.reduce((a, b) => a + b, 0n);
    const approve = repayApprovalAmount(total, all);
    const calls: Call[] = [
      ...(await tx.withApproval(ADDR.usdc, vault, approve, `Allow your vault to take the ${CASH.symbol}`)),
      ...repayCalls(vault, positions.map((x, i) => ({ asset: x.asset, usdc: amounts[i] })), all),
    ];
    if (await tx.run(vaultBatch(vault, calls, all ? "Repay every loan" : "Repay your loans"), all ? "Loan fully repaid." : "Repayment made.")) {
      setRepayAmt("");
      // A confirmed full payoff gets the check mark. No confetti: repaying is routine and can happen
      // many times, and there is no repaid-loan milestone in lib/game.ts (docs/DESIGN.md section 6).
      if (all) setRepaidAll(true);
    }
  }

  const busy = tx.state.busy;
  const weakestPos = positions.find((x) => x.debt > 0n && x.health !== undefined && x.health === positions.filter((y) => y.debt > 0n).reduce((m, y) => (y.health! < m ? y.health! : m), MAX_UINT));

  // ---- display only: rates and the before and after summary
  const fee = Number(BORROW_FEE_BPS) / 100;
  const weighted = (items: { rate?: bigint; w: bigint }[]) => {
    const sum = items.reduce((a, x) => a + x.w, 0n);
    return sum > 0n ? items.reduce((a, x) => a + apyPpm(x.rate) * Number(x.w), 0) / Number(sum) / 10_000 : undefined;
  };
  const rateNow =
    weighted(positions.map((x) => ({ rate: x.ratePerSecond, w: x.debt }))) ??
    weighted(positions.map((x, i) => ({ rate: x.ratePerSecond, w: legs[i].value }))) ??
    (positions.length ? positions.reduce((a, x) => a + apyPpm(x.ratePerSecond), 0) / positions.length / 10_000 : 0);
  const borrowMorpho = borrowSplit ? weighted(positions.map((x, i) => ({ rate: x.ratePerSecond, w: borrowSplit[i] }))) : undefined;
  const healthTone = (h: bigint | undefined) => {
    const n = toNum(h);
    return n === undefined ? undefined : n < 1 ? ("danger" as const) : n < 1.25 ? ("warn" as const) : ("grow" as const);
  };
  const locked = positions.filter((x, i) => legs[i].value > 0n).sort((a, b) => (b.collateral > a.collateral ? 1 : -1));
  const rows = [...positions].sort((a, b) => (b.value > a.value ? 1 : b.value < a.value ? -1 : 0));
  const repayLeft = repay >= owedTotal ? 0n : owedTotal - repay;
  // Every Robinhood token tracks a stock or an ETF, so any locked asset can gap at the Monday open.
  const stocksLocked = positions.some((x) => x.collateral > 0n);

  const panelRef = useRef<HTMLElement>(null);
  // While a field has focus (the phone keyboard is open), the sticky action bar steps aside.
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const isField = (t: EventTarget | null) => t instanceof HTMLElement && t.matches("input, select, textarea");
    const onIn = (e: FocusEvent) => setTyping(isField(e.target));
    const onOut = (e: FocusEvent) => setTyping(isField(e.relatedTarget));
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    return () => {
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
    };
  }, []);
  function openPanel(next: Tab, focusId?: string) {
    setTab(next);
    requestAnimationFrame(() => {
      if (window.matchMedia("(max-width: 1023px)").matches) panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      if (focusId) {
        // The id sits on the input itself (lock rows) or on a wrapper around AmountInput (borrow, repay).
        const el = document.getElementById(focusId);
        (el?.matches("input") ? el : el?.querySelector("input"))?.focus({ preventScroll: true });
      }
    });
  }

  // ---- the calm health line under the figures: the figure, plain words, what to do (never a deadline)
  const weakHealth = now.weakest ?? now.health;
  const weakNum = toNum(weakHealth);
  const weakName = locked.length > 1 && weakestPos ? `Your weakest loan (${weakestPos.asset.name}) has health` : "Health";

  // ---- why each button is off, as its label (audit IN-4). Repay is an exit: never gated by the
  // attestation or the country. Borrow and lock are checked at send time in useTx, as before.
  const walletReason = !viewer.canAct ? "Connect your own wallet" : busy ? "Waiting for your wallet…" : undefined;
  const borrowReason =
    walletReason ?? (!vault ? "No vault yet" : borrow === 0n ? "Enter an amount" : !borrowSplit ? "More than you can borrow" : undefined);
  const repayReason = walletReason ?? (!vault ? "No vault yet" : now.debt === 0n ? "No loan to repay" : repay === 0n ? "Enter an amount" : undefined);
  const lockReason = walletReason ?? (!(vault ?? p.predictedVault) ? "Loading your vault…" : lockTotal === 0n ? "Enter an amount to lock" : undefined);
  const network: ReviewItem = { label: "Network", value: NETWORK_NAME, hint: GAS_NOTE };

  const borrowing = borrow > 0n && afterBorrow !== undefined;
  const morphoRate = borrowMorpho ?? rateNow;
  const feeYear = (borrow * BORROW_FEE_BPS) / 10_000n;
  const splitRow = (amounts: bigint[]) => (
    <span className="inline-flex flex-wrap justify-end gap-x-3 gap-y-1">
      {positions.map((x, i) =>
        amounts[i] > 0n ? (
          <span key={x.asset.symbol} className="inline-flex items-center gap-1.5">
            <AssetIcon asset={x.asset} size={16} />${fmtUsdc(amounts[i])}
          </span>
        ) : null,
      )}
    </span>
  );

  const borrowItems: ReviewItem[] = [
    { label: "You receive", value: borrow > 0n ? `$${fmtUsdc(borrow)}` : "-", hint: `${CASH.symbol} to your wallet, in full`, emphasis: true },
    { label: "Loan", value: <BeforeAfter from={`$${fmtUsdc(now.debt)}`} to={borrowing ? `$${fmtUsdc(afterBorrow.debt)}` : undefined} /> },
    {
      label: "Health",
      value: (
        <BeforeAfter
          from={now.health !== undefined ? fmtHealth(now.health) : "-"}
          to={borrowing ? fmtHealth(afterBorrow.health) : undefined}
          tone={borrowing ? healthTone(afterBorrow.health) : undefined}
        />
      ),
      hint: borrowing ? `Liquidation after about a ${dropOf(afterBorrow.weakest)}% price fall` : "Liquidation at 1.00",
      tip: borrowing
        ? `Weakest asset after this borrow: ${fmtHealth(afterBorrow.weakest)}.${stocksLocked ? " Stocks and ETFs don't trade at weekends, so prices can jump on Monday. A liquidation costs about 12.7% of the collateral taken." : ""}`
        : "At 1.00, part of your collateral can be sold to repay the loan.",
    },
    { label: "Available to borrow", value: <BeforeAfter from={`$${fmtUsdc(now.available)}`} to={borrowing ? `$${fmtUsdc(afterBorrow.available)}` : undefined} /> },
    {
      label: "Interest",
      value: `${morphoRate.toFixed(2)}% a year, variable`,
      hint: borrow > 0n ? `About $${usd2((Number(borrow) / 1e6) * (morphoRate / 100))} a year on this amount` : "Paid to lenders, compounding",
      tip: "Morpho interest, compounding, paid to lenders. It moves with how much of the market is lent out.",
    },
    ...(fee > 0
      ? [
          {
            label: `${BRAND.name} fee`,
            value: borrow > 0n ? `About $${feeUsd(feeYear)} a year` : `${feeLabel(BORROW_FEE_BPS)} a year`,
            hint: `${feeLabel(BORROW_FEE_BPS)} a year on this amount, paid when you repay`,
          },
        ]
      : []),
    ...(borrowing && borrowSplit
      ? [{ label: "Split", value: splitRow(borrowSplit), tip: "Your borrow is split across your locked assets so each part has the same health." }]
      : []),
    network,
  ];

  const repayItems: ReviewItem[] = [
    { label: "You repay", value: repay > 0n ? `$${fmtUsdc(repay)}` : "-", hint: `${CASH.symbol} from your wallet`, emphasis: true },
    { label: "Owed", value: <BeforeAfter from={`$${fmtUsdc(owedTotal)}`} to={repay > 0n ? `$${fmtUsdc(repayLeft)}` : undefined} /> },
    { label: "Health now", value: now.health !== undefined ? fmtHealth(now.health) : "No loan", hint: now.health !== undefined ? "Goes up as you repay" : undefined },
    ...(feesOwed >= 100n ? [{ label: `${BRAND.name} fee`, value: `$${fmtUsdc(feesOwed, 4)}`, hint: "Paid first, before the loan" }] : []),
    ...(repay > 0n && !repayAll ? [{ label: "Split", value: splitRow(repaySplit), tip: "Pays down the parts closest to their limit first." }] : []),
    network,
  ];

  const lockItems: ReviewItem[] = [
    { label: "You lock", value: `$${fmtUsdc(lockTotal)}`, hint: "Stays in your vault as collateral", emphasis: true },
    { label: "Locked", value: <BeforeAfter from={`$${fmtUsdc(now.locked)}`} to={lockTotal > 0n ? `$${fmtUsdc(afterLock.locked)}` : undefined} /> },
    { label: "Available to borrow", value: <BeforeAfter from={`$${fmtUsdc(now.available)}`} to={lockTotal > 0n ? `$${fmtUsdc(afterLock.available)}` : undefined} /> },
    { label: "Fee", value: "None" },
    ...(!vault ? [{ label: "Vault", value: "Created in the same step" }] : []),
    network,
  ];

  return (
    <div className="grid gap-x-8 gap-y-8 lg:grid-cols-[minmax(0,1fr)_384px] lg:grid-rows-[auto_1fr] lg:items-start">
      {/* Market header and figures */}
      <div className="min-w-0 lg:col-start-1 lg:row-start-1">
        {head}
        <div className="mt-6 grid grid-cols-2 gap-x-6 gap-y-6 sm:mt-8 sm:grid-cols-4">
          <Stat big label="Your loan" value={<DimCents text={`$${fmtUsdc(now.debt)}`} />} hint={`${fmtUsdc(owedTotal)} ${CASH.symbol} owed`} />
          <Stat
            big
            label="Available to borrow"
            tone="brand"
            tip={cashLimited ? `The lending markets have only $${fmtUsdc(highRoom)} to lend right now.` : "The most you can borrow now, within your borrow limit."}
            value={<DimCents text={`$${fmtUsdc(now.available)}`} />}
            hint={cashLimited ? <span className="text-warn">Limited by market cash</span> : `of $${fmtUsdc(now.limit > now.debt ? now.limit - now.debt : 0n)} max`}
          />
          <Stat
            big
            label="Borrow rate"
            tip={`${rateNow.toFixed(2)}% Morpho interest, compounding, paid to lenders${fee > 0 ? `, plus a ${feeLabel(BORROW_FEE_BPS)} yearly ${BRAND.name} fee paid when you repay` : ""}. It moves with how much of the market is lent out.`}
            value={`${(rateNow + fee).toFixed(2)}%`}
            hint="a year, variable"
          />
          <Stat
            big
            label="Health"
            tone={healthTone(now.health)}
            tip="Health of all your loans together. Each asset is its own market and can be liquidated on its own if its price falls far."
            value={now.health !== undefined ? fmtHealth(now.health) : <span className="text-muted">-</span>}
            hint={
              now.health === undefined ? (
                "No loan"
              ) : weakestPos && locked.length > 1 ? (
                <LabelTip
                  label={`Weakest: ${weakestPos.asset.name} ${fmtHealth(now.weakest)}`}
                  tip="Each asset can be liquidated on its own, so watch the weakest one."
                />
              ) : (
                "Liquidation at 1.00"
              )
            }
          />
        </div>

        {/* Health in plain words: the figure, what it means, what to do. No deadline: there is no forced repayment. */}
        {now.debt > 0n && weakNum !== undefined && (
          <div className="mt-6">
            {weakNum < 1 ? (
              <Notice tone="danger">
                {weakName} {fmtHealth(weakHealth)}: part of your collateral can be sold now to repay the loan. Repay some or add collateral to stop it.
              </Notice>
            ) : weakNum < 1.25 ? (
              <Notice tone="warn">
                {weakName} {fmtHealth(weakHealth)}: close to liquidation. A price fall of about {dropOf(weakHealth)}% would start it. To make it safer, repay
                some or add collateral.
              </Notice>
            ) : (
              <p className="text-small text-muted">
                {weakName} {fmtHealth(weakHealth)}: healthy. It survives a price fall of about {dropOf(weakHealth)}%. There is no repayment date: repay any
                amount whenever you like.
              </p>
            )}
          </div>
        )}
      </div>

      {/* Action panel (Flat card; the one chartreuse button on the page is inside it) */}
      <aside
        ref={panelRef}
        aria-label="Borrow and repay"
        className="min-w-0 scroll-mt-28 rounded-lg border border-line bg-surface p-4 lg:sticky lg:top-20 lg:col-start-2 lg:row-span-2 lg:row-start-1"
      >
        {/* The main mode switch: the one selected option allowed in chartreuse (docs/DESIGN.md section 2). */}
        <Segmented<Tab>
          ariaLabel="Action"
          tone="brand"
          compact
          value={tab}
          onChange={(t) => {
            setTab(t);
            setRepaidAll(false);
          }}
          options={[
            { value: "borrow", label: "Borrow" },
            { value: "repay", label: "Repay" },
            { value: "lock", label: "Add collateral" },
          ]}
        />

        {tab === "borrow" && (
          <div className="mt-4 grid gap-4">
            <div className="rounded-md bg-sunken px-3 py-3">
              <div className="flex items-center justify-between text-small text-muted">
                <LabelTip
                  label="Collateral"
                  tip="Lock any mix of assets as collateral, then borrow against the total. New buys stay free until you lock them. Locking more makes a loan safer."
                />
                <span className="figure text-ink">${fmtUsdc(now.locked)}</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {locked.length === 0 ? (
                  <span className="text-small text-muted">Nothing locked yet.</span>
                ) : (
                  locked.slice(0, 3).map((x) => (
                    <span key={x.asset.symbol} className="inline-flex h-7 items-center gap-1.5 rounded-sm border border-line bg-surface pl-1 pr-2 text-caption font-medium text-ink">
                      <AssetIcon asset={x.asset} size={20} />
                      {x.asset.name}
                    </span>
                  ))
                )}
                {locked.length > 3 && <span className="text-caption text-muted">+{locked.length - 3}</span>}
              </div>
            </div>

            {now.locked === 0n ? (
              <>
                <p className="text-small text-muted">Lock some of your stock as collateral first. Then you can borrow {CASH.symbol} against it.</p>
                <Button size="lg" className="w-full" onClick={() => openPanel("lock")}>
                  Lock collateral first
                </Button>
              </>
            ) : (
              <>
                {/* Risk level (audit BR-5): Flat options with a sub-label each; selected is ink, not chartreuse. */}
                <div>
                  <span id={levelId} className="mb-1.5 block text-small font-medium text-ink-soft">
                    Risk level
                  </span>
                  <div role="group" aria-labelledby={levelId} className="grid grid-cols-3 gap-2">
                    {levelInfo.map((l) => {
                      const active = level === l.key;
                      return (
                        <button
                          key={l.key}
                          type="button"
                          aria-pressed={active}
                          disabled={l.reached || l.amount === 0n}
                          onClick={() => pickLevel(l.key, l.amount)}
                          className={cx(
                            "press-flat min-h-11 rounded-md border px-2.5 py-2 text-left transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60",
                            active ? "border-ink bg-ink text-canvas" : "border-line-strong bg-surface text-ink hover:bg-hover",
                          )}
                        >
                          <span className={cx("block text-caption font-semibold", active ? "text-canvas" : l.tone)}>{l.label}</span>
                          {l.reached ? (
                            <span className={cx("mt-0.5 block text-caption", active ? "text-canvas" : "text-muted")}>Already past this level</span>
                          ) : (
                            <>
                              <span className="figure mt-0.5 block text-small">${fmtUsdc(l.cashShort ? l.amount : l.want)}</span>
                              <span className={cx("block text-caption", active ? "text-canvas" : "text-muted")}>
                                {l.cashShort ? "Market cash" : `Liquidation after a ${100 - Number(l.pct)}% drop`}
                              </span>
                            </>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {levelInfo.some((l) => l.cashShort && !l.reached) && (
                    <p className="mt-2 text-caption text-warn">Markets can lend only ${fmtUsdc(highRoom)} right now.</p>
                  )}
                </div>

                <div id="borrow-amount">
                  <AmountInput
                    label="Amount to borrow"
                    quick={[]}
                    value={borrowAmt}
                    onChange={(v) => {
                      setBorrowAmt(v);
                      setLevel(null);
                    }}
                    invalid={borrow > 0n && !borrowSplit}
                    unitNote={`You receive ${CASH.symbol}.`}
                    hint={
                      borrow > 0n && !borrowSplit ? (
                        <span className="font-medium text-danger">More than you can borrow. Lock more first.</span>
                      ) : (
                        <>
                          Available{level === "high" && upTo > now.available ? " at High risk" : ""}:{" "}
                          <FillAmount onFill={() => setBorrowAmt(usdcInput(upTo))} label="Borrow the most available">
                            ${fmtUsdc(upTo)}
                          </FillAmount>
                          .
                        </>
                      )
                    }
                  />
                </div>

                <ReviewPanel title="Your loan" items={borrowItems} />

                {/* Warnings only when they apply. */}
                {level === "high" && stocksLocked && (
                  <p className="text-caption text-danger">
                    Stocks and ETFs don&apos;t trade at weekends, so prices can jump on Monday. A liquidation costs about 12.7% of the collateral taken.
                  </p>
                )}
                {raiseCap && <p className="text-caption text-danger">Also raises your borrow limit from {Number(cap) / 100}% to 65% of the maximum.</p>}
                {level === "high" && !p.emergencyRule && (p.schedulesPayingMe.length > 0 || p.claims.length > 0) && (
                  <p className="text-caption text-muted">
                    <LabelTip label="Consider the emergency rule" tip="Optional. Sends part of a payday to this collateral when the loan gets close to liquidation." />
                  </p>
                )}

                <Button size="lg" className="w-full" disabled={borrowReason !== undefined} onClick={doBorrow}>
                  {borrowReason ?? `Borrow ${fmtUsdc(borrow)} ${CASH.symbol}`}
                </Button>
              </>
            )}
          </div>
        )}

        {tab === "repay" && (
          <div className="mt-4 grid gap-4">
            <div id="repay-amount">
              <AmountInput
                label="Amount to repay"
                quick={[]}
                value={repayAmt}
                onChange={(v) => {
                  setRepayAmt(v);
                  setRepaidAll(false);
                }}
                unitNote={`Paid in ${CASH.symbol} from your wallet.`}
                hint={
                  owedTotal > 0n ? (
                    <>
                      Owed:{" "}
                      <FillAmount onFill={() => setRepayAmt(usdcInput(owedTotal))} label="Repay everything owed">
                        ${fmtUsdc(owedTotal)}
                      </FillAmount>
                      .
                    </>
                  ) : (
                    "No loan right now."
                  )
                }
              />
            </div>

            <ReviewPanel title="Your repayment" items={repayItems} note="No penalty and no repayment date. Repay any amount, any time." />

            <div className="grid grid-cols-[1fr_1.4fr] gap-2">
              <Button size="lg" variant="secondary" disabled={!viewer.canAct || !vault || now.debt === 0n || busy} onClick={() => doRepay(true)}>
                Repay all
              </Button>
              <Button size="lg" disabled={repayReason !== undefined} onClick={() => doRepay(repayAll)}>
                {repayReason ?? `Repay ${fmtUsdc(repay)} ${CASH.symbol}`}
              </Button>
            </div>
            {repaidAll && !busy && (
              <div className="flex items-center gap-3 rounded-md bg-sunken px-4 py-3">
                <SuccessCheck size={40} />
                <div className="text-small">
                  <div className="font-semibold text-ink">Loan fully repaid</div>
                  <div className="text-muted">Your collateral is free to unlock or withdraw.</div>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "lock" && (
          <div className="mt-4 grid gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 text-caption text-muted">Quick fill</span>
              <Chip size="sm" onClick={() => fillEach("1")}>
                $1 each
              </Chip>
              <Chip size="sm" onClick={() => fillEach("10")}>
                $10 each
              </Chip>
              <Chip size="sm" onClick={fillMax}>
                Everything free
              </Chip>
            </div>
            <div className="divide-y divide-line rounded-md bg-sunken">
              {lockPlan.map((l) => {
                const a = l.pos.asset;
                const free = freeOf(l.pos);
                const freeValue = l.pos.price ? assetValue(free, l.pos.price, a.decimals) : 0n;
                return (
                  <div key={a.symbol} className="flex items-center gap-3 px-3 py-2.5">
                    <AssetIcon asset={a} size={24} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-small font-medium text-ink">{a.name}</div>
                      <div className="text-caption text-muted">
                        {l.pos.transfersPaused ? (
                          <span className="text-warn">Transfers paused by the issuer. It is still yours; you can lock it once the pause ends.</span>
                        ) : free === 0n ? (
                          "None free. Buy some on Invest."
                        ) : (
                          <>
                            Free{" "}
                            <FillAmount onFill={() => setLockUsd((s) => ({ ...s, [a.symbol]: usdcInput(freeValue) }))} label={`Lock all free ${a.name}`}>
                              ${fmtUsdc(freeValue)}
                            </FillAmount>{" "}
                            · {l.pos.idle === 0n ? "wallet" : l.pos.wallet === 0n ? "vault" : "vault and wallet"}
                            {l.tooMuch ? " · capped" : ""}
                          </>
                        )}
                      </div>
                    </div>
                    <span className="flex w-28 shrink-0 items-center rounded-md border border-line-strong bg-surface transition-colors duration-150 hover:border-ink-soft focus-within:border-ink focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus">
                      <span className="pl-2.5 text-small text-muted">$</span>
                      <input
                        id={`lock-${a.symbol}`}
                        aria-label={`Dollars of ${a.name} to lock`}
                        inputMode="decimal"
                        placeholder="0.00"
                        disabled={free === 0n || !l.pos.price}
                        value={lockUsd[a.symbol] ?? ""}
                        onChange={(e) => setLockUsd((s) => ({ ...s, [a.symbol]: e.target.value }))}
                        className="min-h-11 w-full min-w-0 bg-transparent px-1.5 text-right text-base tabular-nums text-ink outline-none placeholder:text-faint disabled:cursor-not-allowed sm:min-h-10 sm:text-sm"
                      />
                    </span>
                  </div>
                );
              })}
            </div>
            <ReviewPanel title="Your collateral" items={lockItems} note="New buys are never locked by themselves. Locking more makes a loan safer." />
            <Button size="lg" className="w-full" disabled={lockReason !== undefined} onClick={doLock}>
              {lockReason ?? `Lock $${fmtUsdc(lockTotal)} as collateral`}
            </Button>
          </div>
        )}

        <TxStatus state={tx.state} />
        <div className="mt-4">
          <RiskNote compact />
        </div>
      </aside>

      {/* Collateral table and yearly estimate */}
      <div className="min-w-0 space-y-6 lg:col-start-1 lg:row-start-2">
        <Card flush>
          <div className="flex min-h-13 flex-wrap items-center gap-x-5 gap-y-1 border-b border-line px-4 py-2 sm:px-6">
            <div className="flex items-center gap-4 text-small">
              <h2 className="text-subhead font-semibold text-ink">Collateral</h2>
              <Link href="/risk" className="hit text-muted hover:text-ink">
                Risk
              </Link>
            </div>
            <span className="ml-auto text-caption text-muted">Only assets marked Collateral back this loan</span>
          </div>
          <div className="hidden sm:block">
            <table className="dtable table-fixed">
              <colgroup>
                <col className="w-[32%]" />
                <col className="w-[22%]" />
                <col className="w-[18%]" />
                <col className="w-[28%]" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">Asset</th>
                  <th scope="col" className="r">
                    In vault
                  </th>
                  <th scope="col" className="r">
                    Value
                  </th>
                  <th scope="col" className="r">
                    Use for this loan
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.asset.symbol}>
                    <td>
                      <div className="flex items-center gap-3">
                        <AssetIcon asset={x.asset} size={32} />
                        <div className="min-w-0">
                          <div className="truncate font-medium">{x.asset.name}</div>
                          <div className="truncate text-caption text-muted">
                            {x.wallet > 0n ? `${fmtAsset(x.wallet, x.asset.decimals, 4)} in wallet` : x.asset.symbol}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="r">
                      {fmtAsset(x.idle + x.collateral, x.asset.decimals, 4)} <span className="text-muted">{x.asset.symbol}</span>
                    </td>
                    <td className="r">${fmtUsdc(x.value)}</td>
                    <td className="r">
                      <UseAction x={x} free={freeOf(x)} onAdd={() => openPanel("lock", `lock-${x.asset.symbol}`)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-line sm:hidden">
            {rows.map((x) => (
              <li key={x.asset.symbol} className="flex min-h-14 items-center gap-3 px-4 py-2">
                <AssetIcon asset={x.asset} size={24} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-small font-medium text-ink">{x.asset.name}</div>
                  <div className="truncate text-caption tabular-nums text-muted">
                    {fmtAsset(x.idle + x.collateral, x.asset.decimals, 4)} in vault · ${fmtUsdc(x.value)}
                    {x.wallet > 0n ? ` · ${fmtAsset(x.wallet, x.asset.decimals, 4)} in wallet` : ""}
                  </div>
                </div>
                <UseAction x={x} free={freeOf(x)} onAdd={() => openPanel("lock", `lock-${x.asset.symbol}`)} />
              </li>
            ))}
          </ul>
          {parts.length > 0 && (
            <div className="flex items-center gap-4 border-t border-line bg-sunken px-4 py-3 sm:px-6">
              <span className="shrink-0 text-caption text-muted">Locked ${fmtUsdc(now.locked)}</span>
              <div className="flex-1">
                <SplitBar parts={parts.map((x, i) => ({ ...x, color: splitColor(i) }))} height={6} />
              </div>
            </div>
          )}
        </Card>

        {/* One "Est." (audit BR-7). */}
        <Card title="Per year, at today's prices" badge={<Badge>Est.</Badge>}>
          <div className="grid grid-cols-3 gap-4">
            <Stat
              label="Dividends"
              tip="After the issuer's 5% fee and up to 30% US withholding tax, reinvested into the token."
              value={`+$${fmtUsdc(earnings.earn)}`}
            />
            <Stat label="Loan cost" tip={`Morpho interest plus the ${BRAND.name} fee.`} value={`−$${fmtUsdc(earnings.cost)}`} />
            <Stat
              label="Net"
              tip="At today's prices, before any price moves."
              value={`${earnings.net < 0n ? "−" : "+"}$${fmtUsdc(earnings.net < 0n ? -earnings.net : earnings.net)}`}
            />
          </div>
        </Card>
      </div>

      {/* Phone: sticky actions above the home indicator. A solid canvas ground, no blur (audit BR-4). Both
          buttons are Flat or ink, so the panel's button stays the one chartreuse button on screen. */}
      <div
        data-action-bar
        hidden={typing}
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-[1fr_1.4fr] gap-2 border-t border-line bg-canvas px-4 pb-[calc(12px+env(safe-area-inset-bottom,0px))] pt-3 lg:hidden [&[hidden]]:hidden"
      >
        <Button size="lg" variant="secondary" onClick={() => openPanel("repay", "repay-amount")}>
          Repay
        </Button>
        <Button size="lg" variant="ink" onClick={() => openPanel(now.locked === 0n ? "lock" : "borrow", now.locked === 0n ? undefined : "borrow-amount")}>
          Borrow {CASH.symbol}
        </Button>
      </div>
    </div>
  );
}
