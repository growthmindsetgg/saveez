import { randomInt } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SESSION_HOURS, cookieName, readCookie, sessionSecretFrom, signSession, verifySession, type SessionClaims } from "./session-token.ts";

/**
 * Server-only helpers for the account database (Supabase) and the signed-in session.
 *
 * Secrets live in environment variables and never reach the browser:
 *   the project URL (SUPABASE_URL, or NEXT_PUBLIC_SUPABASE_URL as set by Vercel's Supabase integration),
 *   the server key (SUPABASE_SERVICE_ROLE_KEY, or SUPABASE_SECRET_KEY as set by Vercel's Supabase integration),
 *   and SESSION_SECRET (SUPABASE_JWT_SECRET only outside production). The integration does NOT set
 *   SESSION_SECRET: add it by hand (32 characters or more), or the account features stay off.
 * The database tables have row level security switched on with no public policies, so the
 * only way in is through these API routes, which check a wallet signature first.
 */

const PRODUCTION = () => process.env.NODE_ENV === "production";
const COOKIE = () => cookieName(PRODUCTION());

/**
 * Secret that signs the sign-in cookie (and keys the rate-limit hashes). Production: SESSION_SECRET
 * only, at least 32 characters; without it the account features stay off rather than fall back to
 * the database's JWT secret (audit W-08). Development may fall back to SUPABASE_JWT_SECRET.
 */
export function sessionSecret() {
  return sessionSecretFrom(process.env);
}

/**
 * The database address and server key, from our own names or the ones Vercel's Supabase integration
 * creates. Never the public (anon or publishable) key: every table has row level security with no
 * public policies, so that key could read and write nothing and the features would fail silently.
 */
export function supabaseEnv(env: Record<string, string | undefined>): { url: string; key: string } | null {
  const url = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  const key = (env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY || "").trim();
  return url && key ? { url, key } : null;
}

let warnedNoSecret = false;
export function configured() {
  const database = !!supabaseEnv(process.env);
  const secret = !!sessionSecret();
  // Connecting Supabase through Vercel does not set SESSION_SECRET. Say so once in the server log,
  // so "database connected but every account feature is off" is not a mystery. The browser still
  // only sees "not connected"; which setting is missing is not shown to visitors.
  if (database && !secret && !warnedNoSecret) {
    warnedNoSecret = true;
    console.warn("SaveEZ account database found, but SESSION_SECRET is missing or shorter than 32 characters, so account features stay off.");
  }
  return database && secret;
}

