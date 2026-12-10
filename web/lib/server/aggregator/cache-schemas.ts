import { z } from "zod";
import type { HoodscanSnapshot } from "./hoodscan.ts";
import type { MarketList, RouterQuote, StockAggregate } from "./types.ts";

/**
 * Schemas for values read back from the shared Redis cache (audit D-W-08). Redis may be shared
 * with another deployment, so nothing read from it is trusted as is: a value that does not match its
 * schema is dropped and loaded fresh. Unknown keys are stripped. Display data only: buys never read
 * the cache.
 */

const ADDRESS = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const HEX = z.string().regex(/^0x[0-9a-fA-F]*$/).max(200);
/** Text shown to people and agents: bounded, with no control or invisible formatting (bidi) characters. */
const TEXT = z.string().max(400).regex(/^[^\p{Cc}\p{Cf}]*$/u);
const NUM = z.number().finite();
const UNITS = z.string().regex(/^\d{1,78}$/);
const ISO = z.string().max(40);

const Freshness = z.object({ marketOpen: z.boolean(), stale: z.boolean(), fresh: z.boolean(), ageHours: NUM, label: TEXT });
const RefPrice = z.object({ price: NUM.positive(), updatedAt: ISO, sourceId: z.enum(["chainlink", "chainlink-247"]), source: TEXT, feed: ADDRESS, freshness: Freshness });
const RouterId = z.enum(["kyberswap", "paraswap", "openocean", "lifi", "relay", "0x", "1inch", "uniswap-v3", "uniswap-v4"]);
const Quote = z.object({
  router: RouterId,
  routerName: TEXT,
  kind: z.enum(["aggregator", "pool"]),
  ok: z.boolean(),
  reason: TEXT.optional(),
  usdgIn: UNITS,
  amountOut: UNITS.optional(),
  effPrice: NUM.optional(),
  buildable: z.boolean(),
  feeNote: TEXT.optional(),
  gasUsd: NUM.min(0).max(50).optional(),
  quotedAt: ISO.optional(),
});
const Liquidity = z.enum(["deep", "ok", "thin", "none", "unknown"]);
const Impact = z.object({ pct: NUM, source: z.enum(["live", "snapshot"]) }).nullable();
const SnapshotQuote = z.object({ tokensOut: NUM, price: NUM, impactPct: NUM }).nullable();
const Token = z.object({
  ticker: z.string().regex(/^[A-Z0-9.]{1,12}$/),
  symbol: z.string().regex(/^[A-Z0-9.]{1,12}$/),
  name: TEXT,
  kind: z.enum(["stock", "etf"]),
  address: ADDRESS,
  decimals: z.number().int().min(0).max(36),
  tier: z.enum(["sip", "borrow", "buy-once", "listed"]),
  buyable: z.boolean(),
  source: z.enum(["pinned", "registry"]),
  uiMultiplier: NUM.nullable(),
  feed: z.object({ address: ADDRESS, decimals: z.number().int().min(0).max(36), verified: z.boolean(), feed247: ADDRESS.optional() }).nullable(),
  pools: z.object({
    v3: z.object({ pool: ADDRESS, fee: z.number().int() }).nullable(),
    v4: z.object({ poolId: HEX, key: z.object({ currency0: ADDRESS, currency1: ADDRESS, fee: z.number().int(), tickSpacing: z.number().int(), hooks: ADDRESS }), hasHooks: z.boolean() }).nullable(),
  }),
  snapshot: z.object({ asOf: ISO, q1k: SnapshotQuote, q10k: SnapshotQuote, liquidityUsd: NUM.nullable(), volume24hUsd: NUM.nullable(), holders: NUM.nullable() }),
  borrowUsable: z.boolean(),
  note: TEXT.optional(),
});
const Dex = z
  .object({
    priceUsd: NUM.nullable(),
    liquidityUsd: NUM.nullable(),
    volume24hUsd: NUM.nullable(),
    change24hPct: NUM.nullable(),
    holders: NUM.nullable(),
    pools: NUM.nullable(),
    updatedAt: ISO,
    source: z.enum(["hoodscan", "snapshot"]),
    sourceName: TEXT,
  })
  .nullable();
