import { test } from "node:test";
import assert from "node:assert/strict";
import { CATEGORY_RULES, CONSISTENCY_PER_DAY, RULES_VERSION, STREAK_PER_EPOCH } from "../points/rules.ts";
import type { Breakdown } from "../points/score.ts";
import { QUEST_DAYS, weekCountdown, weeklyQuests } from "./quests.ts";

const breakdown = (over: Partial<Breakdown> = {}): Breakdown => ({
  rulesVersion: RULES_VERSION,
  categories: {},
  dollarPoints: 0,
  consistency: { days: 0, points: 0 },
  streak: { prior: 0, points: 0 },
  subtotal: 0,
  capped: false,
  actions: 0,
  ...over,
});
const byId = (qs: ReturnType<typeof weeklyQuests>) => Object.fromEntries(qs.map((q) => [q.id, q]));

test("unknown week (no wallet, no database, loading): no progress at all, never a fake zero", () => {
  const qs = weeklyQuests({ breakdown: undefined });
  assert.ok(qs.length >= 4);
  for (const q of qs) {
    assert.equal(q.have, null);
    assert.equal(q.done, false);
  }
});

test("known week with nothing counted yet: real zeros", () => {
  for (const q of weeklyQuests({ breakdown: null })) {
    assert.equal(q.have, 0);
    assert.equal(q.done, false);
  }
});

test("progress comes from this week's breakdown and is clamped to the goal", () => {
  const q = byId(
    weeklyQuests({
      breakdown: breakdown({
        categories: { oneTimeBuy: { count: 2, usd: "10000000", points: 20 }, giftOpened: { count: 1, usd: "5000000", points: 5 } },
        consistency: { days: 2, points: 20 },
      }),
    }),
  );
  assert.deepEqual([q.buy.have, q.buy.done], [1, true]);
  assert.deepEqual([q.plan.have, q.plan.done], [0, false]);
  assert.deepEqual([q.days.have, q.days.need, q.days.done], [2, QUEST_DAYS, false]);
  assert.equal(q.gift.done, true);
  assert.equal(q.payday.done, false);
  assert.ok(q.payday.optional);
});

test("a recurring buy completes both the buy and the plan quest", () => {
  const q = byId(weeklyQuests({ breakdown: breakdown({ categories: { recurringBuy: { count: 1, usd: "5000000", points: 20 } } }) }));
  assert.ok(q.buy.done && q.plan.done);
});

test("points shown come from the rules file, and the plan quest sends you to the right page", () => {
  const q = byId(weeklyQuests({ breakdown: undefined, hasPlan: true }));
  assert.equal(q.buy.worth, `${Math.min(CATEGORY_RULES.oneTimeBuy.base, CATEGORY_RULES.recurringBuy.base)}+ points`);
  assert.equal(q.plan.worth, `${CATEGORY_RULES.recurringBuy.base + STREAK_PER_EPOCH}+ points`);
  assert.equal(q.days.worth, `${QUEST_DAYS * CONSISTENCY_PER_DAY} points`);
  assert.equal(q.plan.href, "/dashboard");
  assert.equal(byId(weeklyQuests({ breakdown: undefined })).plan.href, "/invest");
  assert.equal(q.gift.href, "/gifts");
  assert.equal(q.payday.href, "/pay");
});

test("no quest asks anyone to borrow or sell, and the copy has no em dash", () => {
  for (const q of weeklyQuests({ breakdown: null })) {
    assert.ok(!/borrow|sell|loan/i.test(`${q.title} ${q.detail}`), q.id);
    assert.ok(!`${q.title}${q.detail}${q.worth}`.includes("—"));
  }
});

test("week countdown", () => {
  const end = Date.parse("2026-12-07T00:00:00Z");
  assert.equal(weekCountdown(end, end - (3 * 24 + 4) * 3_600_000 - 1000), "3 days 4 hours left");
  assert.equal(weekCountdown(end, end - 24 * 3_600_000), "1 day left");
  assert.equal(weekCountdown(end, end - 5 * 3_600_000 - 10), "5 hours left");
  assert.equal(weekCountdown(end, end - 60_000), "Less than an hour left");
  assert.equal(weekCountdown(end, end + 1), "Week ended");
});
