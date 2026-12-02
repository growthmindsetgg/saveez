import { createHmac } from "node:crypto";

/**
 * Keyed hashes for the analytics (docs/ADMIN.md, "Privacy"). Nothing personal is ever stored in the
 * clear: no IP address, no wallet address, no human user agent.
 *
 * - Visitors and agent clients: HMAC of (IP, user agent) under a key derived from ANALYTICS_SALT AND
 *   the UTC day, so the same person gets a different id every day and days cannot be linked.
 *   Only added to a daily HyperLogLog (a counter that cannot list what it counted).
 * - Wallets: HMAC of the address under a key derived from ANALYTICS_SALT, stable across days, so
 *   "new vs returning" can be told. Without the salt the stored value cannot be tested against an
 *   address.
 */

/** A shorter ANALYTICS_SALT is treated as not set. */
export const MIN_SALT_LENGTH = 16;

export type SaltEnv = { ANALYTICS_SALT?: string; NODE_ENV?: string };

/**
 * The salt, or null when unique counting is off. Production needs ANALYTICS_SALT (at least 16
 * characters); development and tests use a fixed local salt so the dashboard can be tried.
 */
export function analyticsSalt(env: SaltEnv = process.env as SaltEnv): string | null {
  const own = env.ANALYTICS_SALT?.trim() ?? "";
  if (own.length >= MIN_SALT_LENGTH) return own;
  return env.NODE_ENV === "production" ? null : "saveez-local-analytics-salt";
}

/** "2026-11-30" (UTC). */
export const utcDay = (d: Date) => d.toISOString().slice(0, 10);

const hmac = (key: string, data: string) => createHmac("sha256", key).update(data).digest("base64url").slice(0, 22);
const dayKey = (salt: string, purpose: string, day: string) => createHmac("sha256", salt).update(`saveez-analytics-v1:${purpose}:${day}`).digest("base64url");

/** Daily-rotated id of a human visitor. */
export const visitorId = (salt: string, day: string, ip: string, ua: string) => hmac(dayKey(salt, "visitor", day), `${ip}\n${ua}`);

/** Daily-rotated id of an agent client (its IP and user agent). */
export const agentClientId = (salt: string, day: string, ip: string, ua: string) => hmac(dayKey(salt, "agent", day), `${ip}\n${ua}`);

/** Stable id of a wallet (lowercased address). */
export const walletId = (salt: string, wallet: string) => hmac(`saveez-analytics-v1:wallet:${salt}`, wallet.toLowerCase());

/** Id of a client address for rate-limit buckets (never stored in the clear). */
export const limiterId = (secret: string, ip: string) => hmac(`saveez-analytics-v1:limit:${secret}`, ip);

/** True when the browser asks not to be tracked (Do Not Track or Global Privacy Control). */
export function prefersPrivacy(headers: { get(name: string): string | null }): boolean {
  return headers.get("sec-gpc")?.trim() === "1" || headers.get("dnt")?.trim() === "1";
}
