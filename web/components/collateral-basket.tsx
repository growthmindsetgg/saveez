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
import { LEVELS, createVaultCall, lockCalls, raiseCapCall, repayCalls, type Level } from "@/lib/actions";
import { addValue, apyPpm, healthOf, liquidationCost, loanReduction, roomOf, splitRebalance, splitRepay, summarize, yearly, type Leg } from "@/lib/basket";
import {
  basketLeg,
  basketOf,
  borrowPartCalls,
  freeIdle,
  freeTokens,
  legStatus,
  liquidationPrice,
  maxBorrowOf,
  needsRepayToUnlock,
  planBorrow,
  rebalanceCalls,
  repayAllApproval,
  repayAllPlan,
  repayAndUnlockCalls,
  type BorrowPos,
} from "@/lib/borrow-legs";
import { ADDR, BORROW_FEE_BPS, feeLabel } from "@/lib/contracts";
import { CASH, IS_TESTNET, NETWORK_NAME } from "@/lib/network";
import { amountProblem, assetForUsdc, assetValue, fmtAsset, fmtHealth, fmtPrice, fmtUsdc, parseAmount, parseUsdc, usdcInput } from "@/lib/format";
import { portfolioReady } from "@/lib/portfolio-ready";
import { cancelOrdersCalls, holdingOf, lockReservedBlock } from "@/lib/sell";
import { ReservedHint } from "@/components/app/reserved-hint";
import type { useBorrowBasket } from "@/lib/useBorrowBasket";
import type { Portfolio, Position } from "@/lib/usePortfolio";
import type { useSellState } from "@/lib/useSellState";
import { vaultBatch } from "@/lib/batch";
import { vaultAbi } from "@/lib/abis";
import { useTx, type Call } from "@/lib/useTx";
import { withdrawLimit } from "@/lib/withdraw-limit";

/**
 * Approximate yearly dividend of the listed share each Robinhood token tracks, in basis points (gross),
 * keyed on the REAL ticker (asset.realTicker: "tAAPL" on testnet stands for AAPL). Robinhood stock tokens
 * pass dividends on through an on-chain multiplier (uiMultiplier: the token's feed price already includes
 * it), so locked tokens keep earning them. Rough figures for an estimate only. What reaches holders is
 * less: see NET_DIVIDEND_PER_MILLE.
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

export type Tab = "lock" | "borrow" | "repay" | "unlock";

/**
 * Borrow presets as a share of the liquidation limit (the loan size at which Morpho liquidates).
 * Borrowing that share leaves the loan safe until prices fall by the rest: 30% survives a 70% drop.
 *
 * Why these numbers (research, November 16, 2026): brokers lend up to 50% of a stock's value with
 * a call at 75% (about 67% of the call line), and less for a single stock; banks lend 30 to 50%
 * against one stock. Morpho's liquidation bonus is fixed per market (lib/basket.ts liquidationCost),
 * and tokenized stocks do not trade at weekends. So the top level stays at 65%, below the broker line.
 * The vault default cap is 50% (Mid); High raises it to 65% only when the amount needs it, and is off
 * while prices are from the last market close (docs/BORROW-BASKET.md, owner's decision).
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

/** "11.3%" from basis points. */
const pct1 = (bps: number) => `${(bps / 100).toFixed(1)}%`;

/** A token amount as plain text for an input (no thousands commas, every decimal kept). */
const tokenInput = (v: bigint, decimals: number) => fmtAsset(v, decimals, decimals).replace(/,/g, "");

/**
 * One market as the Borrow page's basket sees it (lib/borrow-legs.ts basketLeg: the lending adapter's limit
 * with the D-C-10 margin, the weekend Mid cap, a leg without a price left out of new borrowing), so Portfolio
 * shows the same "Available" and the same combined limit as Borrow (red audit R2-B02). Portfolio should move to
 * useBorrowBasket(p) + summarize(b.basket.legs, cap), which also knows each token's oraclePaused flag and the
 * per-asset reads; until then this keeps the formula shared.
 */
export function legOf(pos: Position, extraValue = 0n, extraDebt = 0n): Leg {
  return basketLeg(pos, legStatus(pos, Math.floor(Date.now() / 1000)), extraValue, extraDebt);
}

/** "tNVDA and tSPY" / "tNVDA, tSPY and tAAPL". */
const listNames = (names: string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** Per-market liquidation cost, in plain words (Morpho's incentive depends on each market's lltv). */
function liquidationLine(positions: readonly BorrowPos[]): string {
  const byCost = new Map<string, string[]>();
  for (const x of positions) {
    const c = pct1(liquidationCost(x.asset.lltv).ofCollateralBps);
    byCost.set(c, [...(byCost.get(c) ?? []), x.asset.symbol]);
  }
  const parts = [...byCost.entries()].map(([c, names]) => `about ${c} for ${listNames(names)}`);
  return parts.length ? `If a loan is liquidated, you lose part of the collateral taken: ${parts.join("; ")}.` : "";
}

/** What a collateral row offers: lock more, unlock, or its status. */
function UseAction({
  x,
  free,
  unlockable,
  repayFirst = false,
  onAdd,
  onUnlock,
}: {
  x: Position;
  free: bigint;
  unlockable: bigint;
  /** The loan is open and the price refused: unlocking goes through "Repay this loan and unlock". */
  repayFirst?: boolean;
  onAdd: () => void;
  onUnlock: () => void;
}) {
  if (x.transfersPaused && x.collateral === 0n) return <span className="text-caption text-warn">Transfers paused by the issuer</span>;
  const from = x.idle === 0n ? "from wallet" : x.wallet === 0n ? "" : "from vault and wallet";
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
      {free > 0n && (
        <button type="button" onClick={onAdd} className="hit text-caption font-medium text-brand-ink underline-offset-4 hover:underline" aria-label={`${x.collateral > 0n ? "Lock more" : "Lock"} ${x.asset.symbol}`}>
          {x.collateral > 0n ? "Lock more" : from ? `Lock ${from}` : "Lock"}
        </button>
      )}
      {(unlockable > 0n || repayFirst) && (
        <button
          type="button"
          onClick={onUnlock}
          className="hit text-caption font-medium text-brand-ink underline-offset-4 hover:underline"
          aria-label={repayFirst ? `Repay the ${x.asset.symbol} loan and unlock` : `Unlock ${x.asset.symbol}`}
        >
          {repayFirst ? "Repay and unlock" : "Unlock"}
        </button>
      )}
      {free === 0n && unlockable === 0n && x.collateral === 0n && <span className="text-caption text-muted">None free</span>}
    </span>
  );
}

/**
 * "Repay this loan and unlock" (Unlock tab and Take assets out): shown only while a loan is open and its
 * market's price is refused, so a plain unlock would fail the on-chain health check. One vault batch repays
 * that loan in full and unlocks all of its stock; repaying never needs a price. Plain repay stays available.
 */
export function RepayUnlockOffer({
  pos,
  plan,
  reason,
  onGo,
  network,
}: {
  pos: Pick<BorrowPos, "asset" | "debt" | "collateral" | "fee">;
  plan: ReturnType<typeof repayAllPlan>;
  reason?: string;
  onGo: () => void;
  network: ReviewItem;
}) {
  const sym = pos.asset.symbol;
  const items: ReviewItem[] = [
    { label: "You repay", value: `$${fmtUsdc(plan.owed)}`, hint: `All of your ${sym} loan, in ${CASH.symbol} from your wallet`, emphasis: true },
    plan.feeUnknown.length > 0
      ? {
          label: `${BRAND.name} fee`,
          value: "Could not be read",
          tone: "warn" as const,
          hint: `Paid first, inside the amount above. The approval allows up to $${feeUsd(plan.feeRoom)} for it; your vault takes only what is owed.`,
        }
      : { label: `${BRAND.name} fee`, value: `$${feeUsd(pos.fee ?? 0n)}`, hint: "Built up on this loan, paid first. Included above" },
    { label: "You unlock", value: `${fmtAsset(pos.collateral, pos.asset.decimals)} ${sym}`, hint: "All of it, free again in your vault" },
    { label: "Unlocking", value: "No fee" },
    network,
  ];
  return (
    <div className="grid gap-3">
      <Notice tone="warn">
        The price for {sym} is paused or out of date right now, so the lending market cannot check your {sym} loan, and locked {sym} cannot come out on
        its own. Repaying the {sym} loan works without a price, so you can repay it and unlock in one step.
      </Notice>
      <ReviewPanel title="Repay and unlock" items={items} note="Or repay only part, or wait for the price to return. Your other loans are not touched." />
      <Button size="lg" variant="secondary" className="w-full" disabled={reason !== undefined} onClick={onGo}>
        {reason ?? "Repay this loan and unlock"}
      </Button>
    </div>
  );
}

