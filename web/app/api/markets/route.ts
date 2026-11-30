import { connection } from "next/server";
import { json } from "@/lib/server/backend";
import { CHAIN_ID, marketList, ROBINHOOD, searchMarkets } from "@/lib/server/aggregator";
import { buyEnabled } from "@/lib/server/aggregator/buy-gate";
import { errorReply, marketLimit, PUBLIC_CACHE, READ_RULES } from "@/lib/server/aggregator/http";

/**
 * GET /api/markets          -> { markets: MarketSummary[], marketData, sources, buyEnabled, chainId, chainName, updatedAt }
 * GET /api/markets?q=apple  -> the same, filtered (at most 20)
 *
 * Every Robinhood stock and ETF token on Robinhood Chain: tier, Chainlink reference, best USDG price
 * at 1,000 (buy allowlist), DEX price, liquidity, 24h volume and change, holders, price impact at
 * 1,000 and freshness. Public market data; always Robinhood Chain mainnet.
 */
export async function GET(request: Request) {
  await connection();
  const limited = await marketLimit(request, READ_RULES);
  if (limited) return limited;
  const q = new URL(request.url).searchParams.get("q")?.slice(0, 40) ?? "";
  try {
    const list = await marketList();
    const markets = q.trim() ? await searchMarkets(q, 20) : list.markets;
    return json(
      { markets, marketData: list.marketData, sources: list.sources, buyEnabled: buyEnabled(), chainId: CHAIN_ID, chainName: ROBINHOOD.name, updatedAt: new Date().toISOString() },
      200,
      PUBLIC_CACHE,
    );
  } catch (e) {
    return errorReply(e, "markets list");
  }
}
