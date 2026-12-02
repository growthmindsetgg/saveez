import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BADGES, TITLES, XP, gameState, xpExplanationText, xpGuide } from "../../game.ts";
import { handleA2a, routeText } from "./a2a.ts";
import { agentCard, aiCatalog, llmsFullTxt, llmsTxt, mcpServerCard, openApi } from "./discovery.ts";
import { handleRpc, mcpInstructions, toolList, type RpcResponse } from "./mcp.ts";
import { MD_PAGES, docsMarkdown, pageMarkdown, searchMarkdown, xpPageMarkdown } from "./markdown.ts";
import { AGENT_TOPICS } from "./normalize.ts";
import { queryArgs } from "./rest.ts";
import { skillMarkdown, skillsIndex } from "./skills.ts";
import { TOOL_META, TOOL_NAMES, runTool, type AgentDeps } from "./tools.ts";
import { WALLET, fakeChain, fakeMarkets, fakeState } from "./test-fakes.ts";
import type { WalletState } from "./chain.ts";

const SITE = "https://saveez.example";
const NOW_MS = 1_750_000_000_000;
const NOW = NOW_MS / 1000;
const DAY = 86_400;
const WEEK = 7 * DAY;
const deps = (state = fakeState()): AgentDeps => ({ chain: fakeChain(state), markets: fakeMarkets, now: () => NOW_MS });
type Obj = Record<string, unknown>;

/** NVDA: 1 token in the vault, a weekly plan on schedule with 4 buys done. AAPL: 1 token, an old plan that ended after 2 buys. */
function progressState(): WalletState {
  const st = fakeState();
  return fakeState({
    positions: st.positions.map((p) => {
      if (p.asset.symbol === "NVDA") return { ...p, idle: 10n ** 18n, runsDone: 4, lastBuyAt: NOW - DAY, recurring: { usdcPerBuy: 25_000_000n, interval: WEEK, nextBuyAt: NOW + 6 * DAY, slippageBps: 100, buysLeft: 8 } };
      if (p.asset.symbol === "AAPL") return { ...p, idle: 10n ** 18n, runsDone: 2, lastBuyAt: NOW - 90 * DAY };
      return p;
    }),
  });
}

test("explain topic xp: the rules from lib/game.ts as text and as data, with synonyms", async () => {
  assert.ok(AGENT_TOPICS.includes("xp"));
  for (const topic of ["xp", "XP", "levels", "badges", "streak", "experience points"]) {
    const r = (await runTool("explain", { topic }, deps(), { site: SITE })) as unknown as { ok: boolean; topic: string; text: string; xp: ReturnType<typeof xpGuide>; rulesUrl: string };
    assert.equal(r.ok, true, topic);
    assert.equal(r.topic, "xp", topic);
    assert.equal(r.text, xpExplanationText());
    assert.deepEqual(r.xp, xpGuide());
    assert.equal(r.rulesUrl, `${SITE}/xp`);
  }
  const r = (await runTool("explain", { topic: "xp" }, deps())) as unknown as { xp: ReturnType<typeof xpGuide> };
  assert.deepEqual(
    r.xp.rules.map((x) => x.xp),
    [XP.perAsset, XP.perPlan, XP.perRun, XP.perStreak, XP.perBadge],
  );
  assert.deepEqual(
    r.xp.levels.table.slice(0, 5).map((l) => l.startsAt),
    [0, 100, 300, 600, 1000],
  );
  assert.deepEqual(
    r.xp.titles.map((t) => t.title),
    [...TITLES],
  );
  assert.equal(r.xp.streak.graceDays, 3);
  assert.deepEqual(
    r.xp.badges.map((b) => b.id),
    BADGES.map((b) => b.id),
  );
  // Other topics stay as they were (no xp block).
  const fees = (await runTool("explain", { topic: "fees" }, deps())) as unknown as Obj;
  assert.equal(fees.xp, undefined);
});

