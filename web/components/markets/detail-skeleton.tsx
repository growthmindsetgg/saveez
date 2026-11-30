import Link from "next/link";
import type { ReactNode } from "react";
import { AssetIcon, PageHeader, Skeleton } from "@/components/ui";

/**
 * The detail page's header and its loading placeholder. The placeholder has the same blocks, grids
 * and line heights as the loaded page (header, stats card, venue table, buy panel), so nothing
 * shifts when data arrives (a11y note: no layout shift). Used by the route's Suspense fallback and
 * by the client while the market data loads.
 */

export const STAT_GRID = "grid grid-cols-2 gap-4 rounded-[18px] border border-outline bg-surface p-4 shadow-card sm:grid-cols-4 sm:p-5";
/** Rows of the venue table: one per venue (6 aggregators plus up to 2 pools). */
export const VENUE_ROW = "min-h-[58px]";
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
          <Link href="/markets" className="font-semibold text-ink hover:text-brand-ink">
            Markets
          </Link>
          <span aria-hidden>/</span>
          {ticker ? <span>{ticker}</span> : <Skeleton className="h-3 w-10 rounded" />}
        </>
      }
      title={
        <span className="inline-flex items-center gap-3">
          {ticker ? <AssetIcon icon={ticker} size={40} /> : <Skeleton className="h-10 w-10 rounded-full" />}
          {ticker ?? <Skeleton className="h-[34px] w-32 rounded-[8px] sm:h-[44px]" />}
        </span>
      }
      lead={lead}
    />
  );
}

/** One line of lead text, the same height as the real lead. */
export function LeadSkeleton() {
  return <Skeleton className="h-5 w-64 max-w-full rounded" />;
}

function StatSkeleton({ first }: { first?: boolean }) {
  return (
    <div className="min-w-0">
      <Skeleton className="h-[19px] w-20 rounded" label={first ? "Loading market data" : undefined} />
      <Skeleton className="mt-1.5 h-[25px] w-24 rounded sm:h-[28px]" />
      <Skeleton className="mt-1.5 h-[16px] w-28 rounded" />
    </div>
  );
}

/** The body of the detail page while it loads. */
export function DetailBodySkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <div className={STAT_GRID}>
        {Array.from({ length: 8 }, (_, i) => (
          <StatSkeleton key={i} first={i === 0} />
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-6">
          <section className="min-w-0 overflow-hidden rounded-[18px] border border-outline bg-surface shadow-card">
            <div className="px-4 pt-4 sm:px-5">
              <Skeleton className="h-[22px] w-40 rounded" />
            </div>
            <div className="mt-3 border-b border-line px-4 pb-2 sm:px-5">
              <Skeleton className="h-[18px] w-full rounded" />
            </div>
            {Array.from({ length: VENUE_ROWS }, (_, i) => (
              <div key={i} className={`flex items-center gap-4 border-b border-line-soft px-4 last:border-0 sm:px-5 ${VENUE_ROW}`}>
                <Skeleton className="h-4 w-32 rounded" />
                <Skeleton className="ml-auto h-4 w-20 rounded" />
                <Skeleton className="h-4 w-20 rounded" />
              </div>
            ))}
            {[0, 1].map((i) => (
              <div key={`s${i}`} className={`flex items-center gap-4 px-4 sm:px-5 ${SUMMARY_ROW} ${i === 0 ? "border-t border-line" : ""}`}>
                <Skeleton className="h-3 w-28 rounded" />
                <Skeleton className="ml-auto h-3 w-16 rounded" />
              </div>
            ))}
          </section>
        </div>
        <div className="min-w-0">
          <section className={`rounded-[18px] border border-outline bg-surface p-4 shadow-card sm:p-5 ${BUY_PANEL_MIN}`}>
            <Skeleton className="h-[22px] w-36 rounded" />
            <Skeleton className="mt-6 h-11 w-full rounded-[12px]" />
            <Skeleton className="mt-4 h-11 w-full rounded-[12px]" />
            <Skeleton className="mt-4 h-11 w-full rounded-[12px]" />
          </section>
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
