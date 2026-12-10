import { isAddress } from "viem";
import { cached, mapLimit, type CacheValidator } from "./cache.ts";
import { validAggregate, validHoodscan, validMarketList, validQuotes } from "./cache-schemas.ts";
import { fetchHoodscan, hoodscanEntry, HOODSCAN_MAX_AGE_MS, HOODSCAN_NAME, type HoodscanSnapshot } from "./hoodscan.ts";
import { buildUniverse, fetchRegistry, normaliseTicker, pinnedByAddress, pinnedBySymbol, ROBINHOOD, validRegistryCache, type FetchLike } from "./issuers.ts";
import { appCanBuild, quotePoolsOnchain, readFeedsOnchain, simulateOnchain, type Simulator } from "./onchain.ts";
import { cleanSizes } from "./sizes.ts";
import { AGGREGATE_TTL_MS, COMPARE_SHOWN_MAX_AGE_MS, compareVenueTtlMs, FAST_QUOTE_TTL_MS, LIST_TTL_MS } from "./ttl.ts";
import { feedsOf, priceProviders, readRounds, reference247For, referenceFor, type FeedReader } from "./prices.ts";
import {
  approveStep,
  bestQuote,
  CHAIN_ID,
  COMPARE_VENUES,
  poolQuotes,
  effPrice,
  GUARD_MAX_AGE_HOURS,
  kyberBuild,
  paraswapBuild,
  planMinOut,
  publicQuote,
  quoteAll,
  RouterCheckError,
  USDG_DECIMALS,
  type BuiltSwap,
  type InternalQuote,
  type PoolQuoter,
  type RouterEnv,
} from "./routers.ts";
import {
  AggregatorError,
  BUILDABLE_ROUTERS,
  type BuyParams,
  type BuyTx,
  type DexMarket,
  type Impact,
  type Liquidity,
  type MarketList,
  type MarketSummary,
  type ProviderStatus,
  type RefPrice,
  type RobinhoodToken,
  type RouterQuote,
  type Simulation,
  type SizeQuotes,
  type StockAggregate,
} from "./types.ts";

export * from "./types.ts";
export { USDG, KYBER_ROUTER, PARASWAP_AUGUSTUS, CHAIN_ID } from "./routers.ts";
export { ROBINHOOD, explorerToken, normaliseTicker, pinnedByAddress, pinnedBySymbol } from "./issuers.ts";

/**
 * Robinhood Chain market aggregation for Robinhood stock and ETF tokens. Server only.
 * (1) Venues: best USDG route across KyberSwap (primary, buildable), Velora (fallback, buildable),
 *     OpenOcean, LI.FI and Relay (compare only), 0x and 1inch (compare only, need keys) and the
 *     pinned direct Uniswap v3/v4 pools (compare only, quoted on-chain).
 * (2) Market data: Chainlink feed price (the reference), DEX price, liquidity, 24h volume, holders
 *     (HoodScan's public API, display only), 1k/10k price impact and freshness.
 * Public market data is cached 10 seconds to 5 minutes (ttl.ts). A buy never touches a cache: it uses the
 * pinned allowlist, a fresh on-chain reference and fresh routes, decodes the built transaction and
 * must pass a simulation before any step is returned.
 */

type Env = RouterEnv;

export type Deps = {
  fetch: FetchLike;
  readFeeds: FeedReader | null;
  quotePools: PoolQuoter | null;
  simulate: Simulator | null;
  env: Env;
  now: () => Date;
  /** Buys are built only when the app runs on Robinhood Chain with USDG as its cash token. */
  allowBuild: boolean;
  /** Set false in tests so every call starts clean. */
  useCache: boolean;
};

function liveDeps(): Deps {
  return {
    fetch: (url, init) => fetch(url, { cache: "no-store", ...init }),
    readFeeds: readFeedsOnchain,
    quotePools: quotePoolsOnchain,
    simulate: simulateOnchain,
    env: process.env as Env,
    now: () => new Date(),
    allowBuild: appCanBuild(),
    useCache: true,
  };
}

