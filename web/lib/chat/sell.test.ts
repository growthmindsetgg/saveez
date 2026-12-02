import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeErrorResult, getContractError, RawContractError, type Abi } from "viem";
import { sellRouterAbi } from "../abis.ts";
import { ADDR, ASSETS, SELL_ROUTER, ZERO, type Address } from "../contracts.ts";
import { CASH } from "../network.ts";
import { DEFAULT_SELL_SLIPPAGE_BPS, LIMIT_NOTE, MARKET_CLOSED_NOTE, expiresAtFor, limitOrderCalls, limitUsdcOut, marketSellCalls, type OpenOrder } from "../sell.ts";
import { buildPlan, capFor, checkCalls, type BuildContext, type Plan, type SellContext } from "./buildCalls.ts";
import { decidePrecheck } from "./precheck.ts";
import { addressArgs, ATTACKER, ctx, ME, positions, shares, usd, VAULT } from "./test-fixtures.ts";

/** Sell, limit sell and cancel cards (lib/chat/buildCalls.ts) built with the Sell page's own builders (lib/sell.ts). */

const C = CASH.symbol;
const asset = (s: string) => ASSETS.find((a) => a.symbol === s)!;
const AAPL = asset("AAPL");
const TSLA = asset("TSLA");
const ok = (r: ReturnType<typeof buildPlan>): Plan => {
  assert.equal(r.ok, true, r.ok ? "" : (r as { reason: string }).reason);
  return r as Plan;
};
const refused = (r: ReturnType<typeof buildPlan>, match: RegExp) => {
  assert.equal(r.ok, false, "expected a refusal");
  assert.match((r as { reason: string }).reason, match);
};

const sellCtx = (over: Partial<SellContext> = {}): SellContext => ({ vaultSellOn: false, walletAllowances: {}, openOrders: [], keeperAllowed: true, ...over });
const held = (over: Partial<BuildContext> = {}) => ctx({ positions: positions({ AAPL: { idle: shares(2), wallet: shares(1) }, TSLA: { idle: shares(1), collateral: shares(3), debt: usd(100) } }), ...over });
const order = (id: bigint, a = AAPL, amount = shares(1), source = 1, limitPrice = 400_000_000n, expiresAt = 0): OpenOrder => ({
  id,
  owner: ME,
  expiresAt,
  maxSlippageBps: 100,
  source,
  proceedsTo: source,
  status: 1,
  stock: a.token,
  createdAt: 1_799_000_000,
  amount,
  limitPrice,
});

test("the test deployment has a SellRouter, and it is on the card allowlist (the zero address never is)", () => {
  assert.ok(SELL_ROUTER);
  assert.equal(ADDR.sellRouter, SELL_ROUTER);
  assert.notEqual(SELL_ROUTER, ZERO);
});

test("sell from the vault, first time: switch selling on (the deployed SellRouter only), then sell; equals the Sell page's calls", () => {
  const amount = shares(1);
  const min = usd(350);
  const c = held({ sell: sellCtx({ quote: { amount, minUsdcOut: min, valueUsdc: usd(357) } }) });
  const plan = ok(buildPlan({ action: "sell", params: { asset: "AAPL", amount: "50", unit: "percent" } }, c));
  assert.deepEqual(plan.calls.map((x) => [x.address.toLowerCase(), x.functionName]), [
    [VAULT.toLowerCase(), "setSellRouter"],
    [SELL_ROUTER!.toLowerCase(), "sell"],
  ]);
  assert.deepEqual(plan.calls[0].args, [SELL_ROUTER, true]);
  // The same calls the Sell page builds (lib/sell.ts), with the 1% default price limit and PriceGuard's minimum.
  const page = marketSellCalls(
    { asset: AAPL, amount, slippageBps: DEFAULT_SELL_SLIPPAGE_BPS, minUsdcOut: min, source: "vault", proceedsTo: "vault" },
    { source: "vault", vault: VAULT, vaultSellOn: false, walletAllowance: 0n, openOrders: [] },
  );
  assert.deepEqual(plan.calls, page);
  assert.deepEqual(plan.calls[1].args, [AAPL.token, amount, DEFAULT_SELL_SLIPPAGE_BPS, min, 0, 0]);
  assert.equal(plan.destination.kind, "own_vault");
  assert.ok(plan.notes.some((n) => /switching selling on/.test(n)));
  assert.ok(plan.rows.some((r) => r.label === "You get at least" && r.value.startsWith(`350.00 ${C}`)));
  assert.match(plan.fee, /selling is free/);
  // Apple can back a loan: the card offers borrowing instead, from the same builder.
  assert.equal(plan.borrowInstead?.asset, "AAPL");
  // Only the person's own vault, wallet, the token and the deployed SellRouter appear anywhere.
  const allowed = new Set([ME, VAULT, AAPL.token, SELL_ROUTER!].map((x) => x.toLowerCase()));
  for (const call of plan.calls) for (const a of addressArgs(call.args)) assert.ok(allowed.has(a), a);
  assert.equal(checkCalls(plan.calls, c), null);
});

