import { test } from "node:test";
import assert from "node:assert/strict";
import { CASH } from "../network.ts";
import { CARD_TTL_SEC } from "./buildCalls.ts";
import type { Intent } from "./intent.ts";
import { leadIn } from "./leadIn.ts";
import { makeCard, type CardReads } from "./plan.ts";
import { ATTACKER, ctx, ME, positions, shares } from "./test-fixtures.ts";

/** The code-written sentence above a card, and "Refresh numbers" going through the same build path. */

const C = CASH.symbol;
const INTENTS: Intent[] = [
  { action: "buy", params: { asset: "AAPL", usdc: "123.45" } },
  { action: "recurring_buy", params: { asset: "NVDA", usdc: "12.34", every: "weekly", buys: 12 } },
  { action: "cancel_plan", params: { asset: "NVDA" } },
  { action: "sell", params: { asset: "SPY", amount: "37.5", unit: "percent" } },
  { action: "limit_sell", params: { asset: "AAPL", amount: "2.5", unit: "tokens", price: "412.5", expires_days: 30 } },
  { action: "cancel_order", params: { asset: "all" } },
  { action: "withdraw", params: { asset: "SPY", amount: "0.123", unit: "tokens" } },
  { action: "borrow", params: { asset: "AAPL", usdc: "77.7", risk: "low" } },
  { action: "repay", params: { asset: "every_loan", usdc: "0", all: true } },
  { action: "repay", params: { asset: "AAPL", usdc: "41.5", all: false } },
  { action: "gift", params: { recipient_id: "EZ-ABCDEFGH", usdc: "9.99", box: "surprise" } },
  { action: "withdraw", params: { asset: C, amount: "12.5", unit: "usdc" } },
  { action: "earn", params: { usdc: "10.5" } },
  { action: "stop_earning", params: { usdc: "all" } },
  { action: "send", params: { to: { kind: "id", id: "EZ-ABCDEFGH" }, asset: C, amount: "5.5", unit: "usdc", from: "wallet" } },
  { action: "send", params: { to: { kind: "typed_address" }, asset: "NVDA", amount: "0.01", unit: "tokens", from: "vault" } },
];

test("lead-in: one plain sentence per action, from code, with no amounts, IDs or addresses", () => {
  for (const intent of INTENTS) {
    const s = leadIn(intent);
    assert.ok(s.length > 20 && s.length < 200, s);
    for (const v of Object.values(intent.params)) if (typeof v === "string" && /\d/.test(v)) assert.ok(!s.includes(v), `${s} repeats ${v}`);
    assert.doesNotMatch(s, /0x|EZ-/);
    assert.doesNotMatch(s, /USDC|test|mock/i);
    assert.ok(!s.includes(String.fromCharCode(0x2014)), "no em dash");
    // Every card ends with the confirm line.
    assert.match(s, /Nothing happens until you confirm in your wallet\.$/);
    if (intent.action === "send") assert.match(s, /cannot be undone/);
  }
  assert.match(leadIn(INTENTS[0]), /^Here is a card to buy Apple\./);
  assert.match(leadIn(INTENTS[3]), /^Here is a card to sell S&P 500 ETF \(SPDR\) now\./);
  assert.match(leadIn(INTENTS[4]), /^Here is a card for a limit sell order on Apple: it sells only once the price reaches yours\./);
  assert.match(leadIn(INTENTS[5]), /^Here is a card to cancel your open sell orders\./);
  assert.match(leadIn(INTENTS[7]), /at Low risk/);
  assert.match(leadIn(INTENTS[8]), /repay your loans/);
  assert.match(leadIn(INTENTS[11]), new RegExp(`^Here is a card to take ${C} out of your vault`));
  assert.match(leadIn(INTENTS[12]), new RegExp(`idle ${C} to work`));
  assert.match(leadIn(INTENTS[14]), new RegExp(`^Here is a card to send ${C} to someone else`));
});

