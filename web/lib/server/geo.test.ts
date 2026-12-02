import { test } from "node:test";
import assert from "node:assert/strict";
import { geoCheck, geoGuard } from "./geo.ts";
import { ATTESTATION_VERSION, jurisdictionOf, normalizeCountry } from "../jurisdiction.ts";
import { attestationKey, clearAttestation, hasAttested, readAttestation, saveAttestation } from "../attestation.ts";

const VERCEL = { VERCEL: "1", NODE_ENV: "production" };
const h = (init: Record<string, string> = {}) => new Headers(init);

test("jurisdiction lists: US persons, restricted and prohibited countries", () => {
  for (const c of ["US", "us", "PR", "GU", "VI"]) assert.equal(jurisdictionOf(c), "us", c);
  for (const c of ["CA", "GB", "CH"]) assert.equal(jurisdictionOf(c), "restricted", c);
  for (const c of ["CU", "BY", "IR", "KP", "RU", "SY", "UA", "SS", "SD", "MM", "VE"]) assert.equal(jurisdictionOf(c), "prohibited", c);
  for (const c of ["DE", "FR", "IN", "SG", "BR", "JP"]) assert.equal(jurisdictionOf(c), "allowed", c);
  for (const c of ["", "XX", "USA", "1", null, undefined]) assert.equal(jurisdictionOf(c), "unknown", String(c));
  assert.equal(normalizeCountry(" de "), "DE");
});

test("on Vercel the x-vercel-ip-country header decides, and blocked countries get a reason", () => {
  assert.deepEqual(geoCheck(h({ "x-vercel-ip-country": "DE" }), VERCEL), { country: "DE", status: "allowed", blocked: false, source: "vercel" });
  for (const c of ["US", "CA", "GB", "CH", "RU", "UA", "VE"]) {
    const g = geoCheck(h({ "x-vercel-ip-country": c }), VERCEL);
    assert.equal(g.blocked, true, c);
    assert.ok(g.message && !g.message.includes("—"), c);
  }
});

test("without Vercel the header is not trusted unless the host names one", () => {
  // Production off Vercel without GEO_COUNTRY_HEADER (and TRUSTED_IP_HEADER): a configuration refusal (D-W-01, D-W-06).
  const off = geoCheck(h({ "x-vercel-ip-country": "DE" }), { NODE_ENV: "production" });
  assert.equal(off.country, null, "a visitor-sent header is ignored off Vercel");
  assert.equal(off.blocked, true);
  assert.equal(off.reason, "config");
  // In development it stays open (nothing to read, unknown is allowed there).
  assert.equal(geoCheck(h({ "x-vercel-ip-country": "US" }), { NODE_ENV: "development" }).blocked, false, "a visitor-sent header is ignored off Vercel");
  const cf = { NODE_ENV: "production", GEO_COUNTRY_HEADER: "cf-ipcountry", TRUSTED_IP_HEADER: "cf-connecting-ip" };
  assert.equal(geoCheck(h({ "cf-ipcountry": "US" }), cf).blocked, true);
  assert.equal(geoCheck(h({ "cf-ipcountry": "FR" }), cf).source, "header");
  assert.equal(geoCheck(h({ "cf-ipcountry": "FR" }), cf).blocked, false);
});

test("unknown country is blocked in production unless GEO_ALLOW_UNKNOWN=1, and allowed in development unless GEO_BLOCK_UNKNOWN=1", () => {
  assert.equal(geoCheck(h(), VERCEL).blocked, true);
  assert.equal(geoCheck(h(), VERCEL).status, "unknown");
  assert.equal(geoCheck(h(), VERCEL).reason, "unknown");
  assert.match(geoCheck(h(), VERCEL).message!, /could not tell/);
  // The explicit opt-out lifts every unknown, Tor and pseudo codes included; a listed country stays blocked.
  for (const c of [undefined, "XX", "T1", "EU"]) assert.equal(geoCheck(h(c ? { "x-vercel-ip-country": c } : {}), { ...VERCEL, GEO_ALLOW_UNKNOWN: "1" }).blocked, false, String(c));
  assert.equal(geoCheck(h({ "x-vercel-ip-country": "US" }), { ...VERCEL, GEO_ALLOW_UNKNOWN: "1" }).blocked, true);
  const dev = { VERCEL: "1", NODE_ENV: "development" };
  assert.equal(geoCheck(h(), dev).blocked, false);
  const strict = geoCheck(h({ "x-vercel-ip-country": "ZZ" }), { ...dev, GEO_BLOCK_UNKNOWN: "1" });
  assert.equal(strict.blocked, true);
  assert.match(strict.message!, /could not tell/);
});

