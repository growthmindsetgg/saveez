import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readCookie } from "../session-token.ts";
import { ADMIN_SESSION_SECONDS, adminConfig, adminCookieName, signAdminSession, verifyAdminSession } from "./admin-session.ts";
import { LOGIN_RULES } from "./limit.ts";
import { adminSessionFrom, handleLogin, handleLogout } from "./login.ts";
import { hashPassword } from "./password.ts";
import { memoryStore } from "./store.ts";

// A random password per run: no real password is ever written into the tests.
const PASSWORD = randomBytes(18).toString("base64url");
const SECRET = randomBytes(32).toString("base64url");
const HASH = await hashPassword(PASSWORD, { N: 16384, r: 8, p: 1 });
const ORIGIN = "https://saveez.app";
const prodEnv = { NODE_ENV: "production", ADMIN_PASSWORD_HASH: HASH, ADMIN_SESSION_SECRET: SECRET, VERCEL: "1", VERCEL_ENV: "production" };

function loginRequest(password: string, opts: { origin?: string | null; ip?: string; site?: string } = {}) {
  const headers = new Headers({ "content-type": "application/x-www-form-urlencoded", "x-real-ip": opts.ip ?? "203.0.113.5" });
  if (opts.origin !== null) headers.set("origin", opts.origin ?? ORIGIN);
  if (opts.site) headers.set("sec-fetch-site", opts.site);
  return new Request(`${ORIGIN}/api/admin/login`, { method: "POST", headers, body: new URLSearchParams({ password }) });
}

const cookiesOf = (res: Response) => res.headers.getSetCookie();
const cookieHeaderFrom = (res: Response) =>
  cookiesOf(res)
    .map((c) => c.split(";")[0])
    .join("; ");

test("admin config: off without a hash, production needs the session secret", () => {
  assert.deepEqual(adminConfig({}), { ok: false, reason: "no_hash" });
  assert.deepEqual(adminConfig({ ADMIN_PASSWORD_HASH: "nonsense" }), { ok: false, reason: "bad_hash" });
  assert.deepEqual(adminConfig({ NODE_ENV: "production", ADMIN_PASSWORD_HASH: HASH, ADMIN_SESSION_SECRET: "short" }), { ok: false, reason: "no_secret" });
  assert.equal(adminConfig({ NODE_ENV: "development", ADMIN_PASSWORD_HASH: HASH }).ok, true); // dev: random per-process secret
  assert.equal(adminConfig(prodEnv).ok, true);
});

test("session tokens: signed, expiring, bound to the password hash", () => {
  const cfg = adminConfig(prodEnv);
  assert.ok(cfg.ok);
  const now = 1_800_000_000_000;
  const { value, claims } = signAdminSession(cfg.signingKey, now);
  assert.deepEqual(verifyAdminSession(value, cfg.signingKey, now + 1000), claims);
  assert.equal(verifyAdminSession(value, cfg.signingKey, now + ADMIN_SESSION_SECONDS * 1000 + 1), null);
  assert.equal(verifyAdminSession(value.slice(0, -2) + "xx", cfg.signingKey, now), null);
  assert.equal(verifyAdminSession(value.replace(/\.(\d+)\./, (_, e) => `.${Number(e) + 1}.`), cfg.signingKey, now), null);
  const other = adminConfig({ ...prodEnv, ADMIN_PASSWORD_HASH: HASH.replace(/:[^:]+$/, `:${Buffer.alloc(32, 9).toString("base64url")}`) });
  assert.ok(other.ok);
  assert.equal(verifyAdminSession(value, other.signingKey, now), null);
});

test("not configured: every login is refused", async () => {
  const res = await handleLogin(loginRequest(PASSWORD), { env: { NODE_ENV: "production" }, store: memoryStore() });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "/admin?e=config");
  assert.equal(cookiesOf(res).length, 0);
});

test("a cross-site or Origin-less post is refused before anything else", async () => {
  const store = memoryStore();
  for (const req of [loginRequest(PASSWORD, { origin: "https://evil.example" }), loginRequest(PASSWORD, { origin: null }), loginRequest(PASSWORD, { site: "cross-site" })]) {
    const res = await handleLogin(req, { env: prodEnv, store });
    assert.equal(res.headers.get("location"), "/admin?e=origin");
    assert.equal(cookiesOf(res).length, 0);
  }
});

