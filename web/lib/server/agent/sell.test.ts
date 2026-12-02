import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, erc20Abi, type Abi } from "viem";
import { sellRouterAbi, vaultAbi } from "../../abis.ts";
import { ADDR, ASSETS, SELL_ROUTER, type Address } from "../../contracts.ts";
import type { OpenOrder } from "../../sell.ts";
import { actionOfTool } from "../analytics/classify.ts";
import { geoCheck } from "../geo.ts";
import { handleA2a, sellFromText } from "./a2a.ts";
import { handleRpc } from "./mcp.ts";
import { normalizeOrderIds, normalizePercent, normalizeShares } from "./sell.ts";
import { TOOL_META, TOOL_NAMES, isExitTool, isPrepareTool, runTool, type AgentDeps, type AgentGeo } from "./tools.ts";
import { VAULT, WALLET, fakeChain, fakeMarkets, fakeSell, fakeState } from "./test-fakes.ts";
import type { SellState, WalletState } from "./chain.ts";

const NOW_MS = 1_750_000_000_000;
const NOW = NOW_MS / 1000;
const NVDA = ASSETS.find((a) => a.symbol === "NVDA")!;
const AAPL = ASSETS.find((a) => a.symbol === "AAPL")!;
const E18 = 10n ** 18n;

/** A wallet with a vault: 5 NVDA free in the vault, 3 NVDA in the wallet. */
function holder(over: Partial<WalletState> = {}): WalletState {
  const s = fakeState({ vault: VAULT, ...over });
  s.positions = s.positions.map((p) => (p.asset.symbol === "NVDA" ? { ...p, idle: 5n * E18, wallet: 3n * E18, collateral: 2n * E18 } : p));
  return s;
}

const deps = (state = holder(), sell: SellState = fakeSell(), o: { marketClosed?: boolean } = {}): AgentDeps & { chain: ReturnType<typeof fakeChain> } => ({
  chain: fakeChain(state, { sell, marketClosed: o.marketClosed }),
  markets: fakeMarkets,
  now: () => NOW_MS,
});

type Prepared = {
  ok: boolean;
  code?: string;
  error?: string;
  steps: { to: string; data: `0x${string}`; method: string; description: string; approves?: { token: string; spender: string; amountUnits: string; exact: boolean } }[];
  walletSendCalls: { params: [{ calls: { to: string }[] }] };
  jurisdiction: { attested?: boolean; attestationRequired?: string; exit?: boolean };
  risks: string[];
  notes: string[];
  minimumUsdg?: string;
  limit?: { priceUsdg: string; atLeastUsdg: string; expiresAt: string | null };
  amountUnits?: string;
  interpreted?: string[];
};
const run = async (tool: string, args: Record<string, unknown>, d = deps(), geo?: AgentGeo) => (await runTool(tool, args, d, geo ? { geo } : {})) as unknown as Prepared;
const decode = (abi: Abi, data: `0x${string}`) => decodeFunctionData({ abi, data });
const geoFrom = (country: string): AgentGeo => geoCheck(new Headers({ "x-vercel-ip-country": country }), { VERCEL: "1" });

function order(id: bigint, over: Partial<OpenOrder> = {}): OpenOrder {
  return { id, owner: WALLET, expiresAt: 0, maxSlippageBps: 100, source: 0, proceedsTo: 0, status: 1, stock: NVDA.token, createdAt: NOW - 3600, amount: E18, limitPrice: 200_000_000n, ...over };
}

test("the four selling tools are listed; three prepare (rate limited), and all three are exits (selling is an exit)", () => {
  for (const t of ["get_orders", "prepare_sell", "prepare_limit_sell", "prepare_cancel_order"]) assert.ok((TOOL_NAMES as string[]).includes(t), t);
  assert.equal(TOOL_META.get_orders.readOnly, true);
  for (const t of ["prepare_sell", "prepare_limit_sell", "prepare_cancel_order"]) assert.equal(isPrepareTool(t), true, t);
  for (const t of ["prepare_sell", "prepare_limit_sell", "prepare_cancel_order"]) assert.equal(isExitTool(t), true, t);
  for (const t of ["prepare_buy", "prepare_sip_plan", "prepare_deposit"]) assert.equal(isExitTool(t), false, t);
  assert.equal(actionOfTool("prepare_sell"), "sell");
  assert.equal(actionOfTool("prepare_limit_sell"), "limit_order");
  assert.ok(SELL_ROUTER, "the test deployment has a SellRouter");
});

