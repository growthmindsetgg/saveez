"use client";

import Link from "next/link";
import { useMemo } from "react";
import { BadgeIcon, LevelChip, gameState, streakLine } from "@/components/fx/game-ui";
import { useWalletPoints } from "@/components/points/use-points";
import { useViewer } from "@/components/providers";
import { Badge, cx } from "@/components/ui";
import type { GameInput } from "@/lib/game";
import { badgeBoard } from "@/lib/rewards/badges";
import { useBadgeClaims } from "./use-badge-claims";

/**
 * The one compact "Rewards" row on Portfolio (DIRECTION-V3 9: a quiet reward next to the money, never above
 * it): streak, level, a 6px XP bar, badges earned (and how many wait to be claimed), this week's points when
 * points run here, and a link to the hub (/points). It replaces ProgressSummary + PointsRow there.
 * Mount it only once the portfolio and prices are in (the same gate as before), so it never flashes level 1.
 * No animation: a number never moves or hides.
 */
export function RewardsRow({ input, className = "" }: { input: GameInput; className?: string }) {
  const viewer = useViewer();
  const g = useMemo(() => gameState(input), [input]);
  const claims = useBadgeClaims(viewer.address, viewer.canAct);
  const board = useMemo(() => badgeBoard(input, claims.claims), [input, claims.claims]);
  const points = useWalletPoints(viewer.address);
  const w = points.data;
  const showPoints = !!w && w.configured && w.started;
  const earned = board.owned.length + board.claimable.length;
  const divider = <span aria-hidden className="hidden h-5 w-px bg-line sm:block" />;
  return (
    <section
      aria-label="Rewards"
      className={cx("surface-card flex min-h-12 flex-wrap items-center gap-x-4 gap-y-2 rounded-lg px-4 py-2.5 text-small text-ink-soft sm:px-5", className)}
    >
      <span className="inline-flex items-center gap-2">
        <span className={input.streak > 0 ? "text-ink" : "text-icon-quiet"}>
          <BadgeIcon icon="flame" size={16} />
        </span>
        <span className="text-[14px] font-medium tabular-nums text-ink">{streakLine(input)}</span>
      </span>
      {divider}
      <LevelChip level={g.level} title={g.title} />
      <span className="inline-flex min-w-0 items-center gap-2.5">
        <span
          className="h-1.5 w-20 overflow-hidden rounded-full bg-sunken"
          role="progressbar"
          aria-label="Experience points to the next level"
          aria-valuemin={0}
          aria-valuemax={g.ceil}
          aria-valuenow={g.xp}
        >
          <span className="gloss-pill block h-full rounded-full bg-data-1" style={{ width: `${Math.round(Math.min(1, Math.max(0, g.progress)) * 100)}%` }} />
        </span>
        <span className="text-caption tabular-nums text-muted">
          {g.xp.toLocaleString("en-US")} / {g.ceil.toLocaleString("en-US")} XP
        </span>
      </span>
      {divider}
      <span className="inline-flex items-center gap-2 text-caption tabular-nums text-muted">
        {earned} of {board.total} badges
        {claims.loaded && board.claimable.length > 0 && <Badge tone="info" dot>{`${board.claimable.length} to claim`}</Badge>}
      </span>
      {showPoints && (
        <span className="text-caption tabular-nums text-muted">
          This week: <span className="text-ink">{(w.thisWeek?.points ?? 0).toLocaleString("en-US")}</span> {w.network.testnet ? "test points" : "points"}
        </span>
      )}
      <Link href="/points" className="hit ml-auto inline-flex items-center text-small font-medium text-brand-ink hover:underline hover:underline-offset-4">
        Open Rewards
      </Link>
    </section>
  );
}
