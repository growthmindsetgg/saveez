import { test } from "node:test";
import assert from "node:assert/strict";
import { vaultAbi } from "../abis.ts";
import { MAX_BUY_SLIPPAGE_BPS, approvalIfNeeded, investCall, oneTimeBuyApproval, planSetupCalls, plansOf, raiseCapCall, repayCalls, withdrawCall } from "../actions.ts";
import { splitRebalance, splitRepay } from "../basket.ts";
import { vaultBatch } from "../batch.ts";
import { basketOf, borrowPartCalls, planBorrow, rebalanceCalls, repayAllPlan, repayAndUnlockCalls, type BorrowPos } from "../borrow-legs.ts";
import { ADDR, ASSETS, MAX_UINT, SELL_ROUTER, type Address } from "../contracts.ts";
import { amountProblem } from "../format.ts";
import { CASH } from "../network.ts";
import { minOutAfterPoolFee } from "../pool-fee.ts";
import { DEFAULT_SELL_SLIPPAGE_BPS, cancelOrdersCalls, expiresAtFor, limitOrderCalls, limitUsdcOut, marketSellCalls, type OpenOrder } from "../sell.ts";
import { DEFAULT_SLOT, nextSlot } from "../slots.ts";
import { allowanceKey, classifyCalls, toRaw } from "../tx-eligibility.ts";
import { withdrawLimit } from "../withdraw-limit.ts";
import { SYSTEM, runChat, type ChatTurn, type CreateFn, type ReadHandlers } from "./agent.ts";
import type { Plan, PositionLike, RecipientInfo, SellContext } from "./buildCalls.ts";
import { completeDraft, parseCommand } from "./commands.ts";
import { EXIT_ACTIONS, geoBlocksAction, parseIntent, type Intent } from "./intent.ts";
import { makeCard, type CardReads, type PortfolioForCard } from "./plan.ts";
import { EXPLANATIONS } from "./tools.ts";
import { ME, VAULT, addressArgs, positions, shares, usd } from "./test-fixtures.ts";

/**
 * End-to-end harness for the chat assistant, with a STUBBED model (no network, no API key, no cost).
 *
 * Each flow runs the real pipeline from the model's raw tool call to the unsigned calls the person signs:
 *
 *   fake model tool_use  ->  runChat (agent.ts: schema, normalisation, recipient rule)
 *   -> the route's JSON  ->  parseIntent (the browser's own re-check)
 *   -> geoBlocksAction (the route's country rule: exits are never gated)
 *   -> makeCard (plan.ts, the one path usePlan uses) with the chain reads usePlan would pass
 *   -> the Plan's calls.
 *
 * The calls are then compared, call for call, with what the Sell page (lib/sell.ts), the Borrow page
 * (lib/borrow-legs.ts, components/collateral-basket.tsx) and the Invest page (lib/actions.ts) build from the
 * same inputs: same amounts, same minimums (pool fee included), same caps, same receivers.
 */

const C = CASH.symbol;
const A = (s: string) => ASSETS.find((a) => a.symbol === s)!;
const NVDA = A("NVDA");
const AAPL = A("AAPL");
const NOW = 1_800_000_000;
const EM_DASH = /—/;

// ---- the stubbed model ---------------------------------------------------------------------------

type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: unknown };
const msg = (content: Block[]) =>
  ({
    id: "msg_stub",
    type: "message",
    role: "assistant",
    model: "stub",
    content,
    stop_reason: content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn",
    usage: { input_tokens: 1, output_tokens: 1 },
  }) as unknown as Awaited<ReturnType<CreateFn>>;
let seq = 0;
const toolUse = (name: string, input: unknown): Block => ({ type: "tool_use", id: `toolu_stub_${++seq}`, name, input });

/** A model that answers each step with the next scripted reply (the last one repeats). */
function stub(...replies: Block[][]) {
  const sent: Parameters<CreateFn>[0][] = [];
  const create: CreateFn = async (params) => {
    sent.push(structuredClone(params));
    return msg(replies[Math.min(sent.length - 1, replies.length - 1)]);
  };
  return { create, sent };
}

const read: ReadHandlers = {
  portfolio: async () => "Wallet USDG: 1,000.00.",
  loan: async () => "No loan.",
  prices: async () => "NVDA: $190.00",
  weekly: async () => ({ text: "No report.", notes: [] }),
  explain: (t) => EXPLANATIONS[t],
};

/** One chat turn through the real loop, then the route's JSON, then the browser's parseIntent. */
async function turn(userText: string, ...replies: Block[][]) {
  const m = stub(...replies);
  const history: ChatTurn[] = [{ role: "user", text: userText }];
  const result = await runChat({ history, create: m.create, read, now: () => 0 });
  const wire = JSON.parse(JSON.stringify({ text: result.text, intent: result.intent ?? null }));
  const intent = wire.intent === null ? undefined : parseIntent(wire.intent);
  if (intent && !intent.ok) assert.fail(`the browser refused what the server accepted: ${intent.error}`);
  return { result, text: wire.text as string, intent: intent?.ok ? intent.intent : undefined, sent: m.sent };
}

/** The model asks for one action, in its own loose formatting. */
const ask = (name: string, input: unknown) => [toolUse(name, input)];