/**
 * What a test gets for every dependency it does not set: no network at all. fetch throws, chain
 * readers are absent, builds are off, nothing is cached. A test that forgets a fake fails loudly
 * instead of quietly reaching a live API.
 */
function offlineDeps(): Deps {
  return {
    fetch: async (url) => {
      throw new Error(`network disabled in tests: ${String(url).slice(0, 60)}`);
    },
    readFeeds: null,
    quotePools: null,
    simulate: null,
    env: {},
    now: () => new Date(),
    allowBuild: false,
    useCache: false,
  };
}

let deps: Deps = liveDeps();
/** Test hook: replace network access with recorded fixtures. Unset dependencies are offline. */
export function _setDeps(d: Partial<Deps>) {
  deps = { ...offlineDeps(), ...d };
}
export function _resetDeps() {
  deps = liveDeps();
}

/** Cached public data. Every value shared through Redis is schema-checked when read back (D-W-08). */
const memo = <T>(key: string, ttlMs: number, load: () => Promise<T>, validate: CacheValidator<T>) => (deps.useCache ? cached(key, ttlMs, load, Date.now, validate) : load());

// Sizes are snapped to a fixed ladder before any cache key or venue call (A-04): see sizes.ts.
export { DEFAULT_SIZES_USD, SIZE_LADDER_USD, cleanSizes, snapSize } from "./sizes.ts";
export const MIN_BUY_USDG = 1;
export const MAX_BUY_USDG = 50_000;
/** The list prices every buyable token at this size. */
export const LIST_SIZE_USD = 1000;

/* ---------------------------------------------------------------------------------------------
   Universe and market data
--------------------------------------------------------------------------------------------- */

/** Pinned tokens plus compare-only rows from the live registry. Display only: never used to build a buy (A-07). */
async function universe(): Promise<RobinhoodToken[]> {
  const live = await memo("registry", 60 * 60_000, async () => {
    try {
      return await fetchRegistry(deps.fetch);
    } catch {
      return [];
    }
  }, validRegistryCache);
  return buildUniverse(live);
}

/** One HoodScan list call, cached 5 minutes (HoodScan asks clients to cache). Null when unavailable. */
async function hoodscan(): Promise<{ snap: HoodscanSnapshot | null }> {
  return memo("hoodscan", 5 * 60_000, async () => {
    try {
      return { snap: await fetchHoodscan(deps.fetch) };
    } catch {
      return { snap: null };
    }
  }, validHoodscan);
}

function dexFor(token: RobinhoodToken, snap: HoodscanSnapshot | null, now: Date): DexMarket | null {
  const live = snap && now.getTime() - snap.ts <= HOODSCAN_MAX_AGE_MS && snap.ts <= now.getTime() + 5 * 60_000 ? hoodscanEntry(snap, token.address) : null;
  if (live) return { ...live, updatedAt: new Date(snap!.ts).toISOString(), source: "hoodscan", sourceName: HOODSCAN_NAME };
  const s = token.snapshot;
  if (s.liquidityUsd === null && s.volume24hUsd === null && s.holders === null) return null;
  return { priceUsd: null, liquidityUsd: s.liquidityUsd, volume24hUsd: s.volume24hUsd, change24hPct: null, holders: s.holders, pools: null, updatedAt: s.asOf, source: "snapshot", sourceName: "SaveEZ asset list snapshot" };
}

/* ---------------------------------------------------------------------------------------------
   Quotes
--------------------------------------------------------------------------------------------- */

const usdgUnits = (usd: number) => BigInt(Math.round(usd * 10 ** USDG_DECIMALS));

/**
 * Display quotes for one token and size. The venues SaveEZ builds through (KyberSwap, Velora) and the
 * pinned pools are cached FAST_QUOTE_TTL_MS; each compare-only venue is cached on its own for as long
 * as its rate limit needs (ttl.ts). The list and the detail page share the same keys.
 */
