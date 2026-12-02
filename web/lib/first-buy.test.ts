import { test } from "node:test";
import assert from "node:assert/strict";
import { FIRST_BUY_LIMIT_SECONDS, planFirstBuy } from "./first-buy.ts";
import { slotDayOf } from "./slots.ts";

/** The first buy of a plan, the way SipRouter.setPlan schedules it (audit I-04, I-05). */

const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const DAY = 86_400;
// Wednesday 2026-11-18 15:00 UTC; the next Monday 11:00 New York is 2026-11-23 16:00 UTC.
const NOW = sec("2026-11-18T15:00:00Z");
const MON = sec("2026-11-23T16:00:00Z");

test("a new plan with no earlier buy starts at the next chosen slot", () => {
  const r = planFirstBuy({ day: 1, time: "11:00", now: NOW, lastBuyAt: 0, intervalSeconds: 7 * DAY });
  assert.deepEqual(r, { firstBuyAt: MON, due: MON, waitsForLastBuy: false, offSlot: false });
});

test("a recent buy of this asset: the plan waits for last buy + interval, on the chosen weekday", () => {
  // Last buy Monday 2026-11-16 16:00 UTC, every 28 days: earliest is Monday 2026-12-14 16:00 UTC (a Monday).
  const last = sec("2026-11-16T16:00:00Z");
  const r = planFirstBuy({ day: 1, time: "11:00", now: NOW, lastBuyAt: last, intervalSeconds: 28 * DAY });
  assert.equal(r.due, sec("2026-12-14T16:00:00Z"));
  assert.equal(r.firstBuyAt, r.due);
  assert.equal(r.waitsForLastBuy, true);
  assert.equal(r.offSlot, false);
  assert.equal(slotDayOf(r.due), 1);
});

test("the preview and the chain agree: the chain never goes sooner than last buy + interval", () => {
  const last = sec("2026-11-18T14:00:00Z"); // a Wednesday
  const interval = 14 * DAY;
  const r = planFirstBuy({ day: 1, time: "11:00", now: NOW, lastBuyAt: last, intervalSeconds: interval });
  assert.ok(r.due >= last + interval);
  assert.equal(slotDayOf(r.due), 1, "rolled forward to the chosen weekday");
});

test("when the chosen weekday is out of reach inside 31 days, the chain's own clamp applies and it says so", () => {
  const last = sec("2026-11-18T14:00:00Z"); // Wednesday; +28 days is Wednesday 2026-12-16 14:00 UTC
  const r = planFirstBuy({ day: 1, time: "11:00", now: NOW, lastBuyAt: last, intervalSeconds: 28 * DAY });
  assert.equal(r.offSlot, true);
  assert.equal(r.due, last + 28 * DAY);
  assert.equal(r.firstBuyAt, MON, "a near slot is sent: SipRouter refuses a first buy more than 31 days ahead");
  assert.ok(r.firstBuyAt - NOW <= FIRST_BUY_LIMIT_SECONDS);
});

test("what is sent is never past the 31 day limit", () => {
  for (const lastDays of [0, 1, 6, 7, 13, 14, 20, 27, 28]) {
    for (const interval of [7, 14, 28]) {
      const last = lastDays === 0 ? 0 : NOW - lastDays * DAY;
      const r = planFirstBuy({ day: 3, time: "11:00", now: NOW, lastBuyAt: last, intervalSeconds: interval * DAY });
      assert.ok(r.firstBuyAt - NOW <= FIRST_BUY_LIMIT_SECONDS, `last ${lastDays}d, every ${interval}d`);
      assert.ok(r.due >= (last === 0 ? 0 : last + interval * DAY));
    }
  }
});

test("editing an active plan on the same weekday keeps its slot (setPlan firstBuyAt = 0)", () => {
  const wed = sec("2026-11-25T16:00:00Z"); // the plan's own next buy, a Wednesday
  const r = planFirstBuy({ day: 3, time: "11:00", now: NOW, lastBuyAt: sec("2026-11-18T16:00:00Z"), intervalSeconds: 7 * DAY, keepSlot: { nextBuyAt: wed } });
  assert.equal(r.firstBuyAt, 0);
  assert.equal(r.due, wed);
  assert.equal(r.waitsForLastBuy, false);
});

test("keeping the slot still never goes sooner than last buy + interval (the chain moves it)", () => {
  const next = sec("2026-11-20T16:00:00Z");
  const r = planFirstBuy({ day: 5, time: "11:00", now: NOW, lastBuyAt: sec("2026-11-18T16:00:00Z"), intervalSeconds: 7 * DAY, keepSlot: { nextBuyAt: next } });
  assert.equal(r.firstBuyAt, 0);
  assert.equal(r.due, sec("2026-11-25T16:00:00Z"));
  assert.equal(r.waitsForLastBuy, true);
});

test("slotDayOf reads the New York weekday", () => {
  assert.equal(slotDayOf(MON), 1);
  assert.equal(slotDayOf(sec("2026-11-25T16:00:00Z")), 3);
  // 02:00 UTC Tuesday is still Monday evening in New York
  assert.equal(slotDayOf(sec("2026-11-24T02:00:00Z")), 1);
});

test("an edited plan whose slot was missed shows the next slot, never a date that has gone", () => {
  const missed = sec("2026-11-09T16:00:00Z"); // a Monday slot, weekly
  // Saturday 2026-11-21: the Nov 16 slot is more than half an interval old (skipped), so the next one is Nov 23.
  const sat = sec("2026-11-21T15:00:00Z");
  const r = planFirstBuy({ day: 1, time: "11:00", now: sat, lastBuyAt: 0, intervalSeconds: 7 * DAY, keepSlot: { nextBuyAt: missed } });
  assert.equal(r.due, MON);
  assert.equal(r.firstBuyAt, 0);
  // Wednesday: the Nov 16 slot is only 2 days 23 hours old, so it can still run now.
  assert.equal(planFirstBuy({ day: 1, time: "11:00", now: NOW, lastBuyAt: 0, intervalSeconds: 7 * DAY, keepSlot: { nextBuyAt: missed } }).due, sec("2026-11-16T16:00:00Z"));
});
