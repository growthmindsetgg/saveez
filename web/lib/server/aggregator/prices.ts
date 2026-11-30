import type { Address, Freshness, ProviderStatus, RefPrice, RobinhoodToken } from "./types.ts";

/**
 * Reference prices for Robinhood stock tokens, per TOKEN, in USD: the token's Chainlink feed on
 * Robinhood Chain, read on-chain with latestRoundData. The feed already returns the price of one
 * token with the share multiplier applied (docs/ROBINHOOD-CHAIN.md, finding 4), so it is never
 * scaled again. Only a VERIFIED feed is used (GLD's "GLD / USD" feed is not confirmed to price the
 * Robinhood token, so GLD has no reference).
 *
 * Stock feeds publish 24/5 and hold Friday's last price over the weekend and on holidays, so the
 * freshness label says "Market closed, price from Fri" rather than calling the feed broken. The
 * 24/7 feeds (TSLA, NVDA, GOOGL, SNDK) are shown for information only and never used for a buy.
 */

export const STALE_HOURS = 26;
/**
 * During market hours a reference counts as LIVE (fresh: the tight reference band, no size cap) only
 * if its feed updated within this many hours (audit D-W-07). The feeds publish on a 0.5% deviation
 * (heartbeat 24 h), so a quiet stock can go a few hours without an update: it then falls back to the
 * closed-market rules (5,000 USDG cap, quote slippage with the reference + 2% floor), which is the
 * safe side. Older than STALE_HOURS is "old" for the label.
 */
export const LIVE_MAX_AGE_HOURS = 2;
export const sourceFor = (ticker: string) => `Chainlink ${ticker} / USD feed`;
export const source247For = (ticker: string) => `Chainlink ${ticker} / USD 24/7 feed`;

/* ---------------------------------------------------------------------------------------------
   US market hours (NYSE regular session, New York time)
--------------------------------------------------------------------------------------------- */

const HOLIDAYS = new Set([
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
]);
const EARLY_CLOSE = new Set(["2026-11-27", "2026-12-24", "2027-11-26"]);
/**
 * The years the tables above cover, derived from them. Outside these years the holidays are unknown,
 * so the market counts as CLOSED (fail safe: closed-market rules for buys, never the live band) until
 * the next year's NYSE holidays are added from https://www.nyse.com/markets/hours-calendars.
 */
export const MARKET_YEARS_COVERED: ReadonlySet<number> = new Set([...HOLIDAYS].map((d) => Number(d.slice(0, 4))));