test("GEO_TEST_COUNTRY works in development only", () => {
  assert.equal(geoCheck(h(), { NODE_ENV: "development", GEO_TEST_COUNTRY: "US" }).blocked, true);
  assert.equal(geoCheck(h({ "x-vercel-ip-country": "DE" }), { ...VERCEL, GEO_TEST_COUNTRY: "US" }).blocked, false, "ignored in production");
  assert.equal(geoCheck(h({ "x-vercel-ip-country": "US" }), { ...VERCEL, GEO_TEST_COUNTRY: "DE" }).blocked, true, "ignored in production");
});

test("geoGuard answers 451 with a reason, or null", async () => {
  const req = (c: string) => new Request("https://saveez.app/api/x", { headers: { "x-vercel-ip-country": c } });
  assert.equal(geoGuard(req("DE"), VERCEL), null);
  const r = geoGuard(req("US"), VERCEL)!;
  assert.equal(r.status, 451);
  assert.equal(r.headers.get("Cache-Control"), "no-store");
  const body = (await r.json()) as { error: string; geo: { country: string; status: string } };
  assert.deepEqual(body.geo, { country: "US", status: "us", reason: "country" });
  assert.match(body.error, /United States/);
  // A site that is not set up answers 503 with its own code, not 451.
  const cfg = geoGuard(req("DE"), { NODE_ENV: "production" })!;
  assert.equal(cfg.status, 503);
  assert.equal(((await cfg.json()) as { code: string }).code, "geo_not_configured");
});

test("testnet (enforced: false) never blocks, not even a listed country or a site without the proxy headers; missing means enforced", async () => {
  const off = { enforced: false } as const;
  for (const c of ["US", "CA", "RU"]) {
    const g = geoCheck(h({ "x-vercel-ip-country": c }), { ...VERCEL, ...off });
    assert.equal(g.blocked, false, c);
    assert.equal(g.reason, undefined, c);
  }
  assert.equal(geoCheck(h({ "x-vercel-ip-country": "US" }), { ...VERCEL, ...off }).status, "us", "the country is still read");
  // Production off Vercel without GEO_COUNTRY_HEADER would answer 503 on mainnet; not on testnet.
  assert.equal(geoCheck(h({}), { NODE_ENV: "production", ...off }).blocked, false);
  assert.equal(geoGuard(new Request("https://saveez.app/api/x", { headers: { "x-vercel-ip-country": "US" } }), { ...VERCEL, ...off }), null);
  // An explicit env without the flag keeps the mainnet rules (fail closed).
  assert.equal(geoCheck(h({ "x-vercel-ip-country": "US" }), VERCEL).blocked, true);
  assert.equal(geoCheck(h({ "x-vercel-ip-country": "US" }), { ...VERCEL, enforced: true }).blocked, true);
  // This suite runs as mainnet: the default (process) env enforces.
  assert.equal(geoCheck(h({}), { NODE_ENV: "production" }).blocked, true);
});

test("attestation is stored per wallet, case-insensitive, and a new wording asks again", () => {
  const m = new Map<string, string>();
  const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  const A = "0xAbC0000000000000000000000000000000000001";
  assert.equal(hasAttested(A, s), false);
  assert.equal(saveAttestation(A, s, 123), true);
  assert.equal(hasAttested(A.toLowerCase(), s), true);
  assert.deepEqual(readAttestation(A, s), { v: ATTESTATION_VERSION, at: 123 });
  assert.equal(hasAttested("0x0000000000000000000000000000000000000002", s), false, "another wallet must attest itself");
  m.set(attestationKey(A), JSON.stringify({ v: "old", at: 1 }));
  assert.equal(hasAttested(A, s), false, "old wording no longer counts");
  m.set(attestationKey(A), "not json");
  assert.equal(hasAttested(A, s), false);
  saveAttestation(A, s);
  clearAttestation(A, s);
  assert.equal(hasAttested(A, s), false);
  assert.equal(hasAttested(undefined, s), false);
  assert.equal(hasAttested(A), false, "no browser storage means not attested");
});
