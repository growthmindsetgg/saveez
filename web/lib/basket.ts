/**
 * Collateral basket maths. Pure bigint, no imports, unit tested in basket.test.ts.
 *
 * Morpho markets take one collateral asset each, so a "basket" is several isolated loans shown as one
 * (docs/BORROW-BASKET.md): the person locks some of each asset, sees one combined borrow limit, and a
 * borrow is split so each market sits at the same loan-to-limit ratio (the same health). Each market is
 * still liquidated on its own when its own price falls, so the headline health is the WEAKEST loan.
 *
 * Rules from the approved design (section 2):
 * - Headroom: a leg is filled to at most 99% of its cap, less one cent (HEADROOM_BPS). Morpho rounds
 *   borrow shares up and interest keeps building, so a leg filled to exactly its cap reverts
 *   BorrowCapExceeded (EmployeeVault._checkCap) and undoes the whole batch.
 * - Cash buffer: a leg borrows at most 98% of what its market can lend (CASH_BUFFER_BPS).
 * - Usable: a leg whose price is paused or refused gets no new borrowing (its debt still counts).
 * - Dust: no leg gets a share under $1 or under 2% of the amount; with no split that meets it, the
 *   single leg with the most room takes it all.
 * - Repay is fee-aware: EmployeeVault.repay pays that leg's SaveEZ fee first.
 *
 * Units: USDC amounts have 6 decimals, lltv and health are WAD (1e18 = 1.0), caps are basis points.
 */
const WAD = 10n ** 18n;
const YEAR = 31_536_000n;
const BPS = 10_000n;
const CENT = 10_000n;

/** Each leg is filled to at most 99% of its cap (1% headroom for rounding and interest). */
export const HEADROOM_BPS = 100n;
/** Each leg borrows at most 98% of its market's cash (2% buffer: cash moves between quote and send). */
export const CASH_BUFFER_BPS = 200n;
/** Smallest share one leg may get: $1.00 ... */
export const MIN_LEG_UNITS = 1_000_000n;
/** ... and at least 2% of the amount. */
export const MIN_LEG_SHARE_BPS = 200n;

export type Leg = {
  /** USDC value of the collateral locked in this market. */
  value: bigint;
  /** Liquidation loan-to-value of the market, WAD. */
  lltv: bigint;
  /** USDC owed in this market. */
  debt: bigint;
  /** USDC the market can still lend. Undefined means no limit known. */
  liquidity?: bigint;
  /**
   * The liquidation limit itself when the lending adapter reported it (with the D-C-10 margin, the same
   * figure EmployeeVault._checkCap is measured against). Undefined: value x lltv.
   */
  maxDebt?: bigint;
  /** False: no new borrowing on this leg (price paused or refused). Its debt still counts. Default true. */
  usable?: boolean;
  /** Most of the liquidation limit NEW borrowing may reach on this leg, bps (the weekend Mid cap). Default: the vault cap. */
  borrowCapBps?: bigint;
  /** SaveEZ fee built up on this leg (USDC), paid first on repayment. */
  fee?: bigint;
};

/** Debt at which this leg can be liquidated. */
export const maxDebtOf = (l: Leg) => l.maxDebt ?? (l.value * l.lltv) / WAD;

/** Most this leg may owe under the vault's borrow cap. */
export const capLimitOf = (l: Leg, capBps: bigint) => (maxDebtOf(l) * capBps) / BPS;

/** What new borrowing may fill this leg to: 99% of its cap (or its weekend cap), less one cent. */
export function safeLimitOf(l: Leg, capBps: bigint): bigint {
  const cap = l.borrowCapBps !== undefined && l.borrowCapBps < capBps ? l.borrowCapBps : capBps;
  const lim = (capLimitOf(l, cap) * (BPS - HEADROOM_BPS)) / BPS;
  return lim > CENT ? lim - CENT : 0n;
}

/** Cash this leg's market can lend to us: 98% of its cash. Undefined: no limit known. */
const cashOf = (l: Leg) => (l.liquidity === undefined ? undefined : (l.liquidity * (BPS - CASH_BUFFER_BPS)) / BPS);

