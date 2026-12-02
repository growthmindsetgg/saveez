import type { ChainEvent } from "./events.ts";
import { byPosition } from "./events.ts";
import {
  AGENT_TRACK_SHARE,
  BORROW_THEN_REPAY_WINDOW,
  BUY_THEN_SELL_WINDOW,
  CATEGORIES,
  CATEGORY_RULES,
  CONSISTENCY_MAX_DAYS,
  CONSISTENCY_PER_DAY,
  DAY_SECONDS,
  DOLLAR_CAP_PER_WEEK,
  DOLLAR_SCALE,
  MIN_USDG,
  PREPARE_MATCH_SECONDS,
  RULES_VERSION,
  STREAK_MAX_EPOCHS,
  STREAK_PER_EPOCH,
  WEEKLY_CAP,
  type Category,
} from "./rules.ts";

/**
 * Weekly scoring: a pure function of the decoded chain events (plus a few inputs the caller reads once).
 * No clock, no randomness, no network. Events are sorted by (block, log index), output rows by wallet,
 * so the same input always gives the same rows and the same hash (hash.ts).
 *
 * Points never depend on the agent prepare log: that only sets the track label (person or agent).
 */

const BIG = (n: number | bigint) => BigInt(n);
const D = 10_000_000n; // 10 USDG in 6 decimals: the "usd / 10" of the formula

const bitLength = (x: bigint) => x.toString(2).length;

/**
 * floor(12 * log2(1 + usd / 10)) in exact integer maths. `usd` is USDG in 6 decimals.
 * With x = 10 + usd (both in USDG micro-units over 10 USDG), the answer is the largest n with
 * 2^n * D^12 <= x^12, found by comparing big integers, so there is no floating point anywhere.
 */
export function dollarPoints(usd: bigint): number {
  if (usd <= 0n) return 0;
  const x = D + usd;
  const X = x ** BIG(DOLLAR_SCALE);
  const Y = D ** BIG(DOLLAR_SCALE);
  let n = bitLength(X) - bitLength(Y);
  if (n < 0) n = 0;
  while (n > 0 && Y << BIG(n) > X) n--;
  while (Y << BIG(n + 1) <= X) n++;
  return n;
}

export type ScoreWindow = {
  /** First and last block of the epoch (both included). Events outside it are context for the wash rules only. */
  fromBlock: number;
  toBlock: number;
  /** Epoch start (Monday 00:00 UTC) in seconds, to bucket events into days 0 to 6. */
  startSec: number;
};

/** One call the agent API prepared for a wallet (server data; it only sets the track label): the sha256 of the prepared calldata, and when. */
export type AgentPrepare = { wallet: string; hash: string; /** Seconds. */ at: number };

export type ScoreInput = {
  events: readonly ChainEvent[];
  window: ScoreWindow;
  /** SaveEZ contracts, the keeper and the fee recipient (lower case): they never score and are never a counterparty. */
  excluded: ReadonlySet<string>;
  /** Payroll run id to employer, for runs created before the events' range (read from the Payroll contract). */
  runEmployer?: ReadonlyMap<string, string>;
  /** Gift id to sender and amount, for every box a GiftOpened event names (read from GiftBox, which keeps both). */
  giftInfo?: ReadonlyMap<string, { sender: string; usd: bigint }>;
  /** Wallet to the number of consecutive epochs just before this one with a recurring buy that ran (0 to 4). */
  streakPrior?: ReadonlyMap<string, number>;
  prepares?: readonly AgentPrepare[];
};

export type CategoryTotal = { count: number; usd: string; points: number };

export type Breakdown = {
  rulesVersion: number;
  categories: Partial<Record<Category, CategoryTotal>>;
  /** Dollar-part points used (at most DOLLAR_CAP_PER_WEEK). */
  dollarPoints: number;
  consistency: { days: number; points: number };
  streak: { prior: number; points: number };
  /** Sum before the weekly cap. */
  subtotal: number;
  capped: boolean;
  /** Counted actions (chain derived). */
  actions: number;
};

