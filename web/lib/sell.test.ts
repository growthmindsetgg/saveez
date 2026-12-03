import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, encodeFunctionData, type Abi } from "viem";
import { sellRouterAbi, vaultAbi } from "./abis.ts";
import { fmtUsdc, parseUsdc } from "./format.ts";
import { ASSETS, SELL_ROUTER, type Address } from "./contracts.ts";
import {
  EXPIRY_MARGIN_SECONDS,
  amountOfPercent,
  cancelOrdersCalls,
  expiresAtFor,
  allocateFree,
  availableOf,
  centsUp,
  freeOrdersLabel,
  holdingOf,
  keeperSkips,
  limitOrderCalls,
  limitPriceAbove,
  limitPriceInput,
  limitPriceLabel,
  limitUsdcOut,
  limitVsPriceBps,
  marketSellCalls,
  orderFunding,
  ordersToFree,
  overAvailableText,
  placeOrderCall,
  lockReservedBlock,
  quickAmounts,
  reservedBlock,
  sellCall,
  setSellRouterCall,
  TAKE_PROFIT_STEPS_BPS,
  unfundedOrders,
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

test("holdingOf: Total = In open orders + Available, per token and place (expired, other places and other assets left out)", () => {
  const open = [
    order(1n, { amount: ONE, source: 0 }),
    order(2n, { amount: 2n * ONE, source: 0 }),
    order(3n, { amount: ONE, source: 1 }),
    order(4n, { amount: ONE, source: 0, expiresAt: NOW - 1 }),
    order(5n, { amount: ONE, source: 0, stock: B.token }),
    order(6n, { amount: ONE, source: 0, status: 3 }),
  ];
  const v = holdingOf(open, A.token, "vault", 5n * ONE, NOW);
  assert.equal(v.total, 5n * ONE);
  assert.equal(v.reserved, 3n * ONE, "orders 1 and 2 only: 4 is expired, 5 is another asset, 6 is cancelled, 3 sells from the wallet");
  assert.equal(v.available, 2n * ONE);
  assert.equal(v.reserved + v.available, v.total);
  const w = holdingOf(open, A.token, "wallet", 3n * ONE, NOW);
  assert.deepEqual([w.reserved, w.available], [ONE, 2n * ONE]);
  assert.equal(availableOf(open, B.token, "wallet", ONE, NOW), ONE, "no wallet order for B");
  // An expired order counts again only while the clock is unknown (0), never once it is known to be past.
  assert.equal(availableOf(open, A.token, "vault", 5n * ONE, 0), ONE);
  // Nothing free, nothing available (and never negative).
  assert.deepEqual([holdingOf(open, A.token, "vault", 0n, NOW).available, holdingOf(open, A.token, "vault", -1n, NOW).total], [0n, 0n]);
});

test("holdingOf keeps the token's own decimals (a 6-decimal asset is not read as 18)", () => {
  const six = 10n ** 6n;
  const open = [order(1n, { amount: 1_500_000n, source: 1 })];
  const h = holdingOf(open, A.token, "wallet", 2n * six, NOW);
  assert.deepEqual([h.reserved, h.available], [1_500_000n, 500_000n]);
  assert.equal(overAvailableText(2n * six, h, "TOK", 6), "Only 0.5 TOK is available. 1.5 TOK is held by your open orders.");
});

test("allocateFree: oldest first; an order that does not fit holds nothing and the next one is tried", () => {
  const open = [
    order(1n, { amount: 3n * ONE, createdAt: 5 }),
    order(2n, { amount: ONE, createdAt: 10 }),
    order(3n, { amount: ONE, createdAt: 20 }),
    order(4n, { amount: ONE / 2n, createdAt: 30 }),
  ];
  const a = allocateFree(open, 2n * ONE);
  assert.deepEqual(a.funded.map((o) => o.id), [2n, 3n], "1 needs 3 of 2; 2 and 3 fit; 4 no longer fits");
  assert.deepEqual(a.unfunded.map((o) => o.id), [1n, 4n]);
  assert.equal(a.reserved, 2n * ONE);
  // Same createdAt: the lower id is older.
  assert.deepEqual(allocateFree([order(9n, { createdAt: 1 }), order(8n, { createdAt: 1 })], ONE).funded.map((o) => o.id), [8n]);
});

test("orderFunding and unfundedOrders: Can't fill is exactly what the allocation leaves out (the keeper uses the same)", () => {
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
  assert.equal(f.get("1")?.state, "ok", "the oldest order that fits holds its token");
  assert.equal(f.get("2")?.state, "short", "the 0.5 left does not cover order 2");
  assert.equal(f.get("4"), undefined, "unknown free balance: no verdict");
  assert.equal(f.get("5"), undefined, "expired orders are left out");
  assert.equal(f.get("1")?.free, (3n * ONE) / 2n);
  assert.deepEqual([...unfundedOrders(open, (o) => (Number(o.source) === 0 ? (3n * ONE) / 2n : undefined), NOW)].sort(), ["2", "3"]);
  // Enough for both: both ok.
  const both = orderFunding(open.slice(0, 2), () => 2n * ONE, NOW);
  assert.equal(both.get("1")?.state, "ok");
  assert.equal(both.get("2")?.state, "ok");
  // Owners are kept apart (the keeper sees everyone's orders).
  const other = "0x3333333333333333333333333333333333333333" as Address;
  assert.deepEqual([...unfundedOrders([order(1n), order(2n, { owner: other })], () => ONE, NOW)], []);
});

test("the inline message: one sentence, only when open orders hold what is missing", () => {
  const open = [order(1n, { amount: ONE / 2n, source: 0 })];
  const h = holdingOf(open, A.token, "vault", ONE, NOW);
  assert.equal(overAvailableText(ONE / 2n, h, "NVDA", 18), undefined, "exactly Available fits");
  assert.equal(overAvailableText(ONE, h, "NVDA", 18), "Only 0.5 NVDA is available. 0.5 NVDA is held by your open orders.");
  assert.equal(overAvailableText(2n * ONE, holdingOf([], A.token, "vault", ONE, NOW), "NVDA", 18), undefined, "no order holds anything: just more than you have");
  const block = reservedBlock(ONE, h, open, A.token, "vault", NOW, "NVDA", 18);
  assert.equal(block?.text, "Only 0.5 NVDA is available. 0.5 NVDA is held by your open orders.");
  assert.deepEqual(block?.cancel, { ids: [1n], label: "Cancel the order to free it" });
  assert.equal(reservedBlock(ONE / 4n, h, open, A.token, "vault", NOW, "NVDA", 18), undefined);
  assert.equal(freeOrdersLabel(3), "Cancel 3 orders to free it");
  // More than the person has at all: the cancel offers every order that holds tokens.
  assert.deepEqual(reservedBlock(5n * ONE, h, open, A.token, "vault", NOW, "NVDA", 18)?.cancel?.ids, [1n]);
  // No em dashes in the copy.
  assert.ok(!(block!.text + freeOrdersLabel(1) + freeOrdersLabel(2)).includes("—"));
});

test("ordersToFree: the fewest orders that free enough, checked again after each cancel", () => {
  const open = [
    order(1n, { amount: ONE, source: 0, createdAt: 1 }),
    order(2n, { amount: 3n * ONE, source: 0, createdAt: 2 }),
    order(3n, { amount: 2n * ONE, source: 0, createdAt: 3 }),
  ];
  // 6 free, all held. Want 2: the smallest single order that is enough is order 3.
  assert.deepEqual(ordersToFree(open, A.token, "vault", 6n * ONE, 2n * ONE, NOW)?.map((o) => o.id), [3n]);
  // Want 5: no single order is enough, so the largest first (2: 3 tokens), then 3 (2 tokens).
  assert.deepEqual(ordersToFree(open, A.token, "vault", 6n * ONE, 5n * ONE, NOW)?.map((o) => o.id), [2n, 3n]);
  assert.deepEqual(ordersToFree(open, A.token, "vault", 6n * ONE, 0n, NOW), []);
  assert.equal(ordersToFree(open, A.token, "vault", 6n * ONE, 7n * ONE, NOW), undefined, "more than the person has");
  // 4 free: order 7 (5, oldest) can't fill, 8 (3) holds. Want 2: cancelling 8 lets nothing else in (7 needs 5).
  const legacy = [order(7n, { amount: 5n * ONE, source: 0, createdAt: 1 }), order(8n, { amount: 3n * ONE, source: 0, createdAt: 2 })];
  assert.deepEqual(ordersToFree(legacy, A.token, "vault", 4n * ONE, 2n * ONE, NOW)?.map((o) => o.id), [8n]);
  // 5 free: 7 holds all 5 and 8 cannot fill. Cancelling 7 lets 8 hold 3 of the freed 5, so 8 must go too.
  assert.deepEqual(ordersToFree(legacy, A.token, "vault", 5n * ONE, 3n * ONE, NOW)?.map((o) => o.id), [7n, 8n]);
});

test("lockReservedBlock: a lock takes the vault first, then the wallet; the cancel frees vault orders first", () => {
  const open = [order(1n, { amount: ONE, source: 0 }), order(2n, { amount: ONE, source: 1 }), order(3n, { amount: ONE / 2n, source: 1, createdAt: 2 })];
  // Vault 2 (1 held), wallet 2 (1.5 held): 1.5 available together.
  assert.equal(lockReservedBlock(ONE + ONE / 2n, open, A.token, 2n * ONE, 2n * ONE, NOW, "NVDA", 18), undefined, "exactly Available fits");
  const v = lockReservedBlock(2n * ONE, open, A.token, 2n * ONE, 2n * ONE, NOW, "NVDA", 18);
  assert.equal(v?.text, "Only 1.5 NVDA is available. 2.5 NVDA is held by your open orders.");
  assert.deepEqual(v?.cancel?.ids, [1n], "the vault order frees enough");
  // Needs 1.5 more: the vault order frees 1, then the smallest wallet order that frees the last 0.5 (order 3).
  const w = lockReservedBlock(3n * ONE, open, A.token, 2n * ONE, 2n * ONE, NOW, "NVDA", 18);
  assert.deepEqual(w?.cancel?.ids, [1n, 3n]);
  assert.equal(w?.cancel?.label, "Cancel 2 orders to free it");
});

test("quick amounts are shares of Available, and All is exactly Available", () => {
  const open = [order(1n, { amount: ONE, source: 0 })];
  const available = availableOf(open, A.token, "vault", 3n * ONE, NOW);
  const q = quickAmounts(available);
  assert.deepEqual(q.map((x) => x.label), ["25%", "50%", "75%", "All"]);
  assert.equal(q[3].amount, 2n * ONE, "All = Total minus what the order holds");
  assert.equal(q[1].amount, ONE);
  assert.deepEqual(quickAmounts(0n).map((x) => x.amount), [0n, 0n, 0n, 0n]);
});

test("one rounding for every 'at least' (R2-B11) and the keeper's dust rule judged like the keeper (R2-B14)", () => {
  assert.equal(centsUp(66_050_001n), "66.06");
  assert.equal(centsUp(66_050_000n), "66.05");
  assert.equal(keeperSkips(500_000n), true, "a 0.50 order with no market value known");
  assert.equal(keeperSkips(500_000n, 50_000_000n), false, "a tiny limit on a 50 USDG holding: the oracle floor decides");
  assert.equal(keeperSkips(500_000n, 900_000n), true);
});

test("a sale never cancels orders by itself: the steps are the switch or the approval, then the sale", () => {
  const open = [order(1n, { amount: 2n * ONE }), order(2n, { amount: ONE }), order(3n, { amount: ONE, source: 0 })];
  const sale = { asset: A, amount: ONE, slippageBps: 100, minUsdcOut: 1n, source: "wallet" as const, proceedsTo: "wallet" as const };
  const calls = marketSellCalls(sale, { source: "wallet", vaultSellOn: false, walletAllowance: 3n * ONE, openOrders: open });
  assert.deepEqual(calls.map((c) => c.functionName), ["approve", "sell"]);
  // The approval still covers the two open wallet orders (3 tokens) plus this sale.
  assert.deepEqual(calls[0].args, [SELL_ROUTER, 4n * ONE]);
  assert.deepEqual(marketSellCalls(sale, { source: "wallet", vaultSellOn: false, walletAllowance: 4n * ONE, openOrders: open }).map((c) => c.functionName), ["sell"]);
});

test("limitPriceLabel rounds up to the cent (audit S-04)", () => {
  assert.equal(limitPriceLabel(1_234_567n), "1.24 USDG");
  assert.equal(limitPriceLabel(1_230_000n), "1.23 USDG");
  assert.equal(limitPriceLabel(1_234_000_000n), "1,234.00 USDG");
});

test("take-profit steps: only above the price, rounded half up to whole cents", () => {
  assert.deepEqual([...TAKE_PROFIT_STEPS_BPS], [100, 200, 500, 1000, 2000]);
  assert.ok(TAKE_PROFIT_STEPS_BPS.every((b) => b > 0), "no step at or below the price now (there is no stop loss)");
  const p = 15_118_000_000n; // $151.18 (8 decimals)
  assert.equal(limitPriceAbove(p, 500), 158_740_000n, "151.18 * 1.05 = 158.739 -> 158.74");
  assert.equal(limitPriceAbove(p, 100), 152_690_000n, "151.18 * 1.01 = 152.6918 -> 152.69");
  assert.equal(limitPriceAbove(p, 2000), 181_420_000n, "151.18 * 1.2 = 181.416 -> 181.42");
  assert.equal(limitPriceAbove(100_500_000n, 0), 1_010_000n, "exactly half a cent rounds up: 1.005 -> 1.01");
  assert.equal(limitPriceAbove(100_499_999n, 0), 1_000_000n, "just under half a cent rounds down");
  assert.equal(limitPriceAbove(undefined, 500), undefined);
  assert.equal(limitPriceAbove(0n, 500), undefined);
  assert.equal(limitPriceAbove(p, -100), undefined, "never below the price");
  assert.equal(limitPriceAbove(p, 1.5), undefined);
});

test("a take-profit step round-trips through the price field, so its chip lights up", () => {
  for (const price8 of [15_118_000_000n, 123_456_789_012n, 99_999_999n, 73_340_000_000n, 1_000_000_000_000n]) {
    for (const bps of TAKE_PROFIT_STEPS_BPS) {
      const limit = limitPriceAbove(price8, bps)!;
      assert.equal(limit % 10_000n, 0n, "whole cents");
      const text = limitPriceInput(limit);
      assert.ok(!text.includes(","), "no thousands commas in the field");
      assert.equal(parseUsdc(text), limit, `${text} parses back`);
      assert.equal(parseUsdc(fmtUsdc(limit).replace(/,/g, "")), limit, "same as the field's own formatting");
      const vs = limitVsPriceBps(limit, price8)!;
      assert.ok(vs > 0 && Math.abs(vs - bps) <= 5, `about ${bps} bps above, got ${vs}`);
    }
  }
  assert.equal(limitPriceInput(1_234_500_000n), "1234.50");
  assert.equal(limitPriceInput(0n), "");
});
