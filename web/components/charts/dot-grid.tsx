import { cx } from "@/components/styles";

/**
 * The signature dot grid (DIRECTION-V3 6.7.1): a picture of a plan's progress, built only from two
 * integers, buys done and buys left. Up to 52 buys: one dot per buy. Above 52: always 52 dots, each
 * standing for about N/52 buys. Filled dots are done, the next dot is a ring, the rest are empty.
 * The text next to it is the real value; the dots are decorative (role="img" with the same words).
 * Static: nothing animates. `onInk` draws it for an ink ground (filled dots in chartreuse).
 *
 * Server-safe (no hooks), so marketing pages can render it.
 */
export function DotGrid({
  done,
  left,
  perRow = 13,
  onInk = false,
  label,
  className = "",
}: {
  done: number;
  left: number;
  /** Dots per row: 13 or 26. */
  perRow?: 13 | 26;
  onInk?: boolean;
  /** Spoken description; defaults to "N of M buys done". */
  label?: string;
  className?: string;
}) {
  const total = Math.max(0, done + left);
  const dots = Math.min(total, 52);
  const filled = total <= 52 ? done : Math.floor((52 * done) / Math.max(total, 1));
  const next = left > 0 ? filled : -1;
  return (
    <span
      role="img"
      aria-label={label ?? `${done} of ${total} buys done`}
      className={cx("grid w-max gap-1", className)}
      style={{ gridTemplateColumns: `repeat(${Math.min(perRow, Math.max(dots, 1))}, 8px)` }}
    >
      {Array.from({ length: dots }, (_, i) => (
        <i
          key={i}
          aria-hidden
          className={cx(
            "h-2 w-2 rounded-full",
            i < filled
              ? onInk
                ? "bead bg-brand"
                : "bead bg-data-1"
              : i === next
                ? onInk
                  ? "shadow-[inset_0_0_0_1.5px_var(--brand)]"
                  : "shadow-[inset_0_0_0_1.5px_var(--data-1)]"
                : onInk
                  ? "bg-rail-line"
                  : "bg-data-empty",
          )}
        />
      ))}
    </span>
  );
}

/** "Each dot is about 10 buys" for plans longer than 52 buys, else nothing. */
export function dotScaleNote(total: number): string | null {
  if (total <= 52) return null;
  return `Each dot is about ${Math.round(total / 52)} buys`;
}
