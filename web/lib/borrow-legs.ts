import { erc20Abi } from "viem";
import { vaultAbi } from "./abis.ts";
import { ADDR, type Address, type Asset } from "./contracts.ts";
import { HIGH_CAP_BPS, LEVELS } from "./actions.ts";
import { addValue, lockNeeded, roomOf, splitBorrow, summarize, type Leg } from "./basket.ts";
import { assetForUsdc, assetValue, fmtUsdc } from "./format.ts";
import { hasDoubleMultiplier } from "./health-margin.ts";
import type { Call } from "./useTx.ts";

/**
 * The borrow basket for the Borrow page, the chat assistant and the agent API (docs/BORROW-BASKET.md,
 * web-only rollout). Pure, no hooks, unit tested in borrow-legs.test.ts. Lives here rather than in
 * lib/actions.ts (shared with other pages) so the basket rules stay in one place:
 *
 * - legStatus: whether a leg may take NEW borrowing. Excluded while the issuer pauses the price
 *   (`oraclePaused()`, a corporate action), without a price, or past the custom oracle's own age limit
 *   (SPCX, GOOGL and AAPL markets revert there, which would undo the whole batch). A price older than
 *   PriceGuard's 26 hours (weekends, holidays) is NOT excluded (owner's decision): the page warns and new
 *   borrowing on that leg is capped at the Mid level (WEEKEND_CAP_BPS), never High.
 * - basketLeg: one market as the basket maths sees it. The liquidation limit is the lending adapter's
 *   figure with the D-C-10 margin when it was read (the number EmployeeVault._checkCap uses), else the feed
 *   price x lltv, so health and room come from one source.
 * - Repay and withdraw never look at any of this: they are exits and are never blocked.
 */

const WAD = 10n ** 18n;

/** PriceGuard refuses a price older than this (26 hours). Older: weekend warning and the Mid cap. */
export const MAX_PRICE_AGE_SECONDS = 26 * 3600;
/** The custom Morpho oracle (SPCX, GOOGL, AAPL markets) reverts past this token feed age (97 hours). */
export const CUSTOM_ORACLE_MAX_AGE_SECONDS = 349_200;
/** ... and past this age of the cash token's USD feed (25 hours). */
export const CUSTOM_ORACLE_CASH_MAX_AGE_SECONDS = 90_000;
/** New borrowing on a leg with an old price may reach at most the Mid level (50% of the liquidation limit). */
export const WEEKEND_CAP_BPS = LEVELS.find((l) => l.key === "mid")!.pct * 100n;

/** The parts of a position the basket needs (usePortfolio, chat and agent positions all fit). */
export type BorrowPos = {
  asset: Asset;
  price?: bigint;
  priceUpdatedAt?: bigint;
  idle: bigint;
  wallet: bigint;
  collateral: bigint;
  debt: bigint;
  fee?: bigint;
  liquidity?: bigint;
  /** Adapter maxDebt with the D-C-10 margin (0 or undefined while unknown). */
  maxDebt?: bigint;
  transfersPaused?: boolean;
  /** The token's oraclePaused() flag (Robinhood's corporate-action pause). Undefined while unknown. */
  oraclePaused?: boolean;
  /** False when this loan's locked amount, debt or fee could not be read (usePortfolio Position.known). Undefined: known. */
  loanKnown?: boolean;
  /** True when the lending market's liquidation limit could not be read (its Morpho oracle reverted). */
  limitFailed?: boolean;
  /** When the cash token's USD feed was last updated (unix seconds); the custom Morpho oracles revert past 25 hours. */
  cashFeedUpdatedAt?: bigint;
};

export type LegStatus = {
  /** May take new borrowing (and rebalancing into it). */
  usable: boolean;
  /** Price older than 26 hours: usable, with the weekend warning and the Mid cap. */
  stale: boolean;
  /** Seconds since the price was updated (undefined while unknown). */
  ageSeconds?: number;
  /** Why it is not usable, in plain words naming the asset. */
  reason?: string;
};

