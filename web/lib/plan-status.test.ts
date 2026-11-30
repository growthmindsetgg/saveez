import { test } from "node:test";
import assert from "node:assert/strict";
import { latestSlot, nextBuyTime, planCardStatus, priceProblem, slotName } from "./plan-status.ts";

const DAY = 86_400;
const WEEK = 7 * DAY;
const SLOT = 2_000_000_000; // a Monday 11:00 New York slot, say
const check = { due: true, priceOk: true, sequencerOk: true, priceUpdatedAt: SLOT - 3600, maxPriceAge: 93_600 };

test("D-C-03: the latest slot and the half-interval rule match SipRouter._latestSlot", () => {
  assert.deepEqual(latestSlot(SLOT, WEEK, SLOT - 1), { slot: SLOT, late: false });
  assert.deepEqual(latestSlot(SLOT, WEEK, SLOT + WEEK / 2), { slot: SLOT, late: false }); // exactly half: still due
  assert.deepEqual(latestSlot(SLOT, WEEK, SLOT + WEEK / 2 + 1), { slot: SLOT, late: true });
  assert.deepEqual(latestSlot(SLOT, WEEK, SLOT + WEEK + 5), { slot: SLOT + WEEK, late: false });
  // A daily plan: Sunday's slot is stale by Monday morning, so Monday's slot is the one that runs.
  assert.deepEqual(latestSlot(SLOT, DAY, SLOT + DAY + 3600), { slot: SLOT + DAY, late: false });
});

test("the next buy time is the slot after a skipped one, never a time in the past", () => {
  assert.equal(nextBuyTime(SLOT, WEEK, SLOT - 10), SLOT);
  assert.equal(nextBuyTime(SLOT, WEEK, SLOT + 10), SLOT); // due now
  assert.equal(nextBuyTime(SLOT, WEEK, SLOT + 4 * DAY), SLOT + WEEK); // skipped
});

test("D-C-01: a refused price is told apart: network pause, issuer's feed pause (fresh but refused) or stale", () => {
  const now = SLOT + 60;
  assert.equal(priceProblem(check, now), undefined);
  assert.equal(priceProblem({ ...check, sequencerOk: false, priceOk: false }, now), "network");
  assert.equal(priceProblem({ ...check, priceOk: false }, now), "paused");
  assert.equal(priceProblem({ ...check, priceOk: false, priceUpdatedAt: now - 93_601 }, now), "stale");
  assert.equal(priceProblem({ ...check, priceOk: false, priceUpdatedAt: 0 }, now), "stale");
  assert.equal(priceProblem({ ...check, priceOk: false, maxPriceAge: 0 }, now), "stale");
});

test("plan card: upcoming, due (with why it waits and until when), or skipped with the next slot", () => {
  const plan = { nextBuyAt: SLOT, interval: WEEK };
  assert.deepEqual(planCardStatus(plan, check, SLOT - 5), { kind: "upcoming", next: SLOT });
  assert.deepEqual(planCardStatus(plan, check, SLOT + 5), { kind: "due", next: SLOT, until: SLOT + WEEK / 2, waiting: undefined });
  assert.deepEqual(planCardStatus(plan, { ...check, priceOk: false }, SLOT + 5), { kind: "due", next: SLOT, until: SLOT + WEEK / 2, waiting: "paused" });
  // planView.due false after the slot: skipped. The chain still shows the old nextBuyAt; the card shows the next slot.
  const late = SLOT + 4 * DAY;
  assert.deepEqual(planCardStatus(plan, { ...check, due: false, priceOk: false, priceUpdatedAt: late - 3600 }, late), { kind: "skipped", next: SLOT + WEEK, why: "paused" });
  assert.deepEqual(planCardStatus(plan, { ...check, due: false, priceOk: false, priceUpdatedAt: late - 3 * DAY }, late), { kind: "skipped", next: SLOT + WEEK, why: "stale" });
  assert.deepEqual(planCardStatus(plan, { ...check, due: false }, late), { kind: "skipped", next: SLOT + WEEK, why: undefined });
  // The chain's answer wins over the local clock; without one the same rule is applied here.
  assert.equal(planCardStatus(plan, undefined, late).kind, "skipped");
  assert.equal(planCardStatus(plan, undefined, SLOT + DAY).kind, "due");
});

test("slot names fit the plan's rhythm", () => {
  assert.equal(slotName(WEEK), "This week's buy");
  assert.equal(slotName(DAY), "The last daily buy");
  assert.equal(slotName(14 * DAY), "The last scheduled buy");
});
