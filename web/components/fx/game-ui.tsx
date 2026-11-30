"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { BADGES, gameState, newlyEarned, type Badge, type GameInput } from "@/lib/game";
import { cx } from "@/components/styles";
import { fireConfetti } from "./confetti";

/* ------------------------------------------------------------------------------------------------
   Icons for badges: one squared, bold set (2.5px stroke, miter joins), currentColor only.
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
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="miter" strokeLinecap="square" aria-hidden>
      {PATHS[icon]}
    </svg>
  );
}

/* ------------------------------------------------------------------------------------------------
   Level, XP, streak
------------------------------------------------------------------------------------------------ */

/** "Lv 3 · Stacker" block chip. */
export function LevelChip({ level, title, className = "" }: { level: number; title: string; className?: string }) {
  return (
    <span className={cx("inline-flex h-8 items-center gap-2 rounded-[10px] border-2 border-outline bg-brand pl-1 pr-3 text-[13px] font-bold text-on-brand shadow-hard-1", className)}>
      <span className="grid h-6 min-w-6 place-items-center rounded-[7px] bg-outline px-1 font-display text-[12px] text-brand">{level}</span>
      {title}
    </span>
  );
}

/** XP bar that fills with scaleX. The numbers sit outside the moving part so they never shift. */
export function XpBar({ progress, xp, ceil, className = "" }: { progress: number; xp: number; ceil: number; className?: string }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(progress));
    return () => cancelAnimationFrame(id);
  }, [progress]);
  return (
    <div className={className}>
      <div
        className="h-4 overflow-hidden rounded-full border-2 border-outline bg-sunken"
        role="progressbar"
        aria-label="Experience points to the next level"
        aria-valuemin={0}
        aria-valuemax={ceil}
        aria-valuenow={xp}
      >
        <div className="fx-fill h-full w-full rounded-full bg-brand" style={{ transform: `scaleX(${shown})` }} />
      </div>
      <div className="mt-1.5 flex justify-between text-[11.5px] font-semibold tabular-nums text-muted">
        <span>{xp.toLocaleString("en-US")} XP</span>
        <span>{ceil.toLocaleString("en-US")} XP</span>
      </div>
    </div>
  );
}

/** Streak count with a breathing flame. Zero shows a cold, still flame and an encouraging line. */
export function StreakFlame({ streak, unit = "buys", className = "" }: { streak: number; unit?: string; className?: string }) {
  const hot = streak > 0;
  return (
    <div className={cx("flex items-center gap-3", className)}>
      <span
        className={cx(
          "grid h-12 w-12 shrink-0 place-items-center rounded-[14px] border-2 border-outline shadow-hard-1",
          hot ? "bg-flame text-on-brand" : "bg-sunken text-muted",
        )}
      >
        <span className={hot ? "fx-flame fx-loop inline-block" : "inline-block"}>
          <BadgeIcon icon="flame" size={24} />
        </span>
      </span>
      <div className="min-w-0">
        <div className="font-display text-[26px] leading-none tabular-nums">{streak}</div>
        <div className="mt-1 text-[12px] font-medium text-muted">{hot ? `${unit} in a row` : "Start a streak with a recurring buy"}</div>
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
        <circle cx="20" cy="20" r="16" fill="none" stroke="var(--outline)" strokeWidth="7" />
        <circle cx="20" cy="20" r="16" fill="none" stroke="var(--sunken)" strokeWidth="4.5" />
        <circle
          cx="20"
          cy="20"
          r="16"
          fill="none"
          stroke="var(--brand)"
          strokeWidth="4.5"
          pathLength={100}
          strokeDasharray="100"
          strokeDashoffset={100 - shown}
          style={{ transition: "stroke-dashoffset 0.7s var(--ease-out)" }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children ?? <span className="text-[13px] font-extrabold tabular-nums">{pct}%</span>}</div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
   Badges
------------------------------------------------------------------------------------------------ */

export function BadgeTile({ badge, earned, i = 0 }: { badge: Badge; earned: boolean; i?: number }) {
  return (
    <li
      className={cx(
        "fx-pop flex items-center gap-3 rounded-[14px] border-2 p-3",
        earned ? "border-outline bg-surface shadow-hard-1" : "border-dashed border-line-strong bg-transparent text-muted",
      )}
      style={{ "--i": i } as CSSProperties}
    >
      <span className={cx("grid h-10 w-10 shrink-0 place-items-center rounded-[11px] border-2", earned ? "border-outline bg-brand text-on-brand" : "border-line-strong")}>
        <BadgeIcon icon={badge.icon} />
      </span>
      <span className="min-w-0">
        <span className={cx("block text-[13px] font-bold", earned ? "text-ink" : "text-muted")}>{badge.name}</span>
        <span className="block text-[11.5px] text-muted">{earned ? "Unlocked" : badge.soon ? "Coming soon" : badge.how}</span>
      </span>
    </li>
  );
}

export function BadgeGrid({ input, limit }: { input: GameInput; limit?: number }) {
  const list = BADGES.map((b) => ({ b, earned: b.earned(input) })).sort((a, z) => Number(z.earned) - Number(a.earned));
  return (
    <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
      {(limit ? list.slice(0, limit) : list).map(({ b, earned }, i) => (
        <BadgeTile key={b.id} badge={b} earned={earned} i={i} />
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------------------------------------
   Achievement toast: shows newly earned badges once per wallet, with confetti.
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
 * toast and one confetti burst.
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
        <div key={b.id} className="fx-pop pointer-events-auto flex items-center gap-3 rounded-[16px] border-2 border-outline bg-brand py-3 pl-3 pr-5 text-on-brand shadow-hard-2">
          <span className="grid h-11 w-11 place-items-center rounded-[12px] border-2 border-outline bg-outline text-brand">
            <BadgeIcon icon={b.icon} size={24} />
          </span>
          <span>
            <span className="block text-[11px] font-bold uppercase tracking-[0.08em]">Badge unlocked</span>
            <span className="block font-display text-[18px] leading-tight">{b.name}</span>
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
      <circle cx="26" cy="26" r="23" fill="var(--brand)" stroke="var(--outline)" strokeWidth="3" pathLength={100} className="fx-check-ring" />
      <path d="M15 27l7 7 15-16" fill="none" stroke="var(--outline)" strokeWidth="4.5" strokeLinecap="square" pathLength={100} className="fx-check-tick" />
    </svg>
  );
}

export { gameState };