test("get_progress applies the app's rules to the same chain read as get_portfolio, with no extra call", async () => {
  const chain = fakeChain(progressState());
  const r = (await runTool("get_progress", { wallet: WALLET }, { chain, markets: fakeMarkets, now: () => NOW_MS }, { site: SITE })) as unknown as {
    ok: boolean;
    summary: string;
    level: number;
    title: string;
    xp: number;
    levelStartsAt: number;
    nextLevel: { level: number; title: string; startsAt: number; xpToGo: number };
    progressPercent: number;
    streak: { buysInARow: number; bestPlan: string | null; graceDays: number };
    xpBreakdown: { source: string; count: number; xpEach: number; xp: number }[];
    badges: { earned: { id: string }[]; locked: { id: string }[]; notChecked: { id: string }[] };
    counted: Obj;
    notRead: string[];
    rulesUrl: string;
    viewUrl: string;
  };
  assert.equal(r.ok, true);
  assert.deepEqual(chain.calls, [`walletState:${WALLET}`], "one chain read, nothing else");
  // 2 assets (vault $182.40 + $278.10), 1 active plan, 6 lifetime buys, streak 4 on NVDA.
  assert.deepEqual(r.counted, { assetsHeld: 2, activePlans: 1, sipRuns: 6, streak: 4, vaultUsd: 460.5, earning: false });
  const expected = gameState({ assetsHeld: 2, activePlans: 1, sipRuns: 6, streak: 4, vaultUsd: 460.5, gifts: 0, borrowed: false, earning: false });
  assert.equal(r.xp, expected.xp);
  assert.equal(r.xp, 2 * XP.perAsset + XP.perPlan + 6 * XP.perRun + 4 * XP.perStreak + 4 * XP.perBadge);
  assert.equal(r.level, expected.level);
  assert.equal(r.title, expected.title);
  assert.equal(r.levelStartsAt, expected.floor);
  assert.deepEqual(r.nextLevel, { level: expected.level + 1, title: TITLES[expected.level], startsAt: expected.ceil, xpToGo: expected.ceil - expected.xp });
  assert.deepEqual(r.streak, { buysInARow: 4, bestPlan: "NVDA", graceDays: 3 });
  assert.equal(
    r.xpBreakdown.reduce((n, x) => n + x.xp, 0),
    r.xp,
    "the breakdown adds up",
  );
  assert.deepEqual(r.badges.earned.map((b) => b.id).sort(), ["autopilot", "first-buy", "hundred", "streak-4"]);
  // Gift boxes are not read: that badge is "not checked", never "locked".
  assert.deepEqual(
    r.badges.notChecked.map((b) => b.id),
    ["gifter"],
  );
  assert.ok(!r.badges.locked.some((b) => b.id === "gifter"));
  assert.equal(r.badges.earned.length + r.badges.locked.length + r.badges.notChecked.length, BADGES.length);
  assert.ok(r.notRead.some((n) => /^Gift boxes:/.test(n)) && r.notRead.some((n) => /^Payday share plans:/.test(n)));
  assert.match(r.summary, /level 3 \(Steady\), 550 XP, 50 XP to level 4\. Streak: 4 buys in a row \(NVDA plan\)\. Badges: 4 of 9 unlocked\./);
  assert.equal(r.rulesUrl, `${SITE}/xp`);
  assert.equal(r.viewUrl, `${SITE}/dashboard?view=${WALLET}`);
});

