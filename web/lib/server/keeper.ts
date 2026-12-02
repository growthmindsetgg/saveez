/**
 * The trigger bot's decisions, kept pure so they can be unit tested (keeper.test.ts).
 *
 * Who may press which button:
 * - a due recurring buy (SipRouter v2 executePlan): only the plan's owner, the SaveEZ keeper fixed in
 *   SipRouter at deployment (`router.keeper()`, unless that owner switched it off with
 *   setKeeperAllowed(false)), or an executor the owner approved. Anyone else reverts NotExecutor
 *   (audit M-01). The bot sends from the keeper key and skips plans whose canExecute(user, keeper) is false.
 * - a due payday (Payroll.runSchedule) and an expired gift refund: anyone.
 * - a limit sell order (SellRouter.fillOrder): only its owner, the keeper fixed in SellRouter at deployment
 *   (the same address as SipRouter's, unless the owner switched it off in SellRouter) or an executor the
 *   owner approved. The bot checks SellRouter.canFill(id) first; a fill always sells the whole order for at
 *   least the larger of the limit and the oracle floor (capped at keeperMaxSlippageBps), into the owner's
 *   own vault or wallet. Closing an expired order (expireOrders) is open to anyone and moves nothing.
 * Either way the contracts only ever do what the person or employer set up: that amount, that asset,
 * into that person's own vault, within their price limit (checked on chain by PriceGuard). The bot
 * holds no user funds; its wallet only pays gas.
 *
 * Paydays: since Payroll v2 one runSchedule call pays exactly one payday and moves the schedule to the
 * next future slot, skipping unpaid past ones (audit L-04), so the bot never repeats it per missed payday.
 */

import { priceProblem } from "../plan-status.ts";
import { fillCheckOf, isExpired, ORDER_PAGE, type FillCheck, type OpenOrder } from "../sell.ts";

export type PlanState = {
  usdcPerBuy: bigint;
  nextBuyAt: number;
  /**
   * planView.due: the slot is reached and not more than half an interval old (delta audit D-C-03). A slot
   * run later is skipped by the contract (NotDueYet), so the bot only runs a plan when this is true.
   * Undefined only in older callers: then `nextBuyAt <= now` is used.
   */
  due?: boolean;
  /** Cash the user still allows SipRouter to take (v2 sets it to what the plans need). */
  allowance: bigint;
  walletUsdc: bigint;
  /** canExecute(user, keeper): false when the user switched the keeper off. Defaults to true. */
  canExecute?: boolean;
  /** PriceGuard would accept the asset's oracle price now (planView.priceOk). Defaults to true. */
  priceOk?: boolean;
  /** The network's sequencer is up and past its grace period (planView.sequencerOk). Defaults to true. */
  sequencerOk?: boolean;
  /** planView.priceUpdatedAt and maxPriceAge: tell a paused feed (fresh but refused) from a stale one. */
  priceUpdatedAt?: number;
  maxPriceAge?: number;
};

/**
 * - ended: no active plan (cancelled, or its last buy ran: SipRouter v2 ends it by itself)
 * - not-allowed: the user switched the keeper off (and did not approve this bot as an executor)
 * - slot-skipped: the slot is more than half an interval old, so the contract skips it (planView.due false);
 *   the plan waits for its next slot and the row is kept
 * - network-paused / stale-price / oracle-paused: the buy would revert now (planView.priceOk false); it is
 *   skipped without counting as a failure. oracle-paused: the token's issuer paused its feed (D-C-01).
 * - no-approval / no-usdc: the wallet cannot pay this buy right now
 */
export type PlanDecision =
  | "run"
  | "not-due"
  | "slot-skipped"
  | "ended"
  | "not-allowed"
  | "network-paused"
  | "stale-price"
  | "oracle-paused"
  | "no-approval"
  | "no-usdc"
  | "dust";

/**
 * Smallest buy and smallest payday the bot runs (audit W-02). Smaller ones still work on the chain
 * (anyone, the owner included, can press the button), but the bot spends no gas or run slots on
 * them: 1 micro-USDC plans and paydays were the cheap way to fill every run.
 */
export const MIN_BOT_PLAN_USDC = 1_000_000n;
export const MIN_BOT_PAYDAY_USDC = 1_000_000n;

