/**
 * Buy minimums that count the exchange pool's fee (WP-C, audit P-02 / C-01). Pure, tested in pool-fee.test.ts.
 *
 * A Uniswap v3 pool takes its fee out of what the buyer gets, so a minimum worked out from the price alone
 * is above what a 1% pool can ever give, and the buy reverts (or, in a payday claim, quietly turns the
 * share into cash). PriceGuard measures its own floor the same way, after the pool fee:
 *
 *   min = quote x (1e6 - poolFee) x (10,000 - slippageBps) / 1e10
 *
 * The app does NOT call `PriceGuard.minOut` for a one-time buy: it goes through `checkedPrice` and reverts on a
 * stale or paused price, while `SipRouter.invest` has no oracle floor (only the caller's `minStockOut`), so a
 * weekend one-time buy works today and must keep working. The quote is the page's own oracle quote.
 *
 * `poolFee` is `PriceGuard.poolFeeOf(asset)` in millionths (500 = 0.05%, 10,000 = 1%, the contract's maximum).
 * An unread fee is `undefined` here, never 0: callers wait for it instead of guessing.
 */

/** Pool fees are in millionths, so 1,000,000 is 100%. */
export const POOL_FEE_UNIT = 1_000_000n;
/** PriceGuard.MAX_POOL_FEE. */
export const MAX_POOL_FEE = 10_000;

/** True for a pool fee the contracts could hold (a whole number of millionths, at most 1%). */
export const isPoolFee = (fee: number | bigint | undefined): fee is number | bigint =>
  fee !== undefined && BigInt(fee) >= 0n && BigInt(fee) <= BigInt(MAX_POOL_FEE);

/** What a buy of `quote` (token units at the oracle price) really delivers after the pool takes its fee. */
export function afterPoolFee(quote: bigint, poolFee: number | bigint): bigint {
  return (quote * (POOL_FEE_UNIT - BigInt(poolFee))) / POOL_FEE_UNIT;
}

/** The least a buy may accept: the oracle quote less the pool fee less `slippageBps` (PriceGuard.minOut's formula). */
export function minOutAfterPoolFee(quote: bigint, poolFee: number | bigint, slippageBps: number | bigint): bigint {
  const keep = (POOL_FEE_UNIT - BigInt(poolFee)) * (10_000n - BigInt(slippageBps));
  return (quote * keep) / 10_000_000_000n;
}

/**
 * The minimum for a one-time buy of `usdc` at `price` (8 decimals): undefined while the price or the pool fee
 * is unread, so a caller can never send a buy with a minimum of 0 by accident. One-time buys pay no SaveEZ fee.
 */
export function oneTimeMinOut(usdc: bigint, price: bigint | undefined, decimals: number, poolFee: number | undefined, slippageBps: number | bigint): { est: bigint; afterFee: bigint; min: bigint } | undefined {
  if (!price || price <= 0n || !isPoolFee(poolFee)) return undefined;
  const est = (usdc * 10n ** BigInt(decimals + 2)) / price;
  return { est, afterFee: afterPoolFee(est, poolFee), min: minOutAfterPoolFee(est, poolFee, slippageBps) };
}
