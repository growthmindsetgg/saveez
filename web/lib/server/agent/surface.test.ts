import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, erc20Abi } from "viem";
import { ADDR, ASSETS } from "../../contracts.ts";
import { agentCard, aiCatalog, llmsFullTxt, llmsTxt, mcpServerCard, openApi } from "./discovery.ts";
import { handleA2a, suggestFromText } from "./a2a.ts";
import { NETWORK_INFO } from "./env.ts";
import { INSTRUCTIONS, handleRpc, mcpInstructions, toolList, type RpcResponse } from "./mcp.ts";
import { homeMarkdown, docsMarkdown, investMarkdown, marketsMarkdown, searchMarkdown, startMarkdown } from "./markdown.ts";
import { skillMarkdown, skillsIndex } from "./skills.ts";
import { hexQuantity, walletSendCalls, type Step } from "./steps.ts";
import { TOOL_META, TOOL_NAMES, TOOL_SCHEMAS, isExitTool, networkExplanation, runTool, type AgentDeps } from "./tools.ts";
import { PREDICTED, VAULT, WALLET, expectedAllowlist, fakeChain, fakeMarkets, fakeState } from "./test-fakes.ts";

const SITE = "https://saveez.example";
const deps = (state = fakeState()): AgentDeps => ({ chain: fakeChain(state), markets: fakeMarkets, now: () => 1_750_000_000_000 });
type Prepared = {
  ok: boolean;
  summary: string;
  interpreted?: string[];
  steps: Step[];
  transactions: { to: string; data: string }[];
  walletSendCalls: ReturnType<typeof walletSendCalls>;
  fees: Record<string, string>;
  risks: string[];
  nextActions: string[];
  review: { url: string; prefilled: boolean; howTo: string; portfolioUrl: string };
  followUp?: { url: string };
  jurisdiction?: { attestation: string; rule: string };
  error?: string;
};
const prep = async (tool: string, args: unknown, d = deps()) => (await runTool(tool, args, d, { site: SITE })) as unknown as Prepared;

test("natural inputs prepare the same SIP as canonical ones, and every change is echoed", async () => {
  const canonical = await prep("prepare_sip_plan", { wallet: WALLET, ticker: "AAPL", usdg: "25", every: "weekly", buys: 12 });
  const natural = await prep("prepare_sip_plan", { wallet: WALLET, ticker: "$aapl", usdg: "$25", every: "week", buys: "12" });
  assert.equal(canonical.ok, true);
  assert.equal(natural.ok, true);
  assert.deepEqual(
    natural.steps.map((s) => s.data),
    canonical.steps.map((s) => s.data),
  );
  // Canonical input only echoes which token the ticker means on this network.
  assert.deepEqual(canonical.interpreted, ["ticker: AAPL -> AAPL (Apple, Robinhood stock token on Robinhood Chain)"]);
  const echo = natural.interpreted!.join("\n");
  assert.match(echo, /ticker: \$aapl -> AAPL -> AAPL \(Apple, Robinhood stock token on Robinhood Chain\)/);
  assert.match(echo, /usdg: "\$25" -> 25 USDG/);
  assert.match(echo, /every: "week" -> weekly/);
  assert.match(echo, /buys: "12" -> 12 buys/);
  // "12 weeks" every 2 weeks is turned into 6 buys, and says so.
  const fromWeeks = await prep("prepare_sip_plan", { wallet: WALLET, ticker: "AAPL", usdg: "25", every: "every_2_weeks", buys: "12 weeks" });
  assert.equal(fromWeeks.ok, true, fromWeeks.error);
  assert.match(fromWeeks.interpreted!.join("\n"), /buys: "12 weeks" every_2_weeks -> 6 buys/);
  // Numbers, the company name and the old `usdc` field work for a one-time buy too.
  const buy = await prep("prepare_buy", { wallet: WALLET, ticker: "Apple", usdc: 10 });
  assert.equal(buy.ok, true, buy.error);
});

