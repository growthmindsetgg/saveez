"use client";

import type { CSSProperties } from "react";
import { cx } from "@/components/ui";
import { everyLabel } from "./format";

/**
 * The quote refresh indicator: a small ring that empties until the next automatic refresh and
 * restarts when new quotes arrive (keyed on `updatedAt`, the time the browser received them), and a
 * spinning arc while quotes are loading. Pressing it refreshes now. It never says how old a price is
 * (owner decision, 3 Dec 2026), and it never covers or delays a number: the last quotes stay on
 * screen while new ones load. With reduced motion the ring is still (globals.css .refresh-ring) and
 * the arc does not spin. Automatic refreshes pause while the tab is hidden (React Query's default)
 * and run again when it comes back.
 */
export function LiveRefresh({ intervalMs, updatedAt, fetching, onRefresh, what = "Prices" }: { intervalMs: number; updatedAt: number; fetching: boolean; onRefresh: () => void; what?: string }) {
  const help = `${what} refresh by themselves ${everyLabel(intervalMs)} while this page is open.`;
  // Not disabled while loading, so keyboard focus stays on it; a press then does nothing.
  return (
    <button
      type="button"
      onClick={() => !fetching && onRefresh()}
      aria-busy={fetching || undefined}
      title={`${help} Press to refresh now.`}
      aria-label={fetching ? `Refreshing ${what.toLowerCase()}` : `Refresh ${what.toLowerCase()} now. ${help}`}
      className="hit inline-flex shrink-0 items-center gap-1.5 rounded-sm text-caption font-medium text-muted transition-colors duration-150 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus aria-busy:cursor-progress motion-reduce:transition-none"
    >
      <svg aria-hidden viewBox="0 0 20 20" width="16" height="16" className={cx("shrink-0", fetching && "motion-safe:animate-spin-slow")}>
        <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="2" className="text-line-strong" />
        {fetching ? (
          <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" pathLength={100} strokeDasharray="28 100" className="text-brand-ink" />
        ) : (
          <circle
            key={updatedAt}
            cx="10"
            cy="10"
            r="7"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            pathLength={100}
            transform="rotate(-90 10 10)"
            className="refresh-ring text-brand-ink"
            style={{ "--refresh-ms": `${intervalMs}ms` } as CSSProperties}
          />
        )}
      </svg>
      <span>{fetching ? "Refreshing" : "Auto refresh"}</span>
    </button>
  );
}
