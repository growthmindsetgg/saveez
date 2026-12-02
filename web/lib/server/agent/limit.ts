import { bucketKey, clientIp, type RateLimitStore, type Rule } from "../rate-limit.ts";

/**
 * Rate limits for agent routes outside /api (/mcp, /a2a), which proxy.ts does not cover, and for
 * /api/agent when the account database is not configured (proxy.ts then limits nothing).
 * Same keyed-hash buckets as lib/server/rate-limit.ts. Without the shared database counter, a
 * per-instance memory counter is used: weaker, but never nothing.
 *
 * One rule, one key and one store per kind on every surface (REST, MCP, A2A), so prepare_* is one
 * shared 20 a minute per client wherever it is called from (audit A-04).
 */

export const AGENT_RULES = {
  rpc: { name: "agent-rpc", limit: 60, windowSeconds: 60 },
  read: { name: "agent-read", limit: 120, windowSeconds: 60 },
  prepare: { name: "agent-prepare", limit: 20, windowSeconds: 60 },
} satisfies Record<string, Rule>;

/**
 * The IETF `RateLimit-Policy` field (draft-ietf-httpapi-ratelimit-headers): one `"name";q=<limit>;w=<window seconds>`
 * item per rule, comma-separated. Only the static policy is sent: with the account database the
 * counter lives in proxy.ts for some routes, so a per-request "remaining" could not be truthful everywhere.
 */
export function rateLimitPolicy(...rules: Rule[]): string {
  return rules.map((r) => `"${r.name}";q=${r.limit};w=${r.windowSeconds}`).join(", ");
}

/** The IETF `RateLimit` field for a refused request: nothing left in `rule`, the window resets in `retryAfter` seconds. */
export function rateLimitExhausted(rule: Rule, retryAfter: number): string {
  return `"${rule.name}";r=0;t=${retryAfter}`;
}

/** At most this many JSON-RPC messages in one POST /mcp batch. Each one is counted on its own. */
export const MAX_BATCH = 5;

export type ClientIpEnv = { VERCEL?: string; TRUSTED_IP_HEADER?: string };

/**
 * The client address used for rate limits (audit A-06). Only headers the hosting side sets are
 * trusted, never ones a visitor can write:
 * - On Vercel: `x-real-ip`, set by Vercel itself (lib/server/rate-limit.ts).
 * - Elsewhere: the header named in TRUSTED_IP_HEADER (for example "cf-connecting-ip" behind
 *   Cloudflare, or "x-real-ip" set by your own reverse proxy). Only set it when the proxy in front
 *   overwrites that header on every request. For a list header the right-most entry (added by the
 *   proxy itself) is used.
 * - Otherwise every client shares one bucket ("local"). Safe, but one client can use up the limit
 *   for everyone, so production must run on Vercel or set TRUSTED_IP_HEADER.
 */
export function agentClientIp(headers: Headers, env: ClientIpEnv): string {
  if (env.VERCEL) return clientIp(headers, env);
  const name = env.TRUSTED_IP_HEADER?.trim().toLowerCase();
  if (name && /^[a-z0-9-]{1,64}$/.test(name)) {
    const ip = headers.get(name)?.split(",").pop()?.trim();
    if (ip && ip.length <= 64 && /^[0-9a-fA-F:.]+$/.test(ip)) return ip;
    return "proxy-unknown";
  }
  return "local";
}

const processEnv = (): ClientIpEnv => ({ VERCEL: process.env.VERCEL, TRUSTED_IP_HEADER: process.env.TRUSTED_IP_HEADER });

/** Fixed-window counter in this instance's memory, pruned so it cannot grow without bound. */
export function prunedMemoryStore(maxKeys = 10_000): RateLimitStore {
  const counts = new Map<string, { window: number; n: number }>();
  return {
    async hit(key, windowSeconds, now) {
      const window = Math.floor(now.getTime() / 1000 / windowSeconds);
      const cur = counts.get(key);
      const n = cur && cur.window === window ? cur.n + 1 : 1;
      if (!cur && counts.size >= maxKeys) {
        for (const [k, v] of counts) if (v.window !== window) counts.delete(k);
        if (counts.size >= maxKeys) counts.clear();
      }
      counts.set(key, { window, n });
      return n;
    },
  };
}

const memory = prunedMemoryStore();

export async function limitAgent(p: {
  rule: Rule;
  headers: Headers;
  store?: RateLimitStore;
  env?: ClientIpEnv;
  secret?: string;
  now?: Date;
}): Promise<{ limited: false } | { limited: true; retryAfter: number }> {
  const now = p.now ?? new Date();
  const key = bucketKey(p.rule, agentClientIp(p.headers, p.env ?? processEnv()), p.secret ?? (process.env.SESSION_SECRET || process.env.SUPABASE_JWT_SECRET || "agent"));
  let count: number;
  try {
    count = await (p.store ?? memory).hit(key, p.rule.windowSeconds, now);
  } catch {
    // Shared counter unreachable: fall back to this instance's memory counter rather than nothing.
    count = await memory.hit(key, p.rule.windowSeconds, now);
  }
  if (count > p.rule.limit) {
    const elapsed = Math.floor(now.getTime() / 1000) % p.rule.windowSeconds;
    return { limited: true, retryAfter: p.rule.windowSeconds - elapsed };
  }
  return { limited: false };
}