export type ScoreRow = {
  wallet: string;
  points: number;
  track: "person" | "agent";
  agentShare: number;
  breakdown: Breakdown;
};

type Counted = { person: string; cat: Category; usd: bigint; asset?: string };

type PersonState = {
  totals: Map<Category, { count: number; usd: bigint; points: number }>;
  dollar: number;
  days: Set<number>;
  keys: Set<string>;
  actions: number;
  agentActions: number;
};

const key = (...parts: (string | number | undefined)[]) => parts.join("|");

type ClassifyCtx = { runUsd: (e: ChainEvent) => bigint; gift: (e: ChainEvent) => { sender: string; usd: bigint } | undefined };

/** What an event is worth scoring as, before any exclusion. Only actions that moved real money count. */
function classify(e: ChainEvent, ctx: ClassifyCtx): Counted[] {
  switch (e.kind) {
    case "PlanExecuted":
      return [{ person: e.person, cat: "recurringBuy", usd: e.usd, asset: e.asset }];
    case "Invested":
      return e.recurring ? [] : [{ person: e.person, cat: "oneTimeBuy", usd: e.usd, asset: e.asset }];
    case "Sold":
      return [{ person: e.person, cat: "sell", usd: e.usd, asset: e.asset }];
    case "OrderFilled":
      return [{ person: e.person, cat: "orderFill", usd: e.usd, asset: e.asset }];
    case "Claimed":
      return e.usd > 0n ? [{ person: e.person, cat: "paydayShare", usd: e.usd }] : [];
    case "RunCreated":
      return [{ person: e.person, cat: "payrollRun", usd: ctx.runUsd(e) }];
    case "Borrowed":
      return [{ person: e.person, cat: "borrow", usd: e.usd, asset: e.asset }];
    case "Repaid":
      return [{ person: e.person, cat: "repay", usd: e.usd, asset: e.asset }];
    case "EarningStarted":
      return [{ person: e.person, cat: "earn", usd: e.usd }];
    case "GiftOpened": {
      // A gift scores only once it is OPENED. A revoked, declined or refunded box scores nothing.
      const g = ctx.gift(e);
      if (!g || g.sender === e.person) return [];
      return [
        { person: g.sender, cat: "giftSent", usd: g.usd },
        { person: e.person, cat: "giftOpened", usd: g.usd },
      ];
    }
    default:
      return [];
  }
}

/** True when `list` has a timestamp in [ts - window, ts]. */
const within = (list: number[] | undefined, ts: number, window: number) => !!list && list.some((t) => t >= ts - window && t <= ts);

