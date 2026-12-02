import Link from "next/link";
import type { ReactNode } from "react";
import { AssetIcon, Badge, PageHeader, Skeleton } from "@/components/ui";
import { IS_TESTNET, MARKETS_BUY_ENABLED } from "@/lib/network";

/**
 * The detail page's header and its loading placeholder. The placeholder has the same blocks, grids
 * and line heights as the loaded page (header, price card, venue table, invest card), so nothing
 * shifts when data arrives (a11y note: no layout shift). Used by the route's Suspense fallback and
 * by the client while the market data loads.
 */

/** The price card: one hero figure, then four secondary stats under a hairline (MK-5). Flat. */
export const HERO_CARD = "rounded-lg border border-line bg-surface p-4 sm:p-6";
export const HERO_STATS = "mt-6 grid grid-cols-2 gap-x-6 gap-y-5 border-t border-line pt-5 sm:grid-cols-4";
/** The main area: venues and facts on the left, what you can do on the right. */
export const DETAIL_GRID = "grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]";
/** Rows of the venue table: one per venue (6 aggregators plus up to 2 pools). */
export const VENUE_ROW = "h-14";
export const VENUE_ROWS = 8;
/** The two summary rows under the venues (impact, premium). */
export const SUMMARY_ROW = "h-10";
/** The buy panel keeps at least this height in every state, so the column does not jump. */
export const BUY_PANEL_MIN = "min-h-[520px]";

export function DetailHeader({ ticker, lead }: { ticker: string | null; lead: ReactNode }) {
  return (
    <PageHeader
      crumb={
        <>
          <Link href="/markets" className="hit font-medium text-brand-ink underline-offset-4 hover:underline">
            Markets
          </Link>
          <span aria-hidden>/</span>
          {ticker ? <span>{ticker}</span> : <Skeleton className="h-3 w-10" />}
        </>
      }
      title={
        <span className="inline-flex items-center gap-3">
          {ticker ? <AssetIcon icon={ticker} size={40} /> : <Skeleton className="h-10 w-10 rounded-full" />}
          {ticker ?? <Skeleton className="h-[30px] w-32 rounded-sm sm:h-9" />}
        </span>
      }
      lead={lead}
      // Market data is always Robinhood Chain mainnet. Build-time, so it is in the first paint too.
      aside={IS_TESTNET ? <Badge tone="warn">Mainnet prices</Badge> : undefined}
    />
  );
}

/** One line of lead text, the same height as the real lead. */
export function LeadSkeleton() {
  return <Skeleton className="h-5 w-64 max-w-full" />;
}

function StatSkeleton({ first }: { first?: boolean }) {
  return (
    <div className="min-w-0">
      <Skeleton className="h-4 w-20" label={first ? "Loading market data" : undefined} />
      <Skeleton className="mt-1 h-7 w-24" />
      <Skeleton className="mt-1 h-4 w-28" />
    </div>
  );
}

function CardSkeleton({ className = "", lines = 3 }: { className?: string; lines?: number }) {
  return (
    <section className={`rounded-lg border border-line bg-surface p-4 sm:p-6 ${className}`}>
      <Skeleton className="h-[22px] w-36" />
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={`h-4 ${i === lines - 1 ? "w-2/3" : "w-full"} ${i === 0 ? "mt-4" : "mt-2"}`} />
      ))}
    </section>
  );
}

/** The body of the detail page while it loads. */
export function DetailBodySkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <section className={HERO_CARD}>
        <Skeleton className="h-4 w-36" label="Loading market data" />
        <Skeleton className="mt-2 h-[30px] w-44 sm:h-9" />
        <Skeleton className="mt-2 h-[18px] w-40" />
        <div className={HERO_STATS}>
          {Array.from({ length: 4 }, (_, i) => (
            <StatSkeleton key={i} />
          ))}
        </div>
      </section>
      <div className={DETAIL_GRID}>
        <div className="min-w-0 space-y-6">
          <section className="min-w-0 overflow-hidden rounded-lg border border-line bg-surface">
            <div className="px-4 pt-4 sm:px-5">
              <Skeleton className="h-[22px] w-40" />
            </div>
            <div className="mt-3 border-b border-line px-4 py-3 sm:px-5">
              <Skeleton className="h-4 w-full" />
            </div>
            {Array.from({ length: VENUE_ROWS }, (_, i) => (
              <div key={i} className={`flex items-center gap-4 border-b border-line-soft px-4 last:border-0 sm:px-5 ${VENUE_ROW}`}>
                <Skeleton className="h-4 w-32" />
                <Skeleton className="ml-auto h-4 w-20" />
                <Skeleton className="h-4 w-20" />
              </div>
            ))}
            {[0, 1].map((i) => (
              <div key={`s${i}`} className={`flex items-center gap-4 px-4 sm:px-5 ${SUMMARY_ROW} ${i === 0 ? "border-t border-line" : ""}`}>
                <Skeleton className="h-3 w-28" />
                <Skeleton className="ml-auto h-3 w-16" />
              </div>
            ))}
          </section>
        </div>
        <div className="min-w-0 space-y-4">
          <CardSkeleton lines={3} />
          {MARKETS_BUY_ENABLED && <CardSkeleton className={BUY_PANEL_MIN} lines={4} />}
        </div>
      </div>
    </div>
  );
}

/** Header plus body placeholder: the Suspense fallback, before the ticker is even known. */
export function DetailSkeleton({ ticker = null }: { ticker?: string | null }) {
  return (
    <div className="space-y-6">
      <DetailHeader ticker={ticker} lead={<LeadSkeleton />} />
      <DetailBodySkeleton />
    </div>
  );
}