type Sell = ReturnType<typeof useSellState>;
type BasketState = ReturnType<typeof useBorrowBasket>;

export function CollateralBasket({
  p,
  head,
  initialTab = "borrow",
  b,
  sell,
}: {
  p: Portfolio;
  /** Breadcrumb and title, shown above the figures. */
  head?: ReactNode;
  /** Which action the panel opens on, for links such as /borrow?tab=repay. */
  initialTab?: Tab;
  /** The basket (lib/useBorrowBasket.ts): legs with each one's price status. */
  b: BasketState;
  /** Open sell orders (lib/useSellState.ts): what they hold is not available to lock (lib/sell.ts holdingOf). */
  sell: Sell;
}) {
  const viewer = useViewer();
  const tx = useTx();
  const me = viewer.address;
  const vault = p.vault;
  const cap = p.borrowCapBps;
  /** Why a leg takes no new borrowing, as a short tag (the full reason is in the notice). */
  const tagOf = (i: number) => (b.positions.filter((x) => x.asset.borrowable)[i]?.loanKnown === false ? "Not read" : basket.positions[i]?.oraclePaused === true ? "Paused" : "No price");
  const levelId = useId();
  const lockChoiceId = useId();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [lockUsd, setLockUsd] = useState<Record<string, string>>({});
  const [borrowAmt, setBorrowAmt] = useState("");
  const [level, setLevel] = useState<Level | null>(null);
  // "Lock just enough free stock and borrow": only when the person ticks it (never automatic).
  const [lockToo, setLockToo] = useState(false);
  const [repayAmt, setRepayAmt] = useState("");
  const [unlockSym, setUnlockSym] = useState<string | undefined>(undefined);
  const [unlockAmt, setUnlockAmt] = useState("");
  // "Everything free" locks the exact free balance (red audit R2-B10), not a dollar figure cut to cents.
  const [lockExact, setLockExact] = useState<ReadonlySet<string>>(new Set());
  // Set once a full repayment is confirmed on chain: shows the check until the next edit.
  const [repaidAll, setRepaidAll] = useState(false);

  // Only assets with a lending market can be locked and borrowed against (same order as the basket).
  // The basket's own positions, with usePortfolio's per-asset `known` / `limitKnown` flags (one source of truth),
  // and what open sell orders hold in each place: never offered for a lock (the exchange model). Orders not
  // read yet hold nothing here, as on Take assets out.
  const positions = b.positions
    .filter((x) => x.asset.borrowable)
    .map((x) =>
      sell.known
        ? {
            ...x,
            reservedIdle: holdingOf(sell.orders, x.asset.token, "vault", x.idle, b.now).reserved,
            reservedWallet: holdingOf(sell.orders, x.asset.token, "wallet", x.wallet, b.now).reserved,
          }
        : x,
    );
  const basket = basketOf(positions, b.now);
  const legs = basket.legs;
  // Exits never wait for a price or another market (R2-A04, R2-B01): each loan counts once its own reads came back.
  const loanKnown = (x: { loanKnown?: boolean }) => x.loanKnown !== false && b.exit.settled;
  const unknownLoans = positions.filter((x) => b.exit.settled && x.loanKnown === false);
  const basketKnown = b.exit.settled && unknownLoans.length === 0;
  const now = summarize(legs, cap);
  const weakIdx = now.weakestIndex;
  const weakPos = weakIdx !== undefined ? positions[weakIdx] : undefined;
  const excluded = basket.positions.map((x, i) => ({ x, s: basket.status[i] })).filter((l) => !l.s.usable && (l.x.collateral > 0n || l.x.debt > 0n));
  const weekend = basket.weekend;
  // True when market cash, not the borrow cap, is what stops a bigger loan.
  const cashLimited = legs.some((l) => l.usable !== false && l.liquidity !== undefined && roomOf(l, cap) < roomOf({ ...l, liquidity: undefined }, cap));
  const earnings = yearly(
    positions.map((x, i) => ({ ...legs[i], dividendBps: ((DIVIDEND_BPS[x.asset.realTicker] ?? 0) * NET_DIVIDEND_PER_MILLE) / 1000, ratePerSecond: x.ratePerSecond })),
    BORROW_FEE_BPS,
  );
  const feesOwed = positions.reduce((s, x) => s + (x.debt > 0n ? x.fee : 0n), 0n);
  const owedTotal = now.debt + feesOwed;

  // ---- lock: dollars per asset to token amounts, capped by what is free
  const lockPlan = positions.map((x) => {
    const usd = parseUsdc(lockUsd[x.asset.symbol] ?? "");
    const free = freeTokens(x);
    let wanted = x.price ? assetForUsdc(usd, x.price, x.asset.decimals) : 0n;
    // Round up by the smallest unit so "$10" locks $10.00, not $9.99.
    if (x.price && usd > 0n && assetValue(wanted, x.price, x.asset.decimals) < usd) wanted += 1n;
    if (lockExact.has(x.asset.symbol) && usd > 0n) wanted = free;
    const amount = wanted > free ? free : wanted;
    const value = x.price ? assetValue(amount, x.price, x.asset.decimals) : 0n;
    const idle = freeIdle(x);
    const fromIdle = amount < idle ? amount : idle;
    // Above Available because open orders hold the rest: the shared line with one cancel action.
    const block = wanted > free + 1n && sell.known ? lockReservedBlock(wanted, sell.orders, x.asset.token, x.idle, x.wallet, b.now, x.asset.symbol, x.asset.decimals) : undefined;
    return { pos: x, usd, amount, value, fromIdle, fromWallet: amount - fromIdle, tooMuch: wanted > free + 1n, block };
  });
  const lockTotal = lockPlan.reduce((a, l) => a + l.value, 0n);
  const afterLock = summarize(
    legs.map((l, i) => addValue(l, lockPlan[i].value)),
    cap,
  );
  const lockBlocks = lockPlan.filter((l) => l.block);

  // ---- borrow: one amount, split across the usable markets (lib/borrow-legs.ts planBorrow)
  const levelInfo = LEVELS.map((l) => {
    const amount = basketKnown ? maxBorrowOf(basket, cap, l.key) : 0n;
    return { ...l, amount, off: l.key === "high" && weekend, reached: amount < 10_000n };
  });
  function pickLevel(key: Level, amount: bigint) {
    setLevel(key);
    setBorrowAmt(usdcInput(amount));
  }
  const borrow = parseUsdc(borrowAmt);
  // Red audit R2-A03: an amount like "0,5" is refused with a reason next to its field, never read as 0 or 5.
  const borrowIssue = amountProblem(borrowAmt, CASH.decimals);
  const plan = borrow > 0n ? planBorrow(basket, borrow, cap, { risk: level ?? undefined, lock: lockToo }) : undefined;
  const planOk = plan?.ok ? plan : undefined;
  const upTo = level ? (levelInfo.find((l) => l.key === level)?.amount ?? 0n) : now.available;
  const withFreeMax = basketKnown ? maxBorrowOf(basket, cap, level ?? "mid", true) : 0n;
  const freeValueTotal = basket.positions.reduce((s, x, i) => s + (basket.status[i].usable && x.price ? assetValue(freeTokens(x), x.price, x.asset.decimals) : 0n), 0n);
  const canOfferLock = freeValueTotal > 0n && borrow > upTo;
  const afterBorrow = planOk ? summarize(planOk.after, planOk.capBps) : undefined;

  // ---- repay: riskiest first, counting each leg's fee (lib/basket.ts splitRepay)
  const repay = parseUsdc(repayAmt);
  const repayIssue = amountProblem(repayAmt, CASH.decimals);
  const repayAll = repayAmt.trim() !== "" && repay >= owedTotal;
  // Loans whose own reads failed are left out of the split (the others can still be repaid).
  const repayLegs = legs.map((l, i) => (loanKnown(positions[i]) ? l : { ...l, debt: 0n, fee: 0n }));
  const repaySplit = splitRepay(repay, repayLegs, cap);
  const repayAllAmounts = positions.map((x) => (loanKnown(x) && x.debt > 0n ? x.debt + x.fee : 0n));
  const repayAllTotal = repayAllAmounts.reduce((a, v) => a + v, 0n);
  // What Repay all approves: each loan plus its fee, or a safe upper bound for a fee that could not be read
  // (lib/borrow-legs.ts repayAllPlan). The vault only pulls what is owed, so a failed fee read never fails it.
  const repayPlan = repayAllPlan(positions.filter((x) => loanKnown(x)), b.now);
  const feeUnknownNames = listNames(repayPlan.feeUnknown);
  // Red audit R2-B06: a repayment above the wallet's cash would revert (only judged once the wallet read came back).
  const walletKnown = portfolioReady(p) || p.walletUsdc > 0n;
  const shortOfCash = (need: bigint) => walletKnown && need > p.walletUsdc;
  const afterRepay = summarize(
    legs.map((l, i) => ({ ...l, debt: repayAll ? 0n : l.debt - loanReduction(l, repaySplit[i]) })),
    cap,
  );
  // Rebalance: move debt from the weakest loan to the others (contains a borrow: gated like a borrow).
  const reb = basketKnown && legs.filter((l) => l.value > 0n).length > 1 ? splitRebalance(legs, cap) : undefined;
  const rebWeakAfter = reb ? reb.after.filter((h): h is bigint => h !== undefined).reduce((m, h) => (h < m ? h : m), reb.after.find((h) => h !== undefined) ?? 0n) : undefined;

  // ---- unlock (audit B-02): back to free in the vault, as far as the loan allows (lib/withdraw-limit.ts)
  const unlockable = positions.map((x) => withdrawLimit({ idle: 0n, collateral: x.collateral, debt: x.debt, fee: x.fee, maxDebt: x.maxDebt, capBps: cap }));
  const withCollateral = positions.filter((x) => x.collateral > 0n);
  const unlockPos = withCollateral.find((x) => x.asset.symbol === unlockSym) ?? withCollateral[0];
  const unlockIdx = unlockPos ? positions.indexOf(unlockPos) : -1;
  const unlockLim = unlockIdx >= 0 ? unlockable[unlockIdx] : undefined;
  const unlock = unlockPos ? parseAmount(unlockAmt, unlockPos.asset.decimals) : 0n;
  const unlockIssue = unlockPos ? amountProblem(unlockAmt, unlockPos.asset.decimals) : undefined;
  const unlockKnown = !!unlockPos && loanKnown(unlockPos);
  const unlockOver = !!unlockLim && unlock > unlockLim.unlockable;
  // The market's price is refused (paused or stale): the loan's health cannot be checked, so locked stock only
  // comes out with the loan repaid. One batch does both; repaying never needs a price (lib/borrow-legs.ts).
  const repayUnlock = !!unlockPos && unlockKnown && needsRepayToUnlock(unlockPos, !!unlockLim?.limitUnknown);
  const repayUnlockPlan = repayUnlock && unlockPos ? repayAllPlan([unlockPos], b.now) : undefined;

  const parts = positions
    .map((x, i) => ({ key: x.asset.symbol, value: Number(legs[i].value), color: x.asset.color, label: x.asset.symbol }))
    .filter((x) => x.value > 0);

  /** The same dollars of each stock, never more than what is available of it (that one then locks all of it). */
  function fillEach(dollars: string) {
    const each = parseUsdc(dollars);
    const rows = positions.filter((x) => freeTokens(x) > 0n && x.price).map((x) => ({ x, freeVal: assetValue(freeTokens(x), x.price!, x.asset.decimals) }));
    setLockExact(new Set(rows.filter((r) => each >= r.freeVal).map((r) => r.x.asset.symbol)));
    setLockUsd(Object.fromEntries(rows.map((r) => [r.x.asset.symbol, each >= r.freeVal ? usdcInput(r.freeVal) : dollars])));
  }

  function fillMax() {
    const all = positions.filter((x) => freeTokens(x) > 0n && x.price);
    setLockExact(new Set(all.map((x) => x.asset.symbol)));
    setLockUsd(Object.fromEntries(all.map((x) => [x.asset.symbol, fmtUsdc(assetValue(freeTokens(x), x.price!, x.asset.decimals)).replace(/,/g, "")])));
  }

  /** Lock what brings the weakest loan to the Mid level's health (2.00), capped at what is free. */
  function fillWeakest() {
    if (weakIdx === undefined || !weakPos?.price) return;
    const l = legs[weakIdx];
    const target = (l.debt * 2n * WAD) / l.lltv; // value at which maxDebt = 2 x debt
    const need = target > l.value ? target - l.value : 0n;
    const freeVal = assetValue(freeTokens(weakPos), weakPos.price, weakPos.asset.decimals);
    setLockExact(need >= freeVal ? new Set([weakPos.asset.symbol]) : new Set());
    setLockUsd({ [weakPos.asset.symbol]: usdcInput(need < freeVal ? need : freeVal) });
  }

  async function lockCallsFor(target: typeof vault, plans: { pos: Position | BorrowPos; fromIdle: bigint; fromWallet: bigint }[]): Promise<Call[]> {
    if (!target) return [];
    const calls: Call[] = [];
    for (const l of plans) {
      const a = l.pos.asset;
      const approval = l.fromWallet > 0n ? await tx.withApproval(a.token, target, l.fromWallet, `Allow your vault to take your ${a.symbol}`) : [];
      // Deposits never lock themselves, so lock everything chosen here.
      calls.push(...lockCalls(target, a, l.fromIdle, l.fromWallet, approval));
    }
    return calls;
  }

  /** "Cancel the order to free it": one tap, an exit. The typed amounts stay, so they fit once done. */
  const freeByCancelling = (ids: bigint[]) =>
    void tx.run(cancelOrdersCalls(ids, sell.orders, sell.allowanceOf), ids.length === 1 ? "Order cancelled. Its tokens are available again." : `${ids.length} orders cancelled. Their tokens are available again.`);

  async function doLock() {
    // The vault's address is known before it exists, so a first lock can create it in the same flow.
    const target = p.vault ?? p.predictedVault;
    if (!target || !me) return;
    const calls: Call[] = [];
    if (!p.vault) calls.push(createVaultCall(me));
    calls.push(...(await lockCallsFor(target, lockPlan.filter((l) => l.amount > 0n))));
    const lockLabel = `Lock $${fmtUsdc(lockTotal)} as collateral`;
    if (await tx.run(vaultBatch(target, calls, lockLabel), `Locked $${fmtUsdc(lockTotal)} as collateral.`)) {
      setLockUsd({});
      setLockExact(new Set());
    }
  }

  async function doBorrow() {
    if (!vault || !me || !planOk) return;
    const calls: Call[] = [];
    if (planOk.raiseCap) calls.push(raiseCapCall(vault));
    calls.push(...(await lockCallsFor(vault, planOk.locks)));
    calls.push(...borrowPartCalls(vault, basket.positions, planOk.parts, me));
    if (await tx.run(vaultBatch(vault, calls, planOk.locks.length ? "Lock and borrow across your loans" : "Borrow across your loans"), `Borrowed. The ${CASH.symbol} is in your wallet.`)) {
      setBorrowAmt("");
      setLevel(null);
      setLockToo(false);
    }
  }

  async function doRepay(all: boolean) {
    if (!vault) return;
    // Repaying all covers each loan plus its SaveEZ fee (paid first), with room for interest that
    // builds up until the transaction lands. Repay is an exit: never gated, whatever the price says.
    const amounts = all ? repayAllAmounts : repaySplit;
    const total = amounts.reduce((a, b) => a + b, 0n);
    // Repay all: a small margin for interest until it lands, so little is left approved afterwards (R2-B14),
    // and an upper bound for any fee that could not be read (the vault still takes only what is owed).
    const approve = all ? repayPlan.approve : total;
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

  async function doRebalance() {
    if (!vault || !me || !reb) return;
    // Exact approval of the repayment to the person's own vault, only when the allowance is too small.
    const approve = await tx.withApproval(ADDR.usdc, vault, reb.x, `Allow your vault to take the ${CASH.symbol} it repays`);
    const calls = [...approve, ...rebalanceCalls(vault, basket.positions, reb.from, reb.x, reb.to, me, reb.x)];
    await tx.run(vaultBatch(vault, calls, "Move part of your weakest loan to your other loans"), "Moved. Your weakest loan is safer now.");
  }

  async function doRepayUnlock() {
    if (!vault || !unlockPos || !repayUnlock) return;
    const { approve, calls } = repayAndUnlockCalls(vault, unlockPos, b.now);
    const steps: Call[] = [...(await tx.withApproval(ADDR.usdc, vault, approve, `Allow your vault to take the ${CASH.symbol}`)), ...calls];
    if (await tx.run(vaultBatch(vault, steps, `Repay your ${unlockPos.asset.symbol} loan and unlock`), `${unlockPos.asset.symbol} loan repaid. Your ${unlockPos.asset.symbol} is free in your vault.`))
      setUnlockAmt("");
  }

  async function doUnlock() {
    if (!vault || !unlockPos || unlock <= 0n) return;
    const call: Call = { label: `Unlock ${unlockPos.asset.symbol}`, address: vault, abi: vaultAbi, functionName: "removeCollateral", args: [unlockPos.asset.token, unlock] };
    if (await tx.run([call], `Unlocked. Your ${unlockPos.asset.symbol} is free in your vault.`)) setUnlockAmt("");
  }

  const busy = tx.state.busy;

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
  const borrowMorpho = planOk ? weighted(positions.map((x, i) => ({ rate: x.ratePerSecond, w: planOk.parts[i] }))) : undefined;
  const healthTone = (h: bigint | undefined) => {
    const n = toNum(h);
    return n === undefined ? undefined : n < 1 ? ("danger" as const) : n < 1.25 ? ("warn" as const) : ("grow" as const);
  };
  const lockedRows = positions.map((x, i) => ({ x, leg: legs[i], i })).filter((r) => r.leg.value > 0n || r.x.debt > 0n);
  const rows = [...positions].sort((a, c) => (c.value > a.value ? 1 : c.value < a.value ? -1 : 0));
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

  // ---- the calm health line under the figures: the weakest loan, plain words, what to do (never a deadline)
  const weakNum = toNum(now.weakest);
  const weakName = weakPos ? (lockedRows.length > 1 ? `Your weakest loan (${weakPos.asset.symbol}) has health` : `Your ${weakPos.asset.symbol} loan has health`) : "Health";

  // ---- why each button is off, as its label (audit IN-4). Repay and unlock are exits: never gated by the
  // attestation, the country or a paused price. Borrow and lock are checked at send time in useTx.
  // Exits (repay, unlock) need only their own loan's reads; borrowing and locking need every loan read
  // (an unknown loan could be anything) but never wait for one market's price (R2-A04, R2-B01).
  const connReason = !viewer.canAct ? "Connect your own wallet" : busy ? "Waiting for your wallet…" : undefined;
  const walletReason = connReason ?? (!b.exit.settled ? "Loading your balances…" : undefined);
  const entryReason = walletReason ?? (!basketKnown ? "Could not read every loan" : undefined);
  const borrowReason = entryReason ?? (!vault ? "No vault yet" : borrowIssue ? "Fix the amount" : borrow <= 0n ? "Enter an amount" : !planOk ? "More than you can borrow" : undefined);
  const repayReason =
    walletReason ??
    (!vault
      ? "No vault yet"
      : repayAllTotal === 0n && now.debt === 0n
        ? "No loan to repay"
        : repayIssue
          ? "Fix the amount"
          : repay <= 0n
          ? "Enter an amount"
          : shortOfCash(repayAll ? repayAllTotal : repay)
            ? `Not enough ${CASH.symbol} in your wallet`
            : undefined);
  // "Not enough" is judged on what is expected to be owed, never on the upper bound for an unread fee.
  const repayAllReason =
    walletReason ?? (!vault ? "No vault yet" : repayAllTotal === 0n ? "No loan to repay" : shortOfCash(repayAllApproval(repayPlan.owed)) ? `Not enough ${CASH.symbol}` : undefined);
  const repayUnlockReason =
    walletReason ?? (!vault ? "No vault yet" : repayUnlockPlan && shortOfCash(repayAllApproval(repayUnlockPlan.owed)) ? `Not enough ${CASH.symbol} in your wallet` : undefined);
  const lockIssue = Object.values(lockUsd).map((v) => amountProblem(v, CASH.decimals)).find((x) => x !== undefined);
  // An amount above Available is never quietly cut down: the button waits until it fits (or the orders are cancelled).
  const lockOver = lockPlan.some((l) => l.tooMuch);
  const lockReason =
    entryReason ??
    (!(vault ?? p.predictedVault) ? "Loading your vault…" : lockIssue ? "Fix the dollar amounts" : lockOver ? "More than is available" : lockTotal === 0n ? "Enter an amount to lock" : undefined);
  const unlockReason =
    walletReason ??
    (!vault
      ? "No vault yet"
      : !unlockPos
        ? "Nothing locked"
        : !unlockKnown
          ? `Could not read your ${unlockPos.asset.symbol} loan`
          : unlockIssue
            ? "Fix the amount"
            : unlock <= 0n
            ? "Enter an amount"
            : unlockOver
              ? "More than your loan allows"
              : undefined);
  const network: ReviewItem = { label: "Network", value: NETWORK_NAME, hint: GAS_NOTE };

  const borrowing = borrow > 0n && afterBorrow !== undefined;
  const morphoRate = borrowMorpho ?? rateNow;
  const feeYear = (borrow * BORROW_FEE_BPS) / 10_000n;
  const splitRow = (amounts: bigint[]) => (
    <span className="inline-flex flex-wrap justify-end gap-x-3 gap-y-1">
      {positions.map((x, i) =>
        amounts[i] > 0n ? (
          <span key={x.asset.symbol} className="inline-flex items-center gap-1.5">
            <AssetIcon asset={x.asset} size={16} />
            {x.asset.symbol} ${fmtUsdc(amounts[i])}
          </span>
        ) : null,
      )}
    </span>
  );
  const usedPositions = planOk ? basket.positions.filter((_, i) => planOk.parts[i] > 0n) : [];

  const borrowItems: ReviewItem[] = [
    { label: "You receive", value: borrow > 0n ? `$${fmtUsdc(borrow)}` : "-", hint: `${CASH.symbol} to your wallet, in full`, emphasis: true },
    { label: "Loans", value: <BeforeAfter from={`$${fmtUsdc(now.debt)}`} to={borrowing ? `$${fmtUsdc(afterBorrow.debt)}` : undefined} /> },
    ...(borrowing && planOk
      ? [
          {
            label: "Split",
            value: splitRow(planOk.parts),
            tip: "Each stock is its own loan at Morpho. If one stock falls a lot, only that loan can be liquidated.",
          },
        ]
      : []),
    ...(planOk && planOk.locks.length > 0
      ? planOk.locks.map((l) => ({
          label: "Lock first",
          value: `${fmtAsset(l.fromIdle + l.fromWallet, l.pos.asset.decimals)} ${l.pos.asset.symbol}`,
          hint: l.fromWallet > 0n ? (l.fromIdle > 0n ? "From your vault and wallet" : "From your wallet") : "From your vault",
        }))
      : []),
    {
      label: "Weakest loan",
      value: (
        <BeforeAfter
          from={now.weakest !== undefined ? fmtHealth(now.weakest) : "-"}
          to={borrowing ? fmtHealth(afterBorrow.weakest) : undefined}
          tone={borrowing ? healthTone(afterBorrow.weakest) : undefined}
        />
      ),
      hint: borrowing ? `Liquidation after about a ${dropOf(afterBorrow.weakest)}% price fall of that stock` : "Liquidation at 1.00",
      tip: `${borrowing && afterBorrow.average !== undefined ? `Average across your loans after: ${fmtHealth(afterBorrow.average)}. ` : ""}Each stock is a separate loan. The weakest one is liquidated first, so watch it.${stocksLocked ? " Stocks and ETFs don't trade at weekends, so prices can jump on Monday." : ""} ${liquidationLine(usedPositions.length ? usedPositions : basket.positions.filter((x) => x.collateral > 0n))}`,
    },
    { label: "Available to borrow", value: <BeforeAfter from={`$${fmtUsdc(now.available)}`} to={borrowing ? `$${fmtUsdc(afterBorrow.available)}` : undefined} /> },
    {
      label: "Morpho interest",
      value: `${morphoRate.toFixed(2)}% a year, variable`,
      hint: borrow > 0n ? `About $${usd2((Number(borrow) / 1e6) * (morphoRate / 100))} a year on this amount` : "Paid to lenders, compounding",
      tip: "Morpho interest, compounding, paid to lenders. Each market has its own rate; this is the average for this borrow.",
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
    ...(planOk?.raiseCap ? [{ label: "Vault safety cap", value: `Raised from ${Number(cap) / 100}% to 65%`, hint: "Your High risk choice", tone: "warn" as const }] : []),
    network,
  ];

  const repayItems: ReviewItem[] = [
    { label: "You repay", value: repay > 0n ? `$${fmtUsdc(repay)}` : "-", hint: `${CASH.symbol} from your wallet`, emphasis: true },
    { label: "Owed", value: <BeforeAfter from={`$${fmtUsdc(owedTotal)}`} to={repay > 0n ? `$${fmtUsdc(repayLeft)}` : undefined} /> },
    {
      label: "Weakest loan",
      value:
        now.weakest !== undefined ? (
          <BeforeAfter from={fmtHealth(now.weakest)} to={repay > 0n ? (afterRepay.weakest !== undefined ? fmtHealth(afterRepay.weakest) : "No loan") : undefined} tone={repay > 0n ? healthTone(afterRepay.weakest) : undefined} />
        ) : (
          "No loan"
        ),
    },
    ...(repayPlan.feeUnknown.length > 0
      ? [
          {
            label: `${BRAND.name} fee`,
            value: "Could not be read",
            tone: "warn" as const,
            hint: `On your ${feeUnknownNames} loan${repayPlan.feeUnknown.length > 1 ? "s" : ""}. Repay all allows up to $${feeUsd(repayPlan.feeRoom)} for it; your vault takes only what is owed.`,
            tip: `The fee is ${feeLabel(BORROW_FEE_BPS)} a year, paid first on each loan. We could not read the amount just now, so the approval for Repay all includes a safe upper bound. Anything not needed stays unused.`,
          },
        ]
      : feesOwed >= 100n
        ? [{ label: `${BRAND.name} fee`, value: `$${fmtUsdc(feesOwed, 4)}`, hint: "Paid first on each loan, before the loan itself" }]
        : []),
    ...(repay > 0n && !repayAll ? [{ label: "Split", value: splitRow(repaySplit), tip: "Pays down the riskiest loans first, counting each loan's fee." }] : []),
    network,
  ];

  const lockItems: ReviewItem[] = [
    { label: "You lock", value: `$${fmtUsdc(lockTotal)}`, hint: "Stays in your vault as collateral", emphasis: true },
    { label: "Locked", value: <BeforeAfter from={`$${fmtUsdc(now.locked)}`} to={lockTotal > 0n ? `$${fmtUsdc(afterLock.locked)}` : undefined} /> },
    { label: "Available to borrow", value: <BeforeAfter from={`$${fmtUsdc(now.available)}`} to={lockTotal > 0n ? `$${fmtUsdc(afterLock.available)}` : undefined} /> },
    ...(now.weakest !== undefined
      ? [{ label: "Weakest loan", value: <BeforeAfter from={fmtHealth(now.weakest)} to={lockTotal > 0n ? fmtHealth(afterLock.weakest) : undefined} tone={lockTotal > 0n ? healthTone(afterLock.weakest) : undefined} /> }]
      : []),
    { label: "Fee", value: "None" },
    ...(!vault ? [{ label: "Vault", value: "Created in the same step" }] : []),
    network,
  ];

  const unlockLeg = unlockIdx >= 0 ? legs[unlockIdx] : undefined;
  const unlockAfterLeg: Leg | undefined =
    unlockLeg && unlockPos?.price && unlock > 0n && unlockPos.collateral > 0n
      ? (() => {
          const share = unlockPos.collateral > unlock ? unlockPos.collateral - unlock : 0n;
          return { ...unlockLeg, value: (unlockLeg.value * share) / unlockPos.collateral, ...(unlockLeg.maxDebt !== undefined ? { maxDebt: (unlockLeg.maxDebt * share) / unlockPos.collateral } : {}) };
        })()
      : undefined;
  const unlockItems: ReviewItem[] = unlockPos
    ? [
        { label: "You unlock", value: unlock > 0n ? `${fmtAsset(unlock, unlockPos.asset.decimals)} ${unlockPos.asset.symbol}` : "-", hint: "Free again in your vault", emphasis: true },
        { label: "Locked", value: <BeforeAfter from={fmtAsset(unlockPos.collateral, unlockPos.asset.decimals)} to={unlock > 0n && !unlockOver ? fmtAsset(unlockPos.collateral - unlock, unlockPos.asset.decimals) : undefined} /> },
        ...(unlockPos.debt > 0n
          ? [
              {
                label: `${unlockPos.asset.symbol} loan health`,
                value: <BeforeAfter from={fmtHealth(unlockLeg ? healthOf(unlockLeg) : undefined)} to={unlockAfterLeg && !unlockOver ? fmtHealth(healthOf(unlockAfterLeg)) : undefined} tone={unlockAfterLeg ? healthTone(healthOf(unlockAfterLeg)) : undefined} />,
              },
            ]
          : []),
        { label: "Fee", value: "None" },
        network,
      ]
    : [];

  const lockedSorted = [...lockedRows].sort((a, c) => (c.leg.value > a.leg.value ? 1 : -1));

  return (
    <div className="grid gap-x-8 gap-y-8 xl:grid-cols-[minmax(0,1fr)_384px] xl:grid-rows-[auto_1fr] xl:items-start">
      {/* Market header and figures */}
      <div className="min-w-0 xl:col-start-1 xl:row-start-1">
        {head}
        <div className="mt-6 grid grid-cols-2 gap-x-6 gap-y-6 sm:mt-8 md:grid-cols-4">
          <Stat big label="Your loans" value={<DimCents text={`$${fmtUsdc(now.debt)}`} />} hint={`${fmtUsdc(owedTotal)} ${CASH.symbol} owed in total`} />
          <Stat
            big
            label="Available to borrow"
            tone="brand"
            tip={
              cashLimited
                ? "The lending markets have less cash than your limit right now."
                : "The most one borrow can take now, split across your locked stocks. Each loan keeps a small safety margin."
            }
            value={<DimCents text={`$${fmtUsdc(now.available)}`} />}
            hint={cashLimited ? <span className="text-warn">Limited by market cash</span> : `Combined limit $${fmtUsdc(now.safeLimit)}`}
          />
          <Stat
            big
            label="Total borrow cost"
            tip={`${rateNow.toFixed(2)}% Morpho interest, compounding, paid to lenders${fee > 0 ? `, plus a ${feeLabel(BORROW_FEE_BPS)} yearly ${BRAND.name} fee paid when you repay` : ""}. Each market has its own rate; this is the average.`}
            value={`${(rateNow + fee).toFixed(2)}%`}
            hint={fee > 0 ? `a year: ${rateNow.toFixed(2)}% interest + ${fee.toFixed(2)}% fee` : "a year, variable"}
          />
          <Stat
            big
            label="Weakest loan"
            tone={healthTone(now.weakest)}
            tip="Each stock is a separate loan. The weakest one is liquidated first, so watch it. The average across your loans is shown under it."
            value={now.weakest !== undefined ? fmtHealth(now.weakest) : <span className="text-muted">-</span>}
            hint={
              now.weakest === undefined ? "No loan" : weakPos ? `${weakPos.asset.symbol}${lockedRows.length > 1 && now.average !== undefined ? `. Average ${fmtHealth(now.average)}` : ""}` : "Liquidation at 1.00"
            }
          />
        </div>

        {/* Health in plain words: the weakest loan, what it means, what to do. No deadline: there is no forced repayment. */}
        <div className="mt-6 grid gap-3">
          {now.debt > 0n && weakNum !== undefined && (
            <>
              {weakNum < 1 ? (
                <Notice tone="danger">
                  {weakName} {fmtHealth(now.weakest)}: part of that collateral can be sold now to repay that loan. Repay some, lock more {weakPos?.asset.symbol}, or move
                  part of it to your other loans.
                </Notice>
              ) : weakNum < 1.25 ? (
                <Notice tone="warn">
                  {weakName} {fmtHealth(now.weakest)}: close to liquidation. A {weakPos?.asset.symbol} price fall of about {dropOf(now.weakest)}% would start it. To
                  make it safer, repay some or lock more.
                </Notice>
              ) : (
                <p className="text-small text-muted">
                  {weakName} {fmtHealth(now.weakest)}: healthy. It survives a price fall of about {dropOf(now.weakest)}%.
                </p>
              )}
            </>
          )}
          {/* Failed reads are said once, on the page (PortfolioReadNotice); here only what it means for new borrowing. */}
          {unknownLoans.length > 0 && (
            <Notice tone="warn">
              New borrowing is off until your {listNames(unknownLoans.map((x) => x.asset.symbol))} {unknownLoans.length === 1 ? "loan reads" : "loans read"}. Repaying and unlocking your
              other loans still work.
            </Notice>
          )}
          {weekend && (
            <Notice tone="warn">
              Prices are from the last market close, so they can jump when the market opens. Until then new borrowing is capped at Mid risk and High is off.
              Repaying and taking assets out always work.
            </Notice>
          )}
          {excluded.map((l) => (
            <Notice key={l.x.asset.symbol} tone="warn">
              {l.s.reason}
            </Notice>
          ))}
        </div>
      </div>

      {/* Action panel (Flat card; the one primary button on the page is inside it) */}
      <aside
        ref={panelRef}
        aria-label="Borrow and repay"
        className="min-w-0 scroll-mt-32 rounded-lg border border-line bg-surface p-4 xl:sticky xl:top-28 xl:col-start-2 xl:row-span-2 xl:row-start-1"
      >
        {/* The main mode switch: the "strong" tone (primary fill), DIRECTION-V3 6.3. */}
        <Segmented<Tab>
          ariaLabel="Action"
          tone="strong"
          compact
          value={tab}
          onChange={(t) => {
            setTab(t);
            setRepaidAll(false);
            // A finished result belongs to the tab it came from.
            if (!tx.state.busy) tx.reset();
          }}
          options={[
            { value: "borrow", label: "Borrow" },
            { value: "repay", label: "Repay" },
            { value: "lock", label: "Lock" },
            { value: "unlock", label: "Unlock" },
          ]}
        />

        {tab === "borrow" && (
          <div className="mt-4 grid gap-4">
            <div className="rounded-md bg-sunken px-3 py-3">
              <div className="flex items-center justify-between text-small text-muted">
                <LabelTip
                  label="Your loans"
                  tip="Each locked stock backs only its own loan at Morpho. Collateral in one stock does not protect a loan against another. New buys stay free until you lock them."
                />
                <span className="figure text-ink">${fmtUsdc(now.locked)} locked</span>
              </div>
              {lockedSorted.length === 0 ? (
                <p className="mt-2 text-small text-muted">Nothing locked yet.</p>
              ) : (
                <ul className="mt-2 grid gap-1.5">
                  {lockedSorted.map(({ x, leg, i }) => (
                    <li key={x.asset.symbol} className="flex min-w-0 items-center gap-2 text-caption tabular-nums text-ink">
                      <AssetIcon asset={x.asset} size={20} />
                      <span className="min-w-0 flex-1 break-words">
                        <span className="font-medium">{x.asset.symbol}</span> ${fmtUsdc(leg.value)} backs {x.debt > 0n ? `a $${fmtUsdc(x.debt)} loan` : "no loan yet"}
                      </span>
                      {b.exit.settled && !basket.status[i].usable && <Badge tone="warn">{tagOf(i)}</Badge>}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {now.locked === 0n && freeValueTotal === 0n ? (
              <>
                <p className="text-small text-muted">Lock some stock first, then borrow against it.</p>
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
                          disabled={l.off || l.reached}
                          onClick={() => pickLevel(l.key, l.amount)}
                          className={cx(
                            "press-flat min-h-11 rounded-md border px-2.5 py-2 text-left transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60",
                            active ? "border-ink bg-ink text-canvas" : "border-line-strong bg-surface text-ink hover:bg-hover",
                          )}
                        >
                          <span className={cx("block text-caption font-semibold", active ? "text-canvas" : l.tone)}>{l.label}</span>
                          {l.off ? (
                            <span className={cx("mt-0.5 block text-caption", active ? "text-canvas" : "text-muted")}>Off until the market opens</span>
                          ) : l.reached ? (
                            <span className={cx("mt-0.5 block text-caption", active ? "text-canvas" : "text-muted")}>
                              {now.debt > 0n ? "Already past this level" : now.locked === 0n ? "Lock stock first" : "No room right now"}
                            </span>
                          ) : (
                            <>
                              <span className="figure mt-0.5 block text-small">${fmtUsdc(l.amount)}</span>
                              <span className={cx("block text-caption", active ? "text-canvas" : "text-muted")}>Liquidation after a {100 - Number(l.pct)}% drop</span>
                            </>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {cashLimited && <p className="mt-2 text-caption text-warn">Some lending markets are short of cash, so less can be borrowed right now.</p>}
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
                    invalid={(borrow > 0n && !planOk) || !!borrowIssue}
                    unitNote={`You receive ${CASH.symbol}. We split it across your locked stocks so each loan has the same safety.`}
                    hint={
                      borrowIssue ? (
                        <span className="font-medium text-danger">{borrowIssue}</span>
                      ) : borrow > 0n && plan && !plan.ok ? (
                        <span className="font-medium text-danger">{plan.reason}</span>
                      ) : (
                        <>
                          Available{level ? ` at ${LEVELS.find((l) => l.key === level)?.label}` : ""}:{" "}
                          <FillAmount onFill={() => setBorrowAmt(usdcInput(upTo))} label="Borrow the most available">
                            ${fmtUsdc(upTo)}
                          </FillAmount>
                          .
                        </>
                      )
                    }
                  />
                </div>

                {/* Lock and borrow (design 2.2, step 4): offered only when it is needed, done only when ticked. */}
                {(canOfferLock || lockToo) && (
                  <label htmlFor={lockChoiceId} className="flex min-h-11 cursor-pointer items-start gap-2 rounded-md bg-sunken px-3 py-2.5 text-small text-ink">
                    <input id={lockChoiceId} type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-cobalt" checked={lockToo} onChange={(e) => setLockToo(e.target.checked)} />
                    <span>
                      Lock just enough of my free stock and borrow in one step
                      <span className="mt-0.5 block text-caption text-muted">
                        With your free stock you could borrow up to ${fmtUsdc(withFreeMax)}. Only what is needed is locked, and the review lists it.
                      </span>
                    </span>
                  </label>
                )}

                <ReviewPanel title="Your loan" items={borrowItems} />

                {/* Warnings only when they apply. */}
                {level === "high" && stocksLocked && (
                  <p className="text-caption text-danger">
                    Stocks and ETFs don&apos;t trade at weekends, so prices can jump on Monday. {liquidationLine(basket.positions.filter((x) => x.collateral > 0n))}
                  </p>
                )}
                {level === "high" && !p.emergencyRule && (p.schedulesPayingMe.length > 0 || p.claims.length > 0) && (
                  <p className="text-caption text-muted">
                    <LabelTip label="Consider the emergency rule" tip="Optional. Sends part of a payday to your weakest loan's collateral when it gets close to liquidation." />
                  </p>
                )}

                <Button size="lg" className="w-full" disabled={borrowReason !== undefined} onClick={doBorrow}>
                  {borrowReason ?? (planOk?.locks.length ? `Lock and borrow ${fmtUsdc(borrow)} ${CASH.symbol}` : `Borrow ${fmtUsdc(borrow)} ${CASH.symbol}`)}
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
                unitNote={`Paid in ${CASH.symbol} from your wallet. The riskiest loans are paid first.`}
                invalid={!!repayIssue}
                hint={
                  repayIssue ? (
                    <span className="font-medium text-danger">{repayIssue}</span>
                  ) : owedTotal > 0n ? (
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
              <Button size="lg" variant="secondary" disabled={repayAllReason !== undefined} onClick={() => doRepay(true)} title={repayAllReason}>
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

            {/* Rebalance (design 2.5): borrow on the strong loans, repay the weakest, one signature. */}
            {reb && weakPos && (
              <div className="rounded-md border border-line px-3 py-3">
                <h3 className="text-small font-semibold text-ink">Make my weakest loan safer</h3>
                <p className="mt-1 text-caption text-ink-soft">
                  Move ${fmtUsdc(reb.x)} of your {basket.positions[reb.from].asset.symbol} loan to your{" "}
                  {listNames(basket.positions.filter((_, i) => reb.to[i] > 0n).map((x) => x.asset.symbol))} {reb.to.filter((t) => t > 0n).length === 1 ? "loan" : "loans"}. Your
                  weakest health goes from {fmtHealth(now.weakest)} to {fmtHealth(rebWeakAfter)}.
                  {(legs[reb.from].fee ?? 0n) > 0n ? ` You pay the $${feeUsd(legs[reb.from].fee ?? 0n)} fee built up on the ${basket.positions[reb.from].asset.symbol} loan.` : ""} Your wallet
                  ends where it started.
                </p>
                <Button variant="secondary" size="sm" className="mt-3" disabled={entryReason !== undefined || !vault} onClick={doRebalance}>
                  Move ${fmtUsdc(reb.x)}
                </Button>
              </div>
            )}
          </div>
        )}

        {tab === "lock" && (
          <div className="mt-4 grid gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 text-caption text-muted">Quick fill</span>
              {weakPos && freeTokens(weakPos) > 0n && (
                <Chip size="sm" onClick={fillWeakest}>
                  Make my weakest loan safer
                </Chip>
              )}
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
                const free = freeTokens(l.pos);
                const freeValue = l.pos.price ? assetValue(free, l.pos.price, a.decimals) : 0n;
                return (
                  <div key={a.symbol} className="flex items-center gap-3 px-3 py-2.5">
                    <AssetIcon asset={a} size={24} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-small font-medium text-ink" title={a.name}>
                        {a.symbol}
                      </div>
                      <div className="text-caption text-muted">
                        {l.pos.transfersPaused ? (
                          <span className="text-warn">Transfers paused by the issuer. It is still yours; you can lock it once the pause ends.</span>
                        ) : free === 0n ? (
                          "None free. Buy some on Invest."
                        ) : (
                          <>
                            Free{" "}
                            <FillAmount
                              onFill={() => {
                                setLockExact((s) => new Set([...s, a.symbol]));
                                setLockUsd((s) => ({ ...s, [a.symbol]: usdcInput(freeValue) }));
                              }}
                              label={`Lock all free ${a.symbol}`}
                            >
                              ${fmtUsdc(freeValue)}
                            </FillAmount>{" "}
                            · {l.pos.idle === 0n ? "wallet" : l.pos.wallet === 0n ? "vault" : "vault and wallet"}
                            {(l.pos.reservedIdle ?? 0n) + (l.pos.reservedWallet ?? 0n) > 0n ? " · some held by open orders" : ""}
                            {l.tooMuch && !l.block ? <span className="font-medium text-danger"> · more than is free</span> : ""}
                          </>
                        )}
                      </div>
                    </div>
                    <span className="flex w-28 shrink-0 items-center rounded-md border border-line-strong bg-surface transition-colors duration-150 hover:border-ink-soft focus-within:border-ink focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus">
                      <span className="pl-2.5 text-small text-muted">$</span>
                      <input
                        id={`lock-${a.symbol}`}
                        aria-label={`Dollars of ${a.symbol} to lock`}
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder="0.00"
                        disabled={free === 0n || !l.pos.price}
                        value={lockUsd[a.symbol] ?? ""}
                        aria-invalid={!!amountProblem(lockUsd[a.symbol] ?? "", CASH.decimals) || l.tooMuch}
                        title={amountProblem(lockUsd[a.symbol] ?? "", CASH.decimals)}
                        onChange={(e) => {
                          setLockExact((s) => {
                            const n = new Set(s);
                            n.delete(a.symbol);
                            return n;
                          });
                          setLockUsd((s) => ({ ...s, [a.symbol]: e.target.value }));
                        }}
                        className="min-h-11 w-full min-w-0 bg-transparent px-1.5 text-right text-base tabular-nums text-ink outline-none placeholder:text-faint disabled:cursor-not-allowed sm:min-h-10 sm:text-sm"
                      />
                    </span>
                  </div>
                );
              })}
            </div>
            {lockBlocks.map((l) =>
              l.block ? (
                <p key={l.pos.asset.symbol} className="text-caption">
                  <ReservedHint block={l.block} onCancel={freeByCancelling} disabled={!viewer.canAct || tx.state.busy} />
                </p>
              ) : null,
            )}
            {lockIssue && (
              <p role="alert" className="text-caption font-medium text-danger">
                {lockIssue}
              </p>
            )}
            <ReviewPanel title="Your collateral" items={lockItems} note="New buys are never locked by themselves. Locking more makes that stock's loan safer." />
            <Button size="lg" className="w-full" disabled={lockReason !== undefined} onClick={doLock}>
              {lockReason ?? `Lock $${fmtUsdc(lockTotal)} as collateral`}
            </Button>
          </div>
        )}

        {tab === "unlock" && (
          <div className="mt-4 grid gap-4">
            {!unlockPos ? (
              <p className="text-small text-muted">Nothing is locked right now.</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Stock to unlock">
                  {withCollateral.map((x) => (
                    <Chip
                      key={x.asset.symbol}
                      size="sm"
                      active={x === unlockPos}
                      onClick={() => {
                        setUnlockSym(x.asset.symbol);
                        setUnlockAmt("");
                      }}
                    >
                      {x.asset.symbol}
                    </Chip>
                  ))}
                </div>
                {/* One clear path while this market's price is refused: the plain unlock cannot pass the health check. */}
                {repayUnlock && repayUnlockPlan ? (
                  <RepayUnlockOffer pos={unlockPos} plan={repayUnlockPlan} reason={repayUnlockReason} onGo={doRepayUnlock} network={network} />
                ) : (
                  <>
                    <div id="unlock-amount">
                      <AmountInput
                        label={`Amount of ${unlockPos.asset.symbol} to unlock`}
                        unit={unlockPos.asset.symbol}
                        quick={[]}
                        value={unlockAmt}
                        onChange={setUnlockAmt}
                        invalid={unlockOver || !!unlockIssue}
                        hint={
                          unlockIssue ? (
                            <span className="font-medium text-danger">{unlockIssue}</span>
                          ) : unlockOver ? (
                            <span className="font-medium text-danger">
                              Your {unlockPos.asset.symbol} loan needs this collateral. You can unlock up to {fmtAsset(unlockLim?.unlockable, unlockPos.asset.decimals)}{" "}
                              {unlockPos.asset.symbol} now. Repay first to unlock more.
                            </span>
                          ) : (
                            <>
                              You can unlock up to{" "}
                              <FillAmount onFill={() => setUnlockAmt(tokenInput(unlockLim?.unlockable ?? 0n, unlockPos.asset.decimals))} label={`Unlock the most ${unlockPos.asset.symbol} you can`}>
                                {fmtAsset(unlockLim?.unlockable, unlockPos.asset.decimals)} {unlockPos.asset.symbol}
                              </FillAmount>{" "}
                              now.
                            </>
                          )
                        }
                      />
                    </div>
                    {unlockLim?.limitUnknown && (
                      <Notice tone="warn">
                        The price for {unlockPos.asset.symbol} is paused or not available, so locked {unlockPos.asset.symbol} can only come out once the{" "}
                        {unlockPos.asset.symbol} loan is repaid. Repay it in full to unlock everything, or wait for the price to return.
                      </Notice>
                    )}
                    <ReviewPanel title="Your unlock" items={unlockItems} note="Unlocked stock is free again: you can sell, withdraw or send it." />
                    <Button size="lg" className="w-full" disabled={unlockReason !== undefined} onClick={doUnlock}>
                      {unlockReason ?? `Unlock ${fmtAsset(unlock, unlockPos.asset.decimals)} ${unlockPos.asset.symbol}`}
                    </Button>
                  </>
                )}
              </>
            )}
          </div>
        )}

        <TxStatus state={tx.state} />
        <div className="mt-4">
          <RiskNote compact />
        </div>
      </aside>

      {/* Collateral table and yearly estimate */}
      <div className="min-w-0 space-y-6 xl:col-start-1 xl:row-start-2">
        <Card flush>
          <div className="flex min-h-13 flex-wrap items-center gap-x-5 gap-y-1 border-b border-line px-4 py-2 sm:px-6">
            <div className="flex items-center gap-4 text-small">
              <h2 className="text-subhead font-semibold text-ink">Your loans</h2>
              <Link href="/risk" className="hit text-muted hover:text-ink">
                Risk
              </Link>
            </div>
            <span className="ml-auto text-caption text-muted">
              <LabelTip label="Each stock is its own loan" tip="Morpho markets are isolated: a stock's collateral backs only that stock's loan, and each loan is liquidated on its own." />
            </span>
          </div>
          <div className="hidden sm:block">
            <table className="dtable table-fixed">
              <colgroup>
                <col className="w-[26%]" />
                <col className="w-[20%]" />
                <col className="w-[18%]" />
                <col className="w-[18%]" />
                <col className="w-[18%]" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">Asset</th>
                  <th scope="col" className="r">
                    Locked
                  </th>
                  <th scope="col" className="r">
                    Loan
                  </th>
                  <th scope="col" className="r">
                    Health
                  </th>
                  <th scope="col" className="r">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => {
                  const i = positions.indexOf(x);
                  const leg = legs[i];
                  const h = healthOf(leg);
                  const liq = liquidationPrice(basket.positions[i], leg);
                  const st = basket.status[i];
                  return (
                    <tr key={x.asset.symbol}>
                      <td>
                        <div className="flex items-center gap-3">
                          <AssetIcon asset={x.asset} size={32} />
                          <div className="min-w-0">
                            <div className="truncate font-medium" title={x.asset.name}>
                              {x.asset.symbol}
                            </div>
                            <div className="truncate text-caption text-muted">
                              {fmtAsset(freeTokens(x), x.asset.decimals, 4)} free to lock
                              {b.exit.settled && !st.usable ? ` · ${tagOf(i).toLowerCase()}` : b.exit.settled && st.stale ? " · last close price" : ""}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="r">
                        <div>{fmtAsset(x.collateral, x.asset.decimals, 4)}</div>
                        <div className="text-caption text-muted">${fmtUsdc(leg.value)}</div>
                      </td>
                      <td className="r">
                        <div>{x.debt > 0n ? `$${fmtUsdc(x.debt)}` : "No loan"}</div>
                        {leg.value > 0n && <div className="text-caption text-muted">{st.usable ? `$${fmtUsdc(roomOf(leg, cap))} more` : "No new borrowing"}</div>}
                      </td>
                      <td className="r">
                        <div className={cx(h !== undefined && toNum(h)! < 1.25 ? (toNum(h)! < 1 ? "text-danger" : "text-warn") : "")}>{h !== undefined ? fmtHealth(h) : "-"}</div>
                        {liq !== undefined && <div className="text-caption text-muted">Liquidation at ${fmtPrice(liq)}</div>}
                      </td>
                      <td className="r">
                        <UseAction
                          x={x}
                          free={freeTokens(x)}
                          unlockable={unlockable[i]?.unlockable ?? 0n}
                    repayFirst={loanKnown(x) && needsRepayToUnlock(x, !!unlockable[i]?.limitUnknown)}
                          onAdd={() => openPanel("lock", `lock-${x.asset.symbol}`)}
                          onUnlock={() => {
                            setUnlockSym(x.asset.symbol);
                            openPanel("unlock", "unlock-amount");
                          }}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-line sm:hidden">
            {rows.map((x) => {
              const i = positions.indexOf(x);
              const leg = legs[i];
              const h = healthOf(leg);
              return (
                <li key={x.asset.symbol} className="flex min-h-14 items-center gap-3 px-4 py-2">
                  <AssetIcon asset={x.asset} size={24} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-small font-medium text-ink">{x.asset.symbol}</div>
                    <div className="break-words text-caption tabular-nums text-muted">
                      ${fmtUsdc(leg.value)} locked · {x.debt > 0n ? `loan $${fmtUsdc(x.debt)}, health ${fmtHealth(h)}` : "no loan"}
                    </div>
                  </div>
                  <UseAction
                    x={x}
                    free={freeTokens(x)}
                    unlockable={unlockable[i]?.unlockable ?? 0n}
                    repayFirst={loanKnown(x) && needsRepayToUnlock(x, !!unlockable[i]?.limitUnknown)}
                    onAdd={() => openPanel("lock", `lock-${x.asset.symbol}`)}
                    onUnlock={() => {
                      setUnlockSym(x.asset.symbol);
                      openPanel("unlock", "unlock-amount");
                    }}
                  />
                </li>
              );
            })}
          </ul>
          {parts.length > 0 && (
            <div className="flex items-center gap-4 border-t border-line bg-sunken px-4 py-3 sm:px-6">
              <span className="shrink-0 text-caption text-muted">Locked ${fmtUsdc(now.locked)}</span>
              <div className="flex-1">
                <SplitBar parts={parts.map((x, i) => ({ ...x, color: splitColor(i) }))} height={6} />
              </div>
            </div>
          )}
          {stocksLocked && <p className="border-t border-line px-4 py-3 text-caption text-muted sm:px-6">{liquidationLine(basket.positions.filter((x) => x.collateral > 0n))}</p>}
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
          buttons are Flat or ink, so the panel's button stays the one primary button on screen. */}
      <div
        data-action-bar
        hidden={typing}
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-[1fr_1.4fr] gap-2 border-t border-line bg-canvas px-4 pb-[calc(12px+env(safe-area-inset-bottom,0px))] pt-3 lg:hidden [&[hidden]]:hidden"
      >
        <Button size="lg" variant="secondary" onClick={() => openPanel("repay", "repay-amount")}>
          Repay
        </Button>
        <Button size="lg" variant="secondary" onClick={() => openPanel(now.locked === 0n && freeValueTotal === 0n ? "lock" : "borrow", now.locked === 0n ? undefined : "borrow-amount")}>
          Borrow {CASH.symbol}
        </Button>
      </div>
    </div>
  );
}