test("the right password sets two strict cookies (one per admin path); a wrong one sets none", async () => {
  const store = memoryStore();
  const bad = await handleLogin(loginRequest("wrong-password"), { env: prodEnv, store });
  assert.equal(bad.headers.get("location"), "/admin?e=failed");
  assert.equal(cookiesOf(bad).length, 0);
  assert.equal(bad.headers.get("cache-control"), "no-store, max-age=0");
  assert.match(bad.headers.get("x-robots-tag") ?? "", /noindex/);

  const ok = await handleLogin(loginRequest(PASSWORD), { env: prodEnv, store });
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get("location"), "/admin");
  const cookies = cookiesOf(ok);
  assert.equal(cookies.length, 2);
  for (const c of cookies) {
    assert.ok(c.startsWith("__Secure-saveez_admin="));
    assert.match(c, /HttpOnly/);
    assert.match(c, /SameSite=Strict/);
    assert.match(c, /Secure/);
    assert.match(c, new RegExp(`Max-Age=${ADMIN_SESSION_SECONDS}`));
  }
  assert.deepEqual(cookies.map((c) => /Path=([^;]+)/.exec(c)?.[1]).sort(), ["/admin", "/api/admin"]);
  assert.ok(!cookies.join("").includes(PASSWORD));

  const header = cookieHeaderFrom(ok);
  const session = await adminSessionFrom((name) => readCookie(header, name), { env: prodEnv, store });
  assert.ok(session);
});

test("five attempts per address, then locked for an hour, even with the right password", async () => {
  const store = memoryStore();
  for (let i = 0; i < LOGIN_RULES.attempts; i++) {
    const res = await handleLogin(loginRequest("nope", { ip: "198.51.100.8" }), { env: prodEnv, store });
    assert.equal(res.headers.get("location"), "/admin?e=failed");
  }
  const locked = await handleLogin(loginRequest(PASSWORD, { ip: "198.51.100.8" }), { env: prodEnv, store });
  assert.equal(locked.headers.get("location"), "/admin?e=locked");
  assert.equal(locked.headers.get("retry-after"), String(LOGIN_RULES.lockSeconds));
  assert.equal(cookiesOf(locked).length, 0);
  // Another address is not affected.
  const other = await handleLogin(loginRequest(PASSWORD, { ip: "198.51.100.9" }), { env: prodEnv, store });
  assert.equal(other.headers.get("location"), "/admin");
});

test("one address hammering the form cannot lock everyone else out", async () => {
  const store = memoryStore();
  for (let i = 0; i < 60; i++) await handleLogin(loginRequest("nope", { ip: "198.51.100.66" }), { env: prodEnv, store });
  const other = await handleLogin(loginRequest(PASSWORD, { ip: "198.51.100.67" }), { env: prodEnv, store });
  assert.equal(other.headers.get("location"), "/admin");
});

test("a store that cannot count refuses the login instead of allowing unlimited guesses", async () => {
  const broken = { kind: "memory" as const, exec: async () => Promise.reject(new Error("down")) };
  const res = await handleLogin(loginRequest(PASSWORD), { env: prodEnv, store: broken });
  assert.equal(res.headers.get("location"), "/admin?e=busy");
  assert.equal(cookiesOf(res).length, 0);
});

test("logout clears both cookies and ends the session on the server", async () => {
  const store = memoryStore();
  const ok = await handleLogin(loginRequest(PASSWORD), { env: prodEnv, store });
  const header = cookieHeaderFrom(ok);
  const out = await handleLogout(new Request(`${ORIGIN}/api/admin/logout`, { method: "POST", headers: { origin: ORIGIN, cookie: header } }), { env: prodEnv, store });
  assert.equal(out.status, 303);
  const cleared = cookiesOf(out);
  assert.equal(cleared.length, 2);
  for (const c of cleared) assert.match(c, /Max-Age=0/);
  // The old cookie no longer opens the dashboard, even if a copy was kept.
  assert.equal(await adminSessionFrom((name) => readCookie(header, name), { env: prodEnv, store }), null);
});

test("development uses a plain cookie name without Secure (plain HTTP on localhost)", async () => {
  const devEnv = { NODE_ENV: "development", ADMIN_PASSWORD_HASH: HASH };
  const res = await handleLogin(new Request("http://localhost:3000/api/admin/login", {
    method: "POST",
    headers: { origin: "http://localhost:3000", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: PASSWORD }),
  }), { env: devEnv, store: memoryStore() });
  const cookies = cookiesOf(res);
  assert.equal(cookies.length, 2);
  assert.ok(cookies.every((c) => c.startsWith(`${adminCookieName(false)}=`) && !/Secure/.test(c)));
});
