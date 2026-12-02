/**
 * Gamification, derived only from what is on chain for one wallet (no extra database), so it can
 * never disagree with the real portfolio. Pure functions: tested in game.test.ts.
 *
 * XP mostly rewards habits: a $5 weekly SIP earns as much streak XP as a $5,000 one (two badges depend on vault value).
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

/** Calm level titles (docs/design/DECISIONS.md 1). Same XP thresholds as before; the last one holds for every level above. */
export const TITLES = ["Starter", "Regular", "Steady", "Committed", "Long term", "Veteran", "Legend"] as const;
export const titleFor = (level: number) => TITLES[Math.min(TITLES.length - 1, Math.max(0, level - 1))];

export function gameState(g: GameInput) {
  const xp = xpFor(g);
  const lvl = levelFor(xp);
  const earned = BADGES.filter((b) => b.earned(g));
  return { ...lvl, title: titleFor(lvl.level), earned, locked: BADGES.filter((b) => !b.earned(g)) };
}

/**
 * How late a due buy may run and still keep a streak alive. The keeper runs every 15 minutes on weekdays
 * (none at weekends), a stock's price can be too old over a weekend or holiday (the buy waits for a fresh
 * one), and a failed try backs off a day: three days covers those without hiding a real gap.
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

/* ------------------------------------------------------------------------------------------------
   How to earn each badge (the Rewards hub, /points). Additive: the badges, XP maths and thresholds
   above are unchanged; this only says what to do and where, and how far along a wallet is.
------------------------------------------------------------------------------------------------ */

/** A counted goal for a badge: `have` of `need`. Badges with a yes or no goal have none (never "0 of 1"). */
export type BadgeGoal = { have: (g: GameInput) => number; need: number; unit: string; money?: true };

export type BadgeGuide = {
  /** What to do to earn it, in one or two short sentences. */
  todo: string;
  /** The page where you do it, and the button text. */
  href: string;
  cta: string;
  /** A second place that also earns it (for example a payday share for Autopilot). */
  alt?: { href: string; cta: string };
  goal?: BadgeGoal;
};

export const BADGE_GUIDE: Readonly<Record<string, BadgeGuide>> = {
  "first-buy": { todo: "Buy any stock or ETF token once. A one-time buy counts.", href: "/invest", cta: "Go to Invest" },
  autopilot: {
    todo: "Start a recurring buy, or send a share of each payday into your vault.",
    href: "/invest",
    cta: "Start a plan",
    alt: { href: "/pay", cta: "Payday" },
  },
  "streak-4": {
    todo: "Keep a recurring plan on schedule until 4 buys have run in a row.",
    href: "/invest",
    cta: "Go to Invest",
    goal: { have: (g) => g.streak, need: 4, unit: "buys in a row" },
  },
  "streak-12": {
    todo: "Keep a recurring plan on schedule until 12 buys have run in a row.",
    href: "/invest",
    cta: "Go to Invest",
    goal: { have: (g) => g.streak, need: 12, unit: "buys in a row" },
  },
  diversified: {
    todo: "Hold 3 different stocks or ETFs in your vault.",
    href: "/invest",
    cta: "Go to Invest",
    goal: { have: (g) => g.assetsHeld, need: 3, unit: "assets" },
  },
  hundred: {
    todo: "Grow your vault to $100 in stock and cash. A small weekly plan gets there.",
    href: "/invest",
    cta: "Go to Invest",
    goal: { have: (g) => g.vaultUsd, need: 100, unit: "in your vault", money: true },
  },
  thousand: {
    todo: "Grow your vault to $1,000 in stock and cash.",
    href: "/invest",
    cta: "Go to Invest",
    goal: { have: (g) => g.vaultUsd, need: 1000, unit: "in your vault", money: true },
  },
  gifter: { todo: "Send a gift box of stock to someone, or open one sent to you.", href: "/gifts", cta: "Go to Gifts" },
  earner: { todo: "Put idle USDG in your vault to work earning interest, on Invest.", href: "/invest", cta: "Go to Invest" },
};

