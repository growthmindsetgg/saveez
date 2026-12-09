import type { BuyTx, MarketList, StockAggregate } from "@/lib/server/aggregator/types";

/** Browser calls to the /api/markets routes. Errors carry the route's own plain-language message. */

export class MarketApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", ...init, headers: { "content-type": "application/json", ...init?.headers } });
  } catch {
    throw new MarketApiError("Market data could not be reached. Check your connection and try again.", 0);
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: string; code?: string }) | null;
  if (!res.ok || !body) throw new MarketApiError(body?.error ?? `Market data failed (${res.status}). Try again in a minute.`, res.status, body?.code);
  return body;
}

export type MarketsReply = MarketList & { buyEnabled: boolean; chainId: number; chainName: string; updatedAt: string };
export type MarketReply = { market: StockAggregate; buyEnabled: boolean };

/** The detail page compares venues at the two sizes the asset list records price impact for. */
export const DETAIL_SIZES = "1000,10000";

export const fetchMarkets = () => call<MarketsReply>("/api/markets");
export const fetchMarket = (ticker: string) => call<MarketReply>(`/api/markets/${encodeURIComponent(ticker)}?sizes=${DETAIL_SIZES}`);
/** Every venue at one ladder size (the route picker asks for the size nearest the typed amount). */
export const fetchMarketAt = (ticker: string, sizeUsd: number) => call<MarketReply>(`/api/markets/${encodeURIComponent(ticker)}?sizes=${Math.round(sizeUsd)}`);
export const requestBuy = (
  ticker: string,
  body: { sender: string; usdgAmount: string; recipient: "vault" | "wallet"; token?: string; slippageBps?: number; attested?: true; router?: "kyberswap" | "paraswap" },
) =>
  call<BuyTx>(`/api/markets/${encodeURIComponent(ticker)}/buy`, { method: "POST", body: JSON.stringify(body) });
