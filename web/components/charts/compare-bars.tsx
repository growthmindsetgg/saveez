import { cx } from "@/components/styles";

/**
 * Put in vs value (DIRECTION-V3 6.7.3): two 6px bars on one scale. What went in is hatched in a light
 * ramp step, what it is worth now is solid data-1. The numbers sit beside the bars as text; the bars are
 * a picture of them. Static; server-safe.
 */
export function CompareBars({
  putIn,
  value,
  putInText,
  valueText,
  className = "",
}: {
  putIn: number;
  value: number;
  putInText: string;
  valueText: string;
  className?: string;
}) {
  const max = Math.max(putIn, value, 1e-9);
  const w = (n: number) => `${Math.max(2, Math.min(100, (n / max) * 100))}%`;
  return (
    <div className={cx("grid gap-1.5 text-caption", className)} role="img" aria-label={`Put in ${putInText}, worth ${valueText} now`}>
      <div className="grid grid-cols-[64px_minmax(0,1fr)_auto] items-center gap-2" aria-hidden>
        <span className="text-muted">Put in</span>
        <span className="h-1.5 overflow-hidden rounded-full bg-data-empty">
          <span className="hatch block h-full rounded-full" style={{ width: w(putIn) }} />
        </span>
        <span className="tabular-nums text-muted">{putInText}</span>
      </div>
      <div className="grid grid-cols-[64px_minmax(0,1fr)_auto] items-center gap-2" aria-hidden>
        <span className="text-muted">Worth now</span>
        <span className="h-1.5 overflow-hidden rounded-full bg-data-empty">
          <span className="compare-value gloss-pill block h-full rounded-full bg-data-1" style={{ width: w(value) }} />
        </span>
        <span className="tabular-nums text-ink">{valueText}</span>
      </div>
    </div>
  );
}
