"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { AssetIcon, Badge, InfoTip, LabelTip, Notice, cx } from "@/components/ui";
import { ASSETS } from "@/lib/contracts";
import type {
  Certainty,
  Confidence,
  Fact,
  Levels,
  Reasoned,
  View,
} from "@/lib/research/types";
import {
  BETA_LABEL,
  CERTAINTY_LABEL,
  VIEW_LABEL,
  isDisplayable,
} from "@/lib/research/types";
import { universeAsset } from "@/lib/research/universe";
import { getWeekly, type Loaded } from "./api";

/* ---------------------------------------------------------------------------------------------
   Data loading
--------------------------------------------------------------------------------------------- */


/**
 * A source link only when it is a well-formed https URL. Sources are already cleaned upstream and
 * React escapes attributes; this is a second line of defence against javascript: or data: links.
 */
export function httpsUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === "https:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

export type LoadState<T> =
  | { status: "loading" }
  | { status: "error"; error: string }
  | ({ status: "ready" } & Loaded<T>);

/** Runs a loader once (and again when `key` changes). */
export function useLoad<T>(
  load: () => Promise<Loaded<T>>,
  key: string,
): LoadState<T> {
  const [state, setState] = useState<{ key: string; s: LoadState<T> } | null>(
    null,
  );
  useEffect(() => {
    let live = true;
    load()
      .then((r) => live && setState({ key, s: { status: "ready", ...r } }))
      .catch(
        (e: unknown) =>
          live &&
          setState({
            key,
            s: {
              status: "error",
              error:
                e instanceof Error ? e.message : "Could not load the research.",
            },
          }),
      );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state?.key === key ? state.s : { status: "loading" };
}

/** The latest approved Monday report (or the labelled sample). */
export const useWeekly = () => useLoad(() => getWeekly(), "weekly");

/* ---------------------------------------------------------------------------------------------
   Navigation inside Research
--------------------------------------------------------------------------------------------- */

const TABS = [
  { href: "/research", label: "Weekly report" },
  { href: "/themes", label: "Themes" },
  { href: "/research/portfolio", label: "Portfolio check" },
  { href: "/research/plans", label: "Plans" },
];

export function ResearchTabs() {
  const path = usePathname();
  // "Weekly report" stays active on asset pages (/research/AAPL).
  const active = (href: string) =>
    href === "/research"
      ? !TABS.slice(1).some((t) => path.startsWith(t.href)) &&
        !path.startsWith("/research/review")
      : path.startsWith(href);
  return (
    <nav aria-label="Research sections" className="print:hidden">
      {/* Two by two on phones (no sideways scroll bar cutting off "Plans"), one row from sm up. */}
      <ul className="grid grid-cols-2 gap-1 sm:inline-flex">
        {TABS.map((t) => (
          <li key={t.href}>
            <Link
              href={t.href}
              aria-current={active(t.href) ? "page" : undefined}
              className={cx(
                // Flat nav: the current section is ink on sunken, never chartreuse (docs/DESIGN.md section 2).
                "flex min-h-11 w-full items-center justify-center whitespace-nowrap rounded-md border px-3.5 text-small font-semibold transition-colors duration-150 sm:inline-flex sm:min-h-9 sm:w-auto",
                active(t.href)
                  ? "border-line bg-sunken text-ink"
                  : "border-transparent text-muted hover:bg-hover hover:text-ink",
              )}
            >
              {t.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/* ---------------------------------------------------------------------------------------------
   Honesty labels
--------------------------------------------------------------------------------------------- */

/** Shown on every Research page whenever the data is the labelled sample, not a live run. */
export function SampleBanner({
  show,
  what = "research",
  why,
  children,
}: {
  show: boolean;
  what?: string;
  why?: string;
  children?: ReactNode;
}) {
  if (!show) return null;
  return (
    <div
      role="status"
      className="flex flex-col items-start gap-1.5 sm:flex-row sm:gap-2.5 rounded-lg border border-current/20 bg-warn-soft px-3.5 py-3 text-small text-warn"
    >
      {/* A plain bold label: a warn badge on the warn ground was invisible and only indented the words. */}
      <span className="shrink-0 font-semibold">Sample data</span>
      {children ? (
        <span>{children}</span>
      ) : (
        <span>
          This {what} is an example to show the layout. Every number, date and
          event in it is made up. The first real report comes out on a Monday.{why ? ` ${why}` : ""}
        </span>
      )}
    </div>
  );
}

/** Shown on the weekly report and asset pages until the quality bar has held for four Mondays. */
export function BetaBanner({ show = true }: { show?: boolean }) {
  if (!show) return null;
  return (
    <div
      role="note"
      className="flex flex-col items-start gap-1.5 sm:flex-row sm:gap-2.5 rounded-lg border border-line bg-sunken px-3.5 py-3 text-small text-ink-soft"
    >
      <Badge>Beta</Badge>
      <span>
        {BETA_LABEL.replace(/^Beta: (.)/, (_, c: string) => c.toUpperCase())}
      </span>
    </div>
  );
}

/**
 * The research page's one disclaimer line. Short on purpose, but it keeps every point that must stay
 * visible: not advice, AI parts are marked, past calls can be wrong and tokenized assets can lose
 * value, and no offer to US persons or restricted countries. (The longer shared wording,
 * RESEARCH_DISCLAIMER in lib/research/types.ts, is still used by the API and agents.)
 */
export const RESEARCH_PAGE_DISCLAIMER = [
  "Research only, not financial advice.",
  "AI-written parts are marked. Past calls can be wrong and tokenized assets can lose value. Robinhood stock tokens are not offered to US persons or in restricted countries.",
] as const;

export function Disclaimer({ className = "" }: { className?: string }) {
  return (
    <p className={cx("text-caption text-muted", className)}>
      <span className="font-medium text-warn">{RESEARCH_PAGE_DISCLAIMER[0]}</span> {RESEARCH_PAGE_DISCLAIMER[1]}
    </p>
  );
}

/** Marks text written by the model. Neutral, not chartreuse: it is a label, not a call to act. */
export function AiLabel() {
  return (
    <span title="Written by an AI model from the cited facts. It can be wrong." className="inline-flex">
      <Badge>AI-written</Badge>
    </span>
  );
}

/** Marks numbers made by code, each with a source and time. */
export function DataLabel({ tip }: { tip?: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1">
      <Badge tone="neutral">Data</Badge>
      {tip && <InfoTip label="Where this data comes from">{tip}</InfoTip>}
    </span>
  );
}

const TIME_FMT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});
const DATE_FMT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function fmtTime(iso: string) {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : `${TIME_FMT.format(d)} UTC`;
}
export function fmtDate(iso: string) {
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  return isNaN(d.getTime()) ? iso : DATE_FMT.format(d);
}
export const fmtPct = (x: number, signed = false) =>
  `${signed && x > 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;

export function AsOf({ at, label = "As of" }: { at: string; label?: string }) {
  return (
    <span className="text-caption text-muted">
      {label} <time dateTime={at}>{fmtTime(at)}</time>
    </span>
  );
}

/* ---------------------------------------------------------------------------------------------
   Views and conviction
--------------------------------------------------------------------------------------------- */

const VIEW_TONE: Record<View, "grow" | "neutral" | "warn" | "danger"> = {
  accumulate: "grow",
  hold: "neutral",
  reduce: "danger",
  "avoid-new-buys": "warn",
};
const VIEW_TIP: Record<View, string> = {
  accumulate:
    "The research sees this as a place where regular buying fits this week. General research for every reader, not an instruction.",
  hold: "No change in the research view this week.",
  reduce:
    "The research leans against adding and sees more downside than upside this week. It is not an instruction to sell.",
  "avoid-new-buys":
    "The research sees no case for new money this week. It never says to sell what anyone holds.",
};

export function ViewBadge({
  view,
  withTip = false,
}: {
  view: View;
  withTip?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-1">
      <Badge tone={VIEW_TONE[view]}>
        <span className="sr-only">This week&apos;s view: </span>
        {VIEW_LABEL[view]}
      </Badge>
      {withTip && (
        <InfoTip label={`${VIEW_LABEL[view]} view`}>{VIEW_TIP[view]}</InfoTip>
      )}
    </span>
  );
}

const CONF_N: Record<Confidence, number> = { low: 1, medium: 2, high: 3 };
export function ConvictionMeter({
  conviction,
  label = "Conviction",
}: {
  conviction: Confidence;
  label?: string;
}) {
  const n = CONF_N[conviction];
  return (
    <span
      className="inline-flex items-center gap-1.5 text-caption text-muted"
      role="img"
      aria-label={`${label} ${conviction}`}
    >
      <span aria-hidden className="inline-flex gap-0.5">
        {[1, 2, 3].map((i) => (
          <i
            key={i}
            className={cx(
              "h-2.5 w-1.5 rounded-xs",
              i <= n ? "bg-ink-soft" : "bg-press",
            )}
          />
        ))}
      </span>
      <span aria-hidden className="capitalize">
        {conviction}
      </span>
    </span>
  );
}

/** View chip plus conviction, the compact form used on cards and tables. */
export function ViewChip({
  view,
  conviction,
  withTip = false,
}: {
  view: View;
  conviction: Confidence;
  withTip?: boolean;
}) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <ViewBadge view={view} withTip={withTip} />
      <ConvictionMeter conviction={conviction} />
    </span>
  );
}

/* ---------------------------------------------------------------------------------------------
   Assets
--------------------------------------------------------------------------------------------- */

export function ResearchAssetIcon({
  assetId,
  size = 32,
}: {
  assetId: string;
  size?: number;
}) {
  const a = ASSETS.find((x) => x.symbol === assetId);
  if (a) return <AssetIcon asset={a} size={size} />;
  const u = universeAsset(assetId);
  return <AssetIcon icon={u?.underlying ?? assetId} size={size} />;
}

export function assetName(assetId: string) {
  return (
    universeAsset(assetId)?.name ??
    ASSETS.find((a) => a.symbol === assetId)?.name ??
    assetId
  );
}

export const fmtUsd = (v: number) =>
  `$${v.toLocaleString("en-US", { minimumFractionDigits: v >= 1000 ? 0 : 2, maximumFractionDigits: v < 10 ? 4 : v >= 1000 ? 0 : 2 })}`;

/** Buy zone and invalidation, computed in code. */
export function LevelsRow({
  levels,
  compact = false,
  at,
}: {
  levels: Levels;
  compact?: boolean;
  at?: string;
}) {
  return (
    <div
      className={cx(
        "flex flex-wrap items-center gap-x-4 gap-y-1",
        compact ? "text-caption" : "text-small",
      )}
    >
      <span className="whitespace-nowrap">
        <span className="text-muted">Buy zone</span>{" "}
        {levels.buyZone ? (
          <span className="font-medium tabular-nums text-grow">
            {fmtUsd(levels.buyZone.low)} to {fmtUsd(levels.buyZone.high)}
          </span>
        ) : (
          <span className="text-muted">none this week</span>
        )}
      </span>
      <span className="whitespace-nowrap">
        <span className="text-muted">Invalidation</span>{" "}
        <span className="font-medium tabular-nums text-danger">
          {fmtUsd(levels.invalidation)}
        </span>
      </span>
      <InfoTip label="How the levels were computed">
        {levels.basis} Computed in code from price data, not by the AI.
        {at ? ` Data as of ${fmtTime(at)}.` : ""}
      </InfoTip>
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------
   Facts and reasons
--------------------------------------------------------------------------------------------- */

function factValue(f: Fact) {
  if (typeof f.value === "number")
    return f.unit === "USD"
      ? fmtUsd(f.value)
      : `${f.value.toLocaleString("en-US")}${f.unit ? ` ${f.unit}` : ""}`;
  return `${f.value}${f.unit ? ` ${f.unit}` : ""}`;
}

const CERTAINTY_TONE: Record<Certainty, "grow" | "neutral" | "warn"> = {
  confirmed: "grow",
  reported: "neutral",
  speculation: "warn",
};
const CERTAINTY_TIP: Record<Certainty, string> = {
  confirmed:
    "Confirmed: from an official source, a company release, a filing or a scheduled calendar event.",
  reported:
    "Reported: a news outlet reports it; it is not the primary source.",
  speculation:
    "Speculation: a rumour, an expectation or an opinion, not a confirmed fact.",
};

/**
 * Catalyst label of a news item, filing or calendar event, set in code from the source. Renders
 * nothing for a missing or unknown value (reports stored before labels existed).
 */
export function CertaintyBadge({ certainty }: { certainty?: string }) {
  const c = certainty as Certainty | undefined;
  if (!c || !Object.hasOwn(CERTAINTY_LABEL, c)) return null;
  return (
    <span title={CERTAINTY_TIP[c]} className="inline-flex">
      <Badge tone={CERTAINTY_TONE[c]}>
        <span className="sr-only">Catalyst label: </span>
        {CERTAINTY_LABEL[c]}
      </Badge>
    </span>
  );
}

/** One fact with its value, source (linked when there is a link) and time. */
export function FactLine({ fact }: { fact: Fact }) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-caption text-muted">
      <CertaintyBadge certainty={fact.certainty} />
      <span className="text-ink-soft">{fact.label}:</span>
      <span className="font-medium tabular-nums text-ink">
        {factValue(fact)}
      </span>
      <span aria-hidden>·</span>
      {httpsUrl(fact.source.url) ? (
        <a
          href={httpsUrl(fact.source.url)}
          target="_blank"
          rel="noreferrer"
          className="underline decoration-line underline-offset-2 hover:text-ink hover:decoration-ink"
        >
          {fact.source.name}
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      ) : (
        <span>{fact.source.name}</span>
      )}
      <span aria-hidden>·</span>
      <time dateTime={fact.asOf}>{fmtTime(fact.asOf)}</time>
      {fact.quote && (
        <span className="w-full italic">&ldquo;{fact.quote}&rdquo;</span>
      )}
    </li>
  );
}

/** Cited facts behind a "Data" toggle, so each point can be checked against its source and time. */
export function CitedFacts({ ids, facts }: { ids: string[]; facts: Fact[] }) {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const cited = ids
    .map((id) => byId.get(id))
    // Facts marked not for display (licence) are never shown.
    .filter((f): f is Fact => Boolean(f) && isDisplayable(f as Fact));
  if (cited.length === 0) return null;
  return (
    <details className="group mt-1.5">
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-caption text-muted hover:text-ink sm:min-h-8 [&::-webkit-details-marker]:hidden">
        <Badge tone="neutral">Data</Badge>
        <span>
          {cited.length} {cited.length === 1 ? "source" : "sources"}
        </span>
        <span aria-hidden className="transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none">
          ›
        </span>
      </summary>
      <ul className="mt-1.5 space-y-1" aria-label="Cited facts">
        {cited.map((f) => (
          <FactLine key={f.id} fact={f} />
        ))}
      </ul>
    </details>
  );
}

/** A list of AI-written points, each with the facts it cites behind a "Data" toggle. */
export function ReasonList({
  items,
  facts,
  empty = "Nothing here this week.",
}: {
  items: Reasoned[];
  facts: Fact[];
  empty?: string;
}) {
  if (items.length === 0)
    return <p className="text-small text-muted">{empty}</p>;
  return (
    <ul className="divide-y divide-line-soft">
      {items.map((r, i) => (
        <li key={i} className="py-3 first:pt-0 last:pb-0">
          {/* Body text at a readable measure, like a printed research note. */}
          <p className="text-body text-ink">{r.text}</p>
          <CitedFacts ids={r.factIds} facts={facts} />
        </li>
      ))}
    </ul>
  );
}

/** A small heading row inside a card or part: title, then the AI or Data label. */
export function SubHead({
  children,
  ai = false,
  data = false,
  dataTip,
  level = 3,
}: {
  children: ReactNode;
  ai?: boolean;
  data?: boolean;
  dataTip?: ReactNode;
  /** Heading level: 3 under a section heading, 4 inside a part that has its own h3. */
  level?: 3 | 4;
}) {
  const H = level === 4 ? "h4" : "h3";
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2">
      <H className="text-small font-semibold text-ink">{children}</H>
      {ai && <AiLabel />}
      {data && <DataLabel tip={dataTip} />}
    </div>
  );
}

/**
 * A section of a research page, like a heading in a printed weekly report: a display heading, the
 * AI or Data label, an optional dated line, then the content. Cards go inside only where they help
 * (a table, the view).
 */
export function ReportSection({
  id,
  title,
  ai = false,
  data = false,
  dataTip,
  tip,
  meta,
  children,
}: {
  /** Used for aria-labelledby, so it must be unique on the page. */
  id: string;
  title: string;
  ai?: boolean;
  data?: boolean;
  dataTip?: ReactNode;
  /** A short explanation behind an (i) after the title. */
  tip?: ReactNode;
  /** A muted line under the heading, for example the date it was written. */
  meta?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="min-w-0 pt-2">
      <div className="mb-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 id={id} className="font-display text-title text-ink">
            <LabelTip label={title} tip={tip} />
          </h2>
          {ai && <AiLabel />}
          {data && <DataLabel tip={dataTip} />}
        </div>
        {meta && <p className="mt-1.5 text-caption text-muted">{meta}</p>}
      </div>
      {children}
    </section>
  );
}

/** One part inside a ReportSection: a hairline above, an h3 with its label, then the content. */
export function ReportPart({
  title,
  ai = false,
  data = false,
  dataTip,
  tip,
  first = false,
  children,
}: {
  title: string;
  ai?: boolean;
  data?: boolean;
  dataTip?: ReactNode;
  tip?: ReactNode;
  /** The first part right under the section heading has no hairline above it. */
  first?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cx("min-w-0", !first && "mt-6 border-t border-line pt-6")}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className="text-subhead font-semibold text-ink">
          <LabelTip label={title} tip={tip} />
        </h3>
        {ai && <AiLabel />}
        {data && <DataLabel tip={dataTip} />}
      </div>
      {children}
    </div>
  );
}

export function UniverseWarning({ assetId }: { assetId: string }) {
  const note = universeAsset(assetId)?.note;
  if (!note) return null;
  return <Notice tone="warn">{note}</Notice>;
}

export function LoadError({ error }: { error: string }) {
  return (
    <Notice tone="danger">
      <span role="alert">{error}</span>
    </Notice>
  );
}

export const NOT_COVERED =
  "Not covered: research covers borrowable assets only.";

export function NotCoveredBadge() {
  return <Badge tone="neutral">Not covered</Badge>;
}

/** Monday of the current week (UTC), "YYYY-MM-DD". */
export function thisMonday(now = new Date()) {
  const d = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