const Provider = z.object({ id: TEXT, name: TEXT, kind: z.enum(["price", "route", "list", "data"]), state: z.enum(["live", "needs-key", "off", "error"]), note: TEXT.optional() });
const Best = z.object({ router: RouterId, routerName: TEXT, effPrice: NUM, premiumPct: NUM.nullable(), sizeUsd: NUM });

export const QuotesSchema = z.array(Quote).max(20);

export const StockAggregateSchema = z.object({
  ticker: z.string().regex(/^[A-Z0-9.]{1,12}$/),
  name: TEXT,
  kind: z.enum(["stock", "etf"]),
  chainId: z.number().int(),
  chainName: TEXT,
  token: Token,
  sizesUsd: z.array(NUM).max(10),
  sizes: z
    .array(z.object({ sizeUsd: NUM, quotes: QuotesSchema, best: Quote.nullable(), bestBuildable: Quote.nullable(), premiumPct: NUM.nullable(), impactPct: NUM.nullable() }))
    .max(10),
  reference: RefPrice.nullable(),
  reference247: RefPrice.nullable(),
  dex: Dex,
  impact: z.object({ at1k: Impact, at10k: Impact }),
  slippagePct: NUM.nullable(),
  liquidity: Liquidity,
  best: Best.nullable(),
  bestAny: Best.extend({ buildable: z.boolean() }).nullable(),
  venues: z.number().int().nonnegative(),
  providers: z.array(Provider).max(20),
  sources: z.array(TEXT).max(20),
  updatedAt: ISO,
});

export const MarketListSchema = z.object({
  markets: z
    .array(
      z.object({
        ticker: z.string().regex(/^[A-Z0-9.]{1,12}$/),
        name: TEXT,
        kind: z.enum(["stock", "etf"]),
        tier: z.enum(["sip", "borrow", "buy-once", "listed"]),
        buyable: z.boolean(),
        address: ADDRESS,
        issuers: z.array(z.object({ issuer: z.literal("robinhood"), issuerName: TEXT, symbol: z.string().regex(/^[A-Z0-9.]{1,12}$/), status: z.literal("live") })).max(2),
        quoted: z.boolean(),
        best: z.object({ router: RouterId, routerName: TEXT, effPrice: NUM, sizeUsd: NUM }).nullable(),
        reference: RefPrice.nullable(),
        premiumPct: NUM.nullable(),
        dexPrice: NUM.nullable(),
        change24hPct: NUM.nullable(),
        liquidityUsd: NUM.nullable(),
        volume24hUsd: NUM.nullable(),
        holders: NUM.nullable(),
        impact1k: Impact,
        venues: z.object({ count: NUM, basis: z.enum(["live-quotes", "dex-pools"]) }).nullable(),
        liquidity: Liquidity,
        borrowUsable: z.boolean(),
      }),
    )
    .max(2000),
  marketData: z.object({ source: z.enum(["hoodscan", "snapshot"]), sourceName: TEXT, updatedAt: ISO }),
  sources: z.array(TEXT).max(20),
});

const HoodscanEntrySchema = z.object({
  priceUsd: NUM.nullable(),
  liquidityUsd: NUM.nullable(),
  volume24hUsd: NUM.nullable(),
  change24hPct: NUM.nullable(),
  holders: NUM.nullable(),
  pools: NUM.nullable(),
});
export const HoodscanCacheSchema = z.object({
  snap: z.object({ ts: z.number().int().nonnegative(), byAddress: z.record(z.string().regex(/^0x[0-9a-f]{40}$/), HoodscanEntrySchema) }).nullable(),
});

/** A schema as a cache validator: the parsed value, or undefined when it does not match. */
export function validator<T>(schema: z.ZodType): (v: unknown) => T | undefined {
  return (v) => {
    const r = schema.safeParse(v);
    return r.success ? (r.data as T) : undefined;
  };
}

export const validQuotes = validator<RouterQuote[]>(QuotesSchema);
export const validAggregate = validator<StockAggregate>(StockAggregateSchema);
export const validMarketList = validator<MarketList>(MarketListSchema);
export const validHoodscan = validator<{ snap: HoodscanSnapshot | null }>(HoodscanCacheSchema);
