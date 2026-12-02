import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyRequest, isAdminPath, isBot, pageTemplate, uaLabel } from "./classify.ts";

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const doc = { "user-agent": CHROME, "sec-fetch-dest": "document", accept: "text/html" };
const req = (pathname: string, headers: Record<string, string> = doc, method = "GET") => classifyRequest({ method, pathname, headers: new Headers(headers) });

test("a browser document load is a human page view, by route template", () => {
  assert.deepEqual(req("/"), { type: "page", page: "/" });
  assert.deepEqual(req("/markets/AAPL"), { type: "page", page: "/markets/[ticker]" });
  assert.deepEqual(req("/guide/index.html"), { type: "page", page: "/guide" });
  assert.deepEqual(req("/invest/"), { type: "page", page: "/invest" });
});

test("unknown paths never reach the top list as themselves (no addresses, no 404 spam)", () => {
  assert.equal(pageTemplate("/dashboard/0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed"), "(other)");
  assert.equal(pageTemplate("/wp-admin/setup.php"), "(other)");
  assert.equal(pageTemplate("/research/nvda"), "/research/[asset]");
});

test("prefetches, RSC payloads, assets and fetches are not page views", () => {
  assert.equal(req("/", { ...doc, rsc: "1" }).type, "skip");
  assert.equal(req("/", { ...doc, "next-router-prefetch": "1" }).type, "skip");
  assert.equal(req("/", { ...doc, "sec-purpose": "prefetch" }).type, "skip");
  assert.equal(req("/", { "user-agent": CHROME, "sec-fetch-dest": "empty" }).type, "skip");
  assert.equal(req("/", doc, "HEAD").type, "skip");
  assert.equal(req("/", doc, "POST").type, "skip"); // server actions
});

test("the admin area, the beacon and framework paths are never counted", () => {
  for (const p of ["/admin", "/admin/x", "/api/admin/login", "/api/track", "/_next/data/x"]) assert.equal(req(p).type, "skip", p);
  assert.equal(isAdminPath("/admin"), true);
  assert.equal(isAdminPath("/api/admin/logout"), true);
  assert.equal(isAdminPath("/administrator"), false);
});

test("crawlers and scripts are counted as bots, separately", () => {
  const hit = req("/", { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" });
  assert.deepEqual(hit, { type: "bot", page: "/", ua: "Googlebot/2.1" });
  assert.equal(isBot(""), true);
  assert.equal(isBot(null), true);
  assert.equal(isBot("curl/8.4.0"), true);
  assert.equal(isBot(CHROME), false);
  assert.equal(isBot("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"), false);
});

test("agent surface is classified by kind", () => {
  const ua = { "user-agent": "claude-code/1.0" };
  assert.equal((req("/mcp", ua, "POST") as { kind: string }).kind, "mcp");
  assert.equal((req("/a2a", ua, "POST") as { kind: string }).kind, "a2a");
  assert.equal((req("/api/agent/get_quote", ua) as { kind: string }).kind, "rest");
  for (const p of ["/llms.txt", "/llms-full.txt", "/openapi.json", "/.well-known/api-catalog", "/md/start"]) assert.equal((req(p, ua) as { kind: string }).kind, "discovery", p);
  assert.equal((req("/start", { accept: "text/markdown", "user-agent": CHROME }) as { kind: string }).kind, "discovery");
});

test("agent prepare_* over REST counts as a prepared action by an agent", () => {
  assert.deepEqual(req("/api/agent/prepare_sip_plan", { "user-agent": "x/1" }, "POST"), {
    type: "agent",
    kind: "rest",
    ua: "x/1",
    usage: { action: "plan", source: "agent", stage: "prep" },
  });
  assert.equal("usage" in req("/api/agent/get_quote", { "user-agent": "x/1" }, "POST"), false);
});

test("human API actions: chat messages and Markets buys (app vs agent by fetch metadata)", () => {
  assert.deepEqual(req("/api/chat", { "user-agent": CHROME }, "POST"), { type: "usage", usage: { event: "chat_message" } });
  const browser = { "user-agent": CHROME, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
  assert.deepEqual(req("/api/markets/AAPL/buy", browser, "POST"), { type: "usage", usage: { action: "buy", source: "app", stage: "prep" } });
  assert.equal(req("/api/markets/AAPL/buy", { "user-agent": "python-httpx/0.27" }, "POST").type, "agent");
  assert.equal(req("/api/markets", { "user-agent": CHROME }).type, "skip");
});

test("user agent labels keep product tokens only, never emails or URLs", () => {
  assert.equal(uaLabel("Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)"), "ClaudeBot/1.0");
  assert.equal(uaLabel("Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)"), "GPTBot/1.2");
  assert.equal(uaLabel("my-agent/2.0 (contact: jane.doe@example.com)"), "my-agent/2.0");
  assert.equal(uaLabel(""), "(none)");
  assert.equal(uaLabel("@@@ ::: ///"), "(other)");
  assert.ok(uaLabel("a".repeat(500)).length <= 48);
  assert.ok(!uaLabel("x/1 foo@bar.com https://evil.example/path").includes("@"));
});
