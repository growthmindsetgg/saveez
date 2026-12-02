import { DEPLOYMENT_MATCHES_NETWORK, DEPLOYMENT_RECORD, type DeploymentRecord } from "./deployment.ts";
import { CASH, IS_TESTNET } from "./network.ts";

export type Address = `0x${string}`;

// Re-exported so pages keep importing them from here. The values come from lib/network.ts
// (Robinhood Chain mainnet 4663 or testnet 46630); never hard-code a chain id or explorer.
export { CHAIN_ID, EXPLORER, CASH, IS_TESTNET, IS_MAINNET } from "./network.ts";

export const ZERO: Address = "0x0000000000000000000000000000000000000000";
export const MAX_UINT = (1n << 256n) - 1n;

/**
 * The deployment record of the selected network (lib/deployment.ts):
 * - mainnet: web/lib/deployments/robinhood.json. Token, feed, pool and Morpho market addresses are real
 *   (from docs/robinhood-assets.json, verified on chain). SaveEZ contract addresses stay "" until the
 *   team deploys them.
 * - testnet: web/lib/deployments/robinhood-testnet.json, a placeholder with every address "" until
 *   script/DeployRobinhoodTestnet.s.sol writes the real one (replace the whole file).
 * Unit tests get placeholder records through lib/test-env.ts (never part of an app bundle).
 */
export const DEPLOYMENT: DeploymentRecord = DEPLOYMENT_RECORD;
const d = DEPLOYMENT;

const isAddr = (v: unknown): v is Address => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v);
/** A real, non-zero address from the record. */
const isSet = (v: unknown): v is Address => isAddr(v) && !/^0x0{40}$/.test(v);
/** An address from the record, or ZERO when it is missing or "" (not deployed). */
const addr = (v: unknown): Address => (isAddr(v) ? v : ZERO);

/**
 * True once the SaveEZ contracts exist on Robinhood Chain. Before the deployment the addresses are
 * empty: pages should show "Launching soon" instead of reading the chain.
 */
export const IS_DEPLOYED = DEPLOYMENT_MATCHES_NETWORK && isSet(d.payroll) && isSet(d.vaultFactory) && isSet(d.sipRouter);

/**
 * The cash token address (USDG on mainnet, tUSDG on testnet): the deployment record's value, or the
 * address from lib/network.ts (the verified USDG on mainnet; ZERO on testnet before the deployment).
 */
const cash: Address = isSet(d.usdg) ? d.usdg : isSet(d.usdc) ? d.usdc : CASH.address;

export const ADDR = {
  /** The cash token (USDG; tUSDG on testnet, which also has the public `faucet()`). */
  cash,
  /** Same as `cash`. The name is kept so older code compiles; the token is USDG, not USDC. */
  usdc: cash,
  morpho: addr(d.morpho),
  payroll: addr(d.payroll),
  router: addr(d.sipRouter),
  factory: addr(d.vaultFactory),
  /** The exchange adapter SaveEZ buys through (Uniswap v3 on Robinhood Chain). ZERO before the deployment. */
  swap: addr(d.swapAdapter),
  /** @deprecated No mock exchange on Robinhood Chain. Always ZERO; kept so older code compiles. */
  mockSwap: ZERO,
  /** @deprecated No mock interest venue on Robinhood Chain. Always ZERO. */
  mockYieldVault: ZERO,
  /** @deprecated No mock sell desk on Robinhood Chain (no sell route yet). Always ZERO. */
  sellDesk: ZERO,
  /**
   * SellRouter (market sells and limit sell orders; no owner, no fee). ZERO before the deployment.
   * The ONLY address the app may ever pass to EmployeeVault.setSellRouter: it is a standing
   * permission, so it always comes from the deployment record, never from user input.
   */
  sellRouter: addr(d.sellRouter),
  /** PriceGuard (oracle checks and the floor of every guarded buy and sale). ZERO before the deployment. */
  priceGuard: addr(d.priceGuard),
};

/** SellRouter; undefined before the deployment (pages then show "Launching soon" for selling). */
export const SELL_ROUTER: Address | undefined = isSet(d.sellRouter) ? d.sellRouter : undefined;

/**
 * Robinhood's shared stock-token registry (upgrade beacon, blocklist and the global pause for all 205
 * tokens; docs/ROBINHOOD-CHAIN.md). From the deployment record; undefined when the record has none.
 */
export const STOCK_TOKEN_REGISTRY: Address | undefined = isSet(d.stockTokenRegistry) ? d.stockTokenRegistry : undefined;

/** GiftBox; undefined before the deployment. */
export const GIFT_BOX: Address | undefined = isSet(d.giftBox) ? d.giftBox : undefined;