test("prepare_sell from the vault, selling off: switch on (deployed SellRouter only), then sell; never a router from input", async () => {
  const r = await run("prepare_sell", { wallet: WALLET, ticker: "nvda", amount: "2", attested: true });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.steps.map((s) => s.method), ["setSellRouter", "sell"]);
  assert.equal(r.steps[0].to.toLowerCase(), VAULT.toLowerCase());
  const sw = decode(vaultAbi as Abi, r.steps[0].data);
  assert.equal(String(sw.args![0]).toLowerCase(), SELL_ROUTER!.toLowerCase());
  assert.equal(sw.args![1], true);
  assert.equal(r.steps[1].to.toLowerCase(), ADDR.sellRouter.toLowerCase());
  const sale = decode(sellRouterAbi as Abi, r.steps[1].data);
  assert.equal(sale.functionName, "sell");
  assert.equal(String(sale.args![0]).toLowerCase(), NVDA.token.toLowerCase());
  assert.equal(sale.args![1], 2n * E18);
  assert.equal(sale.args![2], 100); // default 1%
  assert.ok((sale.args![3] as bigint) > 0n, "own minimum from PriceGuard.minUsdcOut");
  assert.equal(sale.args![4], 0); // source vault
  assert.equal(sale.args![5], 0); // proceeds default: same as source
  assert.ok(r.minimumUsdg);
  assert.equal(r.jurisdiction.exit, true);
  assert.equal(r.jurisdiction.attestationRequired, undefined);
  assert.equal(r.walletSendCalls.params[0].calls.length, 2);
  assert.ok(r.notes.some((n) => /switches selling on/.test(n)));
  // A router or recipient in the input is refused by name, before anything is read.
  for (const bad of [{ router: WALLET }, { recipient: WALLET }, { to: WALLET }, { proceedsTo: WALLET }]) {
    const e = await run("prepare_sell", { wallet: WALLET, ticker: "NVDA", amount: "1", ...bad });
    assert.equal(e.ok, false);
    assert.equal(e.code, "invalid_input");
  }
});

test("prepare_sell when selling is already on: one step; without attested it is an exit, never NOT CONFIRMED", async () => {
  const r = await run("prepare_sell", { wallet: WALLET, ticker: "NVDA", percent: "50%" }, deps(holder(), fakeSell({ vaultSellOn: true })));
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.steps.map((s) => s.method), ["sell"]);
  // 50% of the 5 free NVDA in the vault (the 2 locked as collateral never count).
  assert.equal(r.amountUnits, (25n * E18 / 10n).toString());
  assert.equal(r.jurisdiction.exit, true);
  assert.equal(r.jurisdiction.attestationRequired, undefined);
});

test("prepare_sell from the wallet: exact token approval covering the other open wallet orders, cash to the wallet", async () => {
  const sell = fakeSell({ orders: [order(7n, { source: 1, amount: E18 / 2n })], allowances: { [NVDA.token.toLowerCase()]: E18 / 2n } });
  const r = await run("prepare_sell", { wallet: WALLET, ticker: "NVDA", amount: "1", source: "wallet", attested: true }, deps(holder(), sell));
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.steps.map((s) => s.method), ["approve", "sell"]);
  assert.equal(r.steps[0].to.toLowerCase(), NVDA.token.toLowerCase());
  const ap = decode(erc20Abi as Abi, r.steps[0].data);
  assert.equal(String(ap.args![0]).toLowerCase(), SELL_ROUTER!.toLowerCase());
  assert.equal(ap.args![1], E18 + E18 / 2n);
  assert.equal(r.steps[0].approves?.token, "NVDA");
  assert.equal(r.steps[0].approves?.exact, true);
  const sale = decode(sellRouterAbi as Abi, r.steps[1].data);
  assert.equal(sale.args![4], 1);
  assert.equal(sale.args![5], 1);
});

