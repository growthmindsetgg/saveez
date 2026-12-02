import { agentClientIp, type ClientIpEnv } from "../agent/limit.ts";
import { readCookie } from "../session-token.ts";
import {
  ADMIN_HEADERS,
  adminConfig,
  adminCookieName,
  adminSessionCookies,
  clearAdminCookies,
  revokedKey,
  signAdminSession,
  verifyAdminSession,
  type AdminClaims,
  type AdminEnv,
} from "./admin-session.ts";
import { limiterId } from "./hash.ts";
import { loginGate, loginSucceeded } from "./limit.ts";
import { MAX_PASSWORD_LENGTH, verifyPassword } from "./password.ts";
import { analyticsNamespace, analyticsStore, type AnalyticsStore, type StoreEnv } from "./store.ts";

/**
 * POST /api/admin/login and /api/admin/logout, without framework code so they are unit tested
 * (login.test.ts). Both are plain HTML form posts and answer with a 303 back to /admin, carrying
 * only a short status code (`?e=failed`, never a hint about the password).
 *
 * Order on login: strict same-origin check, admin configured, rate limit (counted before the slow
 * password check), then the scrypt comparison.
 */

export type LoginDeps = { env?: AdminEnv & StoreEnv & ClientIpEnv; store?: AnalyticsStore; now?: () => number };

/** Status codes the login page understands. */
export type LoginError = "failed" | "locked" | "busy" | "config" | "origin";

const redirect = (to: string, extra: [string, string][] = []) => {
  const headers = new Headers({ ...ADMIN_HEADERS, Location: to });
  for (const [k, v] of extra) headers.append(k, v);
  return new Response(null, { status: 303, headers });
};
const back = (e?: LoginError, extra: [string, string][] = []) => redirect(e ? `/admin?e=${e}` : "/admin", extra);

/**
 * Stricter than the site-wide check (lib/server/origin-check.ts): the Origin header must be present
 * and name this host, and a browser's fetch metadata, when sent, must say same-origin.
 */
export function strictSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  if (!origin || origin === "null") return false;
  try {
    return new URL(origin).host.toLowerCase() === new URL(request.url).host.toLowerCase();
  } catch {
    return false;
  }
}

async function readPassword(request: Request): Promise<string | null> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.startsWith("application/x-www-form-urlencoded") && !type.startsWith("multipart/form-data")) return null;
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > 8192) return null;
  try {
    const form = await request.formData();
    const value = form.get("password");
    return typeof value === "string" && value.length > 0 && value.length <= MAX_PASSWORD_LENGTH ? value : null;
  } catch {
    return null;
  }
}

export async function handleLogin(request: Request, deps: LoginDeps = {}): Promise<Response> {
  const env = deps.env ?? (process.env as AdminEnv & StoreEnv & ClientIpEnv);
  if (!strictSameOrigin(request)) return back("origin");
  const cfg = adminConfig(env);
  if (!cfg.ok) return back("config");

  const store = deps.store ?? analyticsStore(env);
  const ns = analyticsNamespace(env);
  const id = limiterId(cfg.signingKey, agentClientIp(request.headers, env));
  let gate;
  try {
    gate = await loginGate(store, ns, id);
  } catch {
    return back("busy"); // no counter at all: refuse rather than allow unlimited guesses
  }
  if (!gate.allowed) return back(gate.reason, [["Retry-After", String(gate.retryAfter)]]);

  const password = await readPassword(request);
  let ok = false;
  if (password !== null) {
    try {
      ok = await verifyPassword(password, cfg.parsed);
    } catch {
      ok = false;
    }
  }
  if (!ok) return back("failed");

  await loginSucceeded(store, ns, id);
  const { value } = signAdminSession(cfg.signingKey, (deps.now ?? Date.now)());
  return back(undefined, adminSessionCookies(value, cfg.production).map((c) => ["Set-Cookie", c]));
}

/**
 * The valid, not logged-out admin session, or null. `cookie` reads a cookie by name (from
 * `cookies()` in a page, or a Cookie header). Fails closed: if the deny list cannot be read, the
 * visitor is treated as signed out.
 */
export async function adminSessionFrom(cookie: (name: string) => string | null | undefined, deps: LoginDeps = {}): Promise<AdminClaims | null> {
  const env = deps.env ?? (process.env as AdminEnv & StoreEnv);
  const cfg = adminConfig(env);
  if (!cfg.ok) return null;
  const claims = verifyAdminSession(cookie(adminCookieName(cfg.production)), cfg.signingKey, (deps.now ?? Date.now)());
  if (!claims) return null;
  try {
    const [revoked] = await (deps.store ?? analyticsStore(env)).exec([["EXISTS", revokedKey(analyticsNamespace(env), claims.id)]], { timeoutMs: 2000 });
    if (revoked === undefined || Number(revoked) > 0) return null;
  } catch {
    return null;
  }
  return claims;
}

export async function handleLogout(request: Request, deps: LoginDeps = {}): Promise<Response> {
  const env = deps.env ?? (process.env as AdminEnv & StoreEnv);
  if (!strictSameOrigin(request)) return back("origin");
  const cfg = adminConfig(env);
  const production = env.NODE_ENV === "production";
  if (cfg.ok) {
    const now = (deps.now ?? Date.now)();
    const claims = verifyAdminSession(readCookie(request.headers.get("cookie"), adminCookieName(cfg.production)), cfg.signingKey, now);
    if (claims) {
      const ttl = Math.max(1, Math.ceil((claims.expires - now) / 1000));
      try {
        await (deps.store ?? analyticsStore(env)).exec([["SET", revokedKey(analyticsNamespace(env), claims.id), 1, "EX", ttl]], { timeoutMs: 2000 });
      } catch {
        // The cookie is still cleared below; the signature expires within 12 hours.
      }
    }
  }
  return back(undefined, clearAdminCookies(production).map((c) => ["Set-Cookie", c]));
}
