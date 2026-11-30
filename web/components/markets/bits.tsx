import type { Impact, Liquidity, RefPrice, Tier } from "@/lib/server/aggregator/types";
import { Badge, Notice, cx } from "@/components/ui";
import { BUY_OFF_NOTE, fmtSignedPct, impactTone, LIQUIDITY_LABEL, premiumTone, TIER_LABEL, TONE_TEXT } from "./format";

/** Premium vs the Chainlink reference, always signed, coloured by cost. */
export function Premium({ value, className = "" }: { value: number | null | undefined; className?: string }) {
  const tone = premiumTone(value);
  return (
    <span className={cx("tabular-nums font-bold", TONE_TEXT[tone], className)}>
      {fmtSignedPct(value)}
      {value !== null && value !== undefined && <span className="sr-only">{value > 0 ? " above the reference" : value < 0 ? " below the reference" : ""}</span>}
    </span>
  );
}

/** Price impact of a buy against the DEX price. "Snapshot" marks the recorded value from the asset list. */
export function ImpactValue({ impact, className = "" }: { impact: Impact | undefined; className?: string }) {
  if (!impact) return <span className={cx("text-muted", className)}>–</span>;
  return (
    <span className={cx("tabular-nums font-bold", TONE_TEXT[impactTone(impact)], className)}>
      {fmtSignedPct(impact.pct)}
      {impact.source === "snapshot" && (
        <span className="ml-1 text-[11px] font-semibold text-muted">
          snapshot<span className="sr-only">: a recorded on-chain quote from the SaveEZ asset list, not live</span>
        </span>
      )}
    </span>
  );
}

/** "Live" when the reference is fresh, else the day the price is from ("Market closed, price from Fri"). */
export function Freshness({ reference }: { reference: RefPrice | null | undefined }) {
  if (!reference) return <Badge>No reference</Badge>;
  if (reference.freshness.fresh) return <Badge tone="grow">{reference.freshness.label}</Badge>;
  return <Badge tone="warn">{reference.freshness.label}</Badge>;
}

const LEVEL: Record<Liquidity, number> = { deep: 3, ok: 2, thin: 1, none: 0, unknown: 0 };

/** Three blocks filled by depth (price impact of a 1,000 USDG buy). */
export function LiquidityMeter({ liquidity }: { liquidity: Liquidity }) {
  const n = LEVEL[liquidity];
  const fill = liquidity === "thin" ? "bg-warn" : liquidity === "none" ? "bg-danger" : "bg-ink";
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className="inline-flex gap-[3px]">
        {[1, 2, 3].map((i) => (
          <span key={i} className={cx("h-3 w-2 rounded-[2px] border border-outline", i <= n ? fill : "bg-sunken")} />
        ))}
      </span>
      <span className="text-[12.5px] font-semibold text-ink-soft">{LIQUIDITY_LABEL[liquidity]}</span>
    </span>
  );
}

/** Tier badges: "Recurring buys" or "One-time buy" or "Listed", plus "Borrow" when a lending market has real money in it. */
export function TierBadges({ tier, borrowUsable }: { tier: Tier; borrowUsable: boolean }) {
  const tone = tier === "sip" || tier === "borrow" ? "brand" : "neutral";
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge tone={tone}>{TIER_LABEL[tier]}</Badge>
      {tier === "borrow" && borrowUsable && <Badge tone="grow">Borrow</Badge>}
    </span>
  );
}

export function BuyOffNotice() {
  return <Notice tone="info">{BUY_OFF_NOTE}</Notice>;
}

/** Attribution lines, required wherever a price or route is shown. */
export function Sources({ lines }: { lines: string[] }) {
  if (!lines.length) return null;
  return (
    <p className="text-[12px] leading-relaxed text-muted">
      {lines.map((l, i) => (
        <span key={l}>
          {i > 0 && " · "}
          {l}
        </span>
      ))}
    </p>
  );
}
