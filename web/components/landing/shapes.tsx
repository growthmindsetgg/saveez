import type { CSSProperties } from "react";
import { cx } from "@/components/styles";

/**
 * Decorative block shapes for the landing page: outlined chartreuse blocks, coins and pills that
 * float gently (fx-float fx-loop, stopped under reduced motion). Purely decorative, hidden from
 * screen readers. Place them inside a container that clips overflow.
 */
export type ShapeKind = "coin" | "block" | "pill" | "plus" | "ring" | "bar";

const BOX = "border-2 border-outline shadow-hard-2";

export function Shape({
  kind,
  className = "",
  i = 0,
  r = 0,
  size = 56,
  tone = "brand",
  still = false,
}: {
  kind: ShapeKind;
  className?: string;
  /** Stagger index for the float. */
  i?: number;
  /** Resting rotation in degrees. */
  r?: number;
  size?: number;
  tone?: "brand" | "cobalt" | "surface";
  /** No idle float (for shapes next to text people are reading). */
  still?: boolean;
}) {
  const fill = tone === "brand" ? "bg-brand" : tone === "cobalt" ? "bg-cobalt" : "bg-surface";
  const style = { "--i": i, "--r": `${r}deg`, width: size, height: kind === "pill" ? size * 0.42 : kind === "bar" ? size * 0.3 : size } as CSSProperties;
  const motion = still ? "" : "fx-float fx-loop";
  const staticRotate = still ? { transform: `rotate(${r}deg)` } : undefined;

  if (kind === "coin")
    return (
      <span aria-hidden className={cx("pointer-events-none absolute", motion, className)} style={{ ...style, ...staticRotate }}>
        <svg viewBox="0 0 48 48" width="100%" height="100%">
          <circle cx="25.5" cy="25.5" r="20" fill="var(--outline)" />
          <circle cx="22.5" cy="22.5" r="20" fill={tone === "cobalt" ? "var(--cobalt)" : "var(--brand)"} stroke="var(--outline)" strokeWidth="2.5" />
          <circle cx="22.5" cy="22.5" r="13" fill="none" stroke="var(--outline)" strokeWidth="2" strokeDasharray="3 3" />
          <path d="M22.5 14v17M27 17.5h-6a2.5 2.5 0 0 0 0 5h3a2.5 2.5 0 0 1 0 5h-6.5" fill="none" stroke="var(--outline)" strokeWidth="2.6" strokeLinecap="square" />
        </svg>
      </span>
    );

  if (kind === "plus")
    return (
      <span aria-hidden className={cx("pointer-events-none absolute", motion, className)} style={{ ...style, ...staticRotate }}>
        <svg viewBox="0 0 48 48" width="100%" height="100%">
          <path d="M19 6h12v13h13v12H31v13H19V31H6V19h13z" fill="var(--outline)" transform="translate(3 3)" />
          <path d="M19 6h12v13h13v12H31v13H19V31H6V19h13z" fill={tone === "cobalt" ? "var(--cobalt)" : "var(--brand)"} stroke="var(--outline)" strokeWidth="2.5" strokeLinejoin="miter" />
        </svg>
      </span>
    );

  if (kind === "ring")
    return (
      <span aria-hidden className={cx("pointer-events-none absolute rounded-full border-[6px] border-outline", motion, className)} style={{ ...style, ...staticRotate }} />
    );

  const radius = kind === "pill" || kind === "bar" ? "rounded-full" : "rounded-[12px]";
  return <span aria-hidden className={cx("pointer-events-none absolute", BOX, fill, radius, motion, className)} style={{ ...style, ...staticRotate }} />;
}