async function quotesFor(token: RobinhoodToken, sizeUsd: number, buildableOnly: boolean): Promise<RouterQuote[]> {
  const q = { token: token.address, decimals: token.decimals, usdgIn: usdgUnits(sizeUsd) };
  const at = `${token.address.toLowerCase()}:${sizeUsd}`;
  const build = memo(`qb:${at}`, FAST_QUOTE_TTL_MS, async () => (await quoteAll(q, deps.fetch, deps.env, { buildableOnly: true })).map(publicQuote), validQuotes);
  if (buildableOnly) return build;
  const compare = COMPARE_VENUES.map(async (v) => {
    const [quote] = await memo(`qv:${v.id}:${at}`, compareVenueTtlMs(v.id, deps.env), async () => [{ ...publicQuote(await v.quote(q, deps.fetch, deps.env)), quotedAt: new Date(Date.now()).toISOString() }], validQuotes);
    return shownCompareQuote(quote, Date.now());
  });
  const pools = memo(`qp:${at}`, FAST_QUOTE_TTL_MS, async () => (await poolQuotes(q, token, deps.quotePools)).map(publicQuote), validQuotes);
  return (await Promise.all([build, ...compare, pools])).flat();
}

/**
 * A compare-only quote kept longer than COMPARE_SHOWN_MAX_AGE_MS (because the venue's free rate limit
 * allows only a few calls, ttl.ts) is not shown as a price next to live ones, and never ranks as the
 * best: it reads "Rate limited" until the venue is asked again. `quotedAt` never leaves the server.
 */
export function shownCompareQuote(quote: RouterQuote, nowMs: number): RouterQuote {
  const { quotedAt, ...rest } = quote;
  const t = quotedAt ? Date.parse(quotedAt) : Number.NaN;
  if (!rest.ok || (Number.isFinite(t) && nowMs - t <= COMPARE_SHOWN_MAX_AGE_MS)) return rest;
  return { router: rest.router, routerName: rest.routerName, kind: rest.kind, ok: false, reason: "Rate limited", usdgIn: rest.usdgIn, buildable: rest.buildable };
}

export function liquidityOf(impact1k: number | null, slippagePct: number | null, anyQuote: boolean, hasPools: boolean): Liquidity {
  const x = impact1k ?? slippagePct;
  if (!anyQuote && !hasPools) return "none";
  if (x === null) return "unknown";
  if (x <= 0.003) return "deep";
  if (x <= 0.01) return "ok";
  return "thin";
}

function slippageOf(sizes: SizeQuotes[]): number | null {
  if (sizes.length < 2) return null;
  const small = sizes[0].best?.effPrice;
  const large = sizes[sizes.length - 1].best?.effPrice;
  if (!small || !large) return null;
  return large / small - 1;
}

const ratio = (price: number | null | undefined, base: number | null | undefined) => (price && base && Number.isFinite(price) && base > 0 ? price / base - 1 : null);

/** Price impact of a size against the DEX price: live when quoted, else the recorded snapshot. */
function impactAt(token: RobinhoodToken, sizes: SizeQuotes[], sizeUsd: 1000 | 10000): Impact {
  const live = sizes.find((s) => s.sizeUsd === sizeUsd)?.impactPct;
  if (typeof live === "number") return { pct: live, source: "live" };
  const snap = sizeUsd === 1000 ? token.snapshot.q1k : token.snapshot.q10k;
  return snap ? { pct: snap.impactPct / 100, source: "snapshot" } : null;
}

/** A buyable token without a usable reference right now is compare only here too (A-01). */
function withBuyability(token: RobinhoodToken, reference: RefPrice | null): RobinhoodToken {
  if (!token.buyable) return token;
  if (reference && reference.freshness.ageHours <= GUARD_MAX_AGE_HOURS) return token;
  return { ...token, buyable: false, note: "Compare only right now: there is no recent Chainlink reference price to check a buy against." };
}