test("prepare_* answer with ordered, described steps, fees, risks, next actions and a review link", async () => {
  const r = await prep("prepare_sip_plan", { wallet: WALLET, ticker: "NVDA", usdg: "25", every: "weekly", buys: 12 });
  assert.equal(r.ok, true);
  assert.deepEqual(
    r.steps.map((s) => s.step),
    [1, 2],
  );
  const [approve, plan] = r.steps;
  assert.equal(approve.chainId, 4663);
  assert.equal(approve.method, "approve");
  assert.match(approve.toName, /^USDG token contract/);
  assert.deepEqual(
    approve.approves && { token: approve.approves.token, spender: approve.approves.spender.toLowerCase(), amount: approve.approves.amount, exact: approve.approves.exact },
    { token: "USDG", spender: ADDR.router.toLowerCase(), amount: "300", exact: true },
  );
  assert.match(approve.description, /up to 300 USDG/);
  assert.equal(plan.method, "setPlan");
  assert.match(plan.description, /every 7 days, 12 buys, first at \d{4}-\d\d-\d\dT.*ends by itself/);
  assert.match(plan.description, /keeper/);
  // `transactions` (older clients) and `steps` are the same calls.
  assert.deepEqual(
    r.transactions.map((t) => [t.to, t.data]),
    r.steps.map((s) => [s.to, s.data]),
  );
  assert.match(r.summary, /on Robinhood Chain \(chain id 4663\)\. 2 steps to sign/);
  assert.equal(r.fees.saveezPerBuyUsdg, "0.03");
  assert.equal(r.fees.saveezTotalUsdg, "0.45");
  // The old names carry the same values.
  assert.equal(r.fees.saveezPerBuyUsdc, "0.03");
  assert.equal(r.fees.saveezTotalUsdc, "0.45");
  assert.match(r.fees.gas, /ETH/);
  assert.ok(r.risks.some((x) => /exactly 300\.00 USDG: this plan's 25\.00 USDG x 12 buys/.test(x)), r.risks.join(" | "));
  assert.ok(r.risks.some((x) => /issuer can pause a token, block an address or burn tokens/.test(x)), "the risks name the issuer controls");
  // Who may buy: the first next action is the attestation, and the answer carries it.
  assert.match(r.nextActions[0], /^Check who is buying first\..*I am not a US person.*never suggest a VPN/);
  assert.match(r.jurisdiction!.attestation, /^I am not a US person/);
  // Everything SaveEZ writes in a prepared answer names the cash token USDG, never USDC.
  const own = JSON.stringify({ summary: r.summary, steps: r.steps.map((s) => [s.toName, s.description, s.label, s.approves]), fees: { saveez: r.fees.saveez, gas: r.fees.gas }, risks: r.risks, nextActions: r.nextActions, review: r.review });
  assert.doesNotMatch(own, /USDC/);
  assert.ok(r.risks.some((x) => /ends by itself after its last buy/.test(x)));
  assert.ok(r.risks.some((x) => /SaveEZ keeper runs each buy.*opt out.*setKeeperAllowed\(false\)/.test(x)), "the risks say who runs the buys and how to opt out");
  assert.ok(r.nextActions.some((x) => /in order/.test(x)));
  assert.ok(r.nextActions.some((x) => x.includes(`${SITE}/api/keeper/register`)));
  assert.equal(r.followUp!.url, `${SITE}/api/keeper/register`);
  assert.ok(r.review.url.startsWith(`${SITE}/invest?`));
  assert.equal(r.review.prefilled, false);
  assert.equal(r.review.portfolioUrl, `${SITE}/dashboard?view=${WALLET}`);
});

/** A wallet with a running plan on another asset: 2 USDG x 7 buys left (14 USDG still to spend). */
const withOtherPlan = (routerAllowance: bigint) => {
  const st = fakeState({ routerAllowance });
  const other = st.positions.find((p) => !/NVDA/.test(p.asset.symbol))!;
  return fakeState({ routerAllowance, positions: st.positions.map((p) => (p === other ? { ...p, recurring: { usdcPerBuy: 2_000_000n, interval: 604800, nextBuyAt: 1, slippageBps: 100, buysLeft: 7 } } : p)) });
};

test("the approval is exactly this plan's buys plus the other plans' buys left, decoded from the call (a leftover allowance is not added on top)", async () => {
  const r = await prep("prepare_sip_plan", { wallet: WALLET, ticker: "NVDA", usdg: "5", every: "weekly", buys: 4 }, deps(withOtherPlan(40_000_000n)));
  const approve = r.steps[0];
  const decoded = decodeFunctionData({ abi: erc20Abi, data: approve.data });
  assert.equal(String((decoded.args as readonly unknown[])[1]), approve.approves!.amountUnits);
  assert.equal(approve.approves!.amount, "34"); // 4 x 5 for this plan + 7 x 2 for the other plan
});

test("an existing unlimited approval is lowered to the exact amount, never re-approved", async () => {
  const r = await prep("prepare_sip_plan", { wallet: WALLET, ticker: "NVDA", usdg: "5", every: "weekly", buys: 4 }, deps(fakeState({ routerAllowance: 2n ** 256n - 1n })));
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.steps[0].approves && { amount: r.steps[0].approves.amount, exact: r.steps[0].approves.exact }, { amount: "20", exact: true });
});

test("the SIP risk line states the approval actually granted, including the other plans' need", async () => {
  const r = await prep("prepare_sip_plan", { wallet: WALLET, ticker: "NVDA", usdg: "5", every: "weekly", buys: 4 }, deps(withOtherPlan(0n)));
  assert.equal(r.ok, true);
  assert.ok(r.risks.some((x) => /exactly 34\.00 USDG: this plan's 5\.00 USDG x 4 buys = 20\.00 USDG, plus 14\.00 USDG that the wallet's other active plans still need/.test(x)), r.risks.join(" | "));
  // A wallet that switched the keeper off is told the buys only run when the owner or an executor runs them.
  const off = await prep("prepare_sip_plan", { wallet: WALLET, ticker: "NVDA", usdg: "5", every: "weekly", buys: 4 }, deps(fakeState({ keeperAllowed: false })));
  assert.ok(off.risks.some((x) => /keeper is switched off/.test(x)));
});

test("walletSendCalls is a valid EIP-5792 request built from exactly the same steps", async () => {
  const r = await prep("prepare_deposit", { wallet: WALLET, usdg: 50 });
  assert.equal(r.ok, true);
  const p = r.walletSendCalls.params[0];
  assert.equal(r.walletSendCalls.method, "wallet_sendCalls");
  assert.equal(p.version, "2.0.0");
  assert.equal(p.chainId, hexQuantity(NETWORK_INFO.chainId));
  assert.match(p.chainId, /^0x[1-9a-f][0-9a-f]*$/);
  assert.equal(p.from, WALLET);
  assert.equal(typeof p.atomicRequired, "boolean");
  assert.deepEqual(
    p.calls,
    r.steps.map((s) => ({ to: s.to, data: s.data, value: "0x0" })),
  );
  assert.equal(p.chainId, "0x1237");
  assert.equal(hexQuantity(4663), "0x1237");
  assert.equal(hexQuantity(0n), "0x0");
});

test("steps and walletSendCalls never target anything outside the allowlist, across wallet states", async () => {
  const states = [fakeState(), fakeState({ vault: VAULT, vaultUsdc: 10_000_000n }), fakeState({ routerAllowance: 5n })];
  const requests: [string, Record<string, unknown>][] = [
    ["prepare_buy", { wallet: WALLET, ticker: "nvidia", usdg: "$10" }],
    ["prepare_sip_plan", { wallet: WALLET, ticker: "Apple", usdg: 5, every: "biweekly", buys: "13" }],
    ["prepare_deposit", { wallet: WALLET, usdc: "50 USDC" }],
  ];
  let n = 0;
  for (const st of states) {
    const allow = expectedAllowlist(st.vault, st.predictedVault ?? PREDICTED);
    for (const [tool, args] of requests) {
      const r = await prep(tool, args, deps(st));
      assert.equal(r.ok, true, `${tool}: ${r.error}`);
      n++;
      for (const s of r.steps) {
        assert.ok(allow.has(s.to.toLowerCase()), `${tool}: step to ${s.to}`);
        assert.equal(s.value, "0");
        if (s.approves) {
          assert.equal(s.approves.exact, true);
          assert.ok(allow.has(s.approves.spender.toLowerCase()));
        }
      }
      for (const c of r.walletSendCalls.params[0].calls) assert.ok(allow.has(c.to.toLowerCase()));
    }
  }
  assert.equal(n, 9);
});

test("errors say what to change, list accepted values and carry a corrected example", async () => {
  const e = (await runTool("prepare_buy", { wallet: WALLET, asset: "AAPL", amount: "$25", to: "0x0000000000000000000000000000000000000001" }, deps())) as unknown as {
    ok: false;
    code: string;
    error: string;
    issues: string[];
    accepted: { tickers: string[] };
    example: { tool: string; arguments: Record<string, unknown> };
  };
  assert.equal(e.ok, false);
  assert.equal(e.code, "invalid_input");
  assert.ok(e.issues.some((i) => /^asset: .*Did you mean "ticker"/.test(i)));
  assert.ok(e.issues.some((i) => /^amount: .*Did you mean "usdg"/.test(i)));
  assert.ok(e.issues.some((i) => /^to: not accepted/.test(i)));
  assert.ok(e.accepted.tickers.includes("AAPL"));
  // The example keeps the valid values, moved to the right field names, and never carries `to`.
  assert.deepEqual(e.example, { tool: "prepare_buy", arguments: { wallet: WALLET, ticker: "AAPL", usdg: "25" } });

  const sip = (await runTool("prepare_sip_plan", { wallet: WALLET, ticker: "AAPL", usdg: "25", every: "weekly", buys: 52 }, deps())) as unknown as { issues: string[]; example: { arguments: { buys: number } } };
  assert.match(sip.issues[0], /1300\.00 USDG \(52 buys of 25\).*buys: 20 or fewer/);
  assert.equal(sip.example.arguments.buys, 20);

  const unknown = (await runTool("buy", {}, deps())) as unknown as { code: string; error: string; example: { tool: string } };
  assert.equal(unknown.code, "unknown_tool");
  assert.match(unknown.error, /Did you mean "prepare_buy"/);
  assert.equal(unknown.example.tool, "prepare_buy");

  // Over MCP the same error JSON is the tool result (isError), and an unknown tool carries it as error data.
  const mcp = (await handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "prepare_buy", arguments: { wallet: WALLET } } }, deps())) as RpcResponse;
  const res = mcp.result as { isError: boolean; structuredContent: { example: unknown } };
  assert.equal(res.isError, true);
  assert.ok(res.structuredContent.example);
  const unk = (await handleRpc({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_price", arguments: {} } }, deps())) as RpcResponse;
  assert.match(unk.error!.message, /get_quote/);
});

test("list_assets and get_quote answer without guessing", async () => {
  const list = (await runTool("list_assets", {}, deps())) as unknown as {
    assets: { ticker: string; type: string; accepts: string[]; borrowMarket: boolean }[];
    cashToken: { symbol: string; decimals: number };
    contractsDeployed: boolean;
    limits: { sipBuys: { min: number; max: number; examples: number[] }; usdgPerRequest: { max: string } };
  };
  assert.equal(list.assets.length, ASSETS.length);
  assert.ok(list.assets.every((a) => a.accepts.includes(a.ticker) && a.accepts.includes(`$${a.ticker}`)));
  assert.deepEqual(list.cashToken && { symbol: list.cashToken.symbol, decimals: list.cashToken.decimals }, { symbol: "USDG", decimals: 6 });
  assert.equal(list.limits.usdgPerRequest.max, "500");
  assert.deepEqual(list.assets.filter((a) => a.borrowMarket).map((a) => a.ticker).sort(), ["AAPL", "GOOGL", "NVDA", "SPCX", "SPY"]);
  assert.equal(list.assets.find((a) => a.ticker === "SPY")!.type, "Robinhood ETF token");
  assert.deepEqual(list.limits.sipBuys.examples, [4, 12, 26, 52]);
  assert.equal(list.limits.sipBuys.max, 520);
  const q = (await runTool("get_quote", { ticker: "nvda", usdg: "$25" }, deps())) as unknown as { ok: boolean; answer: string; saveez: { available: boolean; estimatedTokens: string }; market: { best: { priceUsd: number }; network: string } };
  assert.equal(q.ok, true);
  assert.equal(q.saveez.available, true);
  assert.match(q.answer, /25 USDG buys about/);
  assert.match(q.answer, /Best price for NVDA on Robinhood Chain/);
  assert.equal(q.market.best.priceUsd, 182.5);
  assert.equal(q.market.network, "Robinhood Chain (chain id 4663)");
  // Any other Robinhood token gets market data only; crypto is refused with the reason.
  const dis = (await runTool("get_quote", { ticker: "dis" }, deps())) as unknown as { ok: boolean; ticker: string; saveez: { available: boolean } };
  assert.equal(dis.ok, true);
  assert.equal(dis.ticker, "DIS");
  assert.equal(dis.saveez.available, false);
  const btc = (await runTool("get_quote", { ticker: "BTC" }, deps())) as unknown as { ok: boolean; issues: string[] };
  assert.equal(btc.ok, false);
  assert.match(btc.issues[0], /not crypto/);
  const agg = (await runTool("get_stock_aggregate", { ticker: "$nvda" }, deps())) as unknown as { ticker: string; summary: { answer: string } };
  assert.equal(agg.ticker, "NVDA");
  assert.match(agg.summary.answer, /\$182\.50/);
  const aggEth = (await runTool("get_stock_aggregate", { ticker: "ETH" }, deps())) as unknown as { ok: boolean; issues: string[] };
  assert.equal(aggEth.ok, false);
  assert.match(aggEth.issues[0], /not crypto/);
  // explain "network" (and the old "testnet" topic) answer from lib/network.ts.
  const net = (await runTool("explain", { topic: "testnet" }, deps())) as unknown as { topic: string; text: string };
  assert.equal(net.topic, "network");
  assert.match(net.text, /Robinhood Chain \(chain id 4663\)/);
  assert.match(net.text, /USDG/);
  assert.match(net.text, /no test network/);
});

test("A2A text that asks to invest returns a pre-filled call, never transactions", async () => {
  const s = suggestFromText("Set up a $25 weekly SIP into Apple for 0x000000000000000000000000000000000000dEaD");
  // The number of buys is never filled in for the caller.
  assert.deepEqual(s, { tool: "prepare_sip_plan", arguments: { wallet: "0x000000000000000000000000000000000000dEaD", ticker: "AAPL", usdg: "25", every: "weekly" }, missing: ["buys"] });
  // A rhythm of "every 2 weeks" is not a length; "for 12 weeks" with that rhythm is 6 buys; "12 buys" is 12.
  assert.ok(suggestFromText("Invest $25 every 2 weeks into Apple")!.missing.includes("buys"));
  assert.equal(suggestFromText("Invest $25 every 2 weeks into Apple for 12 weeks")!.arguments.buys, 6);
  assert.equal(suggestFromText("Invest $25 weekly into Apple, 12 buys")!.arguments.buys, 12);
  // "$1,000" is never read as 1 (nor "1,000 USDC" as 0 or 1000): the amount is left for the caller.
  for (const t of ["Buy $1,000 of NVDA for 0x000000000000000000000000000000000000dEaD", "Buy 1,000 USDG of NVDA for 0x000000000000000000000000000000000000dEaD", "Buy $2.5.5 of NVDA"]) {
    const x = suggestFromText(t)!;
    assert.equal(x.arguments.usdg, undefined, t);
    assert.ok(x.missing.includes("usdg"), t);
  }
  assert.equal(suggestFromText("Buy $12.50 of NVDA for 0x000000000000000000000000000000000000dEaD")!.arguments.usdg, "12.5");
  assert.equal(suggestFromText("Buy 40 USDG of NVDA")!.arguments.usdg, "40");
  assert.equal(suggestFromText("Buy 40 USDC of NVDA")!.arguments.usdg, "40");
  assert.equal(suggestFromText("put 50 USDC to work earning interest")!.tool, "prepare_deposit");
  const r = await handleA2a({ jsonrpc: "2.0", id: 1, method: "message/send", params: { message: { role: "user", messageId: "1", parts: [{ kind: "text", text: "Buy $10 of NVDA once for 0x000000000000000000000000000000000000dEaD" }] } } }, deps());
  const parts = (r.result as { parts: { text?: string; data?: { tool: string; steps?: unknown; suggestedCall: { tool: string } } }[] }).parts;
  assert.equal(parts[1].data!.tool, "get_quote");
  assert.equal(parts[1].data!.steps, undefined);
  assert.equal(parts[1].data!.suggestedCall.tool, "prepare_buy");
  assert.match(parts[0].text!, /send this data part/);
});

test("every tool name appears in MCP instructions, tools/list, OpenAPI, llms.txt, the cards and skills", () => {
  const docs = {
    instructions: INSTRUCTIONS,
    toolsList: JSON.stringify(toolList()),
    openapi: JSON.stringify(openApi(SITE)),
    llms: llmsTxt(SITE),
    llmsFull: llmsFullTxt(SITE),
    serverCard: JSON.stringify(mcpServerCard(SITE)),
    agentCard: JSON.stringify(agentCard(SITE)),
  };
  for (const t of TOOL_NAMES) for (const [name, text] of Object.entries(docs)) assert.ok(text.includes(t), `${t} missing from ${name}`);
  const skills = `${skillMarkdown("saveez-invest", SITE)}${skillMarkdown("saveez-market-data", SITE)}`;
  for (const t of TOOL_NAMES) assert.ok(skills.includes(t), `${t} missing from skills`);
  // llms.txt is a quickstart: the setup page, all three integrations, the Claude Code command and safety rules.
  for (const s of [`${SITE}/agents`, `${SITE}/mcp`, `${SITE}/api/agent`, `${SITE}/a2a`, "claude mcp add --transport http saveez", "## Safety rules", "## Limits", "wallet_sendCalls"]) assert.ok(docs.llms.includes(s), s);
  // Every tool description says when to use it; every tool has an example.
  for (const t of TOOL_NAMES) {
    assert.match(TOOL_META[t].description, /^Use /);
    assert.ok(TOOL_META[t].example);
  }
  // Prepare tools say who may use them, except exits (cancelling orders), which say they are never blocked.
  for (const t of TOOL_NAMES.filter((n) => !TOOL_META[n].readOnly)) {
    if (isExitTool(t)) assert.match(TOOL_META[t].description, /never blocked by the country check or the attestation/);
    else assert.match(TOOL_META[t].description, /not US persons and not in a restricted country/);
  }
  // Cash amounts are documented as usdg, with usdc only as the old name (selling tools take token amounts).
  for (const t of TOOL_NAMES.filter((n) => !TOOL_META[n].readOnly && "usdg" in TOOL_SCHEMAS[n].shape)) {
    assert.ok("usdg" in TOOL_META[t].example);
    const schema = JSON.stringify(toolList().find((x) => x.name === t)!.inputSchema);
    assert.match(schema, /"usdg"/);
    assert.match(schema, /"deprecated":true/);
  }
  // llms.txt and the instructions document the jurisdiction rule and the attestation.
  for (const text of [docs.llms, docs.instructions, skills]) {
    assert.match(text, /not be offered to US persons/);
    assert.match(text, /I am not a US person/);
  }
});

/** Every document an agent or crawler reads, in both launch states. */
async function everyDocument(deployed: boolean): Promise<Record<string, string>> {
  return {
    instructions: mcpInstructions(deployed),
    toolsList: JSON.stringify(toolList()),
    openapi: JSON.stringify(openApi(SITE, deployed)),
    llms: llmsTxt(SITE, deployed),
    llmsFull: llmsFullTxt(SITE, deployed),
    serverCard: JSON.stringify(mcpServerCard(SITE, deployed)),
    agentCard: JSON.stringify(agentCard(SITE, deployed)),
    aiCatalog: JSON.stringify(aiCatalog(SITE)),
    skills: `${skillMarkdown("saveez-invest", SITE, deployed)}${skillMarkdown("saveez-market-data", SITE, deployed)}${JSON.stringify(skillsIndex(SITE, deployed))}`,
    markdown: [homeMarkdown(SITE), startMarkdown(SITE), investMarkdown(SITE), docsMarkdown(SITE), await marketsMarkdown(SITE, fakeMarkets), await searchMarkdown("apple", SITE, fakeMarkets)].join("\n"),
    network: networkExplanation(deployed),
  };
}

test("no discovery document mentions Base, Coinbase tokens, mock tokens, a test network or a USDC cash token", async () => {
  // "Coinbase" alone is fine (COIN is a Robinhood stock token named Coinbase); these phrases are not.
  const banned: [RegExp, string][] = [
    [/\bBase (mainnet|Sepolia|network)\b/i, "Base network"],
    [/\bon Base\b/i, "on Base"],
    [/\b(8453|84532)\b/, "a Base chain id"],
    [/0x2105|0x14a34/i, "a Base hex chain id"],
    [/basescan|sepolia/i, "Base explorer or testnet"],
    [/Coinbase (tokenized|stocks? API|NAV)/i, "Coinbase tokenized stocks"],
    [/\bAAPLc\b|\bcbBTC\b|\bmAAPL\b|\bmNVDA\b/, "Base token symbols"],
    [/\bMOCK\b|mock token/i, "mock tokens"],
    [/\btest USDC\b|\btestnet\b|test network(?! by)/i, "test network"],
    [/\bUSDC (amount|per|token|cap)\b|\bin USDC\b|Amount in USDC/, "USDC as the cash token"],
    [/cross-issuer/i, "cross-issuer (Base aggregator wording)"],
  ];
  for (const deployed of [true, false]) {
    for (const [name, text] of Object.entries(await everyDocument(deployed))) {
      for (const [re, what] of banned) {
        // Saying "There is no test network." is fine.
        const t = text.replace(/There is no test network\./g, "");
        const m = re.exec(t);
        assert.ok(!m, `${name} (deployed=${deployed}) mentions ${what}: "${m ? t.slice(Math.max(0, m.index - 60), m.index + 60) : ""}"`);
      }
    }
  }
});

test("discovery documents state the network, the cash token and the launch status, in both states", async () => {
  const live = await everyDocument(true);
  const before = await everyDocument(false);
  for (const docs of [live, before]) {
    for (const k of ["instructions", "llms", "llmsFull", "serverCard", "agentCard", "openapi"]) {
      assert.ok(docs[k].includes("Robinhood Chain"), `${k} names Robinhood Chain`);
      assert.ok(docs[k].includes("4663"), `${k} names chain id 4663`);
      assert.ok(docs[k].includes("USDG"), `${k} names USDG`);
    }
  }
  for (const k of ["instructions", "llms", "serverCard", "agentCard", "openapi", "skills"]) {
    assert.match(before[k], /not deployed on Robinhood Chain yet/, `${k} says SaveEZ is not deployed yet`);
    assert.match(before[k], /Read-only market tools work now|market tools below work now/, `${k} says market tools work now`);
    assert.doesNotMatch(live[k], /not deployed on Robinhood Chain yet/, `${k} does not say "not deployed" once live`);
  }
  // Before launch the worked transaction examples are labelled and never show a zero-address contract.
  assert.match(before.llms, /\(after launch\)/);
  assert.doesNotMatch(before.llms, /0x0{40}/);
  assert.match(before.llms, /"code":"not_deployed"/);
  // OpenAPI: the network is fixed, 451 is documented on prepare tools, and the error codes include the new ones.
  const doc = openApi(SITE, false) as { paths: Record<string, { post: { responses: Record<string, unknown> } }>; components: { schemas: { Network: { properties: { chainId: { const: number } } }; Error: { properties: { code: { enum: string[] } } } } } };
  assert.equal(doc.components.schemas.Network.properties.chainId.const, 4663);
  assert.ok(doc.components.schemas.Error.properties.code.enum.includes("restricted_jurisdiction"));
  assert.ok(doc.components.schemas.Error.properties.code.enum.includes("not_deployed"));
  assert.ok(doc.paths["/api/agent/prepare_buy"].post.responses["451"]);
  assert.equal(doc.paths["/api/agent/get_quote"].post.responses["451"], undefined);
});
