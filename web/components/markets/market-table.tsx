"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { MarketSummary } from "@/lib/server/aggregator/types";
import { AssetIcon, Button, Chip, Field, InfoTip, Notice, Segmented, Select, Skeleton, cx } from "@/components/ui";
import { fetchMarkets } from "./api";
import { LiveRefresh } from "./live-refresh";
import { LIST_REFRESH_MS } from "@/lib/server/aggregator/ttl";
import { BuyOffNotice, Change, ImpactValue, LateDot, Premium, SourcesTip, TierBadge } from "./bits";
import { CHAIN_LABEL, MARKET_CLOSED_NOTE, TIER_KEY_LABEL, TIER_KEY_TIP, fmtUsd, fmtUsdShort, isSipTier, type TierKey } from "./format";

type Kind = "all" | "stock" | "etf";
type SortKey = "ticker" | "price" | "change" | "premium" | "impact" | "liquidity" | "volume";
type Dir = "asc" | "desc";
type Sort = { key: SortKey; dir: Dir };

const PAGE = 40;

/**
 * The table header sticks under the app header on desktop. The app header is about 64 to 70px tall
 * (components/shell.tsx); 64px keeps the column names visible whichever it is.
 */
const STICKY_TOP = "lg:top-16";

const PICK: Record<Exclude<SortKey, "ticker">, (m: MarketSummary) => number | null> = {
  price: (m) => m.best?.effPrice ?? m.dexPrice,
  change: (m) => m.change24hPct,
  premium: (m) => m.premiumPct,
  impact: (m) => m.impact1k?.pct ?? null,
  liquidity: (m) => m.liquidityUsd,
  volume: (m) => m.volume24hUsd,
};

/** The direction a column sorts in on its first click: the useful end first. */
const FIRST_DIR: Record<SortKey, Dir> = { ticker: "asc", price: "desc", change: "desc", premium: "asc", impact: "asc", liquidity: "desc", volume: "desc" };

const COLUMN: Record<SortKey, string> = {
  ticker: "Token",
  price: "Price",
  change: "24h",
  premium: "vs Chainlink",
  impact: "Impact at $1k",
  liquidity: "Liquidity",
  volume: "24h volume",
};

/** Unknown values always sink to the bottom, whichever way the column sorts. */
function compare({ key, dir }: Sort) {
  const sign = dir === "asc" ? 1 : -1;
  return (a: MarketSummary, b: MarketSummary) => {
    if (key === "ticker") return a.ticker.localeCompare(b.ticker) * sign;
    const va = PICK[key](a);
    const vb = PICK[key](b);
    if (va === null && vb === null) return a.ticker.localeCompare(b.ticker);
    if (va === null) return 1;
    if (vb === null) return -1;
    return (va - vb) * sign || a.ticker.localeCompare(b.ticker);
  };
}

/** The phone sort menu (no column headers there). */
const SORT_OPTIONS: { value: string; label: string }[] = [
  { value: "liquidity:desc", label: "Liquidity, most first" },
  { value: "volume:desc", label: "24h volume, most first" },
  { value: "change:desc", label: "Biggest gain in 24h" },
  { value: "change:asc", label: "Biggest drop in 24h" },
  { value: "premium:asc", label: "Lowest vs Chainlink" },
  { value: "price:desc", label: "Price, highest first" },
  { value: "ticker:asc", label: "Ticker, A to Z" },
];

const sortValue = (s: Sort) => `${s.key}:${s.dir}`;

/* ------------------------------------------------------------------------------------------------
   Cells
------------------------------------------------------------------------------------------------ */

function PriceFigure({ m }: { m: MarketSummary }) {
  if (m.best) return <span className="figure text-ink">{fmtUsd(m.best.effPrice)}</span>;
  if (m.dexPrice) return <span className="figure text-ink-soft">{fmtUsd(m.dexPrice)}</span>;
  return <span className="text-caption text-muted">On its page</span>;
}

const TD = "h-14 px-3 align-middle text-small first:pl-4 last:pr-4 sm:first:pl-5 sm:last:pr-5";
const NUM = "whitespace-nowrap text-right tabular-nums";
const DESK = "hidden lg:table-cell";
/** Row dividers sit on the cells: the table is border-separate so the sticky header keeps its rule. */
const ROW_LINES = "[&>td]:border-b [&>td]:border-line-soft [&:last-child>td]:border-b-0";

