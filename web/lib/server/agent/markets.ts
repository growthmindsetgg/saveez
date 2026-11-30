import { cleanText } from "../aggregator/issuers.ts";

/**
 * Market data seen by the agent tools. The real provider is lib/server/aggregator (Robinhood stock
 * and ETF tokens on Robinhood Chain, priced across every venue); the tools only see this interface,
 * so tests pass a fake and the tools keep working (with a clear "market data unavailable" message)
 * if the aggregator is down.
 */

export interface MarketsProvider {
  /** Every market the aggregator knows. */
  list(): Promise<unknown[]>;
  /** Markets matching a free-text query (ticker or name). */
  search(query: string): Promise<unknown[]>;
  /** One token across every venue: prices, reference, liquidity, impact, best route for each trade size. */
  aggregate(ticker: string, sizesUsd?: number[]): Promise<unknown>;
}

export class MarketDataUnavailable extends Error {
  constructor(detail?: string) {
    super(`Market data is unavailable right now${detail ? ` (${detail})` : ""}. Try again later.`);
    this.name = "MarketDataUnavailable";
  }
}

/** The query itself was refused (bad or unknown ticker). The message is safe to show. */
export class MarketQueryError extends Error {
  constructor(message: string) {
    super(message.slice(0, 200));
    this.name = "MarketQueryError";
  }
}

/** A provider that always says market data is unavailable. */
export const unavailableMarkets: MarketsProvider = {
  list: async () => {
    throw new MarketDataUnavailable();
  },
  search: async () => {
    throw new MarketDataUnavailable();
  },
  aggregate: async () => {
    throw new MarketDataUnavailable();
  },
};

/** JSON-safe copy: bigints become decimal strings, functions and undefined are dropped. */
export function jsonSafe(value: unknown, depth = 0): unknown {
  if (depth > 12) return null;
  if (typeof value === "bigint") return value.toString();
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((v) => jsonSafe(v, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (typeof v === "function" || v === undefined) continue;
      out[k] = jsonSafe(v, depth + 1);
    }
    return out;
  }
  return null;
}

// ---- Compact summary of a Robinhood Chain market aggregate -----------------------------------------

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
/** Third-party text for the summary: sanitised and short (audit A-05). Undefined when nothing is left. */
const txt = (v: unknown, max = 40): string | undefined => (typeof v === "string" ? cleanText(v, max) || undefined : undefined);
/** A ticker or symbol: letters, digits and dots only. */
const sym = (v: unknown): string | undefined => (typeof v === "string" && /^[A-Za-z0-9.]{1,16}$/.test(v) ? v : undefined);
export const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (f: number) => `${f > 0 ? "+" : f < 0 ? "-" : ""}${Math.abs(f * 100).toFixed(2)}%`;
const TIERS = new Set(["sip", "borrow", "buy-once", "listed"]);

/** Kept as `byIssuer` for existing callers: on Robinhood Chain there is one issuer, Robinhood. */
export type IssuerLine = { issuer?: string; symbol?: string; status?: string; tier?: string; buyable?: boolean; bestPriceUsd?: number; liquidity?: string; note?: string };
export type VenueLine = { venue: string; priceUsd?: number; buildable: boolean; ok: boolean; reason?: string };
export type AggregateSummary = {
  ticker?: string;
  name?: string;
  network?: string;
  /** The best price found: one SaveEZ can build when the token is buyable, else the best compare-only price. */
  best?: { priceUsd: number; router?: string; forSizeUsd?: number; premiumPct?: number; buildable: boolean; issuer?: string; symbol?: string };
  /** Chainlink feed price for one token: the reference a buy is checked against. */
  reference?: { priceUsd: number; source?: string; status?: string };
  /** Off-chain market data (HoodScan public API or the pinned snapshot) and price impact. */
  market?: { dexPriceUsd?: number; liquidityUsd?: number; volume24hUsd?: number; change24hPct?: number; holders?: number; impact1kPct?: number; impact10kPct?: number; impactSource?: string; source?: string };
  /** Every venue's quote at the smallest size. */
  byVenue: VenueLine[];
  byIssuer: IssuerLine[];
  /** One or two sentences an agent can show. */
  answer: string;
};

const clean = <T extends object>(l: T) => Object.fromEntries(Object.entries(l).filter(([, v]) => v !== undefined)) as T;

/**
 * Picks out of the aggregator's (large) answer what an agent needs: the best price across every
 * venue on Robinhood Chain, the Chainlink reference, market data and one line per venue. Defensive:
 * any missing part is left out. Only sanitised, short values reach `answer` (audit A-05).
 */
