import { configured, json } from "../backend";
import { agentClientIp, prunedMemoryStore } from "../agent/limit";
import { limitWallet, type Rule } from "../rate-limit";
import { dbRateLimitStore } from "../rate-limit-store";
import { cacheControl, DETAIL_CDN, LIST_CDN } from "./ttl";
import { AggregatorError } from "./types";

/**
 * Shared bits for the /api/markets routes: error replies and rate limits.
 * proxy.ts already limits every /api request when the account database is connected. These limits
 * add a per-route cap that also works without the database (kept in memory per server instance,
 * pruned so it cannot grow without bound), because every market request fans out to third-party APIs.
 */

const memoryStore = prunedMemoryStore();

export const READ_RULES: Rule[] = [{ name: "markets-read", limit: 60, windowSeconds: 60 }];
export const BUY_RULES: Rule[] = [
  { name: "markets-buy-minute", limit: 10, windowSeconds: 60 },
  { name: "markets-buy-hour", limit: 120, windowSeconds: 3600 },
];

/**
 * Null when allowed, else a 429 reply. Counted per client address (from a header the host sets,
 * see agentClientIp) and, with `key`, per address AND key together (for example the buy sender).
 * Never per key alone: anyone can name any wallet, so a key-only bucket would let one client lock
 * another wallet out (audit A-06).
 */
export async function marketLimit(request: Request, rules: Rule[], opts: { key?: string; shared?: boolean } = {}): Promise<Response | null> {
  const ip = agentClientIp(request.headers, { VERCEL: process.env.VERCEL, TRUSTED_IP_HEADER: process.env.TRUSTED_IP_HEADER });
  const useDb = opts.shared && configured();
  const secret = process.env.SESSION_SECRET || process.env.SUPABASE_JWT_SECRET || "saveez-markets";
  const ids = [`ip:${ip}`, ...(opts.key ? [`ip-key:${ip}|${opts.key.toLowerCase()}`] : [])];
  for (const id of ids) {
    const d = await limitWallet({
      wallet: id,
      secret,
      store: useDb ? dbRateLimitStore : memoryStore,
      now: new Date(),
      rules,
      onError: (e) => console.error("markets rate limit:", e instanceof Error ? e.message : e),
    });
    if (d.limited) {
      return json({ error: "Too many requests. Wait a moment and try again.", code: "rate-limited" }, 429, { "Retry-After": String(d.retryAfter) });
    }
  }
  return null;
}

/** Maps a thrown error to a reply. Unknown errors never leak details. */
export function errorReply(e: unknown, where: string): Response {
  if (e instanceof AggregatorError) return json({ error: e.message, code: e.code }, e.status);
  console.error(`${where}:`, e instanceof Error ? e.message : e);
  return json({ error: "Market data is not available right now. Try again in a minute.", code: "unavailable" }, 503);
}

/** CDN caching for the public market routes: short enough that the browser's refresh brings a newer quote (ttl.ts). */
export const DETAIL_CACHE = cacheControl(DETAIL_CDN);
export const LIST_CACHE = cacheControl(LIST_CDN);
