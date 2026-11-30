/**
 * Recurring-buy timing and price state, mirroring SipRouter v2 (delta audit D-C-01 and D-C-03).
 * Pure, no imports, shared by the keeper bot (lib/server/keeper.ts) and the invest page's plan cards.
 *
 * - A slot is due from `nextBuyAt` until half an interval later. A slot run later than that is skipped,
 *   not caught up: `executePlan` reverts NotDueYet(next slot) and `planView.due` is false.
 * - The chain does not move `nextBuyAt` past a skipped slot until the next buy runs, so the next slot is
 *   worked out here the same way the contract does (`_latestSlot`).
 * - `planView.priceOk` is false when the price is too old, when the token's issuer paused its feed
 *   (`oraclePaused()`, for example during a stock split) or when the network is paused.
 */

/** The latest slot reached at `now`, and whether it is more than half an interval old (SipRouter._latestSlot). */
export function latestSlot(nextBuyAt: number, interval: number, now: number): { slot: number; late: boolean } {
  if (interval <= 0 || now < nextBuyAt) return { slot: nextBuyAt, late: false };
  const slot = nextBuyAt + Math.floor((now - nextBuyAt) / interval) * interval;
  return { slot, late: now - slot > Math.floor(interval / 2) };
}

/** When the next buy can run: `nextBuyAt` while it is ahead or due, else the slot after the skipped one. */
export function nextBuyTime(nextBuyAt: number, interval: number, now: number): number {
  if (now < nextBuyAt) return nextBuyAt;
  const { slot, late } = latestSlot(nextBuyAt, interval, now);
  return late ? slot + interval : slot;
}

/** Why a guarded price is refused right now, from planView / PriceGuard.priceStatus. */
export type PriceProblem = "network" | "paused" | "stale";

/**
 * - network: the sequencer is down or in its grace hour;
 * - paused: the price is recent enough but still refused, so the token's issuer has paused its feed
 *   (PriceGuard refuses a price while `oraclePaused()` is on);
 * - stale: the price is older than allowed (a closed market) or could not be read.
 */
export function priceProblem(s: { priceOk: boolean; sequencerOk: boolean; priceUpdatedAt?: number; maxPriceAge?: number }, now: number): PriceProblem | undefined {
  if (!s.sequencerOk) return "network";
  if (s.priceOk) return undefined;
  const at = s.priceUpdatedAt ?? 0;
  const max = s.maxPriceAge ?? 0;
  const fresh = at > 0 && max > 0 && (at > now || now - at <= max);
  return fresh ? "paused" : "stale";
}

export type PlanCheck = { due: boolean; priceOk: boolean; sequencerOk: boolean; priceUpdatedAt: number; maxPriceAge: number };

export type PlanCardStatus =
  /** Before the slot: the next buy is at `next`. */
  | { kind: "upcoming"; next: number }
  /** Due now. `waiting` says why it cannot run yet; it is skipped if still waiting at `until`. */
  | { kind: "due"; next: number; until: number; waiting?: PriceProblem }
  /** The slot passed by more than half an interval without a buy: skipped. `why` is the price state now, if refused. */
  | { kind: "skipped"; next: number; why?: PriceProblem };

/** What a plan card says about its timing, from the plan and its planView check (the chain decides `due`). */
export function planCardStatus(plan: { nextBuyAt: number; interval: number }, check: PlanCheck | undefined, now: number): PlanCardStatus {
  if (now < plan.nextBuyAt) return { kind: "upcoming", next: plan.nextBuyAt };
  const { slot, late } = latestSlot(plan.nextBuyAt, plan.interval, now);
  // planView.due is false for a slot more than half an interval old (and for an ended plan, which has no card).
  const problem = check ? priceProblem(check, now) : undefined;
  // The chain's own answer wins; without it, the same rule computed here.
  const due = check ? check.due : !late;
  if (due) return { kind: "due", next: slot, until: slot + Math.floor(plan.interval / 2), waiting: problem };
  return { kind: "skipped", next: slot + plan.interval, why: problem };
}

/**
 * "This week's buy" for a weekly plan, "The last daily buy" for a daily one (a daily slot only counts as
 * skipped half a day later, usually the next morning), "The last scheduled buy" otherwise.
 */
export function slotName(interval: number): string {
  if (interval === 86_400) return "The last daily buy";
  if (interval === 7 * 86_400) return "This week's buy";
  return "The last scheduled buy";
}
