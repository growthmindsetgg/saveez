import type { Impact, Liquidity, RefPrice, Tier } from "@/lib/server/aggregator/types";
import { Badge, InfoTip, Notice, cx } from "@/components/ui";
import { BUY_OFF_NOTE, NONE, changeTone, fmtSignedPct, fmtSignedPctPoints, impactTone, LIQUIDITY_LABEL, premiumTone, tierLabel, tierTip, TONE_TEXT } from "./format";

/** Premium vs the Chainlink reference, always signed, coloured by cost. */
export function Premium({ value, className = "" }: { value: number | null | undefined; className?: string }) {
  const tone = premiumTone(value);
  return (
    <span className={cx("tabular-nums font-medium", TONE_TEXT[tone], className)}>
      {fmtSignedPct(value)}
      {value !== null && value !== undefined && <span className="sr-only">{value > 0 ? " above the reference" : value < 0 ? " below the reference" : ""}</span>}
    </span>
  );
}

/**
 * A 24h change: arrow, sign and colour together, never colour alone (DESIGN.md "Stats and money
 * figures"). `pct` is in percent points (HoodScan: 0.32 means +0.32%).
 */
export function Change({ pct, className = "" }: { pct: number | null | undefined; className?: string }) {
  const tone = changeTone(pct);
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return <span className={cx("text-muted", className)}>{NONE}</span>;
  return (
    <span className={cx("inline-flex items-center gap-1 whitespace-nowrap tabular-nums font-medium", TONE_TEXT[tone], className)}>
      {tone !== "muted" && (
        <svg aria-hidden viewBox="0 0 10 10" width="10" height="10" className={cx("shrink-0", tone === "danger" && "rotate-180")}>
          <path d="M5 1.5 9 8.5H1z" fill="currentColor" />
        </svg>
      )}
      {fmtSignedPctPoints(pct)}
    </span>
  );
}

/** Price impact of a buy against the DEX price. "Snapshot" marks the recorded value from the asset list. */
export function ImpactValue({ impact, className = "", quiet = false }: { impact: Impact | undefined; className?: string; /** Hide the visible "snapshot" word (the column's (i) says it once). */ quiet?: boolean }) {
  if (!impact) return <span className={cx("text-muted", className)}>{NONE}</span>;
  return (
    <span className={cx("tabular-nums font-medium", TONE_TEXT[impactTone(impact)], className)}>
      {fmtSignedPct(impact.pct)}
      {impact.source === "snapshot" && (
        <span className={quiet ? "sr-only" : "ml-1 text-caption font-medium text-muted"}>
          snapshot<span className="sr-only">: a recorded on-chain quote from the SaveEZ asset list, not live</span>
        </span>
      )}
    </span>
  );
}

/**
 * How fresh the Chainlink reference is, in the server's own words. A closed market is a normal state
 * (neutral, "Market closed, price from Fri"); warn only when the market is open and the feed is late.
 */
export function Freshness({ reference }: { reference: RefPrice | null | undefined }) {
  if (!reference) return <Badge>No price feed</Badge>;
  const f = reference.freshness;
  if (f.fresh) return <Badge tone="grow">{f.label}</Badge>;
  if (!f.marketOpen) return <Badge>{f.label}</Badge>;
  return <Badge tone="warn">{f.label}</Badge>;
}

/** True when a reference needs a warning: the market is open but the feed has not kept up. */
export const isLate = (r: RefPrice | null | undefined) => !!r && r.freshness.marketOpen && !r.freshness.fresh;

/** A small warn dot for a late feed in a dense row; the words are there for screen readers and on hover. */
export function LateDot({ reference }: { reference: RefPrice | null | undefined }) {
  if (!reference || !isLate(reference)) return null;
  return (
    <span className="inline-flex items-center" title={reference.freshness.label}>
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-warn" />
      <span className="sr-only">{`, ${reference.freshness.label}`}</span>
    </span>
  );
}

const LEVEL: Record<Liquidity, number> = { deep: 3, ok: 2, thin: 1, none: 0, unknown: 0 };

/** Three small bars filled by depth (price impact of a 1,000 USDG buy), plus the word. */
export function LiquidityMeter({ liquidity }: { liquidity: Liquidity }) {
  const n = LEVEL[liquidity];
  const fill = liquidity === "thin" ? "bg-warn" : liquidity === "none" ? "bg-danger" : "bg-ink-soft";
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className="inline-flex items-end gap-0.5">
        {[1, 2, 3].map((i) => (
          <span key={i} className={cx("w-1 rounded-xs", i === 1 ? "h-1.5" : i === 2 ? "h-2.5" : "h-3.5", i <= n ? fill : "bg-line-strong/40")} />
        ))}
      </span>
      <span className="text-caption font-medium text-ink-soft">{LIQUIDITY_LABEL[liquidity]}</span>
    </span>
  );
}

/** The tier as a neutral badge: "Invest + borrow", "Invest", "Buy once" or "Info only". */
export function TierBadge({ tier, borrowUsable, withTip = false }: { tier: Tier; borrowUsable: boolean; withTip?: boolean }) {
  const label = tierLabel(tier, borrowUsable);
  return (
    <span className="inline-flex items-center gap-1">
      <Badge>{label}</Badge>
      {withTip && <InfoTip label={`${label} tier`}>{tierTip(tier, borrowUsable)}</InfoTip>}
    </span>
  );
}

export function BuyOffNotice() {
  return <Notice tone="info">{BUY_OFF_NOTE}</Notice>;
}

/** Attribution lines, required wherever a price or route is shown. */
/** The same source lines, behind an (i) after a short label. */
export function SourcesTip({ lines, label = "Sources" }: { lines: string[]; label?: string }) {
  if (!lines.length) return null;
  return <InfoTip label={label}>{lines.join(" · ")}</InfoTip>;
}

export function Sources({ lines }: { lines: string[] }) {
  if (!lines.length) return null;
  return (
    <p className="text-caption text-muted">
      {lines.map((l, i) => (
        <span key={l}>
          {i > 0 && " · "}
          {l}
        </span>
      ))}
    </p>
  );
}
