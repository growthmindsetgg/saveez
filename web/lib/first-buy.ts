import { nextSlot } from "./slots.ts";

/**
 * The first buy of a recurring plan, the way SipRouter.setPlan really schedules it (WP-C, audit I-04 / I-05).
 * Pure, tested in first-buy.test.ts.
 *
 * Chain rules (src/SipRouter.sol setPlan):
 * - `firstBuyAt` must be at most 31 days ahead (BadFirstBuy).
 * - For an active plan, `firstBuyAt = 0` keeps its current slot; any other value moves it.
 * - Never a buy sooner than `lastBuyAt + interval` (also after a cancel or an ended plan): the chain moves the
 *   buy to exactly that time, which may be a weekend or the wrong hour.
 *
 * So the page sends a time that already respects the last buy and lands on the chosen weekday when it can, and
 * the preview shows what the chain will do. When the weekday cannot be reached inside the 31-day limit (a
 * 4-week plan right after a buy), the chain's own clamp applies and the preview says so.
 */

/** SipRouter.MAX_FIRST_BUY_DELAY, less an hour so a slow transaction never lands past the limit. */
export const FIRST_BUY_LIMIT_SECONDS = 31 * 86_400 - 3_600;

export type FirstBuyInput = {
  day: number;
  time: string;
  now: number;
  /** When the last recurring buy of this asset ran (0 = never). */
  lastBuyAt: number;
  intervalSeconds: number;
  /** The plan is active and its slot should stay as it is (an edit of amount, count or rhythm, same weekday). */
  keepSlot?: { nextBuyAt: number };
};

export type FirstBuy = {
  /** What to pass as setPlan's firstBuyAt (0 keeps an active plan's slot). */
  firstBuyAt: number;
  /** When the first buy will really be due. */
  due: number;
  /** The weekday slot could not be kept because of the last buy: the buy waits for it. */
  waitsForLastBuy: boolean;
  /** The chain moves the buy to an off-slot time (weekday not reachable within 31 days). */
  offSlot: boolean;
};

export function planFirstBuy(i: FirstBuyInput): FirstBuy {
  const earliest = i.lastBuyAt > 0 ? i.lastBuyAt + i.intervalSeconds : 0;
  if (i.keepSlot) {
    let due = Math.max(i.keepSlot.nextBuyAt, earliest);
    // A slot more than half an interval old is skipped, not caught up (SipRouter): the buy then runs at the next slot,
    // so the preview never shows a date that has already gone (audit R2, I-04).
    if (due < i.now) {
      const k = Math.floor((i.now - due) / i.intervalSeconds);
      const slot = due + k * i.intervalSeconds;
      due = i.now - slot <= i.intervalSeconds / 2 ? slot : slot + i.intervalSeconds;
    }
    return { firstBuyAt: 0, due, waitsForLastBuy: earliest > i.keepSlot.nextBuyAt, offSlot: earliest > i.keepSlot.nextBuyAt };
  }
  const slot = nextSlot(i.day, i.time, i.now);
  if (earliest <= slot) return { firstBuyAt: slot, due: slot, waitsForLastBuy: false, offSlot: false };
  // The chosen weekday at or after the earliest allowed time.
  const later = nextSlot(i.day, i.time, earliest - 1);
  if (later <= i.now + FIRST_BUY_LIMIT_SECONDS) return { firstBuyAt: later, due: later, waitsForLastBuy: true, offSlot: false };
  // Out of reach: send the near slot and let the chain move it to the earliest allowed time.
  return { firstBuyAt: slot, due: earliest, waitsForLastBuy: true, offSlot: true };
}