function routerProviders(env: Env, poolsOn: boolean): ProviderStatus[] {
  return [
    { id: "kyberswap", name: "KyberSwap", kind: "route", state: "live", note: "Primary route. SaveEZ can build buys through it." },
    { id: "paraswap", name: "Velora (ParaSwap)", kind: "route", state: "live", note: "Fallback route. SaveEZ can build buys through it." },
    { id: "openocean", name: "OpenOcean", kind: "route", state: "live", note: "Compare only." },
    { id: "lifi", name: "LI.FI", kind: "route", state: "live", note: "Compare only. Adds a 0.25% fee." },
    { id: "relay", name: "Relay", kind: "route", state: "live", note: "Compare only. Its relayer fee is in the price." },
    { id: "0x", name: "0x", kind: "route", state: env.ZEROX_API_KEY ? "live" : "needs-key", note: "Compare only." },
    { id: "1inch", name: "1inch", kind: "route", state: env.ONEINCH_API_KEY ? "live" : "needs-key", note: "Compare only." },
    { id: "uniswap", name: "Uniswap v3 and v4 pools", kind: "route", state: poolsOn ? "live" : "off", note: "Compare only. The pinned pool for each token, quoted on-chain." },
  ];
}

/* ---------------------------------------------------------------------------------------------
   One stock: every venue side by side
--------------------------------------------------------------------------------------------- */

/** One Robinhood token priced across every venue at each size, with its reference and market data. */
export async function getStockAggregate(ticker: string, sizesUsd?: number[]): Promise<StockAggregate> {
  const t = normaliseTicker(ticker);
  if (!t) throw new AggregatorError("bad-ticker", "That is not a ticker. Use letters like AAPL.", 400);
  const sizes = cleanSizes(sizesUsd);
  return memo(`agg:${t}:${sizes.join(",")}`, AGGREGATE_TTL_MS, async () => {
    const listed = pinnedBySymbol(t) ?? (await universe()).find((x) => x.ticker === t);
    if (!listed) throw new AggregatorError("unknown-ticker", `No Robinhood token for ${t} on ${ROBINHOOD.name}.`, 404);
    const now = deps.now();
    const [{ rounds, ok: feedsOk }, { snap }] = await Promise.all([readRounds(feedsOf([listed], true), deps.readFeeds), hoodscan()]);
    const reference = referenceFor(listed, rounds, now);
    const reference247 = reference247For(listed, rounds, now);
    const token = withBuyability(listed, reference);
    const dex = dexFor(token, snap, now);

    const perSize: SizeQuotes[] = await mapLimit(sizes, 2, async (sizeUsd) => {
      const quotes = await quotesFor(token, sizeUsd, false);
      const best = bestQuote(quotes);
      const bestBuildable = token.buyable ? bestQuote(quotes, { buildableOnly: true }) : null;
      return { sizeUsd, quotes, best, bestBuildable, premiumPct: ratio(best?.effPrice, reference?.price), impactPct: ratio(best?.effPrice, dex?.priceUsd) };
    });
    const slippagePct = slippageOf(perSize);
    const impact = { at1k: impactAt(token, perSize, 1000), at10k: impactAt(token, perSize, 10000) };
    const first = perSize[0];
    const bb = first?.bestBuildable;
    const ba = first?.best;

    const sources = new Set<string>();
    if (reference) sources.add(`Reference: ${reference.source}`);
    if (dex) sources.add(dex.source === "hoodscan" ? "Market data: HoodScan public API" : `Market data: SaveEZ asset list snapshot (${ROBINHOOD.asOf.slice(0, 10)})`);
    for (const s of perSize) if (s.best) sources.add(`Route: ${s.best.routerName}`);
    sources.add("Tokens: Robinhood token registry (pinned copy)");

    return {
      ticker: token.ticker,
      name: token.name,
      kind: token.kind,
      chainId: CHAIN_ID,
      chainName: ROBINHOOD.name,
      token,
      sizesUsd: sizes,
      sizes: perSize,
      reference,
      reference247,
      dex,
      impact,
      slippagePct,
      liquidity: liquidityOf(impact.at1k?.pct ?? null, slippagePct, perSize.some((s) => s.best), !!(token.pools.v3 || token.pools.v4 || dex?.pools)),
      best: bb?.effPrice ? { router: bb.router, routerName: bb.routerName, effPrice: bb.effPrice, premiumPct: ratio(bb.effPrice, reference?.price), sizeUsd: first.sizeUsd } : null,
      bestAny: ba?.effPrice ? { router: ba.router, routerName: ba.routerName, effPrice: ba.effPrice, premiumPct: ratio(ba.effPrice, reference?.price), sizeUsd: first.sizeUsd, buildable: ba.buildable && token.buyable } : null,
      venues: first ? first.quotes.filter((q) => q.ok).length : 0,
      providers: [...priceProviders(feedsOk, dex?.source === "hoodscan"), ...routerProviders(deps.env, !!deps.quotePools)],
      sources: [...sources],
      updatedAt: now.toISOString(),
    };
  }, validAggregate);
}