const bps = (v: unknown) => BigInt(typeof v === "number" || typeof v === "string" ? v || 0 : 0);
export const SIP_FEE_BPS = bps(d.sipFeeBps);
/** Yearly fee on the outstanding loan. */
export const BORROW_FEE_BPS = bps(d.borrowFeeBps);
/** Yearly fee on cash earning interest, taken only out of the interest. */
export const EARN_FEE_BPS = bps(d.earnFeeBps);
/** "0.15%" style label for a fee in basis points. */
export const feeLabel = (bps: bigint) => `${Number(bps) / 100}%`;
/** Shortest payroll schedule the contract allows, in seconds. */
export const MIN_SCHEDULE_INTERVAL = Number(d.minScheduleInterval ?? 86400);
/**
 * Oldest price the contracts accept, in seconds (deployment value, 26 hours in the template). Robinhood
 * stock feeds hold their last price over weekends and market holidays (42 to 62 hours old on a normal
 * Sunday), so recurring buys and borrows wait for the market to reopen; pages should say so rather
 * than offer a transaction that would revert. Per-asset values (`<SYMBOL>MaxPriceAge`) win when set.
 */
export const MAX_PRICE_AGE = Number(d.maxPriceAge ?? 93600);
/** Oldest price the contracts accept for one asset, in seconds (test tickers on testnet also find plain keys). */
export const maxPriceAgeOf = (symbol: string) =>
  Number(d[`${symbol}MaxPriceAge`] ?? (IS_TESTNET ? (d[`${symbol.replace(/^t/, "")}MaxPriceAge`] ?? d[`t${symbol}MaxPriceAge`]) : undefined) ?? MAX_PRICE_AGE);

/** What a SaveEZ asset is: a Robinhood stock token or a Robinhood ETF token. */
export type AssetKind = "stock" | "fund";

export type Asset = {
  /** Robinhood ticker, for example "AAPL". On testnet the test ticker, for example "tAAPL". */
  symbol: string;
  /** For example "Apple"; on testnet "Apple (test)". */
  name: string;
  /** The real Robinhood ticker the asset stands for: equals `symbol` on mainnet, "AAPL" for tAAPL on testnet. */
  realTicker: string;
  /** True for SaveEZ's testnet test tokens (no real value); false on mainnet. */
  mock: boolean;
  /**
   * Every SaveEZ asset is "stock" or "fund". The two older values stay in the type only so code that
   * still names them compiles; no asset has them.
   */
  kind: AssetKind | "commodity" | "crypto";
  /** Has a deployed lending adapter: can be locked and borrowed against. */
  borrowable: boolean;
  /** Token decimals: 18 for every Robinhood stock and ETF token (and every testnet test token). */
  decimals: number;
  token: Address;
  /** Chainlink price feed (standard proxy, 8 decimals). Prices the token itself, dividend multiplier included. A mock feed on testnet. */
  feed: Address;
  adapter: Address;
  /** Morpho market id, or 32 zero bytes when the asset has no usable market. */
  marketId: `0x${string}`;
  /** Liquidation limit of this asset's Morpho market (1e18 = 100%). */
  lltv: bigint;
  /** @deprecated Always 0n: real assets have no fixed price. Read the live feed instead. */
  startPrice: bigint;
  /** Brand colour used for charts and icons. */
  color: string;
  /** Short label inside the round icon (also the key into lib/asset-logos.ts): the real ticker, so test tokens reuse the real logos. */
  icon: string;
};

type Meta = { name: string; kind: AssetKind; color: string };

/**
 * The 22 Robinhood stock and ETF tokens SaveEZ offers as SIP assets: tier "sip" or "borrow" in
 * docs/robinhood-assets.json (a verified Chainlink feed and a Uniswap v3 USDG pool with at least
 * $50k). All have 18 decimals. Other Robinhood tokens are shown on Markets only.
 */
const META: Record<string, Meta> = {
  NVDA: { name: "NVIDIA", kind: "stock", color: "#76b900" },
  SPY: { name: "S&P 500 ETF (SPDR)", kind: "fund", color: "#1e3a8a" },
  SPCX: { name: "SpaceX", kind: "stock", color: "#005288" },
  MSTR: { name: "Strategy", kind: "stock", color: "#d9232e" },
  QQQ: { name: "Nasdaq-100 ETF (Invesco QQQ)", kind: "fund", color: "#3b82f6" },
  META: { name: "Meta", kind: "stock", color: "#0866ff" },
  CRCL: { name: "Circle", kind: "stock", color: "#1f6feb" },
  GOOGL: { name: "Alphabet", kind: "stock", color: "#4285f4" },
  TSLA: { name: "Tesla", kind: "stock", color: "#cc0000" },
  USO: { name: "US Oil Fund", kind: "fund", color: "#78350f" },
  COIN: { name: "Coinbase", kind: "stock", color: "#0052ff" },
  AAPL: { name: "Apple", kind: "stock", color: "#111111" },
  MU: { name: "Micron", kind: "stock", color: "#0072c6" },
  AMZN: { name: "Amazon", kind: "stock", color: "#e47911" },
  AMD: { name: "AMD", kind: "stock", color: "#111111" },
  PLTR: { name: "Palantir", kind: "stock", color: "#101113" },
  INTC: { name: "Intel", kind: "stock", color: "#0068b5" },
  MSFT: { name: "Microsoft", kind: "stock", color: "#0067b8" },
  GME: { name: "GameStop", kind: "stock", color: "#e01e26" },
  SLV: { name: "Silver ETF (iShares)", kind: "fund", color: "#94a3b8" },
  SGOV: { name: "US Treasuries 0-3M ETF (iShares)", kind: "fund", color: "#0f766e" },
  DELL: { name: "Dell", kind: "stock", color: "#007db8" },
};

