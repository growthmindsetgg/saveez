import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_POOL_FEE, afterPoolFee, isPoolFee, minOutAfterPoolFee, oneTimeMinOut } from "./pool-fee.ts";
import { assetForUsdc } from "./format.ts";
import { MAX_BUY_SLIPPAGE_BPS, minOutAfterSlippage } from "./actions.ts";

/** Buy minimums that count the pool fee (audit P-02, C-01), in PriceGuard's own formula. */

const PRICE = 200_00000000n; // $200, 8 decimals
const USDC_100 = 100_000_000n; // 100 USDG

test("PriceGuard's formula: quote x (1e6 - fee) x (10,000 - slippage) / 1e10", () => {
  const quote = 5n * 10n ** 17n; // 0.5 tokens
  assert.equal(minOutAfterPoolFee(quote, 500, 100), (quote * 999_500n * 9_900n) / 10_000_000_000n);
  assert.equal(minOutAfterPoolFee(quote, 0, 0), quote);
  assert.equal(minOutAfterPoolFee(quote, 10_000, 100), 490_050_000_000_000_000n);
});

test("a 1% pool: the old minimum (price less 1%) leaves no room at all, the new one leaves the full 1%", () => {
  const quote = assetForUsdc(USDC_100, PRICE, 18);
  const poolGives = afterPoolFee(quote, 10_000); // best case: no price move at all
  const oldMin = minOutAfterSlippage(quote, MAX_BUY_SLIPPAGE_BPS);
  const newMin = minOutAfterPoolFee(quote, 10_000, MAX_BUY_SLIPPAGE_BPS);
  assert.ok(oldMin >= poolGives, "the old minimum equals the best case in a 1% pool: any price move at all reverted the buy");
  assert.ok(newMin <= poolGives, "the new minimum is met when the price has not moved");
  // 1% less than what the pool gives at an unmoved price
  assert.equal(newMin, (poolGives * 99n) / 100n);
});

test("a 0.05% pool is barely different from the old minimum", () => {
  const quote = assetForUsdc(USDC_100, PRICE, 18);
  const newMin = minOutAfterPoolFee(quote, 500, 100);
  assert.ok(newMin < minOutAfterSlippage(quote, 100n));
  assert.ok(newMin > (quote * 98n) / 100n);
});

test("one-time buy: no price or no pool fee read means no minimum at all (never 0 by accident)", () => {
  assert.equal(oneTimeMinOut(USDC_100, undefined, 18, 500, 100), undefined);
  assert.equal(oneTimeMinOut(USDC_100, 0n, 18, 500, 100), undefined);
  assert.equal(oneTimeMinOut(USDC_100, PRICE, 18, undefined, 100), undefined);
  assert.equal(oneTimeMinOut(USDC_100, PRICE, 18, 10_001, 100), undefined, "above the 1% maximum is not a pool fee");
  const q = oneTimeMinOut(USDC_100, PRICE, 18, 10_000, 100)!;
  assert.equal(q.est, 5n * 10n ** 17n);
  assert.equal(q.afterFee, 495_000_000_000_000_000n);
  assert.ok(q.min > 0n && q.min < q.afterFee);
});

test("a weekend buy does not need a fresh price: the quote is the page's own, not PriceGuard.minOut", () => {
  // oneTimeMinOut takes a price and a pool fee but no timestamp, so a stale feed cannot block it.
  assert.equal(oneTimeMinOut.length, 5);
  assert.ok(oneTimeMinOut(1_000_000n, PRICE, 18, 3_000, 100));
});

test("pool fee validity", () => {
  assert.ok(isPoolFee(0) && isPoolFee(500) && isPoolFee(MAX_POOL_FEE) && isPoolFee(10_000n));
  assert.ok(!isPoolFee(undefined) && !isPoolFee(-1) && !isPoolFee(10_001));
});
