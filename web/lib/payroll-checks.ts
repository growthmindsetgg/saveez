/**
 * Small pure rules for the payroll pages (WP-C, audit P-07 / P-10). No imports, tested in payroll-checks.test.ts.
 */

/** Payroll.MAX_SCHEDULE_EMPLOYEES. */
export const MAX_SCHEDULE_EMPLOYEES = 200;

/** One day, the shortest "Daily" rhythm. */
const DAY = 86_400;

/**
 * The keeper that pays schedules runs every 15 minutes on weekdays only (web/vercel.json: every 15 minutes, Monday to Friday), and
 * one runSchedule pays one payday and moves to the next future slot. The bot does not press a daily schedule whose
 * latest slot fell on a weekend (lib/server/keeper.ts scheduleDecision), so a daily schedule pays on weekdays only
 * and the weekend slots are skipped, not paid later. The label says so (audit P-07).
 */
export const WEEKDAY_NOTE = "Paid automatically within about 15 minutes of each payday, Monday to Friday (UTC). A payday that falls on a weekend is skipped, not paid later.";
/** The same for longer rhythms: a payday that falls on a weekend is paid early on Monday. */
export const SCHEDULE_TIMING_NOTE = "Paid automatically within about 15 minutes of each payday, Monday to Friday (UTC). A payday that falls on a weekend is paid early on Monday.";

/** "Weekdays" for the daily rhythm, otherwise the plain interval words. `fallback` is lib/format's intervalLabel. */
export function scheduleName(seconds: number, fallback: (s: number) => string): string {
  return seconds === DAY ? "Weekdays" : fallback(seconds);
}

/** "every weekday", "every week", "every 30 days": a schedule's rhythm inside a sentence. */
export function everyPhrase(seconds: number, fallback: (s: number) => string): string {
  if (seconds === DAY) return "every weekday";
  if (seconds === 604_800) return "every week";
  if (seconds === 2_592_000) return "every 30 days";
  return fallback(seconds).toLowerCase();
}

/** Plain words when a recurring payroll cannot be created, or undefined. */
export function scheduleProblem(people: number, total: bigint): string | undefined {
  if (people === 0) return "Add your team first.";
  if (people > MAX_SCHEDULE_EMPLOYEES) return `A schedule pays up to ${MAX_SCHEDULE_EMPLOYEES} people. You have ${people}.`;
  if (total <= 0n) return "Give everyone a salary above zero.";
  return undefined;
}

/** True when two schedules pay the same wallets the same amounts (a second press would double the payroll). */
export function sameTeam(a: { employees: readonly string[]; amounts: readonly bigint[] }, b: { employees: readonly string[]; amounts: readonly bigint[] }): boolean {
  if (a.employees.length !== b.employees.length) return false;
  const key = (s: { employees: readonly string[]; amounts: readonly bigint[] }) =>
    s.employees
      .map((e, i) => `${e.toLowerCase()}:${s.amounts[i]}`)
      .sort()
      .join("|");
  return key(a) === key(b);
}

/** Unclaimed pay can be taken back after this long (Payroll.RECLAIM_DELAY, 180 days). */
export const RECLAIM_AFTER_SECONDS = 180 * DAY;

/** When a run's unclaimed pay can be reclaimed, in unix seconds. */
export const reclaimableAt = (createdAt: number) => createdAt + RECLAIM_AFTER_SECONDS;
