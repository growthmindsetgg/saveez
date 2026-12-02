import { test } from "node:test";
import assert from "node:assert/strict";
import { BORROWABLE, type Address } from "./contracts.ts";
import { safeLimitOf, splitBorrow, summarize } from "./basket.ts";
import {
  MAX_PRICE_AGE_SECONDS,
  WEEKEND_CAP_BPS,
  basketOf,
  borrowPartCalls,
  legStatus,
  lockPartCalls,
  maxBorrowOf,
  planBorrow,
  rebalanceCalls,
  repayAllApproval,
  tokensFor,
  DUST_USDG,
  type BorrowPos,
} from "./borrow-legs.ts";

const NOW = 1_800_000_000;
const ONE = 10n ** 18n;
const ME = "0x1111111111111111111111111111111111111111" as Address;
const VAULT = "0x2222222222222222222222222222222222222222" as Address;
const usd = (n: number) => BigInt(Math.round(n * 1e6));
const price = (d: number) => BigInt(Math.round(d * 100)) * 1_000_000n;
const [A, B] = BORROWABLE;

const pos = (asset = A, over: Partial<BorrowPos> = {}): BorrowPos => ({
  asset,
  price: price(100),
  priceUpdatedAt: BigInt(NOW - 60),
  idle: 0n,
  wallet: 0n,
  collateral: 0n,
  debt: 0n,
  fee: 0n,
  liquidity: usd(1_000_000),
  oraclePaused: false,
  ...over,
});

test("the test deployment has at least two borrowable assets", () => {
  assert.ok(A && B);
});

test("legStatus: paused price and no price exclude the leg; an old price only warns (weekend)", () => {
  assert.equal(legStatus(pos(), NOW).usable, true);
  const paused = legStatus(pos(A, { oraclePaused: true }), NOW);
  assert.equal(paused.usable, false);
  assert.match(paused.reason!, /paused by the issuer/);
  assert.match(paused.reason!, new RegExp(A.symbol));
  assert.equal(legStatus(pos(A, { price: undefined }), NOW).usable, false);
  const old = legStatus(pos(A, { priceUpdatedAt: BigInt(NOW - MAX_PRICE_AGE_SECONDS - 1) }), NOW);
  assert.equal(old.usable, true);
  assert.equal(old.stale, true);
});

test("a paused leg is left out of the split; repay maths still sees its debt", () => {
  const b = basketOf([pos(A, { collateral: ONE, debt: usd(5), oraclePaused: true }), pos(B, { collateral: ONE })], NOW);
  const plan = planBorrow(b, usd(10), 5000n);
  assert.ok(plan.ok);
  if (!plan.ok) return;
  const ia = b.positions.findIndex((x) => x.asset === A);
  assert.equal(plan.parts[ia], 0n);
  assert.equal(plan.parts.reduce((s, p) => s + p, 0n), usd(10));
  assert.equal(summarize(b.legs, 5000n).debt, usd(5));
});

test("weekend: High is refused and old-price legs are capped at Mid", () => {
  const old = BigInt(NOW - MAX_PRICE_AGE_SECONDS - 3600);
  const b = basketOf([pos(A, { collateral: ONE, priceUpdatedAt: old }), pos(B, { collateral: ONE, priceUpdatedAt: old })], NOW);
  assert.equal(b.weekend, true);
  const high = planBorrow(b, usd(1), 5000n, { risk: "high" });
  assert.equal(high.ok, false);
  assert.equal(maxBorrowOf(b, 6500n, "high"), 0n);
  // A vault already raised to 65%: an old-price leg still only reaches the Mid level.
  assert.equal(safeLimitOf(b.legs[0], 6500n), safeLimitOf({ ...b.legs[0], borrowCapBps: undefined }, WEEKEND_CAP_BPS));
});

test("a risk level caps every leg at that level's share of its limit", () => {
  const b = basketOf([pos(A, { collateral: ONE }), pos(B, { collateral: ONE })], NOW);
  const low = maxBorrowOf(b, 5000n, "low");
  const mid = maxBorrowOf(b, 5000n, "mid");
  assert.ok(low < mid);
  assert.equal(planBorrow(b, low + usd(0.05), 5000n, { risk: "low" }).ok, false);
  assert.equal(planBorrow(b, low, 5000n, { risk: "low" }).ok, true);
});

test("lock just enough only when chosen, never otherwise; locks idle before wallet", () => {
  const b = basketOf([pos(A, { collateral: ONE / 10n, idle: ONE, wallet: ONE }), pos(B)], NOW);
  const without = planBorrow(b, usd(20), 5000n);
  assert.equal(without.ok, false, "never locks by itself");
  const withLock = planBorrow(b, usd(20), 5000n, { lock: true });
  assert.ok(withLock.ok);
  if (!withLock.ok) return;
  assert.equal(withLock.locks.length, 1, "only the asset that has free stock");
  assert.equal(withLock.locks[0].pos.asset, A);
  assert.ok(withLock.locks[0].fromIdle > 0n && withLock.locks[0].fromWallet === 0n, "vault first");
  assert.ok(withLock.locks[0].fromIdle < ONE, "just enough, not everything");
  const calls = lockPartCalls(VAULT, withLock.locks, () => 0n);
  assert.deepEqual(calls.map((c) => c.functionName), ["addCollateral"]);
});