const NY = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function nyParts(d: Date) {
  const p = Object.fromEntries(NY.formatToParts(d).map((x) => [x.type, x.value]));
  return { weekday: p.weekday as string, date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/**
 * True during the regular US session (9:30 to 16:00 New York time, 13:00 on early-close days).
 * False for any year the holiday table does not cover (MARKET_YEARS_COVERED): unknown holidays are
 * treated as closed, never as open.
 */
export function isMarketOpen(now: Date): boolean {
  const { weekday, date, minutes } = nyParts(now);
  if (!MARKET_YEARS_COVERED.has(Number(date.slice(0, 4)))) return false;
  if (weekday === "Sat" || weekday === "Sun" || HOLIDAYS.has(date)) return false;
  const close = EARLY_CLOSE.has(date) ? 13 * 60 : 16 * 60;
  return minutes >= 9 * 60 + 30 && minutes < close;
}

/**
 * How fresh a price is. `continuous` is for feeds that keep publishing while the market is closed
 * (24/7 feeds): they are judged on age only. `fresh` (live: good enough to set a buy minimum from
 * the reference band) needs the market open (or a 24/7 feed) and an update within LIVE_MAX_AGE_HOURS.
 */
export function freshness(updatedAt: Date, now: Date, continuous = false): Freshness {
  const ageHours = Math.max(0, (now.getTime() - updatedAt.getTime()) / 3_600_000);
  const marketOpen = isMarketOpen(now);
  const stale = (!marketOpen && !continuous) || ageHours > STALE_HOURS;
  const fresh = !stale && ageHours <= LIVE_MAX_AGE_HOURS;
  const from = nyParts(updatedAt);
  const sameDay = from.date === nyParts(now).date;
  const day = sameDay ? "today" : from.weekday;
  let label: string;
  if (!marketOpen && !continuous) label = `Market closed, price from ${day}`;
  else if (ageHours > STALE_HOURS) label = `Old price, from ${day}`;
  else if (ageHours < 1) label = `Updated ${Math.max(1, Math.round(ageHours * 60))} min ago`;
  else if (!fresh) label = `Not updated for ${Math.round(ageHours)} h`;
  else label = `Updated ${Math.round(ageHours)} h ago`;
  return { marketOpen, stale, fresh, ageHours: Math.round(ageHours * 100) / 100, label };
}

/* ---------------------------------------------------------------------------------------------
   On-chain feeds
--------------------------------------------------------------------------------------------- */

export type FeedRound = { answer: bigint; decimals: number; updatedAt: number };

/** Reads Chainlink feeds. The default implementation (onchain.ts) uses viem on Robinhood Chain. */
export type FeedReader = (feeds: Address[]) => Promise<Map<string, FeedRound>>;

export function roundToPrice(r: FeedRound): number | null {
  if (r.answer <= 0n || r.updatedAt <= 0 || r.decimals < 0 || r.decimals > 36) return null;
  const scale = 10n ** BigInt(r.decimals);
  return Number(r.answer / scale) + Number(r.answer % scale) / Number(scale);
}

function fromRound(feed: Address, rounds: Map<string, FeedRound>, now: Date, continuous: boolean, sourceId: RefPrice["sourceId"], source: string, decimals: number): RefPrice | null {
  const r = rounds.get(feed.toLowerCase());
  // decimals() must match the pinned record: a different value means a swapped or broken feed (audit D-W-12).
  if (r && r.decimals !== decimals) return null;
  const price = r ? roundToPrice(r) : null;
  if (!r || !price) return null;
  const at = new Date(r.updatedAt * 1000);
  // A feed timestamp in the future is not trusted.
  if (at.getTime() > now.getTime() + 5 * 60_000) return null;
  return { price, updatedAt: at.toISOString(), sourceId, source, feed, freshness: freshness(at, now, continuous) };
}

/** The buy reference for one token: its verified standard Chainlink feed, else none. */
export function referenceFor(token: RobinhoodToken, rounds: Map<string, FeedRound>, now: Date): RefPrice | null {
  if (!token.feed?.verified) return null;
  return fromRound(token.feed.address, rounds, now, false, "chainlink", sourceFor(token.ticker), token.feed.decimals);
}

/** The 24/7 feed price, where one exists. Display only, never a buy reference. */
export function reference247For(token: RobinhoodToken, rounds: Map<string, FeedRound>, now: Date): RefPrice | null {
  if (!token.feed?.verified || !token.feed.feed247) return null;
  return fromRound(token.feed.feed247, rounds, now, true, "chainlink-247", source247For(token.ticker), token.feed.decimals);
}

/** The feeds a set of tokens needs (verified standard feeds, plus 24/7 feeds when asked). */
export function feedsOf(tokens: readonly RobinhoodToken[], with247 = false): Address[] {
  const out = new Set<Address>();
  for (const t of tokens) {
    if (!t.feed?.verified) continue;
    out.add(t.feed.address);
    if (with247 && t.feed.feed247) out.add(t.feed.feed247);
  }
  return [...out];
}

/** Reads every feed once. A failed read gives an empty map (no reference, so buys are refused). */
export async function readRounds(feeds: Address[], reader: FeedReader | null): Promise<{ rounds: Map<string, FeedRound>; ok: boolean }> {
  if (!reader || feeds.length === 0) return { rounds: new Map(), ok: !!reader };
  try {
    return { rounds: await reader(feeds), ok: true };
  } catch {
    return { rounds: new Map(), ok: false };
  }
}

export function priceProviders(feedsOk: boolean, dexOk: boolean): ProviderStatus[] {
  return [
    { id: "chainlink", name: "Chainlink feeds on Robinhood Chain", kind: "price", state: feedsOk ? "live" : "error", note: feedsOk ? undefined : "Feed read failed; no reference price, so buys are refused." },
    { id: "hoodscan", name: "HoodScan public API", kind: "data", state: dexOk ? "live" : "error", note: dexOk ? "Liquidity, volume, holders and DEX price. Off-chain, display only." : "Unavailable; showing the pinned snapshot from the asset list." },
    { id: "robinhood-registry", name: "Robinhood token registry", kind: "list", state: "live", note: "Pinned copy; the live registry can only add compare-only rows." },
  ];
}
