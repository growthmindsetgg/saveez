import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyRequest } from "./classify.ts";
import { recordHit, recordTrackEvent, trackAgentToolCall, type RecordContext } from "./record.ts";
import { readSummary } from "./read.ts";
import { memoryStore, type AnalyticsStore, type Cmd } from "./store.ts";

const IP = "203.0.113.77";
const WALLET = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const env = { VERCEL_ENV: "test-env", NODE_ENV: "test" };
const NOW = new Date("2026-11-30T12:00:00Z");

/** A memory store that also keeps every command it was sent, to check nothing personal is written. */
function capturing(): AnalyticsStore & { sent: Cmd[] } {
  const inner = memoryStore(() => NOW.getTime());
  const sent: Cmd[] = [];
  return {
    kind: "memory",
    sent,
    exec(cmds, opts) {
      sent.push(...cmds);
      return inner.exec(cmds, opts);
    },
  };
}

const ctx = (over: Partial<RecordContext> = {}): RecordContext => ({ now: NOW, salt: "test-salt-0123456789", ip: IP, ua: CHROME, privacy: false, env, ...over });
const page = (path: string, headers: Record<string, string> = {}) =>
  classifyRequest({ method: "GET", pathname: path, headers: new Headers({ "user-agent": CHROME, "sec-fetch-dest": "document", ...headers }) });

test("page views, uniques, bots, agents and usage add up on the dashboard", async () => {
  const store = capturing();
  await recordHit(page("/"), ctx(), store);
  await recordHit(page("/markets"), ctx(), store);
  await recordHit(page("/"), ctx({ ip: "198.51.100.1" }), store);
  await recordHit(page("/"), ctx({ ip: "198.51.100.2", privacy: true }), store); // DNT: view counted, no unique
  await recordHit(classifyRequest({ method: "GET", pathname: "/", headers: new Headers({ "user-agent": "Googlebot/2.1" }) }), ctx({ ua: "Googlebot/2.1" }), store);
  const mcp = classifyRequest({ method: "POST", pathname: "/mcp", headers: new Headers({ "user-agent": "claude-code/1.0" }) });
  await recordHit(mcp, ctx({ ua: "claude-code/1.0" }), store);
  await recordHit(mcp, ctx({ ua: "claude-code/1.0" }), store);
  await recordHit(classifyRequest({ method: "POST", pathname: "/api/agent/prepare_buy", headers: new Headers({ "user-agent": "x/1" }) }), ctx({ ip: "192.0.2.9", ua: "x/1" }), store);
  await recordHit(classifyRequest({ method: "POST", pathname: "/api/chat", headers: new Headers({ "user-agent": CHROME }) }), ctx(), store);
  await trackAgentToolCall("prepare_sip_plan", "mcp", { now: NOW, env, store });
  await trackAgentToolCall("prepare_sip_plan", "rest", { now: NOW, env, store }); // REST is counted by proxy.ts already
  await trackAgentToolCall("get_quote", "mcp", { now: NOW, env, store });

  const s = await readSummary({ now: NOW, env, store });
  assert.equal(s.storage, "memory");
  assert.equal(s.today, "2026-11-30");
  assert.deepEqual(s.visits.today, { views: 4, visitors: 2, privateViews: 1 });
  assert.equal(s.visits.total.views, 4);
  assert.equal(s.bots.today, 1);
  assert.equal(s.agents.today.requests, 3);
  assert.equal(s.agents.today.clients, 2);
  assert.deepEqual(s.agents.today.byKind.mcp, { requests: 2, clients: 1 });
  assert.equal(s.agents.today.byKind.rest.requests, 1);
  assert.equal(s.usage.chat.today, 1);
  assert.equal(s.usage.marketsViews.today, 1);
  assert.deepEqual(
    s.usage.rows.map((r) => [r.action, r.source, r.today.prepared]),
    [
      ["plan", "agent", 1],
      ["buy", "agent", 1],
    ],
  );
  assert.deepEqual(s.top.pagesToday[0], { label: "/", count: 3 });
  assert.deepEqual(s.top.agentsToday[0], { label: "claude-code/1.0", count: 2 });
  assert.deepEqual(s.top.botsToday[0], { label: "Googlebot/2.1", count: 1 });
  assert.equal(s.series.length, 30);
  assert.equal(s.series[29].views, 4);
  assert.equal(s.series[0].views, 0);

  // Nothing personal was ever written: no IP, no human user agent.
  const written = JSON.stringify(store.sent);
  assert.ok(!written.includes(IP));
  assert.ok(!written.includes("198.51.100"));
  assert.ok(!written.includes("Chrome/131"));
});

