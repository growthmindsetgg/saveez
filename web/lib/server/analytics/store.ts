/**
 * Storage for the admin analytics (docs/ADMIN.md). Two backends behind one tiny interface:
 *
 * - Upstash Redis over its REST API (one `/pipeline` POST per batch, plain fetch, no package), when
 *   UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN are set, or the names Vercel's Upstash
 *   integration uses, KV_REST_API_URL + KV_REST_API_TOKEN.
 * - Memory, otherwise. It lives on globalThis, but proxy.ts and the route handlers may run in
 *   different instances, so the numbers can be incomplete and they reset on every deploy. The
 *   dashboard says so.
 *
 * Keys are namespaced per environment only ("saveez:an:production:"), never per deployment, so the
 * numbers survive deploys and a preview deployment sharing the database never mixes with production.
 *
 * The memory backend implements the small subset of Redis commands the analytics use, with the same
 * reply shapes as Upstash (numbers, strings, flat arrays), so the same code and tests run on both.
 */

export type Cmd = (string | number)[];

export interface AnalyticsStore {
  readonly kind: "redis" | "memory";
  /**
   * Runs the commands in order and returns one reply per command. A command that failed on its own
   * replies `undefined`; a failure to reach the store at all throws.
   */
  exec(cmds: Cmd[], opts?: { timeoutMs?: number }): Promise<unknown[]>;
}

export type StoreEnv = {
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
  KV_REST_API_URL?: string;
  KV_REST_API_TOKEN?: string;
  VERCEL_ENV?: string;
  NODE_ENV?: string;
};

/** "saveez:an:<environment>:". Per environment only, so numbers survive deploys. */
export function analyticsNamespace(env: StoreEnv = process.env as StoreEnv): string {
  const where = (env.VERCEL_ENV || env.NODE_ENV || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 20) || "dev";
  return `saveez:an:${where}:`;
}

/** The Upstash REST endpoint and token, from either naming. Only https (http only for a local server). */
export function redisConfigFrom(env: StoreEnv): { url: string; token: string } | null {
  const pairs: [string | undefined, string | undefined][] = [
    [env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN],
    [env.KV_REST_API_URL, env.KV_REST_API_TOKEN],
  ];
  for (const [rawUrl, rawToken] of pairs) {
    const url = rawUrl?.trim().replace(/\/+$/, "");
    const token = rawToken?.trim();
    if (!url || !token) continue;
    try {
      const u = new URL(url);
      const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
      if (u.protocol === "https:" || (u.protocol === "http:" && local)) return { url, token };
    } catch {
      // not a URL: try the other naming
    }
  }
  return null;
}

/** Upstash REST pipeline client. `fetchImpl` is injectable for tests. */
export function upstashStore(cfg: { url: string; token: string }, fetchImpl: typeof fetch = fetch): AnalyticsStore {
  return {
    kind: "redis",
    async exec(cmds, opts) {
      if (!cmds.length) return [];
      const res = await fetchImpl(`${cfg.url}/pipeline`, {
        method: "POST",
        headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(cmds.map((c) => c.map(String))),
        cache: "no-store",
        signal: AbortSignal.timeout(opts?.timeoutMs ?? 2500),
      });
      if (!res.ok) throw new Error(`analytics store answered ${res.status}`);
      const body = (await res.json()) as unknown;
      if (!Array.isArray(body)) throw new Error("analytics store sent an unexpected reply");
      return cmds.map((_, i) => {
        const r = body[i] as { result?: unknown; error?: unknown } | undefined;
        return r && !("error" in r && r.error) ? r.result : undefined;
      });
    },
  };
}

/* ------------------------------------------------------------------------------------------------
   Memory backend
------------------------------------------------------------------------------------------------ */

type Value = { type: "string"; v: string } | { type: "hash"; v: Map<string, number> } | { type: "set"; v: Set<string> } | { type: "zset"; v: Map<string, number> };
type Entry = { value: Value; expires: number | null };

const MAX_KEYS = 20_000;
const MAX_MEMBERS = 50_000;

/**
 * Redis subset in memory: GET, SET (EX, NX), DEL, EXISTS, TTL, EXPIRE, INCR, HINCRBY, HGETALL, SADD,
 * SCARD, PFADD, PFCOUNT (exact, several keys = union), ZINCRBY, ZREVRANGE (WITHSCORES),
 * ZREMRANGEBYRANK. Bounded so it cannot grow without limit.
 */
