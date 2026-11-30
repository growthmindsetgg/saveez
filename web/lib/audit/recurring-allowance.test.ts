import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeFunctionData, type Abi } from "viem";
import { routerAbi } from "../abis.ts";
import { MAX_APPROVAL, MAX_PLAN_BUYS, PLAN_END_NOTE, approveExactCall, isUnlimited, planSetupCalls, plansOf, setPlanCall, stillToSpend } from "../actions.ts";
import { ADDR, ASSETS } from "../contracts.ts";
import { buildPlan } from "../chat/buildCalls.ts";
import { makeCard } from "../chat/plan.ts";
import { EXPLANATIONS } from "../chat/tools.ts";
import { ctx, ME, positions, usd } from "../chat/test-fixtures.ts";
import { planDecision } from "../server/keeper.ts";

/**
 * Regression tests for docs/audit/WEB.md W-01 and W-15, now FIXED on chain by SipRouter v2 (audit
 * W-01 in docs/audit/CONTRACTS.md "Fix status"): every plan has `buysLeft` (1 to 520, no unlimited
 * plan), counted down by each run, and ends by itself at 0. The app side:
 * - every recurring plan sends setPlan with its buy count (six arguments);
 * - the wallet approval is set to EXACTLY what the plans still need (each amount x buys left), never
 *   unlimited, and an unlimited approval is lowered on the same card instead of refused;
 * - card and help text describe the real behaviour (PLAN_END_NOTE).
 * The last test replays the old "one plan eats another's budget" scenario and asserts it is gone.
 */

const STEP = 7 * 86_400;
// Any two listed assets: the tests do not depend on which asset list the site runs with.
const aapl = ASSETS[0];
const second = ASSETS[1];
const noReads = { quotes: {}, toVault: 0n, toDesk: 0n, vaultUsdcAllowance: 0n };
const portfolio = (routerAllowance: bigint, pos = positions()) => ({ vault: ctx().vault, predictedVault: ctx().predictedVault, positions: pos, borrowCapBps: 5000n, walletUsdc: usd(10_000), routerAllowance });

test("W-01/W-15 fixed: every plan has a buy count (1 to 520), and approvals are exact and bounded", () => {
  assert.equal(MAX_PLAN_BUYS, 520);
  assert.throws(() => setPlanCall(aapl, usd(1), STEP, 100, 0, 0), "there is no unlimited (0) plan");
  assert.throws(() => setPlanCall(aapl, usd(1), STEP, 100, 0, 521));
  // setPlan v2 encodes with the buy count against the regenerated ABI.
  const c = setPlanCall(aapl, usd(10), STEP, 100, 1_900_000_000, 12);
  assert.doesNotThrow(() => encodeFunctionData({ abi: c.abi as Abi, functionName: c.functionName, args: c.args as readonly unknown[] }));
  assert.equal((routerAbi as readonly { name?: string; inputs?: readonly unknown[] }[]).find((x) => x.name === "setPlan")?.inputs?.length, 6);
  // Asking for 'unlimited' is impossible.
  assert.throws(() => approveExactCall(MAX_APPROVAL, "x"));
  // The approval is exactly the plans' need, and an unlimited approval is lowered to it.
  const s = planSetupCalls([{ asset: aapl, usdcPerBuy: usd(10), intervalSeconds: STEP, buys: 52, firstBuyAt: 0 }], [], MAX_APPROVAL);
  assert.deepEqual(s.calls[0].args, [ADDR.router, usd(520)]);
  assert.equal(isUnlimited(s.approval), false);
});