test("borrow calls send the USDG only to the connected wallet; rebalance borrows then repays", () => {
  const ps = [pos(A, { collateral: ONE, debt: usd(30) }), pos(B, { collateral: ONE })];
  const calls = borrowPartCalls(VAULT, ps, [0n, usd(5)], ME);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, [B.token, 0n, usd(5), ME]);
  const r = rebalanceCalls(VAULT, ps, 0, usd(5), [0n, usd(5)], ME, 0n);
  assert.deepEqual(r.map((c) => c.functionName), ["approve", "borrow", "repay"]);
  assert.deepEqual(r[2].args, [A.token, usd(5)]);
  assert.deepEqual(rebalanceCalls(VAULT, ps, 0, usd(5), [0n, usd(5)], ME, usd(5)).map((c) => c.functionName), ["borrow", "repay"]);
});

test("adapter limit is the one source of health and room when it was read", () => {
  const withAdapter = basketOf([pos(A, { collateral: ONE, debt: usd(10), maxDebt: usd(40) })], NOW);
  assert.equal(withAdapter.legs[0].maxDebt, usd(40));
  const noRead = basketOf([pos(A, { collateral: ONE, debt: usd(10), maxDebt: 0n })], NOW);
  assert.equal(noRead.legs[0].maxDebt, undefined, "a failed read falls back to price x lltv, never health 0");
  assert.ok(splitBorrow(usd(1), withAdapter.legs, 5000n));
});

test("lock just enough never adds a dust lock on a second stock for rounding", () => {
  const b = basketOf([pos(A, { idle: 2n * ONE }), pos(B, { idle: ONE })], NOW);
  const plan = planBorrow(b, usd(60), 5000n, { lock: true });
  assert.ok(plan.ok);
  if (!plan.ok) return;
  assert.equal(plan.locks.length, 1, "one stock covers it");
});

// ---- red audit round 2: a failing read or price only takes that market out of new borrowing

test("R2-B01: an unread loan or a failing market price excludes only that leg; the others still borrow", () => {
  const unread = legStatus(pos(A, { loanKnown: false }), NOW);
  assert.equal(unread.usable, false);
  assert.match(unread.reason!, /Could not read your/);
  const noLimit = legStatus(pos(A, { collateral: ONE, limitFailed: true }), NOW);
  assert.equal(noLimit.usable, false);
  assert.match(noLimit.reason!, /You can still repay/);
  const b = basketOf([pos(A, { collateral: ONE, debt: usd(5), limitFailed: true }), pos(B, { collateral: ONE })], NOW);
  const plan = planBorrow(b, usd(5), 5000n);
  assert.ok(plan.ok);
  if (plan.ok) assert.equal(plan.parts[0], 0n);
});

test("R2-B14: the custom-oracle limits are keyed on the deployment's own symbol (testnet tokens use a plain feed)", () => {
  // The test deployment is mainnet: AAPL uses the custom oracle, so a 98-hour-old feed or a 26-hour-old cash feed excludes it.
  const aapl = BORROWABLE.find((a) => a.symbol === "AAPL")!;
  const old = BigInt(NOW - 98 * 3600);
  assert.equal(legStatus(pos(aapl, { priceUpdatedAt: old }), NOW).usable, false);
  assert.equal(legStatus(pos(aapl, { cashFeedUpdatedAt: BigInt(NOW - 26 * 3600) }), NOW).usable, false);
  assert.equal(legStatus(pos(aapl, { cashFeedUpdatedAt: BigInt(NOW - 3600) }), NOW).usable, true);
  const nvda = BORROWABLE.find((a) => a.symbol === "NVDA")!;
  assert.equal(legStatus(pos(nvda, { priceUpdatedAt: old }), NOW).usable, true, "NVDA's oracle has no age limit: only the weekend cap");
});

test("R2-B14: repay all approves the loans plus a small margin only", () => {
  assert.equal(repayAllApproval(usd(100)), usd(100) + usd(100) / 2000n + 10_000n);
});

test("tokensFor: locking nearly all free stock locks all of it, never leaving dust", () => {
  const p = pos(A, { idle: 991660651823973540n }); // 0.99166... token at $100
  // Ask for a value that needs all but a sliver of the free balance: the sliver is worth far under a cent.
  const t = tokensFor(usd(99.166), p, p.idle);
  assert.equal(t, p.idle);
  // A remainder worth a cent or more stays free.
  const half = tokensFor(usd(50), p, p.idle);
  assert.ok(half < p.idle);
  assert.ok(DUST_USDG === 10_000n);
});