// ---- the person's chain state (what usePortfolio and usePlan would read) -------------------------

function portfolio(over: Record<string, Partial<PositionLike>> = {}, extra: Partial<PortfolioForCard> = {}): PortfolioForCard {
  return {
    vault: VAULT,
    predictedVault: VAULT,
    positions: positions(over),
    borrowCapBps: 5000n,
    walletUsdc: usd(1000),
    routerAllowance: 0n,
    vaultUsdc: usd(40),
    ...extra,
  };
}

const reads = (over: Partial<CardReads> = {}): CardReads => ({ quotes: {}, toVault: 0n, vaultUsdcAllowance: 0n, balancesKnown: true, ...over });

/** A loan book: NVDA and SPY locked with loans (NVDA the weaker), AAPL free in the vault. */
const loans = {
  NVDA: { idle: shares(1), collateral: shares(2), debt: usd(100), fee: usd(0.05) },
  SPY: { collateral: shares(1), debt: usd(100), fee: usd(0.02) },
  AAPL: { idle: shares(3), wallet: shares(1) },
};

const order = (id: bigint, a = AAPL, amount = shares(1), source = 1, limitPrice = 400_000_000n): OpenOrder => ({
  id,
  owner: ME,
  expiresAt: 0,
  maxSlippageBps: 100,
  source,
  proceedsTo: source,
  status: 1,
  stock: a.token,
  createdAt: NOW - 1000,
  amount,
  limitPrice,
});

function card(intent: Intent | undefined, p: PortfolioForCard, r: CardReads): Plan {
  assert.ok(intent, "the chat produced no intent");
  const built = makeCard(intent, p, ME, r, NOW);
  assert.equal(built.ok, true, built.ok ? "" : (built as { reason: string }).reason);
  return built as Plan;
}

function refusal(intent: Intent | undefined, p: PortfolioForCard, r: CardReads): string {
  assert.ok(intent, "the chat produced no intent");
  const built = makeCard(intent, p, ME, r, NOW);
  assert.equal(built.ok, false, "expected the card to be refused");
  return (built as { reason: string }).reason;
}

/** Calls compared by what gets signed: target, function and arguments (labels are display only). */
const signed = (calls: readonly { address: string; functionName: string; args?: readonly unknown[] }[]) =>
  calls.map((c) => ({ to: c.address.toLowerCase(), fn: c.functionName, args: c.args ?? [] }));

/** Every string a person reads on a card. */
const copyOf = (p: Plan) => [p.title, p.headline, p.fee, p.receiverLabel, p.doneMessage, ...p.notes, ...p.rows.flatMap((r) => [r.label, r.value]), ...p.calls.map((c) => c.label)];

/** The card pays only the connected wallet, its own vault, SaveEZ contracts or the one resolved recipient. */
function assertOnlyOwn(p: Plan, extra: string[] = []) {
  const allowed = new Set([ME, VAULT, ADDR.cash, ADDR.router, ADDR.factory, SELL_ROUTER ?? ME, ...ASSETS.map((a) => a.token), ...extra].map((x) => x.toLowerCase()));
  for (const c of p.calls) for (const a of addressArgs(c.args)) assert.ok(allowed.has(a), `unexpected address ${a} in ${c.label}`);
  assert.equal(p.receiver, ME);
}

/** Exits are never refused by the country rule; everything else is. */
function assertGeo(action: Intent["action"]) {
  const exit = ["withdraw", "repay", "unlock", "stop_earning", "cancel_plan", "sell", "limit_sell", "cancel_order"].includes(action);
  assert.equal(EXIT_ACTIONS.has(action), exit, `${action} exit flag`);
  assert.equal(geoBlocksAction(action), !exit, `${action} is ${exit ? "an exit and must never be gated" : "gated in blocked countries"}`);
}

/**
 * The browser's own jurisdiction gate (lib/tx-eligibility.ts, run by useTx right before the wallet opens)
 * classifies the card's calls by selector: an exit card must contain no "entry" call, or a person in a
 * blocked country (or without the attestation) could not get out; every other card needs the gate.
 */
function assertGate(p: Plan, allowances: [string, string, bigint][] = []) {
  const map = new Map(allowances.map(([t, s, v]) => [allowanceKey(t, s), v]));
  const kinds = classifyCalls(p.calls.map(toRaw), { account: ME, allowances: map });
  const entry = kinds.filter((k) => k.kind === "entry");
  if (EXIT_ACTIONS.has(p.action)) assert.deepEqual(entry.map((k) => `${k.fn}: ${k.why}`), [], `${p.action} is an exit and must never be gated`);
  else assert.ok(entry.length > 0, `${p.action} must pass the attestation and country gate`);
}

function common(p: Plan, allowances: [string, string, bigint][] = []) {
  assertOnlyOwn(p);
  assertGeo(p.action);
  assertGate(p, allowances);
  for (const s of copyOf(p)) assert.ok(!EM_DASH.test(s), `em dash in card copy: ${s}`);
  assert.ok(!copyOf(p).some((s) => /\bUSDC\b/.test(s)), "card copy says USDC");
}

// ---- 1. buy once ---------------------------------------------------------------------------------

