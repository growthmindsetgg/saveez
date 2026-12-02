import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, encodeFunctionData, type Abi } from "viem";
import { sellRouterAbi, vaultAbi } from "./abis.ts";
import { ASSETS, SELL_ROUTER, type Address } from "./contracts.ts";
import {
  EXPIRY_MARGIN_SECONDS,
  amountOfPercent,
  cancelOrdersCalls,
  expiresAtFor,
  centsUp,
  committedTo,
  keeperSkips,
  limitOrderCalls,
  limitPriceLabel,
  limitUsdcOut,
  limitVsPriceBps,
  marketSellCalls,
  orderFunding,
  ordersLeftShort,
  placeOrderCall,
  sellCall,
  setSellRouterCall,
  walletOrderNeed,
  walletSellApproval,
  type OpenOrder,
} from "./sell.ts";

const ME = "0x1111111111111111111111111111111111111111" as Address;
const VAULT = "0x2222222222222222222222222222222222222222" as Address;
const [A, B] = ASSETS;
const ONE = 10n ** 18n;
const order = (id: bigint, over: Partial<OpenOrder> = {}): OpenOrder => ({
  id,
  owner: ME,
  expiresAt: 0,
  maxSlippageBps: 100,
  source: 1,
  proceedsTo: 1,
  status: 1,
  stock: A.token,
  createdAt: 1,
  amount: ONE,
  limitPrice: 1_000_000n,
  ...over,
});

test("the test deployment has a SellRouter (placeholder)", () => {
  assert.ok(SELL_ROUTER);
});

test("setSellRouter always uses the deployed SellRouter: there is no router parameter", () => {
  const call = setSellRouterCall(VAULT, true);
  assert.equal(call.address, VAULT);
  assert.equal(call.functionName, "setSellRouter");
  assert.deepEqual(call.args, [SELL_ROUTER, true]);
  assert.equal(setSellRouterCall.length, 2, "only (vault, allowed)");
  assert.throws(() => setSellRouterCall("0x0000000000000000000000000000000000000000", true));
  const data = encodeFunctionData({ abi: call.abi as Abi, functionName: call.functionName, args: call.args });
  const [router, allowed] = decodeFunctionData({ abi: vaultAbi, data }).args as readonly [string, boolean];
  assert.equal(router.toLowerCase(), SELL_ROUTER!.toLowerCase());
  assert.equal(allowed, true);
});

test("market sell and limit order encode the enums and refuse bad input", () => {
  const s = sellCall({ asset: A, amount: ONE, slippageBps: 100, minUsdcOut: 5n, source: "vault", proceedsTo: "wallet" });
  assert.equal(s.address, SELL_ROUTER);
  assert.deepEqual(s.args, [A.token, ONE, 100, 5n, 0, 1]);
  encodeFunctionData({ abi: sellRouterAbi, functionName: "sell", args: s.args as never });
  assert.throws(() => sellCall({ asset: A, amount: 0n, slippageBps: 100, minUsdcOut: 0n, source: "vault", proceedsTo: "vault" }));
  assert.throws(() => sellCall({ asset: A, amount: ONE, slippageBps: 1001, minUsdcOut: 0n, source: "vault", proceedsTo: "vault" }));
  const o = placeOrderCall({ asset: A, amount: ONE, limitPrice: 400_000_000n, slippageBps: 100, expiresAt: 0, source: "wallet", proceedsTo: "vault" });
  assert.deepEqual(o.args, [A.token, ONE, 400_000_000n, 100, 0, 1, 0]);
  encodeFunctionData({ abi: sellRouterAbi, functionName: "placeOrder", args: o.args as never });
  assert.throws(() => placeOrderCall({ asset: A, amount: ONE, limitPrice: 0n, slippageBps: 100, expiresAt: 0, source: "wallet", proceedsTo: "vault" }));
});

test("first vault sale switches selling on first; later sales do not", () => {
  const sale = { asset: A, amount: ONE, slippageBps: 100, minUsdcOut: 1n, source: "vault" as const, proceedsTo: "vault" as const };
  const off = marketSellCalls(sale, { source: "vault", vault: VAULT, vaultSellOn: false, walletAllowance: 0n, openOrders: [] });
  assert.deepEqual(off.map((c) => c.functionName), ["setSellRouter", "sell"]);
  const on = marketSellCalls(sale, { source: "vault", vault: VAULT, vaultSellOn: true, walletAllowance: 0n, openOrders: [] });
  assert.deepEqual(on.map((c) => c.functionName), ["sell"]);
  assert.throws(() => marketSellCalls(sale, { source: "vault", vault: undefined, vaultSellOn: false, walletAllowance: 0n, openOrders: [] }));
});