/** USDC this leg can still borrow: usable, under the safe limit and within its market's cash buffer. */
export function roomOf(l: Leg, capBps: bigint): bigint {
  if (l.usable === false) return 0n;
  const lim = safeLimitOf(l, capBps);
  let room = lim > l.debt ? lim - l.debt : 0n;
  const cash = cashOf(l);
  if (cash !== undefined && cash < room) room = cash;
  return room;
}

/** Health of one leg (WAD): liquidation limit over debt. Undefined with no debt. */
export const healthOf = (l: Leg): bigint | undefined => (l.debt > 0n ? (maxDebtOf(l) * WAD) / l.debt : undefined);

export type Summary = {
  locked: bigint;
  maxDebt: bigint;
  /**
   * The combined borrow limit: sum of every leg's safe limit (99% of its cap, the weekend cap applied). The
   * one figure Borrow and Portfolio both show (red audit R2-B02). Same as `safeLimit`.
   */
  limit: bigint;
  /** Same as `limit`. */
  safeLimit: bigint;
  /** Sum of every leg's raw cap (debt EmployeeVault._checkCap allows), without the headroom. */
  capLimit: bigint;
  debt: bigint;
  /** Sum of every leg's room: what one more borrow can reach right now. */
  available: bigint;
  /** Average health, WAD: sum of limits over sum of debts. Shown second. Undefined with no loan. */
  health?: bigint;
  /** Same as `health`, named for what it is. */
  average?: bigint;
  /** Lowest health of any leg with a loan, WAD. This leg is liquidated first: the headline figure. */
  weakest?: bigint;
  /** Index of that leg. */
  weakestIndex?: number;
};

export function summarize(legs: Leg[], capBps: bigint): Summary {
  let locked = 0n, maxDebt = 0n, capLimit = 0n, safeLimit = 0n, debt = 0n, available = 0n;
  let weakest: bigint | undefined;
  let weakestIndex: number | undefined;
  legs.forEach((l, i) => {
    locked += l.value;
    maxDebt += maxDebtOf(l);
    capLimit += capLimitOf(l, capBps);
    safeLimit += safeLimitOf(l, capBps);
    debt += l.debt;
    available += roomOf(l, capBps);
    const h = healthOf(l);
    // A tie goes to the larger loan (more is at stake).
    if (h !== undefined && (weakest === undefined || h < weakest || (h === weakest && weakestIndex !== undefined && l.debt > legs[weakestIndex].debt))) {
      weakest = h;
      weakestIndex = i;
    }
  });
  const health = debt > 0n ? (maxDebt * WAD) / debt : undefined;
  return { locked, maxDebt, limit: safeLimit, safeLimit, capLimit, debt, available, health, average: health, weakest, weakestIndex };
}

/** Hand out `amount` in proportion to `want`, never above `max`, topping up from legs with spare. */
function distribute(amount: bigint, want: bigint[], max: bigint[]): bigint[] {
  const out = want.map((w, i) => (w < max[i] ? w : max[i]));
  const wantSum = out.reduce((a, b) => a + b, 0n);
  if (wantSum > amount) {
    for (let i = 0; i < out.length; i++) out[i] = (out[i] * amount) / wantSum;
  }
  let left = amount - out.reduce((a, b) => a + b, 0n);
  // Rounding dust and anything the targets did not cover: largest spare first.
  const order = out.map((_, i) => i).sort((a, b) => (max[b] - out[b] > max[a] - out[a] ? 1 : -1));
  for (const i of order) {
    if (left === 0n) break;
    const spare = max[i] - out[i];
    const add = spare < left ? spare : left;
    out[i] += add;
    left -= add;
  }
  return out;
}

