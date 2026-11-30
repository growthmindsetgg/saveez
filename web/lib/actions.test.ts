import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, encodeFunctionData, type Abi } from "viem";
import { payrollAbi, routerAbi } from "./abis.ts";
import {
  approvalIfNeeded,
  approveExactCall,
  borrowCalls,
  buysFor,
  cancelPlanCalls,
  EMERGENCY_SLIPPAGE_BPS,
  MIN_EMERGENCY_SLIPPAGE_BPS,
  emergencyRuleCall,
  emergencySlippageError,
  executePlanCall,
  lastBuyDue,
  lockCalls,
  MAX_APPROVAL,
  minOutAfterSlippage,
  oneTimeBuyApproval,
  payrollClaimCall,
  planSetupCalls,
  plansOf,
  repayApprovalAmount,
  repayCalls,
  setExecutorCall,
  setKeeperAllowedCall,
  setPlanCall,
  stillToSpend,
  validBuyCount,
} from "./actions.ts";
import { ADDR, ASSETS, MAX_UINT } from "./contracts.ts";
import type { Call } from "./useTx.ts";

/** The shared calls behind Invest, Borrow and the chat cards keep what the pages sent before. */

// Any three listed assets: the tests do not depend on which network or asset list the site runs with.
const aapl = ASSETS[0];
const VAULT = "0x2222222222222222222222222222222222222222" as const;
const ME = "0x1111111111111111111111111111111111111111" as const;

test("1% slippage floor matches the Invest page's old x * 99 / 100", () => {
  for (const q of [0n, 1n, 99n, 100n, 12_345_678n, 10n ** 20n + 7n]) assert.equal(minOutAfterSlippage(q, 100n), (q * 99n) / 100n);
});

test("weeks to buys for callers that still say weeks; buy counts are 1 to 520 whole numbers", () => {
  assert.equal(buysFor(12, 7), 12);
  assert.equal(buysFor(12, 14), 6);
  assert.equal(buysFor(4, 28), 1);
  assert.equal(buysFor(0, 7), 0);
  for (const n of [1, 12, 520]) assert.equal(validBuyCount(n), true);
  for (const n of [0, -1, 521, 2.5, Number.NaN]) assert.equal(validBuyCount(n), false);
  assert.equal(lastBuyDue(1000, 604800, 1), 1000);
  assert.equal(lastBuyDue(1000, 604800, 12), 1000 + 11 * 604800);
});

/** Encodes then decodes a call against the regenerated ABI, so a stale argument list fails here, not in a wallet. */
function roundTrip(c: Call) {
  const data = encodeFunctionData({ abi: c.abi as Abi, functionName: c.functionName, args: (c.args ?? []) as readonly unknown[] });
  return decodeFunctionData({ abi: c.abi as Abi, data });
}

const nvda = ASSETS[1];
const other = ASSETS[2];

test("setPlan v2 carries the buy count and encodes against the SipRouter ABI; a bad count is refused before any wallet", () => {
  const c = setPlanCall(aapl, 10_000_000n, 604800, 100, 1_900_000_000, 26);
  const d = roundTrip(c);
  assert.equal(d.functionName, "setPlan");
  assert.deepEqual(d.args, [aapl.token, 10_000_000n, 604800, 100, 1_900_000_000, 26]);
  assert.throws(() => setPlanCall(aapl, 1n, 604800, 100, 0, 0));
  assert.throws(() => setPlanCall(aapl, 1n, 604800, 100, 0, 521));
});

