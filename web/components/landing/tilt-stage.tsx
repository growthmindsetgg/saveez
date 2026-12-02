"use client";

import { useRef, type ReactNode } from "react";
import { useTilt } from "@/lib/useTilt";

/**
 * The landing stage's 3D frame (FINISH-LAYER R6, R7): the stage box (passed in as children of the
 * server-rendered hero), with `perspective` on the positioned wrapper and the tilt applied to the group
 * that holds the product mock. The contact shadow and the reflection sit under the group, static, and
 * the glass NextBuyCard stays outside the 3D context (blur inside preserve-3d is unreliable).
 */
export function TiltStage({ className, background, mock, chip }: { className: string; background: ReactNode; mock: ReactNode; chip: ReactNode }) {
  const stage = useRef<HTMLDivElement>(null);
  const group = useTilt<HTMLDivElement>(stage);
  return (
    <div ref={stage} className={className}>
      {background}
      <div aria-hidden className="stage-floor" />
      <div className="absolute left-5 top-[164px] sm:left-14 sm:top-[150px]" style={{ perspective: "1400px" }}>
        <div ref={group} style={{ transformOrigin: "50% 60%" }}>
          {mock}
        </div>
        {/* The sheet's contact shadow and its bright mass mirrored on the floor: shapes only, no clone of the numbers. */}
        <div aria-hidden className="stage-contact left-[8%] right-[8%] top-[calc(100%-10px)]" />
        <div aria-hidden className="stage-reflection inset-x-0 top-[calc(100%+4px)] rounded-xl" />
      </div>
      {chip}
    </div>
  );
}
