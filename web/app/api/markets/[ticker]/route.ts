import { connection } from "next/server";
import { json } from "@/lib/server/backend";
import { getStockAggregate } from "@/lib/server/aggregator";
import { buyEnabled } from "@/lib/server/aggregator/buy-gate";
import { errorReply, marketLimit, DETAIL_CACHE, READ_RULES } from "@/lib/server/aggregator/http";

/**
 * GET /api/markets/AAPL?sizes=1000,10000 -> { market: StockAggregate, buyEnabled }
 *
 * One Robinhood token on Robinhood Chain with every venue's USDG quote side by side at each size
 * (KyberSwap, Velora, OpenOcean, LI.FI, Relay, 0x, 1inch, the pinned Uniswap v3/v4 pools), the Chainlink
 * reference, DEX price, liquidity, volume, holders, 1k/10k price impact and freshness. Sizes snap to
 * a fixed ladder (at most 4).
 */
export async function GET(request: Request, { params }: { params: Promise<{ ticker: string }> }) {
  await connection();
  const limited = await marketLimit(request, READ_RULES);
  if (limited) return limited;
  const { ticker } = await params;
  const raw = new URL(request.url).searchParams.get("sizes");
  let sizes: number[] | undefined;
  if (raw) {
    if (!/^\d{1,6}(,\d{1,6}){0,3}$/.test(raw)) return json({ error: "sizes must look like 1000,10000.", code: "bad-sizes" }, 400);
    sizes = raw.split(",").map(Number);
  }
  try {
    const market = await getStockAggregate(ticker.slice(0, 16), sizes);
    return json({ market, buyEnabled: buyEnabled() }, 200, DETAIL_CACHE);
  } catch (e) {
    return errorReply(e, "market detail");
  }
}