export function planDecision(p: PlanState, now: number): PlanDecision {
  if (p.usdcPerBuy === 0n) return "ended";
  if (p.usdcPerBuy < MIN_BOT_PLAN_USDC) return "dust";
  if (p.canExecute === false) return "not-allowed";
  if (p.nextBuyAt > now) return "not-due";
  // Due only while planView.due says so: a slot more than half an interval old is skipped on chain, and
  // retrying it would only revert NotDueYet until the next slot.
  if (p.due === false) return "slot-skipped";
  // Checked before simulating: a weekend stock price, an issuer's feed pause or a sequencer pause is not the
  // plan's fault, so it must not feed the back-off book (and get the row dropped after DROP_AFTER_FAILS).
  if (p.sequencerOk === false) return "network-paused";
  if (p.priceOk === false) return priceProblem({ priceOk: false, sequencerOk: true, priceUpdatedAt: p.priceUpdatedAt, maxPriceAge: p.maxPriceAge }, now) === "paused" ? "oracle-paused" : "stale-price";
  if (p.allowance < p.usdcPerBuy) return "no-approval";
  if (p.walletUsdc < p.usdcPerBuy) return "no-usdc";
  return "run";
}

/**
 * Plan rows to delete from the bot's list: nothing to run any more (the owner can register again).
 * "not-allowed" only counts when the bot's key IS the router's keeper: with a wrong or rotated key every
 * plan reads not-allowed, and deleting them would silently de-register everyone.
 */
export const dropPlanRow = (d: PlanDecision, botIsRouterKeeper: boolean) => d === "ended" || d === "dust" || (d === "not-allowed" && botIsRouterKeeper);

export type ScheduleState = {
  active: boolean;
  nextPayAt: number;
  total: bigint;
  employerBalance: bigint;
};

export type ScheduleDecision = "run" | "paused" | "not-due" | "underfunded" | "dust";

export function scheduleDecision(s: ScheduleState, now: number): ScheduleDecision {
  if (!s.active) return "paused";
  if (s.total < MIN_BOT_PAYDAY_USDC) return "dust";
  if (s.nextPayAt > now) return "not-due";
  if (s.employerBalance < s.total) return "underfunded";
  return "run";
}

export type GiftState = { status: number; expiresAt: number };

export type GiftDecision = "refund" | "not-pending" | "not-expired";

/**
 * True when the bot's key is the keeper SipRouter trusts. If not (a wrong key, or a network deployed
 * without a keeper), no buy can run from this key unless a user approved it as an executor; the route
 * then skips buys and says why, and paydays and gift refunds still run.
 */
export const isRouterKeeper = (routerKeeper: string | undefined, bot: string) => !!routerKeeper && /^0x[0-9a-fA-F]{40}$/.test(routerKeeper) && !/^0x0{40}$/i.test(routerKeeper) && routerKeeper.toLowerCase() === bot.toLowerCase();

/**
 * Gift boxes (src/GiftBox.sol): a box still pending (status 1) at or after its expiry can be
 * refunded by anyone, and the USDC can only ever go back to its sender. The bot presses that button.
 */
export function giftDecision(g: GiftState, now: number): GiftDecision {
  if (g.status !== 1) return "not-pending";
  if (now < g.expiresAt) return "not-expired";
  return "refund";
}

/** Most gift boxes one run reads, newest first (ids run 1 to nextId - 1). */
export const MAX_GIFTS_PER_RUN = 1000;
/** Boxes read per multicall. */
export const GIFT_READ_CHUNK = 100;

export type GiftStepDeps = {
  nextId(): Promise<bigint>;
  /** giftOf for each id, in the same order. */
  giftsOf(ids: bigint[]): Promise<GiftState[]>;
  /** Simulates and sends refundExpired(id); reports its own failures. */
  refund(id: bigint): Promise<void>;
  skip(why: string): void;
};

/**
 * The keeper's gift step: read the newest boxes in chunks and refund every pending box that has
 * expired. Returns the ids it tried to refund. The contract re-checks everything on the refund.
 */
export async function refundExpiredGifts(deps: GiftStepDeps, now: number): Promise<bigint[]> {
  const nextId = await deps.nextId();
  const ids: bigint[] = [];
  for (let id = nextId - 1n; id >= 1n && ids.length < MAX_GIFTS_PER_RUN; id--) ids.push(id);
  const tried: bigint[] = [];
  for (let i = 0; i < ids.length; i += GIFT_READ_CHUNK) {
    const chunk = ids.slice(i, i + GIFT_READ_CHUNK);
    const gifts = await deps.giftsOf(chunk);
    for (let j = 0; j < chunk.length; j++) {
      const d = giftDecision({ status: Number(gifts[j].status), expiresAt: Number(gifts[j].expiresAt) }, now);
      if (d === "refund") {
        tried.push(chunk[j]);
        await deps.refund(chunk[j]);
      } else if (d === "not-expired") deps.skip("gift-not-expired");
    }
  }
  return tried;
}

