"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { MarketSummary } from "@/lib/server/aggregator/types";
import { AssetIcon, Button, Card, Chip, Field, Notice, Segmented, Select, Skeleton, cx } from "@/components/ui";
import { fetchMarkets } from "./api";
import { BuyOffNotice, Freshness, ImpactValue, Premium, Sources, TierBadges } from "./bits";
import { CHAIN_LABEL, fmtSignedPctPoints, fmtUsd, fmtUsdShort } from "./format";

type Kind = "all" | "stock" | "etf";
type Sort = "liquidity" | "volume" | "change";

const COLS =
  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 lg:grid-cols-[minmax(0,1.7fr)_6.5rem_5.5rem_6rem_minmax(0,1fr)_4.5rem_minmax(0,1.25fr)]";
const PAGE = 40;

const byNum = (pick: (m: MarketSummary) => number | null) => (a: MarketSummary, b: MarketSummary) => (pick(b) ?? -Infinity) - (pick(a) ?? -Infinity) || a.ticker.localeCompare(b.ticker);
const SORTS: Record<Sort, (a: MarketSummary, b: MarketSummary) => number> = {
  liquidity: byNum((m) => m.liquidityUsd),
  volume: byNum((m) => m.volume24hUsd),
  change: byNum((m) => m.change24hPct),
};

function PriceCell({ m }: { m: MarketSummary }) {
  if (m.best) return <span className="font-display tabular-nums text-ink">{fmtUsd(m.best.effPrice)}</span>;
  if (m.dexPrice) {
    return (
      <span className="inline-flex flex-col items-end">
        <span className="font-display tabular-nums text-ink-soft">{fmtUsd(m.dexPrice)}</span>
        <span className="text-[11px] text-muted">DEX price</span>
      </span>
    );
  }
  return <span className="text-[12.5px] text-muted">Open to price</span>;
}

function Row({ m }: { m: MarketSummary }) {
  return (
    <li>
      <Link
        href={`/markets/${encodeURIComponent(m.ticker)}`}
        className={cx(COLS, "min-h-[68px] border-b border-line-soft px-4 py-3 transition-colors duration-150 last:border-0 hover:bg-hover sm:px-5")}
      >
        <span className="flex min-w-0 items-center gap-3">
          <AssetIcon icon={m.ticker} size={32} />
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-extrabold text-ink">{m.ticker}</span>
              {m.kind === "etf" && <span className="text-[11px] font-bold text-muted">ETF</span>}
            </span>
            <span className="block truncate text-[12.5px] text-muted">{m.name}</span>
          </span>
        </span>
        {/* Phone: price and premium on the right of the name. */}
        <span className="text-right lg:hidden">
          <span className="block">
            <PriceCell m={m} />
          </span>
          <Premium value={m.premiumPct} className="text-[12.5px]" />
        </span>
        <span className="hidden text-right lg:block">
          <PriceCell m={m} />
        </span>
        <span className="hidden text-right lg:block">
          <Premium value={m.premiumPct} className="text-[13px]" />
        </span>
        <span className="hidden text-right text-[13px] lg:block">
          <ImpactValue impact={m.impact1k ?? undefined} />
        </span>
        <span className="hidden min-w-0 text-[12.5px] lg:block">
          <span className="block tabular-nums text-ink">{fmtUsdShort(m.liquidityUsd)}</span>
          <span className="block tabular-nums text-muted">{fmtUsdShort(m.volume24hUsd)} 24h</span>
        </span>
        <span className="hidden text-right text-[12.5px] tabular-nums lg:block">
          <span className={cx("font-semibold", m.change24hPct === null ? "text-muted" : m.change24hPct >= 0 ? "text-grow" : "text-danger")}>{fmtSignedPctPoints(m.change24hPct)}</span>
        </span>
        <span className="col-span-2 flex flex-wrap items-center gap-1.5 lg:col-span-1">
          <TierBadges tier={m.tier} borrowUsable={m.borrowUsable} />
          {m.reference && <Freshness reference={m.reference} />}
          {m.venues && (
            <span className="text-[11.5px] tabular-nums text-muted">
              {m.venues.count} {m.venues.basis === "dex-pools" ? (m.venues.count === 1 ? "pool" : "pools") : "venues"}
            </span>
          )}
          {/* Phone: liquidity in the second line. */}
          <span className="text-[11.5px] tabular-nums text-muted lg:hidden">{fmtUsdShort(m.liquidityUsd)} liquidity</span>
        </span>
      </Link>
    </li>
  );
}

/** Rows shaped like the real ones, so nothing jumps when the data arrives. */
function TableSkeleton() {
  return (
    <ul className="mt-1" aria-busy="true">
      {Array.from({ length: 8 }, (_, i) => (
        <li key={i} className={cx(COLS, "min-h-[68px] border-b border-line-soft px-4 py-3 last:border-0 sm:px-5")}>
          <span className="flex items-center gap-3">
            <Skeleton className="h-8 w-8 rounded-full" label={i === 0 ? "Loading markets" : undefined} />
            <span className="space-y-1.5">
              <Skeleton className="h-4 w-16 rounded" />
              <Skeleton className="h-3 w-28 rounded" />
            </span>
          </span>
          <Skeleton className="h-4 w-16 justify-self-end rounded" />
        </li>
      ))}
    </ul>
  );
}