test("wallets: hashed, new vs returning, DNT skips the unique", async () => {
  const store = capturing();
  const day2 = new Date("2026-12-01T09:00:00Z");
  await recordTrackEvent({ event: "wallet_connected", wallet: WALLET }, ctx(), store);
  await recordTrackEvent({ event: "wallet_connected", wallet: WALLET.toLowerCase() }, ctx(), store);
  await recordTrackEvent({ event: "wallet_connected", wallet: "0x" + "1".repeat(40) }, ctx({ privacy: true }), store);
  let s = await readSummary({ now: NOW, env, store });
  assert.deepEqual(s.users.today, { connects: 3, wallets: 1, new: 1, returning: 0 });
  assert.equal(s.users.total.wallets, 1);

  // Next day the same wallet is returning.
  await recordTrackEvent({ event: "wallet_connected", wallet: WALLET }, ctx({ now: day2 }), store);
  s = await readSummary({ now: day2, env, store });
  assert.deepEqual(s.users.today, { connects: 1, wallets: 1, new: 0, returning: 1 });
  assert.equal(s.users.total.wallets, 1);
  assert.equal(s.users.total.connects, 4);

  const written = JSON.stringify(store.sent).toLowerCase();
  assert.ok(!written.includes(WALLET.toLowerCase().slice(2)));
  assert.ok(!written.includes("1".repeat(40)));
});

test("visitor ids rotate daily: totals are visitor-days", async () => {
  const store = capturing();
  await recordHit(page("/"), ctx(), store);
  await recordHit(page("/"), ctx({ now: new Date("2026-12-01T09:00:00Z") }), store);
  const s = await readSummary({ now: new Date("2026-12-01T10:00:00Z"), env, store });
  assert.equal(s.visits.today.visitors, 1);
  assert.equal(s.visits.total.visitorDays, 2);
});

test("transactions prepared and confirmed from the beacon", async () => {
  const store = capturing();
  await recordTrackEvent({ event: "tx_prepared", action: "plan", source: "app" }, ctx(), store);
  await recordTrackEvent({ event: "tx_confirmed", action: "plan", source: "app" }, ctx(), store);
  await recordTrackEvent({ event: "tx_prepared", action: "deposit", source: "chat" }, ctx(), store);
  await recordTrackEvent({ event: "pageview", path: "/dashboard/0xabc" }, ctx(), store);
  const s = await readSummary({ now: NOW, env, store });
  assert.deepEqual(
    s.usage.rows.map((r) => [r.action, r.source, r.total.prepared, r.total.confirmed]),
    [
      ["plan", "app", 1, 1],
      ["deposit", "chat", 1, 0],
    ],
  );
  assert.deepEqual(s.top.pagesTotal, [{ label: "(other)", count: 1 }]);
});

test("without a salt no unique ids are written at all", async () => {
  const store = capturing();
  await recordHit(page("/"), ctx({ salt: null }), store);
  await recordTrackEvent({ event: "wallet_connected", wallet: WALLET }, ctx({ salt: null }), store);
  assert.ok(!store.sent.some((c) => c[0] === "PFADD" || c[0] === "SADD"));
  const s = await readSummary({ now: NOW, env: { ...env, NODE_ENV: "production" }, store });
  assert.equal(s.uniquesEnabled, false);
});

test("recordHit swallows store failures", async () => {
  const broken: AnalyticsStore = { kind: "redis", exec: async () => Promise.reject(new Error("down")) };
  await recordHit(page("/"), ctx(), broken);
});