test("prepare_sell refusals: market closed, more than held, no vault, both amount and percent (attested false is ignored)", async () => {
  const closed = await run("prepare_sell", { wallet: WALLET, ticker: "NVDA", amount: "1" }, deps(holder(), fakeSell(), { marketClosed: true }));
  assert.equal(closed.ok, false);
  assert.match(closed.error!, /Selling pauses when the market is closed/);
  const tooMuch = await run("prepare_sell", { wallet: WALLET, ticker: "NVDA", amount: "6" });
  assert.equal(tooMuch.ok, false);
  assert.match(tooMuch.error!, /more NVDA than is free in the vault/);
  const noVault = await run("prepare_sell", { wallet: WALLET, ticker: "NVDA", amount: "1" }, deps(fakeState()));
  assert.equal(noVault.ok, false);
  assert.match(noVault.error!, /no SaveEZ vault/);
  // Selling is an exit: attested false does not stop a sale (the field is accepted and ignored).
  const no = await run("prepare_sell", { wallet: WALLET, ticker: "NVDA", amount: "1", attested: false });
  assert.equal(no.ok, true, no.error);
  assert.equal(no.jurisdiction.exit, true);
  assert.ok(no.interpreted?.some((x) => /attested: ignored/.test(x)));
  const both = await run("prepare_sell", { wallet: WALLET, ticker: "NVDA", amount: "1", percent: 50 });
  assert.equal(both.code, "invalid_input");
});

test("prepare_limit_sell: placeOrder with the limit in USDG units per token, expiry inside 365 days, low limit warned", async () => {
  const r = await run("prepare_limit_sell", { wallet: WALLET, ticker: "NVDA", amount: "2", limitPrice: "$150", expiresInDays: 365, attested: true }, deps(holder(), fakeSell({ vaultSellOn: true })));
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.steps.map((s) => s.method), ["placeOrder"]);
  const o = decode(sellRouterAbi as Abi, r.steps[0].data);
  assert.equal(o.functionName, "placeOrder");
  assert.equal(o.args![1], 2n * E18);
  assert.equal(o.args![2], 150_000_000n);
  const exp = Number(o.args![4]);
  assert.ok(exp > NOW && exp < NOW + 365 * 86400, "a full year stays inside SellRouter.MAX_EXPIRY");
  assert.equal(r.limit?.atLeastUsdg, "300.00");
  // NVDA is 182.40 in the fake chain: a 150 limit is below the price now.
  assert.ok(r.risks.some((x) => /can fill right away/.test(x)));
  // No expiry by default.
  const open = await run("prepare_limit_sell", { wallet: WALLET, ticker: "AAPL", percent: "all", limitPrice: 400, source: "wallet" }, deps(holder({ positions: holder().positions.map((p) => (p.asset.symbol === "AAPL" ? { ...p, wallet: E18 } : p)) })));
  assert.equal(open.ok, true, open.error);
  const placed = decode(sellRouterAbi as Abi, open.steps.at(-1)!.data);
  assert.equal(placed.args![4], 0);
  assert.equal(String(placed.args![0]).toLowerCase(), AAPL.token.toLowerCase());
  // The cap of 50 open orders.
  const full = fakeSell({ vaultSellOn: true, orders: Array.from({ length: 50 }, (_, i) => order(BigInt(i + 1))) });
  const capped = await run("prepare_limit_sell", { wallet: WALLET, ticker: "NVDA", amount: "1", limitPrice: "400" }, deps(holder(), full));
  assert.equal(capped.ok, false);
  assert.match(capped.error!, /50 open sell orders/);
});

test("prepare_cancel_order: all orders, lowers the wallet approval; an exit even from a blocked country and with no attested", async () => {
  const sell = fakeSell({ orders: [order(3n), order(4n, { source: 1, amount: E18 })], allowances: { [NVDA.token.toLowerCase()]: E18 } });
  const r = await run("prepare_cancel_order", { wallet: WALLET, all: true }, deps(holder(), sell), geoFrom("US"));
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.steps.map((s) => s.method), ["cancelOrders", "approve"]);
  assert.deepEqual(decode(sellRouterAbi as Abi, r.steps[0].data).args![0], [3n, 4n]);
  const ap = decode(erc20Abi as Abi, r.steps[1].data);
  assert.equal(ap.args![1], 0n);
  assert.equal(r.jurisdiction.exit, true);
  // One id.
  const one = await run("prepare_cancel_order", { wallet: WALLET, orderIds: ["#3"] }, deps(holder(), sell));
  assert.deepEqual(one.steps.map((s) => s.method), ["cancelOrder"]);
  // An id that is not one of this wallet's open orders.
  const other = await run("prepare_cancel_order", { wallet: WALLET, orderIds: [99] }, deps(holder(), sell));
  assert.equal(other.ok, false);
  assert.match(other.error!, /#99/);
  // Nothing open.
  assert.equal((await run("prepare_cancel_order", { wallet: WALLET, all: true })).ok, false);
});

