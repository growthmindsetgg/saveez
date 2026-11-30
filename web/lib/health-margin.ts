/**
 * Loan health margin for the markets whose Morpho oracle counts the dividend multiplier twice (delta audit
 * D-C-10). Pure, no imports.
 *
 * Robinhood stock feeds already price one token with its dividend multiplier included. The custom Morpho
 * oracle of the SPCX, GOOGL and AAPL markets multiplies by the token's `uiMultiplier()` again, so those
 * markets value collateral (multiplier - 1) above SaveEZ's own price: 0.02% to 0.11% in November 2026, and
 * growing with each reinvested dividend. The lending adapter's `healthFactor` and `maxDebt` come from that
 * oracle, so for these three markets the app divides both by `uiMultiplier()` before showing them.
 *
 * Numbers the app works out itself from the Chainlink feed (price x lltv: lib/basket.ts, the risk page, the
 * chat card builders) do not have the double count and are left as they are. The standard
 * MorphoChainlinkOracleV2 markets (NVDA, SPY) are not affected either.
 */

const WAD = 10n ** 18n;

/** Robinhood tokens expose their dividend multiplier as an 18-decimal number (1e18 = 1.0). */
export const UI_MULTIPLIER_ABI = [{ type: "function", name: "uiMultiplier", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }] as const;

/**
 * Assets whose Morpho market uses the custom oracle that applies `uiMultiplier` on top of the feed
 * (docs/robinhood-assets.json: morphoMarket.oracleType "custom ..."; a test keeps this list equal to it).
 */
export const DOUBLE_MULTIPLIER_MARKETS: readonly string[] = ["SPCX", "GOOGL", "AAPL"];

export const hasDoubleMultiplier = (symbol: string) => DOUBLE_MULTIPLIER_MARKETS.includes(symbol);

/**
 * Margin used while a token's `uiMultiplier()` could not be read: the deploy script refuses any market
 * oracle more than 0.5% off the feed (MAX_ORACLE_GAP_BPS), so the gap is at most that.
 */
export const FALLBACK_MULTIPLIER_WAD = WAD + WAD / 200n;

/**
 * The multiplier to divide by for `symbol`'s market: 1e18 (no change) for an unaffected market; for an
 * affected one the token's own value, never below 1e18 (a margin only ever lowers the number shown), or
 * FALLBACK_MULTIPLIER_WAD when it is unknown or not a sensible value (above 2.0).
 */
export function healthDivisor(symbol: string, uiMultiplier: bigint | undefined): bigint {
  if (!hasDoubleMultiplier(symbol)) return WAD;
  if (uiMultiplier === undefined || uiMultiplier <= 0n || uiMultiplier > 2n * WAD) return FALLBACK_MULTIPLIER_WAD;
  return uiMultiplier < WAD ? WAD : uiMultiplier;
}

/** The adapter's healthFactor with no debt (type(uint256).max): kept as it is. */
const NO_DEBT = (1n << 256n) - 1n;

/** A WAD health factor or a USDG amount from the adapter, divided by the multiplier (rounded down). */
export function withMargin<T extends bigint | undefined>(value: T, divisor: bigint): T {
  if (value === undefined || divisor === WAD || value === NO_DEBT) return value;
  return ((value * WAD) / divisor) as T;
}

/** The adapter's health factor and liquidation limit with the D-C-10 margin applied for `symbol`. */
export function adapterLoanView<H extends bigint | undefined>(symbol: string, uiMultiplier: bigint | undefined, health: H, maxDebt: bigint): { health: H; maxDebt: bigint } {
  const d = healthDivisor(symbol, uiMultiplier);
  return { health: withMargin(health, d), maxDebt: withMargin(maxDebt, d) };
}