test("sell from the vault when selling is already on: just the sale; cash to the wallet when asked", () => {
  const amount = shares(1);
  const c = held({ positions: positions({ AAPL: { idle: amount } }), sell: sellCtx({ vaultSellOn: true, quote: { amount, minUsdcOut: usd(350) } }) });
  const plan = ok(buildPlan({ action: "sell", params: { asset: "AAPL", amount: "100", unit: "percent", cash_to: "wallet" } }, c));
  assert.deepEqual(plan.calls.map((x) => x.functionName), ["sell"]);
  assert.deepEqual(plan.calls[0].args?.slice(4), [0, 1]);
  assert.equal(plan.destination.kind, "own_wallet");
});

test("sell from the wallet: exact approval covering the open wallet orders too, cash back to the wallet by default", () => {
  const amount = shares(0.5);
  const other = order(7n, AAPL, shares(0.25), 1);
  const c = held({ sell: sellCtx({ openOrders: [other], walletAllowances: { [AAPL.token.toLowerCase()]: shares(0.25) }, quote: { amount, minUsdcOut: usd(170) } }) });
  const plan = ok(buildPlan({ action: "sell", params: { asset: "AAPL", amount: "0.5", unit: "tokens", from: "wallet" } }, c));
  assert.deepEqual(plan.calls.map((x) => [x.address.toLowerCase(), x.functionName]), [
    [AAPL.token.toLowerCase(), "approve"],
    [SELL_ROUTER!.toLowerCase(), "sell"],
  ]);
  assert.deepEqual(plan.calls[0].args, [SELL_ROUTER, shares(0.75)]);
  assert.deepEqual(plan.calls[1].args?.slice(4), [1, 1]);
  assert.equal(plan.destination.kind, "own_wallet");
  assert.ok(plan.notes.some((n) => /other open wallet orders/.test(n)));
  // Enough allowance already: no approval step.
  const enough = held({ sell: sellCtx({ openOrders: [other], walletAllowances: { [AAPL.token.toLowerCase()]: shares(1) }, quote: { amount, minUsdcOut: usd(170) } }) });
  assert.deepEqual(ok(buildPlan({ action: "sell", params: { asset: "AAPL", amount: "0.5", unit: "tokens", from: "wallet" } }, enough)).calls.map((x) => x.functionName), ["sell"]);
});

test("sell refusals: market closed, network down, numbers moved, locked stock, no vault, too much, over the card cap", () => {
  const amount = shares(1);
  const params = { asset: "AAPL", amount: "1", unit: "tokens" } as const;
  refused(buildPlan({ action: "sell", params }, held({ sell: sellCtx({ quote: { amount } }) })), new RegExp(MARKET_CLOSED_NOTE.slice(0, 40)));
  refused(buildPlan({ action: "sell", params }, held({ sell: sellCtx({ quote: { amount, readFailed: true } }) })), /Could not read the price/);
  refused(buildPlan({ action: "sell", params }, held({ sell: sellCtx({ quote: { amount: amount + 1n, minUsdcOut: usd(1) } }) })), /balances changed/);
  refused(buildPlan({ action: "sell", params }, held()), /Could not read your selling settings/);
  // Tesla: 1 free, 3 locked for a loan. Locked stock is never sold.
  refused(buildPlan({ action: "sell", params: { asset: "TSLA", amount: "2", unit: "tokens" } }, held({ sell: sellCtx() })), /locked for borrowing and is never sold/);
  refused(buildPlan({ action: "sell", params: { asset: "AAPL", amount: "3", unit: "tokens" } }, held({ sell: sellCtx() })), /You have 2 AAPL in your vault/);
  refused(buildPlan({ action: "sell", params }, held({ vault: undefined, sell: sellCtx() })), /no vault yet/);
  refused(buildPlan({ action: "sell", params: { asset: "AAPL", amount: "5", unit: "tokens", from: "wallet" } }, held({ sell: sellCtx() })), /You have 1 AAPL in your wallet/);
  refused(buildPlan({ action: "sell", params }, held({ positions: positions({ AAPL: { idle: shares(2), transfersPaused: true } }), sell: sellCtx() })), /paused by the issuer/);
  // A sale is capped like a buy (500 USDG a card); cancelling is not.
  assert.ok(capFor("sell") !== undefined && capFor("limit_sell") !== undefined);
  assert.equal(capFor("cancel_order"), undefined);
  const big = held({ positions: positions({ AAPL: { idle: shares(10) } }), sell: sellCtx({ quote: { amount: shares(10), minUsdcOut: usd(3500), valueUsdc: usd(3570) } }) });
  refused(buildPlan({ action: "sell", params: { asset: "AAPL", amount: "10", unit: "tokens" } }, big), /at most 500/);
});