/** Most transactions one run may send, so a backlog cannot drain the bot's gas in one go. */
export const MAX_TX_PER_RUN = 25;

// ---------------------------------------------------------------------------------------------
// Fair runs (audit W-02). The route collects due targets per step, then `executeRun` sends them:
// - round-robin across paydays, recurring buys and gift refunds, so no step can take every slot;
// - each step has its own cap and each owner (employer or wallet) at most a few per run;
// - a failed simulation does not use a send slot; failures have their own small cap per run;
// - a target that failed is skipped for a while (doubling back-off), remembered between runs;
// - within a step, targets that ran before go first, then new ones, then ones that failed before,
//   each group oldest due first; once the failure caps are reached only proven targets still run;
// - the scan of schedules and plans starts where the last run stopped (a stored cursor).
// ---------------------------------------------------------------------------------------------

export type TargetKind = "payday" | "buy" | "gift-refund" | "order-fill";

export type Target = {
  kind: TargetKind;
  /** Stable id: schedule id, "wallet:asset", gift id, or sell order id. */
  id: string;
  /** Who it belongs to (employer or plan wallet), for the per-owner cap. Gift refunds have none. */
  owner?: string;
  /** When it became due (unix seconds): whoever has waited longest goes first. */
  dueAt?: number;
};

/** Sends allowed per step in one run. Together more than MAX_TX_PER_RUN, so a quiet step leaves room for the others. */
export const STEP_CAP: Record<TargetKind, number> = { payday: 15, buy: 15, "gift-refund": 10, "order-fill": 10 };
/** Most attempts for one employer or one wallet in one run. */
export const MAX_PER_OWNER = 3;
/**
 * Failed simulations allowed per step and per run before the bot stops trying more. They never use a
 * send slot, and the per-step cap means failing buys cannot stop paydays or refunds (or the reverse).
 */
export const MAX_FAILED_PER_STEP = 4;
export const MAX_FAILED_PER_RUN = 8;
/** After this many failures in a row a recurring plan row is dropped (the owner can register it again). */
export const DROP_AFTER_FAILS = 6;
/**
 * Back-off after a failure, counted in cron runs: the cron calls the bot once each weekday
 * (vercel.json, 16:00 UTC), so 1 day plus an hour skips the next run. Then 2, 4 and at most 8 days.
 */
export const backoffSeconds = (fails: number) => Math.min(2 ** Math.max(0, fails - 1), 8) * 86_400 + 3600;

/**
 * What the bot remembers per target: consecutive failures and when it may try again (unix seconds),
 * and `ok`, when it last ran successfully (a "proven" target: it keeps running after the failure caps).
 * `refused` counts consecutive price refusals (see PRICE_REFUSED_BACKOFF_SECONDS): they back the target off
 * like a failure but never count as one.
 */
export type FailureBook = Record<string, { fails: number; until: number; ok?: number; refused?: number }>;
/** Entries kept in the stored book; the most recent are kept first. */
export const MAX_BOOK_ENTRIES = 3000;
/** How long a success keeps a target "proven". */
export const PROVEN_FOR_SECONDS = 35 * 86_400;

/**
 * Back-off after the market refused a buy on price (delta audit D-C-02: the keeper's runs are capped at
 * SipRouter.keeperMaxSlippageBps). Not the plan's fault, so it is a skip, never a failure: no failure cap is
 * used and the row is never dropped for it. Fixed, not doubling: a weekly slot is only due for 3.5 days, and
 * 20 hours lets the next weekday's cron run (16:00 UTC) try again while a rerun the same day does not.
 */
export const PRICE_REFUSED_BACKOFF_SECONDS = 20 * 3600;

/** A send that did not go out but is not a failure: a skip with a reason, optionally backed off. */
export type SendSkip = { skip: string; backoff: boolean };

/**
 * Error names of the exchange adapter (src/adapters/UniswapV3SwapAdapter.sol) that the bot classifies. The
 * adapter's ABI is not in lib/abis.ts, so without these the revert of a refused keeper buy has no name.
 */
export const SWAP_ERRORS_ABI = [
  {
    type: "error",
    name: "SlippageExceeded",
    inputs: [
      { name: "out", type: "uint256" },
      { name: "minOut", type: "uint256" },
    ],
  },
] as const;

