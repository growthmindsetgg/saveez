import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { parsePasswordHash, type ParsedHash } from "./password.ts";

/**
 * The admin session cookie (docs/ADMIN.md). Signed, not stored: `a1.<id>.<expires ms>.<mac>`.
 * - HttpOnly, SameSite=Strict, 12 hours, Secure in production;
 * - set twice, once with Path=/admin and once with Path=/api/admin (a cookie has a single path), so
 *   the rest of the site never receives it;
 * - the signing key mixes ADMIN_SESSION_SECRET with a digest of ADMIN_PASSWORD_HASH, so changing the
 *   password (or the secret) ends every existing session;
 * - logout puts the id on a deny list until it expires (lib/server/analytics/login.ts).
 */

export const ADMIN_SESSION_HOURS = 12;
export const ADMIN_SESSION_SECONDS = ADMIN_SESSION_HOURS * 3600;
export const MIN_ADMIN_SECRET_LENGTH = 32;
export const ADMIN_COOKIE_PATHS = ["/admin", "/api/admin"] as const;

export type AdminEnv = { NODE_ENV?: string; ADMIN_PASSWORD_HASH?: string; ADMIN_SESSION_SECRET?: string };

export type AdminConfig =
  | { ok: true; parsed: ParsedHash; signingKey: string; production: boolean }
  | { ok: false; reason: "no_hash" | "bad_hash" | "no_secret" };

/** `__Secure-` makes the browser refuse the cookie unless it is Secure. Plain HTTP development keeps a plain name. */
export const adminCookieName = (production: boolean) => (production ? "__Secure-saveez_admin" : "saveez_admin");

const g = globalThis as { __saveezAdminDevSecret?: string };

/**
 * Whether admin can be used, and with which key. No ADMIN_PASSWORD_HASH (or a malformed one): admin
 * is off and every login is refused. Production also needs ADMIN_SESSION_SECRET (32+ characters);
 * development falls back to a random per-process secret (sessions end on restart).
 */
export function adminConfig(env: AdminEnv = process.env as AdminEnv): AdminConfig {
  const line = env.ADMIN_PASSWORD_HASH?.trim();
  if (!line) return { ok: false, reason: "no_hash" };
  const parsed = parsePasswordHash(line);
  if (!parsed) return { ok: false, reason: "bad_hash" };
  const production = env.NODE_ENV === "production";
  let secret = env.ADMIN_SESSION_SECRET?.trim() ?? "";
  if (secret.length < MIN_ADMIN_SECRET_LENGTH) {
    if (production) return { ok: false, reason: "no_secret" };
    secret = g.__saveezAdminDevSecret ??= randomBytes(32).toString("base64url");
  }
  const hashDigest = createHash("sha256").update(line).digest("base64url");
  return { ok: true, parsed, signingKey: `saveez-admin-session-v1:${secret}:${hashDigest}`, production };
}

const mac = (payload: string, key: string) => createHmac("sha256", key).update(payload).digest("base64url");

export type AdminClaims = { id: string; expires: number };

export function signAdminSession(signingKey: string, nowMs: number): { value: string; claims: AdminClaims } {
  const id = randomBytes(16).toString("base64url");
  const expires = nowMs + ADMIN_SESSION_SECONDS * 1000;
  const payload = `a1.${id}.${expires}`;
  return { value: `${payload}.${mac(payload, signingKey)}`, claims: { id, expires } };
}

/** Checks the signature (constant time) and the expiry. The deny list is checked by the caller. */
export function verifyAdminSession(value: string | null | undefined, signingKey: string, nowMs: number): AdminClaims | null {
  if (!value || value.length > 200) return null;
  const parts = value.split(".");
  if (parts.length !== 4 || parts[0] !== "a1") return null;
  const [, id, expRaw, sig] = parts;
  if (!/^[A-Za-z0-9_-]{22}$/.test(id) || !/^\d{1,16}$/.test(expRaw)) return null;
  const a = Buffer.from(sig);
  const b = Buffer.from(mac(`a1.${id}.${expRaw}`, signingKey));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const expires = Number(expRaw);
  // Also refuse a token claiming to live longer than a session can.
  if (expires <= nowMs || expires > nowMs + ADMIN_SESSION_SECONDS * 1000 + 60_000) return null;
  return { id, expires };
}

/** Two Set-Cookie values (one per path). */
export function adminSessionCookies(value: string, production: boolean): string[] {
  const secure = production ? "; Secure" : "";
  return ADMIN_COOKIE_PATHS.map((path) => `${adminCookieName(production)}=${value}; Path=${path}; HttpOnly; SameSite=Strict; Max-Age=${ADMIN_SESSION_SECONDS}${secure}`);
}

export function clearAdminCookies(production: boolean): string[] {
  const secure = production ? "; Secure" : "";
  return ADMIN_COOKIE_PATHS.map((path) => `${adminCookieName(production)}=; Path=${path}; HttpOnly; SameSite=Strict; Max-Age=0${secure}`);
}

/** Deny-list key for a logged-out session id. */
export const revokedKey = (ns: string, id: string) => `${ns}admin:revoked:${id}`;

/** Headers on every admin response: never cached, never indexed. */
export const ADMIN_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store, max-age=0",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  // Not "no-referrer": with it, browsers send `Origin: null` on the login form post and the strict
  // same-origin check would refuse it. "same-origin" still sends nothing to other sites.
  "Referrer-Policy": "same-origin",
};
