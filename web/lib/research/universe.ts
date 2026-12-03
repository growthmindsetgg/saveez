import type { AssetClass, MarketCalendar } from "./types.ts";

/**
 * The research universe (team spec docs/research/SPEC.md, section 1): assets that can back a loan only.
 * On Robinhood Chain these are the Robinhood stock and ETF tokens with a usable Morpho market
 * (lib/contracts.ts BORROW_CANDIDATES): NVIDIA, Apple, Alphabet, the S&P 500 ETF (SPY) and SpaceX.
 * Four are researched. SpaceX (SPCX) is left out for now: its public listing could not be confirmed
 * for the chart and filing sources (no TradingView symbol, no SEC company id on file here).
 *
 * Research is done on the real underlying (prices, news, filings) and shown next to the Robinhood
 * token a person can buy on Robinhood Chain. universe.test.ts checks every asset here has a usable
 * lending market in the deployment file (web/lib/deployments/robinhood.json, via lib/contracts.ts
 * DEPLOYMENT) with the same liquidation limit, and `checkResearchable` refuses any asset that does not.
 */

export type RiskBucket = "core" | "growth" | "speculative";

export type UniverseAsset = {
  /** SaveEZ asset symbol (the Robinhood ticker), matches the deployment file's `assetSymbols`. */
  assetId: string;
  name: string;
  /** Plain ticker of the real market, for display and data lookups. */
  underlying: string;
  /** The Robinhood token on Robinhood Chain (same as `assetId`). */
  realToken: string;
  assetClass: AssetClass;
  sector: string;
  risk: RiskBucket;
  calendar: MarketCalendar;
  /** Liquidation limit of the asset's lending market, 0.625 = 62.5%. Checked against the deployment file. */
  lltv: number;
  /** SEC company id for EDGAR filings (stocks only). */
  cik?: string;
  /** Extra caution shown on the asset page. */
  note?: string;
};

export const UNIVERSE: UniverseAsset[] = [
  { assetId: "NVDA", name: "NVIDIA", underlying: "NVDA", realToken: "NVDA", assetClass: "stock", sector: "Semiconductors", risk: "growth", calendar: "XNYS", lltv: 0.625, cik: "0001045810" },
  { assetId: "AAPL", name: "Apple", underlying: "AAPL", realToken: "AAPL", assetClass: "stock", sector: "Technology", risk: "core", calendar: "XNYS", lltv: 0.625, cik: "0000320193" },
  { assetId: "GOOGL", name: "Alphabet", underlying: "GOOGL", realToken: "GOOGL", assetClass: "stock", sector: "Communication services", risk: "growth", calendar: "XNYS", lltv: 0.625, cik: "0001652044" },
  { assetId: "SPY", name: "S&P 500 ETF", underlying: "SPY", realToken: "SPY", assetClass: "fund", sector: "Broad US market", risk: "core", calendar: "XNYS", lltv: 0.77, note: "Tracks the S&P 500 index, so it already holds Apple, NVIDIA and Alphabet." },
];

const BY_ID = new Map(UNIVERSE.map((a) => [a.assetId, a]));

/**
 * The research asset for a SaveEZ symbol. Also accepts a testnet test-token symbol ("tNVDA" is the test
 * stand-in for NVDA), so the Portfolio check labels testnet holdings correctly. Real tickers are upper
 * case, so a leading lower-case "t" never collides with one.
 */
export function universeAsset(assetId: string): UniverseAsset | undefined {
  return BY_ID.get(assetId) ?? (/^t[A-Z]/.test(assetId) ? BY_ID.get(assetId.slice(1)) : undefined);
}

/** Case-insensitive search by symbol, name or underlying ticker, for the asset list. */
export function searchUniverse(query: string): UniverseAsset[] {
  const q = query.trim().toLowerCase();
  if (!q) return UNIVERSE;
  return UNIVERSE.filter((a) =>
    [a.assetId, a.name, a.underlying, a.realToken, a.sector, a.assetClass].some((s) => s.toLowerCase().includes(q)),
  );
}

/** Deployment record shape we read (web/lib/deployments/*.json). */
export type DeploymentLike = Record<string, unknown>;

const ZERO_ID = /^0x0{64}$/i;

/**
 * The deployment record's own key for an asset. Mainnet stores per-asset entries under the real
 * ticker (`NVDAMarketId`); the testnet record stores them under its test token symbol (`tNVDAMarketId`)
 * with `tNVDARealTicker: "NVDA"`. Falls back to the asset id when nothing matches.
 */
export function recordKey(assetId: string, deployment: DeploymentLike): string {
  if (deployment[`${assetId}MarketId`] !== undefined || deployment[`${assetId}Lltv`] !== undefined) return assetId;
  const symbols = Array.isArray(deployment.assetSymbols) ? (deployment.assetSymbols as unknown[]) : [];
  for (const s of symbols) {
    if (typeof s === "string" && deployment[`${s}RealTicker`] === assetId) return s;
  }
  return assetId;
}

/**
 * True when the asset has a usable lending market in this deployment: a non-zero Morpho market id and
 * a liquidation limit (web/lib/deployments/robinhood.json lists one only for markets with at least
 * 10k USDG supplied). Not the same as "a lending adapter is deployed" (lib/contracts.ts `borrowable`):
 * research describes the market before SaveEZ's own adapter exists.
 */
export function isBorrowable(assetId: string, deployment: DeploymentLike): boolean {
  const id = deployment[`${recordKey(assetId, deployment)}MarketId`];
  const hasMarket = typeof id === "string" && /^0x[0-9a-f]{64}$/i.test(id) && !ZERO_ID.test(id);
  return hasMarket && deployedLltv(assetId, deployment) > 0;
}

/** Liquidation limit from the deployment, 0.625 = 62.5%, or 0 when there is none. */
export function deployedLltv(assetId: string, deployment: DeploymentLike): number {
  const raw = deployment[`${recordKey(assetId, deployment)}Lltv`];
  if (raw === undefined || raw === null) return 0;
  return Number(BigInt(String(raw))) / 1e18;
}

export type ResearchableCheck = { ok: true; asset: UniverseAsset } | { ok: false; reason: string };

/**
 * The gate every run, page and report uses before researching an asset: it must be in the research
 * universe and borrowable in the current deployment. Anything else is refused with a reason.
 */
export function checkResearchable(assetId: string, deployment: DeploymentLike): ResearchableCheck {
  const asset = universeAsset(assetId);
  if (!asset) return { ok: false, reason: `${assetId} is not in the research universe (borrowable assets only)` };
  if (!isBorrowable(assetId, deployment)) return { ok: false, reason: `${assetId} has no usable lending market in this deployment, so it is not researched` };
  return { ok: true, asset };
}

/** The universe filtered to what is borrowable in this deployment, with refusals for the run log. */
export function researchableUniverse(deployment: DeploymentLike): { assets: UniverseAsset[]; refused: string[] } {
  const assets: UniverseAsset[] = [];
  const refused: string[] = [];
  for (const a of UNIVERSE) {
    const c = checkResearchable(a.assetId, deployment);
    if (c.ok) assets.push(c.asset);
    else refused.push(c.reason);
  }
  return { assets, refused };
}
