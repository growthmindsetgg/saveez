"use client";

import { useId, type ReactNode } from "react";
import { Badge, InfoTip, Skeleton, cx } from "@/components/ui";
import type { RouteId, RouteList, RouteOption } from "@/lib/route-options";
import { CHAIN_LABEL, fmtGasUsd, fmtTokens, fmtUsd } from "./format";
import { LiveRefresh } from "./live-refresh";

/**
 * The route picker (like an aggregator's route panel): one card per route with the estimated amount
 * received for the typed amount, its dollar value, the rate and the network cost, best return first.
 * Routes SaveEZ builds are radio cards; compare-only venues show their estimate with a "Compare only"
 * badge and an (i) that says why. Venues without a price fold into one quiet line.
 *
 * Every figure is an estimate (labelled so); the minimum the buy accepts is shown in the review. Numbers
 * never animate: the last estimates stay on screen while new ones load, and only colours transition
 * (none with reduced motion).
 */

type Refresh = { intervalMs: number; updatedAt: number; fetching: boolean; onRefresh: () => void };

const VALUE_TIP =
  "Estimated for your amount from live quotes, valued at the Chainlink price. Not guaranteed: the minimum you get is shown before you confirm. The SaveEZ pool route buys straight into your vault.";

function Monogram({ name, quiet }: { name: string; quiet?: boolean }) {
  return (
    <span aria-hidden className={cx("inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-xs text-caption font-semibold", quiet ? "bg-sunken text-muted" : "bg-ink text-on-primary")}>
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

function GasIcon() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" width="12" height="12" className="shrink-0">
      <path d="M3 14V3.5A1.5 1.5 0 0 1 4.5 2h4A1.5 1.5 0 0 1 10 3.5V14M2 14h9M10 6h1.5a1 1 0 0 1 1 1v4.5a1 1 0 0 0 2 0V5.5L12.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 5h3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

function CardBody({ o, ticker, decimals, side }: { o: RouteOption; ticker: string; decimals: number; side: ReactNode }) {
  const compare = !o.selectable;
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={cx("figure text-heading break-words", compare ? "text-ink-soft" : "text-ink")}>
            {o.amountOut > 0n ? fmtTokens(o.amountOut, decimals, 6) : "…"} <span className="text-small font-medium text-muted">{ticker}</span>
          </p>
          <p className="text-caption tabular-nums text-muted">{o.usdValue !== null ? `≈ ${fmtUsd(o.usdValue, 2)}` : "Value not known"}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">{side}</div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted">
        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-ink-soft">
          <Monogram name={o.name} quiet={compare} />
          {o.name}
        </span>
        {o.rate && <span className="tabular-nums">{o.rate}</span>}
        {o.gasUsd !== undefined && (
          <span className="inline-flex items-center gap-1 tabular-nums" title="Network cost, paid in ETH">
            <GasIcon />
            <span className="sr-only">Network cost </span>
            {fmtGasUsd(o.gasUsd)}
          </span>
        )}
      </div>
    </>
  );
}

export function RoutePicker({
  list,
  selected,
  onSelect,
  ticker,
  decimals,
  refresh,
  loading,
  error,
  empty,
  tip = VALUE_TIP,
}: {
  list: RouteList;
  selected: RouteId | null;
  onSelect: (id: RouteId) => void;
  ticker: string;
  decimals: number;
  /** Live re-quote ring; null where there are no live quotes (testnet). */
  refresh: Refresh | null;
  loading?: boolean;
  error?: string | null;
  /** Shown instead of the list while no amount is entered. */
  empty?: string;
  /** What the (i) next to "Estimated" says (the Invest page words it for the test network). */
  tip?: string;
}) {
  const name = useId();
  const single = list.options.length === 1 && list.unquoted.length === 0;
  return (
    <section aria-label="Routes" className="space-y-2.5">
      <div className="flex items-center justify-between gap-3">
        <p className="inline-flex items-center gap-1.5 text-small font-medium text-ink-soft">
          {single ? "Route" : "Choose a route"}
          <Badge>Estimated</Badge>
          <InfoTip label="Estimated">{tip}</InfoTip>
        </p>
        {refresh && !empty && <LiveRefresh what="Estimates" {...refresh} />}
      </div>

      {empty ? (
        <p className="rounded-md bg-sunken px-3.5 py-3 text-small text-muted">{empty}</p>
      ) : (
        <>
          {loading && list.options.length <= 1 && (
            <div aria-hidden className="space-y-2">
              <Skeleton className="h-[74px] rounded-md" />
              <Skeleton className="h-[74px] rounded-md" />
            </div>
          )}
          <div role="radiogroup" aria-label="Routes" className="space-y-2">
            {list.options.map((o) => {
              const badges = (
                <>
                  {o.best && <Badge tone="grow">Best return</Badge>}
                  {o.basis === "price" && !single && (
                    <span className="inline-flex items-center gap-1">
                      <Badge>From price</Badge>
                      <InfoTip label="From price">No live pool quote right now, so this is worked out from the {o.id === "saveez" ? "oracle" : "reference"} price and leaves out price impact.</InfoTip>
                    </span>
                  )}
                </>
              );
              if (!o.selectable) {
                return (
                  <div key={o.id} className="rounded-md border border-line-soft bg-surface px-3.5 py-3">
                    <CardBody
                      o={o}
                      ticker={ticker}
                      decimals={decimals}
                      side={
                        <>
                          {badges}
                          <span className="inline-flex items-center gap-1">
                            <Badge>Compare only</Badge>
                            <InfoTip label={`${o.name}, compare only`}>{o.note ?? "Shown to compare."}</InfoTip>
                          </span>
                        </>
                      }
                    />
                  </div>
                );
              }
              const on = selected === o.id;
              return (
                <label
                  key={o.id}
                  className={cx(
                    "block cursor-pointer rounded-md border px-3.5 py-3 transition-colors duration-150 motion-reduce:transition-none",
                    "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus",
                    on ? "border-ink bg-surface ring-1 ring-ink" : "border-line bg-surface hover:border-line-strong",
                  )}
                >
                  <input type="radio" name={name} value={o.id} checked={on} onChange={() => onSelect(o.id)}
                    aria-label={`${o.name}: estimated ${o.amountOut > 0n ? fmtTokens(o.amountOut, decimals, 6) : "unknown"} ${ticker}${o.best ? ", best return" : ""}`}
                    className="sr-only"
                  />
                  <CardBody
                    o={o}
                    ticker={ticker}
                    decimals={decimals}
                    side={
                      <>
                        {badges}
                        <span aria-hidden className={cx("inline-flex h-4 w-4 items-center justify-center rounded-full border", on ? "border-ink bg-ink" : "border-line-strong")}>
                          {on && <span className="h-1.5 w-1.5 rounded-full bg-on-primary" />}
                        </span>
                      </>
                    }
                  />
                </label>
              );
            })}
          </div>
          {list.unquoted.length > 0 && (
            <p className="text-caption text-muted">
              Also checked: {list.unquoted.map((u) => `${u.name} (${u.label})`).join(", ")}.
            </p>
          )}
          {error && list.options.length <= 1 && <p className="text-caption text-muted">Live quotes are not available right now. {list.options.length ? "The route below still works." : "Try again in a minute."}</p>}
          {!single && <p className="text-caption text-muted">Every route is one swap on {CHAIN_LABEL} and settles in seconds.</p>}
        </>
      )}
    </section>
  );
}