test("selling is an exit: a blocked country or a missing / false attestation never stops prepare_sell or prepare_limit_sell", async () => {
  for (const country of ["US", "CA", "GB", "CH", "RU"]) {
    const geo = geoFrom(country);
    assert.equal(geo.blocked, true, country);
    const sale = await run("prepare_sell", { wallet: WALLET, ticker: "NVDA", amount: "1" }, deps(), geo);
    assert.equal(sale.ok, true, `${country}: ${sale.error}`);
    assert.notEqual(sale.code, "restricted_jurisdiction");
    assert.equal(sale.jurisdiction.exit, true);
    const order = await run("prepare_limit_sell", { wallet: WALLET, ticker: "NVDA", amount: "1", limitPrice: "400" }, deps(), geo);
    assert.equal(order.ok, true, `${country}: ${order.error}`);
    assert.equal(order.jurisdiction.exit, true);
  }
  for (const attested of [undefined, false, true]) {
    for (const tool of ["prepare_sell", "prepare_limit_sell"]) {
      const r = await run(tool, { wallet: WALLET, ticker: "NVDA", amount: "1", ...(tool === "prepare_limit_sell" ? { limitPrice: "400" } : {}), ...(attested === undefined ? {} : { attested }) }, deps(), geoFrom("US"));
      assert.equal(r.ok, true, `${tool} attested ${attested}: ${r.error}`);
      assert.equal(r.jurisdiction.attestationRequired, undefined);
    }
  }
  // The same tools from an allowed country still work, and a buy from a blocked country is still refused.
  assert.equal((await run("prepare_sell", { wallet: WALLET, ticker: "NVDA", amount: "1" }, deps(), geoFrom("DE"))).ok, true);
  const buy = (await runTool("prepare_buy", { wallet: WALLET, ticker: "NVDA", usdg: "10" }, deps(), { geo: geoFrom("US") })) as unknown as { code: string; availableNow: string[]; hint: string };
  assert.equal(buy.code, "restricted_jurisdiction");
  // The refusal says selling still works.
  for (const t of ["prepare_sell", "prepare_limit_sell", "prepare_cancel_order"]) assert.ok(buy.availableNow.includes(t), t);
  assert.match(buy.hint, /so does selling/);
  assert.match(TOOL_META.prepare_sell.description, /never blocked by the country check or the attestation/);
});

test("get_orders: each open order with its limit, minimum, fill check in plain words and the expired flag", async () => {
  const sell = fakeSell({
    keeperAllowed: true,
    orders: [order(5n), order(6n, { expiresAt: NOW - 10 })],
    checks: { "5": { ok: false, reason: 6, minUsdcOut: 199_000_000n } },
  });
  const r = (await runTool("get_orders", { wallet: WALLET }, deps(holder(), sell))) as unknown as {
    ok: boolean;
    count: number;
    keeperAllowed: boolean;
    orders: { id: string; ticker: string; limitPriceUsdg: string; atLeastUsdg: string; expired: boolean; fillCheck: { code: string; text: string; minimumUsdg?: string } }[];
  };
  assert.equal(r.ok, true);
  assert.equal(r.count, 2);
  assert.equal(r.orders[0].ticker, "NVDA");
  assert.equal(r.orders[0].limitPriceUsdg, "200.00");
  assert.equal(r.orders[0].fillCheck.code, "LimitNotReached");
  assert.match(r.orders[0].fillCheck.text, /price to reach yours/);
  assert.equal(r.orders[0].fillCheck.minimumUsdg, "199.00");
  assert.equal(r.orders[1].expired, true);
  assert.equal(r.orders[1].fillCheck.code, "Expired");
});

