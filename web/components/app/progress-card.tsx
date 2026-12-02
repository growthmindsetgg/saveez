"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { BadgeGrid, BadgeIcon, BadgeTile, LevelChip, StreakFlame, XpBar, XpInfoLink, gameState } from "@/components/fx/game-ui";
import { Card } from "@/components/ui";
import { BADGES, streakFor, type GameInput } from "@/lib/game";
import { useGifts } from "@/lib/gifts/useGifts";
import { STATUS } from "@/lib/gifts/status";
import type { Portfolio } from "@/lib/usePortfolio";

const usd = (v: bigint) => Number(v) / 1e6;

/**
 * The game input for one wallet, built only from what the page already reads on chain, so XP and
 * badges can never disagree with the portfolio. `ready` turns true once prices and gifts have
 * arrived: AchievementToasts stores the first set it sees silently, so it must never see an
 * empty, half-loaded set (that would toast every old badge on the next refresh).
 */
export function useGameInput(p: Portfolio, address: string | undefined) {
  const gifts = useGifts(address);

  const assetsHeld = p.positions.filter((x) => x.idle + x.collateral > 0n).length;
  // SipRouter plans (one per asset) plus the payday split, which is one standing plan however many assets it buys.
  const activePlans = p.positions.filter((x) => x.recurring).length + (p.sipPlan.length > 0 ? 1 : 0);
  // Assets plus cash in the vault (earning and idle). The loan is not subtracted: badges reward what was built.
  const vaultUsd = Math.round(usd(p.totalAssetValue + p.earning + p.vaultUsdc) * 100) / 100;
  // Sent (any status: the box left this wallet) plus received and opened. useGifts reads only the
  // newest 200 boxes on GiftBox, so for a very old gift this is a lower bound, never an overcount.
  const giftCount = gifts.sent.length + gifts.received.filter((g) => g.status === STATUS.Opened).length;
  // Only an open loan is visible on chain through usePortfolio; a loan that was fully repaid leaves
  // no balance to read, so it does not count here.
  const borrowed = p.totalDebt > 0n;
  const earning = p.earning > 0n;
  // Recurring buys that ran, read from SipRouter v2 (runsDone per asset, kept after a plan ends).
  // Payday shares bought through Payroll are not counted: Payroll keeps no run counter.
  const sipRuns = p.positions.reduce((n, x) => n + x.runsDone, 0);
  // The streak needs the clock; it is only read after mount (an effect), never during the first render.
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, []);
  const streak =
    now === 0
      ? 0
      : streakFor(
          p.positions.map((x) => ({
            active: !!x.recurring,
            runsDone: x.runsDone,
            lastBuyAt: x.lastBuyAt,
            interval: x.recurring?.interval ?? 0,
            nextBuyAt: x.recurring?.nextBuyAt ?? 0,
          })),
          now,
        );

  const input = useMemo<GameInput>(
    () => ({ assetsHeld, activePlans, sipRuns, streak, vaultUsd, gifts: giftCount, borrowed, earning }),
    [assetsHeld, activePlans, sipRuns, streak, vaultUsd, giftCount, borrowed, earning],
  );

  const pricesIn = p.positions.some((x) => x.price !== undefined);
  // Only once the shared reads came back (usePortfolio `ready`), never on numbers that read as 0 (red audit I-03).
  const ready = !!address && p.ready && pricesIn && !gifts.loading && !gifts.error && now > 0;
  return { input, ready };
}

/**
 * Level, XP, streak and badges in one Flat card. Pure display: the input comes from useGameInput.
 * Portfolio now uses the compact ProgressSummary (components/fx/game-ui.tsx) instead, so nothing renders
 * this card at the moment; useGameInput above is still used by Portfolio.
 */
export function ProgressCard({ input }: { input: GameInput }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const g = useMemo(() => gameState(input), [input]);
  const toNext = Math.max(0, g.ceil - g.xp);

  // Earned badges first, then the next ones to go for, three in the preview.
  const preview = [...g.earned.map((b) => ({ b, earned: true })), ...g.locked.map((b) => ({ b, earned: false }))].slice(0, 3);

  return (
    <Card
      title="Your progress"
      tip="XP comes from what is on chain for your wallet: assets you hold, recurring plans, buys that ran, your streak and badges. Habits count, amounts do not. Your streak is the number of recurring buys of your best plan while it is on schedule. It pauses while a buy is more than 3 days late. Skipped buys are not recorded on chain, so the count comes back after the next on-time buy, and it includes earlier buys of the same asset."
      action={
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((o) => !o)}
          className="hit text-small font-medium text-brand-ink underline-offset-4 hover:underline"
        >
          {open ? "Show less" : "See all badges"}
        </button>
      }
    >
      <div className="grid gap-6 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] sm:items-center sm:gap-8">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <LevelChip level={g.level} title={g.title} />
            <span className="text-caption font-medium tabular-nums text-muted">
              {toNext.toLocaleString()} XP to level {g.level + 1}
            </span>
          </div>
          <XpBar className="mt-3" progress={g.progress} xp={g.xp} ceil={g.ceil} infoHref="/xp" />
        </div>

        {input.activePlans > 0 && input.streak === 0 ? (
          // A plan is running but no buy has counted yet (or the last one was missed): show the plans
          // instead of a "start a streak" prompt that would not fit.
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-sm bg-sunken text-ink">
              <BadgeIcon icon="rocket" size={20} />
            </span>
            <div className="min-w-0">
              <div className="figure text-title leading-none text-ink">{input.activePlans}</div>
              <div className="mt-1 text-caption text-muted">
                {input.activePlans === 1 ? "plan on autopilot" : "plans on autopilot"}
              </div>
            </div>
          </div>
        ) : (
          <StreakFlame streak={input.streak} />
        )}
      </div>

      <div className="mt-6 border-t border-line pt-4">
        <div className="mb-3 flex items-center justify-between gap-2 text-small">
          <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
            Badges
            <XpInfoLink href="/xp#badges" label="How badges work" />
          </span>
          <span className="font-medium tabular-nums text-muted">
            {g.earned.length} of {BADGES.length} unlocked
          </span>
        </div>
        <div id={listId}>
          {open ? (
            <BadgeGrid input={input} />
          ) : (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {preview.map(({ b, earned }) => (
                <BadgeTile key={b.id} badge={b} earned={earned} />
              ))}
            </ul>
          )}
        </div>
      </div>
    </Card>
  );
}
