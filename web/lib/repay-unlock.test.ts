import { test } from "node:test";
import assert from "node:assert/strict";
import { erc20Abi } from "viem";
import { vaultAbi } from "./abis.ts";
import { vaultBatch } from "./batch.ts";
import { ADDR, BORROWABLE, MAX_UINT, type Address } from "./contracts.ts";
import {
  FEE_LANDING_SECONDS,
  UNKNOWN_FEE_CAP_BPS,
  UNKNOWN_FEE_FLOOR,
  feeUpperBound,
  needsRepayToUnlock,
  repayAllApproval,
  repayAllPlan,
  repayAndUnlockCalls,
  type BorrowPos,
} from "./borrow-legs.ts";
import { assetReads } from "./portfolio-core.ts";
import { checkTxEligibility, classifyCalls, toRaw, type EligibilityDeps } from "./tx-eligibility.ts";
import type { Call } from "./useTx.ts";
import { withdrawLimit } from "./withdraw-limit.ts";

/**
 * Repay all never fails on a failed fee read, and "Repay this loan and unlock" (one vault batch) for a market
 * whose price is refused. The contract side (src/EmployeeVault.sol repay with MAX pulls exactly debt + fee;
 * _checkCap returns at zero debt; Morpho skips its health check without borrow shares) is what makes an upper
 * bound safe and the unlock possible without a price.
 */

const NOW = 1_800_000_000;
const YEAR = 365 * 86_400;
const ONE = 10n ** 18n;
const ME = "0x1111111111111111111111111111111111111111" as Address;
const OTHER = "0x7777777777777777777777777777777777777777" as Address;
const VAULT = "0x2222222222222222222222222222222222222222" as Address;
const usd = (n: number) => BigInt(Math.round(n * 1e6));
const [A, B] = BORROWABLE;

const pos = (asset = A, over: Partial<BorrowPos> = {}): BorrowPos => ({
  asset,
  price: 100n * 10n ** 8n,
  priceUpdatedAt: BigInt(NOW - 60),
  idle: 0n,
  wallet: 0n,
  collateral: ONE,
  debt: usd(100),
  fee: usd(0.05),
  ...over,
});

// ---- the fee bound

test("a fee that was read is used as is", () => {
  assert.deepEqual(feeUpperBound(pos(), NOW, 10n), { fee: usd(0.05), how: "read" });
  assert.deepEqual(feeUpperBound(pos(A, { debt: 0n }), NOW, 10n), { fee: 0n, how: "read" });
});

test("fee not read: the stored fee plus the most built up since the checkpoint, never less than the contract will take", () => {
  // Stored 0.40 at a checkpoint a year ago, on a 100 USDG loan at 10 bps: the contract's own figure.
  const loan = pos(A, { feeKnown: false, fee: 0n, feeOwed: usd(0.4), feeUpdatedAt: BigInt(NOW - YEAR) });
  const bound = feeUpperBound(loan, NOW, 10n);
  assert.equal(bound.how, "checkpoint");
  // EmployeeVault.borrowFeeOf at landing (up to an hour later, the debt up to 1% higher from interest).
  const contractAtLanding = usd(0.4) + (usd(101) * 10n * (BigInt(YEAR) + FEE_LANDING_SECONDS)) / (10_000n * BigInt(YEAR));
  assert.ok(bound.fee >= contractAtLanding, `${bound.fee} < ${contractAtLanding}`);
  // ...and close to it: no large leftover approval.
  assert.ok(bound.fee - contractAtLanding < usd(0.01));
  // The stored part counts: "elapsed since the checkpoint" alone would be too little.
  const withoutStored = feeUpperBound({ ...loan, feeOwed: 0n }, NOW, 10n).fee;
  assert.ok(bound.fee - withoutStored >= usd(0.4));
  // Before the first checkpoint the contract adds nothing.
  assert.deepEqual(feeUpperBound({ ...loan, feeUpdatedAt: 0n }, NOW, 10n), { fee: usd(0.4), how: "checkpoint" });
});

