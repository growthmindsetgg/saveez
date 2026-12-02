import type { ReactNode } from "react";
import { cx } from "@/components/styles";

/**
 * Allocation donut (DIRECTION-V3 6.7.2): 168px, a 16px ring, 2px gaps in the card's surface colour, the
 * one-hue data ramp by weight (largest first), more than five parts folded into "Other". The centre holds
 * the total; the legend beside it always carries the numbers, so nothing depends on telling ramp steps
 * apart. Static: no motion. Server-safe (no hooks).
 */

export type DonutPart = {
  key: string;
  label: string;
  /** Weight (any unit; only ratios matter). */
  value: number;
  /** Shown in the legend next to the percentage, for example "$1,240.00". */
  valueText?: string;
  icon?: ReactNode;
};

const RAMP = ["var(--data-1)", "var(--data-2)", "var(--data-3)", "var(--data-4)", "var(--data-5)"];
const MAX_PARTS = 5;

/** Largest first; past five parts the rest fold into one "Other" part (data-5). */
export function foldParts(parts: DonutPart[]): DonutPart[] {
  const sorted = parts.filter((p) => p.value > 0).sort((a, b) => b.value - a.value);
  if (sorted.length <= MAX_PARTS) return sorted;
  const head = sorted.slice(0, MAX_PARTS - 1);
  const rest = sorted.slice(MAX_PARTS - 1);
  return [...head, { key: "other", label: `Other (${rest.length})`, value: rest.reduce((a, p) => a + p.value, 0) }];
}

export const rampColor = (i: number) => RAMP[Math.min(i, RAMP.length - 1)];

export function Donut({
  parts,
  center,
  centerLabel,
  size = 168,
  stroke = 16,
}: {
  parts: DonutPart[];
  center: ReactNode;
  centerLabel: string;
  size?: number;
  stroke?: number;
}) {
  const shown = foldParts(parts);
  const total = shown.reduce((a, p) => a + p.value, 0);
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const gap = shown.length > 1 ? 2 : 0;
  let offset = 0;
  const label = shown.map((p) => `${p.label} ${total > 0 ? Math.round((p.value / total) * 100) : 0}%`).join(", ");
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} className="-rotate-90" role="img" aria-label={`Allocation: ${label || "nothing yet"}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--data-empty)" strokeWidth={stroke} />
        {total > 0 &&
          shown.map((p, i) => {
            const len = (p.value / total) * c;
            const dash = Math.max(0, len - gap);
            const el = (
              <circle
                key={p.key}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={rampColor(i)}
                strokeWidth={stroke}
                strokeDasharray={`${dash} ${c - dash}`}
                strokeDashoffset={-offset}
              />
            );
            offset += len;
            return el;
          })}
      </svg>
      {/* Satin on the ring (FINISH-LAYER R9): one static highlight from the top-left, masked to the ring so
          the 2px surface gaps stay visible. No SVG ids, server-safe. */}
      {total > 0 && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-full"
          style={{
            background: "radial-gradient(80% 80% at 30% 15%, var(--gloss), transparent 60%)",
            WebkitMask: `radial-gradient(circle closest-side, transparent calc(100% - ${stroke}px), #000 calc(100% - ${stroke - 0.5}px), #000 calc(100% - 0.5px), transparent 100%)`,
            mask: `radial-gradient(circle closest-side, transparent calc(100% - ${stroke}px), #000 calc(100% - ${stroke - 0.5}px), #000 calc(100% - 0.5px), transparent 100%)`,
          }}
        />
      )}
      <div className="absolute inset-0 grid place-items-center text-center">
        <div>
          <div className="figure text-title text-ink">{center}</div>
          <div className="text-caption text-muted">{centerLabel}</div>
        </div>
      </div>
    </div>
  );
}

/** The legend list beside a donut: swatch, icon, name, percentage and value, tabular. */
export function DonutLegend({ parts, className = "" }: { parts: DonutPart[]; className?: string }) {
  const shown = foldParts(parts);
  const total = shown.reduce((a, p) => a + p.value, 0);
  return (
    <ul className={cx("grid min-w-0 gap-2.5", className)}>
      {shown.map((p, i) => (
        <li key={p.key} className="flex min-w-0 items-center gap-2.5 text-small">
          <i aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-xs" style={{ background: rampColor(i) }} />
          {p.icon}
          <span className="min-w-0 flex-1 truncate text-ink">{p.label}</span>
          <span className="shrink-0 tabular-nums text-muted">{total > 0 ? ((p.value / total) * 100).toFixed(1) : "0.0"}%</span>
          {p.valueText && <span className="figure w-24 shrink-0 text-right text-ink">{p.valueText}</span>}
        </li>
      ))}
    </ul>
  );
}