test("get_progress: a late plan pauses the streak, a new wallet is level 1, bad input and chain errors are clear", async () => {
  // The NVDA buy has been due for 5 days: streak paused, the plan still counts.
  const st = progressState();
  const late = fakeState({ positions: st.positions.map((p) => (p.asset.symbol === "NVDA" ? { ...p, lastBuyAt: NOW - 12 * DAY, recurring: { ...p.recurring!, nextBuyAt: NOW - 5 * DAY } } : p)) });
  const r = (await runTool("get_progress", { wallet: WALLET }, deps(late))) as unknown as { streak: { buysInARow: number; bestPlan: null }; counted: { activePlans: number } };
  assert.deepEqual(r.streak.buysInARow, 0);
  assert.equal(r.streak.bestPlan, null);
  assert.equal(r.counted.activePlans, 1);
  const fresh = (await runTool("get_progress", { wallet: WALLET }, deps())) as unknown as { level: number; xp: number; title: string; badges: { earned: unknown[] } };
  assert.deepEqual({ level: fresh.level, xp: fresh.xp, title: fresh.title, earned: fresh.badges.earned.length }, { level: 1, xp: 0, title: "Starter", earned: 0 });
  const bad = (await runTool("get_progress", { wallet: "vitalik.eth" }, deps())) as unknown as { ok: boolean; code: string; issues: string[]; example: { tool: string } };
  assert.equal(bad.code, "invalid_input");
  assert.ok(bad.issues.some((i) => /ENS/.test(i)));
  assert.equal(bad.example.tool, "get_progress");
  const down = (await runTool("get_progress", { wallet: WALLET }, { chain: fakeChain(fakeState(), { fail: true }), markets: fakeMarkets })) as unknown as { code: string };
  assert.equal(down.code, "chain_unavailable");
  // REST GET form and an unknown tool alias.
  assert.deepEqual(queryArgs("get_progress", new URLSearchParams(`wallet=${WALLET}`)), { wallet: WALLET });
  const alias = (await runTool("xp", {}, deps())) as unknown as { error: string };
  assert.match(alias.error, /Did you mean "get_progress"/);
});

