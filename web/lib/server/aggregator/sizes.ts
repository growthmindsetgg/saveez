/**
 * Trade sizes (USD of USDG) for venue quotes. Caller-chosen sizes are snapped to this ladder before they
 * reach a cache key or a router (security audit A-04), so callers cannot invent new cache keys: at
 * most 13 sizes per token exist, each cached briefly (ttl.ts). No imports, so the agent tools can use it
 * to tell callers about the rounding.
 */

/** Default for agents (documented in the agent tools). The Markets detail page asks for 1,000 and 10,000. */
export const DEFAULT_SIZES_USD = [100, 1000];

export const SIZE_LADDER_USD = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000, 25_000, 50_000, 100_000] as const;

/** The ladder size nearest to `n` (on a log scale). */
export function snapSize(n: number): number {
  let best: number = SIZE_LADDER_USD[0];
  for (const s of SIZE_LADDER_USD) if (Math.abs(Math.log(s / n)) < Math.abs(Math.log(best / n))) best = s;
  return best;
}

/** At most 4 distinct ladder sizes, ascending; the defaults when nothing usable is given. */
export function cleanSizes(sizesUsd?: number[]): number[] {
  const given = (Array.isArray(sizesUsd) ? sizesUsd : []).slice(0, 8).filter((n) => typeof n === "number" && Number.isFinite(n) && n > 0);
  const s = [...new Set((given.length ? given : DEFAULT_SIZES_USD).map(snapSize))].sort((a, b) => a - b).slice(0, 4);
  return s.length ? s : DEFAULT_SIZES_USD;
}