/* ---------------------------------------------------------------------------------------------
   Market list
--------------------------------------------------------------------------------------------- */

/**
 * Every Robinhood stock and ETF token. One feeds multicall, one cached HoodScan call, and venue
 * quotes (KyberSwap and Velora at 1,000 USDG) only for the buy allowlist; every other token shows
 * its reference, market data and recorded price impact, and is priced across venues on its page.
 */
export async function marketList(): Promise<MarketList> {
  return memo("markets", LIST_TTL_MS, async () => {
    const all = await universe();
    const now = deps.now();
    const [{ rounds }, { snap }] = await Promise.all([readRounds(feedsOf(all), deps.readFeeds), hoodscan()]);
    const priced = new Map<string, RouterQuote[]>();
    await mapLimit(
      all.filter((t) => t.buyable),
      4,
      async (t) => {
        priced.set(t.address.toLowerCase(), await quotesFor(t, LIST_SIZE_USD, true).catch(() => [] as RouterQuote[]));
      },
    );

    const markets: MarketSummary[] = all.map((listed) => {
      const reference = referenceFor(listed, rounds, now);
      const token = withBuyability(listed, reference);
      const dex = dexFor(token, snap, now);
      const quotes = priced.get(token.address.toLowerCase());
      const best = quotes ? bestQuote(quotes, { buildableOnly: true }) : null;
      const liveImpact = ratio(best?.effPrice, dex?.priceUsd);
      const snap1k = token.snapshot.q1k;
      const impact1k: Impact = liveImpact !== null ? { pct: liveImpact, source: "live" } : snap1k ? { pct: snap1k.impactPct / 100, source: "snapshot" } : null;
      const pinnedPools = (token.pools.v3 ? 1 : 0) + (token.pools.v4 ? 1 : 0);
      const poolCount = dex?.pools ?? (pinnedPools || null);
      return {
        ticker: token.ticker,
        name: token.name,
        kind: token.kind,
        tier: token.tier,
        buyable: token.buyable,
        address: token.address,
        issuers: [{ issuer: "robinhood", issuerName: "Robinhood", symbol: token.symbol, status: "live" }],
        quoted: !!quotes,
        best: best?.effPrice ? { router: best.router, routerName: best.routerName, effPrice: best.effPrice, sizeUsd: LIST_SIZE_USD } : null,
        reference,
        premiumPct: ratio(best?.effPrice ?? dex?.priceUsd, reference?.price),
        dexPrice: dex?.priceUsd ?? null,
        change24hPct: dex?.change24hPct ?? null,
        liquidityUsd: dex?.liquidityUsd ?? null,
        volume24hUsd: dex?.volume24hUsd ?? null,
        holders: dex?.holders ?? null,
        impact1k,
        venues: poolCount ? { count: poolCount, basis: "dex-pools" } : null,
        liquidity: liquidityOf(impact1k?.pct ?? null, null, !!best, poolCount !== null),
        borrowUsable: token.borrowUsable,
      };
    });
    // Most liquid first, unknowns last.
    markets.sort((a, b) => (b.liquidityUsd ?? -1) - (a.liquidityUsd ?? -1) || a.ticker.localeCompare(b.ticker));
    const live = !!snap && now.getTime() - snap.ts <= HOODSCAN_MAX_AGE_MS;
    const marketData = live
      ? { source: "hoodscan" as const, sourceName: HOODSCAN_NAME, updatedAt: new Date(snap!.ts).toISOString() }
      : { source: "snapshot" as const, sourceName: "SaveEZ asset list snapshot", updatedAt: ROBINHOOD.asOf };
    const sources = [
      "Reference: Chainlink feeds on Robinhood Chain",
      live ? "Market data: HoodScan public API" : `Market data: SaveEZ asset list snapshot (${ROBINHOOD.asOf.slice(0, 10)})`,
      "Routes: KyberSwap, Velora",
      "Tokens: Robinhood token registry (pinned copy)",
    ];
    return { markets, marketData, sources };
  }, validMarketList);
}