test("limit sell: placeOrder with the person's price, at least amount x price, optional expiry, plain notes", () => {
  const c = held({ sell: sellCtx({ vaultSellOn: true }) });
  const plan = ok(buildPlan({ action: "limit_sell", params: { asset: "AAPL", amount: "1", unit: "tokens", price: "400", expires_days: 30 } }, c));
  const expiresAt = expiresAtFor(30, c.nowSec);
  assert.deepEqual(plan.calls, limitOrderCalls(
    { asset: AAPL, amount: shares(1), limitPrice: 400_000_000n, slippageBps: DEFAULT_SELL_SLIPPAGE_BPS, expiresAt, source: "vault", proceedsTo: "vault" },
    { source: "vault", vault: VAULT, vaultSellOn: true, walletAllowance: 0n, openOrders: [] },
  ));
  assert.deepEqual(plan.calls[0].args, [AAPL.token, shares(1), 400_000_000n, DEFAULT_SELL_SLIPPAGE_BPS, expiresAt, 0, 0]);
  assert.ok(plan.rows.some((r) => r.label === "You get at least" && r.value.startsWith(`400.00 ${C}`)));
  assert.ok(plan.rows.some((r) => r.label === "Price now" && /12% above/.test(r.value)), JSON.stringify(plan.rows));
  assert.ok(plan.rows.some((r) => r.label === "Who fills it" && /keeper/.test(r.value)));
  assert.ok(plan.notes.includes(LIMIT_NOTE));
  assert.equal(plan.usdcValue, limitUsdcOut(shares(1), 400_000_000n));
  // No expiry by default; a price at or below the price now says it can fill right away.
  const low = ok(buildPlan({ action: "limit_sell", params: { asset: "AAPL", amount: "50", unit: "percent", price: "300" } }, c));
  assert.equal(low.calls[0].args?.[4], 0);
  assert.ok(low.notes.some((n) => /fill right away/.test(n)));
  assert.ok(low.rows.some((r) => r.label === "Expires" && /^Never/.test(r.value)));
  // First vault order switches selling on first; a wallet order gets the exact approval.
  assert.deepEqual(ok(buildPlan({ action: "limit_sell", params: { asset: "AAPL", amount: "1", unit: "tokens", price: "400" } }, held({ sell: sellCtx() }))).calls.map((x) => x.functionName), ["setSellRouter", "placeOrder"]);
  const w = ok(buildPlan({ action: "limit_sell", params: { asset: "AAPL", amount: "1", unit: "tokens", price: "400", from: "wallet" } }, held({ sell: sellCtx() })));
  assert.deepEqual(w.calls.map((x) => x.functionName), ["approve", "placeOrder"]);
  assert.deepEqual(w.calls[0].args, [SELL_ROUTER, shares(1)]);
  // Keeper off: the card says who can fill it.
  const off = ok(buildPlan({ action: "limit_sell", params: { asset: "AAPL", amount: "1", unit: "tokens", price: "400" } }, held({ sell: sellCtx({ vaultSellOn: true, keeperAllowed: false }) })));
  assert.ok(off.rows.some((r) => r.label === "Who fills it" && /keeper is switched off/.test(r.value)));
  // 50 open orders is the most; a tiny order is refused; the 500 USDG cap applies to the limit total.
  const full = held({ sell: sellCtx({ vaultSellOn: true, openOrders: Array.from({ length: 50 }, (_, i) => order(BigInt(i + 1))) }) });
  refused(buildPlan({ action: "limit_sell", params: { asset: "AAPL", amount: "1", unit: "tokens", price: "400" } }, full), /50 open orders/);
  refused(buildPlan({ action: "limit_sell", params: { asset: "AAPL", amount: "0.000001", unit: "tokens", price: "1" } }, c), /less than one cent/);
  refused(buildPlan({ action: "limit_sell", params: { asset: "AAPL", amount: "2", unit: "tokens", price: "400" } }, c), /at most 500/);
});

