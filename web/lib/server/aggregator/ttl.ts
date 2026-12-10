import type { RouterId } from "./types.ts";

/**
 * How often prices and quotes refresh, end to end. Three layers decide how old a number on screen can
 * be: the server cache (below), the CDN (`Cache-Control` from http.ts) and the browser's own refresh
 * (components/markets). They are set together here so a refresh in the browser can actually bring a
 * newer quote: the browser interval is never shorter than the server cache plus the CDN window.
 *
 * Third-party limits this respects (checked 2026-12-09):
 * - LI.FI: 75 quotes per two hours without a key (100 a minute with one). Without LIFI_API_KEY it is
 *   asked at most once every 5 minutes per token and size, and is compare only anyway.
 * - Relay: its keyless POST /quote is deprecated and throttled (it answered 429 within seconds in
 *   testing); 50 a minute with RELAY_API_KEY.
 * - KyberSwap and Velora: no published limit for this use; a burst of 24 KyberSwap quotes answered
 *   200 in testing. Every key is shared by all visitors (in-flight requests are joined, and the value
 *   is shared through Redis when configured), so a busy page does not multiply calls.
 * Buys never read any of these caches: a buy always fetches fresh routes.
 */

/** KyberSwap and Velora (the venues SaveEZ builds through) and the pinned pools. */
export const FAST_QUOTE_TTL_MS = 10_000;
/** One stock with every venue (the detail page and the agent API). */
export const AGGREGATE_TTL_MS = 10_000;
/** The whole list of Robinhood tokens, with 1,000 USDG quotes for the buy allowlist. */
export const LIST_TTL_MS = 30_000;

/** Browser refresh of the detail page quotes (paused while the tab is hidden). */
export const DETAIL_REFRESH_MS = 15_000;
/** Browser refresh of the Markets list (paused while the tab is hidden). */
export const LIST_REFRESH_MS = 30_000;

/** CDN caching for the two public routes (seconds). s-maxage + stale-while-revalidate stays under the browser interval. */
export const DETAIL_CDN = { sMaxAge: 5, swr: 5 } as const;
export const LIST_CDN = { sMaxAge: 15, swr: 10 } as const;

/**
 * A compare-only quote older than this is not shown as a price (it reads "Rate limited" until the
 * venue is asked again), so a quote kept for minutes to respect a free rate limit never sits next to
 * live ones or ranks as the best. Measured 2026-12-09 at the US open: a 5-minute-old keyless LI.FI
 * quote for NVDA was 1.2% away from live and would have shown as the best price. Equal to the fast
 * TTL, so every price shown side by side was asked within the same few seconds (NVDA moved 0.25% in
 * 9 seconds that morning, more than the spread between venues).
 */
export const COMPARE_SHOWN_MAX_AGE_MS = FAST_QUOTE_TTL_MS;

type KeyEnv = { LIFI_API_KEY?: string; RELAY_API_KEY?: string };

/**
 * Server cache lifetime of one compare-only venue's quote for one token and size. Venues that allow it
 * refresh with the fast group; keyless LI.FI and Relay are asked less often and read "Rate limited"
 * in between (COMPARE_SHOWN_MAX_AGE_MS).
 */
export function compareVenueTtlMs(id: RouterId, env: KeyEnv): number {
  switch (id) {
    case "lifi":
      return env.LIFI_API_KEY ? FAST_QUOTE_TTL_MS : 5 * 60_000;
    case "relay":
      return env.RELAY_API_KEY ? FAST_QUOTE_TTL_MS : 60_000;
    default:
      // OpenOcean (no key), 0x and 1inch (asked only with a key).
      return FAST_QUOTE_TTL_MS;
  }
}

export const cacheControl = (c: { sMaxAge: number; swr: number }) => ({ "Cache-Control": `public, s-maxage=${c.sMaxAge}, stale-while-revalidate=${c.swr}` });