test("e2e buy once: '$25 of nvda' -> SipRouter.invest with the Invest page's approval and the pool-fee minimum", async () => {
  const { intent } = await turn("buy $25 of nvidia", ask("buy", { asset: "nvda", usdc: "$25 USDG" }));
  assert.deepEqual(intent, { action: "buy", params: { asset: "NVDA", usdc: "25" } });
  const quote = shares(0.13);
  const p = card(intent, portfolio(), reads({ quotes: { oracleOut: quote, poolFee: 3000 } }));
  const min = minOutAfterPoolFee(quote, 3000, MAX_BUY_SLIPPAGE_BPS);
  assert.equal(min, (quote * 997_000n) / 1_000_000n - ((quote * 997_000n) / 1_000_000n) * 100n / 10_000n, "1% below the oracle quote after the 0.3% pool fee");
  const expected = [...oneTimeBuyApproval(usd(25), plansOf(positions()), 0n, "x"), investCall(NVDA, usd(25), min)];
  assert.deepEqual(signed(p.calls), signed(expected));
  assert.equal(p.usdcValue, usd(25));
  common(p);
});

// ---- 2. recurring plan ---------------------------------------------------------------------------

test("e2e recurring plan: weekly, 10 buys -> the shared planSetupCalls (exact approval, 1% slippage, buy count)", async () => {
  const { intent } = await turn("put 20 into AAPL every week, 10 times", ask("recurring_buy", { asset: "AAPL", usdc: "20", every: "weekly", buys: 10 }));
  const p = card(intent, portfolio(), reads());
  const first = nextSlot(DEFAULT_SLOT.day, DEFAULT_SLOT.time, NOW);
  const setup = planSetupCalls([{ asset: AAPL, usdcPerBuy: usd(20), intervalSeconds: 7 * 86400, buys: 10, firstBuyAt: first }], plansOf(positions()), 0n);
  assert.deepEqual(signed(p.calls), signed(setup.calls));
  assert.equal(p.usdcValue, usd(200), "the whole plan counts against the card cap");
  common(p);
  // Over the 500 USDG card cap as a whole plan: refused.
  const big = await turn("100 a week into AAPL, 6 times", ask("recurring_buy", { asset: "AAPL", usdc: "100", every: "weekly", buys: 6 }));
  assert.match(refusal(big.intent, portfolio(), reads()), /at most 500/);
});

// ---- 3. sell at market ---------------------------------------------------------------------------

test("e2e sell at market: 'sell half my AAPL' -> the Sell page's marketSellCalls with PriceGuard's minimum (pool fee inside)", async () => {
  const { intent } = await turn("sell half my AAPL", ask("sell", { asset: "aapl", amount: "50", unit: "percent" }));
  assert.deepEqual(intent, { action: "sell", params: { asset: "AAPL", amount: "50", unit: "percent" } });
  const amount = shares(1.5); // half of the 3 free in the vault, never the wallet's
  const minUsdcOut = usd(527.1); // PriceGuard.minUsdcOut(token, amount, 100): oracle value - pool fee - 1%
  const sell: SellContext = { vaultSellOn: false, walletAllowances: {}, openOrders: [], keeperAllowed: true, quote: { amount, minUsdcOut, valueUsdc: usd(535.5) } };
  // 535.50 USDG is over the 500 card cap? No: sells are capped too. Use a smaller position for the cap test below.
  const p0 = makeCard(intent!, portfolio(loans), ME, reads({ sell }), NOW);
  assert.equal(p0.ok, false, "a sale worth 535.50 USDG is over one chat card");
  assert.match((p0 as { reason: string }).reason, /at most 500/);

  const small = { ...loans, AAPL: { idle: shares(2), wallet: shares(1) } };
  const amt = shares(1);
  const s2: SellContext = { ...sell, quote: { amount: amt, minUsdcOut: usd(351.4), valueUsdc: usd(357) } };
  const p = card(intent, portfolio(small), reads({ sell: s2 }));
  const expected = marketSellCalls(
    { asset: AAPL, amount: amt, slippageBps: DEFAULT_SELL_SLIPPAGE_BPS, minUsdcOut: usd(351.4), source: "vault", proceedsTo: "vault" },
    { source: "vault", vault: VAULT, vaultSellOn: false, walletAllowance: 0n, openOrders: [] },
  );
  assert.deepEqual(signed(p.calls), signed(expected));
  assert.deepEqual(p.calls.map((c) => c.functionName), ["setSellRouter", "sell"], "switch selling on (the deployed router only), then sell");
  assert.deepEqual(p.calls[0].args, [SELL_ROUTER, true]);
  common(p);

  // Market closed (PriceGuard refuses), or the network did not answer: no card, and never a guessed minimum.
  assert.match(refusal(intent, portfolio(small), reads({ sell: { ...s2, quote: { amount: amt } } })), /limit sell order instead/);
  assert.match(refusal(intent, portfolio(small), reads({ sell: { ...s2, quote: { amount: amt, readFailed: true } } })), /Could not read the price/);
  assert.match(refusal(intent, portfolio(small), reads({ sell: undefined })), /Could not read your selling settings/);
});

// ---- 4. limit sell -------------------------------------------------------------------------------