test("cancel orders: one asset or all, then lower each wallet approval to what the other orders need; never an address outside the list", () => {
  const w1 = order(1n, AAPL, shares(1), 1);
  const w2 = order(2n, AAPL, shares(0.5), 1);
  const v3 = order(3n, TSLA, shares(1), 0, 100_000_000n, 1_700_000_000);
  const c = held({ sell: sellCtx({ openOrders: [w1, w2, v3], walletAllowances: { [AAPL.token.toLowerCase()]: shares(1.5) } }) });
  // Audit S-09: an expired order is cleaned up with expireOrders (which skips anything not open), never put
  // into cancelOrders (which would revert as a whole).
  const one = ok(buildPlan({ action: "cancel_order", params: { asset: "TSLA" } }, c));
  assert.deepEqual(one.calls.map((x) => [x.functionName, x.args]), [["expireOrders", [[3n]]]]);
  assert.ok(one.rows.some((r) => /\(expired\)/.test(r.value)));
  const all = ok(buildPlan({ action: "cancel_order", params: { asset: "all" } }, c));
  assert.deepEqual(all.calls.map((x) => x.functionName), ["cancelOrders", "approve", "expireOrders"]);
  assert.deepEqual(all.calls[0].args, [[1n, 2n]]);
  assert.deepEqual(all.calls[1].args, [SELL_ROUTER, 0n]);
  assert.deepEqual(all.calls[2].args, [[3n]]);
  const apple = ok(buildPlan({ action: "cancel_order", params: { asset: "AAPL" } }, c));
  assert.deepEqual(apple.calls[0].args, [[1n, 2n]]);
  assert.equal(apple.destination.kind, "none");
  assert.equal(apple.usdcValue, 0n);
  refused(buildPlan({ action: "cancel_order", params: { asset: "NVDA" } }, c), /no open sell orders for NVIDIA/);
  refused(buildPlan({ action: "cancel_order", params: { asset: "all" } }, held({ sell: sellCtx() })), /no open sell orders/);
  for (const p of [one, all, apple]) assert.equal(checkCalls(p.calls, c), null);
  // A call carrying an attacker's address is still refused by the allowlist.
  assert.match(checkCalls([{ ...all.calls[1], args: [ATTACKER as Address, 0n] }], c)!, /outside the allowlist/);
});

test("sell card copy: USDG, no USDC, no em dash, no test wording", () => {
  const amount = shares(1);
  const cards = [
    buildPlan({ action: "sell", params: { asset: "AAPL", amount: "1", unit: "tokens" } }, held({ sell: sellCtx({ quote: { amount, minUsdcOut: usd(350) } }) })),
    buildPlan({ action: "limit_sell", params: { asset: "AAPL", amount: "1", unit: "tokens", price: "400", expires_days: 365 } }, held({ sell: sellCtx() })),
    buildPlan({ action: "cancel_order", params: { asset: "all" } }, held({ sell: sellCtx({ openOrders: [order(1n)] }) })),
  ].map(ok);
  for (const p of cards) {
    const text = JSON.stringify([p.title, p.headline, p.rows, p.fee, p.notes, p.receiverLabel, p.doneMessage, p.calls.map((x) => x.label)]);
    assert.doesNotMatch(text, /USDC|testnet|mock|—/i, p.action);
  }
  assert.ok(JSON.stringify(cards[0].rows).includes(C));
  // A 365-day expiry stays inside SellRouter's maximum.
  const exp = cards[1].calls.at(-1)!.args![4] as number;
  assert.ok(exp > 1_800_000_000 + 364 * 86_400 && exp < 1_800_000_000 + 365 * 86_400);
});

test("pre-check of a sell card: a switched-off vault names the step and offers no smaller-amount hint", () => {
  const plan = ok(buildPlan({ action: "limit_sell", params: { asset: "AAPL", amount: "1", unit: "tokens", price: "400" } }, held({ sell: sellCtx({ vaultSellOn: true }) })));
  const data = encodeErrorResult({ abi: sellRouterAbi as Abi, errorName: "RouterNotApproved" });
  const error = getContractError(new RawContractError({ data }), { abi: sellRouterAbi as Abi, address: SELL_ROUTER!, functionName: "placeOrder", args: [] });
  const s = decidePrecheck({ kind: "results", results: [{ status: "failure", error }] }, plan);
  assert.equal(s.status, "blocked");
  if (s.status !== "blocked") return;
  assert.match(s.reason, /Selling is switched off for your vault/);
  assert.equal(s.hint, undefined);
});

