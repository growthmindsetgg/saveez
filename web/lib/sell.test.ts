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
  limitOrderCalls,
  limitUsdcOut,
  limitVsPriceBps,
  marketSellCalls,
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
