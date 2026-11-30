import { test } from "node:test";
import assert from "node:assert/strict";
import { CHAT_MAX_TOKENS, MAX_STEPS, runChat, type CreateFn, type ReadHandlers } from "../chat/agent.ts";
import {
  BUDGET_MESSAGES,
  ChatBudgetError,
  MICRO,
  budgetConfig,
  budgetedCreate,
  estimateCallMicro,
  failClosedSpendStore,
  memorySpendStore,
  responseCostMicro,
  type BudgetConfig,
  type SpendStore,
} from "../server/chat-budget.ts";
import { limit, memoryRateLimitStore, ruleFor, rulesFor } from "../server/rate-limit.ts";

/**
 * Regression tests for docs/audit/WEB.md W-03 (was a PoC of the missing ceiling). The model is a FAKE:
 * no network, no key. They check the FIXED behaviour: a per-call reservation against a daily budget
 * per wallet, per address and for the whole site, fewer and smaller calls per message, and a daily
 * sign-in cap per address.
 */

type Msg = Awaited<ReturnType<CreateFn>>;

/** A fake model that always asks for the portfolio again, and reports the given usage. */
function readLoopModel(usage = { input_tokens: 10_000, output_tokens: 1_000 }) {
  const calls: { max_tokens: number }[] = [];
  const create: CreateFn = async (params) => {
    calls.push({ max_tokens: params.max_tokens });
    return {
      id: "m",
      type: "message",
      role: "assistant",
      model: "claude-sonnet-5-5",
      stop_reason: "tool_use",
      content: [{ type: "tool_use", id: `t${calls.length}`, name: "get_portfolio", input: {} }],
      usage,
    } as unknown as Msg;
  };
  return { calls, create };
}

const read: ReadHandlers = {
  portfolio: async () => "x".repeat(2000),
  loan: async () => "",
  prices: async () => "",
  weekly: async () => ({ text: "", notes: [] }),
  explain: () => "",
};
const history = [{ role: "user" as const, text: "check my portfolio again and again" }];
const NOW = new Date("2026-11-29T12:00:00Z");
const keysFor = (wallet: string, address = "203.0.113.7") => ({ wallet: `w:${wallet}`, address: `a:${address}`, site: "site" });
const usd = (v: number) => Math.round(v * MICRO);

test("W-03a fixed: one chat message makes at most MAX_STEPS (3) model calls of at most 2,048 output tokens", async () => {
  const { calls, create } = readLoopModel();
  const r = await runChat({ history, read, create, now: () => 0 });
  assert.equal(MAX_STEPS, 3);
  assert.equal(calls.length, MAX_STEPS);
  assert.ok(calls.every((c) => c.max_tokens === CHAT_MAX_TOKENS && c.max_tokens <= 2048));
  assert.match(r.text, /too many steps/);
});

test("W-03b fixed: the whole-site daily budget caps the sum across many fresh wallets and addresses", async () => {
  const store = memorySpendStore();
  const config: BudgetConfig = { siteMicro: usd(2), walletMicro: usd(1), addressMicro: usd(5) };
  let accepted = 0;
  let refusedBy: string | undefined;
  // 200 fresh wallets on 200 different addresses (free to create): before the fix each got its own allowance.
  for (let w = 0; w < 200 && !refusedBy; w++) {
    const { create } = readLoopModel();
    const guarded = budgetedCreate(create, { store, keys: keysFor(`0x${w}`, `198.51.100.${w}`), config, now: () => NOW });
    try {
      await runChat({ history, read, create: guarded, now: () => 0 });
      accepted++;
    } catch (e) {
      assert.ok(e instanceof ChatBudgetError);
      refusedBy = e.scope;
    }
  }
  assert.equal(refusedBy, "site", "the site ceiling stops the run");
  const spent = await store.add("site", 0, 86_400, NOW);
  assert.ok(spent <= config.siteMicro, `site spend ${spent} stays under the ceiling ${config.siteMicro}`);
  assert.ok(accepted < 200);
});

test("W-03c: one wallet stops at its own daily allowance, and one address stops at its own", async () => {
  const config: BudgetConfig = { siteMicro: usd(100), walletMicro: usd(0.5), addressMicro: usd(1) };
  const store = memorySpendStore();
  const run = async (wallet: string, address: string) => {
    const { create } = readLoopModel();
    try {
      await runChat({ history, read, create: budgetedCreate(create, { store, keys: keysFor(wallet, address), config, now: () => NOW }), now: () => 0 });
      return "ok";
    } catch (e) {
      return e instanceof ChatBudgetError ? e.scope : "other";
    }
  };
  let last = "ok";
  for (let i = 0; i < 50 && last === "ok"; i++) last = await run("0xaaa", "203.0.113.1");
  assert.equal(last, "wallet");
  // Many wallets from ONE address: the address allowance stops the multiplication.
  last = "ok";
  for (let i = 0; i < 200 && last === "ok"; i++) last = await run(`0xb${i}`, "203.0.113.2");
  assert.equal(last, "address");
});