test("plan builder: the approval is exactly the new plan's buys plus the other plans' buys left, never more", () => {
  const existing = [
    { token: nvda.token, usdcPerBuy: 5_000_000n, buysLeft: 10 },
    { token: other.token, usdcPerBuy: 2_000_000n, buysLeft: 3 },
  ];
  assert.equal(stillToSpend(existing), 56_000_000n);
  assert.equal(stillToSpend(existing, [nvda.token]), 6_000_000n);
  const s = planSetupCalls([{ asset: aapl, usdcPerBuy: 10_000_000n, intervalSeconds: 604800, buys: 12, firstBuyAt: 1_900_000_000 }], existing, 999_000_000n);
  assert.equal(s.total, 120_000_000n);
  assert.equal(s.others, 56_000_000n);
  assert.equal(s.approval, 176_000_000n);
  assert.deepEqual(s.calls.map((c) => c.functionName), ["approve", "setPlan"]);
  assert.deepEqual(s.calls[0].args, [ADDR.router, 176_000_000n], "a larger allowance is lowered to exactly what is needed");
  // Replacing the NVDA plan drops its old budget.
  const r = planSetupCalls([{ asset: nvda, usdcPerBuy: 1_000_000n, intervalSeconds: 604800, buys: 4, firstBuyAt: 0 }], existing, 0n);
  assert.equal(r.approval, 4_000_000n + 6_000_000n);
  // Already exact: no approval step.
  const exact = planSetupCalls([{ asset: nvda, usdcPerBuy: 1_000_000n, intervalSeconds: 604800, buys: 4, firstBuyAt: 0 }], existing, 10_000_000n);
  assert.deepEqual(exact.calls.map((c) => c.functionName), ["setPlan"]);
  // An unlimited allowance is lowered, never kept or re-approved.
  const u = planSetupCalls([{ asset: aapl, usdcPerBuy: 1_000_000n, intervalSeconds: 604800, buys: 1, firstBuyAt: 0 }], [], MAX_APPROVAL);
  assert.deepEqual(u.calls[0].args, [ADDR.router, 1_000_000n]);
  assert.match(u.calls[0].label, /unlimited/);
  // Several plans at once (Themes page): one approval for all of them.
  const many = planSetupCalls(
    [
      { asset: aapl, usdcPerBuy: 1_000_000n, intervalSeconds: 604800, buys: 12, firstBuyAt: 0 },
      { asset: other, usdcPerBuy: 3_000_000n, intervalSeconds: 604800, buys: 12, firstBuyAt: 0 },
    ],
    existing,
    0n,
  );
  assert.equal(many.approval, 12_000_000n + 36_000_000n + 50_000_000n);
  assert.deepEqual(many.calls.map((c) => c.functionName), ["approve", "setPlan", "setPlan"]);
  assert.throws(() => planSetupCalls([], existing, 0n));
  assert.throws(() => planSetupCalls([{ asset: aapl, usdcPerBuy: 0n, intervalSeconds: 604800, buys: 1, firstBuyAt: 0 }], [], 0n));
});

test("plansOf reads active plans with their buys left from any portfolio shape", () => {
  const ps = [
    { asset: aapl, recurring: { usdcPerBuy: 5n, buysLeft: 2 } },
    { asset: nvda, recurring: undefined },
  ];
  assert.deepEqual(plansOf(ps), [{ token: aapl.token, usdcPerBuy: 5n, buysLeft: 2 }]);
});

test("one-time buy with plans running: approve exactly their remaining need plus the buy, or nothing when covered", () => {
  const existing = [{ token: nvda.token, usdcPerBuy: 10_000_000n, buysLeft: 12 }];
  assert.deepEqual(oneTimeBuyApproval(20_000_000n, existing, 120_000_000n, "x")[0].args, [ADDR.router, 140_000_000n]);
  assert.equal(oneTimeBuyApproval(20_000_000n, existing, 140_000_000n, "x").length, 0);
  assert.equal(oneTimeBuyApproval(20_000_000n, existing, MAX_APPROVAL, "x").length, 0);
  assert.deepEqual(oneTimeBuyApproval(5n, [], 0n, "x")[0].args, [ADDR.router, 5n]);
  assert.throws(() => approveExactCall(MAX_APPROVAL, "x"), "the app never asks for an unlimited approval (audit W-01)");
});

test("cancel: stop the plan, then lower the approval to what the other plans need (never raise it)", () => {
  const existing = [
    { token: aapl.token, usdcPerBuy: 5_000_000n, buysLeft: 10 },
    { token: nvda.token, usdcPerBuy: 1_000_000n, buysLeft: 4 },
  ];
  const calls = cancelPlanCalls(aapl, existing, 54_000_000n);
  assert.deepEqual(calls.map((c) => c.functionName), ["cancelPlan", "approve"]);
  assert.deepEqual(calls[1].args, [ADDR.router, 4_000_000n]);
  assert.deepEqual(cancelPlanCalls(aapl, existing, 4_000_000n).map((c) => c.functionName), ["cancelPlan"]);
  assert.deepEqual(roundTrip(calls[0]).args, [aapl.token]);
});

test("keeper and executor settings, and running a buy yourself, encode against SipRouter v2", () => {
  assert.deepEqual(roundTrip(setKeeperAllowedCall(false)).args, [false]);
  assert.equal(roundTrip(setKeeperAllowedCall(true)).functionName, "setKeeperAllowed");
  assert.deepEqual(roundTrip(setExecutorCall(VAULT, true)).args, [VAULT, true]);
  assert.throws(() => setExecutorCall("0x0000000000000000000000000000000000000000", true));
  assert.deepEqual(roundTrip(executePlanCall(ME, aapl)).args, [ME, aapl.token]);
  for (const c of [setKeeperAllowedCall(true), setExecutorCall(VAULT, false), executePlanCall(ME, aapl)]) assert.equal(c.address, ADDR.router);
  assert.equal(setKeeperAllowedCall(true).abi, routerAbi);
});