// ---- audit S-06, S-07, S-08: open orders left unable to fill, the card cap on the real value, keeper wording

test("a sale or a new order above Available is refused with the Sell page's sentence; percent is a share of Available", () => {
  const amount = shares(1);
  // One wallet order holds the 1 AAPL in the wallet: nothing is available there.
  const c = held({ sell: sellCtx({ openOrders: [order(9n, AAPL, shares(1), 1)], quote: { amount, minUsdcOut: usd(350), valueUsdc: usd(357) } }) });
  const said = `Only 0 ${AAPL.symbol} is available. 1 ${AAPL.symbol} is held by your open orders.`;
  refused(buildPlan({ action: "sell", params: { asset: "AAPL", amount: "100", unit: "percent", from: "wallet" } }, c), new RegExp(said.replace(/\./g, "\\.")));
  refused(buildPlan({ action: "sell", params: { asset: "AAPL", amount: "1", unit: "tokens", from: "wallet" } }, c), /cancel my AAPL orders/);
  refused(buildPlan({ action: "limit_sell", params: { asset: "AAPL", amount: "0.5", unit: "tokens", price: "400", from: "wallet" } }, c), /is held by your open orders/);
  // A vault sale is untouched by a wallet order.
  const vp = ok(buildPlan({ action: "sell", params: { asset: "AAPL", amount: "1", unit: "tokens" } }, c));
  assert.ok(!vp.rows.some((r) => r.label === "Open orders"));
  // A vault order of 1 of the 2 AAPL in the vault: "sell all" sells the other 1, and the quote was read for exactly that.
  const v = held({ sell: sellCtx({ openOrders: [order(10n, AAPL, shares(1), 0)], quote: { amount, minUsdcOut: usd(350), valueUsdc: usd(357) } }) });
  const all = ok(buildPlan({ action: "sell", params: { asset: "AAPL", amount: "100", unit: "percent" } }, v));
  assert.equal(all.calls.at(-1)!.args![1], shares(1));
  refused(buildPlan({ action: "sell", params: { asset: "AAPL", amount: "1.5", unit: "tokens" } }, v), new RegExp(`Only 1 ${AAPL.symbol} is available\\. 1 ${AAPL.symbol} is held by your open orders\\.`));
  // A new limit order says what it holds.
  const lim = ok(buildPlan({ action: "limit_sell", params: { asset: "AAPL", amount: "0.5", unit: "tokens", price: "400" } }, v));
  assert.ok(lim.rows.some((r) => r.label === "Held for this order"));
});

test("S-07: a limit sell priced far below the market is capped on its market value and flagged", () => {
  // 2 AAPL at 357 each is about 714 USDG at market. A 1 cent limit would read as 0.02 USDG.
  const c = held({ sell: sellCtx() });
  refused(buildPlan({ action: "limit_sell", params: { asset: "AAPL", amount: "100", unit: "percent", price: "0.01" } }, c), /at most 500/);
  // Under the cap at market value: allowed, and flagged as far below the price now.
  const small = ok(buildPlan({ action: "limit_sell", params: { asset: "AAPL", amount: "0.5", unit: "tokens", price: "100" } }, c));
  assert.ok(small.rows.some((r) => r.label === "Far below the price now"));
  assert.ok(small.usdcValue >= usd(178), "the cap is checked on the market value, not the limit value");
  // No price: refused rather than guessed.
  refused(
    buildPlan({ action: "limit_sell", params: { asset: "AAPL", amount: "0.5", unit: "tokens", price: "100" } }, ctx({ positions: positions({ AAPL: { idle: shares(2), price: undefined } }), sell: sellCtx() })),
    /no price/,
  );
});

test("S-08: under 1 USDG the keeper skips the order, and an unread keeper setting is never shown as on", () => {
  const dust = ok(buildPlan({ action: "limit_sell", params: { asset: "AAPL", amount: "0.001", unit: "tokens", price: "400" } }, held({ sell: sellCtx() })));
  assert.match(dust.rows.find((r) => r.label === "Who fills it")!.value, /Only you, with Fill now/);
  const unknown = ok(buildPlan({ action: "limit_sell", params: { asset: "AAPL", amount: "0.5", unit: "tokens", price: "400" } }, held({ sell: sellCtx({ keeperAllowed: undefined }) })));
  assert.match(unknown.rows.find((r) => r.label === "Who fills it")!.value, /Could not read/);
});