/**
 * Testnet: the test tokens script/DeployRobinhoodTestnet.s.sol deploys (18 decimals, no real value).
 * Each one reuses the real ticker's details (name, kind, colour, logo) with "(test)" in the name.
 */
export const TESTNET_TICKERS = ["NVDA", "SPY", "SPCX", "QQQ", "META", "GOOGL", "TSLA", "AAPL", "AMZN", "MSFT"] as const;
/** "AAPL" -> "tAAPL": the ticker a test token is shown with. */
export const testTicker = (real: string) => `t${real}`;

/** Tickers SaveEZ knows details for, in display order (the test tickers on testnet). */
export const ASSET_SYMBOLS = IS_TESTNET ? TESTNET_TICKERS.map(testTicker) : Object.keys(META);

const ZERO_ID = `0x${"0".repeat(64)}` as const;

/**
 * The real ticker a deployment-record symbol stands for, or undefined when SaveEZ has no details for
 * it. Mainnet: the symbol itself. Testnet: the record's `<symbol>RealTicker` ("tAAPLRealTicker": "AAPL",
 * written by script/DeployRobinhoodTestnet.s.sol), else the symbol without its "t" ("tAAPL" -> "AAPL"),
 * else the symbol itself (a record keyed "AAPL").
 */
function realTickerOf(recordSymbol: string): string | undefined {
  if (!IS_TESTNET) return recordSymbol in META ? recordSymbol : undefined;
  const fromRecord = d[`${recordSymbol}RealTicker`];
  const real =
    typeof fromRecord === "string" && fromRecord in META
      ? fromRecord
      : recordSymbol.startsWith("t") && recordSymbol.slice(1) in META
        ? recordSymbol.slice(1)
        : recordSymbol;
  return real in META ? real : undefined;
}

/**
 * Assets of the deployment. An asset the site has no details for is left out, so a newer deployment
 * file cannot break every page. Per-asset keys are read with the record's own symbol (`<symbol>Feed`,
 * `<symbol>LendingAdapter`, ...).
 */
export const ASSETS: Asset[] = ((d.assetSymbols as string[] | undefined) ?? [])
  .filter((key) => realTickerOf(key) !== undefined && isSet(d[key]))
  .map((key) => {
    const real = realTickerOf(key)!;
    const marketId = (typeof d[`${key}MarketId`] === "string" ? d[`${key}MarketId`] : ZERO_ID) as `0x${string}`;
    const adapter = addr(d[`${key}LendingAdapter`]);
    const m = META[real];
    return {
      symbol: IS_TESTNET ? testTicker(real) : real,
      name: IS_TESTNET ? `${m.name} (test)` : m.name,
      realTicker: real,
      mock: IS_TESTNET,
      kind: m.kind,
      decimals: 18,
      startPrice: 0n,
      color: m.color,
      icon: real,
      token: d[key] as Address,
      feed: addr(d[`${key}Feed`]),
      adapter,
      // Only with a deployed lending adapter (before the deployment every adapter is "", so nothing is).
      borrowable: adapter !== ZERO,
      marketId,
      lltv: BigInt((d[`${key}Lltv`] as number | string | undefined) ?? 0),
    };
  });

export const assetByToken = (token?: string) =>
  ASSETS.find((a) => a.token.toLowerCase() === (token ?? "").toLowerCase());

/** By ticker in any case. On testnet the real ticker also finds its test token ("AAPL" -> tAAPL). */
export const assetBySymbol = (symbol?: string) => {
  const s = (symbol ?? "").toLowerCase();
  return ASSETS.find((a) => a.symbol.toLowerCase() === s) ?? (IS_TESTNET ? ASSETS.find((a) => a.realTicker.toLowerCase() === s) : undefined);
};

/** Assets that can be locked and borrowed against right now (a lending adapter is deployed). */
export const BORROWABLE = ASSETS.filter((a) => a.borrowable);

/**
 * Assets with a usable Morpho market (at least 10k USDG supplied): NVDA, SPY, SPCX, GOOGL and AAPL.
 * They become BORROWABLE once their lending adapters are deployed. Other assets are invest only.
 */
export const BORROW_CANDIDATES = ASSETS.filter((a) => a.marketId !== ZERO_ID && a.lltv > 0n);