/** Equal-ratio split over the legs in `use` (others get 0). Undefined when their room is too small. */
function equalSplit(amount: bigint, legs: Leg[], capBps: bigint, use: boolean[]): bigint[] | undefined {
  const rooms = legs.map((l, i) => (use[i] ? roomOf(l, capBps) : 0n));
  if (amount > rooms.reduce((a, b) => a + b, 0n)) return undefined;
  const limits = legs.map((l, i) => (use[i] ? safeLimitOf(l, capBps) : 0n));
  const total = limits.reduce((a, b) => a + b, 0n);
  const after = legs.reduce((a, l, i) => a + (use[i] ? l.debt : 0n), 0n) + amount;
  const want = legs.map((l, i) => {
    if (!use[i] || total === 0n) return 0n;
    const target = (limits[i] * after) / total;
    return target > l.debt ? target - l.debt : 0n;
  });
  return distribute(amount, want, rooms);
}

/** Smallest share a leg may get for a borrow of `amount`: $1 and 2% of the amount. */
export const minLegShare = (amount: bigint) => {
  const pct = (amount * MIN_LEG_SHARE_BPS) / BPS;
  return pct > MIN_LEG_UNITS ? pct : MIN_LEG_UNITS;
};

/**
 * Split a borrow across the usable legs so every leg ends at the same share of its safe limit, then
 * apply the dust rule. Parts always add up exactly to `amount`. Undefined when the basket cannot lend
 * that much.
 */
export function splitBorrow(amount: bigint, legs: Leg[], capBps: bigint): bigint[] | undefined {
  if (amount <= 0n) return legs.map(() => 0n);
  const use = legs.map((l) => roomOf(l, capBps) > 0n);
  let parts = equalSplit(amount, legs, capBps, use);
  if (!parts) return undefined;
  const min = minLegShare(amount);
  // Drop the smallest dust leg and split again, while the rest can still take the whole amount.
  for (;;) {
    const dust = parts
      .map((p, i) => ({ p, i }))
      .filter((x) => x.p > 0n && x.p < min)
      .sort((a, b) => (a.p < b.p ? -1 : a.p > b.p ? 1 : 0))[0];
    if (!dust) return parts;
    const next = [...use];
    next[dust.i] = false;
    const again = equalSplit(amount, legs, capBps, next);
    if (!again) break;
    use[dust.i] = false;
    parts = again;
  }
  // No split meets the rule: the one leg with the most room takes it all when it can.
  const rooms = legs.map((l) => roomOf(l, capBps));
  let best = 0;
  rooms.forEach((r, i) => {
    if (r > rooms[best]) best = i;
  });
  if (rooms[best] >= amount) return legs.map((_, i) => (i === best ? amount : 0n));
  return parts;
}

/** What one leg's loan falls by when `paid` goes to it: the SaveEZ fee is paid first. */
export const loanReduction = (l: Leg, paid: bigint) => {
  const fee = l.fee ?? 0n;
  const toLoan = paid > fee ? paid - fee : 0n;
  return toLoan > l.debt ? l.debt : toLoan;
};

/**
 * Split a repayment so the riskiest legs (highest debt to cap) are paid down first, counting each leg's
 * SaveEZ fee (EmployeeVault.repay pays it before the loan). Never above a leg's debt plus fee. With
 * `amount` at or above everything owed, each leg gets its debt plus fee.
 */
export function splitRepay(amount: bigint, legs: Leg[], capBps: bigint): bigint[] {
  const owed = legs.map((l) => (l.debt > 0n ? l.debt + (l.fee ?? 0n) : 0n));
  const total = owed.reduce((a, b) => a + b, 0n);
  if (amount >= total) return owed;
  if (amount <= 0n) return legs.map(() => 0n);
  const limits = legs.map((l) => capLimitOf(l, capBps));
  const limitSum = limits.reduce((a, lim, i) => a + (owed[i] > 0n ? lim : 0n), 0n);
  const after = total - amount;
  const want = owed.map((o, i) => {
    if (o === 0n) return 0n;
    const target = limitSum > 0n ? (limits[i] * after) / limitSum : 0n;
    return owed[i] > target ? owed[i] - target : 0n;
  });
  return distribute(amount, want, owed);
}

