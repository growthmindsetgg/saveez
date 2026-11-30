import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { MarketTable } from "@/components/markets/market-table";

export const metadata: Metadata = {
  title: "Markets",
  description: "Every Robinhood stock and ETF token on Robinhood Chain: best route price, Chainlink reference, liquidity, volume and price impact.",
};

export default function MarketsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Markets" lead="Every Robinhood stock and ETF token on Robinhood Chain, at the best route price." />
      <MarketTable />
    </div>
  );
}