/**
 * What a reverted simulation of a recurring buy means for the bot, by the revert's error name:
 * - SlippageExceeded: the pool is further from the oracle price than allowed. When the bot is the keeper and
 *   the plan's own limit is above the cap (`capped`), that is "refused by keeper slippage cap"; either way a
 *   skip with back-off, not a failure.
 * - a stale price, an issuer's feed pause or a network pause that began after planView was read: a skip.
 * - NotDueYet: the slot became too late (or was run) since the read: a skip.
 * Anything else is a real failure (undefined).
 */
export function buyRevertSkip(errorName: string | undefined, capped: boolean): SendSkip | undefined {
  switch (errorName) {
    case "SlippageExceeded":
      return { skip: capped ? "refused-by-keeper-slippage-cap" : "refused-by-plan-slippage", backoff: true };
    case "StalePrice":
      return { skip: "stale-price", backoff: false };
    case "OraclePaused":
      return { skip: "oracle-paused", backoff: false };
    case "SequencerDown":
    case "SequencerGracePeriod":
      return { skip: "network-paused", backoff: false };
    case "NotDueYet":
      return { skip: "slot-skipped", backoff: false };
    default:
      return undefined;
  }
}

/**
 * True when a keeper run of this plan is held to the keeper cap rather than the plan's own limit
 * (SipRouter.slippageFor: min(plan.maxSlippageBps, keeperMaxSlippageBps) when the caller is the keeper).
 */
export const keeperCapped = (planSlippageBps: number, keeperCapBps: number | undefined, botIsKeeper: boolean) =>
  botIsKeeper && keeperCapBps !== undefined && keeperCapBps > 0 && planSlippageBps > keeperCapBps;

const bookKey = (t: Pick<Target, "kind" | "id">) => `${t.kind}:${t.id}`;

export function backedOff(book: FailureBook, t: Pick<Target, "kind" | "id">, now: number): boolean {
  const e = book[bookKey(t)];
  return !!e && (e.fails > 0 || (e.refused ?? 0) > 0) && e.until > now;
}

/** Ran successfully before and has not failed since. */
export function proven(book: FailureBook, t: Pick<Target, "kind" | "id">): boolean {
  const e = book[bookKey(t)];
  return !!e && e.fails === 0 && typeof e.ok === "number";
}

/** A step's order: proven targets, then new ones, then ones that failed before; oldest due first in each group. */
export function fairOrder(targets: Target[], book: FailureBook): Target[] {
  const group = (t: Target) => (proven(book, t) ? 0 : failuresOf(book, t) > 0 ? 2 : 1);
  return targets
    .map((t, i) => ({ t, i }))
    .sort((a, b) => group(a.t) - group(b.t) || (a.t.dueAt ?? Infinity) - (b.t.dueAt ?? Infinity) || a.i - b.i)
    .map((x) => x.t);
}

export function failuresOf(book: FailureBook, t: Pick<Target, "kind" | "id">): number {
  return book[bookKey(t)]?.fails ?? 0;
}

/**
 * The book to store after a run: failures whose back-off ended over a week ago and successes older
 * than PROVEN_FOR_SECONDS are forgotten, malformed entries dropped, and the size is bounded.
 */
export function pruneBook(book: FailureBook, now: number): FailureBook {
  const recent = (e: FailureBook[string]) => Math.max(e.until, e.ok ?? 0);
  const kept = Object.entries(book)
    .filter(
      ([, e]) =>
        e && typeof e.until === "number" && typeof e.fails === "number" && (e.ok === undefined || typeof e.ok === "number") && (e.refused === undefined || typeof e.refused === "number"),
    )
    .filter(([, e]) => ((e.fails > 0 || (e.refused ?? 0) > 0) && e.until > now - 7 * 86_400) || (typeof e.ok === "number" && e.ok > now - PROVEN_FOR_SECONDS))
    .sort((a, b) => recent(b[1]) - recent(a[1]))
    .slice(0, MAX_BOOK_ENTRIES);
  return Object.fromEntries(kept);
}

/** Interleaves the steps' queues one item at a time: payday, buy, refund, payday, buy, ... */
export function roundRobin<T>(queues: T[][]): T[] {
  const out: T[] = [];
  const longest = Math.max(0, ...queues.map((q) => q.length));
  for (let i = 0; i < longest; i++) for (const q of queues) if (i < q.length) out.push(q[i]);
  return out;
}

/**
 * Ids to read this run, `size` at most, starting at `cursor` and wrapping around 1..count.
 * Returns the ids and the cursor for the next run.
 */
export function scanWindow(cursor: number, count: number, size: number): { ids: number[]; next: number } {
  if (count <= 0 || size <= 0) return { ids: [], next: 1 };
  const start = Number.isInteger(cursor) && cursor >= 1 && cursor <= count ? cursor : 1;
  const n = Math.min(size, count);
  const ids = Array.from({ length: n }, (_, i) => ((start - 1 + i) % count) + 1);
  return { ids, next: (ids[n - 1] % count) + 1 };
}

