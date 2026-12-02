import { test } from "node:test";
import assert from "node:assert/strict";
import { readSummary } from "./read.ts";
import { memoryStore } from "./store.ts";
import { TRACK_LIMIT, handleTrack } from "./track.ts";

const ORIGIN = "https://saveez.app";
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const env = { VERCEL: "1", VERCEL_ENV: "track-test", NODE_ENV: "test" };

function beacon(body: unknown, headers: Record<string, string> = {}) {
  return new Request(`${ORIGIN}/api/track`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json", "user-agent": CHROME, "x-real-ip": "203.0.113.10", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

test("valid events are recorded and answered with 204 and no body", async () => {
  const store = memoryStore();
  const res = await handleTrack(beacon({ event: "tx_prepared", action: "buy" }), { env, store });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(await res.text(), "");
  await handleTrack(beacon({ event: "wallet_connected", wallet: "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed" }), { env, store });
  const s = await readSummary({ env, store });
  assert.deepEqual(s.usage.rows.map((r) => [r.action, r.source, r.today.prepared]), [["buy", "app", 1]]);
  assert.equal(s.users.today.wallets, 1);
});

test("other sites, wrong content types and bad bodies are refused", async () => {
  const store = memoryStore();
  assert.equal((await handleTrack(beacon({ event: "pageview", path: "/" }, { origin: "https://evil.example" }), { env, store })).status, 403);
  assert.equal((await handleTrack(beacon({ event: "pageview", path: "/" }, { "content-type": "text/plain" }), { env, store })).status, 415);
  assert.equal((await handleTrack(beacon("{not json"), { env, store })).status, 400);
  assert.equal((await handleTrack(beacon({ event: "pageview", path: "no-slash" }), { env, store })).status, 400);
  assert.equal((await handleTrack(beacon({ event: "wallet_connected", wallet: "0x123" }), { env, store })).status, 400);
  assert.equal((await handleTrack(beacon({ event: "tx_prepared", action: "buy", source: "agent" }), { env, store })).status, 400); // only the server says "agent"
  assert.equal((await handleTrack(beacon({ event: "tx_prepared", action: "buy", extra: 1 }), { env, store })).status, 400);
  assert.equal((await handleTrack(beacon("x".repeat(2000)), { env, store })).status, 413);
});

test("crawlers are ignored", async () => {
  const store = memoryStore();
  const res = await handleTrack(beacon({ event: "pageview", path: "/" }, { "user-agent": "HeadlessChrome/120" }), { env, store });
  assert.equal(res.status, 204);
  assert.equal((await readSummary({ env, store })).visits.today.views, 0);
});

test("rate limited per address", async () => {
  const store = memoryStore();
  const now = () => 1_800_000_000_000;
  for (let i = 0; i < TRACK_LIMIT.limit; i++) assert.equal((await handleTrack(beacon({ event: "pageview", path: "/" }), { env, store, now })).status, 204);
  assert.equal((await handleTrack(beacon({ event: "pageview", path: "/" }), { env, store, now })).status, 429);
  assert.equal((await handleTrack(beacon({ event: "pageview", path: "/" }, { "x-real-ip": "203.0.113.11" }), { env, store, now })).status, 204);
});
