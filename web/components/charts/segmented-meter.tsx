import { cx } from "@/components/styles";

/**
 * Segmented meter (DIRECTION-V3 6.7.4): a row of short bars, filled from the left, for a budget, a
 * coverage count or a borrow limit. The value and the limit are always written next to it as text
 * (`label`), so the bars are only a picture of the number. Static; server-safe.
 */
export function SegmentedMeter({
  value,
  max,
  segments = 24,
  tone = "data",
  label,
  className = "",
}: {
  /** How much is used or covered, in the same unit as `max`. */
  value: number;
  max: number;
  /** Number of bars (one per payday for coverage, up to 24). */
  segments?: number;
  tone?: "data" | "warn" | "danger";
  /** Spoken and visible meaning, for example "$1,240 of $3,000" or "Covers 3 paydays". */
  label: string;
  className?: string;
}) {
  const n = Math.max(1, Math.round(segments));
  const filled = max > 0 ? Math.max(0, Math.min(n, Math.round((value / max) * n))) : 0;
  const fill = tone === "danger" ? "bg-danger" : tone === "warn" ? "bg-warn-dot" : "bg-data-1";
  return (
    <span
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(value, max)}
      aria-valuetext={label}
      className={cx("inline-flex h-5 items-stretch gap-0.5", className)}
    >
      {Array.from({ length: n }, (_, i) => (
        <i key={i} aria-hidden className={cx("w-1 rounded-[1px]", i < filled ? cx("gloss-pill", fill) : "bg-data-empty")} />
      ))}
    </span>
  );
}