let client: SupabaseClient | undefined;
export function db(): SupabaseClient {
  if (!client) {
    const env = supabaseEnv(process.env);
    if (!env) throw new Error("account database not configured");
    client = createClient(env.url, env.key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}

/** A fresh 24-hour cookie for `address` at its current session version. */
export function sessionCookie(address: string, version: number) {
  const value = signSession(address, version, Date.now() + SESSION_HOURS * 3600_000, sessionSecret());
  const secure = PRODUCTION() ? "; Secure" : "";
  return `${COOKIE()}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_HOURS * 3600}${secure}`;
}

export function clearCookie() {
  const secure = PRODUCTION() ? "; Secure" : "";
  return `${COOKIE()}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

/** The signed claims in this request's cookie (signature and expiry checked; revocation NOT checked). */
export function sessionClaims(request: Request): SessionClaims | null {
  const value = readCookie(request.headers.get("cookie"), COOKIE());
  return value ? verifySession(value, sessionSecret(), Date.now()) : null;
}

/** The wallet's current session version (0 until it first signs out). Throws when the database fails. */
export async function sessionVersion(wallet: string): Promise<number> {
  const { data, error } = await db().from("profiles").select("session_version").eq("wallet", wallet).maybeSingle();
  if (error) throw new Error("session lookup failed");
  return Number((data as { session_version?: number } | null)?.session_version ?? 0);
}

/**
 * The signed-in wallet (lowercase) for this request, or null. Checks the signature, the expiry AND
 * that the session was not ended on the server (session version). Fails closed: a database error
 * means not signed in.
 */
export async function sessionWallet(request: Request): Promise<string | null> {
  const claims = sessionClaims(request);
  if (!claims) return null;
  try {
    return (await sessionVersion(claims.wallet)) === claims.version ? claims.wallet : null;
  } catch {
    return null;
  }
}

/** Ends every session of this wallet on every device: older cookies no longer match the version. */
export async function revokeSessions(wallet: string): Promise<void> {
  const current = await sessionVersion(wallet);
  const { error } = await db().from("profiles").update({ session_version: current + 1 }).eq("wallet", wallet);
  if (error) throw new Error("sign out failed");
}

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

export const notConfigured = () =>
  json({ configured: false, code: "backend_not_configured", error: "The account database is not connected yet." }, 503);

export const needSignIn = () => json({ code: "sign_in_required", error: "Sign in with your wallet first." }, 401);

export const isWallet = (s: unknown): s is string => typeof s === "string" && /^0x[0-9a-fA-F]{40}$/.test(s);

/** Today's date in UTC as YYYY-MM-DD. */
export const today = () => new Date().toISOString().slice(0, 10);

/**
 * Single-use sign-in codes, stored in the `sign_in_nonces` table (see supabase/schema.sql).
 * `take` deletes the row and reports whether it was there and still valid, in one statement,
 * so two requests can never both use the same nonce.
 */
export const dbNonceStore = {
  async put(nonce: string, expiresAt: Date) {
    // Clear out old unused codes first, so the table stays small.
    await db().from("sign_in_nonces").delete().lt("expires_at", new Date().toISOString());
    const { error } = await db().from("sign_in_nonces").insert({ nonce, expires_at: expiresAt.toISOString() });
    if (error) throw new Error("Could not save the sign-in code.");
  },
  async take(nonce: string, now: Date) {
    const { data, error } = await db()
      .from("sign_in_nonces")
      .delete()
      .eq("nonce", nonce)
      .gt("expires_at", now.toISOString())
      .select("nonce");
    if (error) return false;
    return (data ?? []).length === 1;
  },
};

/**
 * The domain(s) sign-in messages must name. SITE_DOMAIN (comma-separated, for example
 * "saveez.app") if set, otherwise the host this request was sent to.
 * The host comes from the request URL, which the hosting provider routes by: a request that
 * reaches this deployment was sent to this deployment's host.
 */
export function signInDomains(request: Request): string[] {
  const fixed = (process.env.SITE_DOMAIN ?? "")
    .split(",")
    .map((d) => d.trim())
    .filter(Boolean);
  return fixed.length ? fixed : [new URL(request.url).host];
}

const UID_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // no 0, 1, I or O: easy to read aloud and type

function newUid() {
  let out = "EZ-";
  for (let i = 0; i < 8; i++) out += UID_ALPHABET[randomInt(UID_ALPHABET.length)];
  return out;
}

export type Profile = { wallet: string; uid: string; username: string | null; account_type: "individual" | "business" | null };

/**
 * Returns the wallet's profile, creating it with a fresh unique ID the first time.
 * Called at sign-in, so every signed-in wallet has a profile.
 */
export async function ensureProfile(wallet: string): Promise<Profile> {
  const found = await db().from("profiles").select("wallet, uid, username, account_type").eq("wallet", wallet).maybeSingle();
  if (found.error) throw new Error("profile lookup failed");
  if (found.data?.uid) return found.data as Profile;

  for (let attempt = 0; attempt < 5; attempt++) {
    const uid = newUid();
    const res = found.data
      ? await db().from("profiles").update({ uid }).eq("wallet", wallet).select("wallet, uid, username, account_type").single()
      : await db().from("profiles").insert({ wallet, uid }).select("wallet, uid, username, account_type").single();
    if (!res.error) return res.data as Profile;
    if (res.error.code !== "23505") throw new Error("profile create failed");
    // 23505 is a uniqueness clash: either the ID is taken (try another) or the row was just created by a parallel request.
    const again = await db().from("profiles").select("wallet, uid, username, account_type").eq("wallet", wallet).maybeSingle();
    if (again.data?.uid) return again.data as Profile;
  }
  throw new Error("could not allocate a unique id");
}