test("emergency rule v2 carries the slippage (0 to 10%), and off is all zeros", () => {
  const on = emergencyRuleCall({ stock: aapl.token, bps: 5000, thresholdWad: 15n * 10n ** 17n, slippageBps: 100 });
  assert.deepEqual(roundTrip(on).args, [aapl.token, 5000, 15n * 10n ** 17n, 100]);
  assert.equal(on.abi, payrollAbi);
  assert.deepEqual(roundTrip(emergencyRuleCall(null)).args, ["0x0000000000000000000000000000000000000000", 0, 0n, 0]);
  assert.throws(() => emergencyRuleCall({ stock: aapl.token, bps: 5000, thresholdWad: 2n * 10n ** 18n, slippageBps: 1001 }));
  assert.throws(() => emergencyRuleCall({ stock: aapl.token, bps: 5000, thresholdWad: 2n * 10n ** 18n, slippageBps: -1 }));
});

test("delta audit D-C-06: an emergency rule needs at least 0.5% of slippage (Payroll.MIN_EMERGENCY_SLIPPAGE_BPS)", () => {
  const rule = (slippageBps: number) => ({ stock: aapl.token, bps: 5000, thresholdWad: 15n * 10n ** 17n, slippageBps });
  assert.equal(MIN_EMERGENCY_SLIPPAGE_BPS, 50);
  for (const bps of [0, 1, 49]) {
    assert.throws(() => emergencyRuleCall(rule(bps)), /at least 0\.5%/);
    assert.match(emergencySlippageError(bps) ?? "", /at least 0\.5%/);
  }
  for (const bps of [50, 100, 1000]) {
    assert.equal(roundTrip(emergencyRuleCall(rule(bps))).args?.[3], bps);
    assert.equal(emergencySlippageError(bps), undefined);
  }
  for (const bps of [1001, -1, 50.5, NaN]) assert.match(emergencySlippageError(bps) ?? "", /0\.5% to 10%/);
  // The default the form starts with is valid, and turning the rule off still sends zeros.
  assert.equal(emergencySlippageError(EMERGENCY_SLIPPAGE_BPS), undefined);
  assert.deepEqual(roundTrip(emergencyRuleCall(null)).args, ["0x0000000000000000000000000000000000000000", 0, 0n, 0]);
});

test("payroll claim: one minimum per line, for the standing plan and for a one-time split", () => {
  const lines = [
    { token: aapl.token, bps: 1000, minOut: 7n },
    { token: nvda.token, bps: 500, minOut: 3n },
  ];
  const standing = roundTrip(payrollClaimCall(4n, ME, lines, true));
  assert.equal(standing.functionName, "claimMany");
  assert.deepEqual(standing.args, [4n, ME, [7n, 3n]]);
  const once = roundTrip(payrollClaimCall(4n, ME, lines, false));
  assert.equal(once.functionName, "claimWithSipMany");
  assert.deepEqual(once.args, [4n, ME, [aapl.token, nvda.token], [1000, 500], [7n, 3n]]);
  assert.deepEqual(roundTrip(payrollClaimCall(4n, ME, [], true)).args, [4n, ME, []]);
});

test("approval only when the allowance is short", () => {
  assert.equal(approvalIfNeeded(ADDR.usdc, VAULT, 10n, 10n, "x").length, 0);
  assert.equal(approvalIfNeeded(ADDR.usdc, VAULT, 0n, 0n, "x").length, 0);
  assert.deepEqual(approvalIfNeeded(ADDR.usdc, VAULT, 10n, 9n, "x")[0].args, [VAULT, 10n]);
});

test("lock: deposit from the wallet only when needed, then lock everything chosen", () => {
  assert.deepEqual(lockCalls(VAULT, aapl, 5n, 0n, []).map((c) => c.functionName), ["addCollateral"]);
  const fromWallet = lockCalls(VAULT, aapl, 5n, 3n, approvalIfNeeded(aapl.token, VAULT, 3n, 0n, "a"));
  assert.deepEqual(fromWallet.map((c) => c.functionName), ["approve", "depositStock", "addCollateral"]);
  assert.deepEqual(fromWallet[2].args, [aapl.token, 8n]);
});

test("borrow: USDC to the given wallet, cap raise first, zero parts skipped", () => {
  const calls = borrowCalls(VAULT, [{ asset: aapl, usdc: 0n }, { asset: aapl, usdc: 7n }], ME, true);
  assert.deepEqual(calls.map((c) => c.functionName), ["setBorrowCapBps", "borrow"]);
  assert.deepEqual(calls[1].args, [aapl.token, 0n, 7n, ME]);
});

test("repay: padding for interest when repaying all, MAX sent per loan", () => {
  assert.equal(repayApprovalAmount(1_000_000n, true), 1_000_000n + 10_000n + 1000n);
  assert.equal(repayApprovalAmount(1_000_000n, false), 1_000_000n);
  assert.deepEqual(repayCalls(VAULT, [{ asset: aapl, usdc: 5n }], true)[0].args, [aapl.token, MAX_UINT]);
  assert.deepEqual(repayCalls(VAULT, [{ asset: aapl, usdc: 5n }], false)[0].args, [aapl.token, 5n]);
});