export function memoryStore(now: () => number = Date.now): AnalyticsStore {
  const data = new Map<string, Entry>();

  const live = (key: string): Entry | undefined => {
    const e = data.get(key);
    if (e && e.expires !== null && e.expires <= now()) {
      data.delete(key);
      return undefined;
    }
    return e;
  };
  const prune = () => {
    if (data.size < MAX_KEYS) return;
    for (const k of [...data.keys()]) live(k);
    if (data.size >= MAX_KEYS) data.delete(data.keys().next().value as string);
  };
  function get<T extends Value["type"]>(key: string, type: T, create: boolean): Extract<Value, { type: T }> | undefined {
    const e = live(key);
    if (e) {
      if (e.value.type !== type) throw new Error("WRONGTYPE");
      return e.value as Extract<Value, { type: T }>;
    }
    if (!create) return undefined;
    prune();
    const value = (type === "string" ? { type, v: "" } : type === "set" ? { type, v: new Set() } : { type, v: new Map() }) as Extract<Value, { type: T }>;
    data.set(key, { value, expires: null });
    return value;
  }
  const num = (x: string | number | undefined) => {
    const n = Number(x);
    if (!Number.isFinite(n)) throw new Error("not a number");
    return n;
  };

  function run(cmd: Cmd): unknown {
    const [name, ...a] = cmd;
    const args = a.map(String);
    switch (String(name).toUpperCase()) {
      case "GET": {
        const s = get(args[0], "string", false);
        return s ? s.v : null;
      }
      case "SET": {
        const [key, val, ...opts] = args;
        const upper = opts.map((o) => o.toUpperCase());
        if (upper.includes("NX") && live(key)) return null;
        const ex = upper.indexOf("EX");
        prune();
        data.set(key, { value: { type: "string", v: val }, expires: ex >= 0 ? now() + num(opts[ex + 1]) * 1000 : null });
        return "OK";
      }
      case "DEL":
        return args.reduce((n, k) => (live(k) && data.delete(k) ? n + 1 : n), 0);
      case "EXISTS":
        return args.reduce((n, k) => (live(k) ? n + 1 : n), 0);
      case "TTL": {
        const e = live(args[0]);
        if (!e) return -2;
        return e.expires === null ? -1 : Math.max(0, Math.ceil((e.expires - now()) / 1000));
      }
      case "EXPIRE": {
        const e = live(args[0]);
        if (!e) return 0;
        e.expires = now() + num(args[1]) * 1000;
        return 1;
      }
      case "INCR": {
        const s = get(args[0], "string", true)!;
        const n = (s.v === "" ? 0 : num(s.v)) + 1;
        s.v = String(n);
        return n;
      }
      case "HINCRBY": {
        const h = get(args[0], "hash", true)!;
        const n = (h.v.get(args[1]) ?? 0) + num(args[2]);
        if (h.v.has(args[1]) || h.v.size < MAX_MEMBERS) h.v.set(args[1], n);
        return n;
      }
      case "HGETALL": {
        const h = get(args[0], "hash", false);
        return h ? [...h.v].flatMap(([f, v]) => [f, String(v)]) : [];
      }
      case "SADD":
      case "PFADD": {
        const s = get(args[0], "set", true)!;
        let added = 0;
        for (const m of args.slice(1)) {
          if (!s.v.has(m) && s.v.size < MAX_MEMBERS) {
            s.v.add(m);
            added++;
          }
        }
        return String(name).toUpperCase() === "PFADD" ? (added ? 1 : 0) : added;
      }
      case "SCARD":
        return get(args[0], "set", false)?.v.size ?? 0;
      case "PFCOUNT": {
        if (args.length === 1) return get(args[0], "set", false)?.v.size ?? 0;
        const union = new Set<string>();
        for (const k of args) for (const m of get(k, "set", false)?.v ?? []) union.add(m);
        return union.size;
      }
      case "ZINCRBY": {
        const z = get(args[0], "zset", true)!;
        const n = (z.v.get(args[2]) ?? 0) + num(args[1]);
        if (z.v.has(args[2]) || z.v.size < MAX_MEMBERS) z.v.set(args[2], n);
        return String(n);
      }
      case "ZREVRANGE": {
        const z = get(args[0], "zset", false);
        if (!z) return [];
        // Like Redis: score descending, ties in reverse lexicographic order.
        const sorted = [...z.v].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? 1 : -1));
        const start = num(args[1]);
        const stop = num(args[2]);
        const slice = sorted.slice(start, stop < 0 ? sorted.length + stop + 1 : stop + 1);
        return args[3]?.toUpperCase() === "WITHSCORES" ? slice.flatMap(([m, s]) => [m, String(s)]) : slice.map(([m]) => m);
      }
      case "ZREMRANGEBYRANK": {
        // Ranks are ascending by score; negative ranks count from the top.
        const z = get(args[0], "zset", false);
        if (!z) return 0;
        const asc = [...z.v].sort((x, y) => x[1] - y[1] || (x[0] < y[0] ? -1 : 1));
        const len = asc.length;
        const norm = (r: number) => (r < 0 ? len + r : r);
        const from = Math.max(0, norm(num(args[1])));
        const to = Math.min(len - 1, norm(num(args[2])));
        let removed = 0;
        for (let i = from; i <= to; i++) {
          z.v.delete(asc[i][0]);
          removed++;
        }
        return removed;
      }
      default:
        throw new Error(`unsupported command ${String(name)}`);
    }
  }

  return {
    kind: "memory",
    async exec(cmds) {
      return cmds.map((c) => {
        try {
          return run(c);
        } catch {
          return undefined;
        }
      });
    },
  };
}

/* ------------------------------------------------------------------------------------------------
   The store for this process
------------------------------------------------------------------------------------------------ */

type Global = { __saveezAnalyticsMemory?: AnalyticsStore; __saveezAnalyticsRedis?: { key: string; store: AnalyticsStore } };
const g = globalThis as Global;

/** This instance's memory store (also the fallback for rate limits when Redis cannot be reached). */
export function sharedMemoryStore(): AnalyticsStore {
  return (g.__saveezAnalyticsMemory ??= memoryStore());
}

/** Upstash when configured (either naming), otherwise this instance's memory. */
export function analyticsStore(env: StoreEnv = process.env as StoreEnv): AnalyticsStore {
  const cfg = redisConfigFrom(env);
  if (!cfg) return sharedMemoryStore();
  const key = `${cfg.url}|${cfg.token.length}`;
  if (g.__saveezAnalyticsRedis?.key !== key) g.__saveezAnalyticsRedis = { key, store: upstashStore(cfg) };
  return g.__saveezAnalyticsRedis.store;
}
