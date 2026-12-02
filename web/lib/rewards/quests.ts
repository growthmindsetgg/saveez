import { CATEGORY_RULES, CONSISTENCY_MAX_DAYS, CONSISTENCY_PER_DAY, MIN_USDG, STREAK_MAX_EPOCHS, STREAK_PER_EPOCH, type Category } from "../points/rules.ts";
import type { Breakdown } from "../points/score.ts";

/**
 * This week's quests on the Rewards hub: plain goals derived from the weekly points rules (lib/points/rules.ts,
 * the same file the scorer runs), with progress read from this week's breakdown (GET /api/points). Pure,
 * tested in quests.test.ts.
 *
 * Habit based on purpose (docs/POINTS-PROGRAM.md 2.10): no quest asks anyone to borrow, sell or trade more.
 * Selling, borrowing and repaying still count, as "How points work" explains.
 */

export type QuestId = "buy" | "plan" | "days" | "gift" | "payday";

export type Quest = {
  id: QuestId;
  title: string;
  detail: string;
  /** What it is worth, in words ("10+ points"). The amount part is capped, so it is a floor, never a promise. */
  worth: string;
  /** Progress, or null when this week's points are not known (no wallet, no database, loading): never a fake zero. */
  have: number | null;
  need: number;
  done: boolean;
  href: string;
  cta: string;
  /** Only for some people (a payday share needs an employer paying through SaveEZ). */
  optional?: string;
};

/** The minimum an action must move to count, in whole dollars ("$5"). */
export const MIN_DOLLARS = Number(MIN_USDG) / 1e6;
/** Active days the "days" quest asks for. */
export const QUEST_DAYS = 3;

const count = (b: Breakdown, ...cats: Category[]) => cats.reduce((n, c) => n + (b.categories[c]?.count ?? 0), 0);

export type QuestOptions = {
  /** This week's breakdown. `undefined`: not known (no wallet, no database, loading or error). `null`: known, nothing counted yet. */
  breakdown: Breakdown | null | undefined;
  /** The wallet has a running recurring plan (changes where "Keep your plan running" sends you). */
  hasPlan?: boolean;
};

export function weeklyQuests({ breakdown, hasPlan = false }: QuestOptions): Quest[] {
  const known = breakdown !== undefined;
  const b: Breakdown | null = breakdown ?? null;
  const have = (fn: (x: Breakdown) => number) => (!known ? null : b ? fn(b) : 0);
  const R = CATEGORY_RULES;
  const minBuy = Math.min(R.oneTimeBuy.base, R.recurringBuy.base);

  const list: Omit<Quest, "done">[] = [
    {
      id: "buy",
      title: `Make 1 buy of $${MIN_DOLLARS} or more`,
      detail: "A one-time buy or a buy of your plan. A bigger amount adds a little more, up to a weekly cap.",
      worth: `${minBuy}+ points`,
      have: have((x) => count(x, "oneTimeBuy", "recurringBuy")),
      need: 1,
      href: "/invest",
      cta: "Invest",
    },
    {
      id: "plan",
      title: "Keep your plan running",
      detail: `One buy of your recurring plan runs this week. Each week in a row adds ${STREAK_PER_EPOCH} bonus points, up to ${STREAK_PER_EPOCH * STREAK_MAX_EPOCHS}.`,
      worth: `${R.recurringBuy.base + STREAK_PER_EPOCH}+ points`,
      have: have((x) => count(x, "recurringBuy")),
      need: 1,
      href: hasPlan ? "/dashboard" : "/invest",
      cta: hasPlan ? "See plan" : "Start a plan",
    },
    {
      id: "days",
      title: `Be active on ${QUEST_DAYS} days`,
      detail: `Anything that counts for points, on ${QUEST_DAYS} different days (UTC). Up to ${CONSISTENCY_MAX_DAYS} days count, ${CONSISTENCY_PER_DAY} points each.`,
      worth: `${QUEST_DAYS * CONSISTENCY_PER_DAY} points`,
      have: have((x) => x.consistency.days),
      need: QUEST_DAYS,
      href: "/invest",
      cta: "Invest",
    },
    {
      id: "gift",
      title: "Open or send a gift",
      detail: "A gift counts once it is opened by someone else. Gifts to yourself do not count.",
      worth: `${Math.min(R.giftOpened.base, R.giftSent.base)} to ${Math.max(R.giftOpened.base, R.giftSent.base)} points`,
      have: have((x) => count(x, "giftOpened", "giftSent")),
      need: 1,
      href: "/gifts",
      cta: "Gifts",
    },
    {
      id: "payday",
      title: "Invest part of a payday",
      detail: "Claim your pay with a share going into your vault.",
      worth: `${R.paydayShare.base}+ points`,
      have: have((x) => count(x, "paydayShare")),
      need: 1,
      href: "/pay",
      cta: "Payday",
      optional: "If your employer pays you through SaveEZ",
    },
  ];
  return list.map((q) => ({ ...q, have: q.have === null ? null : Math.min(q.need, q.have), done: q.have !== null && q.have >= q.need }));
}

/** "3 days 4 hours left", "5 hours left", "Less than an hour left" or "Week ended" for a week ending at `endsAtMs`. */
export function weekCountdown(endsAtMs: number, nowMs: number): string {
  const ms = endsAtMs - nowMs;
  if (!Number.isFinite(ms) || ms <= 0) return "Week ended";
  const hours = Math.floor(ms / 3_600_000);
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  if (days > 0) return `${days} ${days === 1 ? "day" : "days"}${rest ? ` ${rest} ${rest === 1 ? "hour" : "hours"}` : ""} left`;
  if (hours > 0) return `${hours} ${hours === 1 ? "hour" : "hours"} left`;
  return "Less than an hour left";
}
