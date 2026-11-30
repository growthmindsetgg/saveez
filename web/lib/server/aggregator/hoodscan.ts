import { z } from "zod";
import { readCapped, THIRD_PARTY_FETCH } from "./body.ts";
import type { FetchLike } from "./issuers.ts";
import type { DexMarket } from "./types.ts";

/**
 * Market data from HoodScan's documented public snapshot API (GET https://hoodscan.co/stocks-api,
 * no key, described at https://hoodscan.co/docs and https://hoodscan.co/openapi.json; not disallowed
 * by its robots.txt). HoodScan asks clients to cache and not crawl, so SaveEZ makes ONE list call
 * and caches it for 5 minutes (index.ts); it never calls the per-token endpoint or scrapes pages.
 *
 * What it gives: DEX price, liquidity, 24h volume and change, holders and pool count per token. It
 * is off-chain, third-party data: it is joined by contract address only (HoodScan also tracks meme
 * coins that reuse stock tickers), only numbers are kept (no names or text), and it is never used
 * to decide or check a buy.
 */

export const HOODSCAN_STOCKS_URL = "https://hoodscan.co/stocks-api";
export const HOODSCAN_NAME = "HoodScan";
/** A snapshot older than this is not shown as current. */
export const HOODSCAN_MAX_AGE_MS = 60 * 60_000;
const MAX_BYTES = 4_000_000;

const num = z.number().finite().nullish();
const HsStock = z.object({
  address: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  price: num,
  liquidity: num,
  volume24: num,
  change24: num,
  holders: num,
  poolsCount: num,
});
const HsList = z.object({ ts: z.number().int().nonnegative(), stocks: z.array(z.unknown()).max(5000) });

export type HoodscanEntry = Omit<DexMarket, "updatedAt" | "source" | "sourceName">;
/** JSON safe (it is cached, possibly in Redis): a plain object keyed by lowercase address. Read it with Object.hasOwn. */
export type HoodscanSnapshot = { ts: number; byAddress: Record<string, HoodscanEntry> };

export function hoodscanEntry(snap: HoodscanSnapshot | null, address: string): HoodscanEntry | null {
  const key = address.toLowerCase();
  return snap && Object.hasOwn(snap.byAddress, key) ? snap.byAddress[key] : null;
}

const nonNeg = (v: number | null | undefined) => (typeof v === "number" && v >= 0 ? v : null);

/** Parses the list answer. Entries that do not match are skipped; only numbers are kept. */
export function parseHoodscan(json: unknown): HoodscanSnapshot {
  const body = HsList.parse(json);
  const byAddress: Record<string, HoodscanEntry> = {};
  for (const raw of body.stocks) {
    const s = HsStock.safeParse(raw);
    if (!s.success) continue;
    const key = s.data.address.toLowerCase();
    if (Object.hasOwn(byAddress, key)) continue;
    const change = s.data.change24;
    byAddress[key] = {
      priceUsd: typeof s.data.price === "number" && s.data.price > 0 ? s.data.price : null,
      liquidityUsd: nonNeg(s.data.liquidity),
      volume24hUsd: nonNeg(s.data.volume24),
      change24hPct: typeof change === "number" && Math.abs(change) < 10_000 ? change : null,
      holders: nonNeg(s.data.holders),
      pools: nonNeg(s.data.poolsCount),
    };
  }
  return { ts: body.ts, byAddress };
}

export async function fetchHoodscan(fetchImpl: FetchLike): Promise<HoodscanSnapshot> {
  // Size-capped (audit A-14) and never redirected (D-W-08).
  const res = await fetchImpl(HOODSCAN_STOCKS_URL, { ...THIRD_PARTY_FETCH, headers: { accept: "application/json" }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HoodScan answered ${res.status}`);
  return parseHoodscan(JSON.parse(await readCapped(res, MAX_BYTES)));
}
