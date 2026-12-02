"use client";

import { useRef, type ReactNode } from "react";
import { useTilt } from "@/lib/useTilt";

/**
 * The landing stage (FINISH-LAYER R6, R7) around a complete product window that is never cropped.
 *
 * From md up the window is drawn at its fixed design size and scaled by one CSS variable (`--mock-s`,
 * set per breakpoint in globals.css `.hero-stage`) to a value that fits the narrowest stage of that
 * breakpoint, so its four edges always show. Pure CSS: the size is known in the first paint and nothing
 * shifts after hydration. Below md the one-column window renders at its natural size instead of a tiny
 * scaled copy.
 *
 * Inside the fit box: `perspective` on the positioned wrapper and the pointer tilt on the group that
 * holds the window (desktop mouse only, off under reduced motion). The contact shadow and the
 * reflection sit under the window, static. The glass chip stays outside the 3D context.
 */
export function TiltStage({ className, background, mock, compact, chip }: { className: string; background: ReactNode; mock: ReactNode; compact: ReactNode; chip: ReactNode }) {
  const stage = useRef<HTMLDivElement>(null);
  const group = useTilt<HTMLDivElement>(stage);
  return (
    <div ref={stage} className={className}>
      {background}
      <div aria-hidden className="stage-floor" />

      {/* Phones and small tablets: the one-column window. */}
      <div className="relative mx-auto max-w-[440px] md:hidden">{compact}</div>

      {/* md and up: the full window, scaled to fit. The chip rests on its title bar, unscaled and outside the 3D group. */}
      <div className="stage-fit relative mx-auto hidden md:block">
        <div className="stage-scale absolute left-0 top-0 origin-top-left">
          <div ref={group} style={{ transformOrigin: "50% 60%" }}>
            {mock}
          </div>
        </div>
        {/* The window's contact shadow and its bright mass mirrored on the floor: shapes only, no clone of the numbers. */}
        <div aria-hidden className="stage-contact left-[8%] right-[8%] top-[calc(100%-10px)]" />
        <div aria-hidden className="stage-reflection inset-x-0 top-[calc(100%+4px)] rounded-xl" />
        {chip}
      </div>
    </div>
  );
}
