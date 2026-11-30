import robinhoodDeployment from "./deployments/robinhood.json" with { type: "json" };
import { CASH } from "./network.ts";

export type Address = `0x${string}`;

// Re-exported so pages keep importing them from here. The values come from lib/network.ts
// (Robinhood Chain, chain id 4663); never hard-code a chain id or explorer.
export { CHAIN_ID, EXPLORER, CASH } from "./network.ts";

export const ZERO: Address = "0x0000000000000000000000000000000000000000";
export const MAX_UINT = (1n << 256n) - 1n;

type DeploymentRecord = Record<string, string | number | string[] | undefined>;

/**
 * The deployment record: web/lib/deployments/robinhood.json. Token, feed, pool and Morpho market
 * addresses are real (from docs/robinhood-assets.json, verified on chain). SaveEZ contract addresses stay
 * "" until the team deploys them; the contracts engineer's deployments/robinhood.template.json has the
 * same key shape and replaces this file once it exists.
 */
/**
 * Unit tests only: placeholder SaveEZ contract addresses so "deployed" paths are testable. The test
 * record (lib/deployments/robinhood.test.json) is NOT imported here, so no app bundle can contain it
 * (audit D-W-10): lib/test-env.ts, which only Node's test runner loads (`--import`), puts it on
 * globalThis. It is used only when all of these hold: no browser (`window` undefined), Node's test
 * runner is running this file (NODE_TEST_CONTEXT, set by `node --test`), SAVEEZ_TEST_DEPLOYMENT=1,
 * and NODE_ENV is not "production". `next dev`, `next build` and `next start` never meet them.
 */
function testDeployment(): DeploymentRecord | undefined {
  if (typeof window !== "undefined" || typeof process === "undefined") return undefined;
  const env = process.env;
  if (!env?.NODE_TEST_CONTEXT || env.SAVEEZ_TEST_DEPLOYMENT !== "1" || env.NODE_ENV === "production") return undefined;
  const rec = (globalThis as { __SAVEEZ_TEST_DEPLOYMENT__?: unknown }).__SAVEEZ_TEST_DEPLOYMENT__;
  return rec && typeof rec === "object" ? (rec as DeploymentRecord) : undefined;
}
export const DEPLOYMENT: DeploymentRecord = testDeployment() ?? (robinhoodDeployment as unknown as DeploymentRecord);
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
export const IS_DEPLOYED = isSet(d.payroll) && isSet(d.vaultFactory) && isSet(d.sipRouter);

/** The cash token address (USDG): the deployment record's value, or the verified address from lib/network.ts. */
const cash: Address = isSet(d.usdg) ? d.usdg : isSet(d.usdc) ? d.usdc : (CASH.address as Address);

export const ADDR = {
  /** The cash token (USDG). */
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
};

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
/** Oldest price the contracts accept for one asset, in seconds. */
export const maxPriceAgeOf = (symbol: string) => Number(d[`${symbol}MaxPriceAge`] ?? MAX_PRICE_AGE);

/** What a SaveEZ asset is: a Robinhood stock token or a Robinhood ETF token. */
export type AssetKind = "stock" | "fund";

export type Asset = {
  /** Robinhood ticker, for example "AAPL". */
  symbol: string;
  name: string;
  /** @deprecated Always equals `symbol` (there are no mock tokens). Kept so older code compiles. */
  realTicker: string;
  /** @deprecated Always false (there are no mock tokens). Kept so older code compiles. */
  mock: boolean;
  /**
   * Every SaveEZ asset is "stock" or "fund". The two older values stay in the type only so code that
   * still names them compiles; no asset has them.
   */
  kind: AssetKind | "commodity" | "crypto";
  /** Has a deployed lending adapter: can be locked and borrowed against. */
  borrowable: boolean;
  /** Token decimals: 18 for every Robinhood stock and ETF token. */
  decimals: number;
  token: Address;
  /** Chainlink price feed (standard proxy, 8 decimals). Prices the token itself, dividend multiplier included. */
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
  /** Short label inside the round icon (also the key into lib/asset-logos.ts). */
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

/** Tickers SaveEZ knows details for, in display order. */
export const ASSET_SYMBOLS = Object.keys(META);

const ZERO_ID = `0x${"0".repeat(64)}` as const;

/**
 * Assets of the deployment. An asset the site has no details for is left out, so a newer deployment
 * file cannot break every page.
 */
export const ASSETS: Asset[] = ((d.assetSymbols as string[] | undefined) ?? [])
  .filter((symbol) => symbol in META && isSet(d[symbol]))
  .map((symbol) => {
    const marketId = (typeof d[`${symbol}MarketId`] === "string" ? d[`${symbol}MarketId`] : ZERO_ID) as `0x${string}`;
    const adapter = addr(d[`${symbol}LendingAdapter`]);
    const m = META[symbol];
    return {
      symbol,
      name: m.name,
      realTicker: symbol,
      mock: false,
      kind: m.kind,
      decimals: 18,
      startPrice: 0n,
      color: m.color,
      icon: symbol,
      token: d[symbol] as Address,
      feed: addr(d[`${symbol}Feed`]),
      adapter,
      // Only with a deployed lending adapter (before the deployment every adapter is "", so nothing is).
      borrowable: adapter !== ZERO,
      marketId,
      lltv: BigInt((d[`${symbol}Lltv`] as number | string | undefined) ?? 0),
    };
  });

export const assetByToken = (token?: string) =>
  ASSETS.find((a) => a.token.toLowerCase() === (token ?? "").toLowerCase());

export const assetBySymbol = (symbol?: string) =>
  ASSETS.find((a) => a.symbol.toLowerCase() === (symbol ?? "").toLowerCase());

/** Assets that can be locked and borrowed against right now (a lending adapter is deployed). */
export const BORROWABLE = ASSETS.filter((a) => a.borrowable);

/**
 * Assets with a usable Morpho market (at least 10k USDG supplied): NVDA, SPY, SPCX, GOOGL and AAPL.
 * They become BORROWABLE once their lending adapters are deployed. Other assets are invest only.
 */
export const BORROW_CANDIDATES = ASSETS.filter((a) => a.marketId !== ZERO_ID && a.lltv > 0n);
