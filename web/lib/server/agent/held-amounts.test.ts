import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, type Abi } from "viem";
import { vaultAbi } from "../../abis.ts";
import { ASSETS } from "../../contracts.ts";
import type { OpenOrder } from "../../sell.ts";
import { runTool, type AgentDeps } from "./tools.ts";
import { VAULT, WALLET, fakeChain, fakeMarkets, fakeSell, fakeState } from "./test-fakes.ts";
import type { ChainReader, SellState, WalletState } from "./chain.ts";

/**
 * Held amounts in the agent API (the Sell page's exchange model, lib/sell.ts holdingOf): prepare_lock and
 * prepare_borrow with lockFreeStock never take what open sell orders hold, and get_portfolio reports, per
 * asset and place, what open orders hold and what is available.
 */

const NOW_MS = 1_750_000_000_000;
const NOW = NOW_MS / 1000;
const E18 = 10n ** 18n;
const usd = (n: number) => BigInt(Math.round(n * 1e6));
const NVDA = ASSETS.find((a) => a.symbol === "NVDA")!;

function order(id: bigint, over: Partial<OpenOrder> = {}): OpenOrder {
  return { id, owner: WALLET, expiresAt: 0, maxSlippageBps: 100, source: 0, proceedsTo: 0, status: 1, stock: NVDA.token, createdAt: NOW - 3600, amount: E18, limitPrice: 200_000_000n, ...over };
}

/** A vault with 2 free NVDA and 1 NVDA locked (room for about 57 USDG at mid), 1 NVDA in the wallet. */
function holder(over: Partial<WalletState> = {}): WalletState {
  const s = fakeState({ vault: VAULT, ...over });
  s.positions = s.positions.map((p) =>
    p.asset.symbol === "NVDA" ? { ...p, idle: 2n * E18, wallet: E18, collateral: E18, maxDebt: usd(114), liquidity: usd(100_000), priceUpdatedAt: BigInt(NOW - 60) } : p,
  );
  return s;
}

const deps = (sell: SellState, state = holder()): AgentDeps => ({ chain: fakeChain(state, { sell }), markets: fakeMarkets, now: () => NOW_MS });

/** The fake chain, with the SellRouter read failing. */
function sellDown(state = holder()): AgentDeps {
  const chain: ChainReader = { ...fakeChain(state), sellState: () => Promise.reject(new Error("rpc down")) };
  return { chain, markets: fakeMarkets, now: () => NOW_MS };
}

type Answer = {
  ok: boolean;
  code?: string;
  error?: string;
  hint?: string;
  available?: { ticker: string; total: string; inOpenOrders: string; available: string }[];
  ordersToCancel?: string[];
  steps: { to: string; data: `0x${string}` }[];
};
const run = async (tool: string, args: Record<string, unknown>, d: AgentDeps) => (await runTool(tool, args, d)) as unknown as Answer;

/** Inner vault calls of every step. */
function inner(p: Answer) {
  const out: { functionName: string; args: readonly unknown[] }[] = [];
  for (const s of p.steps) {
    if (s.to.toLowerCase() !== VAULT.toLowerCase()) continue;
    const d = decodeFunctionData({ abi: vaultAbi as Abi, data: s.data });
    if (d.functionName === "multicall") for (const data of d.args![0] as `0x${string}`[]) out.push(decodeFunctionData({ abi: vaultAbi as Abi, data }) as never);
    else out.push(d as never);
  }
  return out;
}

