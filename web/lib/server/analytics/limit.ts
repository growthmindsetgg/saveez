import { sharedMemoryStore, type AnalyticsStore, type Cmd } from "./store.ts";

/**
 * Rate limits for the admin login and the beacon, on the analytics store (Upstash when configured).
 * If Redis cannot be reached, this instance's memory counter is used instead: weaker, never open.
 */

async function execWithFallback(store: AnalyticsStore, cmds: Cmd[]): Promise<unknown[]> {
  try {
    const r = await store.exec(cmds, { timeoutMs: 1500 });
    if (r.some((x) => x === undefined)) throw new Error("command failed");
    return r;
  } catch {
    if (store.kind === "memory") throw new Error("rate limit store failed");
    return sharedMemoryStore().exec(cmds);
  }
}

/** Fixed window: `limit` requests per `windowSeconds` for `key`. */
export async function fixedWindow(store: AnalyticsStore, key: string, limit: number, windowSeconds: number, nowMs: number): Promise<{ limited: boolean; retryAfter: number }> {
  const window = Math.floor(nowMs / 1000 / windowSeconds);
  const k = `${key}:${window}`;
  const [count] = await execWithFallback(store, [
    ["INCR", k],
    ["EXPIRE", k, windowSeconds + 5],
  ]);
  const elapsed = Math.floor(nowMs / 1000) % windowSeconds;
  return { limited: Number(count) > limit, retryAfter: windowSeconds - elapsed };
}

/**
 * Admin login: 5 attempts per 15 minutes per address, then locked for an hour. On top, at most 100
 * attempts per 15 minutes for everyone together (against guessing from many addresses); only attempts
 * that passed the per-address check count toward it, so one address cannot lock everyone out.
 */
export const LOGIN_RULES = { attempts: 5, windowSeconds: 15 * 60, lockSeconds: 60 * 60, globalAttempts: 100 } as const;

export type LoginGate = { allowed: true } | { allowed: false; retryAfter: number; reason: "locked" | "busy" };

const loginKeys = (ns: string, id: string) => ({ lock: `${ns}admin:lock:${id}`, attempts: `${ns}admin:att:${id}`, all: `${ns}admin:att:all` });

/**
 * Counts one login attempt BEFORE the password is checked, so parallel guesses cannot all slip in
 * before the first failure is recorded. The window starts at the first attempt.
 */
export async function loginGate(store: AnalyticsStore, ns: string, id: string): Promise<LoginGate> {
  const k = loginKeys(ns, id);
  const w = LOGIN_RULES.windowSeconds;
  const [lockTtl, , attempts] = await execWithFallback(store, [
    ["TTL", k.lock],
    ["SET", k.attempts, 0, "EX", w, "NX"],
    ["INCR", k.attempts],
  ]);
  if (Number(lockTtl) > 0) return { allowed: false, reason: "locked", retryAfter: Number(lockTtl) };
  if (Number(attempts) > LOGIN_RULES.attempts) {
    await execWithFallback(store, [["SET", k.lock, 1, "EX", LOGIN_RULES.lockSeconds]]);
    return { allowed: false, reason: "locked", retryAfter: LOGIN_RULES.lockSeconds };
  }
  const [, all] = await execWithFallback(store, [
    ["SET", k.all, 0, "EX", w, "NX"],
    ["INCR", k.all],
  ]);
  if (Number(all) > LOGIN_RULES.globalAttempts) return { allowed: false, reason: "busy", retryAfter: w };
  return { allowed: true };
}

/** A correct password clears this address's attempt counter. */
export async function loginSucceeded(store: AnalyticsStore, ns: string, id: string): Promise<void> {
  try {
    await execWithFallback(store, [["DEL", loginKeys(ns, id).attempts]]);
  } catch {
    // the window expires on its own
  }
}