export type Rebalance = {
  /** The weakest leg, whose loan is paid down. */
  from: number;
  /** USDG repaid on that leg (its fee first, then the loan). */
  x: bigint;
  /** USDG borrowed on each leg (0 on `from` and on legs without room), summing to `x`. */
  to: bigint[];
  /** Health of every leg after, WAD (undefined with no debt). */
  after: (bigint | undefined)[];
};

/**
 * Move debt from the weakest leg to legs with room, in one batch (design 2.5): borrow on the others to
 * the person's wallet, then repay the weak leg from it. Without `amount`, sized so the weak leg ends at
 * about the same debt-to-limit ratio as the rest. Offered only when every leg with a loan is usable and
 * at least two legs have collateral. Undefined when there is nothing useful to move.
 */
export function splitRebalance(legs: Leg[], capBps: bigint, amount?: bigint): Rebalance | undefined {
  if (legs.some((l) => l.debt > 0n && l.usable === false)) return undefined;
  const s = summarize(legs, capBps);
  const from = s.weakestIndex;
  if (from === undefined) return undefined;
  const weak = legs[from];
  const others = legs.map((l, i) => ({ ...l, usable: i === from ? false : l.usable }));
  const room = others.reduce((a, l) => a + roomOf(l, capBps), 0n);
  if (room <= 0n) return undefined;
  const fee = weak.fee ?? 0n;
  let x: bigint;
  if (amount !== undefined) x = amount;
  else {
    const limits = legs.map((l) => safeLimitOf(l, capBps));
    const totalLimit = limits.reduce((a, b) => a + b, 0n);
    if (totalLimit === 0n) return undefined;
    // Weak leg's loan at the basket's overall ratio; the fee on it is paid first, so add it.
    const target = (limits[from] * s.debt) / totalLimit;
    x = weak.debt > target ? weak.debt - target + fee : 0n;
  }
  const most = weak.debt + fee;
  if (x > most) x = most;
  if (x > room) x = room;
  if (x <= fee || x < MIN_LEG_UNITS) return undefined;
  const to = splitBorrow(x, others, capBps);
  if (!to) return undefined;
  const after = legs.map((l, i) => healthOf({ ...l, debt: i === from ? l.debt - loanReduction(l, x) : l.debt + to[i] }));
  return { from, x, to, after };
}

/**
 * Lock and borrow (design 2.2, step 4): the least extra collateral VALUE per leg so that `amount` fits,
 * taken only from free stock (`freeValue`, USDC value per leg), emptiest legs first (lowest debt to safe
 * limit, then the most free stock). Never more than is free. Undefined when even all free stock is not
 * enough. The caller turns values into tokens (rounded up) and shows exactly what it locks.
 */
export function lockNeeded(amount: bigint, legs: Leg[], capBps: bigint, freeValue: bigint[]): bigint[] | undefined {
  const extra = legs.map(() => 0n);
  const withExtra = () => legs.map((l, i) => addValue(l, extra[i]));
  if (splitBorrow(amount, legs, capBps)) return extra;
  const ratio = (l: Leg) => {
    const lim = safeLimitOf(l, capBps);
    return lim === 0n ? 0n : (l.debt * WAD) / lim;
  };
  const order = legs
    .map((_, i) => i)
    .filter((i) => legs[i].usable !== false && freeValue[i] > 0n && legs[i].lltv > 0n)
    .sort((a, b) => {
      const ra = ratio(legs[a]);
      const rb = ratio(legs[b]);
      if (ra !== rb) return ra < rb ? -1 : 1;
      return freeValue[b] > freeValue[a] ? 1 : freeValue[b] < freeValue[a] ? -1 : 0;
    });
  for (const i of order) {
    const now = summarize(withExtra(), capBps).available;
    if (now >= amount && splitBorrow(amount, withExtra(), capBps)) return extra;
    const short = amount - (now < amount ? now : amount);
    // Room per dollar locked on this leg: lltv x cap x 99%. Value needed, rounded up, plus a cent.
    const l = legs[i];
    const cap = l.borrowCapBps !== undefined && l.borrowCapBps < capBps ? l.borrowCapBps : capBps;
    const perWad = (l.lltv * cap * (BPS - HEADROOM_BPS)) / (BPS * BPS);
    if (perWad === 0n) continue;
    // The safe limit keeps one cent back, so cover the shortfall plus two cents: a second leg is never
    // touched just for rounding (no dust locks).
    let need = ((short + 2n * CENT) * WAD + perWad - 1n) / perWad + CENT;
    if (need > freeValue[i]) need = freeValue[i];
    extra[i] = need;
  }
  // Rounding, the one-cent headroom and the dust rule can leave it a hair short: top up 1% at a time.
  for (let k = 0; k < 20; k++) {
    if (splitBorrow(amount, withExtra(), capBps)) return extra;
    let grew = false;
    for (const i of order) {
      if (extra[i] >= freeValue[i]) continue;
      const bump = extra[i] / 100n + CENT;
      extra[i] = extra[i] + bump > freeValue[i] ? freeValue[i] : extra[i] + bump;
      grew = true;
      break;
    }
    if (!grew) break;
  }
  return splitBorrow(amount, withExtra(), capBps) ? extra : undefined;
}