test("prepare_lock: an amount above Available is refused in the Sell page's words, with the orders to cancel", async () => {
  // One vault order holds 1.5 of the 2 free NVDA.
  const sell = fakeSell({ orders: [order(7n, { amount: (3n * E18) / 2n })] });
  const r = await run("prepare_lock", { wallet: WALLET, locks: [{ ticker: "NVDA", amount: "1" }], attested: true }, deps(sell));
  assert.equal(r.ok, false);
  assert.equal(r.code, "refused");
  assert.match(r.error!, new RegExp(`Only 0\\.5 ${NVDA.symbol} is available\\. 1\\.5 ${NVDA.symbol} is held by your open orders\\.`));
  assert.doesNotMatch(r.error!, /say "cancel/, "no chat-only wording reaches an agent");
  assert.deepEqual(r.ordersToCancel, ["7"]);
  assert.deepEqual(r.available, [{ ticker: "NVDA", total: "2", inOpenOrders: "1.5", available: "0.5" }]);
  assert.match(r.hint!, /prepare_cancel_order/);
  // What is available is locked; a percent is of Available.
  const half = await run("prepare_lock", { wallet: WALLET, locks: [{ ticker: "NVDA", percent: 100 }], attested: true }, deps(sell));
  assert.equal(half.ok, true, half.error);
  assert.deepEqual(inner(half).find((c) => c.functionName === "addCollateral")!.args, [NVDA.token, E18 / 2n]);
  // A wallet order does not hold vault stock.
  const walletOrder = await run("prepare_lock", { wallet: WALLET, locks: [{ ticker: "NVDA", amount: "2" }], attested: true }, deps(fakeSell({ orders: [order(8n, { source: 1 })] })));
  assert.equal(walletOrder.ok, true, walletOrder.error);
});

test("prepare_lock and prepare_borrow with lockFreeStock answer chain_unavailable when the open orders cannot be read", async () => {
  const lock = await run("prepare_lock", { wallet: WALLET, locks: [{ ticker: "NVDA", amount: "1" }], attested: true }, sellDown());
  assert.equal(lock.ok, false);
  assert.equal(lock.code, "chain_unavailable");
  const borrow = await run("prepare_borrow", { wallet: WALLET, ticker: "NVDA", usdg: "80", lockFreeStock: true, attested: true }, sellDown());
  assert.equal(borrow.code, "chain_unavailable");
  // A borrow that locks nothing does not need the order list.
  const plain = await run("prepare_borrow", { wallet: WALLET, ticker: "NVDA", usdg: "20", attested: true }, sellDown());
  assert.equal(plain.ok, true, plain.error);
});

test("prepare_borrow with lockFreeStock never locks stock that open orders hold", async () => {
  // Every free NVDA (2 in the vault, 1 in the wallet) is held by open orders.
  const sell = fakeSell({ orders: [order(3n, { amount: 2n * E18 }), order(4n, { source: 1, amount: E18 })] });
  const r = await run("prepare_borrow", { wallet: WALLET, ticker: "NVDA", usdg: "80", lockFreeStock: true, attested: true }, deps(sell));
  assert.equal(r.ok, false, "nothing to lock");
  assert.match(r.error!, new RegExp(`Only 0 ${NVDA.symbol} is available\\. 3 ${NVDA.symbol} is held by your open orders\\.`));
  assert.deepEqual(r.ordersToCancel?.sort(), ["3", "4"]);
  assert.deepEqual(r.available, [{ ticker: "NVDA", total: "3", inOpenOrders: "3", available: "0" }]);
  // With only part held, the lock takes from what is available.
  const part = await run("prepare_borrow", { wallet: WALLET, ticker: "NVDA", usdg: "80", lockFreeStock: true, attested: true }, deps(fakeSell({ orders: [order(3n, { amount: E18 })] })));
  assert.equal(part.ok, true, part.error);
  const locked = inner(part)
    .filter((c) => c.functionName === "addCollateral")
    .reduce((t, c) => t + (c.args[1] as bigint), 0n);
  assert.ok(locked > 0n && locked <= E18, `locked ${locked} of the 1 NVDA available in the vault`);
});

test("get_portfolio: per asset and place, what open orders hold and what is available", async () => {
  const sell = fakeSell({ orders: [order(7n, { amount: (3n * E18) / 2n }), order(9n, { source: 1, amount: E18 / 4n })] });
  const r = (await runTool("get_portfolio", { wallet: WALLET }, deps(sell))) as unknown as {
    ok: boolean;
    holdings: { ticker: string; inVault: string; inWallet: string; inOpenOrders: { vault: string; wallet: string } | null; available: { vault: string; wallet: string } | null }[];
    openOrdersRead?: boolean;
  };
  assert.equal(r.ok, true);
  const nv = r.holdings.find((h) => h.ticker === "NVDA")!;
  assert.equal(nv.inVault, "2");
  assert.equal(nv.inWallet, "1");
  assert.deepEqual(nv.inOpenOrders, { vault: "1.5", wallet: "0.25" });
  assert.deepEqual(nv.available, { vault: "0.5", wallet: "0.75" });
  assert.equal(r.openOrdersRead, undefined);
  // An unread order list is never shown as "all available".
  const down = (await runTool("get_portfolio", { wallet: WALLET }, sellDown())) as unknown as typeof r & { note: string };
  const nd = down.holdings.find((h) => h.ticker === "NVDA")!;
  assert.equal(nd.inOpenOrders, null);
  assert.equal(nd.available, null);
  assert.equal(down.openOrdersRead, false);
  assert.match(down.note, /could not be read/);
});
