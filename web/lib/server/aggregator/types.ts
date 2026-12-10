/**
 * Shapes for the Robinhood Chain market aggregator (lib/server/aggregator). Everything here is JSON
 * safe: token amounts travel as decimal strings of base units, prices as plain numbers in USD.
 *
 * The aggregator always describes Robinhood Chain MAINNET (chain 4663, from robinhood-tokens.json),
 * whatever network the app runs on, because the stock tokens, Chainlink feeds, pools and routes are
 * public mainnet data. Only Robinhood stock and ETF tokens are covered; the only input token is USDG.
 */

export type Address = `0x${string}`;
export type Hex = `0x${string}`;

/**
 * Tiers from docs/robinhood-assets.json:
 * - sip: Chainlink feed (verified) and a Uniswap v3 TOKEN/USDG pool with at least $50k.
 * - borrow: sip, plus a Morpho market that reads the same feed (check `borrowUsable`).
 * - buy-once: not sip, but at least $10k of liquidity somewhere.
 * - listed: everything else (information only).
 */
export type Tier = "sip" | "borrow" | "buy-once" | "listed";
export type AssetKind = "stock" | "etf";

export type SnapshotQuote = { tokensOut: number; price: number; impactPct: number };

/** One Robinhood stock or ETF token on Robinhood Chain. */
export type RobinhoodToken = {
  /** The stock ticker, for example "AAPL". Robinhood token symbols are the plain ticker. */
  ticker: string;
  symbol: string;
  name: string;
  kind: AssetKind;
  address: Address;
  decimals: number;
  tier: Tier;
  /**
   * True only for tokens SaveEZ will build a best-price buy for (pinned allowlist): tier sip or
   * borrow, or buy-once with a verified Chainlink feed. Everything else is compare only.
   */
  buyable: boolean;
  /** "pinned": robinhood-tokens.json. "registry": seen only in the live Robinhood registry (compare only). */
  source: "pinned" | "registry";
  /** Shares of the underlying one token stands for (dividends are reinvested). Display only. */
  uiMultiplier: number | null;
  /** Chainlink feed (standard proxy, 8 decimals). Only a verified feed is ever used as a reference. */
  feed: { address: Address; decimals: number; verified: boolean; feed247?: Address } | null;
  /** The pinned direct pools (never a pool picked at run time: thousands of spam pools exist). */
  pools: {
    v3: { pool: Address; fee: number } | null;
    v4: { poolId: Hex; key: PoolKey; hasHooks: boolean } | null;
  };
  /** Recorded on-chain quotes for 1,000 and 10,000 USDG (docs/robinhood-assets.json), best of v3 and v4. */
  snapshot: { asOf: string; q1k: SnapshotQuote | null; q10k: SnapshotQuote | null; liquidityUsd: number | null; volume24hUsd: number | null; holders: number | null };
  /** A Morpho market with real money in it (at least 10k USDG supplied). */
  borrowUsable: boolean;
  note?: string;
};

export type PoolKey = { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };

export type Freshness = {
  marketOpen: boolean;
  /** True when the price is older than 26 hours or the US market is closed. */
  stale: boolean;
  /** Live: good enough to set a minimum output from (market open and updated within 2 hours, prices.ts LIVE_MAX_AGE_HOURS). */
  fresh: boolean;
  ageHours: number;
  /** Short badge text, for example "Market closed, price from Fri". */
  label: string;
};

export type RefSourceId = "chainlink" | "chainlink-247";

/** A reference price for ONE TOKEN (the feed already prices one token, multiplier included), in USD. */
export type RefPrice = {
  price: number;
  updatedAt: string;
  sourceId: RefSourceId;
  /** Attribution line, for example "Chainlink AAPL / USD feed". */
  source: string;
  feed: Address;
  freshness: Freshness;
};

/** Every venue SaveEZ asks for a price. Aggregators route across many pools; "pool" venues are one pinned pool. */
export type RouterId = "kyberswap" | "paraswap" | "openocean" | "lifi" | "relay" | "0x" | "1inch" | "uniswap-v3" | "uniswap-v4";
export type VenueKind = "aggregator" | "pool";

export type RouterQuote = {
  router: RouterId;
  routerName: string;
  kind: VenueKind;
  ok: boolean;
  /** Why there is no quote ("Needs key", "No route", ...), when ok is false. Always SaveEZ's own words. */
  reason?: string;
  /** USDG in, base units (6 decimals). */
  usdgIn: string;
  /** Tokens out, base units (18 decimals). What the buyer would receive. */
  amountOut?: string;
  /** USDG paid per whole token, computed here from the two amounts (never from a venue's USD fields). */
  effPrice?: number;
  /** True when SaveEZ can build a checked transaction through this venue (KyberSwap, Velora). Others are compare only. */
  buildable: boolean;
  /** Fee text written by SaveEZ. */
  feeNote?: string;
  /** The venue's network cost estimate for the swap, in USD, when it gives one. Display only: never used to rank or to set a minimum. */
  gasUsd?: number;
  /** Server only: when a compare-only venue was asked (index.ts shownCompareQuote). Stripped before any reply. */
  quotedAt?: string;
};

export type Liquidity = "deep" | "ok" | "thin" | "none" | "unknown";

export type SizeQuotes = {
  sizeUsd: number;
  quotes: RouterQuote[];
  /** Best price across every venue (most tokens out). */
  best: RouterQuote | null;
  /** Best price SaveEZ could actually build (KyberSwap or Velora). */
  bestBuildable: RouterQuote | null;
  /** best.effPrice / reference - 1 (0.0022 = +0.22%). */
  premiumPct: number | null;
  /** best.effPrice / DEX price - 1: what this size moves the price. */
  impactPct: number | null;
};

