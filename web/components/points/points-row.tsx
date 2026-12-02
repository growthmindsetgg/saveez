"use client";

import Link from "next/link";
import { useViewer } from "@/components/providers";
import { useWalletPoints } from "./use-points";

/**
 * One quiet line for the portfolio, under the XP bar: "This week: 87 points. Last week: 142." with a link to
 * /points (docs/POINTS-PROGRAM.md 2.8). Mount it as <PointsRow /> inside the progress card. It reads the public
 * points API and renders nothing when there is no wallet, points have not started, or the account database is
 * not connected. No animation: a number never moves or hides.
 */
export function PointsRow({ className = "" }: { className?: string }) {
  const { address } = useViewer();
  const q = useWalletPoints(address);
  const w = q.data;
  if (!address || !w || !w.configured || !w.started) return null;
  const unit = w.network.testnet ? "test points" : "points";
  return (
    <p className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-small text-muted ${className}`}>
      <span>
        This week: <span className="figure text-ink">{(w.thisWeek?.points ?? 0).toLocaleString("en-US")}</span> {unit}.
      </span>
      {w.lastWeek && (
        <span>
          Last week: <span className="figure text-ink">{w.lastWeek.points.toLocaleString("en-US")}</span>.
        </span>
      )}
      <Link href="/points" className="hit font-medium text-brand-ink underline decoration-brand-ink/30 underline-offset-2 hover:decoration-brand-ink">
        View points
      </Link>
    </p>
  );
}