/** How far a wallet is towards a badge's counted goal, clamped to 0..need, or null for a yes or no badge. */
export function badgeProgress(badge: Badge, g: GameInput): { have: number; need: number; ratio: number; unit: string; money: boolean } | null {
  const goal = BADGE_GUIDE[badge.id]?.goal;
  if (!goal) return null;
  const raw = Number(goal.have(g));
  const have = Math.min(goal.need, Math.max(0, Number.isFinite(raw) ? raw : 0));
  return { have, need: goal.need, ratio: have / goal.need, unit: goal.unit, money: !!goal.money };
}

/** Badges earned now that were not in the `seen` list: the ones to celebrate once. */
export function newlyEarned(g: GameInput, seen: string[]) {
  return BADGES.filter((b) => b.earned(g) && !seen.includes(b.id));
}

/* ------------------------------------------------------------------------------------------------
   The rules in words, for the onboarding tour, the /xp page, the agent `explain` topic "xp",
   llms.txt and the agent skills. Every number below is read from XP, BADGES, TITLES, levelFor and
   STREAK_GRACE_SECONDS above, so the explanations can never drift from the maths.
------------------------------------------------------------------------------------------------ */

/** A wallet with nothing yet: XP 0, level 1, every badge locked (the BadgeGrid preview). */
export const EMPTY_GAME_INPUT: GameInput = { assetsHeld: 0, activePlans: 0, sipRuns: 0, streak: 0, vaultUsd: 0, gifts: 0, borrowed: false, earning: false };

/** What earns XP, one line per source, in the order xpFor adds them. */
export const XP_RULES: readonly { key: keyof typeof XP; xp: number; per: string; how: string }[] = [
  { key: "perAsset", xp: XP.perAsset, per: "each asset you hold", how: "Every different stock or ETF token with a balance in your vault (free or locked)." },
  { key: "perPlan", xp: XP.perPlan, per: "each active recurring plan", how: "Each recurring buy plan that is running. A payday share counts as one plan, however many assets it buys." },
  { key: "perRun", xp: XP.perRun, per: "each recurring buy that ran", how: "Every scheduled buy that went through, kept even after a plan ends. One-time buys and payday shares are not counted here." },
  { key: "perStreak", xp: XP.perStreak, per: "each buy in your current streak", how: "Your streak is the number of buys of your best plan while it stays on schedule." },
  { key: "perBadge", xp: XP.perBadge, per: "each badge unlocked", how: "A one-off bonus for every badge you hold." },
];

/** Total XP at which `level` starts (level 1 starts at 0). levelFor(levelStart(n)).level === n. */
export const levelStart = (level: number) => (level <= 1 ? 0 : (100 * ((level - 1) * level)) / 2);

/** Levels 1..`count` with the XP each one starts at and its title. */
export function levelTable(count = 8) {
  return Array.from({ length: Math.max(1, count) }, (_, i) => {
    const level = i + 1;
    return { level, startsAt: levelStart(level), title: titleFor(level) };
  });
}

/** Days a due buy may run late and still keep the streak (STREAK_GRACE_SECONDS in days). */
export const STREAK_GRACE_DAYS = STREAK_GRACE_SECONDS / 86_400;

/** The streak rules in plain words (planStreak and streakFor above). */
export const STREAK_RULES: readonly string[] = [
  "Your streak is the number of recurring buys of your best plan while that plan is on schedule.",
  `It pauses (shows 0) while a due buy is more than ${STREAK_GRACE_DAYS} days late, after a buy that ran more than ${STREAK_GRACE_DAYS} days after its slot, and when the plan has ended or was cancelled.`,
  `The ${STREAK_GRACE_DAYS}-day grace covers weekends and market holidays (stock prices hold still, so a buy waits for a fresh price) and a retry the next day.`,
  "A buy that could not run within half an interval of its slot is skipped, not caught up. Skipped buys leave no trace on chain, so the count comes back after the next on-time buy.",
  "The count includes earlier recurring buys of the same asset, because the contract keeps one lifetime counter per asset.",
];

/** A first plan as an example: one asset held and one plan running, with the badges that unlocks. */
export const FIRST_PLAN_EXAMPLE: GameInput = { ...EMPTY_GAME_INPUT, assetsHeld: 1, activePlans: 1 };