test("get_progress and the xp topic over MCP and A2A", async () => {
  const mcp = (await handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_progress", arguments: { wallet: WALLET } } }, deps(progressState()))) as RpcResponse;
  const res = mcp.result as { isError: boolean; structuredContent: { xp: number } };
  assert.equal(res.isError, false);
  assert.equal(res.structuredContent.xp, 550);
  const tool = toolList().find((t) => t.name === "get_progress")!;
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.deepEqual((tool.inputSchema as { required: string[] }).required, ["wallet"]);
  assert.match(mcpInstructions(), /get_progress \{ wallet \}/);
  assert.match(mcpInstructions(), /explain \{ "topic": "xp" \}/);
  // A2A text routing: XP questions go to the xp topic; with a wallet, to that wallet's progress.
  assert.deepEqual(routeText("How does XP work?"), { tool: "explain", args: { topic: "xp" } });
  assert.deepEqual(routeText("what are the badges"), { tool: "explain", args: { topic: "xp" } });
  assert.deepEqual(routeText(`What level is ${WALLET}?`), { tool: "get_progress", args: { wallet: WALLET } });
  // Existing routes are unchanged.
  assert.deepEqual(routeText("how much are the fees"), { tool: "explain", args: { topic: "fees" } });
  assert.equal(routeText("best price for Apple").tool, "get_quote");
  const a2a = await handleA2a({ jsonrpc: "2.0", id: 2, method: "message/send", params: { message: { role: "user", messageId: "1", parts: [{ kind: "text", text: `What level is ${WALLET}?` }] } } }, deps(progressState()), { site: SITE });
  const parts = (a2a.result as { parts: { text?: string; data?: { tool: string; xp: number } }[] }).parts;
  assert.equal(parts[1].data!.tool, "get_progress");
  assert.match(parts[0].text!, /level 3 \(Steady\).*How XP works: https:\/\/saveez\.example\/xp\./);
});

test("discovery: the new tool and the XP section are everywhere an agent looks, in both launch states", () => {
  assert.ok(TOOL_NAMES.includes("get_progress"));
  assert.match(TOOL_META.get_progress.description, /^Use /);
  for (const deployed of [true, false]) {
    const llms = llmsTxt(SITE, deployed);
    const full = llmsFullTxt(SITE, deployed);
    assert.match(llms, /^## XP and levels$/m);
    assert.ok(llms.includes(`${SITE}/xp`) && llms.includes(`${SITE}/md/xp`));
    assert.ok(llms.includes("get_progress") && llms.includes('explain {"topic":"xp"}'));
    for (const b of BADGES) assert.ok(llms.includes(b.name), `llms.txt names ${b.name}`);
    assert.match(full, /^## XP and levels in full$/m);
    assert.match(full, /^\| 5 \| 1000 \| Long term \|$/m);
    const card = mcpServerCard(SITE, deployed);
    assert.ok(card.tools.some((t) => t.name === "get_progress"));
    assert.equal((card.status.openAtLaunch as readonly string[]).includes("get_progress"), !deployed);
    assert.equal((card.status.availableNow as readonly string[]).includes("get_progress"), deployed);
    const doc = openApi(SITE, deployed) as { paths: Record<string, { get?: unknown; post?: unknown }> };
    assert.ok(doc.paths["/api/agent/get_progress"].get && doc.paths["/api/agent/get_progress"].post, "read tool: GET and POST");
    // Skills: the XP section and the tool are in the served bytes, and the digest still matches them.
    const md = skillMarkdown("saveez-market-data", SITE, deployed)!;
    assert.match(md, /^## XP and levels$/m);
    assert.ok(md.includes("`get_progress` { wallet }"));
    assert.ok(skillMarkdown("saveez-invest", SITE, deployed)!.includes("get_progress"));
    assert.ok(skillsIndex(SITE, deployed).skills.every((s) => s.digest.startsWith("sha256:")));
  }
  const a2a = agentCard(SITE);
  assert.ok(a2a.skills[0].examples.includes("How does XP work?"));
  assert.ok(JSON.stringify(aiCatalog(SITE)).includes("what level and badges does a SaveEZ wallet have"));
  for (const e of aiCatalog(SITE).entries) assert.ok(e.representativeQueries.length <= 5);
});

test("/xp has a markdown version (negotiated), a sitemap entry and the same numbers as the rules", async () => {
  assert.ok((MD_PAGES as readonly string[]).includes("xp"));
  const md = (await pageMarkdown("xp", SITE, fakeMarkets))!;
  assert.equal(md, xpPageMarkdown(SITE));
  assert.match(md, /^---\ntitle: "How XP works on SaveEZ"\nurl: https:\/\/saveez\.example\/xp\n/);
  assert.match(md, /^# How XP works$/m);
  assert.match(md, /^\| 2 \| 100 \| Regular \|$/m);
  for (const b of BADGES) assert.ok(md.includes(`| ${b.name} | ${b.how} |`));
  assert.ok(md.includes("get_progress"));
  // The guide lists the topic with a readable title, and site search finds it.
  assert.match(docsMarkdown(SITE), /^## XP and levels$/m);
  assert.match(await searchMarkdown("xp", SITE, fakeMarkets), /### xp/);
  // Every markdown page has a rewrite in next.config.ts, and /xp is in the sitemap.
  const config = readFileSync(new URL("../../../next.config.ts", import.meta.url), "utf8");
  for (const p of MD_PAGES) assert.ok(config.includes(`md: "/md${p ? `/${p}` : ""}"`), `next.config.ts rewrites /md/${p}`);
  assert.ok(config.includes('{ source: "/xp", md: "/md/xp" }'));
  const sitemap = readFileSync(new URL("../../../app/sitemap.ts", import.meta.url), "utf8");
  assert.match(sitemap, /path: "\/xp"/);
  // In-browser agents (WebMCP) reach the XP rules through the same read-only `explain` tool as REST and MCP.
  const webmcp = readFileSync(new URL("../../../components/agent/webmcp-tools.ts", import.meta.url), "utf8");
  assert.match(webmcp, /name: "explain"[\s\S]*enum: \[\.\.\.WEBMCP_EXPLAIN_TOPICS\][\s\S]*readOnlyHint: true/);
  assert.match(webmcp, /WEBMCP_EXPLAIN_TOPICS = \[[^\]]*"xp"/);
});