test("prepare_sell / prepare_limit_sell never go above Available: the Sell page's sentence, the orders to cancel, percent of Available", async () => {
  // 5 NVDA free in the vault; vault orders hold 2 + 1.5, so 1.5 is available. A wallet order does not count here.
  const sell = fakeSell({ vaultSellOn: true, orders: [order(7n, { amount: 2n * E18, createdAt: NOW - 7200 }), order(8n, { amount: (3n * E18) / 2n }), order(9n, { source: 1, proceedsTo: 1 })] });
  const said = "Only 1.5 NVDA is available. 3.5 NVDA is held by your open orders.";
  for (const tool of ["prepare_sell", "prepare_limit_sell"]) {
    const args = { wallet: WALLET, ticker: "NVDA", amount: "2", ...(tool === "prepare_limit_sell" ? { limitPrice: "400" } : {}) };
    const r = (await run(tool, args, deps(holder(), sell))) as unknown as Prepared & {
      hint: string;
      ordersToCancel: string[];
      available: { total: string; inOpenOrders: string; available: string };
    };
    assert.equal(r.ok, false, tool);
    assert.equal(r.error, said, tool);
    // Freeing 0.5 more: the smallest single order that is enough (order 8, 1.5).
    assert.deepEqual(r.ordersToCancel, ["8"]);
    assert.deepEqual(r.available, { total: "5", inOpenOrders: "3.5", available: "1.5" });
    assert.match(r.hint, /prepare_cancel_order/);
  }
  // "all" is all that is available, and the interpretation says what the orders hold.
  const all = await run("prepare_sell", { wallet: WALLET, ticker: "NVDA", percent: "all" }, deps(holder(), sell));
  assert.equal(all.ok, true, all.error);
  assert.equal(all.amountUnits, ((3n * E18) / 2n).toString());
  assert.ok(all.interpreted!.some((x) => /1\.5 NVDA available in the vault \(3\.5 more is held by open orders\)/.test(x)), all.interpreted!.join(" | "));
  // Everything held: "all" is refused with every order that holds tokens to cancel, never an empty list.
  const full = fakeSell({ vaultSellOn: true, orders: [order(7n, { amount: 3n * E18, createdAt: NOW - 7200 }), order(8n, { amount: 2n * E18 })] });
  const none = (await run("prepare_sell", { wallet: WALLET, ticker: "NVDA", percent: "all" }, deps(holder(), full))) as unknown as Prepared & { ordersToCancel: string[] };
  assert.equal(none.ok, false);
  assert.equal(none.error, "Only 0 NVDA is available. 5 NVDA is held by your open orders.");
  assert.deepEqual(none.ordersToCancel, ["7", "8"]);
  // Exactly Available is fine; expired orders hold nothing.
  assert.equal((await run("prepare_sell", { wallet: WALLET, ticker: "NVDA", amount: "1.5" }, deps(holder(), sell))).ok, true);
  const late = fakeSell({ vaultSellOn: true, orders: [order(7n, { amount: 5n * E18, expiresAt: NOW - 1 })] });
  assert.equal((await run("prepare_sell", { wallet: WALLET, ticker: "NVDA", amount: "5" }, deps(holder(), late))).ok, true);
});

test("get_orders marks Reserved for this order and Can't fill with the shared allocation (oldest first)", async () => {
  // 5 free in the vault: order 7 (4, older) holds its tokens; order 8 (2, newer) cannot fill.
  const sell = fakeSell({ orders: [order(7n, { amount: 4n * E18, createdAt: NOW - 7200 }), order(8n, { amount: 2n * E18 })], checks: {} });
  const r = (await runTool("get_orders", { wallet: WALLET }, deps(holder(), sell))) as unknown as {
    orders: { id: string; reservedForThisOrder: boolean | null; canFill: boolean | null; fillCheck: { code: string; text: string } }[];
  };
  const byId = new Map(r.orders.map((o) => [o.id, o]));
  assert.equal(byId.get("7")!.reservedForThisOrder, true);
  assert.equal(byId.get("8")!.reservedForThisOrder, false);
  assert.equal(byId.get("8")!.fillCheck.code, "InsufficientBalance");
  assert.match(byId.get("8")!.fillCheck.text, /older orders already hold/);
});

test("MCP tools/call runs the selling tools the same way", async () => {
  const res = (await handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "prepare_sell", arguments: { wallet: WALLET, ticker: "NVDA", amount: "1" } } }, deps()))!;
  const out = res.result as { isError: boolean; structuredContent: { steps: unknown[] } };
  assert.equal(out.isError, false);
  assert.equal(out.structuredContent.steps.length, 2);
});