export function legStatus(pos: BorrowPos, nowSec: number): LegStatus {
  const a = pos.asset;
  const age = pos.priceUpdatedAt !== undefined && pos.priceUpdatedAt > 0n && nowSec > 0 ? Math.max(0, nowSec - Number(pos.priceUpdatedAt)) : undefined;
  if (!a.borrowable) return { usable: false, stale: false, ageSeconds: age, reason: `${a.symbol} has no lending market.` };
  if (pos.loanKnown === false) return { usable: false, stale: false, ageSeconds: age, reason: `Could not read your ${a.symbol} loan right now, so ${a.symbol} is left out of new borrowing. Try again in a moment.` };
  if (pos.limitFailed === true)
    return { usable: false, stale: false, ageSeconds: age, reason: `${a.symbol} is left out of new borrowing: its lending market's price is not available right now. You can still repay.` };
  if (pos.oraclePaused === true) return { usable: false, stale: false, ageSeconds: age, reason: `${a.symbol} is left out of new borrowing: its price is paused by the issuer. You can still repay.` };
  if (!pos.price || pos.price <= 0n) return { usable: false, stale: false, ageSeconds: age, reason: `${a.symbol} is left out of new borrowing: there is no price right now. You can still repay.` };
  // The custom Morpho oracle (keyed on the deployment's own symbol, as lib/health-margin.ts is: the testnet
  // markets use a plain feed oracle without these limits) reverts on an old token feed or cash feed.
  const cashAge = pos.cashFeedUpdatedAt !== undefined && pos.cashFeedUpdatedAt > 0n && nowSec > 0 ? nowSec - Number(pos.cashFeedUpdatedAt) : undefined;
  if (hasDoubleMultiplier(a.symbol) && ((age !== undefined && age > CUSTOM_ORACLE_MAX_AGE_SECONDS) || (cashAge !== undefined && cashAge > CUSTOM_ORACLE_CASH_MAX_AGE_SECONDS)))
    return { usable: false, stale: true, ageSeconds: age, reason: `${a.symbol} is left out of new borrowing: its price is too old for its lending market. You can still repay.` };
  return { usable: true, stale: age !== undefined && age > MAX_PRICE_AGE_SECONDS, ageSeconds: age };
}

/** One market as the basket maths sees it, with `extraValue` more collateral and `extraDebt` more loan. */
export function basketLeg(pos: BorrowPos, status: LegStatus, extraValue = 0n, extraDebt = 0n): Leg {
  const value = pos.price ? assetValue(pos.collateral, pos.price, pos.asset.decimals) : 0n;
  const adapter = pos.maxDebt !== undefined && pos.maxDebt > 0n && pos.collateral > 0n ? pos.maxDebt : undefined;
  const leg: Leg = {
    value,
    lltv: pos.asset.lltv,
    debt: pos.debt + extraDebt,
    liquidity: pos.liquidity,
    ...(adapter !== undefined ? { maxDebt: adapter } : {}),
    usable: status.usable,
    ...(status.stale ? { borrowCapBps: WEEKEND_CAP_BPS } : {}),
    fee: pos.fee ?? 0n,
  };
  return addValue(leg, extraValue);
}

export type Basket = {
  positions: BorrowPos[];
  status: LegStatus[];
  legs: Leg[];
  /** Any usable leg with collateral has an old price: weekend warning, no High, at most Mid. */
  weekend: boolean;
};

/** The borrowable positions and their legs. */
export function basketOf(positions: readonly BorrowPos[], nowSec: number): Basket {
  const ps = positions.filter((x) => x.asset.borrowable);
  const status = ps.map((x) => legStatus(x, nowSec));
  const legs = ps.map((x, i) => basketLeg(x, status[i]));
  const weekend = ps.some((x, i) => status[i].usable && status[i].stale && (x.collateral > 0n || x.idle + x.wallet > 0n));
  return { positions: ps, status, legs, weekend };
}

/** Free tokens a leg could lock: vault first, then wallet. Nothing while transfers are paused. */
export const freeTokens = (pos: BorrowPos) => (pos.transfersPaused ? 0n : pos.idle + pos.wallet);

/** USDC value of the free stock per leg (0 for a leg that is not usable). */
export const freeValues = (b: Basket) => b.positions.map((x, i) => (b.status[i].usable && x.price ? assetValue(freeTokens(x), x.price, x.asset.decimals) : 0n));

/** Tokens worth at least `usd` at `price` (rounded up by one unit), capped at `max`. */
export function tokensFor(usd: bigint, pos: BorrowPos, max: bigint): bigint {
  if (!pos.price || usd <= 0n) return 0n;
  let t = assetForUsdc(usd, pos.price, pos.asset.decimals);
  while (assetValue(t, pos.price, pos.asset.decimals) < usd) t += 1n;
  if (t > max) return max;
  // Never leave dust behind: if what would stay free is worth less than one cent, lock all of it
  // (otherwise the table shows "0.0000000066 free to lock" after a lock-and-borrow).
  if (t < max && assetValue(max - t, pos.price, pos.asset.decimals) < DUST_USDG) return max;
  return t;
}

/** Less than this (one cent, in the cash token's 6 decimals) left free after a lock counts as dust. */
export const DUST_USDG = 10_000n;

/** One lock of free stock for a leg: from the vault first, then the wallet. */
export type LockPart = { pos: BorrowPos; fromIdle: bigint; fromWallet: bigint; value: bigint };