/** Rotates a list so it starts at `offset` (wrapping), for rows read from the database in a fixed order. */
export function rotate<T>(items: T[], offset: number): T[] {
  if (!items.length) return items;
  const k = ((Math.trunc(offset) % items.length) + items.length) % items.length;
  return [...items.slice(k), ...items.slice(0, k)];
}

export type RunResult = { kind: TargetKind; id: string; hash?: string; error?: string; skipped?: string };

/**
 * Sends the due targets fairly. `send` simulates and sends one target and reports `{ hash }`, `{ error }`
 * or a skip (`{ skip, backoff }`, see buyRevertSkip). The book is updated in place: a success clears the
 * target, a failure backs it off and counts, a skip with back-off only backs it off (PRICE_REFUSED_BACKOFF_SECONDS).
 * Returns what was sent, plus the targets whose failures reached DROP_AFTER_FAILS.
 */
export async function executeRun(p: {
  queues: Target[][];
  book: FailureBook;
  now: number;
  send: (t: Target) => Promise<{ hash?: string; error?: string; skip?: string; backoff?: boolean }>;
  skip: (why: string) => void;
  /** True when the run must stop (near the function's time limit): the rest is skipped as "time-limit". */
  shouldStop?: () => boolean;
}): Promise<{ sent: RunResult[]; drop: Target[] }> {
  const sent: RunResult[] = [];
  const drop: Target[] = [];
  const perStep: Record<TargetKind, number> = { payday: 0, buy: 0, "gift-refund": 0, "order-fill": 0 };
  const failedStep: Record<TargetKind, number> = { payday: 0, buy: 0, "gift-refund": 0, "order-fill": 0 };
  const perOwner = new Map<string, number>();
  let ok = 0;
  let failed = 0;
  for (const t of roundRobin(p.queues.map((q) => fairOrder(q, p.book)))) {
    if (p.shouldStop?.()) {
      p.skip("time-limit");
      continue;
    }
    if (backedOff(p.book, t, p.now)) {
      p.skip(`${t.kind}-backoff`);
      continue;
    }
    if (ok >= MAX_TX_PER_RUN || perStep[t.kind] >= STEP_CAP[t.kind]) {
      p.skip("run-limit");
      continue;
    }
    if (t.owner && (perOwner.get(t.owner) ?? 0) >= MAX_PER_OWNER) {
      p.skip("owner-limit");
      continue;
    }
    // At the failure caps only targets that ran before still go: junk cannot block proven plans.
    if ((failed >= MAX_FAILED_PER_RUN || failedStep[t.kind] >= MAX_FAILED_PER_STEP) && !proven(p.book, t)) {
      p.skip("fail-limit");
      continue;
    }
    const r = await p.send(t);
    // Failures count against the owner too, so one owner's failing targets cannot use the failure cap alone.
    if (t.owner) perOwner.set(t.owner, (perOwner.get(t.owner) ?? 0) + 1);
    if (!r.hash && r.skip) {
      // Not a failure (a price refusal or a pause that began after the read): no failure cap, never dropped.
      p.skip(`${t.kind}-${r.skip}`);
      const prev = p.book[bookKey(t)];
      if (r.backoff)
        p.book[bookKey(t)] = {
          fails: prev?.fails ?? 0,
          until: p.now + PRICE_REFUSED_BACKOFF_SECONDS,
          refused: (prev?.refused ?? 0) + 1,
          ...(prev?.ok ? { ok: prev.ok } : {}),
        };
      sent.push({ kind: t.kind, id: t.id, skipped: r.skip });
    } else if (r.hash) {
      ok++;
      perStep[t.kind]++;
      p.book[bookKey(t)] = { fails: 0, until: 0, ok: p.now };
      sent.push({ kind: t.kind, id: t.id, hash: r.hash });
    } else {
      failed++;
      failedStep[t.kind]++;
      const fails = failuresOf(p.book, t) + 1;
      p.book[bookKey(t)] = { fails, until: p.now + backoffSeconds(fails), ...(p.book[bookKey(t)]?.ok ? { ok: p.book[bookKey(t)].ok } : {}) };
      if (fails >= DROP_AFTER_FAILS) drop.push(t);
      sent.push({ kind: t.kind, id: t.id, error: r.error ?? "failed" });
    }
  }
  return { sent, drop };
}

