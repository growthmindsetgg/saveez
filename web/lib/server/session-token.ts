import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The sign-in cookie's value, kept free of database and framework code so it is unit tested
 * (session-token.test.ts). Audit W-08:
 * - lifetime 24 hours, renewed while in use (GET /api/session re-issues it when less than 12 hours are left);
 * - a per-wallet session version is inside the signed value, so raising it in the database (sign out)
 *   ends every older cookie for that wallet on the server, not only in this browser;
 * - in production only SESSION_SECRET signs it: the database's JWT secret is never used as a fallback.
 */

export const SESSION_HOURS = 24;
/** GET /api/session renews a valid cookie once less than this is left. */
export const RENEW_BELOW_HOURS = 12;
/** A shorter SESSION_SECRET is refused (treated as not set). */
export const MIN_SECRET_LENGTH = 32;

/** `__Host-` makes the browser refuse the cookie unless it is Secure, host-only and Path=/. Plain HTTP dev keeps the old name. */
export const cookieName = (production: boolean) => (production ? "__Host-sd_session" : "sd_session");

/**
 * The secret that signs sessions. Production: SESSION_SECRET only (at least 32 characters), so a
 * person who can read the database's JWT secret cannot mint a session. Development and tests may
 * fall back to SUPABASE_JWT_SECRET.
 */
export function sessionSecretFrom(env: { NODE_ENV?: string; SESSION_SECRET?: string; SUPABASE_JWT_SECRET?: string }): string {
  const own = env.SESSION_SECRET ?? "";
  if (env.NODE_ENV === "production") return own.length >= MIN_SECRET_LENGTH ? own : "";
  return own || env.SUPABASE_JWT_SECRET || "";
}

const mac = (payload: string, secret: string) => createHmac("sha256", `saveez-session-v2:${secret}`).update(payload).digest("hex");

export type SessionClaims = { wallet: string; expires: number; version: number };

/** `wallet.expires.version.mac`, wallet in lowercase. */
export function signSession(wallet: string, version: number, expires: number, secret: string): string {
  const payload = `${wallet.toLowerCase()}.${expires}.${version}`;
  return `${payload}.${mac(payload, secret)}`;
}

/** Checks the signature (constant time) and the expiry. Says nothing about revocation: the caller compares `version`. */
export function verifySession(value: string, secret: string, nowMs: number): SessionClaims | null {
  if (!secret || value.length > 200) return null;
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  const [wallet, expiresRaw, versionRaw, signature] = parts;
  if (!/^0x[0-9a-f]{40}$/.test(wallet) || !/^\d{1,16}$/.test(expiresRaw) || !/^\d{1,9}$/.test(versionRaw)) return null;
  const a = Buffer.from(signature);
  const b = Buffer.from(mac(`${wallet}.${expiresRaw}.${versionRaw}`, secret));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const expires = Number(expiresRaw);
  if (expires < nowMs) return null;
  return { wallet, expires, version: Number(versionRaw) };
}

/** The cookie value from a Cookie header, or null. */
export function readCookie(header: string | null, name: string): string | null {
  const raw = (header ?? "")
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${name}=`));
  return raw ? raw.slice(name.length + 1) : null;
}

/** True when a still-valid cookie should be re-issued (sliding renewal). */
export const needsRenewal = (c: SessionClaims, nowMs: number) => c.expires - nowMs < RENEW_BELOW_HOURS * 3600_000;