export function MarketTable() {
  const { data, error, isLoading, refetch, isFetching } = useQuery({ queryKey: ["markets"], queryFn: fetchMarkets, staleTime: 30_000, refetchInterval: 60_000 });
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<Kind>("all");
  const [sort, setSort] = useState<Sort>("liquidity");
  const [buyableOnly, setBuyableOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase().replace(/^\$/, "");
    return (data?.markets ?? [])
      .filter((m) => (kind === "all" ? true : m.kind === kind))
      .filter((m) => (buyableOnly ? m.buyable : true))
      .filter((m) => !s || m.ticker.toLowerCase().includes(s) || m.name.toLowerCase().includes(s))
      .sort(SORTS[sort]);
  }, [data, q, kind, sort, buyableOnly]);
  const shown = filtered.slice(0, limit);
  const counts = useMemo(() => {
    const list = data?.markets ?? [];
    return { all: list.length, etf: list.filter((m) => m.kind === "etf").length, buyable: list.filter((m) => m.buyable).length };
  }, [data]);

  return (
    <div className="fx-enter space-y-4">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end">
        <Field label="Find a stock or ETF" placeholder="AAPL, Tesla, SPY" value={q} onChange={(e) => setQ(e.target.value)} type="search" autoComplete="off" />
        <Segmented
          label="Show"
          value={kind}
          onChange={(v) => {
            setKind(v);
            setLimit(PAGE);
          }}
          options={[
            { value: "all", label: "All" },
            { value: "stock", label: "Stocks" },
            { value: "etf", label: "ETFs" },
          ]}
        />
        <Select
          label="Sort by"
          value={sort}
          onChange={(v) => setSort(v as Sort)}
          options={[
            { value: "liquidity", label: "Liquidity" },
            { value: "volume", label: "24h volume" },
            { value: "change", label: "24h change" },
          ]}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Chip size="sm" active={buyableOnly} onClick={() => setBuyableOnly((v) => !v)}>
          Only tokens SaveEZ can buy
        </Chip>
        {data && (
          <p className="text-[12.5px] text-muted">
            <span className="tabular-nums">{counts.all}</span> Robinhood tokens on {CHAIN_LABEL} (<span className="tabular-nums">{counts.etf}</span> ETFs),{" "}
            <span className="tabular-nums">{counts.buyable}</span> priced live across routes
          </p>
        )}
      </div>

      <Card
        flush
        title="Robinhood stocks and ETFs"
        tip="Each row is one Robinhood token on Robinhood Chain. Best price is what 1,000 USDG buys right now through the best route SaveEZ can build, before gas. Tokens SaveEZ cannot buy show the DEX price. Reference is the token's Chainlink price feed. Tiers: Recurring buys (Chainlink feed and a deep pool), One-time buy (enough liquidity for a single buy), Listed (information only); Borrow means a lending market with real money in it."
      >
        <div className={cx(COLS, "mt-3 hidden border-b border-line px-5 pb-2 text-[12px] font-semibold text-muted lg:grid")}>
          <span>Token</span>
          <span className="text-right">Best price</span>
          <span className="text-right">vs reference</span>
          <span className="text-right">Impact at $1k</span>
          <span>Liquidity</span>
          <span className="text-right">24h</span>
          <span>Tier, price age, venues</span>
        </div>
        {isLoading && <TableSkeleton />}
        {error && (
          <div className="space-y-3 p-4 sm:p-5">
            <Notice tone="danger">{error instanceof Error ? error.message : "Market data failed."}</Notice>
            <Button variant="secondary" size="sm" onClick={() => refetch()} disabled={isFetching}>
              Try again
            </Button>
          </div>
        )}
        {data && (
          <ul className="mt-1">
            {shown.map((m) => (
              <Row key={m.address} m={m} />
            ))}
            {shown.length === 0 && <li className="px-5 py-6 text-[13px] text-muted">{q.trim() ? `No token matches “${q.trim().slice(0, 40)}”.` : "No token matches these filters."}</li>}
          </ul>
        )}
        {data && filtered.length > shown.length && (
          <div className="border-t border-line px-4 py-3 sm:px-5">
            <Button variant="secondary" size="sm" onClick={() => setLimit(filtered.length)}>
              Show all {filtered.length}
            </Button>
          </div>
        )}
      </Card>
      {/* Below the table, so it never pushes the rows down when the data arrives. */}
      {data && !data.buyEnabled && <BuyOffNotice />}
      {data && (
        <Sources
          lines={[
            ...data.sources,
            `Liquidity, volume and holders: ${data.marketData.sourceName}, ${data.marketData.source === "hoodscan" ? `updated ${new Date(data.marketData.updatedAt).toLocaleTimeString()}` : `from ${data.marketData.updatedAt.slice(0, 10)}`}`,
          ]}
        />
      )}
      <p className="text-[12px] text-muted">Market data, not investment advice. Robinhood stock tokens may not be offered to US persons or in some other countries.</p>
    </div>
  );
}