/** Everything about XP as plain data: the /xp page, the tour and the agent tools all render this. */
export function xpGuide() {
  const example = gameState(FIRST_PLAN_EXAMPLE);
  return {
    principle: "XP rewards habits more than amounts: a $5 weekly plan earns the same streak XP as a $5,000 one. Only two badges depend on how much your vault is worth.",
    source: "XP, levels, streaks and badges are worked out from what is on the blockchain for your wallet, nothing else. Nothing is stored elsewhere, nothing can be bought, and the onboarding tour gives no XP.",
    rules: XP_RULES.map(({ key, xp, per, how }) => ({ key, xp, per, how })),
    levels: {
      rule: "Level n starts at 50 x n x (n - 1) total XP: 0, 100, 300, 600, 1000 and so on. There is no top level.",
      table: levelTable(8),
    },
    titles: TITLES.map((title, i) => ({ fromLevel: i + 1, title: title as string, andAbove: i === TITLES.length - 1 })),
    streak: { graceDays: STREAK_GRACE_DAYS, rules: [...STREAK_RULES] },
    badges: BADGES.map((b) => ({ id: b.id, name: b.name, how: b.how, xp: XP.perBadge })),
    example: {
      what: "One asset held and one recurring plan running",
      xp: example.xp,
      level: example.level,
      title: example.title,
      badges: example.earned.map((b) => b.name),
    },
  };
}

export type XpGuide = ReturnType<typeof xpGuide>;

/** The XP rules as plain text (the agent `explain` topic "xp"). */
export function xpExplanationText(): string {
  const g = xpGuide();
  return [
    `${g.principle} ${g.source}`,
    `What earns XP: ${g.rules.map((r) => `${r.xp} XP for ${r.per}`).join("; ")}.`,
    `Levels: ${g.levels.rule} ${g.levels.table.map((l) => `level ${l.level} ${l.title} from ${l.startsAt} XP`).join(", ")}.`,
    `Titles: ${g.titles.map((t) => `${t.title} (level ${t.fromLevel}${t.andAbove ? " and above" : ""})`).join(", ")}.`,
    `Streak: ${g.streak.rules.join(" ")}`,
    `Badges (${XP.perBadge} XP each): ${g.badges.map((b) => `${b.name}: ${b.how.replace(/\.$/, "")}`).join("; ")}.`,
    `Example: ${g.example.what.toLowerCase()} is ${g.example.xp} XP, level ${g.example.level} ${g.example.title} (badges ${g.example.badges.join(" and ")}).`,
  ].join("\n");
}

/** The XP rules as markdown tables (the /xp page as markdown, llms-full.txt). Starts at heading level `h`. */
export function xpMarkdown(h = 2): string {
  const g = xpGuide();
  const H = "#".repeat(h);
  return [
    `${g.principle} ${g.source}`,
    "",
    `${H} What earns XP`,
    "",
    "| Source | XP | How it counts |",
    "| --- | --- | --- |",
    ...g.rules.map((r) => `| ${r.per.replace(/^./, (c) => c.toUpperCase())} | ${r.xp} | ${r.how} |`),
    "",
    `${H} Levels and titles`,
    "",
    g.levels.rule,
    "",
    "| Level | Starts at (total XP) | Title |",
    "| --- | --- | --- |",
    ...g.levels.table.map((l) => `| ${l.level} | ${l.startsAt} | ${l.title} |`),
    "",
    `Titles: ${g.titles.map((t) => `${t.title} (level ${t.fromLevel}${t.andAbove ? "+" : ""})`).join(", ")}.`,
    "",
    `${H} Streaks`,
    "",
    ...g.streak.rules.map((r) => `- ${r}`),
    "",
    `${H} Badges`,
    "",
    `Each badge adds ${XP.perBadge} XP once it is unlocked.`,
    "",
    "| Badge | How to unlock |",
    "| --- | --- |",
    ...g.badges.map((b) => `| ${b.name} | ${b.how} |`),
    "",
    `Example: ${g.example.what.toLowerCase()} is ${g.example.xp} XP, level ${g.example.level} (${g.example.title}), with the badges ${g.example.badges.join(" and ")}.`,
  ].join("\n");
}
