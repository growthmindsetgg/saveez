/**
 * Small TTL cache for public market data (10 seconds to 5 minutes, see ttl.ts). Lives in memory per server instance,
 * and also in Upstash Redis when UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are set
 * (talked to over its REST API with fetch, so no extra package). Values must be JSON safe.
 *
 * Concurrent callers for the same key share one in-flight request, so a burst of visitors
 * does not fan out to the routers. A failed load is never cached.
 *
 * Never cache anything a transaction is built from: buys always fetch a fresh route.
 *
 * Redis is not trusted on read (audit D-W-08): keys are namespaced per environment and deployment
 * (VERCEL_ENV and the deployment or commit id), and a value read back from Redis is used only if the
 * caller's `validate` accepts it (lib/server/aggregator/cache-schemas.ts); otherwise it is loaded
 * fresh. A key cached without a validator never reads Redis (memory only).
 */

type Entry = { value: unknown; expires: number };

const memory = new Map<string, Entry>();
const inflight = new Map<string, Promise<unknown>>();
const MAX_ENTRIES = 500;

type Env = {
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
  VERCEL_ENV?: string;
  NODE_ENV?: string;
  VERCEL_DEPLOYMENT_ID?: string;
  VERCEL_GIT_COMMIT_SHA?: string;
};

/** "saveez:agg:<environment>:<deployment>:" so a preview deploy sharing the database never feeds production. */
export function cacheNamespace(env: Env = process.env as Env): string {
  const clean = (v: string | undefined, max: number) => (v ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, max);
  const where = clean(env.VERCEL_ENV || env.NODE_ENV, 20) || "dev";
  const build = clean(env.VERCEL_DEPLOYMENT_ID || env.VERCEL_GIT_COMMIT_SHA, 40) || "local";
  return `saveez:agg:${where}:${build}:`;
}

/** Checks a value read back from Redis: the value to use, or undefined to load it fresh. */
export type CacheValidator<T> = (v: unknown) => T | undefined;

function redisConfig(env: Env = process.env as Env) {
  const url = env.UPSTASH_REDIS_REST_URL?.replace(/\/+$/, "");
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
}

async function redisGet(key: string): Promise<unknown | undefined> {
  const cfg = redisConfig();
  if (!cfg) return undefined;
  try {
    const res = await fetch(`${cfg.url}/get/${encodeURIComponent(key)}`, {
      headers: { Authorization: `Bearer ${cfg.token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return undefined;
    const body = (await res.json()) as { result?: string | null };
    return typeof body.result === "string" ? JSON.parse(body.result) : undefined;
  } catch {
    return undefined;
  }
}

async function redisSet(key: string, value: unknown, ttlSeconds: number) {
  const cfg = redisConfig();
  if (!cfg) return;
  try {
    await fetch(`${cfg.url}/set/${encodeURIComponent(key)}?EX=${Math.max(1, Math.round(ttlSeconds))}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.token}` },
      body: JSON.stringify(value),
      cache: "no-store",
      signal: AbortSignal.timeout(1500),
    });
  } catch {
    // The memory copy is enough.
  }
}

/**
 * Returns the cached value for `key`, or loads it with `load` and keeps it for `ttlMs`. With
 * `validate`, the value is also shared through Redis and checked when read back; without it, only
 * this instance's memory is used.
 */
export async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>, now: () => number = Date.now, validate?: CacheValidator<T>): Promise<T> {
  const k = `${cacheNamespace()}${key}`;
  const hit = memory.get(k);
  if (hit && hit.expires > now()) return hit.value as T;
  const running = inflight.get(k);
  if (running) return running as Promise<T>;

  const p = (async () => {
    if (validate) {
      const raw = await redisGet(k);
      const remote = raw === undefined ? undefined : validate(raw);
      if (remote !== undefined) {
        remember(k, remote, ttlMs, now());
        return remote;
      }
    }
    const value = await load();
    remember(k, value, ttlMs, now());
    if (validate) void redisSet(k, value, ttlMs / 1000);
    return value;
  })();
  inflight.set(k, p);
  try {
    return await p;
  } finally {
    inflight.delete(k);
  }
}

function remember(key: string, value: unknown, ttlMs: number, at: number) {
  if (memory.size >= MAX_ENTRIES) {
    for (const [k, e] of memory) if (e.expires <= at) memory.delete(k);
    if (memory.size >= MAX_ENTRIES) memory.delete(memory.keys().next().value as string);
  }
  memory.set(key, { value, expires: at + ttlMs });
}

/** Test helper: forget everything. */
export function clearCache() {
  memory.clear();
  inflight.clear();
}

/** Runs `fn` over `items` with at most `limit` running at once, keeping the order of results. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}
