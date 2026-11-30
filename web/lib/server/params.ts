/**
 * Query-string readers that never throw (audit W-12): a malformed value falls back to a default
 * instead of turning into an unhandled 500. No imports, unit tested in lib/audit/misc.test.ts.
 */

/** `?days=` for attendance: a whole number from 1 to 60, 14 when missing or malformed. */
export function parseDays(raw: string | null, fallback = 14, max = 60): number {
  const n = Number(raw ?? fallback);
  return Number.isFinite(n) ? Math.min(max, Math.max(1, Math.trunc(n))) : fallback;
}
