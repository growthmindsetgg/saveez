import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { decodeFunctionData, erc20Abi } from "viem";
import { routerAbi } from "../../abis.ts";
import { ADDR, ASSETS } from "../../contracts.ts";
import { handleA2a, routeText } from "./a2a.ts";
import { NETWORK_INFO } from "./env.ts";
import { MCP_PROTOCOL_VERSION, RPC, handleMcpBody, handleRpc, type RpcResponse } from "./mcp.ts";
import { queryArgs } from "./rest.ts";
import { TOOL_NAMES, runTool, type AgentDeps, type AgentGeo } from "./tools.ts";
import { PREDICTED, VAULT, WALLET, expectedAllowlist, fakeChain, fakeMarkets, fakeState } from "./test-fakes.ts";
import { geoCheck } from "../geo.ts";

const deps = (state = fakeState()): AgentDeps => ({ chain: fakeChain(state), markets: fakeMarkets, now: () => 1_750_000_000_000 });
const call = (name: string, args: unknown, d = deps()) => handleRpc({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name, arguments: args } }, d);
type CallResult = { content: { type: string; text: string }[]; structuredContent: Record<string, unknown>; isError: boolean };
const resultOf = (r: RpcResponse | null) => (r as RpcResponse).result as CallResult;

const NVDA = ASSETS.find((a) => a.symbol === "NVDA")!;
/** The jurisdiction a request from `country` gets on Vercel (x-vercel-ip-country), computed by the real geoCheck. */
const geoFrom = (country: string): AgentGeo => geoCheck(new Headers({ "x-vercel-ip-country": country }), { VERCEL: "1" });

test("initialize answers with server info, tools capability and a supported protocol version", async () => {
  const r = (await handleRpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } } }, deps()))!;
  const res = r.result as { protocolVersion: string; capabilities: { tools: unknown }; serverInfo: { name: string; version: string }; instructions: string };
  assert.equal(r.id, 1);
  assert.equal(res.protocolVersion, "2025-03-26");
  assert.ok(res.capabilities.tools);
  assert.equal(res.serverInfo.name, "SaveEZ");
  assert.ok(res.instructions.includes(String(NETWORK_INFO.chainId)));
  const unknownVersion = (await handleRpc({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } }, deps()))!;
  assert.equal((unknownVersion.result as { protocolVersion: string }).protocolVersion, MCP_PROTOCOL_VERSION);
});

test("notifications get no response (HTTP 202), ping answers", async () => {
  assert.equal(await handleRpc({ jsonrpc: "2.0", method: "notifications/initialized" }, deps()), null);
  assert.deepEqual(await handleMcpBody(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }), deps()), { status: 202 });
  assert.deepEqual((await handleRpc({ jsonrpc: "2.0", id: "p", method: "ping" }, deps()))!.result, {});
});

test("tools/list lists every tool with an object input schema and read-only hints", async () => {
  const r = (await handleRpc({ jsonrpc: "2.0", id: 3, method: "tools/list" }, deps()))!;
  const tools = (r.result as { tools: { name: string; inputSchema: { type: string; additionalProperties: boolean }; annotations: { readOnlyHint: boolean } }[] }).tools;
  assert.deepEqual(tools.map((t) => t.name), TOOL_NAMES);
  for (const t of tools) {
    assert.equal(t.inputSchema.type, "object");
    assert.equal(t.inputSchema.additionalProperties, false);
    assert.equal(t.annotations.readOnlyHint, !t.name.startsWith("prepare_"));
  }
});

test("protocol errors: parse error, invalid request, unknown method, unknown tool", async () => {
  const parse = await handleMcpBody("{not json", deps());
  assert.equal(parse.status, 400);
  assert.equal((parse.body as RpcResponse).error!.code, RPC.PARSE);
  assert.equal((await handleRpc({ id: 1, method: "ping" }, deps()))!.error!.code, RPC.INVALID_REQUEST);
  assert.equal((await handleRpc({ jsonrpc: "2.0", id: 1, method: "resources/read" }, deps()))!.error!.code, RPC.METHOD_NOT_FOUND);
  assert.equal((await call("send_money", {}))!.error!.code, RPC.INVALID_PARAMS);
  assert.equal((await handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "prepare_buy", arguments: [1] } }, deps()))!.error!.code, RPC.INVALID_PARAMS);
});

