"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BADGES, gameState, newlyEarned, type Badge, type GameInput } from "@/lib/game";
import { cx } from "@/components/styles";
import { fireConfetti } from "./confetti";

/*
 * Gamification, grown up (DIRECTION-V3 9): progress is a quiet reward next to the money, never above
 * it. A neutral level chip, an ink line flame, a cobalt XP bar, earned badges as an ink disc with a
 * chartreuse line icon (chartreuse on ink), locked ones as a sunken disc. Confetti only for a new
 * badge, once, never under reduced motion.
 */

/* ------------------------------------------------------------------------------------------------
   Icons for badges: one line set (2px stroke, round joins), currentColor only.
------------------------------------------------------------------------------------------------ */
const PATHS: Record<Badge["icon"], ReactNode> = {
  seed: <path d="M12 20v-8m0 0c0-4 3-6 7-6 0 4-3 6-7 6Zm0 0C12 8 9 6 5 6c0 4 3 6 7 6" />,
  flame: <path d="M12 21c-4 0-6-3-6-6 0-4 4-6 4-10 3 2 4 4 4 6 1-1 2-2 2-4 2 2 2 5 2 8 0 3-2 6-6 6Z" />,
  stack: <path d="M4 8l8-4 8 4-8 4-8-4Zm0 4l8 4 8-4M4 16l8 4 8-4" />,
  rocket: <path d="M14 4c3 0 6 3 6 6l-6 6-6-6 6-6Zm-6 6-3 1-1 4 4-1m6 6-1 3-4 1 1-4m6-10h.01" />,
  gift: <path d="M4 10h16v10H4zM3 7h18v3H3zM12 7v13M12 7c-2-3-6-3-6 0m6 0c2-3 6-3 6 0" />,
  shield: <path d="M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6l8-3Zm-3 9 2 2 4-4" />,
  spark: <path d="M12 3v5m0 8v5M3 12h5m8 0h5M6 6l3 3m6 6 3 3m0-12-3 3m-6 6-3 3" />,
  crown: <path d="M4 18h16M4 18 3 7l5 4 4-6 4 6 5-4-1 11" />,
  coin: <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13v8m-3-6h4.5a1.5 1.5 0 0 1 0 3h-3a1.5 1.5 0 0 0 0 3H15" />,
};

export function BadgeIcon({ icon, size = 22 }: { icon: Badge["icon"]; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
      {PATHS[icon]}
    </svg>
  );
}

/* ------------------------------------------------------------------------------------------------
   Level, XP, streak
------------------------------------------------------------------------------------------------ */

/** "Level 4, Steady": a neutral pill. The level in ink 600, the title in muted. */
export function LevelChip({ level, title, className = "" }: { level: number; title: string; className?: string }) {
  return (
    <span className={cx("inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full bg-sunken px-2.5 text-caption", className)}>
      <span className="font-semibold tabular-nums text-ink">Level {level}</span>
      <span className="text-muted">{title}</span>
    </span>
  );
}

/** An (i) link to "How XP works" in the Rewards hub (/points#how-xp; /xp redirects there), with a 44px touch area on phones. */
export function XpInfoLink({ href = "/points#how-xp", label = "How XP works" }: { href?: string; label?: string }) {
  return (
    <Link href={href} aria-label={label} title={label} className="hit inline-grid place-items-center rounded-full text-muted transition-colors hover:text-brand-ink">
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.25" />
        <circle cx="8" cy="5.1" r="0.9" fill="currentColor" />
        <path d="M8 7.4v4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    </Link>
  );
}

/** 8px XP bar that fills with scaleX. The numbers sit outside the moving part so they never shift. `infoHref` adds an (i) link to /xp. */
export function XpBar({ progress, xp, ceil, className = "", infoHref }: { progress: number; xp: number; ceil: number; className?: string; infoHref?: string }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(progress));
    return () => cancelAnimationFrame(id);
  }, [progress]);
  return (
    <div className={className}>
      <div
        className="h-2 overflow-hidden rounded-full bg-sunken"
        role="progressbar"
        aria-label="Experience points to the next level"
        aria-valuemin={0}
        aria-valuemax={ceil}
        aria-valuenow={xp}
      >
        <div className="fx-fill gloss-pill h-full w-full rounded-full bg-data-1" style={{ transform: `scaleX(${shown})` }} />
      </div>
      <div className="mt-2 flex justify-between text-caption tabular-nums text-muted">
        <span className="inline-flex items-center gap-1.5">
          {xp.toLocaleString("en-US")} XP
          {infoHref && <XpInfoLink href={infoHref} />}
        </span>
        <span>{ceil.toLocaleString("en-US")} XP</span>
      </div>
    </div>
  );
}

