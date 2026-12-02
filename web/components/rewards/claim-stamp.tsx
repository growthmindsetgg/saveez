"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * The badge claim moment: the coin is struck (a short scale with a little overshoot), a cobalt ring opens
 * once around it, and one light band crosses the ink face. About 700ms, once, never in a loop, and nothing
 * here sits on a number. Under prefers-reduced-motion nothing moves: the badge simply appears.
 * Web Animations API on transform and opacity only (compositor friendly); colours are tokens.
 */
export function ClaimStamp({ play, children }: { play: boolean; children: ReactNode }) {
  const root = useRef<HTMLSpanElement>(null);
  const ring = useRef<HTMLSpanElement>(null);
  const band = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!play || !root.current) return;
    if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const back = "cubic-bezier(0.34, 1.56, 0.64, 1)";
    const out = "cubic-bezier(0.23, 1, 0.32, 1)";
    const runs = [
      root.current.animate([{ transform: "scale(0.72)", opacity: 0.4 }, { transform: "scale(1.06)", opacity: 1, offset: 0.6 }, { transform: "none", opacity: 1 }], { duration: 520, easing: back }),
      ring.current?.animate([{ transform: "scale(0.9)", opacity: 0.7 }, { transform: "scale(1.35)", opacity: 0 }], { duration: 640, delay: 120, easing: out, fill: "both" }),
      band.current?.animate([{ transform: "translateX(-120%) rotate(20deg)", opacity: 1 }, { transform: "translateX(120%) rotate(20deg)", opacity: 1 }], { duration: 700, delay: 160, easing: out, fill: "both" }),
    ];
    return () => runs.forEach((a) => a?.cancel());
  }, [play]);
  return (
    <span ref={root} className="relative inline-grid">
      {children}
      {play && (
        <>
          <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-full">
            <span
              ref={band}
              className="absolute inset-y-[-20%] left-1/4 w-1/3 opacity-0"
              style={{ background: "linear-gradient(90deg, transparent, var(--hi-ink), transparent)" }}
            />
          </span>
          <span ref={ring} aria-hidden className="pointer-events-none absolute -inset-1 rounded-full border-2 border-cobalt opacity-0" />
        </>
      )}
    </span>
  );
}