test("tools/call search_markets returns SaveEZ assets, market data and the network", async () => {
  const res = resultOf(await call("search_markets", { query: "nvda" }));
  assert.equal(res.isError, false);
  const sc = res.structuredContent;
  assert.deepEqual(sc.network, NETWORK_INFO);
  assert.equal(NETWORK_INFO.chainId, 4663);
  assert.equal(NETWORK_INFO.name, "Robinhood Chain");
  assert.equal(NETWORK_INFO.cashToken, "USDG");
  assert.deepEqual((sc.saveezAssets as { ticker: string }[]).map((a) => a.ticker), ["NVDA"]);
  assert.deepEqual(sc.markets, [{ ticker: "NVDA", name: "NVIDIA" }]);
  assert.deepEqual(JSON.parse(res.content[0].text), sc);
  // Crypto is answered with a note, not a market search.
  const btc = resultOf(await call("search_markets", { query: "bitcoin" })).structuredContent;
  assert.match(String(btc.note), /not crypto/);
  assert.deepEqual(btc.saveezAssets, []);
});

test("market data unavailable is a clear tool error, not a crash", async () => {
  const d: AgentDeps = { ...deps(), markets: { ...fakeMarkets, aggregate: async () => Promise.reject(new Error("down")) } };
  const res = resultOf(await call("get_stock_aggregate", { ticker: "NVDA" }, d));
  assert.equal(res.isError, true);
  assert.match(String(res.structuredContent.error), /unavailable/i);
  // bigints from a provider become strings
  const ok = resultOf(await call("get_stock_aggregate", { ticker: "$nvda" }));
  assert.equal((ok.structuredContent.aggregate as { units: string }).units, "123");
});