function Row({ m, onOpen }: { m: MarketSummary; onOpen: (href: string) => void }) {
  const href = `/markets/${encodeURIComponent(m.ticker)}`;
  return (
    // A click anywhere on the row opens the token page. Keyboard and screen readers use the ticker link,
    // so the row itself needs no role or tab stop.
    <tr
      onClick={(e) => {
        if (e.defaultPrevented || (e.target as HTMLElement).closest("a, button")) return;
        onOpen(href);
      }}
      className={cx("cursor-pointer transition-colors duration-150 hover:bg-hover focus-within:bg-hover", ROW_LINES)}
    >
      <td className={cx(TD, "w-full max-w-0 py-2.5")}>
        <span className="flex min-w-0 items-center gap-3">
          <AssetIcon icon={m.ticker} size={32} />
          <span className="min-w-0">
            <span className="flex items-center gap-2">
              <Link href={href} className="hit font-medium text-ink hover:text-brand-ink">
                {m.ticker}
              </Link>
              {m.kind === "etf" && <span className="text-caption font-medium text-muted">ETF</span>}
            </span>
            <span className="block truncate text-caption text-muted">{m.name}</span>
            {/* Phone: the tier and the two quieter facts on a third line. */}
            <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted lg:hidden">
              <TierBadge tier={m.tier} borrowUsable={m.borrowUsable} />
              {m.premiumPct !== null && (
                <span className="inline-flex items-center gap-1">
                  <Premium value={m.premiumPct} /> vs Chainlink
                  <LateDot reference={m.reference} />
                </span>
              )}
              {!m.best && m.dexPrice ? <span>DEX price</span> : null}
              <span className="tabular-nums">{fmtUsdShort(m.liquidityUsd)} liquidity</span>
            </span>
          </span>
        </span>
      </td>
      {/* Price, with the 24h change under it on phones (MK-1). */}
      {/* The last visible cell on phones, so it takes the row's right padding there. */}
      <td className={cx(TD, NUM, "pr-4 sm:pr-5 lg:pr-3")}>
        <span className="block">
          <PriceFigure m={m} />
        </span>
        {!m.best && m.dexPrice ? <span className="hidden text-caption text-muted lg:block">DEX price</span> : null}
        <span className="mt-0.5 flex justify-end lg:hidden">
          <Change pct={m.change24hPct} className="text-caption" />
        </span>
      </td>
      <td className={cx(TD, NUM, DESK)}>
        <Change pct={m.change24hPct} />
      </td>
      <td className={cx(TD, NUM, DESK)}>
        <span className="inline-flex items-center justify-end gap-1.5">
          <LateDot reference={m.reference} />
          {m.reference ? <Premium value={m.premiumPct} /> : <span className="text-caption text-muted">No feed</span>}
        </span>
      </td>
      <td className={cx(TD, NUM, "hidden xl:table-cell")}>
        <ImpactValue impact={m.impact1k ?? undefined} quiet />
      </td>
      <td className={cx(TD, NUM, DESK, "text-ink")}>{fmtUsdShort(m.liquidityUsd)}</td>
      <td className={cx(TD, NUM, DESK, "text-ink-soft")}>{fmtUsdShort(m.volume24hUsd)}</td>
      <td className={cx(TD, DESK, "whitespace-nowrap")}>
        <TierBadge tier={m.tier} borrowUsable={m.borrowUsable} />
      </td>
    </tr>
  );
}

function SortCaret({ dir }: { dir: Dir | null }) {
  return (
    <svg aria-hidden viewBox="0 0 10 12" width="10" height="12" className={cx("shrink-0", dir ? "text-ink" : "text-faint")}>
      <path d="M5 1 8.5 5h-7z" fill="currentColor" opacity={dir === "desc" ? 0.25 : 1} />
      <path d="M5 11 1.5 7h7z" fill="currentColor" opacity={dir === "asc" ? 0.25 : 1} />
    </svg>
  );
}

