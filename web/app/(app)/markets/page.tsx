import type { Metadata } from "next";
import { Badge, Notice, PageHeader } from "@/components/ui";
import { IS_TESTNET, NETWORK_NAME } from "@/lib/network";
import { MarketTable } from "@/components/markets/market-table";
import { MARKET_DATA_NOTE } from "@/components/markets/format";

export const metadata: Metadata = {
  title: "Markets",
  description: "Every Robinhood stock and ETF token on Robinhood Chain: best route price, Chainlink reference, liquidity, volume and price impact.",
};

export default function MarketsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Markets"
        lead="Every Robinhood stock and ETF token on Robinhood Chain, side by side."
        aside={IS_TESTNET ? <Badge tone="warn">Mainnet prices</Badge> : undefined}
      />
      {/* Market data is always Robinhood Chain mainnet, even on the test network: say so, never call it real here. */}
      {IS_TESTNET && MARKET_DATA_NOTE && (
        <Notice>
          You are on {NETWORK_NAME}. {MARKET_DATA_NOTE}
        </Notice>
      )}
      <MarketTable />
    </div>
  );
}