test("wallet approval covers every open wallet order of the token plus the new one (approve sets, it does not add)", () => {
  const open = [order(1n, { amount: 2n * ONE }), order(2n, { amount: ONE, source: 0 }), order(3n, { amount: ONE, stock: B.token })];
  assert.equal(walletOrderNeed(open, A.token), 2n * ONE);
  const steps = walletSellApproval(A, ONE, open, 0n);
  assert.equal(steps.length, 1);
  assert.deepEqual(steps[0].args, [SELL_ROUTER, 3n * ONE]);
  assert.equal(steps[0].address, A.token);
  assert.deepEqual(walletSellApproval(A, ONE, open, 3n * ONE), []);
  const calls = limitOrderCalls(
    { asset: A, amount: ONE, limitPrice: 1n, slippageBps: 100, expiresAt: 0, source: "wallet", proceedsTo: "wallet" },
    { source: "wallet", vaultSellOn: false, walletAllowance: 0n, openOrders: open },
  );
  assert.deepEqual(calls.map((c) => c.functionName), ["approve", "placeOrder"]);
});

test("cancel lowers the wallet approval to what the other wallet orders still need, never raises it", () => {
  const open = [order(1n, { amount: 2n * ONE }), order(2n, { amount: ONE })];
  const calls = cancelOrdersCalls([1n], open, () => 3n * ONE);
  assert.deepEqual(calls.map((c) => c.functionName), ["cancelOrder", "approve"]);
  assert.deepEqual(calls[1].args, [SELL_ROUTER, ONE]);
  assert.deepEqual(cancelOrdersCalls([1n], open, () => ONE).map((c) => c.functionName), ["cancelOrder"]);
  assert.deepEqual(cancelOrdersCalls([1n, 2n], open).map((c) => c.functionName), ["cancelOrders"]);
});

test("limit maths: rounded up, percent vs price, percent of holding, expiry inside 365 days", () => {
  assert.equal(limitUsdcOut(ONE, 400_000_000n), 400_000_000n);
  assert.equal(limitUsdcOut(1n, 400_000_000n), 1n, "rounds up like SellRouter");
  assert.equal(limitUsdcOut(ONE / 3n, 3_000_000n), 1_000_000n);
  assert.equal(limitVsPriceBps(110_000_000n, 10_000_000_000n), 1000);
  assert.equal(limitVsPriceBps(90_000_000n, 10_000_000_000n), -1000);
  assert.equal(amountOfPercent(1000n, 100), 1000n);
  assert.equal(amountOfPercent(1000n, 25), 250n);
  assert.equal(amountOfPercent(0n, 50), 0n);
  const now = 1_800_000_000;
  assert.equal(expiresAtFor(0, now), 0);
  assert.equal(expiresAtFor(7, now), now + 7 * 86400);
  assert.equal(expiresAtFor(365, now), now + 365 * 86400 - EXPIRY_MARGIN_SECONDS);
  assert.equal(expiresAtFor(9999, now), now + 365 * 86400 - EXPIRY_MARGIN_SECONDS);
});

// ---- audit S-01, S-02, S-04: funding of open orders and selling with cancels

const NOW = 1_800_000_000;

test("committedTo counts live orders of one token and place only (expired and other places left out)", () => {
  const open = [
    order(1n, { amount: ONE, source: 0 }),
    order(2n, { amount: 2n * ONE, source: 0 }),
    order(3n, { amount: ONE, source: 1 }),
    order(4n, { amount: ONE, source: 0, expiresAt: NOW - 1 }),
    order(5n, { amount: ONE, source: 0, stock: B.token }),
  ];
  assert.equal(committedTo(open, A.token, "vault", NOW), 3n * ONE);
  assert.equal(committedTo(open, A.token, "vault", NOW, [2n]), ONE);
  assert.equal(committedTo(open, A.token, "wallet", NOW), ONE);
});