const TH = cx("sticky z-10 h-10 whitespace-nowrap border-b border-line bg-surface px-3 text-caption font-medium text-muted first:pl-4 last:pr-4 sm:first:pl-5 sm:last:pr-5", STICKY_TOP);

function SortHeader({ k, sort, onSort, tip, align = "right", className = "" }: { k: SortKey; sort: Sort; onSort: (k: SortKey) => void; tip?: string; align?: "left" | "right"; className?: string }) {
  const active = sort.key === k;
  return (
    <th scope="col" aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"} className={cx(TH, align === "right" ? "text-right" : "text-left", className)}>
      <span className={cx("inline-flex items-center gap-1", align === "right" && "flex-row-reverse")}>
        {tip && <InfoTip label={COLUMN[k]}>{tip}</InfoTip>}
        <button
          type="button"
          onClick={() => onSort(k)}
          className={cx("-mx-1 inline-flex min-h-8 items-center gap-1 rounded-xs px-1 font-medium hover:text-ink", active && "text-ink", align === "right" && "flex-row-reverse")}
        >
          {COLUMN[k]}
          <SortCaret dir={active ? sort.dir : null} />
        </button>
      </span>
    </th>
  );
}

const TIER_ORDER: TierKey[] = ["invest-borrow", "invest", "buy-once", "info"];

/** Rows shaped like the real ones, so nothing jumps when the data arrives. */
function SkeletonRows() {
  return (
    <>
      {Array.from({ length: 8 }, (_, i) => (
        <tr key={i} className={ROW_LINES}>
          <td className={cx(TD, "w-full max-w-0 py-2.5")}>
            <span className="flex items-center gap-3">
              <Skeleton className="h-8 w-8 shrink-0 rounded-full" label={i === 0 ? "Loading markets" : undefined} />
              <span className="space-y-1.5">
                <Skeleton className="h-4 w-14" />
                <Skeleton className="h-3 w-28" />
              </span>
            </span>
          </td>
          <td className={cx(TD, "pr-4 sm:pr-5 lg:pr-3")}>
            <Skeleton className="ml-auto h-4 w-16" />
          </td>
          {[0, 1, 2, 3, 4].map((c) => (
            <td key={c} className={cx(TD, DESK)}>
              <Skeleton className="ml-auto h-4 w-12" />
            </td>
          ))}
          <td className={cx(TD, "hidden xl:table-cell")}>
            <Skeleton className="ml-auto h-4 w-12" />
          </td>
        </tr>
      ))}
    </>
  );
}