/**
 * Streak count with a flame mark: an ink line icon on a sunken disc that plays one 400ms scale-in
 * whenever the count changes (keyed on it), never in a loop. Zero is a quieter glyph.
 */
export function StreakFlame({ streak, unit = "buys", className = "" }: { streak: number; unit?: string; className?: string }) {
  const hot = streak > 0;
  return (
    <div className={cx("flex items-center gap-3", className)}>
      <span
        className={cx(
          "grid h-10 w-10 shrink-0 place-items-center rounded-full bg-sunken",
          hot ? "text-ink" : "text-icon-quiet",
        )}
      >
        <span key={hot ? streak : "cold"} className={hot ? "fx-flame inline-block" : "inline-block"}>
          <BadgeIcon icon="flame" size={20} />
        </span>
      </span>
      <div className="min-w-0">
        <div className="figure text-title leading-none text-ink">{streak}</div>
        <div className="mt-1 text-caption text-muted">{hot ? `${unit} in a row` : "Start a streak with a recurring buy"}</div>
      </div>
    </div>
  );
}

/** Goal ring: SVG stroke with pathLength 100, so the offset is the percentage left. */
export function ProgressRing({ value, size = 88, label, children }: { value: number; size?: number; label: string; children?: ReactNode }) {
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(pct));
    return () => cancelAnimationFrame(id);
  }, [pct]);
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }} role="img" aria-label={`${label}: ${pct}%`}>
      <svg viewBox="0 0 40 40" width={size} height={size} className="-rotate-90">
        {/* A sunken track with the cobalt arc on top (data-1 is 6.7:1 on surface). */}
        <circle cx="20" cy="20" r="16" fill="none" stroke="var(--data-empty)" strokeWidth="4" />
        <circle
          cx="20"
          cy="20"
          r="16"
          fill="none"
          stroke="var(--data-1)"
          strokeLinecap="round"
          strokeWidth="4"
          pathLength={100}
          strokeDasharray="100"
          strokeDashoffset={100 - shown}
          className="transition-[stroke-dashoffset] duration-700 [transition-timing-function:var(--ease-out)] motion-reduce:transition-none"
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children ?? <span className="text-small font-semibold tabular-nums">{pct}%</span>}</div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
   Badges
------------------------------------------------------------------------------------------------ */

/** The badge mark: earned is an ink disc with a chartreuse line icon (ink in both themes), locked a sunken disc. */
function BadgeMark({ icon, earned, size = 40 }: { icon: Badge["icon"]; earned: boolean; size?: 32 | 36 | 40 }) {
  return (
    <span
      className={cx("grid shrink-0 place-items-center rounded-full", earned ? "disc-face bg-outline text-brand" : "bg-sunken text-icon-quiet")}
      style={{ width: size, height: size }}
    >
      <BadgeIcon icon={icon} size={size >= 40 ? 20 : 18} />
    </span>
  );
}

/**
 * The Rewards hub disc (FINISH-LAYER R10): an enamel coin. Earned: the lacquered ink disc with a chartreuse line
 * icon (chartreuse only as light on ink) and a fine inner rim, like a struck edge. Ready to claim: the same
 * coin with a cobalt dot. Locked: a sunken disc with a quiet glyph and, when the badge has a counted goal,
 * a cobalt progress arc around it (static: the number beside it is the truth, the arc never animates).
 */
export function RewardDisc({
  icon,
  state,
  progress,
  size = 56,
  className = "",
}: {
  icon: Badge["icon"];
  state: "owned" | "claimable" | "locked";
  /** 0..1 for a locked badge with a counted goal. */
  progress?: number | null;
  size?: 32 | 44 | 56;
  className?: string;
}) {
  const earned = state !== "locked";
  const glyph = size >= 56 ? 24 : size >= 44 ? 20 : 16;
  const pct = progress == null ? null : Math.round(Math.min(1, Math.max(0, progress)) * 100);
  return (
    <span aria-hidden className={cx("relative inline-grid shrink-0 place-items-center", className)} style={{ width: size, height: size }}>
      {earned ? (
        <span className="disc-face relative grid h-full w-full place-items-center overflow-hidden rounded-full bg-outline text-brand">
          <span className="pointer-events-none absolute inset-[3px] rounded-full border border-rail-line" />
          <BadgeIcon icon={icon} size={glyph} />
        </span>
      ) : (
        <span className={cx("grid place-items-center rounded-full bg-sunken text-icon-quiet", pct !== null ? "h-[78%] w-[78%]" : "h-full w-full")}>
          <BadgeIcon icon={icon} size={pct !== null ? glyph - 4 : glyph} />
        </span>
      )}
      {!earned && pct !== null && (
        <svg viewBox="0 0 40 40" width={size} height={size} className="absolute inset-0 -rotate-90">
          <circle cx="20" cy="20" r="18" fill="none" stroke="var(--data-empty)" strokeWidth="2.5" />
          {pct > 0 && <circle cx="20" cy="20" r="18" fill="none" stroke="var(--data-1)" strokeWidth="2.5" strokeLinecap="round" pathLength={100} strokeDasharray={`${pct} 100`} />}
        </svg>
      )}
      {state === "claimable" && <span className="absolute right-0 top-0 h-3 w-3 rounded-full border-2 border-surface bg-cobalt" />}
    </span>
  );
}