test("orderFunding: short alone is short; orders that fit alone but not together are ALL marked together", () => {
  const open = [
    order(1n, { amount: ONE, source: 0, createdAt: 10 }),
    order(2n, { amount: ONE, source: 0, createdAt: 20 }),
    order(3n, { amount: 3n * ONE, source: 0, createdAt: 5 }),
    order(4n, { amount: ONE, source: 1, createdAt: 1 }),
    order(5n, { amount: ONE, source: 0, createdAt: 1, expiresAt: NOW - 1 }),
  ];
  const free = (_t: Address, src: "vault" | "wallet") => (src === "vault" ? (3n * ONE) / 2n : undefined);
  const f = orderFunding(open, free, NOW);
  assert.equal(f.get("3")?.state, "short", "3 tokens with 1.5 free can never fill");
  // SellRouter has no age priority (red audit R2-B05): whichever fills first uses the tokens, so both are marked.
  assert.equal(f.get("1")?.state, "together");
  assert.equal(f.get("2")?.state, "together");
  assert.equal(f.get("4"), undefined, "unknown free balance: no verdict");
  assert.equal(f.get("5"), undefined, "expired orders are left out");
  assert.equal(f.get("1")?.free, (3n * ONE) / 2n);
  // Enough for both: both ok.
  const both = orderFunding(open.slice(0, 2), () => 2n * ONE, NOW);
  assert.equal(both.get("1")?.state, "ok");
  assert.equal(both.get("2")?.state, "ok");
});

test("one rounding for every 'at least' (R2-B11) and the keeper's dust rule judged like the keeper (R2-B14)", () => {
  assert.equal(centsUp(66_050_001n), "66.06");
  assert.equal(centsUp(66_050_000n), "66.05");
  assert.equal(keeperSkips(500_000n), true, "a 0.50 order with no market value known");
  assert.equal(keeperSkips(500_000n, 50_000_000n), false, "a tiny limit on a 50 USDG holding: the oracle floor decides");
  assert.equal(keeperSkips(500_000n, 900_000n), true);
});

test("ordersLeftShort: what a sale leaves unable to fill (all of it when everything is sold)", () => {
  const open = [order(1n, { amount: ONE, source: 0, createdAt: 1 }), order(2n, { amount: ONE, source: 0, createdAt: 2 })];
  assert.deepEqual(ordersLeftShort(open, A.token, "vault", 2n * ONE, NOW), []);
  assert.deepEqual(ordersLeftShort(open, A.token, "vault", ONE, NOW).map((o) => o.id), [2n]);
  assert.deepEqual(ordersLeftShort(open, A.token, "vault", 0n, NOW).map((o) => o.id), [1n, 2n]);
  assert.deepEqual(ordersLeftShort(open, A.token, "wallet", 0n, NOW), []);
});

test("market sale with cancels: ONE approval sized without the cancelled orders, the sale, then the cancel", () => {
  const open = [order(1n, { amount: 2n * ONE }), order(2n, { amount: ONE }), order(3n, { amount: ONE, source: 0 })];
  const sale = { asset: A, amount: ONE, slippageBps: 100, minUsdcOut: 1n, source: "wallet" as const, proceedsTo: "wallet" as const };
  const calls = marketSellCalls(sale, { source: "wallet", vaultSellOn: false, walletAllowance: 3n * ONE, openOrders: open, cancelIds: [1n] });
  assert.deepEqual(calls.map((c) => c.functionName), ["approve", "sell", "cancelOrder"]);
  // Order 2 (1 token) still needs its approval, plus this sale: exactly 2 tokens, lowered from 3.
  assert.deepEqual(calls[0].args, [SELL_ROUTER, 2n * ONE]);
  // Already exactly right: no approval step.
  const exact = marketSellCalls(sale, { source: "wallet", vaultSellOn: false, walletAllowance: 2n * ONE, openOrders: open, cancelIds: [1n] });
  assert.deepEqual(exact.map((c) => c.functionName), ["sell", "cancelOrder"]);
  // A vault sale cancelling two vault orders.
  const vaultOpen = [order(7n, { source: 0 }), order(8n, { source: 0 })];
  const v = marketSellCalls({ ...sale, source: "vault" }, { source: "vault", vault: VAULT, vaultSellOn: true, walletAllowance: 0n, openOrders: vaultOpen, cancelIds: [7n, 8n] });
  assert.deepEqual(v.map((c) => c.functionName), ["sell", "cancelOrders"]);
  assert.deepEqual(v[1].args, [[7n, 8n]]);
  // Unknown ids are dropped (never cancel what is not open).
  const none = marketSellCalls({ ...sale, source: "vault" }, { source: "vault", vault: VAULT, vaultSellOn: true, walletAllowance: 0n, openOrders: vaultOpen, cancelIds: [99n] });
  assert.deepEqual(none.map((c) => c.functionName), ["sell"]);
});

test("limitPriceLabel rounds up to the cent (audit S-04)", () => {
  assert.equal(limitPriceLabel(1_234_567n), "1.24 USDG");
  assert.equal(limitPriceLabel(1_230_000n), "1.23 USDG");
  assert.equal(limitPriceLabel(1_234_000_000n), "1,234.00 USDG");
});