test("fee and checkpoint both unread: the documented cap, 1% of the loan plus 1 USDG", () => {
  const loan = pos(A, { feeKnown: false, fee: 0n, debt: usd(250) });
  const bound = feeUpperBound(loan, NOW, 10n);
  assert.equal(bound.how, "cap");
  assert.equal(bound.fee, (usd(250) * UNKNOWN_FEE_CAP_BPS) / 10_000n + UNKNOWN_FEE_FLOOR);
  // 10 years at 10 bps a year fit inside the cap.
  assert.ok(bound.fee >= (usd(250) * 10n * 10n) / 10_000n);
  // Before the clock ticks (now = 0) the cap is used too, never a zero fee.
  assert.equal(feeUpperBound({ ...loan, feeOwed: usd(1), feeUpdatedAt: BigInt(NOW - 60) }, 0, 10n).how, "cap");
});

test("repay all: approval covers every debt plus each fee's bound; 'not enough cash' ignores the cap", () => {
  const known = pos(A, { debt: usd(100), fee: usd(0.05) });
  const unknown = pos(B, { debt: usd(50), fee: 0n, feeKnown: false });
  const plan = repayAllPlan([known, unknown], NOW, 10n);
  const cap = (usd(50) * UNKNOWN_FEE_CAP_BPS) / 10_000n + UNKNOWN_FEE_FLOOR;
  assert.equal(plan.approve, repayAllApproval(usd(150.05) + cap));
  assert.equal(plan.owed, usd(150.05));
  assert.equal(plan.feeRoom, cap);
  assert.deepEqual(plan.feeUnknown, [B.symbol]);
  // Every fee read: exactly the old approval (unchanged for the normal case and for the chat assistant).
  const all = repayAllPlan([known, pos(B, { debt: usd(50), fee: usd(0.02) })], NOW, 10n);
  assert.equal(all.approve, repayAllApproval(usd(150.07)));
  assert.deepEqual(all.feeUnknown, []);
  // No loans: nothing to approve. Loans without debt are skipped.
  assert.equal(repayAllPlan([pos(A, { debt: 0n })], NOW).approve, 0n);
});

test("a failed fee read never takes a loan out of Repay all or Unlock (portfolio read flags)", () => {
  const PER = 15;
  const detail = Array.from({ length: PER + 4 }, (_, i) => ({ status: i === 13 ? "failure" : "success" }));
  const r = assetReads({ detail, hasUser: true, hasVault: true, per: PER }, 0, true);
  assert.deepEqual(r, { known: true, limitKnown: true, feeKnown: false });
});

// ---- repay this loan and unlock

test("offered only while the loan is open and its limit (price) is refused, and the loan itself was read", () => {
  const paused = pos(A, { maxDebt: 0n });
  const lim = withdrawLimit({ idle: 0n, collateral: paused.collateral, debt: paused.debt, fee: paused.fee, maxDebt: 0n, capBps: 5000n });
  assert.equal(lim.limitUnknown, true);
  assert.equal(needsRepayToUnlock(paused, lim.limitUnknown), true);
  // Price fine: the normal unlock works, no offer.
  assert.equal(needsRepayToUnlock(paused, false), false);
  // No loan, no collateral, or the loan unread: no offer.
  assert.equal(needsRepayToUnlock(pos(A, { debt: 0n }), true), false);
  assert.equal(needsRepayToUnlock(pos(A, { collateral: 0n }), true), false);
  assert.equal(needsRepayToUnlock(pos(A, { loanKnown: false }), true), false);
});

