/**
 * Gamification, derived only from what is on chain for one wallet (no extra database), so it can
 * never disagree with the real portfolio. Pure functions: tested in game.test.ts.
 *
 * XP rewards habits, not amounts: a $5 weekly SIP earns as much streak XP as a $5,000 one.
 */

export type GameInput = {
  /** Assets with a non-zero balance in the vault. */
  assetsHeld: number;
  /** Active recurring plans (SipRouter plans + payday split plans). */
  activePlans: number;
  /** Recurring buys that have run so far (all plans). */
  sipRuns: number;
  /** Consecutive scheduled periods with a buy, up to now. */
  streak: number;
  /** Total USD value in the vault. */
  vaultUsd: number;
  /** Gift boxes sent or opened. */
  gifts: number;
  /** Has an open loan, or repaid one. */
  borrowed: boolean;
  /** Idle USDG is earning interest. */
  earning: boolean;
};

export type Badge = {
  id: string;
  name: string;
  /** One short line: how it is earned. */
  how: string;
  icon: "seed" | "flame" | "stack" | "rocket" | "gift" | "shield" | "spark" | "crown" | "coin";
  earned: (g: GameInput) => boolean;
  /** Not trackable yet: shown as "Coming soon", never as a goal. (No badge uses it today.) */
  soon?: true;
};

export const BADGES: Badge[] = [
  { id: "first-buy", name: "First stack", how: "Hold your first asset", icon: "seed", earned: (g) => g.assetsHeld >= 1 },
  { id: "autopilot", name: "Autopilot", how: "Start a recurring buy", icon: "rocket", earned: (g) => g.activePlans >= 1 },
  { id: "streak-4", name: "On a roll", how: "4 SIP buys in a row", icon: "flame", earned: (g) => g.streak >= 4 },
  { id: "streak-12", name: "Unstoppable", how: "12 SIP buys in a row", icon: "crown", earned: (g) => g.streak >= 12 },
  { id: "diversified", name: "Mixed bag", how: "Hold 3 different assets", icon: "stack", earned: (g) => g.assetsHeld >= 3 },
  { id: "hundred", name: "Triple digits", how: "Vault worth $100", icon: "coin", earned: (g) => g.vaultUsd >= 100 },
  { id: "thousand", name: "Four figures", how: "Vault worth $1,000", icon: "spark", earned: (g) => g.vaultUsd >= 1000 },
  { id: "gifter", name: "Generous", how: "Send or open a gift box", icon: "gift", earned: (g) => g.gifts >= 1 },
  { id: "earner", name: "Lazy money", how: "Put idle USDG to work", icon: "shield", earned: (g) => g.earning },
];

export const XP = {
  perAsset: 40,
  perPlan: 60,
  perRun: 25,
  perStreak: 15,
  perBadge: 50,
} as const;

export function xpFor(g: GameInput): number {
  const badges = BADGES.filter((b) => b.earned(g)).length;
  return (
    Math.max(0, g.assetsHeld) * XP.perAsset +
    Math.max(0, g.activePlans) * XP.perPlan +
    Math.max(0, g.sipRuns) * XP.perRun +
    Math.max(0, g.streak) * XP.perStreak +
    badges * XP.perBadge
  );
}

/** Level n needs 100 * n * (n + 1) / 2 XP in total: 100, 300, 600, 1000 ... */
export function levelFor(xp: number) {
  let level = 1;
  while (100 * (level * (level + 1)) / 2 <= xp) level++;
  const floor = (100 * ((level - 1) * level)) / 2;
  const ceil = (100 * (level * (level + 1))) / 2;
  return { level, xp, floor, ceil, progress: Math.min(1, Math.max(0, (xp - floor) / (ceil - floor))) };
}

const TITLES = ["Rookie", "Saver", "Stacker", "Builder", "Compounder", "Tycoon", "Legend"];
export const titleFor = (level: number) => TITLES[Math.min(TITLES.length - 1, Math.max(0, level - 1))];

export function gameState(g: GameInput) {
  const xp = xpFor(g);
  const lvl = levelFor(xp);
  const earned = BADGES.filter((b) => b.earned(g));
  return { ...lvl, title: titleFor(lvl.level), earned, locked: BADGES.filter((b) => !b.earned(g)) };
}

/**
 * How late a due buy may run and still keep a streak alive. The keeper runs once each weekday, a
 * stock's price can be too old over a weekend or holiday (the buy waits for a fresh one), and a failed
 * try backs off a day: three days covers those without hiding a real gap.
 */
export const STREAK_GRACE_SECONDS = 3 * 86_400;

/** One SipRouter v2 plan as the streak maths sees it (all of it read from planView, nothing stored elsewhere). */
export type PlanRuns = {
  active: boolean;
  /** Lifetime recurring buys of this asset by this wallet (SipRouter keeps it after a plan ends). */
  runsDone: number;
  /** When the last recurring buy ran (unix seconds, 0 = never). */
  lastBuyAt: number;
  /** Seconds between buys (0 once a plan ended). */
  interval: number;
  /** Next slot (0 once a plan ended). */
  nextBuyAt: number;
};

/**
 * The streak of one plan, derived only from chain data (SipRouter v2 planView: runsDone, lastBuyAt,
 * interval, nextBuyAt). It is `runsDone` while the plan is on schedule, and 0 (paused) when:
 * - the plan is not active;
 * - a due buy is more than STREAK_GRACE_SECONDS overdue;
 * - the last buy ran more than STREAK_GRACE_SECONDS after its slot (a late run), or more than one
 *   interval before the current slot (the plan was restarted or moved after a pause).
 * Known limits, because SipRouter keeps no per-run history: `runsDone` is a lifetime count per asset,
 * and a buy that was skipped (the keeper ran late past a whole slot) leaves no trace once the next
 * buy runs on time. So the streak pauses while something is late and the full count comes back after
 * the next on-time buy, and a plan started again counts the asset's earlier buys too. The progress
 * card says this in its tooltip.
 */
export function planStreak(p: PlanRuns, now: number): number {
  if (!p.active || p.runsDone <= 0 || p.lastBuyAt <= 0 || p.interval <= 0) return 0;
  if (now > p.nextBuyAt + STREAK_GRACE_SECONDS) return 0;
  const slotBefore = p.nextBuyAt - p.interval;
  if (p.lastBuyAt > slotBefore + STREAK_GRACE_SECONDS) return 0;
  if (p.lastBuyAt < slotBefore - STREAK_GRACE_SECONDS) return 0;
  return p.runsDone;
}

/** The wallet's streak: its best running plan. */
export const streakFor = (plans: readonly PlanRuns[], now: number) => plans.reduce((best, p) => Math.max(best, planStreak(p, now)), 0);

/** Badges earned now that were not in the `seen` list: the ones to celebrate once. */
export function newlyEarned(g: GameInput, seen: string[]) {
  return BADGES.filter((b) => b.earned(g) && !seen.includes(b.id));
}