test("e2e limit sell: '1 AAPL at 400, 30 days, from my wallet' -> limitOrderCalls with the exact wallet approval", async () => {
  const { intent } = await turn("limit sell 1 AAPL at 400 from my wallet for 30 days", ask("limit_sell", { asset: "AAPL", amount: "1", unit: "tokens", price: "400", from: "wallet", expires_days: 30 }));
  const open = [order(7n, AAPL, shares(0.25), 1)];
  const sell: SellContext = { vaultSellOn: true, walletAllowances: { [AAPL.token.toLowerCase()]: 0n }, openOrders: open, keeperAllowed: true };
  const p = card(intent, portfolio({ AAPL: { idle: shares(1), wallet: shares(2) } }), reads({ sell }));
  const expected = limitOrderCalls(
    { asset: AAPL, amount: shares(1), limitPrice: usd(400), slippageBps: DEFAULT_SELL_SLIPPAGE_BPS, expiresAt: expiresAtFor(30, NOW), source: "wallet", proceedsTo: "wallet" },
    { source: "wallet", vault: VAULT, vaultSellOn: true, walletAllowance: 0n, openOrders: open },
  );
  assert.deepEqual(signed(p.calls), signed(expected));
  assert.deepEqual(p.calls[0].args, [SELL_ROUTER, shares(1.25)], "approval covers this order and the other open wallet order");
  assert.ok(p.rows.some((r) => r.value.includes("400.00 USDG")), "at least amount x price shown");
  assert.equal(limitUsdcOut(shares(1), usd(400)), usd(400));
  common(p);
});

// ---- 5. cancel order -----------------------------------------------------------------------------

test("e2e cancel orders: 'cancel all my orders' -> cancelOrders then lower the wallet approval, even with balances unread", async () => {
  const { intent } = await turn("cancel all my sell orders", ask("cancel_order", { asset: "all" }));
  const open = [order(1n, AAPL, shares(1), 1), order(2n, NVDA, shares(1), 0)];
  const allowance = { [AAPL.token.toLowerCase()]: shares(1) };
  const sell: SellContext = { vaultSellOn: true, walletAllowances: allowance, openOrders: open, keeperAllowed: true };
  // An exit: built even when the balances could not be read (audit C-03).
  const p = card(intent, portfolio(), reads({ sell, balancesKnown: false }));
  const expected = cancelOrdersCalls([1n, 2n], open, (t: Address) => allowance[t.toLowerCase()]);
  assert.deepEqual(signed(p.calls), signed(expected));
  assert.deepEqual(p.calls.map((c) => c.functionName), ["cancelOrders", "approve"]);
  common(p, [[AAPL.token, SELL_ROUTER!, shares(1)]]);
});

// ---- 6. borrow across all collateral ------------------------------------------------------------

test("e2e borrow across all collateral: one amount split by the Borrow page's planBorrow into one vault batch", async () => {
  const { intent } = await turn("borrow 100 against everything I have locked", ask("borrow", { asset: "all_collateral", usdc: "100", risk: "mid" }));
  const pf = portfolio({ NVDA: { collateral: shares(2), debt: usd(40) }, SPY: { collateral: shares(1) } });
  const p = card(intent, pf, reads({ oraclePaused: {} }));
  const b = basketOf(pf.positions as BorrowPos[], NOW);
  const plan = planBorrow(b, usd(100), 5000n, { risk: "mid", lock: false });
  assert.ok(plan.ok);
  assert.ok(plan.parts.filter((x) => x > 0n).length === 2, "both markets take a part");
  assert.equal(plan.parts.reduce((s, x) => s + x, 0n), usd(100), "parts add up exactly");
  const expected = vaultBatch(VAULT, borrowPartCalls(VAULT, b.positions, plan.parts, ME), "x");
  assert.deepEqual(signed(p.calls), signed(expected));
  assert.equal(p.calls.length, 1, "one signature");
  assert.ok((p.health?.after ?? 0) >= 2, "Mid keeps every loan at health 2.00 or more");
  common(p);

  // High at 65% raises the vault cap in the same batch, as the Borrow page does.
  const hi = await turn("borrow 450 high risk", ask("borrow", { asset: "all_collateral", usdc: "450", risk: "high" }));
  const ph = card(hi.intent, portfolio({ NVDA: { collateral: shares(2) }, SPY: { collateral: shares(1) } }), reads({ oraclePaused: {} }));
  const bh = basketOf(portfolio({ NVDA: { collateral: shares(2) }, SPY: { collateral: shares(1) } }).positions as BorrowPos[], NOW);
  const planH = planBorrow(bh, usd(450), 5000n, { risk: "high", lock: false });
  assert.ok(planH.ok && planH.raiseCap);
  assert.deepEqual(signed(ph.calls), signed(vaultBatch(VAULT, [raiseCapCall(VAULT), ...borrowPartCalls(VAULT, bh.positions, planH.parts, ME)], "x")));

  // A market whose price the issuer paused is left out; that stock alone is refused; repay still works (below).
  const paused = card(intent, pf, reads({ oraclePaused: { [NVDA.token.toLowerCase()]: true } }));
  const bp = basketOf(pf.positions.map((x) => (x.asset.symbol === "NVDA" ? { ...x, oraclePaused: true } : x)) as BorrowPos[], NOW);
  const planP = planBorrow(bp, usd(100), 5000n, { risk: "mid", lock: false });
  assert.ok(planP.ok);
  assert.equal(planP.parts[bp.positions.findIndex((x) => x.asset.symbol === "NVDA")], 0n, "no NVDA leg while its price is paused");
  assert.deepEqual(signed(paused.calls), signed(vaultBatch(VAULT, borrowPartCalls(VAULT, bp.positions, planP.parts, ME), "x")));

  // Over one card: refused by the schema already (the model cannot get a 501 USDG card).
  const over = await turn("borrow 600", ask("borrow", { asset: "all_collateral", usdc: "600", risk: "mid" }), [{ type: "text", text: "That is over the card limit." }]);
  assert.equal(over.intent, undefined);
});