test("the batch: approval first (only when needed), then one vault multicall of repay(MAX) and removeCollateral(all)", () => {
  const loan = pos(A, { debt: usd(30), fee: usd(0.01), collateral: 3n * ONE });
  const { approve, calls } = repayAndUnlockCalls(VAULT, loan, NOW);
  assert.equal(approve, repayAllApproval(usd(30.01)));
  assert.deepEqual(
    calls.map((c) => [c.functionName, ...(c.args as unknown[])]),
    [
      ["repay", A.token, MAX_UINT],
      ["removeCollateral", A.token, 3n * ONE],
    ],
  );
  const steps: Call[] = [{ label: "approve", address: ADDR.usdc, abi: erc20Abi, functionName: "approve", args: [VAULT, approve] }, ...calls];
  const batch = vaultBatch(VAULT, steps, "Repay and unlock");
  assert.deepEqual(batch.map((c) => c.functionName), ["approve", "multicall"]);
  // An unknown fee still yields a working approval (the bound), never a failure.
  assert.ok(repayAndUnlockCalls(VAULT, pos(A, { fee: 0n, feeKnown: false }), NOW).approve > usd(100));
  // Nothing to do without a loan or collateral.
  assert.deepEqual(repayAndUnlockCalls(VAULT, pos(A, { debt: 0n }), NOW).calls, []);
});

// ---- the jurisdiction gate: repaying and unlocking are exits, so never blocked

const hostile: EligibilityDeps[] = [
  { account: ME, attested: () => false, geo: async () => ({ blocked: true }) },
  { account: ME, attested: () => false, geo: async () => Promise.reject(new Error("down")) },
  { account: ME, attested: () => false, geo: async () => ({ blocked: false }), allowance: async () => Promise.reject(new Error("rpc down")) },
];
const approveUsdg = (amount: bigint): Call => ({ label: "approve", address: ADDR.cash, abi: erc20Abi, functionName: "approve", args: [VAULT, amount] });
const vaultCall = (functionName: string, args: unknown[]): Call => ({ label: functionName, address: VAULT, abi: vaultAbi, functionName, args });
const kinds = (calls: Call[]) => classifyCalls(calls.map(toRaw), { account: ME }).map((c) => c.kind);

test("repay and unlock in one batch is an exit: never blocked by the attestation or the country check", async () => {
  const loan = pos(A, { debt: usd(30), fee: usd(0.01), collateral: ONE });
  const { approve, calls } = repayAndUnlockCalls(VAULT, loan, NOW);
  const batch = vaultBatch(VAULT, [approveUsdg(approve), ...calls], "Repay and unlock");
  assert.deepEqual(kinds(batch), ["exit", "exit"]);
  for (const deps of hostile) assert.equal(await checkTxEligibility(batch.map(toRaw), deps), null);
  // A withdrawal to the person's own wallet next to the repay pulls nothing either.
  const withdrawSelf = vaultBatch(VAULT, [approveUsdg(usd(31)), vaultCall("repay", [A.token, MAX_UINT]), vaultCall("withdraw", [A.token, ONE, ME])], "x");
  assert.deepEqual(kinds(withdrawSelf), ["exit", "exit"]);
});

test("the approval stays an entry when the batch also adds exposure or sends elsewhere", () => {
  const repay = vaultCall("repay", [A.token, MAX_UINT]);
  const cases: [string, Call[]][] = [
    ["repay + borrow", [repay, vaultCall("borrow", [B.token, 0n, usd(10), ME])]],
    ["repay + earn", [repay, vaultCall("earn", [usd(10)])]],
    ["repay + addCollateral", [repay, vaultCall("addCollateral", [B.token, ONE])]],
    ["repay + withdraw to someone else", [repay, vaultCall("withdraw", [A.token, ONE, OTHER])]],
    ["unlock only", [vaultCall("removeCollateral", [A.token, ONE])]],
  ];
  for (const [name, inner] of cases) {
    const batch = [approveUsdg(usd(50)), ...vaultBatch(VAULT, inner, name)];
    assert.equal(kinds(batch)[0], "entry", name);
  }
});