/** Every market row (agent tools and markdown use this shape). */
export async function listMarkets(): Promise<MarketSummary[]> {
  return (await marketList()).markets;
}

/** Small search for the agent API and the search box: exact ticker first, then prefix, then name. */
export async function searchMarkets(query: string, limit = 10): Promise<MarketSummary[]> {
  const q = query.trim().toLowerCase().slice(0, 40);
  if (!q) return [];
  const t = normaliseTicker(query)?.toLowerCase();
  const rank = (m: MarketSummary) => {
    const tk = m.ticker.toLowerCase();
    if (tk === q || tk === t) return 0;
    if (tk.startsWith(q)) return 1;
    if (m.name.toLowerCase().includes(q)) return 2;
    return -1;
  };
  return (await listMarkets())
    .map((m) => ({ m, r: rank(m) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || Number(b.m.buyable) - Number(a.m.buyable) || (b.m.liquidityUsd ?? -1) - (a.m.liquidityUsd ?? -1) || a.m.ticker.localeCompare(b.m.ticker))
    .slice(0, Math.max(1, Math.min(50, limit)))
    .map((x) => x.m);
}

/* ---------------------------------------------------------------------------------------------
   Best-price buy: unsigned approve + swap
--------------------------------------------------------------------------------------------- */

export function parseUsdgAmount(s: string): bigint {
  const v = s.trim();
  if (!/^\d{1,9}(\.\d{1,6})?$/.test(v)) throw new AggregatorError("bad-amount", "Enter a USDG amount like 100 or 25.50.", 400);
  const [whole, frac = ""] = v.split(".");
  const units = BigInt(whole) * 10n ** BigInt(USDG_DECIMALS) + BigInt(frac.padEnd(USDG_DECIMALS, "0"));
  if (units < BigInt(MIN_BUY_USDG) * 10n ** 6n) throw new AggregatorError("bad-amount", `The smallest buy is ${MIN_BUY_USDG} USDG.`, 400);
  if (units > BigInt(MAX_BUY_USDG) * 10n ** 6n) throw new AggregatorError("bad-amount", `The largest buy here is ${MAX_BUY_USDG.toLocaleString("en-US")} USDG.`, 400);
  return units;
}

const NOT_ALLOWLISTED = "SaveEZ only builds buys for Robinhood tokens with a Chainlink reference price and enough liquidity. You can still compare prices.";

/**
 * Builds the unsigned steps to buy the PINNED, allowlisted Robinhood token for `ticker` (or the given
 * `token`) with exactly `usdgAmount` USDG: an exact-amount approval to the pinned router and the swap,
 * with the output sent to `recipient`. The caller decides the recipient (the API route only allows
 * the sender's own vault or the sender). Refused without a Chainlink reference (A-01) and unless the
 * simulation passes (A-02). Never reads the cached universe or the live registry (A-07). Nothing is
 * signed or sent.
 */
export async function buildBestBuyTx(params: BuyParams): Promise<BuyTx> {
  if (!deps.allowBuild) throw new AggregatorError("wrong-network", `Buying here needs SaveEZ on ${ROBINHOOD.name} with USDG.`, 409);
  if (!isAddress(params.sender, { strict: false }) || !isAddress(params.recipient, { strict: false })) {
    throw new AggregatorError("bad-address", "Sender and recipient must be wallet addresses.", 400);
  }
  const usdgIn = parseUsdgAmount(params.usdgAmount);
  // A chosen route must be one SaveEZ builds and checks itself. Compare-only venues never get here.
  const chosen = params.router;
  if (chosen !== undefined && !(BUILDABLE_ROUTERS as readonly unknown[]).includes(chosen)) {
    throw new AggregatorError("bad-router", "SaveEZ only builds buys through KyberSwap or Velora. Pick one of those routes.", 400);
  }
  // The token comes only from the pinned allowlist in the repo, never from the live or cached list.
  let token: RobinhoodToken | undefined;
  if (params.token) {
    token = typeof params.token === "string" ? pinnedByAddress(params.token) : undefined;
    if (!token || !token.buyable) throw new AggregatorError("not-allowlisted", NOT_ALLOWLISTED, 400);
    if (params.ticker && normaliseTicker(params.ticker) !== token.ticker) throw new AggregatorError("bad-token", "That token is not this stock.", 400);
  } else {
    const t = params.ticker ? normaliseTicker(params.ticker) : null;
    if (!t) throw new AggregatorError("bad-ticker", "Pick a stock first.", 400);
    token = pinnedBySymbol(t);
    if (!token) throw new AggregatorError("unknown-ticker", `No Robinhood token for ${t} on ${ROBINHOOD.name}.`, 404);
    if (!token.buyable) throw new AggregatorError("not-allowlisted", NOT_ALLOWLISTED, 404);
  }

  // Fresh quotes, never cached: the transaction is built from these.
  const raw = await quoteAll({ token: token.address, decimals: token.decimals, usdgIn }, deps.fetch, deps.env, { buildableOnly: true });
  // With a chosen route, only that router's quote is used: never a silent switch to another route.
  const quotes = raw.filter((q): q is InternalQuote & { amountOut: string } => q.ok && q.buildable && !!q.amountOut && (chosen === undefined || q.router === chosen));
  if (!quotes.length && chosen !== undefined) {
    const named = raw.find((q) => q.router === chosen);
    // Reasons are SaveEZ's own fixed strings (routers.ts never passes venue text on).
    throw new AggregatorError("route-unavailable", `${named?.routerName ?? "That route"} has no route for this buy right now${named?.reason ? ` (${named.reason})` : ""}. Pick another route or try again in a minute.`, 502);
  }
  if (!quotes.length) {
    // Reasons are SaveEZ's own fixed strings (routers.ts never passes venue text on).
    const why = raw.map((q) => q.reason).filter(Boolean)[0];
    throw new AggregatorError("no-route", `No route found for this buy right now${why ? ` (${why})` : ""}. Try again in a minute.`, 502);
  }
  quotes.sort((a, b) => (BigInt(b.amountOut) > BigInt(a.amountOut) ? 1 : BigInt(b.amountOut) < BigInt(a.amountOut) ? -1 : 0));
  const now = deps.now();
  // The reference for a buy is the token's verified standard Chainlink feed only (A-01).
  const { rounds } = await readRounds(feedsOf([token]), deps.readFeeds);
  const reference = referenceFor(token, rounds, now);
  const best = quotes[0];
  const plan = planMinOut({ usdgIn, quoteOut: BigInt(best.amountOut), decimals: token.decimals, reference, slippageBps: params.slippageBps });

  const build = { token: token.address, decimals: token.decimals, usdgIn, minOut: plan.minOut, sender: params.sender, recipient: params.recipient };
  const failures: string[] = [];
  let built: { swap: BuiltSwap; quote: InternalQuote & { amountOut: string } } | null = null;
  for (const q of quotes) {
    const out = BigInt(q.amountOut);
    if (out < plan.minOut) continue;
    try {
      const b = { ...build, quoteOut: out };
      const swap = q.router === "kyberswap" ? await kyberBuild(q.route, out, b, deps.fetch, deps.env) : await paraswapBuild(q.route, b, deps.fetch);
      built = { swap, quote: q };
      break;
    } catch (e) {
      failures.push(`${q.routerName}: ${e instanceof RouterCheckError ? e.message : "the answer could not be used"}`);
    }
  }
  if (!built && chosen !== undefined) {
    throw new AggregatorError("route-unavailable", `The swap through ${quotes[0].routerName} could not be built safely. Pick another route or try again in a minute. ${failures.join("; ")}`.trim(), 502);
  }
  if (!built) throw new AggregatorError("build-failed", `The swap could not be built safely. ${failures.join("; ")}`.trim(), 502);

  const approve = approveStep(built.swap.spender, usdgIn);
  const steps = [
    { ...approve, description: `Allow ${built.quote.routerName} to use exactly ${formatUsdg(usdgIn)} USDG` },
    { to: built.swap.to, data: built.swap.data, value: "0", description: `Buy ${token.symbol} with ${formatUsdg(usdgIn)} USDG via ${built.quote.routerName}` },
  ];
  // The simulation is REQUIRED (A-02): without a passing one, no steps are returned.
  const unavailable = () => new AggregatorError("simulation-unavailable", "SaveEZ could not simulate this buy, so it is not offered. Try again in a minute.", 503);
  if (!deps.simulate) throw unavailable();
  let simulation: Simulation;
  try {
    simulation = await deps.simulate({ sender: params.sender, recipient: params.recipient, token: token.address, minOut: plan.minOut, steps: steps.map((s) => ({ to: s.to, data: s.data })) });
  } catch {
    throw unavailable();
  }
  if (simulation.ok === null) throw unavailable();
  if (simulation.ok !== true) {
    throw new AggregatorError("simulation-failed", simulation.reason ?? `The buy failed in simulation, so it is not offered. Check that your wallet holds enough USDG on ${ROBINHOOD.name}.`, 409);
  }

  const amountOut = BigInt(built.quote.amountOut);
  const price = effPrice(usdgIn, amountOut, token.decimals);
  return {
    steps,
    quote: { usdgIn: usdgIn.toString(), amountOut: amountOut.toString(), effPrice: price, premiumPct: reference ? price / reference.price - 1 : null, reference },
    router: built.quote.router,
    routerName: built.quote.routerName,
    minOut: plan.minOut.toString(),
    minOutBasis: plan.basis,
    token: { address: token.address, symbol: token.symbol, decimals: token.decimals, ticker: token.ticker, name: token.name },
    recipient: params.recipient,
    sender: params.sender,
    chainId: CHAIN_ID,
    expiresAt: new Date(now.getTime() + 60_000).toISOString(),
    simulation,
    fees: { saveez: "0", router: built.quote.feeNote ?? "Pool fees are in the price." },
    sources: [...(reference ? [`Reference: ${reference.source}`] : []), `Route: ${built.quote.routerName}`],
  };
}

function formatUsdg(units: bigint) {
  const whole = units / 1_000_000n;
  const frac = (units % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac.length < 2 ? frac.padEnd(2, "0") : frac}` : whole.toString();
}