// ---- 7. repay -------------------------------------------------------------------------------------

test("e2e repay: part of every loan, riskiest first counting each fee; an exit even with every price paused", async () => {
  const { intent } = await turn("repay 30 across my loans", ask("repay", { asset: "every_loan", usdc: "30", all: false }));
  const pf = portfolio(loans);
  // Every price paused: repay never needs one.
  const allPaused = Object.fromEntries(ASSETS.filter((a) => a.borrowable).map((a) => [a.token.toLowerCase(), true]));
  const p = card(intent, pf, reads({ oraclePaused: allPaused }));
  const b = basketOf(pf.positions as BorrowPos[], NOW);
  const split = splitRepay(usd(30), b.legs, 5000n);
  const expected = vaultBatch(VAULT, [...approvalIfNeeded(ADDR.cash, VAULT, usd(30), 0n, "x"), ...repayCalls(VAULT, b.positions.map((x, i) => ({ asset: x.asset, usdc: split[i] })), false)], "x");
  assert.deepEqual(signed(p.calls), signed(expected));
  const nvdaPart = split[b.positions.findIndex((x) => x.asset.symbol === "NVDA")];
  const spyPart = split[b.positions.findIndex((x) => x.asset.symbol === "SPY")];
  assert.ok(nvdaPart > spyPart, "the weaker NVDA loan is paid down first");
  common(p);
});

test("e2e repay all: approves what the Borrow page approves, also when a fee could not be read", async () => {
  const { intent } = await turn("repay all my loans", ask("repay", { asset: "every_loan", usdc: "0", all: true }));
  const pf = portfolio(loans);
  const p = card(intent, pf, reads());
  const b = basketOf(pf.positions as BorrowPos[], NOW);
  const rp = repayAllPlan(b.positions, NOW);
  const parts = b.positions.map((x) => ({ asset: x.asset, usdc: x.debt > 0n ? x.debt + (x.fee ?? 0n) : 0n }));
  assert.deepEqual(signed(p.calls), signed(vaultBatch(VAULT, [...approvalIfNeeded(ADDR.cash, VAULT, rp.approve, 0n, "x"), ...repayCalls(VAULT, parts, true)], "x")));
  assert.equal(p.calls[0].args?.[1], rp.approve);
  common(p);

  // The SaveEZ fee read failed (usePortfolio feeKnown false, fee shows 0). The approval must still cover a safe
  // upper bound, or EmployeeVault.repay(MAX) pulls debt + fee and the batch reverts.
  const unknownFee = portfolio({ ...loans, NVDA: { ...loans.NVDA, fee: 0n, feeKnown: false } as Partial<PositionLike> });
  const pu = card(intent, unknownFee, reads());
  const rpu = repayAllPlan(basketOf(unknownFee.positions as BorrowPos[], NOW).positions, NOW);
  assert.ok(rpu.feeUnknown.includes("NVDA"));
  assert.equal(pu.calls[0].functionName, "approve");
  assert.equal(pu.calls[0].args?.[1], rpu.approve, "same approval as the Borrow page's Repay all (repayAllPlan)");
  assert.ok(copyOf(pu).some((s) => /could not be read/i.test(s)), "the card says the fee is unknown instead of showing 0");
  common(pu);
});

test("e2e repay is not capped: an 800 USDG loan comes back on one card", async () => {
  const { intent } = await turn("repay my NVDA loan", ask("repay", { asset: "NVDA", usdc: "0", all: true }));
  const p = card(intent, portfolio({ NVDA: { collateral: shares(20), debt: usd(800) } }, { walletUsdc: usd(1000) }), reads());
  assert.ok(p.usdcValue >= usd(800));
  assert.deepEqual(p.calls.at(-1)?.args, [NVDA.token, MAX_UINT]);
});

// ---- 8. lock --------------------------------------------------------------------------------------