test("MCP and A2A: selling from a blocked country is prepared (an exit), and the A2A suggestion stays", async () => {
  const us = geoFrom("US");
  for (const [name, args] of [
    ["prepare_sell", { wallet: WALLET, ticker: "NVDA", amount: "1" }],
    ["prepare_limit_sell", { wallet: WALLET, ticker: "NVDA", amount: "1", limitPrice: "400" }],
  ] as const) {
    const res = (await handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, deps(), { geo: us }))!;
    const out = res.result as { isError: boolean; structuredContent: { code?: string; steps: unknown[] } };
    assert.equal(out.isError, false, `${name}: ${out.structuredContent.code}`);
    assert.ok(out.structuredContent.steps.length > 0, name);
  }
  const a2a = await handleA2a({ jsonrpc: "2.0", id: 2, method: "message/send", params: { message: { parts: [{ kind: "data", data: { tool: "prepare_sell", arguments: { wallet: WALLET, ticker: "NVDA", amount: "1" } } }] } } }, deps(), { geo: us });
  const data = (a2a.result as { parts: { data?: { ok: boolean; code?: string } }[] }).parts[1].data!;
  assert.equal(data.ok, true, data.code);
  const text = await handleA2a({ jsonrpc: "2.0", id: 3, method: "message/send", params: { message: { parts: [{ kind: "text", text: `sell 2 NVDA for ${WALLET}` }] } } }, deps(), { geo: us });
  const parts = (text.result as { parts: { text?: string; data?: { suggestedCall?: { tool: string }; restricted?: unknown } }[] }).parts;
  assert.equal(parts[1].data!.suggestedCall?.tool, "prepare_sell");
  assert.equal(parts[1].data!.restricted, undefined);
  assert.match(parts[0].text!, /Selling is an exit and is never blocked/);
});

test("A2A text: sell 2 NVDA, limit sell AAPL at 400, cancel my orders", () => {
  const a = sellFromText("sell 2 NVDA for 0x1111111111111111111111111111111111111111")!;
  assert.equal(a.tool, "prepare_sell");
  assert.deepEqual(a.arguments, { wallet: WALLET, ticker: "NVDA", amount: "2" });
  assert.deepEqual(a.missing, []);
  const b = sellFromText("limit sell AAPL at 400")!;
  assert.equal(b.tool, "prepare_limit_sell");
  assert.equal(b.arguments.ticker, "AAPL");
  assert.equal(b.arguments.limitPrice, "400");
  assert.deepEqual(b.missing, ["wallet", "amount"]);
  const c = sellFromText("sell half my NVDA")!;
  assert.equal(c.arguments.percent, 50);
  const d = sellFromText("please cancel my orders")!;
  assert.equal(d.tool, "prepare_cancel_order");
  assert.equal(d.arguments.all, true);
  assert.equal(sellFromText("buy 2 NVDA"), null);
});

test("selling inputs are normalized and echoed, never guessed", () => {
  assert.deepEqual(normalizeShares("2 shares"), { ok: true, value: "2", interpreted: '"2 shares" -> 2 tokens' });
  assert.equal(normalizeShares("1,5").ok, false);
  assert.equal(normalizeShares(0).ok, false);
  assert.equal(normalizePercent("all").ok && normalizePercent("all").ok ? (normalizePercent("all") as { value: number }).value : 0, 100);
  assert.equal(normalizePercent(101).ok, false);
  assert.deepEqual((normalizeOrderIds(["#3", 3, "4"]) as { value: string[] }).value, ["3", "4"]);
  assert.equal(normalizeOrderIds([0]).ok, false);
});

test("selling steps only ever call SellRouter, the wallet's own vault or the token being sold", async () => {
  const sell = fakeSell({ orders: [order(1n, { source: 1 })], allowances: { [NVDA.token.toLowerCase()]: 0n } });
  const allowed = new Set([ADDR.sellRouter, VAULT, NVDA.token].map((a: Address) => a.toLowerCase()));
  for (const [tool, args] of [
    ["prepare_sell", { wallet: WALLET, ticker: "NVDA", amount: "1" }],
    ["prepare_sell", { wallet: WALLET, ticker: "NVDA", amount: "1", source: "wallet" }],
    ["prepare_limit_sell", { wallet: WALLET, ticker: "NVDA", amount: "1", limitPrice: "300", source: "wallet" }],
    ["prepare_cancel_order", { wallet: WALLET, all: true }],
  ] as const) {
    const r = await run(tool, args, deps(holder(), sell));
    assert.equal(r.ok, true, `${tool}: ${r.error}`);
    for (const s of r.steps) assert.ok(allowed.has(s.to.toLowerCase()), `${tool} calls ${s.to}`);
  }
});