/** One badge. Flat in both states; only the mark changes when it is earned. `i` is kept for older callers (no entrance stagger any more). */
export function BadgeTile({ badge, earned }: { badge: Badge; earned: boolean; i?: number }) {
  return (
    <li className={cx("flex items-center gap-3 rounded-lg border p-3", earned ? "border-line bg-surface shadow-xs" : "border-line-soft")}>
      <BadgeMark icon={badge.icon} earned={earned} />
      <span className="min-w-0">
        <span className={cx("block text-small font-medium", earned ? "text-ink" : "text-ink-soft")}>{badge.name}</span>
        <span className="block text-caption text-muted">
          {earned ? "Unlocked" : badge.soon ? "Coming soon" : badge.how}
          {!earned && <span className="sr-only">, not unlocked yet</span>}
        </span>
      </span>
    </li>
  );
}

/**
 * The badges. `discs` (the /xp page, DIRECTION-V3 9) is a 6-across grid of 40px discs with the name and,
 * for a locked badge, its requirement in 12px muted text under it; the default is a list of tiles.
 */
export function BadgeGrid({ input, limit, discs = false }: { input: GameInput; limit?: number; discs?: boolean }) {
  const list = BADGES.map((b) => ({ b, earned: b.earned(input) })).sort((a, z) => Number(z.earned) - Number(a.earned));
  if (discs)
    return (
      <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-6">
        {(limit ? list.slice(0, limit) : list).map(({ b, earned }) => (
          <li key={b.id} className="flex flex-col items-center text-center">
            <BadgeMark icon={b.icon} earned={earned} size={40} />
            <span className={cx("mt-2 text-small font-medium", earned ? "text-ink" : "text-ink-soft")}>{b.name}</span>
            <span className="mt-0.5 max-w-[22ch] text-caption text-muted">
              {earned ? "Unlocked" : b.soon ? "Coming soon" : b.how}
              {!earned && <span className="sr-only">, not unlocked yet</span>}
            </span>
          </li>
        ))}
      </ul>
    );
  return (
    <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {(limit ? list.slice(0, limit) : list).map(({ b, earned }) => (
        <BadgeTile key={b.id} badge={b} earned={earned} />
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------------------------------------
   Compact progress row (Portfolio, under Holdings)
------------------------------------------------------------------------------------------------ */

/** "4 buys in a row", "1 plan running" or "No streak yet". */
export function streakLine(input: Pick<GameInput, "streak" | "activePlans">): string {
  if (input.streak > 0) return `${input.streak} ${input.streak === 1 ? "buy" : "buys"} in a row`;
  if (input.activePlans > 0) return `${input.activePlans} ${input.activePlans === 1 ? "plan" : "plans"} running`;
  return "No streak yet";
}

/**
 * One quiet row (DIRECTION-V3 9): the streak with an ink flame, the level chip, a 6px XP bar with the
 * numbers, the badge count and a link to /xp. For the bottom of Portfolio, never above the money. Pure display: pass the same `input` as AchievementToasts
 * (useGameInput in components/app/progress-card.tsx). `framed` (default true) draws a hairline box;
 * pass false when it sits inside a card.
 */
export function ProgressSummary({
  input,
  href = "/xp",
  linkLabel = "How XP works",
  framed = true,
  className = "",
}: {
  input: GameInput;
  /** Where the link goes. Default "/xp". */
  href?: string;
  /** Visible link text. Default "How XP works". */
  linkLabel?: string;
  framed?: boolean;
  className?: string;
}) {
  const g = useMemo(() => gameState(input), [input]);
  const divider = <span aria-hidden className="hidden h-5 w-px bg-line sm:block" />;
  return (
    <section
      aria-label="Your progress"
      className={cx(
        "flex min-h-12 flex-wrap items-center gap-x-4 gap-y-2 text-small text-ink-soft",
        framed && "rounded-lg border border-line bg-surface px-4 py-2 shadow-xs sm:px-5",
        className,
      )}
    >
      <span className="inline-flex items-center gap-2">
        <span className={input.streak > 0 ? "text-ink" : "text-icon-quiet"}>
          <span key={input.streak} className={input.streak > 0 ? "fx-flame inline-block" : "inline-block"}>
            <BadgeIcon icon="flame" size={16} />
          </span>
        </span>
        <span className="text-[14px] font-medium tabular-nums text-ink">{streakLine(input)}</span>
      </span>
      {divider}
      <LevelChip level={g.level} title={g.title} />
      {divider}
      <span className="inline-flex min-w-0 items-center gap-2.5">
        <span
          className="h-1.5 w-24 overflow-hidden rounded-full bg-sunken"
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
      <span className="hidden text-caption tabular-nums text-muted md:inline">
        {g.earned.length} of {BADGES.length} badges
      </span>
      <Link href={href} className="hit ml-auto inline-flex items-center text-small font-medium text-brand-ink hover:underline hover:underline-offset-4">
        {linkLabel}
      </Link>
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------
   Achievement toast: shows newly earned badges once per wallet, with one confetti burst.
------------------------------------------------------------------------------------------------ */

const seenKey = (wallet: string) => `saveez-badges-${wallet.toLowerCase()}`;

function readSeen(wallet: string): string[] | null {
  try {
    const v = localStorage.getItem(seenKey(wallet));
    return v ? (JSON.parse(v) as string[]) : null;
  } catch {
    return [];
  }
}
function writeSeen(wallet: string, ids: string[]) {
  try {
    localStorage.setItem(seenKey(wallet), JSON.stringify(ids));
  } catch {
    /* storage blocked: the toast may show again next visit, which is harmless */
  }
}

/**
 * Put once on a page that has loaded the wallet's data (`ready`). The first time a wallet is seen,
 * its current badges are stored silently (no burst for history); after that, each new badge gets a
 * toast, and the first one in a visit gets one confetti burst (badges come from confirmed chain
 * state only; fireConfetti does nothing under reduced motion).
 */
export function AchievementToasts({ wallet, input, ready }: { wallet?: string; input: GameInput; ready: boolean }) {
  const [queue, setQueue] = useState<Badge[]>([]);
  const fired = useRef(false);
  useEffect(() => {
    if (!wallet || !ready) return;
    const seen = readSeen(wallet);
    const earnedIds = BADGES.filter((b) => b.earned(input)).map((b) => b.id);
    if (seen === null) {
      writeSeen(wallet, earnedIds);
      return;
    }
    const fresh = newlyEarned(input, seen);
    if (fresh.length) {
      // The toast and the burst land together, a beat after the data settles (never inside render).
      // Badges are marked seen only when their toast actually shows.
      const t = window.setTimeout(() => {
        writeSeen(wallet, Array.from(new Set([...seen, ...earnedIds])));
        setQueue(fresh);
        if (!fired.current) {
          fired.current = true;
          fireConfetti({ y: window.innerHeight - 140 });
        }
      }, 120);
      return () => window.clearTimeout(t);
    }
  }, [wallet, ready, input]);

  useEffect(() => {
    if (!queue.length) return;
    const t = window.setTimeout(() => setQueue((q) => q.slice(1)), 4200);
    return () => window.clearTimeout(t);
  }, [queue]);

  const b = queue[0];
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-[70] flex justify-center px-4 sm:bottom-6">
      {b && (
        <div key={b.id} className="animate-[var(--animate-rise)] pointer-events-auto flex items-center gap-3 rounded-lg border border-line bg-popover py-3 pl-3 pr-5 text-ink shadow-md">
          <BadgeMark icon={b.icon} earned size={40} />
          <span>
            <span className="block text-[14px] font-semibold leading-5">{b.name}</span>
            <span className="block text-caption text-muted">Badge unlocked</span>
          </span>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
   Confirmed check: draws itself. Only render it once a transaction receipt says success.
------------------------------------------------------------------------------------------------ */
export function SuccessCheck({ size = 56 }: { size?: number }) {
  return (
    <svg viewBox="0 0 52 52" width={size} height={size} aria-hidden>
      <circle cx="26" cy="26" r="23" fill="none" stroke="var(--grow)" strokeWidth="3" pathLength={100} className="fx-check-ring" />
      <path d="M16 27l6.5 6.5L36.5 19" fill="none" stroke="var(--grow)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" pathLength={100} className="fx-check-tick" />
    </svg>
  );
}

export { gameState };