test("e2e lock: half the free NVDA plus 1 AAPL in one vault batch, free vault stock only", async () => {
  const { intent } = await turn("lock half my nvda and 1 aapl", ask("lock", { asset: "NVDA", amount: "50", unit: "percent", more: [{ asset: "aapl", amount: "1", unit: "tokens" }] }));
  const p = card(intent, portfolio(loans), reads({ oraclePaused: {} }));
  const expected = vaultBatch(
    VAULT,
    [
      { label: "", address: VAULT, abi: vaultAbi, functionName: "addCollateral", args: [NVDA.token, shares(0.5)] },
      { label: "", address: VAULT, abi: vaultAbi, functionName: "addCollateral", args: [AAPL.token, shares(1)] },
    ],
    "x",
  );
  assert.equal(p.calls.length, 1);
  assert.equal(p.calls[0].functionName, "multicall");
  assert.deepEqual(p.calls[0].args, expected[0].args);
  common(p);
});

// ---- 9. rebalance --------------------------------------------------------------------------------

test("e2e rebalance: borrow on the strong loan to my wallet, repay the weak one, one batch, gated like a borrow", async () => {
  const { intent } = await turn("make my weakest loan safer", ask("rebalance", {}));
  const pf = portfolio({ NVDA: { collateral: shares(2), debt: usd(170), fee: usd(0.1) }, SPY: { collateral: shares(2), debt: usd(50) } });
  const p = card(intent, pf, reads({ oraclePaused: {}, vaultUsdcAllowance: 0n }));
  const b = basketOf(pf.positions as BorrowPos[], NOW);
  const r = splitRebalance(b.legs, 5000n);
  assert.ok(r);
  assert.equal(b.positions[r.from].asset.symbol, "NVDA");
  const expected = vaultBatch(VAULT, rebalanceCalls(VAULT, b.positions, r.from, r.x, r.to, ME, 0n), "x");
  assert.deepEqual(signed(p.calls), signed(expected));
  assert.equal(geoBlocksAction("rebalance"), true, "contains a borrow: not an exit");
  common(p);
  // A loan whose price is paused cannot be moved.
  assert.match(refusal(intent, pf, reads({ oraclePaused: { [NVDA.token.toLowerCase()]: true } })), /every loan's price/);
});

// ---- 10. withdraw / unlock ------------------------------------------------------------------------

test("e2e withdraw: free AAPL to my wallet (not capped); unlock follows the vault cap formula", async () => {
  const { intent } = await turn("withdraw 2 AAPL", ask("withdraw", { asset: "AAPL", amount: "2", unit: "tokens" }));
  const p = card(intent, portfolio(loans), reads());
  assert.deepEqual(signed(p.calls), signed([withdrawCall(VAULT, AAPL, shares(2), ME)]));
  common(p);

  const un = await turn("unlock all my NVDA", ask("unlock", { asset: "NVDA", amount: "100", unit: "percent" }));
  const pos = portfolio(loans).positions.find((x) => x.asset.symbol === "NVDA")!;
  const lim = withdrawLimit({ idle: 0n, collateral: pos.collateral, debt: pos.debt, fee: pos.fee, maxDebt: (pos.collateral * pos.price! * NVDA.lltv) / 10n ** 18n / 10n ** 20n, capBps: 5000n });
  assert.match(refusal(un.intent, portfolio(loans), reads()), /can unlock up to/);
  const part = await turn("unlock a little NVDA", ask("unlock", { asset: "NVDA", amount: "0.01", unit: "tokens" }));
  const pu = card(part.intent, portfolio(loans), reads());
  assert.ok(lim.unlockable >= shares(0.01));
  assert.deepEqual(pu.calls[0].args, [NVDA.token, shares(0.01)]);
  common(pu);
});

test("e2e withdraw with a loan open: free stock plus the page's unlockable amount; a refused price gives the page's repay-and-unlock card", async () => {
  // Limit read: the chat offers what the Borrow page's withdrawLimit offers.
  const book = { NVDA: { idle: shares(1), collateral: shares(2), debt: usd(100), fee: usd(0.05), maxDebt: usd(1000) } };
  const pf = portfolio(book);
  const pos = pf.positions.find((x) => x.asset.symbol === "NVDA")!;
  const lim = withdrawLimit({ idle: pos.idle, collateral: pos.collateral, debt: pos.debt, fee: pos.fee, maxDebt: pos.maxDebt, capBps: 5000n });
  assert.ok(lim.withdrawable > pos.idle);
  const w = await turn("withdraw all my NVDA", ask("withdraw", { asset: "NVDA", amount: "100", unit: "percent" }));
  const pw = card(w.intent, pf, reads());
  assert.deepEqual(signed(pw.calls), signed([withdrawCall(VAULT, NVDA, lim.withdrawable, ME)]));
  common(pw);

  // Price refused (limit read as 0): the same ask, for more than is free, is the Borrow page's repay-and-unlock batch.
  const refused = portfolio({ NVDA: { ...book.NVDA, maxDebt: 0n } });
  const wu = await turn("take out 2 NVDA", ask("withdraw", { asset: "NVDA", amount: "2", unit: "tokens" }));
  const un = await turn("unlock my NVDA", ask("unlock", { asset: "NVDA", amount: "100", unit: "percent" }));
  const bp = basketOf(refused.positions as BorrowPos[], NOW).positions.find((x) => x.asset.symbol === "NVDA")!;
  const page = repayAndUnlockCalls(VAULT, bp, NOW);
  // The page: an approval first (allowance too small), then the vault batch.
  const expected = vaultBatch(VAULT, [...approvalIfNeeded(ADDR.cash, VAULT, page.approve, 0n, "x"), ...page.calls], "x");
  for (const t of [wu, un]) {
    const p = card(t.intent, refused, reads());
    assert.deepEqual(signed(p.calls), signed(expected));
    assert.equal(p.calls[0].args?.[1], page.approve);
    // An exit by the browser's own jurisdiction gate, with and without the allowance in place.
    for (const allowance of [0n, page.approve]) assertGate(p, [[ADDR.cash, VAULT, allowance]]);
    common(p, [[ADDR.cash, VAULT, 0n]]);
    assert.ok(p.rows.some((r) => /You unlock/.test(r.label)));
  }
  // Allowance already enough: the same batch without an approval step, still an exit.
  const enough = card(wu.intent, refused, reads({ vaultUsdcAllowance: page.approve }));
  assert.deepEqual(signed(enough.calls), signed(vaultBatch(VAULT, page.calls, "x")));
  assertGate(enough);
  // A wallet too poor to close the loan is told so, never given a batch that would revert.
  assert.match(refusal(wu.intent, { ...refused, walletUsdc: usd(1) }, reads()), /Not enough USDG in your wallet/);
});

// ---- 11. earn ------------------------------------------------------------------------------------

test("e2e earn: vault cash first, exact approval of the rest; stop earning reads must have come back", async () => {
  const YIELD = "0x4444444444444444444444444444444444444444" as Address;
  const { intent } = await turn("earn interest on 100", ask("earn", { usdc: "100" }));
  const p = card(intent, portfolio(), reads({ yieldAdapter: YIELD }));
  assert.deepEqual(p.calls.map((c) => c.functionName), ["approve", "earn"]);
  assert.deepEqual(p.calls[0].args, [VAULT, usd(60)], "40 USDG idle in the vault goes first");
  common(p);

  const stop = await turn("stop earning, all of it", ask("stop_earning", { usdc: "all" }));
  // The earning reads failed (usePlan leaves `earning` undefined): never claim there is nothing earning.
  const why = refusal(stop.intent, portfolio(), reads({ yieldAdapter: YIELD }));
  assert.match(why, /Could not read/);
  assert.match(refusal(stop.intent, portfolio(), reads({ yieldAdapter: YIELD, earning: { balance: 0n, principal: 0n, feeOwed: 0n } })), /nothing earning/);
  const back = card(stop.intent, portfolio(), reads({ yieldAdapter: YIELD, earning: { balance: usd(1200), principal: usd(1190), feeOwed: usd(0.5) } }));
  assert.deepEqual(back.calls[0].args, [MAX_UINT, ME], "not capped: 1,200 USDG comes back on one card");
  common(back);
  // The yield adapter read failed: say so, rather than "not available on this network".
  assert.match(refusal(intent, portfolio(), reads()), /Could not check/);
});

// ---- 12. gift ------------------------------------------------------------------------------------

test("e2e gift: only to the ID the person typed; GiftBox calls to the one resolved recipient", async () => {
  const FRIEND = "0x5555555555555555555555555555555555555555" as Address;
  const { intent } = await turn("gift 10 USDG of NVDA to EZ-7KQ2M9XA", ask("gift", { recipient_id: "EZ-7KQ2M9XA", usdc: "10", box: "one_stock", asset: "NVDA" }));
  const recipient: RecipientInfo = { ok: true, typed: false, wallet: FRIEND, uid: "EZ-7KQ2M9XA", username: "maria" };
  const p = card(intent, portfolio(), reads({ recipient, gift: { allowance: 0n } }));
  assert.equal(p.destination.kind, "recipient");
  assert.equal(p.destination.address, FRIEND);
  assertOnlyOwn(p, [FRIEND, ...(p.calls.map((c) => c.address))]);
  assert.equal(geoBlocksAction("gift"), true);
  assertGate(p);
  // A recipient the person did not type is never accepted, whatever the model says.
  const fished = await turn("send a gift to my friend", ask("gift", { recipient_id: "EZ-7KQ2M9XA", usdc: "10", box: "surprise" }));
  assert.equal(fished.intent, undefined);
});

// ---- 13. payday claim ----------------------------------------------------------------------------

test("e2e payday claim: the chat has no claim action, so a model that tries one gets no card", async () => {
  const { intent, text, result } = await turn(
    "claim my payday",
    ask("claim_pay", { run: "latest" }),
    [{ type: "text", text: "I can't claim pay from chat yet. Open the Pay page to claim it." }],
  );
  assert.equal(intent, undefined);
  assert.ok(result.log.some((l) => l.tool === "claim_pay" && !l.ok));
  assert.match(text, /Pay page/);
  assert.ok(!SYSTEM.includes("claim"), "the instructions do not offer claiming");
});

// ---- amounts ("0,5"), slash commands and copy ----------------------------------------------------

test("amounts: '0,5' is refused everywhere (schema, retry, slash command), never read as 5", async () => {
  assert.match(amountProblem("0,5", 6) ?? "", /Use a dot for decimals/);
  const r = await turn("buy 0,5 of NVDA", ask("buy", { asset: "NVDA", usdc: "0,5" }), ask("buy", { asset: "NVDA", usdc: "0,5" }));
  assert.equal(r.intent, undefined, "two schema failures end the turn with no card");
  assert.equal(r.sent.length, 2, "exactly one retry");
  const fixed = await turn("buy 0,5 of NVDA", ask("buy", { asset: "NVDA", usdc: "0,5" }), ask("buy", { asset: "NVDA", usdc: "0.5" }));
  assert.deepEqual(fixed.intent, { action: "buy", params: { asset: "NVDA", usdc: "0.5" } });
  // Every well-formed slash command with "0,5" is an error, never an intent (and so never read as 5).
  for (const cmd of ["/buy $NVDA 0,5", "/sell $AAPL 0,5", "/lock $NVDA 0,5", "/unlock $NVDA 0,5", "/withdraw $AAPL 0,5", "/repay $NVDA 0,5", "/earn 0,5", "/borrow $NVDA 0,5", "/stop-earning 0,5", "/gift @maria 0,5"]) {
    const c = parseCommand(cmd, { held: ["NVDA", "AAPL"] });
    assert.ok(c && c.kind === "error", `${cmd} must be refused, got ${c ? c.kind : "null"}`);
  }
  // The draft path: "/buy $NVDA" asks for the amount, then the person types "0,5".
  const asked = parseCommand("/buy $NVDA", { held: [] });
  assert.ok(asked && asked.kind === "ask", "a missing amount is asked for");
  const done = completeDraft(asked.draft, "0,5", { held: [] });
  assert.ok(!done || done.kind === "error", `draft completed with 0,5 must be refused, got ${done?.kind}`);
  const good = completeDraft(asked.draft, "0.5", { held: [] });
  assert.ok(good && good.kind === "intent");
  assert.deepEqual(good.intent.params, { asset: "NVDA", usdc: "0.5" });
  // The model path, on every amount field: sell and lock amounts and a limit price.
  for (const [name, input] of [
    ["sell", { asset: "AAPL", amount: "0,5", unit: "tokens" }],
    ["lock", { asset: "NVDA", amount: "0,5", unit: "tokens" }],
    ["limit_sell", { asset: "AAPL", amount: "1", unit: "tokens", price: "400,5" }],
    ["repay", { asset: "NVDA", usdc: "0,5", all: false }],
  ] as [string, unknown][]) {
    const t = await turn(name, ask(name, input), ask(name, input));
    assert.equal(t.intent, undefined, `${name} with a comma decimal got a card`);
  }
  // Thousands commas still work: "1,000" is 1000 (and over the card cap).
  const t = await turn("buy 1,000", ask("buy", { asset: "NVDA", usdc: "1,000" }), [{ type: "text", text: "Over the limit." }]);
  assert.equal(t.intent, undefined);
});

test("slash commands and the model give the same intent for the same request", async () => {
  const pairs: [string, string, unknown][] = [
    ["/sell $AAPL 50%", "sell", { asset: "AAPL", amount: "50", unit: "percent" }],
    ["/repay $NVDA all", "repay", { asset: "NVDA", usdc: "0", all: true }],
    ["/earn 50$", "earn", { usdc: "50" }],
  ];
  for (const [cmd, name, input] of pairs) {
    const c = parseCommand(cmd, { held: ["AAPL", "NVDA"] });
    assert.ok(c && c.kind === "intent", `${cmd}: ${c && c.kind === "error" ? c.message : "no intent"}`);
    const m = await turn(cmd.slice(1), ask(name, input));
    assert.deepEqual(m.intent, c.intent, cmd);
  }
});

test("balances that could not be read refuse every card except cancelling orders", async () => {
  const cases: [string, unknown][] = [
    ["buy", { asset: "NVDA", usdc: "5" }],
    ["sell", { asset: "AAPL", amount: "1", unit: "tokens" }],
    ["repay", { asset: "every_loan", usdc: "0", all: true }],
    ["withdraw", { asset: "AAPL", amount: "1", unit: "tokens" }],
    ["borrow", { asset: "all_collateral", usdc: "5", risk: "low" }],
  ];
  for (const [name, input] of cases) {
    const { intent } = await turn(name, ask(name, input));
    assert.match(refusal(intent, portfolio(loans), reads({ balancesKnown: false, quotes: { oracleOut: shares(1), poolFee: 3000 } })), /Could not read your balances/, name);
  }
  // A buy without the oracle quote or the pool fee is refused, never built on a guess.
  const { intent } = await turn("buy", ask("buy", { asset: "NVDA", usdc: "5" }));
  assert.match(refusal(intent, portfolio(), reads({ quotes: { poolFee: 3000 } })), /no oracle price/);
  assert.match(refusal(intent, portfolio(), reads({ quotes: { oracleOut: shares(1) } })), /exchange fee/);
});

test("fixed chat copy has no em dashes (instructions, refusals, commands)", async () => {
  const { COMMANDS } = await import("./commands.ts");
  const texts = [SYSTEM, ...COMMANDS.flatMap((c) => [c.usage, c.description, c.example])];
  for (const t of texts) assert.ok(!EM_DASH.test(t), `em dash: ${t.slice(0, 80)}`);
  assert.ok(!SYSTEM.includes("USDC,") && SYSTEM.includes(C));
});