/** Market data for one token from HoodScan's public snapshot API (off-chain, display only). */
export type DexMarket = {
  /** DEX price per token in USD. */
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  /** 24h change in percent (0.32 = +0.32%). */
  change24hPct: number | null;
  holders: number | null;
  /** DEX pools trading this token. */
  pools: number | null;
  updatedAt: string;
  /** "hoodscan": live snapshot. "snapshot": the pinned asset list (when HoodScan is unavailable). */
  source: "hoodscan" | "snapshot";
  sourceName: string;
};

export type Impact = { pct: number; source: "live" | "snapshot" } | null;

export type ProviderStatus = {
  id: string;
  name: string;
  kind: "price" | "route" | "list" | "data";
  state: "live" | "needs-key" | "off" | "error";
  note?: string;
};

export type StockAggregate = {
  ticker: string;
  name: string;
  kind: AssetKind;
  chainId: number;
  chainName: string;
  token: RobinhoodToken;
  sizesUsd: number[];
  sizes: SizeQuotes[];
  /** Chainlink standard feed: the only reference a buy is checked against. */
  reference: RefPrice | null;
  /** Chainlink 24/7 feed where one exists (TSLA, NVDA, GOOGL, SNDK). Display only. */
  reference247: RefPrice | null;
  dex: DexMarket | null;
  /** Price impact of a 1,000 and a 10,000 USDG buy against the DEX price: live when those sizes were quoted, else the recorded snapshot. */
  impact: { at1k: Impact; at10k: Impact };
  /** Price at the largest size vs the smallest, minus one. */
  slippagePct: number | null;
  liquidity: Liquidity;
  /** Best price SaveEZ could build a buy at, at the smallest size (null when compare only). */
  best: { router: RouterId; routerName: string; effPrice: number; premiumPct: number | null; sizeUsd: number } | null;
  /** Best price across every venue at the smallest size, buildable or not. */
  bestAny: { router: RouterId; routerName: string; effPrice: number; premiumPct: number | null; sizeUsd: number; buildable: boolean } | null;
  /** Venues that returned a price at the smallest size. */
  venues: number;
  providers: ProviderStatus[];
  sources: string[];
  updatedAt: string;
};

export type MarketSummary = {
  ticker: string;
  name: string;
  kind: AssetKind;
  tier: Tier;
  buyable: boolean;
  address: Address;
  /** Kept for agent markdown: always the single issuer, Robinhood. */
  issuers: { issuer: "robinhood"; issuerName: string; symbol: string; status: "live" }[];
  /** True when this row was priced across venues in the list (the buy allowlist); others are priced on their page. */
  quoted: boolean;
  /** Best buildable price for a 1,000 USDG buy (list), when quoted. */
  best: { router: RouterId; routerName: string; effPrice: number; sizeUsd: number } | null;
  reference: RefPrice | null;
  /** best (or the DEX price when not quoted) vs the Chainlink reference. */
  premiumPct: number | null;
  dexPrice: number | null;
  change24hPct: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  holders: number | null;
  impact1k: Impact;
  /** Venues quoting it (quoted rows), else DEX pools trading it. */
  venues: { count: number; basis: "live-quotes" | "dex-pools" } | null;
  liquidity: Liquidity;
  borrowUsable: boolean;
};

export type MarketList = {
  markets: MarketSummary[];
  /** Where the liquidity, volume and holder numbers come from, and how old they are. */
  marketData: { source: "hoodscan" | "snapshot"; sourceName: string; updatedAt: string };
  sources: string[];
};

export type TxStep = { to: Address; data: Hex; value: string; description: string };

export type Simulation = { ok: boolean | null; reason?: string; received?: string };

export type BuyTx = {
  steps: TxStep[];
  quote: {
    usdgIn: string;
    amountOut: string;
    effPrice: number;
    premiumPct: number | null;
    reference: RefPrice | null;
  };
  router: RouterId;
  routerName: string;
  /** Lowest token amount the swap accepts, base units. Enforced inside the router calldata. */
  minOut: string;
  minOutBasis: "reference-band" | "quote-slippage";
  token: { address: Address; symbol: string; decimals: number; ticker: string; name: string };
  recipient: Address;
  sender: Address;
  chainId: number;
  expiresAt: string;
  simulation: Simulation;
  fees: { saveez: string; router: string };
  sources: string[];
  /**
   * Added by the buy route (audit D-W-01): whether the request said the person gave the /start
   * self-attestation (`attested: true`), and a note to ask them first when it did not.
   */
  jurisdiction?: { attested: boolean; attestationRequired?: string };
};

export type BuyParams = {
  ticker?: string;
  token?: Address;
  /** USDG as a decimal string, for example "250" or "99.5". */
  usdgAmount: string;
  recipient: Address;
  sender: Address;
  /** Used only while the reference is not live. Capped at 100 (1%). */
  slippageBps?: number;
  /**
   * Build through this router only (the route the person picked). Only the routers SaveEZ can build
   * and check are accepted (BUILDABLE_ROUTERS); anything else is refused. Unset: the best of them.
   */
  router?: BuildableRouterId;
};

/** The only venues SaveEZ builds a buy through. Every other venue is compare only. */
export const BUILDABLE_ROUTERS = ["kyberswap", "paraswap"] as const;
export type BuildableRouterId = (typeof BUILDABLE_ROUTERS)[number];

/** A refusal with a code the API route maps to a status and the UI can explain. */
export class AggregatorError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
