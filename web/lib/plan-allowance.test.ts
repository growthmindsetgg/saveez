import { test } from "node:test";
import assert from "node:assert/strict";
import { cancelPlanCalls, oneTimeBuyApproval, planSetupCalls, plansOf, stillToSpend, type PlanBudget } from "./actions.ts";
import { ASSETS } from "./contracts.ts";
import type { Call } from "./useTx.ts";

/** The approval a plan save sets must cover EVERY active plan (audit I-03). */

const [A, B, C] = ASSETS;
const USDG = (n: number) => BigInt(n) * 1_000_000n;
const budgets: PlanBudget[] = [
  { token: A.token, usdcPerBuy: USDG(10), buysLeft: 4 }, // 40
  { token: B.token, usdcPerBuy: USDG(5), buysLeft: 10 }, // 50
];
const approvalOf = (calls: Call[]) => calls.find((c) => c.functionName === "approve")?.args?.[1] as bigint | undefined;

test("saving a new plan sets the approval to the new plan plus every other plan's remaining buys", () => {
  const s = planSetupCalls([{ asset: C, usdcPerBuy: USDG(20), intervalSeconds: 7 * 86_400, buys: 2, firstBuyAt: 0 }], budgets, 0n);
  assert.equal(s.approval, USDG(40) + USDG(50) + USDG(40));
  assert.equal(approvalOf(s.calls), USDG(130));
  assert.equal(s.others, USDG(90));
});

test("replacing a plan drops its own old budget and keeps the others'", () => {
  const s = planSetupCalls([{ asset: A, usdcPerBuy: USDG(2), intervalSeconds: 7 * 86_400, buys: 3, firstBuyAt: 0 }], budgets, USDG(90));
  assert.equal(s.approval, USDG(50) + USDG(6));
});

test("with the plans unread (empty budgets) the approval covers only the new plan: this is why pages wait for `ready`", () => {
  const plan = { asset: C, usdcPerBuy: USDG(20), intervalSeconds: 7 * 86_400, buys: 2, firstBuyAt: 0 };
  const unread = planSetupCalls([plan], [], 0n);
  const truth = planSetupCalls([plan], budgets, 0n);
  assert.ok(unread.approval < truth.approval, "an approval built from unread plans would leave the other plans short");
  assert.equal(truth.approval - unread.approval, stillToSpend(budgets));
});

test("a one-time buy while plans run covers the plans' need plus the buy, and does not touch a big enough approval", () => {
  assert.equal(approvalOf(oneTimeBuyApproval(USDG(25), budgets, USDG(90), "x")), USDG(115));
  assert.deepEqual(oneTimeBuyApproval(USDG(25), budgets, USDG(115), "x"), []);
  assert.deepEqual(oneTimeBuyApproval(0n, budgets, 0n, "x"), []);
});

test("cancelling a plan lowers the approval to exactly what the others still need", () => {
  const calls = cancelPlanCalls(A, budgets, USDG(90));
  assert.equal(approvalOf(calls), USDG(50));
});

test("plansOf reads only active plans from positions", () => {
  const positions = [
    { asset: A, recurring: { usdcPerBuy: USDG(10), buysLeft: 4 } },
    { asset: B, recurring: undefined },
    { asset: C, recurring: { usdcPerBuy: 0n, buysLeft: 3 } },
  ];
  assert.deepEqual(plansOf(positions), [{ token: A.token, usdcPerBuy: USDG(10), buysLeft: 4 }]);
});
