import { Suspense } from "react";
import { DetailSkeleton } from "@/components/markets/detail-skeleton";
import { StockDetail } from "@/components/markets/stock-detail";

function safeTicker(raw: string) {
  let s = raw;
  try {
    s = decodeURIComponent(raw);
  } catch {
    // keep the raw value
  }
  return s.replace(/[^A-Za-z0-9.]/g, "").slice(0, 12);
}

/**
 * Popular Robinhood tickers are prerendered (the app shell reads the path); any other ticker renders
 * on request. All of these are on SaveEZ's buy allowlist (Chainlink feed and a deep pool).
 */
const POPULAR = ["NVDA", "SPY", "AAPL", "TSLA", "GOOGL", "QQQ", "SPCX", "META", "AMZN", "MSFT", "COIN", "MSTR"];
export function generateStaticParams() {
  return POPULAR.map((ticker) => ({ ticker }));
}

export default function MarketPage({ params }: { params: Promise<{ ticker: string }> }) {
  return (
    // Same header and blocks as the loaded page, so nothing shifts when it arrives.
    <Suspense fallback={<DetailSkeleton />}>
      {params.then(({ ticker }) => (
        <StockDetail ticker={safeTicker(ticker)} />
      ))}
    </Suspense>
  );
}