/** A leg with `extraValue` more collateral (its liquidation limit grows by extraValue x lltv). */
export function addValue(l: Leg, extraValue: bigint): Leg {
  if (extraValue <= 0n) return l;
  return { ...l, value: l.value + extraValue, ...(l.maxDebt !== undefined ? { maxDebt: l.maxDebt + (extraValue * l.lltv) / WAD } : {}) };
}

/**
 * Morpho Blue's liquidation incentive for a market (morpho-blue ConstantsLib and Morpho.liquidate):
 * min(1.15, 1 / (1 - 0.3 x (1 - lltv))). Returned as the share of the repaid debt, in basis points
 * (1270 = 12.7%), and as the share of the collateral taken (bonus / (1 + bonus)).
 */
export function liquidationCost(lltv: bigint): { ofDebtBps: number; ofCollateralBps: number } {
  if (lltv <= 0n || lltv > WAD) return { ofDebtBps: 0, ofCollateralBps: 0 };
  const cursor = (3n * WAD) / 10n;
  const denom = WAD - (cursor * (WAD - lltv)) / WAD;
  let factor = (WAD * WAD) / denom;
  const maxFactor = (115n * WAD) / 100n;
  if (factor > maxFactor) factor = maxFactor;
  const bonus = factor - WAD;
  // Rounded to the nearest basis point.
  return { ofDebtBps: Number((bonus * BPS * 2n + WAD) / (2n * WAD)), ofCollateralBps: Number((bonus * BPS * 2n + factor) / (2n * factor)) };
}

/**
 * Morpho compounds interest every second, so a year at `ratePerSecond` costs e^(rate x year) - 1, the
 * borrow APY. Returned in parts per million (50_000 = 5%). Undefined rate gives 0.
 */
export function apyPpm(ratePerSecond: bigint | undefined): number {
  if (ratePerSecond === undefined) return 0;
  return Math.round(Math.expm1((Number(ratePerSecond) / 1e18) * Number(YEAR)) * 1_000_000);
}

/**
 * Yearly USDC the basket earns from reinvested dividends and pays for its loans, at today's values and
 * rates. `dividendBps` is per leg; `ratePerSecond` is Morpho's borrow rate (WAD per second), compounded
 * into an APY; `feeBps` is SaveEZ's yearly borrow fee on the loan (paid on repayment).
 */
export function yearly(legs: (Leg & { dividendBps: number; ratePerSecond?: bigint })[], feeBps = 0n) {
  let earn = 0n, cost = 0n;
  for (const l of legs) {
    // dividendBps may be fractional (net of fees and tax): keep two more decimals of precision.
    earn += (l.value * BigInt(Math.round(l.dividendBps * 100))) / 1_000_000n;
    if (l.ratePerSecond !== undefined) cost += (l.debt * BigInt(apyPpm(l.ratePerSecond))) / 1_000_000n;
    cost += (l.debt * feeBps) / 10_000n;
  }
  return { earn, cost, net: earn - cost };
}