// ---------------------------------------------------------------------------------------------
// Limit sell orders (src/SellRouter.sol). The route reads SellRouter's open-order list in pages at ONE
// pinned block (count, pages and canFill all at the same block number, so a page never mixes states),
// queues the orders canFill says are fillable now, and collects the expired ones. Fills go through
// executeRun like every other target (its own step cap, per-owner cap, simulate first); expired orders
// are closed with expireOrders in a few batches after the run (anyone may; it moves nothing).
// ---------------------------------------------------------------------------------------------

/** Most open orders one run reads (pages of ORDER_PAGE); the scan resumes at the stored offset next run. */
export const MAX_ORDERS_SCANNED_PER_RUN = 1000;
/**
 * Smallest order the bot fills, by the minimum the fill must pay (the same idea as MIN_BOT_PLAN_USDC,
 * audit W-02): dust orders would only spend the bot's gas. Their owner can still fill them on the Sell page.
 */
export const MIN_BOT_ORDER_USDC = 1_000_000n;
/** Expired order ids closed per expireOrders transaction. */
export const EXPIRE_BATCH = 100;
/** Most expireOrders transactions per run. */
export const MAX_EXPIRE_TX_PER_RUN = 2;

/** SellRouter.canFill(id) as viem decodes it. */
export type FillState = { ok: boolean; reason: number | bigint; minUsdcOut: bigint };

/**
 * - fill: canFill(id) is Ok for the keeper and the minimum is not dust; simulate, then send fillOrder
 * - expire: its expiry passed (at the pinned block's time, or canFill says Expired): close it with expireOrders
 * - not-allowed: the owner switched the keeper off in SellRouter
 * - price-unavailable: stale weekend price, issuer's feed pause or network pause (selling waits)
 * - limit-not-reached / no-vault / router-off / no-balance / no-allowance: the order waits; nothing is sent
 */
export type OrderDecision =
  | "fill"
  | "expire"
  | "dust"
  | "closed"
  | "read-failed"
  | "not-allowed"
  | "price-unavailable"
  | "limit-not-reached"
  | "no-vault"
  | "router-off"
  | "no-balance"
  | "no-allowance";

/** canFill reasons as the bot's decisions (skip labels are prefixed "order-" in the route's summary). */
const BY_CHECK: Readonly<Record<FillCheck, OrderDecision>> = {
  Ok: "fill",
  NoOrder: "closed",
  NotOpen: "closed",
  Expired: "expire",
  NotAllowed: "not-allowed",
  PriceUnavailable: "price-unavailable",
  LimitNotReached: "limit-not-reached",
  NoVault: "no-vault",
  RouterNotApproved: "router-off",
  InsufficientBalance: "no-balance",
  InsufficientAllowance: "no-allowance",
};

export function orderDecision(o: Pick<OpenOrder, "status" | "expiresAt">, check: FillState | undefined, blockTime: number): OrderDecision {
  if (Number(o.status) !== 1) return "closed";
  if (isExpired({ expiresAt: Number(o.expiresAt) }, blockTime)) return "expire";
  if (!check) return "read-failed";
  const d = BY_CHECK[fillCheckOf(check.reason)];
  if (d !== "fill") return d;
  if (!check.ok) return "read-failed";
  if (check.minUsdcOut < MIN_BOT_ORDER_USDC) return "dust";
  return "fill";
}

export type OrderScanDeps = {
  /** The block every read of this scan is pinned to (number and timestamp). */
  block(): Promise<{ number: bigint; timestamp: number }>;
  /** SellRouter.openOrderCountAll() at that block. */
  count(blockNumber: bigint): Promise<bigint>;
  /** SellRouter.openOrders(offset, limit) at that block, ids zipped in. */
  page(offset: number, limit: number, blockNumber: bigint): Promise<OpenOrder[]>;
  /** SellRouter.canFill(id) for each id at that block; undefined for a read that failed. */
  canFill(ids: bigint[], blockNumber: bigint): Promise<(FillState | undefined)[]>;
  /**
   * Optional (audit S-02/S-03): the free balance each fillable order sells from, at that block (vault:
   * EmployeeVault.idleOf of the owner's vault; wallet: balanceOf), keyed by fundingKey. A key left out
   * or undefined is unknown, and those orders are left to the simulation. canFill checks each order on
   * its own; this read lets the scan drop the orders that only fit one at a time, before any send.
   */
  free?(orders: readonly OpenOrder[], blockNumber: bigint): Promise<Map<string, bigint | undefined>>;
  skip(why: string): void;
};

/** One owner's free balance of one stock in one place: "owner:stock:source", all lower case. */
export const fundingKey = (o: Pick<OpenOrder, "owner" | "stock" | "source">) => `${String(o.owner).toLowerCase()}:${String(o.stock).toLowerCase()}:${Number(o.source)}`;