export function summarizeAggregate(agg: unknown, chainName = "Robinhood Chain"): AggregateSummary {
  const a = obj(agg) ?? {};
  const ticker = sym(a.ticker);
  const token = obj(a.token) ?? {};
  const buyable = token.buyable === true;
  const bestBuild = obj(a.best);
  const bestAny = obj(a.bestAny);
  const fromBuild = num(bestBuild?.effPrice) !== undefined;
  const pick = fromBuild ? bestBuild : num(bestAny?.effPrice) !== undefined ? bestAny : undefined;
  const sizes = Array.isArray(a.sizes) ? a.sizes.map(obj).filter((s): s is Obj => !!s) : [];
  const quotes = Array.isArray(sizes[0]?.quotes) ? (sizes[0].quotes as unknown[]).map(obj).filter((q): q is Obj => !!q) : [];
  const ref = obj(a.reference);
  const dex = obj(a.dex);
  const impact = obj(a.impact);

  const out: AggregateSummary = { ticker, name: txt(a.name, 80), network: `${chainName} (chain id ${num(a.chainId) ?? 4663})`, byVenue: [], byIssuer: [], answer: "" };
  if (pick) {
    out.best = clean({
      priceUsd: num(pick.effPrice)!,
      router: txt(pick.routerName),
      forSizeUsd: num(pick.sizeUsd),
      premiumPct: num(pick.premiumPct),
      // `best` in the aggregate is always a buildable route; `bestAny` says so itself.
      buildable: fromBuild ? true : pick.buildable === true && buyable,
      issuer: "Robinhood",
      symbol: sym(token.symbol) ?? ticker,
    });
  }
  const refPrice = num(ref?.price);
  if (refPrice !== undefined) out.reference = clean({ priceUsd: refPrice, source: txt(ref?.source, 60), status: txt(obj(ref?.freshness)?.label, 40) });
  const at1k = obj(impact?.at1k);
  const at10k = obj(impact?.at10k);
  if (dex || at1k || at10k) {
    out.market = clean({
      dexPriceUsd: num(dex?.priceUsd),
      liquidityUsd: num(dex?.liquidityUsd),
      volume24hUsd: num(dex?.volume24hUsd),
      change24hPct: num(dex?.change24hPct),
      holders: num(dex?.holders),
      impact1kPct: num(at1k?.pct),
      impact10kPct: num(at10k?.pct),
      impactSource: txt(at1k?.source ?? at10k?.source, 12),
      source: txt(dex?.sourceName, 40),
    });
  }
  out.byVenue = quotes.map((q) =>
    clean({ venue: txt(q.routerName) ?? "venue", priceUsd: q.ok === true ? num(q.effPrice) : undefined, buildable: q.buildable === true && buyable, ok: q.ok === true, reason: q.ok === true ? undefined : txt(q.reason, 30) }),
  );
  if (Object.keys(token).length) {
    out.byIssuer = [
      clean({
        issuer: "Robinhood",
        symbol: sym(token.symbol),
        status: token.source === "registry" ? "new in registry" : "live",
        tier: typeof token.tier === "string" && TIERS.has(token.tier) ? token.tier : undefined,
        buyable,
        bestPriceUsd: buyable ? num(bestBuild?.effPrice) : undefined,
        liquidity: txt(a.liquidity, 12),
        note: txt(token.note, 160),
      }),
    ];
  }

  const parts: string[] = [];
  const name = ticker ?? "this stock";
  if (out.best) {
    const detail = [out.best.router ? `via ${out.best.router}` : "", out.best.forSizeUsd ? `for a ${money(out.best.forSizeUsd)} USDG buy` : ""].filter(Boolean).join(", ");
    parts.push(`Best price for ${name} on ${chainName}: ${money(out.best.priceUsd)} per token${detail ? ` (${detail})` : ""}.`);
    if (!out.best.buildable) parts.push(buyable ? "That venue is compare only." : "SaveEZ compares prices for this token but does not build buys for it.");
  } else {
    parts.push(`No venue quoted ${name} on ${chainName} right now.`);
  }
  if (out.reference) parts.push(`Chainlink reference ${money(out.reference.priceUsd)}${out.reference.status ? ` (${out.reference.status})` : ""}.`);
  if (out.market?.impact1kPct !== undefined) parts.push(`Price impact at 1,000 USDG: ${pct(out.market.impact1kPct)}${out.market.impactSource === "snapshot" ? " (recorded snapshot)" : ""}.`);
  out.answer = parts.join(" ");
  return out;
}