const p = (over: Partial<ReturnType<typeof ctx>> = {}) => {
  const c = ctx(over);
  return { vault: c.vault, predictedVault: c.predictedVault, positions: c.positions, borrowCapBps: c.borrowCapBps, walletUsdc: c.walletUsdc, routerAllowance: c.routerAllowance };
};
const reads = (over: Partial<CardReads> = {}): CardReads => ({ quotes: { oracleOut: shares(0.3), poolFee: 3000 }, toVault: 0n, vaultUsdcAllowance: 0n, ...over });

test("refresh: the same intent rebuilt later gets a fresh expiry and the same calls, receiver is still the wallet", () => {
  const intent = INTENTS[0];
  const t = 1_800_000_000;
  const first = makeCard(intent, p(), ME, reads(), t);
  const again = makeCard(intent, p(), ME, reads(), t + 300);
  assert.ok(first.ok && again.ok);
  if (!first.ok || !again.ok) return;
  assert.equal(first.expiresAt, t + CARD_TTL_SEC);
  assert.equal(again.expiresAt, t + 300 + CARD_TTL_SEC);
  assert.equal(again.receiver, ME);
  assert.deepEqual(again.calls.map((c) => [c.address, c.functionName]), first.calls.map((c) => [c.address, c.functionName]));
});

test("refresh keeps buildPlan's limits: the 500 USDG cap still refuses, a sell without fresh reads is refused, the wallet stays the receiver", () => {
  // Over the cap: a 52-buy plan of 10 USDG (520 in total) is refused on the first build and on refresh.
  const plan: Intent = { action: "recurring_buy", params: { asset: "NVDA", usdc: "10", every: "weekly", buys: 52 } };
  for (const now of [1_800_000_000, 1_800_000_500]) {
    const r = makeCard(plan, p(), ME, reads(), now);
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.reason, new RegExp(`at most 500 ${C}`));
  }
  // A sell is refused on every build that has no fresh selling reads (the card never reuses old numbers).
  const rich = p({ positions: positions({ AAPL: { idle: shares(2) } }) });
  const sell: Intent = { action: "sell", params: { asset: "AAPL", amount: "50", unit: "percent" } };
  for (const now of [1_800_000_000, 1_800_000_500]) {
    const r = makeCard(sell, rich, ME, reads(), now);
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.reason, /Could not read your selling settings/);
  }
  // Fresh reads refuse on refresh what passed before (numbers really are re-read): no oracle price now.
  const buy: Intent = { action: "buy", params: { asset: "AAPL", usdc: "20" } };
  assert.equal(makeCard(buy, p(), ME, reads(), 1_800_000_000).ok, true);
  const stale = makeCard(buy, p(), ME, reads({ quotes: {} }), 1_800_000_200);
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.match(stale.reason, /no oracle price/);
  // And a refreshed withdraw still pays only the connected wallet, never another address.
  const small = makeCard({ action: "withdraw", params: { asset: "AAPL", amount: "50", unit: "percent" } }, rich, ME, reads(), 1_800_000_900);
  assert.ok(small.ok);
  if (small.ok) assert.ok(!JSON.stringify(small.calls, (_, v) => (typeof v === "bigint" ? v.toString() : v)).toLowerCase().includes(ATTACKER.slice(2).toLowerCase()));
});

test("lead-in: lock and unlock cards get their own sentence, with no amount from the intent", () => {
  const lock = leadIn({ action: "lock", params: { asset: "AAPL", amount: "50", unit: "percent" } } as Intent);
  const unlock = leadIn({ action: "unlock", params: { asset: "AAPL", amount: "50", unit: "percent" } } as Intent);
  assert.match(lock, /lock Apple in your vault as collateral/);
  assert.match(unlock, /unlock Apple in your vault/);
  for (const s of [lock, unlock]) assert.doesNotMatch(s, /50/);
});