/**
 * Of the orders canFill says are fillable, the ones the owner's free balance cannot fund together,
 * oldest first per owner, stock and place (each passed canFill alone, so each fits alone). Filling them
 * would only end in a reverted simulation once the earlier fill landed, using a step and an owner slot.
 */
export function overcommitted(orders: readonly OpenOrder[], free: Map<string, bigint | undefined>): Set<string> {
  const out = new Set<string>();
  const used = new Map<string, bigint>();
  const sorted = [...orders].sort((a, b) => (Number(a.createdAt) !== Number(b.createdAt) ? Number(a.createdAt) - Number(b.createdAt) : a.id < b.id ? -1 : 1));
  for (const o of sorted) {
    const k = fundingKey(o);
    const have = free.get(k);
    if (have === undefined) continue;
    const next = (used.get(k) ?? 0n) + o.amount;
    if (next > have) out.add(o.id.toString());
    else used.set(k, next);
  }
  return out;
}

export type OrderScan = {
  /** Fill targets for executeRun (kind "order-fill", id = order id, owner = order owner). */
  fills: Target[];
  /** Expired open orders to close with expireOrders. */
  expired: bigint[];
  /** Open orders read this run. */
  checked: number;
  /** Where the next run's scan starts. */
  nextOffset: number;
  /** The pinned block. */
  blockNumber: bigint;
};

/**
 * Reads up to MAX_ORDERS_SCANNED_PER_RUN open orders from `offset` (from 0 when past the end), all at one
 * pinned block, and sorts them into fills, expired orders and skips. SellRouter's list is unordered (a
 * closed order's slot takes the last one), so a resumed scan can miss or repeat a few orders; the next
 * run catches them. Nothing here sends anything.
 */
export async function scanSellOrders(deps: OrderScanDeps, offset: number): Promise<OrderScan> {
  const block = await deps.block();
  const n = Number(await deps.count(block.number));
  const start = Number.isInteger(offset) && offset >= 0 && offset < n ? offset : 0;
  const end = Math.min(n, start + MAX_ORDERS_SCANNED_PER_RUN);
  const fillable: OpenOrder[] = [];
  const expired: bigint[] = [];
  let checked = 0;
  for (let at = start; at < end; at += ORDER_PAGE) {
    const orders = await deps.page(at, Math.min(ORDER_PAGE, end - at), block.number);
    if (orders.length === 0) break;
    checked += orders.length;
    const checks = await deps.canFill(
      orders.map((o) => o.id),
      block.number,
    );
    orders.forEach((o, i) => {
      const d = orderDecision(o, checks[i], block.timestamp);
      if (d === "fill") fillable.push(o);
      else if (d === "expire") expired.push(o.id);
      else deps.skip(`order-${d}`);
    });
  }
  // Orders that each fit alone but not together (same owner, stock and place): keep the oldest that fit.
  // A failed balance read keeps every order (the simulation before each send still decides).
  let drop = new Set<string>();
  if (deps.free && fillable.length > 0) {
    try {
      drop = overcommitted(fillable, await deps.free(fillable, block.number));
    } catch {
      drop = new Set();
    }
  }
  const fills: Target[] = [];
  for (const o of fillable) {
    if (drop.has(o.id.toString())) deps.skip("order-no-balance-together");
    else fills.push({ kind: "order-fill", id: String(o.id), owner: String(o.owner).toLowerCase(), dueAt: Number(o.createdAt) });
  }
  return { fills, expired, checked, nextOffset: end >= n ? 0 : end, blockNumber: block.number };
}

/**
 * The sell-order step's gate: before SellRouter is deployed (no address in the deployment record) nothing
 * is read and the run says why; otherwise scanSellOrders with the reads built for that router.
 */
export async function sellOrderStep<A extends string>(
  router: A | undefined,
  makeDeps: (router: A) => OrderScanDeps,
  offset: number,
  skip: (why: string) => void,
): Promise<OrderScan | undefined> {
  if (!router) {
    skip("orders-not-deployed");
    return undefined;
  }
  return scanSellOrders(makeDeps(router), offset);
}

/** First line of an error, short, for the run's summary (never a key: the bot's errors come from viem calls). */
export const shortError = (e: unknown) => (e instanceof Error ? e.message.split(/\r?\n/)[0].slice(0, 160) : "failed");

/**
 * Simulate first, then send. A reverted simulation is a skip when `skipFor` names one, otherwise a failure;
 * either way nothing is sent. Used for every keeper transaction (paydays, buys, refunds, order fills).
 */