test("W-03d: parallel requests cannot all slip under the ceiling (reserve before, settle after)", async () => {
  const store = memorySpendStore();
  const config: BudgetConfig = { siteMicro: usd(0.3), walletMicro: usd(100), addressMicro: usd(100) };
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let started = 0;
  const slow: CreateFn = async () => {
    started++;
    await gate;
    return { id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-5", stop_reason: "end_turn", content: [{ type: "text", text: "hi" }], usage: { input_tokens: 100, output_tokens: 10 } } as unknown as Msg;
  };
  const params = { model: "claude-sonnet-5-5", max_tokens: CHAT_MAX_TOKENS, messages: [{ role: "user", content: "x".repeat(3000) }] } as unknown as Parameters<CreateFn>[0];
  const each = estimateCallMicro(params as unknown as Parameters<typeof estimateCallMicro>[0]);
  const attempts = Array.from({ length: 50 }, (_, i) => budgetedCreate(slow, { store, keys: keysFor(`0x${i}`, `192.0.2.${i}`), config, now: () => NOW })(params).then(() => "ok", (e) => (e instanceof ChatBudgetError ? e.scope : "other")));
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(started <= Math.floor(config.siteMicro / each), `only ${started} calls started while the ceiling allows ${Math.floor(config.siteMicro / each)}`);
  release();
  const results = await Promise.all(attempts);
  assert.ok(results.filter((r) => r === "site").length >= 50 - Math.floor(config.siteMicro / each));
  // After settling, only the real (small) cost stays counted.
  assert.ok((await store.add("site", 0, 86_400, NOW)) < usd(0.01));
});

test("W-03e: a broken counter refuses the call in production (fails closed) and falls back to memory in development", async () => {
  const broken: SpendStore = { add: async () => Promise.reject(new Error("db down")) };
  const config = budgetConfig({});
  const { create, calls } = readLoopModel();
  const prod = budgetedCreate(create, { store: failClosedSpendStore(broken, { production: true }), keys: keysFor("0x1"), config, now: () => NOW });
  await assert.rejects(runChat({ history, read, create: prod, now: () => 0 }), (e: unknown) => e instanceof ChatBudgetError && e.scope === "unavailable");
  assert.equal(calls.length, 0, "no model call is made without a working counter");
  const dev = budgetedCreate(create, { store: failClosedSpendStore(broken, { production: false }), keys: keysFor("0x1"), config, now: () => NOW });
  await runChat({ history, read, create: dev, now: () => 0 });
  assert.equal(calls.length, MAX_STEPS);
  assert.match(BUDGET_MESSAGES.site, /daily limit/);
  assert.match(BUDGET_MESSAGES.wallet, /resets at midnight UTC/);
});

test("W-03f: budget settings have safe defaults, and a bad value never removes the ceiling", () => {
  assert.deepEqual(budgetConfig({}), { siteMicro: usd(20), walletMicro: usd(1), addressMicro: usd(5) });
  assert.equal(budgetConfig({ CHAT_DAILY_BUDGET_USD: "50" }).siteMicro, usd(50));
  for (const bad of ["0", "-5", "abc", "", "Infinity"]) assert.equal(budgetConfig({ CHAT_DAILY_BUDGET_USD: bad }).siteMicro, usd(20), bad);
});

test("W-03g: real cost comes from usage, fallback attempts are each billed, unknown models are priced high", () => {
  // Sonnet 5.5: 2 USD in, 10 USD out, 2.50 USD cache write, 0.10 USD cache read per million tokens.
  assert.equal(responseCostMicro({ model: "claude-sonnet-5-5", usage: { input_tokens: 1_000_000, output_tokens: 100_000, cache_creation_input_tokens: 0, cache_read_input_tokens: 1_000_000 } }), usd(2 + 1 + 0.1));
  const withFallback = responseCostMicro({
    model: "claude-opus-5",
    usage: { input_tokens: 1, output_tokens: 1, iterations: [{ model: "claude-sonnet-5-5", input_tokens: 1_000_000 }, { model: "claude-opus-5", input_tokens: 1_000_000 }] },
  });
  assert.equal(withFallback, usd(2 + 5));
  assert.equal(responseCostMicro({ model: "some-new-model", usage: { output_tokens: 1_000_000 } }), usd(50));
});

test("W-03h: sign-in has a daily cap per address, so one address cannot mint thousands of free wallets", async () => {
  assert.equal(ruleFor("POST", "/api/session")?.limit, 10, "per minute, unchanged");
  assert.deepEqual(rulesFor("POST", "/api/session").map((r) => [r.name, r.limit]), [["sign-in", 10], ["sign-in-day", 40]]);
  const store = memoryRateLimitStore();
  let allowed = 0;
  for (let i = 0; i < 100; i++) {
    const now = new Date(NOW.getTime() + i * 61_000); // under the per-minute limit
    const d = await limit({ method: "POST", pathname: "/api/session", headers: new Headers({ "x-real-ip": "203.0.113.9" }), env: { VERCEL: "1" }, secret: "s", store, now });
    if (!d.limited) allowed++;
  }
  assert.equal(allowed, 40);
});