export function lockParts(b: Basket, extraValue: bigint[]): LockPart[] {
  return b.positions
    .map((pos, i) => {
      const tokens = tokensFor(extraValue[i], pos, freeTokens(pos));
      const fromIdle = tokens < pos.idle ? tokens : pos.idle;
      return { pos, fromIdle, fromWallet: tokens - fromIdle, value: pos.price ? assetValue(tokens, pos.price, pos.asset.decimals) : 0n };
    })
    .filter((x) => x.fromIdle + x.fromWallet > 0n);
}

export type BorrowPlan = {
  /** Borrow per leg (same order as basket.positions). */
  parts: bigint[];
  /** Locks the person chose ("lock just enough"), empty otherwise. */
  locks: LockPart[];
  /** Legs after the borrow (and locks). */
  after: Leg[];
  /** The vault cap the plan uses (raised to 65% only for High, only when needed, never at weekends). */
  capBps: bigint;
  raiseCap: boolean;
};

export type BorrowRefusal = {
  ok: false;
  reason: string;
  /** Why: the markets' cash, not enough collateral (locked only, or even with free stock locked), High at weekends, or no amount. */
  code: "amount" | "weekend_high" | "cash" | "collateral" | "collateral_with_free";
  /** What one borrow could take at this level with what was considered. */
  room: bigint;
};

/**
 * One borrow of `amount` across the basket, as the page, chat and agent all build it. `risk` is the
 * level picked (the split never goes past that level's share of the liquidation limit); `lock` true
 * locks just enough free stock in the same batch when the locked collateral is not enough (only when
 * the person chose it). Weekend: High is refused and every old-price leg is capped at Mid.
 */
export function planBorrow(b: Basket, amount: bigint, vaultCapBps: bigint, opts: { risk?: "low" | "mid" | "high"; lock?: boolean } = {}): ({ ok: true } & BorrowPlan) | BorrowRefusal {
  if (amount <= 0n) return { ok: false, reason: "Enter an amount above zero.", code: "amount", room: 0n };
  if (opts.risk === "high" && b.weekend)
    return {
      ok: false,
      reason: "High risk is off while prices are from the last market close (weekends and holidays). Choose Low or Mid, or wait for the market to open.",
      code: "weekend_high",
      room: 0n,
    };
  const levelBps = opts.risk ? LEVELS.find((l) => l.key === opts.risk)!.pct * 100n : undefined;
  // The level's own share caps every leg: borrowing at Low never fills a leg past 30% of its limit.
  const withLevel = (legs: Leg[]) =>
    levelBps === undefined ? legs : legs.map((l) => ({ ...l, borrowCapBps: l.borrowCapBps !== undefined && l.borrowCapBps < levelBps ? l.borrowCapBps : levelBps }));
  let cap = vaultCapBps;
  let raiseCap = false;
  let legs = withLevel(b.legs);
  if (opts.risk === "high" && vaultCapBps < HIGH_CAP_BPS && !splitBorrow(amount, legs, vaultCapBps)) {
    cap = HIGH_CAP_BPS;
    raiseCap = true;
  }
  let locks: LockPart[] = [];
  let parts = splitBorrow(amount, legs, cap);
  if (!parts && opts.lock) {
    const extra = lockNeeded(amount, legs, cap, freeValues(b));
    if (extra) {
      locks = lockParts(b, extra);
      legs = legs.map((l, i) => {
        const lp = locks.find((x) => x.pos === b.positions[i]);
        return lp ? addValue(l, lp.value) : l;
      });
      parts = splitBorrow(amount, legs, cap);
    }
  }
  if (!parts) {
    const room = summarize(legs, cap).available;
    const free = freeValues(b).reduce((s, v) => s + v, 0n);
    const cash = b.legs.reduce((s, l, i) => s + (b.status[i].usable && l.liquidity !== undefined ? l.liquidity : 0n), 0n);
    const cashShort = cash < amount && b.legs.every((l) => l.liquidity !== undefined);
    const why = cashShort
      ? `The lending markets can lend only $${fmtUsdc(cash)} right now.`
      : opts.lock
        ? `Even with all your free stock locked, you can borrow about $${fmtUsdc(room)} at this risk level.`
        : free > 0n
          ? `You can borrow up to $${fmtUsdc(room)} against what is locked now. Lock more first, or choose to lock just enough free stock in the same step.`
          : `You can borrow up to $${fmtUsdc(room)} against what is locked now. Buy or lock more stock first.`;
    return { ok: false, reason: why, code: cashShort ? "cash" : opts.lock ? "collateral_with_free" : "collateral", room };
  }
  const after = legs.map((l, i) => ({ ...l, debt: l.debt + parts![i] }));
  return { ok: true, parts, locks, after, capBps: cap, raiseCap };
}