export async function simulateThenSend<R>(p: {
  simulate: () => Promise<R>;
  send: (request: R) => Promise<string>;
  skipFor?: (e: unknown) => SendSkip | undefined;
}): Promise<{ hash?: string; error?: string; skip?: string; backoff?: boolean }> {
  let request: R;
  try {
    request = await p.simulate();
  } catch (e) {
    const s = p.skipFor?.(e);
    return s ?? { error: shortError(e) };
  }
  try {
    return { hash: await p.send(request) };
  } catch (e) {
    return { error: shortError(e) };
  }
}

/**
 * What a reverted simulation of fillOrder means for the bot, by the revert's error name. All of these are
 * skips with no back-off (a limit order is checked again next run) and never count as a failure:
 * - the pool pays less than the order's minimum (adapter SlippageExceeded / PartialFill, SellRouter BelowMinimum)
 * - a price, issuer or network pause that began after canFill was read
 * - the order was filled, cancelled or expired since (NotOpen, OrderHasExpired), or the keeper was switched off
 * - the vault switched selling off or no longer holds enough free stock (NotSellRouter, ExceedsFreeBalance)
 * Anything else is a real failure (undefined).
 */
export function fillRevertSkip(errorName: string | undefined): SendSkip | undefined {
  switch (errorName) {
    case "SlippageExceeded":
    case "PartialFill":
    case "BelowMinimum":
      return { skip: "refused-by-pool", backoff: false };
    case "StalePrice":
      return { skip: "stale-price", backoff: false };
    case "OraclePaused":
      return { skip: "oracle-paused", backoff: false };
    case "SequencerDown":
    case "SequencerGracePeriod":
      return { skip: "network-paused", backoff: false };
    case "NotOpen":
    case "OrderHasExpired":
      return { skip: "closed", backoff: false };
    case "NotExecutor":
      return { skip: "not-allowed", backoff: false };
    case "NotSellRouter":
      return { skip: "router-off", backoff: false };
    case "ExceedsFreeBalance":
      return { skip: "no-balance", backoff: false };
    default:
      return undefined;
  }
}

export type ExpireDeps = {
  /** Simulates and sends expireOrders(ids); reports its own result. */
  expire(ids: bigint[]): Promise<{ hash?: string; error?: string }>;
  shouldStop?: () => boolean;
  skip(why: string): void;
};

/** Closes expired orders in batches of EXPIRE_BATCH, at most MAX_EXPIRE_TX_PER_RUN transactions per run. */
export async function expireSellOrders(deps: ExpireDeps, ids: readonly bigint[]): Promise<{ ids: bigint[]; hash?: string; error?: string }[]> {
  const out: { ids: bigint[]; hash?: string; error?: string }[] = [];
  for (let i = 0; i < ids.length; i += EXPIRE_BATCH) {
    const batch = ids.slice(i, i + EXPIRE_BATCH);
    if (out.length >= MAX_EXPIRE_TX_PER_RUN) {
      deps.skip("order-expire-run-limit");
      continue;
    }
    if (deps.shouldStop?.()) {
      deps.skip("time-limit");
      continue;
    }
    out.push({ ids: batch, ...(await deps.expire(batch)) });
  }
  return out;
}

/**
 * What the bot remembers between runs (keeper_state table): scan cursors and the failure book.
 * `orderOffset` (where the SellRouter open-order scan resumes) is optional so older stored values still parse.
 */
export type KeeperMemory = { scheduleCursor: number; planOffset: number; book: FailureBook; orderOffset?: number };

export const emptyMemory = (): KeeperMemory => ({ scheduleCursor: 1, planOffset: 0, book: {} });

/** Reads a stored memory value defensively: anything malformed becomes the empty memory. */
export function parseMemory(raw: unknown): KeeperMemory {
  const m = (raw ?? {}) as Partial<KeeperMemory>;
  const int = (v: unknown, d: number) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : d);
  const book = m.book && typeof m.book === "object" && !Array.isArray(m.book) ? (m.book as FailureBook) : {};
  const orderOffset = int(m.orderOffset, -1);
  return { scheduleCursor: int(m.scheduleCursor, 1) || 1, planOffset: int(m.planOffset, 0), book, ...(orderOffset >= 0 ? { orderOffset } : {}) };
}

/** The cron call must carry the shared secret Vercel sends (Authorization: Bearer <CRON_SECRET>). */
export function cronAuthorized(header: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < 16 || !header) return false;
  const expected = `Bearer ${secret}`;
  if (header.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < header.length; i++) diff |= header.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
