"use client";

import { useState, type ReactNode } from "react";

/**
 * The band around the landing ticker, with a pause button (WCAG 2.2.2: anything that moves for more
 * than five seconds can be stopped). The button sits outside the moving strip, so hovering or
 * focusing it does not hold the strip still and "Play" visibly resumes it. With reduced motion
 * nothing moves, so the button is hidden.
 */
export function MarqueeBand({ label, children }: { label: string; children: ReactNode }) {
  const [paused, setPaused] = useState(false);
  return (
    <section
      aria-label={label}
      data-paused={paused || undefined}
      className="focus-on-brand flex items-stretch border-y-2 border-outline bg-brand text-on-brand"
    >
      <div className="fx-marquee-wrap min-w-0 flex-1 overflow-hidden py-3 motion-reduce:overflow-x-auto">{children}</div>
      <div className="grid shrink-0 place-items-center border-l-2 border-outline px-2 motion-reduce:hidden">
        <button
          type="button"
          aria-pressed={paused}
          aria-label="Pause the moving list"
          onClick={() => setPaused((p) => !p)}
          className="press grid h-11 w-11 place-items-center rounded-[10px] border-2 border-outline bg-brand text-on-brand shadow-hard-1 hover:bg-brand-strong"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden>
            {paused ? <path d="M7 4.5v15l12-7.5L7 4.5Z" /> : <path d="M6 4h4.5v16H6zM13.5 4H18v16h-4.5z" />}
          </svg>
        </button>
      </div>
    </section>
  );
}