/** The most one borrow can take at `risk` right now (optionally with all free stock locked). */
export function maxBorrowOf(b: Basket, vaultCapBps: bigint, risk: "low" | "mid" | "high" = "mid", withFree = false): bigint {
  if (risk === "high" && b.weekend) return 0n;
  const levelBps = LEVELS.find((l) => l.key === risk)!.pct * 100n;
  const cap = risk === "high" && vaultCapBps < HIGH_CAP_BPS ? HIGH_CAP_BPS : vaultCapBps;
  const fv = freeValues(b);
  const legs = b.legs.map((l, i) => {
    const capped = { ...l, borrowCapBps: l.borrowCapBps !== undefined && l.borrowCapBps < levelBps ? l.borrowCapBps : levelBps };
    return withFree ? addValue(capped, fv[i]) : capped;
  });
  return legs.reduce((s, l) => s + roomOf(l, cap), 0n);
}

// ---- calls (one vault multicall through lib/batch.ts vaultBatch; approvals first)

/** Lock free stock: vault first; the wallet part moves in with depositStock after an exact approval. */
export function lockPartCalls(vault: Address, locks: readonly LockPart[], allowanceToVault: (token: Address) => bigint): Call[] {
  const approvals: Call[] = [];
  const inner: Call[] = [];
  for (const l of locks) {
    const a = l.pos.asset;
    if (l.fromWallet > 0n) {
      if (allowanceToVault(a.token) < l.fromWallet)
        approvals.push({ label: `Allow your vault to take your ${a.symbol}`, address: a.token, abi: erc20Abi, functionName: "approve", args: [vault, l.fromWallet] });
      inner.push({ label: `Move ${a.symbol} from your wallet into your vault`, address: vault, abi: vaultAbi, functionName: "depositStock", args: [a.token, l.fromWallet] });
    }
    inner.push({ label: `Lock ${a.symbol} as collateral`, address: vault, abi: vaultAbi, functionName: "addCollateral", args: [a.token, l.fromIdle + l.fromWallet] });
  }
  return [...approvals, ...inner];
}

/** One borrow per leg with an amount. The USDG always goes to `to`, the connected wallet. */
export function borrowPartCalls(vault: Address, positions: readonly BorrowPos[], parts: readonly bigint[], to: Address): Call[] {
  return positions
    .map((x, i) => ({ x, usdc: parts[i] ?? 0n }))
    .filter((p) => p.usdc > 0n)
    .map((p) => ({ label: `Borrow $${fmtUsdc(p.usdc)} against your ${p.x.asset.symbol}`, address: vault, abi: vaultAbi, functionName: "borrow", args: [p.x.asset.token, 0n, p.usdc, to] }));
}

/**
 * Rebalance (design 2.5): borrow on the strong legs to the person's own wallet, then repay the weak leg
 * from it, all in one vault batch. Only the USDG allowance to the person's own vault must cover `x`
 * (an exact approval step first when it does not). Contains a borrow, so it is gated like a borrow.
 */
export function rebalanceCalls(vault: Address, positions: readonly BorrowPos[], from: number, x: bigint, to: readonly bigint[], me: Address, usdgAllowance: bigint): Call[] {
  const approve: Call[] = usdgAllowance >= x ? [] : [{ label: "Allow your vault to take the repayment", address: ADDR.cash, abi: erc20Abi, functionName: "approve", args: [vault, x] }];
  return [
    ...approve,
    ...borrowPartCalls(vault, positions, to, me),
    { label: `Repay $${fmtUsdc(x)} of your ${positions[from].asset.symbol} loan`, address: vault, abi: vaultAbi, functionName: "repay", args: [positions[from].asset.token, x] },
  ];
}

/** Liquidation price of one leg (8 decimals, like the feed), or undefined with no debt or no price. */
export function liquidationPrice(pos: BorrowPos, leg: Leg): bigint | undefined {
  if (leg.debt <= 0n || !pos.price) return undefined;
  const maxDebt = leg.maxDebt ?? (leg.value * leg.lltv) / WAD;
  if (maxDebt <= 0n) return undefined;
  return (pos.price * leg.debt) / maxDebt;
}

/**
 * USDG to approve for "repay all" (red audit R2-B14): every loan plus its fee, with a small margin for the
 * interest that builds up until the transaction lands (0.05% and one cent). The vault pulls only what is
 * owed, so the margin is all that can be left approved, never a large leftover.
 */
export const repayAllApproval = (total: bigint) => total + total / 2_000n + 10_000n;