function HowToRead() {
  return (
    <details className="group rounded-lg border border-line bg-surface">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 text-small font-semibold text-ink sm:px-5 [&::-webkit-details-marker]:hidden">
        How to read this table
        <svg aria-hidden viewBox="0 0 20 20" className="h-4 w-4 shrink-0 transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none">
          <path d="M5 7.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" />
        </svg>
      </summary>
      <div className="space-y-4 border-t border-line px-4 py-4 text-small text-ink-soft sm:px-5">
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[max-content_minmax(0,1fr)]">
          <dt className="font-medium text-ink">Price</dt>
          <dd>What 1,000 USDG buys right now through the best route SaveEZ can build, before gas. Tokens SaveEZ does not price live show the DEX price instead.</dd>
          <dt className="font-medium text-ink">24h</dt>
          <dd>How the DEX price moved in the last 24 hours. Up has a plus sign and an up arrow, down a minus sign and a down arrow.</dd>
          <dt className="font-medium text-ink">vs Chainlink</dt>
          <dd>The price compared with the token&apos;s Chainlink price feed. Plus means you pay more than the feed. A small dot means the feed is late while the market is open.</dd>
          <dt className="font-medium text-ink">Impact at $1k</dt>
          <dd>How much worse than the DEX price a 1,000 USDG buy fills. Shown on wide screens and on each token&apos;s page.</dd>
          <dt className="font-medium text-ink">Liquidity</dt>
          <dd>Money in the token&apos;s DEX pools. More liquidity means big buys move the price less.</dd>
        </dl>
        <div>
          <p className="font-medium text-ink">Tiers</p>
          <ul className="mt-2 space-y-2">
            {TIER_ORDER.map((t) => (
              <li key={t} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="inline-flex h-6 items-center rounded-sm border border-line bg-sunken px-2 text-caption font-medium text-ink-soft">{TIER_KEY_LABEL[t]}</span>
                <span>{TIER_KEY_TIP[t]}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </details>
  );
}

export function MarketTable() {
  // Every 30 s, paused while the tab is hidden; the last rows stay on screen while new ones load (ttl.ts).
  const { data, error, isLoading, refetch, isFetching, dataUpdatedAt } = useQuery({
    queryKey: ["markets"],
    queryFn: fetchMarkets,
    staleTime: 10_000,
    refetchInterval: LIST_REFRESH_MS,
    refetchIntervalInBackground: false,
  });
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<Kind>("all");
  const [sort, setSort] = useState<Sort>({ key: "liquidity", dir: "desc" });
  const [sipOnly, setSipOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const router = useRouter();

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase().replace(/^\$/, "");
    return (data?.markets ?? [])
      .filter((m) => (kind === "all" ? true : m.kind === kind))
      .filter((m) => (sipOnly ? isSipTier(m.tier) : true))
      .filter((m) => !s || m.ticker.toLowerCase().includes(s) || m.name.toLowerCase().includes(s))
      .sort(compare(sort));
  }, [data, q, kind, sort, sipOnly]);
  const shown = filtered.slice(0, limit);
  const counts = useMemo(() => {
    const list = data?.markets ?? [];
    return { all: list.length, etf: list.filter((m) => m.kind === "etf").length, sip: list.filter((m) => isSipTier(m.tier)).length };
  }, [data]);
  // Stock feeds pause while the US market is closed: say it once, calmly, instead of flagging every row.
  const closed = useMemo(() => data?.markets.map((m) => m.reference).find((r) => r && !r.freshness.marketOpen) ?? null, [data]);

  const onSort = (k: SortKey) => setSort((s) => (s.key === k ? { key: k, dir: s.dir === "asc" ? "desc" : "asc" } : { key: k, dir: FIRST_DIR[k] }));
  const sortOptions = SORT_OPTIONS.some((o) => o.value === sortValue(sort))
    ? SORT_OPTIONS
    : [...SORT_OPTIONS, { value: sortValue(sort), label: `${COLUMN[sort.key]}, ${sort.dir === "asc" ? "lowest first" : "highest first"}` }];
  const filtering = q.trim() !== "" || kind !== "all" || sipOnly;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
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
        {/* Phones and tablets sort here; desktop sorts from the column headers. */}
        <div className="sm:col-span-2 lg:hidden">
          <Select
            label="Sort by"
            value={sortValue(sort)}
            onChange={(v) => {
              const [key, dir] = v.split(":") as [SortKey, Dir];
              setSort({ key, dir });
            }}
            options={sortOptions}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Chip size="sm" active={sipOnly} onClick={() => setSipOnly((v) => !v)}>
          Ready for a SIP
          {data && <span className="tabular-nums text-muted">{counts.sip}</span>}
        </Chip>
        {data && (
          <div className="ml-auto">
            <LiveRefresh intervalMs={LIST_REFRESH_MS} updatedAt={dataUpdatedAt} fetching={isFetching} onRefresh={() => void refetch()} />
          </div>
        )}
      </div>
      {closed && (
        <p className="flex items-start gap-2 text-small text-muted">
          <svg aria-hidden viewBox="0 0 16 16" width="16" height="16" className="mt-px shrink-0 text-ink-soft">
            <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M8 4.5V8l2.5 1.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <span>
            <span className="font-medium text-ink">{closed.freshness.label}.</span> {MARKET_CLOSED_NOTE}
          </span>
        </p>
      )}

      {/* Flat card. overflow-clip (not hidden) keeps the rounded corners and lets the header stick to the page. */}
      <section aria-labelledby="markets-table-title" className="min-w-0 overflow-clip rounded-lg border border-line bg-surface">
        <h2 id="markets-table-title" className="sr-only">
          Robinhood stocks and ETFs
        </h2>
        {/* A failed refresh keeps the last rows on screen; the error sits above them. */}
        {error && (
          <div className={cx("space-y-3 p-4 sm:p-6", data && "border-b border-line")}>
            <Notice tone="danger">
              <span role="alert">
                {error instanceof Error ? error.message : "Market data failed."}
                {data ? " The rows below are from the last good update." : ""}
              </span>
            </Notice>
            <Button variant="secondary" size="sm" onClick={() => refetch()} disabled={isFetching}>
              {isFetching ? "Trying again…" : "Try again"}
            </Button>
          </div>
        )}
        {(data || isLoading) && (
          <table className="w-full border-separate border-spacing-0">
            <caption className="sr-only">
              Robinhood stock and ETF tokens on {CHAIN_LABEL}. Sorted by {COLUMN[sort.key].toLowerCase()}, {sort.dir === "asc" ? "lowest first" : "highest first"}.
            </caption>
            <thead className="hidden lg:table-header-group">
              <tr>
                <SortHeader k="ticker" sort={sort} onSort={onSort} align="left" />
                <SortHeader k="price" sort={sort} onSort={onSort} tip="What 1,000 USDG buys right now through the best route SaveEZ can build, before gas. Tokens SaveEZ does not price live show the DEX price." />
                <SortHeader k="change" sort={sort} onSort={onSort} />
                <SortHeader k="premium" sort={sort} onSort={onSort} tip="The price compared with the token's Chainlink price feed. Plus means you pay more than the feed." />
                <SortHeader k="impact" sort={sort} onSort={onSort} className="hidden xl:table-cell" tip="How much worse than the DEX price a 1,000 USDG buy fills. Most are a recorded on-chain quote (snapshot), not live." />
                <SortHeader k="liquidity" sort={sort} onSort={onSort} />
                <SortHeader k="volume" sort={sort} onSort={onSort} />
                <th scope="col" className={cx(TH, "text-left")}>
                  <span className="inline-flex items-center gap-1">
                    Tier
                    <InfoTip label="Tier">
                      Invest + borrow: SIPs and borrowing. Invest: SIPs. Buy once: not for SIPs, a one-time buy at most. Info only: too little liquidity to buy here.
                    </InfoTip>
                  </span>
                </th>
              </tr>
            </thead>
            <tbody aria-busy={isLoading || undefined}>
              {isLoading && <SkeletonRows />}
              {shown.map((m) => (
                <Row key={m.address} m={m} onOpen={(href) => router.push(href)} />
              ))}
              {data && shown.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 sm:px-5">
                    <p className="text-subhead font-semibold text-ink">No token matches</p>
                    <p className="mt-1 text-small text-muted">
                      {q.trim() ? `Nothing found for “${q.trim().slice(0, 40)}”. Try a ticker like AAPL or a name like Tesla.` : "No token matches these filters."}
                    </p>
                    {filtering && (
                      <Button
                        variant="secondary"
                        size="sm"
                        className="mt-4"
                        onClick={() => {
                          setQ("");
                          setKind("all");
                          setSipOnly(false);
                        }}
                      >
                        Clear filters
                      </Button>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
        {data && filtered.length > shown.length && (
          <div className="border-t border-line px-4 py-3 sm:px-5">
            <Button variant="secondary" size="sm" onClick={() => setLimit(filtered.length)}>
              Show all <span className="tabular-nums">{filtered.length}</span>
            </Button>
          </div>
        )}
      </section>

      <HowToRead />
      {/* Below the table, so it never pushes the rows down when the data arrives. */}
      {data && !data.buyEnabled && <BuyOffNotice />}
      {/* One line: the disclaimer stays visible; the sources wait behind the (i). */}
      <p className="text-caption text-muted">
        Market data, not investment advice. Not offered to US persons or in some other countries.{" "}
        {data && (
          <SourcesTip
            lines={[
              ...data.sources,
              `Liquidity, volume and holders: ${data.marketData.sourceName}, ${data.marketData.source === "hoodscan" ? `updated ${new Date(data.marketData.updatedAt).toLocaleTimeString()}` : `from ${data.marketData.updatedAt.slice(0, 10)}`}`,
            ]}
          />
        )}
      </p>
    </div>
  );
}