test("W-01a fixed: chat lowers an unlimited approval on the plan card instead of refusing it", () => {
  const intent = { action: "recurring_buy", params: { asset: aapl.symbol, usdc: "100", every: "weekly", buys: 4 } } as const;
  for (const allowance of [MAX_APPROVAL, MAX_APPROVAL - usd(400)]) {
    const r = makeCard(intent, portfolio(allowance), ME, noReads, 1_900_000_000);
    assert.ok(r.ok);
    if (r.ok) {
      assert.deepEqual(r.calls[0].args, [ADDR.router, usd(400)]);
      assert.ok(r.rows.some((row) => /Lowered from unlimited/.test(row.value)));
    }
  }
  // With a bounded allowance the card sets it to exactly this plan's 4 buys (not "add on top").
  const ok = makeCard(intent, portfolio(usd(50)), ME, noReads, 1_900_000_000);
  assert.ok(ok.ok);
  if (ok.ok) assert.deepEqual(ok.calls[0].args, [ADDR.router, usd(400)]);
});

test("W-01 fixed: the card and the help text describe how plans really end", () => {
  const other = { usdcPerBuy: usd(10), interval: STEP, nextBuyAt: 0, slippageBps: 100, buysLeft: 52 };
  const plan = buildPlan({ action: "recurring_buy", params: { asset: aapl.symbol, usdc: "100", every: "weekly", buys: 4 } }, ctx({ routerAllowance: usd(520), positions: positions({ [second.symbol]: { recurring: other } }) }));
  assert.ok(plan.ok);
  if (!plan.ok) return;
  const text = JSON.stringify([plan.rows, plan.notes]);
  assert.match(text, /ends by itself/);
  assert.doesNotMatch(text, /share one budget|budget runs out/);
  assert.ok(plan.notes.includes(PLAN_END_NOTE));
  assert.match(PLAN_END_NOTE, /stops by itself after its last buy/);
  assert.match(EXPLANATIONS.recurring_buys, /stops by itself/);
  assert.doesNotMatch(EXPLANATIONS.recurring_buys, /share one budget|until I stop/);
  // The approval covers this plan's 4 buys plus the other plan's 52 buys left, exactly.
  assert.deepEqual(plan.calls[0].args, [ADDR.router, usd(400) + usd(520)]);
});

test("W-01b fixed: one plan can no longer use another plan's buys; each plan stops after its own count", () => {
  // Plan B: 10 x 52. Plan A: 100 x 4. The approval is exactly what both need.
  const plans = [
    { name: "A", token: ASSETS[0].token, usdcPerBuy: usd(100), buysLeft: 4 },
    { name: "B", token: ASSETS[1].token, usdcPerBuy: usd(10), buysLeft: 52 },
  ];
  let allowance = stillToSpend(plans);
  assert.equal(allowance, usd(400) + usd(520));
  const approved = allowance;
  let spent = 0n;
  const buys: Record<string, number> = { A: 0, B: 0 };
  let now = 1_000_000;
  for (let w = 0; w < 104; w++) {
    for (const p of plans) {
      // SipRouter v2: a plan with no buys left is inactive (usdcPerBuy reads 0).
      const usdcPerBuy = p.buysLeft > 0 ? p.usdcPerBuy : 0n;
      if (planDecision({ usdcPerBuy, nextBuyAt: now, allowance, walletUsdc: usd(100_000) }, now) === "run") {
        buys[p.name]++;
        p.buysLeft--;
        allowance -= p.usdcPerBuy;
        spent += p.usdcPerBuy;
      }
    }
    now += STEP;
  }
  assert.equal(buys.A, 4, "A ran exactly its 4 buys");
  assert.equal(buys.B, 52, "B ran exactly its 52 buys, none taken by A");
  assert.equal(spent, approved, "everything approved was spent by its own plan, and nothing more");
  assert.equal(allowance, 0n);
  assert.equal(stillToSpend(plansOf([])), 0n);
});

test("W-02 follow-up: chat refuses plans under 1 USDC per buy, which the trigger bot would never run", () => {
  const r = buildPlan({ action: "recurring_buy", params: { asset: aapl.symbol, usdc: "0.5", every: "weekly", buys: 4 } }, ctx());
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.reason : "", /at least|start at 1 USDC/);
});
