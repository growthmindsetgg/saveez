import { ASSETS, type Address } from "../contracts.ts";
import type { BuildContext, PositionLike } from "./buildCalls.ts";

/**
 * Test fixtures for the chat builder tests. Made-up balances and made-up prices; the real Robinhood
 * Chain asset list (lib/contracts.ts ASSETS, 18-decimal tokens) and the test deployment's placeholder
 * SaveEZ contract addresses (lib/deployments/robinhood.test.json, loaded by lib/test-env.ts).
 */

export const ME = "0x1111111111111111111111111111111111111111" as Address;
export const VAULT = "0x2222222222222222222222222222222222222222" as Address;
export const ATTACKER = "0x9999999999999999999999999999999999999999" as Address;
/** A cash (USDG, 6 decimals) amount. */
export const usd = (n: number) => BigInt(Math.round(n * 1e6));
export const tokens = (n: number, decimals: number) => BigInt(Math.round(n * 1e6)) * 10n ** BigInt(decimals - 6);
/** Every Robinhood stock and ETF token has 18 decimals. */
export const DEC = 18;
/** A whole-token amount of a Robinhood token (18 decimals). */
export const shares = (n: number) => tokens(n, DEC);

/** A feed price (8 decimals) for a dollar amount. */
export const price = (dollars: number) => BigInt(Math.round(dollars * 100)) * 1_000_000n;
/**
 * Made-up test prices (Chainlink 8 decimals). Real assets have no fixed price, so tests pass their
 * own: NVIDIA 190, Apple 357, Tesla 381, SPY 680, everything else 100.
 */
export const TEST_PRICES: Record<string, bigint> = { NVDA: price(190), AAPL: price(357), TSLA: price(381), SPY: price(680) };
export const priceOf = (symbol: string) => TEST_PRICES[symbol] ?? price(100);

/** One position per deployed asset at its made-up test price, nothing held unless `overrides` says so. */
export function positions(overrides: Record<string, Partial<PositionLike>> = {}): PositionLike[] {
  return ASSETS.map((asset) => ({
    asset,
    price: priceOf(asset.symbol),
    idle: 0n,
    wallet: 0n,
    collateral: 0n,
    debt: 0n,
    fee: 0n,
    liquidity: asset.borrowable ? usd(100_000) : undefined,
    transfersPaused: false,
    recurring: undefined,
    ...overrides[asset.symbol],
  }));
}

export function ctx(over: Partial<BuildContext> = {}): BuildContext {
  return {
    me: ME,
    vault: VAULT,
    predictedVault: VAULT,
    positions: positions(),
    borrowCapBps: 5000n,
    walletUsdc: usd(1000),
    routerAllowance: 0n,
    vaultUsdcAllowance: 0n,
    assetAllowance: { toVault: 0n },
    nowSec: 1_800_000_000,
    ...over,
    // A 0.3% pool fee unless a test says otherwise (PriceGuard.poolFeeOf, audit C-01).
    quotes: { poolFee: 3000, ...(over.quotes ?? {}) },
  };
}

/** Every address that appears in a call's arguments, lowercased. */
export function addressArgs(args: readonly unknown[] | undefined): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v)) out.push(v.toLowerCase());
    else if (Array.isArray(v)) v.forEach(walk);
  };
  walk(args ?? []);
  return out;
}