test("tools/call prepare_buy returns unsigned approve + invest to allowlisted contracts only", async () => {
  const res = resultOf(await call("prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: "25" }));
  assert.equal(res.isError, false, res.content[0].text);
  const sc = res.structuredContent as { transactions: { to: string; data: `0x${string}`; value: string; chainId: number; from: string }[]; warning: string; network: unknown; summary: string };
  assert.deepEqual(sc.network, NETWORK_INFO);
  assert.match(sc.warning, /never signs/);
  assert.ok(sc.summary.includes(NETWORK_INFO.name));
  assert.equal(sc.transactions.length, 2);
  const [approve, invest] = sc.transactions;
  assert.equal(approve.to.toLowerCase(), ADDR.cash.toLowerCase());
  assert.equal(ADDR.cash.toLowerCase(), "0x5fc5360d0400a0fd4f2af552add042d716f1d168", "the cash token is USDG");
  const a = decodeFunctionData({ abi: erc20Abi, data: approve.data });
  assert.equal(a.functionName, "approve");
  assert.deepEqual([String(a.args[0]).toLowerCase(), a.args[1]], [ADDR.router.toLowerCase(), 25_000_000n]); // exact amount, never unlimited
  assert.equal(invest.to.toLowerCase(), ADDR.router.toLowerCase());
  const i = decodeFunctionData({ abi: routerAbi, data: invest.data });
  assert.equal(i.functionName, "invest");
  assert.equal(String((i.args as readonly unknown[])[0]).toLowerCase(), NVDA.token.toLowerCase());
  for (const tx of sc.transactions) {
    assert.equal(tx.value, "0");
    assert.equal(tx.chainId, 4663);
    assert.equal(tx.from, WALLET);
  }
  // The old field name `usdc` prepares exactly the same calls, and says so.
  const legacy = resultOf(await call("prepare_buy", { wallet: WALLET, ticker: "NVDA", usdc: "25" })).structuredContent as { transactions: { data: string }[]; interpreted: string[] };
  assert.deepEqual(legacy.transactions.map((t) => t.data), sc.transactions.map((t) => t.data));
  assert.ok(legacy.interpreted.some((i) => /^usdc: old field name -> usdg/.test(i)));
  // Both names with different values is refused, never guessed.
  const both = resultOf(await call("prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: "25", usdc: "30" }));
  assert.equal(both.isError, true);
  assert.ok((both.structuredContent.issues as string[]).some((i) => /^usdg: sent twice/.test(i)));
});

test("prepare_* never returns a `to` outside the allowlist, across wallet states", async () => {
  const states = [
    fakeState(),
    fakeState({ vault: VAULT, vaultUsdc: 10_000_000n }),
    fakeState({ routerAllowance: 2n ** 255n }),
    fakeState({ vault: VAULT, vaultUsdcAllowance: 1n, positions: fakeState().positions.map((p) => (p.asset.symbol === "NVDA" ? { ...p, recurring: { usdcPerBuy: 5_000_000n, interval: 604800, nextBuyAt: 1, slippageBps: 100, buysLeft: 3 } } : p)) }),
  ];
  const requests: [string, Record<string, unknown>][] = [
    ["prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: "10" }],
    ["prepare_buy", { wallet: WALLET, ticker: "SPY", usdg: "1.5" }],
    ["prepare_sip_plan", { wallet: WALLET, ticker: "AAPL", usdg: "5", every: "weekly", buys: 12 }],
    ["prepare_sip_plan", { wallet: WALLET, ticker: "QQQ", usdc: "20", every: "every_4_weeks", buys: 13 }],
    ["prepare_deposit", { wallet: WALLET, usdg: "50" }],
  ];
  let prepared = 0;
  for (const st of states) {
    const allow = expectedAllowlist(st.vault, st.predictedVault);
    for (const [tool, args] of requests) {
      const r = await runTool(tool, args, deps(st));
      if (!r.ok) continue;
      prepared++;
      const txs = (r as unknown as { transactions: { to: string; data: string }[] }).transactions;
      assert.ok(txs.length > 0);
      for (const tx of txs) assert.ok(allow.has(tx.to.toLowerCase()), `${tool}: ${tx.to} is outside the allowlist`);
      for (const tx of txs) assert.ok(!tx.data.toLowerCase().includes("f".repeat(64)), `${tool}: unlimited approval`);
    }
  }
  assert.ok(prepared >= 15, `only ${prepared} requests were prepared`);
});

test("prepare_deposit creates the vault first when there is none, and earns in the predicted vault", async () => {
  const r = (await runTool("prepare_deposit", { wallet: WALLET, usdg: "50" }, deps())) as unknown as { ok: boolean; transactions: { to: string }[] };
  assert.equal(r.ok, true);
  assert.deepEqual(
    r.transactions.map((t) => t.to.toLowerCase()),
    [ADDR.factory, ADDR.cash, PREDICTED].map((a) => a.toLowerCase()),
  );
});

test("prepare_sip_plan approves exactly the planned total, sends setPlan v2 with the buy count and offers the keeper follow-up", async () => {
  const r = (await runTool("prepare_sip_plan", { wallet: WALLET, ticker: "NVDA", usdg: "5", every: "weekly", buys: 12 }, deps())) as unknown as {
    ok: boolean;
    transactions: { data: `0x${string}` }[];
    followUp: { url: string; body: { wallet: string; asset: string } };
  };
  assert.equal(r.ok, true);
  const approve = decodeFunctionData({ abi: erc20Abi, data: r.transactions[0].data });
  assert.deepEqual([String(approve.args[0]).toLowerCase(), approve.args[1]], [ADDR.router.toLowerCase(), 60_000_000n]); // 12 weekly buys of 5 USDG
  const plan = decodeFunctionData({ abi: routerAbi, data: r.transactions[1].data });
  assert.equal(plan.functionName, "setPlan");
  assert.equal((plan.args as readonly unknown[])[5], 12);
  assert.ok(r.followUp.url.endsWith("/api/keeper/register"));
  assert.equal(r.followUp.body.asset.toLowerCase(), NVDA.token.toLowerCase());
});

test("bad inputs are refused before any chain read", async () => {
  const chain = fakeChain();
  const d: AgentDeps = { chain, markets: fakeMarkets };
  const bad: [string, unknown][] = [
    ["prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: "25", to: "0x000000000000000000000000000000000000dEaD" }],
    ["prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: "25", data: "0xdeadbeef" }],
    ["prepare_buy", { wallet: "0x123", ticker: "NVDA", usdg: "25" }],
    ["prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: "501" }],
    ["prepare_buy", { wallet: WALLET, ticker: "NVDA", usdc: "501" }],
    ["prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: "-1" }],
    // Numbers are accepted now (25 -> "25"); these stay refused:
    ["prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: "1,000" }],
    ["prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: 0 }],
    ["prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: "0.1234567" }],
    ["prepare_buy", { wallet: "vitalik.eth", ticker: "NVDA", usdg: "25" }],
    ["prepare_buy", { wallet: WALLET, asset: "NVDA", amount: "25" }],
    ["prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: "25", value: "1" }],
    ["prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: "25", chainId: 8453 }],
    ["prepare_buy", { wallet: WALLET, ticker: "BTC", usdg: "25" }],
    ["prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: "25", usdc: "26" }],
    ["prepare_sip_plan", { wallet: WALLET, ticker: "NVDA", usdg: "5", every: "weekly" }],
    ["prepare_sip_plan", { wallet: WALLET, ticker: "NVDA", usdg: "5", every: "monthly", buys: 12 }],
    ["prepare_buy", { wallet: WALLET, ticker: "<script>", usdg: "25" }],
    ["prepare_buy", { wallet: WALLET, ticker: "ZZZZ", usdg: "25" }],
    ["prepare_sip_plan", { wallet: WALLET, ticker: "NVDA", usdg: "5", every: "daily", buys: 12 }],
    ["prepare_sip_plan", { wallet: WALLET, ticker: "NVDA", usdg: "5", every: "weekly", buys: 0 }],
    ["prepare_sip_plan", { wallet: WALLET, ticker: "NVDA", usdg: "1", every: "weekly", buys: 521 }],
    ["prepare_sip_plan", { wallet: WALLET, ticker: "NVDA", usdg: "100", every: "weekly", buys: 52 }],
    ["prepare_deposit", { wallet: WALLET, usdg: "10", recipient: WALLET }],
    ["get_portfolio", { wallet: "0xZZ11111111111111111111111111111111111111" }],
    // Mixed-case address with a wrong checksum.
    ["get_portfolio", { wallet: "0xAbCdEf1111111111111111111111111111111111" }],
  ];
  for (const [tool, args] of bad) {
    const res = resultOf(await call(tool, args, d));
    assert.equal(res.isError, true, `${tool} ${JSON.stringify(args)} should be refused`);
    assert.deepEqual(res.structuredContent.network, NETWORK_INFO);
  }
  // The plan total is checked before any chain read too.
  assert.deepEqual(chain.calls, []);
});

test("a failed chain read is reported, not thrown", async () => {
  const d: AgentDeps = { chain: fakeChain(fakeState(), { fail: true }), markets: fakeMarkets };
  const res = resultOf(await call("get_portfolio", { wallet: WALLET }, d));
  assert.equal(res.isError, true);
  assert.match(String(res.structuredContent.error), /Could not read/);
});

test("a wallet with too little USDG gets the builder's refusal, worded with USDG", async () => {
  const r = await runTool("prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: "25" }, deps(fakeState({ walletUsdc: 1_000_000n })));
  assert.equal(r.ok, false);
  assert.ok(!JSON.stringify(r).includes("USDC"), "the refusal names the cash token USDG");
  assert.match(String((r as { hint?: string }).hint ?? (r as { error: string }).error), /USDG/);
});

test("with the real deployment record (SaveEZ not deployed yet): prepare_*, get_portfolio and get_progress answer not_deployed, market tools work", () => {
  // A child process without SAVEEZ_TEST_DEPLOYMENT loads lib/deployments/robinhood.json, as production does.
  const script = `
    const { IS_DEPLOYED } = await import("./lib/contracts.ts");
    const { runTool } = await import("./lib/server/agent/tools.ts");
    const { handleRpc } = await import("./lib/server/agent/mcp.ts");
    const { llmsTxt, mcpServerCard } = await import("./lib/server/agent/discovery.ts");
    const { fakeChain, fakeMarkets, WALLET } = await import("./lib/server/agent/test-fakes.ts");
    const chain = fakeChain();
    const deps = { chain, markets: fakeMarkets };
    const out = { IS_DEPLOYED };
    out.buy = await runTool("prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: "5" }, deps);
    out.sip = await runTool("prepare_sip_plan", { wallet: WALLET, ticker: "AAPL", usdg: "5", every: "weekly", buys: 4 }, deps);
    out.deposit = await runTool("prepare_deposit", { wallet: WALLET, usdg: "5" }, deps);
    out.portfolio = await runTool("get_portfolio", { wallet: WALLET }, deps);
    out.progress = await runTool("get_progress", { wallet: WALLET }, deps);
    out.xp = await runTool("explain", { topic: "xp" }, deps);
    out.badInput = await runTool("prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: "1,000" }, deps);
    out.list = await runTool("list_assets", {}, deps);
    out.quote = await runTool("get_quote", { ticker: "AAPL", usdg: "25" }, deps);
    out.mcp = (await handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "prepare_buy", arguments: { wallet: WALLET, ticker: "NVDA", usdg: "5" } } }, deps)).result;
    out.llms = llmsTxt("https://saveez.example");
    out.card = mcpServerCard("https://saveez.example");
    out.tools = JSON.stringify((await import("./lib/server/agent/mcp.ts")).toolList());
    out.chainCalls = chain.calls.filter((c) => c.startsWith("walletState"));
    console.log(JSON.stringify(out));`;
  const env = { ...process.env };
  delete env.SAVEEZ_TEST_DEPLOYMENT;
  const raw = execFileSync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--input-type=module", "-e", script], { env, encoding: "utf8" });
  const r = JSON.parse(raw.trim().split("\n").pop()!);
  for (const x of [r.buy, r.list, r.quote]) assert.equal(x.network.chainId, 4663);
  assert.equal(r.list.ok, true, "list_assets works before launch");
  assert.equal(r.list.contractsDeployed, r.IS_DEPLOYED);
  assert.equal(r.quote.ok, true, "get_quote works before launch (market data)");
  if (r.IS_DEPLOYED) return; // After the real deployment the not-deployed branch no longer applies.
  // explain works before launch, xp included; get_progress opens at launch like get_portfolio.
  assert.equal(r.xp.ok, true);
  assert.equal(r.xp.topic, "xp");
  for (const x of [r.buy, r.sip, r.deposit, r.portfolio, r.progress]) {
    assert.equal(x.ok, false);
    assert.equal(x.code, "not_deployed");
    assert.match(x.error, /^SaveEZ contracts are not deployed on Robinhood Chain yet; market data tools work\./);
    assert.ok(x.availableNow.includes("get_quote"));
  }
  assert.deepEqual(r.chainCalls, [], "no chain read before launch");
  assert.equal(r.quote.saveez.available, false);
  assert.match(r.quote.saveez.reason, /open at launch/);
  // A bad input still gets its fix, plus a word that even a fixed call waits for launch.
  assert.equal(r.badInput.code, "invalid_input");
  assert.match(r.badInput.hint, /not_deployed until launch/);
  // Over MCP it is a tool result with isError and the same message.
  assert.equal(r.mcp.isError, true);
  assert.equal(r.mcp.structuredContent.code, "not_deployed");
  // Discovery says read-only market tools work now and transaction tools open at launch.
  assert.match(r.llms, /Read-only market tools work now/);
  assert.match(r.llms, /open at launch/);
  assert.equal(r.card.status.contractsDeployed, false);
  // Tool descriptions are fixed when the module loads: before launch they say the transaction tools open at launch.
  assert.match(r.tools, /Opens at launch/);
  assert.doesNotMatch(r.tools, /\bBase\b|8453|USDC (amount|per)|MOCK|testnet/);
  assert.ok(!r.card.status.availableNow.includes("prepare_buy"));
});

test("jurisdiction guard: prepare_* from a blocked country is refused on MCP, A2A and runTool; read tools stay open", async () => {
  const us = geoFrom("US");
  assert.equal(us.blocked, true);
  for (const c of ["CA", "GB", "CH", "RU", "PR"]) assert.equal(geoFrom(c).blocked, true, c);
  assert.equal(geoFrom("DE").blocked, false);
  // runTool: refused before validation or any chain read, with the standard error shape.
  const chain = fakeChain();
  const d: AgentDeps = { chain, markets: fakeMarkets };
  for (const [tool, args] of [
    ["prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: "10" }],
    ["prepare_sip_plan", { wallet: WALLET, ticker: "AAPL", usdg: "5", every: "weekly", buys: 4 }],
    ["prepare_deposit", { wallet: WALLET, usdg: "10" }],
    ["prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: "1,000", to: "0xdead" }],
  ] as const) {
    const r = await runTool(tool, args, d, { geo: us });
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.code, "restricted_jurisdiction", tool);
    assert.match(!r.ok ? r.error : "", /cannot offer tokenized stocks in the United States/);
    assert.deepEqual(!r.ok && r.jurisdiction, { country: "US", status: "us" });
    assert.match(String(!r.ok && r.hint), /do not suggest a VPN/);
  }
  assert.deepEqual(chain.calls, []);
  // Read tools ignore the jurisdiction.
  for (const [tool, args] of [["list_assets", {}], ["get_quote", { ticker: "AAPL" }], ["search_markets", { query: "nvda" }], ["explain", { topic: "fees" }]] as const) {
    assert.equal((await runTool(tool, args, deps(), { geo: us })).ok, true, tool);
  }
  // An allowed country prepares as usual.
  assert.equal((await runTool("prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: "10" }, deps(), { geo: geoFrom("DE") })).ok, true);

  // MCP: an isError result (not a protocol error), and a read tool in the same batch still answers.
  const batch = await handleMcpBody(
    JSON.stringify([
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "prepare_buy", arguments: { wallet: WALLET, ticker: "NVDA", usdg: "10" } } },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_quote", arguments: { ticker: "NVDA" } } },
    ]),
    deps(),
    { geo: us },
  );
  const [prep, read] = batch.body as RpcResponse[];
  const pr = prep.result as CallResult;
  assert.equal(pr.isError, true);
  assert.equal(pr.structuredContent.code, "restricted_jurisdiction");
  assert.equal((read.result as CallResult).isError, false);

  // A2A: a prepare data part gets the same refusal; text asking to buy gets no suggestedCall.
  const a2a = await handleA2a({ jsonrpc: "2.0", id: 3, method: "message/send", params: { message: { parts: [{ kind: "data", data: { tool: "prepare_deposit", arguments: { wallet: WALLET, usdg: "10" } } }] } } }, deps(), { geo: us });
  const data = (a2a.result as { parts: { data?: { ok: boolean; code: string; steps?: unknown } }[] }).parts[1].data!;
  assert.equal(data.ok, false);
  assert.equal(data.code, "restricted_jurisdiction");
  assert.equal(data.steps, undefined);
  const text = await handleA2a({ jsonrpc: "2.0", id: 4, method: "message/send", params: { message: { parts: [{ kind: "text", text: "Buy $10 of NVDA once for 0x000000000000000000000000000000000000dEaD" }] } } }, deps(), { geo: us });
  const tp = (text.result as { parts: { text?: string; data?: { suggestedCall?: unknown; restricted?: { code: string } } }[] }).parts;
  assert.equal(tp[1].data!.suggestedCall, undefined);
  assert.equal(tp[1].data!.restricted!.code, "restricted_jurisdiction");
  assert.doesNotMatch(tp[0].text!, /send this data part/);
});

test("A2A message/send answers text questions and runs prepare tools from a data part", async () => {
  assert.deepEqual(routeText("What about NVDA?"), { tool: "get_quote", args: { ticker: "NVDA" } });
  assert.deepEqual(routeText("What is the best price for Apple stock?"), { tool: "get_quote", args: { ticker: "AAPL" } });
  assert.deepEqual(routeText("how much are the fees"), { tool: "explain", args: { topic: "fees" } });
  assert.deepEqual(routeText("what can I buy"), { tool: "list_assets", args: {} });
  assert.deepEqual(routeText("explain the strategy"), { tool: "list_assets", args: {} });

  const text = await handleA2a({ jsonrpc: "2.0", id: 1, method: "message/send", params: { message: { role: "user", messageId: "m1", parts: [{ kind: "text", text: "what can I buy" }] } } }, deps());
  const msg = text.result as { kind: string; role: string; parts: { kind: string; text?: string; data?: { network: unknown } }[] };
  assert.equal(msg.kind, "message");
  assert.equal(msg.role, "agent");
  assert.match(msg.parts[0].text!, /SaveEZ can buy/);
  assert.deepEqual(msg.parts[1].data!.network, NETWORK_INFO);

  assert.deepEqual(routeText("which network is this on?"), { tool: "explain", args: { topic: "network" } });
  // Tickers that are everyday words only count in capitals or with "$".
  assert.deepEqual(routeText("which coin can I buy"), { tool: "list_assets", args: {} });
  assert.deepEqual(routeText("what about $meta"), { tool: "get_quote", args: { ticker: "META" } });
  assert.deepEqual(routeText("price of META"), { tool: "get_quote", args: { ticker: "META" } });
  // COIN left the vault list on 3 Dec 2026: in capitals it is a Markets lookup, not a SaveEZ quote.
  assert.deepEqual(routeText("price of COIN"), { tool: "get_stock_aggregate", args: { ticker: "COIN" } });
  assert.deepEqual(routeText("should I spy on prices"), { tool: "list_assets", args: {} });
  assert.deepEqual(routeText("price of aapl"), { tool: "get_quote", args: { ticker: "AAPL" } });
  assert.deepEqual(routeText("is there a testnet?"), { tool: "explain", args: { topic: "network" } });

  const prep = await handleA2a(
    { jsonrpc: "2.0", id: 2, method: "SendMessage", params: { message: { role: "ROLE_USER", messageId: "m2", parts: [{ data: { tool: "prepare_buy", arguments: { wallet: WALLET, ticker: "NVDA", usdg: "10" } } }] } } },
    deps(),
  );
  const m2 = (prep.result as { message: { parts: { data?: { ok: boolean; transactions: { to: string }[] } }[] } }).message;
  const data = m2.parts[1].data!;
  assert.equal(data.ok, true);
  const allow = expectedAllowlist(undefined, PREDICTED);
  for (const tx of data.transactions) assert.ok(allow.has(tx.to.toLowerCase()));

  assert.equal((await handleA2a({ jsonrpc: "2.0", id: 3, method: "message/send", params: {} }, deps())).error!.code, RPC.INVALID_PARAMS);
  assert.equal((await handleA2a({ jsonrpc: "2.0", id: 4, method: "tasks/get", params: { id: "x" } }, deps())).error!.code, -32001);
  assert.equal((await handleA2a({ jsonrpc: "2.0", id: 5, method: "message/send", params: { message: { parts: [{ data: { tool: "transfer", arguments: {} } }] } } }, deps())).error!.code, RPC.INVALID_PARAMS);
});

test("REST query strings map to tool arguments and unknown keys are refused", async () => {
  assert.deepEqual(queryArgs("search_markets", new URLSearchParams("q=nvda")), { query: "nvda" });
  assert.deepEqual(queryArgs("get_stock_aggregate", new URLSearchParams("ticker=NVDA&sizesUsd=100,1000")), { ticker: "NVDA", sizesUsd: [100, 1000] });
  const r = await runTool("get_portfolio", queryArgs("get_portfolio", new URLSearchParams(`wallet=${WALLET}&to=0xdead`)), deps());
  assert.equal(r.ok, false);
});