export function scoreEpoch(input: ScoreInput): ScoreRow[] {
  const { window: w, excluded } = input;
  const events = [...input.events].sort(byPosition);
  const inEpoch = (e: ChainEvent) => e.block >= w.fromBlock && e.block <= w.toBlock;
  const person = new Map<string, PersonState>();
  const stateOf = (wallet: string) => {
    let s = person.get(wallet);
    if (!s) {
      s = { totals: new Map(), dollar: 0, days: new Set(), keys: new Set(), actions: 0, agentActions: 0 };
      person.set(wallet, s);
    }
    return s;
  };

  // Payroll runs: employer from RunCreated, recipients from SalaryAssigned. Salary paid to the employer itself
  // is not counted: the run amount is what went to other people (a run that only pays the employer is nothing).
  const runEmployer = new Map(input.runEmployer ?? []);
  const selfSalary = new Map<string, bigint>();
  for (const e of events) if (e.kind === "RunCreated" && e.ref) runEmployer.set(e.ref, e.person);
  for (const e of events) {
    if (e.kind === "SalaryAssigned" && e.ref && runEmployer.get(e.ref) === e.person) selfSalary.set(e.ref, (selfSalary.get(e.ref) ?? 0n) + e.usd);
  }
  const runUsd = (e: ChainEvent) => {
    const v = e.usd - (selfSalary.get(e.ref ?? "") ?? 0n);
    return v > 0n ? v : 0n;
  };

  // Net flows: a loan repaid, or cash taken back out of earning, in the same epoch is not new activity.
  const repaid = new Set<string>();
  const earnStopped = new Set<string>();
  for (const e of events) {
    if (!inEpoch(e)) continue;
    if (e.kind === "Repaid") repaid.add(key(e.person, e.asset));
    if (e.kind === "EarningStopped") earnStopped.add(e.person);
  }

  const gifts = input.giftInfo ?? new Map<string, { sender: string; usd: bigint }>();
  const prepares = new Map<string, AgentPrepare[]>();
  for (const p of input.prepares ?? []) {
    const k = p.wallet.toLowerCase();
    const list = prepares.get(k) ?? [];
    list.push({ wallet: k, hash: p.hash, at: p.at });
    prepares.set(k, list);
  }
  // Agent assisted: this very transaction carried calldata the agent API prepared for this wallet within the day before.
  const agentAssisted = (e: ChainEvent, who: string) => !!e.inputHash && who === e.person && (prepares.get(who) ?? []).some((p) => p.hash === e.inputHash && p.at <= e.ts && p.at >= e.ts - PREPARE_MATCH_SECONDS);

  // Running history for the wash rules (events earlier in the sorted order only).
  const buys = new Map<string, number[]>();
  const borrows = new Map<string, number[]>();
  const push = (m: Map<string, number[]>, k: string, ts: number) => {
    const list = m.get(k) ?? [];
    list.push(ts);
    m.set(k, list);
  };

  for (const e of events) {
    const items = inEpoch(e) ? classify(e, { runUsd, gift: (x) => gifts.get(x.ref ?? "") }) : [];
    for (const c of items) {
      if (excluded.has(c.person)) continue;
      const rule = CATEGORY_RULES[c.cat];
      let skip = false;
      // A gift from or to a SaveEZ contract does not count.
      if (c.cat === "giftOpened" && excluded.has(gifts.get(e.ref ?? "")?.sender ?? "")) skip = true;
      // An employee claiming from their own run does not score the payday share.
      if (c.cat === "paydayShare" && runEmployer.get(e.ref ?? "") === c.person) skip = true;
      // Buy then sell of the same asset within 24 hours: the sale scores nothing (the buy already did).
      if ((c.cat === "sell" || c.cat === "orderFill") && within(buys.get(key(c.person, c.asset)), e.ts, BUY_THEN_SELL_WINDOW)) skip = true;
      // Loops net out: a loan repaid the same week scores once (the repayment); a repayment of a loan taken
      // in the last day scores nothing; cash taken back out of earning the same week does not count.
      if (c.cat === "borrow" && repaid.has(key(c.person, c.asset))) skip = true;
      if (c.cat === "repay" && within(borrows.get(key(c.person, c.asset)), e.ts, BORROW_THEN_REPAY_WINDOW)) skip = true;
      if (c.cat === "earn" && earnStopped.has(c.person)) skip = true;
      // Minimum amount, on the value that actually moved.
      if (!skip && rule.minimum && c.usd < MIN_USDG) skip = true;
      if (skip) continue;

      const st = stateOf(c.person);
      const day = Math.floor((e.ts - w.startSec) / DAY_SECONDS);
      const dayKey = rule.oncePerAssetPerDay && c.asset ? key("day", c.cat, c.asset, day) : undefined;
      const seen = st.totals.get(c.cat)?.count ?? 0;
      // A repeat of a qualifying action (same asset and day, or the 6th of a kind) earns nothing.
      if ((dayKey && st.keys.has(dayKey)) || seen >= rule.perWeek) continue;
      if (dayKey) st.keys.add(dayKey);
      let pts = rule.base;
      if (rule.dollarWeight !== null) {
        const part = Math.floor((dollarPoints(c.usd) * rule.dollarWeight) / 100);
        const used = Math.min(part, Math.max(0, DOLLAR_CAP_PER_WEEK - st.dollar));
        st.dollar += used;
        pts += used;
      }
      const t = st.totals.get(c.cat) ?? { count: 0, usd: 0n, points: 0 };
      t.count += 1;
      t.usd += c.usd;
      t.points += pts;
      st.totals.set(c.cat, t);
      st.days.add(day);
      st.actions += 1;
      if (agentAssisted(e, c.person)) st.agentActions += 1;
    }

    // Update the history after the event (in or out of the epoch), so a later event sees it.
    if (e.kind === "Invested" || e.kind === "SipBought") push(buys, key(e.person, e.asset), e.ts);
    if (e.kind === "Borrowed") push(borrows, key(e.person, e.asset), e.ts);
  }

  const rows: ScoreRow[] = [];
  for (const [wallet, st] of person) {
    if (st.actions === 0) continue;
    const categories: Breakdown["categories"] = {};
    let sum = 0;
    for (const cat of CATEGORIES) {
      const t = st.totals.get(cat);
      if (!t) continue;
      categories[cat] = { count: t.count, usd: t.usd.toString(), points: t.points };
      sum += t.points;
    }
    const consistency = CONSISTENCY_PER_DAY * Math.min(CONSISTENCY_MAX_DAYS, st.days.size);
    const prior = Math.max(0, Math.min(STREAK_MAX_EPOCHS - 1, input.streakPrior?.get(wallet) ?? 0));
    const ran = (st.totals.get("recurringBuy")?.count ?? 0) > 0;
    const streak = ran ? STREAK_PER_EPOCH * Math.min(STREAK_MAX_EPOCHS, prior + 1) : 0;
    const subtotal = sum + consistency + streak;
    const points = Math.min(WEEKLY_CAP, subtotal);
    const share = Math.round((st.agentActions / st.actions) * 1000) / 1000;
    rows.push({
      wallet,
      points,
      track: st.agentActions > 0 && st.agentActions / st.actions >= AGENT_TRACK_SHARE ? "agent" : "person",
      agentShare: share,
      breakdown: {
        rulesVersion: RULES_VERSION,
        categories,
        dollarPoints: st.dollar,
        consistency: { days: st.days.size, points: consistency },
        streak: { prior, points: streak },
        subtotal,
        capped: subtotal > WEEKLY_CAP,
        actions: st.actions,
      },
    });
  }
  return rows.sort((a, b) => (a.wallet < b.wallet ? -1 : a.wallet > b.wallet ? 1 : 0));
}

/** True when a wallet's week has a counted recurring buy (the streak input of the next epoch). */
export const hadRecurringBuy = (b: Pick<Breakdown, "categories">) => (b.categories.recurringBuy?.count ?? 0) > 0;

/** Consecutive epochs (most recent first) ending just before this one, from per-epoch "had a recurring buy" flags. Capped at 4. */
export function streakPriorFrom(previous: readonly boolean[]): number {
  let n = 0;
  for (const had of previous) {
    if (!had) break;
    n += 1;
    if (n >= STREAK_MAX_EPOCHS - 1) break;
  }
  return n;
}

/** Consecutive earlier epochs a wallet had a recurring buy, from the per-epoch wallet sets (most recent epoch first). */
export function streakPriorFromSets(sets: readonly ReadonlySet<string>[]): Map<string, number> {
  const out = new Map<string, number>();
  if (sets.length === 0) return out;
  for (const wallet of sets[0]) {
    let n = 1;
    while (n < sets.length && sets[n].has(wallet) && n < STREAK_MAX_EPOCHS - 1) n++;
    out.set(wallet, n);
  }
  return out;
}
