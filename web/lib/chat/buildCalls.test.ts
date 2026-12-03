import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, encodeFunctionData, formatUnits, type Abi } from "viem";
import { routerAbi, vaultAbi } from "../abis.ts";
import { ADDR, ASSETS, GIFT_BOX, MAX_UINT, SIP_FEE_BPS, ZERO } from "../contracts.ts";
import { approvalIfNeeded } from "../actions.ts";
import { vaultBatch } from "../batch.ts";
import { basketOf, repayAndUnlockCalls, type BorrowPos } from "../borrow-legs.ts";
import { allowanceKey, classifyCalls, toRaw } from "../tx-eligibility.ts";
import { withdrawLimit } from "../withdraw-limit.ts";
import { assetValue, WAD } from "../format.ts";
import { CASH } from "../network.ts";
import type { Call } from "../useTx.ts";
import { buildPlan, capFor, checkCalls, CARD_TTL_SEC, earnFeeNow, minHealthFor, type Plan } from "./buildCalls.ts";
import type { Intent } from "./intent.ts";
import { addressArgs, ATTACKER, ctx, DEC, ME, positions, priceOf, shares, usd, VAULT } from "./test-fixtures.ts";

/** The cash token's symbol ("USDG"): every card amount is labelled with it. */
const C = CASH.symbol;
const re = (s: string) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

const asset = (s: string) => ASSETS.find((a) => a.symbol === s)!;
const ok = (r: ReturnType<typeof buildPlan>): Plan => {
  assert.equal(r.ok, true, r.ok ? "" : (r as { reason: string }).reason);
  return r as Plan;
};
const refused = (r: ReturnType<typeof buildPlan>, match: RegExp) => {
  assert.equal(r.ok, false, "expected a refusal");
  assert.match((r as { reason: string }).reason, match);
};

/** Vault multicalls unpacked, so tests see every inner call. */
function flatten(calls: Call[]): { address: string; functionName: string; args: readonly unknown[] }[] {
  return calls.flatMap((c) => {
    if (c.functionName !== "multicall") return [{ address: c.address.toLowerCase(), functionName: c.functionName, args: c.args ?? [] }];
    return (c.args![0] as `0x${string}`[]).map((data) => {
      const d = decodeFunctionData({ abi: vaultAbi as Abi, data });
      return { address: c.address.toLowerCase(), functionName: d.functionName, args: (d.args ?? []) as readonly unknown[] };
    });
  });
}

/** The only non-contract address any card may contain is the connected wallet. */
function assertOnlyMine(calls: Call[]) {
  const contracts = new Set([ADDR.cash, ADDR.router, ADDR.factory, VAULT, ...ASSETS.map((a) => a.token)].map((x) => x.toLowerCase()));
  for (const c of flatten(calls)) {
    assert.ok(contracts.has(c.address), `call to ${c.address}`);
    for (const a of addressArgs(c.args)) assert.ok(a === ME.toLowerCase() || contracts.has(a), `foreign address ${a} in ${c.functionName}`);
  }
}

test("the test deployment is what these tests assume: 21 Robinhood tokens, USDG cash, five borrowable", () => {
  assert.equal(ASSETS.length, 21);
  assert.ok(ASSETS.every((a) => a.decimals === 18 && a.symbol === a.symbol.toUpperCase() && !a.mock));
  assert.equal(ADDR.cash, CASH.address);
  assert.deepEqual(ASSETS.filter((a) => a.borrowable).map((a) => a.symbol).sort(), ["AAPL", "GOOGL", "NVDA", "SPCX", "SPY"]);
  assert.notEqual(ADDR.router, ZERO);
  assert.notEqual(ADDR.factory, ZERO);
});

test("buy: approval then SipRouter.invest, minOut is the oracle quote less the pool fee less 1%, no fee, receiver is the wallet", () => {
  const quote = shares(0.056);
  const plan = ok(buildPlan({ action: "buy", params: { asset: "AAPL", usdc: "20" } }, ctx({ quotes: { oracleOut: quote } })));
  assert.equal(plan.calls.length, 2);
  // Exact approval of the USDG token, never unlimited.
  assert.equal(plan.calls[0].address, ADDR.cash);
  assert.deepEqual(plan.calls[0].args, [ADDR.router, usd(20)]);
  assert.equal(plan.calls[1].functionName, "invest");
  // Audit C-01: PriceGuard's own formula, after the pool fee (0.3% in the fixtures).
  assert.deepEqual(plan.calls[1].args, [asset("AAPL").token, usd(20), (quote * 997_000n * 9900n) / 10_000_000_000n]);
  refused(buildPlan({ action: "buy", params: { asset: "AAPL", usdc: "20" } }, ctx({ quotes: { oracleOut: quote, poolFee: undefined } })), /exchange fee/);
  assert.equal(plan.receiver, ME);
  assert.match(plan.fee, /free/);
  // Plain words with the price: 20 USDG buys 0.056 AAPL, so about 357.14 per token.
  assert.match(plan.rows.find((r) => r.label === "You buy")!.value, /^\$20\.00 of Apple at \$357\.14 each$/);
  assert.equal(plan.rows.find((r) => r.label === "Paid from")!.value, `20.00 ${C} in your wallet`);
  assert.equal(plan.expiresAt, 1_800_000_000 + CARD_TTL_SEC);
  assertOnlyMine(plan.calls);
});

test("buy: no approval step when the allowance already covers it; refused without a quote or without the cash", () => {
  const plan = ok(buildPlan({ action: "buy", params: { asset: "NVDA", usdc: "10" } }, ctx({ routerAllowance: usd(10), quotes: { oracleOut: 1000n } })));
  assert.equal(plan.calls.length, 1);
  refused(buildPlan({ action: "buy", params: { asset: "NVDA", usdc: "10" } }, ctx()), /oracle price/);
  refused(buildPlan({ action: "buy", params: { asset: "NVDA", usdc: "10" } }, ctx({ walletUsdc: usd(5), quotes: { oracleOut: 1000n } })), re(`wallet has 5.00 ${C}`));
});

/** Any three listed assets, so the SipRouter v2 plan tests do not depend on the network's asset list. */
const [P1, P2, P3] = [ASSETS[0].symbol, ASSETS[1].symbol, ASSETS[2].symbol];

test("recurring buy: approval of exactly the planned buys, setPlan v2 with 1% slippage and the buy count, fee shown", () => {
  // A leftover allowance of 3 is not added to: the approval is set to exactly what the plans need.
  const plan = ok(buildPlan({ action: "recurring_buy", params: { asset: P1, usdc: "10", every: "weekly", buys: 12 } }, ctx({ routerAllowance: usd(3) })));
  assert.deepEqual(plan.calls[0].args, [ADDR.router, usd(120)]);
  const [token, perBuy, interval, slippage, first, buys] = plan.calls[1].args as [string, bigint, number, number, number, number];
  assert.equal(token, asset(P1).token);
  assert.equal(perBuy, usd(10));
  assert.equal(interval, 7 * 86400);
  assert.equal(slippage, 100);
  assert.ok(first > 1_800_000_000);
  assert.equal(buys, 12);
  // It encodes against the regenerated SipRouter v2 ABI (six arguments).
  const d = decodeFunctionData({ abi: routerAbi, data: encodeFunctionData({ abi: routerAbi, functionName: "setPlan", args: plan.calls[1].args as never }) });
  assert.equal(d.functionName, "setPlan");
  assert.equal((d.args as readonly unknown[])[5], 12);
  assert.ok(plan.fee.includes(`${Number(SIP_FEE_BPS) / 100}%`));
  assert.equal(plan.registerKeeper, asset(P1).token);
  assert.ok(plan.rows.some((r) => r.label === "Last buy" && /ends by itself/.test(r.value)));
  assert.ok(plan.notes.some((n) => /keeper/i.test(n)), "the card says who runs the buys and how to opt out");
});

test("recurring buy: the approval also covers the other plans' buys left, and a replaced plan's old budget is dropped", () => {
  const spx = { usdcPerBuy: usd(10), interval: 604800, nextBuyAt: 0, slippageBps: 100, buysLeft: 7 };
  const oldNvda = { usdcPerBuy: usd(50), interval: 604800, nextBuyAt: 0, slippageBps: 100, buysLeft: 9 };
  const c = ctx({ routerAllowance: usd(500), positions: positions({ [P3]: { recurring: spx }, [P1]: { recurring: oldNvda } }) });
  const plan = ok(buildPlan({ action: "recurring_buy", params: { asset: P1, usdc: "10", every: "weekly", buys: 4 } }, c));
  assert.deepEqual(plan.calls[0].args, [ADDR.router, usd(40) + usd(70)]);
  assert.ok(plan.notes.some((n) => /replaces your current/.test(n)));
  // Already exactly right: no approval step at all.
  const exact = ok(buildPlan({ action: "recurring_buy", params: { asset: P1, usdc: "10", every: "weekly", buys: 4 } }, { ...c, routerAllowance: usd(110) }));
  assert.deepEqual(exact.calls.map((x) => x.functionName), ["setPlan"]);
});

test("recurring buy: refused when the whole plan is over the 500 USDG card cap or the buy count is out of range", () => {
  refused(buildPlan({ action: "recurring_buy", params: { asset: P1, usdc: "10", every: "weekly", buys: 52 } }, ctx()), re(`520.00 ${C} in total`));
  ok(buildPlan({ action: "recurring_buy", params: { asset: P1, usdc: "125", every: "weekly", buys: 4 } }, ctx()));
  refused(buildPlan({ action: "recurring_buy", params: { asset: P1, usdc: "1", every: "weekly", buys: 0 } }, ctx()), /1 to 520/);
  refused(buildPlan({ action: "recurring_buy", params: { asset: P1, usdc: "1", every: "weekly", buys: 521 } }, ctx()), /1 to 520/);
  refused(buildPlan({ action: "recurring_buy", params: { asset: P1, usdc: "0.5", every: "weekly", buys: 4 } }, ctx()), re(`needs at least 1 ${C} per buy`));
});

test("cancel plan: only when a plan exists; lowers the approval to what the other plans still need", () => {
  refused(buildPlan({ action: "cancel_plan", params: { asset: P2 } }, ctx()), /no recurring plan/);
  const aapl = { usdcPerBuy: usd(5), interval: 604800, nextBuyAt: 0, slippageBps: 100, buysLeft: 10 };
  const c = ctx({ routerAllowance: usd(50), positions: positions({ [P2]: { recurring: aapl } }) });
  const plan = ok(buildPlan({ action: "cancel_plan", params: { asset: P2 } }, c));
  assert.deepEqual(plan.calls.map((x) => x.functionName), ["cancelPlan", "approve"]);
  assert.deepEqual(plan.calls[1].args, [ADDR.router, 0n]);
  // Nothing left to lower: just the cancel.
  assert.deepEqual(ok(buildPlan({ action: "cancel_plan", params: { asset: P2 } }, { ...c, routerAllowance: 0n })).calls.map((x) => x.functionName), ["cancelPlan"]);
});

test("withdraw: one vault call to the connected wallet, not capped (it is the person's own money coming home)", () => {
  const plan = ok(buildPlan({ action: "withdraw", params: { asset: "SPY", amount: "0.01", unit: "tokens" } }, ctx({ positions: positions({ SPY: { idle: shares(1) } }) })));
  assert.deepEqual(plan.calls[0].args, [asset("SPY").token, shares(0.01), ME]);
  assert.equal(plan.destination.kind, "own_wallet");
  assert.equal(plan.rows.find((r) => r.label === "Worth about")!.value, `6.80 ${C} at the current price`);
  const big = ok(buildPlan({ action: "withdraw", params: { asset: "SPY", amount: "1", unit: "tokens" } }, ctx({ positions: positions({ SPY: { idle: shares(1) } }) })));
  assert.ok(big.usdcValue > usd(500));
});

test("borrow: locks what the chosen risk level needs, borrows to my wallet, shows health and liquidation price", () => {
  const a = asset("AAPL"); // 357 USD, 62.5% limit
  const c = ctx({ positions: positions({ AAPL: { idle: shares(2) } }) });
  // Free stock is locked only when the person asks for it (never by itself).
  refused(buildPlan({ action: "borrow", params: { asset: "AAPL", usdc: "100", risk: "mid" } }, c), /lock what is needed/);
  const plan = ok(buildPlan({ action: "borrow", params: { asset: "AAPL", usdc: "100", risk: "mid", lock_free_stock: true } }, c));
  const inner = flatten(plan.calls);
  assert.deepEqual(inner.map((x) => x.functionName), ["addCollateral", "borrow"]);
  const locked = inner[0].args[1] as bigint;
  const maxDebt = (assetValue(locked, priceOf("AAPL"), DEC) * a.lltv) / WAD;
  assert.ok((maxDebt * WAD) / usd(100) >= minHealthFor("mid"), "health after is at least 2.0");
  assert.deepEqual(inner[1].args, [a.token, 0n, usd(100), ME]);
  assert.ok(plan.rows.some((r) => r.label === "Liquidation price"));
  assert.ok(plan.rows.some((r) => r.label === "Weakest loan after"));
  assertOnlyMine(plan.calls);
});

test("borrow: refused, not warned, when the risk level cannot be met; invest-only assets refused", () => {
  const c = ctx({ positions: positions({ AAPL: { idle: shares(0.5) } }) }); // about 178 USDG of Apple
  refused(buildPlan({ action: "borrow", params: { asset: "AAPL", usdc: "100", risk: "low", lock_free_stock: true } }, c), /At Low risk, even with your free stock locked/);
  refused(buildPlan({ action: "borrow", params: { asset: "TSLA", usdc: "10", risk: "mid" } }, c), /invest only/);
  refused(buildPlan({ action: "borrow", params: { asset: "AAPL", usdc: "10", risk: "mid", lock_free_stock: true } }, ctx({ positions: positions({ AAPL: { idle: shares(1), liquidity: usd(5) } }) })), /can lend only \$5\.00/);
});

test("borrow at High risk raises the vault cap to 65% only when the amount needs it", () => {
  const c = ctx({ positions: positions({ AAPL: { collateral: shares(1) } }) }); // limit 223.125, cap 50% = 111.56
  const plan = ok(buildPlan({ action: "borrow", params: { asset: "AAPL", usdc: "140", risk: "high" } }, c));
  assert.deepEqual(flatten(plan.calls).map((x) => x.functionName), ["setBorrowCapBps", "borrow"]);
  const small = ok(buildPlan({ action: "borrow", params: { asset: "AAPL", usdc: "50", risk: "high" } }, c));
  assert.deepEqual(flatten(small.calls).map((x) => x.functionName), ["borrow"]);
});

test("borrow with wallet stock: approve the vault, deposit, lock, borrow (18-decimal ETF token)", () => {
  const c = ctx({ positions: positions({ SPY: { wallet: shares(1) } }) });
  const plan = ok(buildPlan({ action: "borrow", params: { asset: "SPY", usdc: "200", risk: "mid", lock_free_stock: true } }, c));
  const fns = flatten(plan.calls).map((x) => x.functionName);
  assert.deepEqual(fns, ["approve", "depositStock", "addCollateral", "borrow"]);
  assertOnlyMine(plan.calls);
});

test("repay all: covers loan and fee with headroom, sends MAX so the contract closes the loan", () => {
  const c = ctx({ positions: positions({ AAPL: { collateral: shares(1), debt: usd(50), fee: usd(0.01) } }) });
  const plan = ok(buildPlan({ action: "repay", params: { asset: "every_loan", usdc: "0", all: true } }, c));
  const inner = flatten(plan.calls);
  const total = usd(50.01);
  // A small margin for interest until it lands (0.05% and one cent), so little is left approved (R2-B14).
  assert.deepEqual(inner[0].args, [VAULT, total + total / 2_000n + 10_000n]);
  assert.deepEqual(inner[1].args, [asset("AAPL").token, MAX_UINT]);
  assert.equal(plan.rows.find((r) => r.label === "Owed after")!.value, `0 ${C}`);
  refused(buildPlan({ action: "repay", params: { asset: "NVDA", usdc: "5", all: false } }, c), /no loan against NVIDIA/);
  refused(buildPlan({ action: "repay", params: { asset: "every_loan", usdc: "0", all: true } }, ctx({ ...c, walletUsdc: usd(10) })), re(`wallet has 10.00 ${C}`));
});

test("repay part across two loans uses the Borrow page split", () => {
  const c = ctx({ positions: positions({ AAPL: { collateral: shares(1), debt: usd(60) }, NVDA: { collateral: shares(2), debt: usd(40) } }) });
  const plan = ok(buildPlan({ action: "repay", params: { asset: "every_loan", usdc: "30", all: false } }, c));
  const repays = flatten(plan.calls).filter((x) => x.functionName === "repay");
  assert.equal(repays.reduce((s, r) => s + (r.args[1] as bigint), 0n), usd(30));
});

test("repay is not capped: an 800 USDG loan can be repaid in full from one card", () => {
  const c = ctx({ walletUsdc: usd(5000), positions: positions({ NVDA: { collateral: shares(30), debt: usd(800) } }) });
  const plan = ok(buildPlan({ action: "repay", params: { asset: "every_loan", usdc: "0", all: true } }, c));
  assert.ok(plan.usdcValue >= usd(800));
  assert.equal(plan.health!.after, null);
  assert.ok(plan.health!.before! > 1);
});

test("checkCalls refuses a foreign receiver or a foreign contract", () => {
  const good: Call = { label: "x", address: VAULT, abi: vaultAbi, functionName: "withdraw", args: [asset("AAPL").token, 1n, ME] };
  assert.equal(checkCalls([good], ctx()), null);
  assert.match(checkCalls([{ ...good, args: [asset("AAPL").token, 1n, ATTACKER] }], ctx())!, /outside the allowlist/);
  assert.match(checkCalls([{ ...good, address: ATTACKER }], ctx())!, /outside the allowlist/);
});

test("every card from every intent names only the connected wallet as receiver", () => {
  const rich = ctx({
    walletUsdc: usd(1000),
    positions: positions({ AAPL: { idle: shares(1), collateral: shares(1), debt: usd(20), recurring: { usdcPerBuy: usd(5), interval: 604800, nextBuyAt: 0, slippageBps: 100, buysLeft: 3 } }, SPY: { wallet: shares(1) } }),
    quotes: { oracleOut: 1000n },
  });
  const intents: Intent[] = [
    { action: "buy", params: { asset: "AAPL", usdc: "20" } },
    { action: "recurring_buy", params: { asset: "AAPL", usdc: "5", every: "every_2_weeks", buys: 13 } },
    { action: "cancel_plan", params: { asset: "AAPL" } },
    { action: "withdraw", params: { asset: "AAPL", amount: "10", unit: "usdc" } },
    { action: "borrow", params: { asset: "SPY", usdc: "100", risk: "low", lock_free_stock: true } },
    { action: "borrow", params: { asset: "all_collateral", usdc: "50", risk: "mid", lock_free_stock: true } },
    { action: "repay", params: { asset: "AAPL", usdc: "10", all: false } },
  ];
  for (const i of intents) {
    const plan = ok(buildPlan(i, rich));
    assert.equal(plan.receiver, ME);
    assertOnlyMine(plan.calls);
  }
  // A sell without its selling reads gets no card at all (sell cards are covered in sell.test.ts).
  assert.equal(buildPlan({ action: "sell", params: { asset: "AAPL", amount: "0.5", unit: "tokens" } }, rich).ok, false);
});

test("borrow locks a 1% buffer so interest before the transaction lands cannot cross the cap", () => {
  const a = asset("AAPL");
  const c = ctx({ positions: positions({ AAPL: { idle: shares(2) } }) });
  const plan = ok(buildPlan({ action: "borrow", params: { asset: "AAPL", usdc: "100", risk: "mid", lock_free_stock: true } }, c));
  const locked = flatten(plan.calls)[0].args[1] as bigint;
  const capLimit = (((assetValue(locked, priceOf("AAPL"), DEC) * a.lltv) / WAD) * 5000n) / 10_000n;
  assert.ok(capLimit >= usd(101), `cap limit ${capLimit} leaves room for 1% interest`);
});

test("lock: one vault call from free assets; unlock: refused when the loan would pass the safety cap", () => {
  const nv = asset("NVDA");
  const c = ctx({ positions: positions({ NVDA: { idle: shares(0.034), price: 19_000_000_000n } }) });
  const lock = ok(buildPlan({ action: "lock", params: { asset: "NVDA", amount: "1", unit: "usdc" } }, c));
  assert.deepEqual(lock.calls.map((x) => x.functionName), ["addCollateral"]);
  assert.equal(lock.calls[0].address, VAULT);
  assert.equal((lock.calls[0].args as unknown[])[0], nv.token);
  assert.match(lock.rows[0].value, /^0\.00526\d* NVDA, worth about \$1\.00$/);
  assertOnlyMine(lock.calls);
  refused(buildPlan({ action: "lock", params: { asset: "TSLA", amount: "10", unit: "percent" } }, c), /invest only/);
  refused(buildPlan({ action: "lock", params: { asset: "NVDA", amount: "1", unit: "tokens" } }, c), /free/);

  const locked = ctx({ positions: positions({ NVDA: { collateral: shares(0.02), debt: usd(1), price: 19_000_000_000n } }) });
  const small = ok(buildPlan({ action: "unlock", params: { asset: "NVDA", amount: "10", unit: "percent" } }, locked));
  assert.deepEqual(small.calls.map((x) => x.functionName), ["removeCollateral"]);
  assert.ok(small.rows.some((r) => r.label === "Health after"));
  refused(buildPlan({ action: "unlock", params: { asset: "NVDA", amount: "100", unit: "percent" } }, locked), /needs this collateral\. You can unlock up to/);
  refused(buildPlan({ action: "unlock", params: { asset: "AAPL", amount: "10", unit: "percent" } }, locked), /no AAPL locked/);
  assert.ok(small.health!.before! > small.health!.after!);
  assert.match(small.notes[0], /withdraw, send or gift/);
});

// ---- E1 to E9: earn, cash withdraw, caps, buy approval, repay nothing owed, gift and send

const YIELD = "0x3333333333333333333333333333333333333333" as const;
const MARIA = "0x7777777777777777777777777777777777777777" as const;
const MARIA_VAULT = "0x7777777777777777777777777777777777777778" as const;
const TYPED = "0x52908400098527886E0F7030069857D2E4169EE7" as const;
const maria = { ok: true as const, typed: false, wallet: MARIA, uid: "EZ-7KQ2M9XA", username: "maria", vault: MARIA_VAULT };

test("every card has a headline and a destination", () => {
  const plan = ok(buildPlan({ action: "buy", params: { asset: "NVDA", usdc: "5" } }, ctx({ quotes: { oracleOut: shares(0.0274) } })));
  assert.match(plan.headline, /^You buy \$5\.00 of NVIDIA at \$182\.4\d each$/);
  assert.deepEqual(plan.destination, { kind: "own_vault", address: VAULT });
  const borrow = ok(buildPlan({ action: "borrow", params: { asset: "NVDA", usdc: "1", risk: "mid", lock_free_stock: true } }, ctx({ positions: positions({ NVDA: { idle: shares(1) } }) })));
  assert.equal(borrow.headline, `You borrow $1.00 ${C} against NVDA`);
  assert.equal(borrow.destination.kind, "own_wallet");
  assert.equal(borrow.health!.before, null);
  assert.ok(borrow.health!.after! >= 2);
});

test("earn: vault cash first, approve only the shortfall from the wallet, then vault.earn", () => {
  const c = ctx({ yieldAdapter: YIELD, vaultUsdc: usd(4), vaultUsdcAllowance: 0n });
  const plan = ok(buildPlan({ action: "earn", params: { usdc: "10" } }, c));
  assert.deepEqual(plan.calls.map((x) => x.functionName), ["approve", "earn"]);
  assert.equal(plan.calls[0].address, ADDR.cash);
  assert.deepEqual(plan.calls[0].args, [VAULT, usd(6)]);
  assert.deepEqual(plan.calls[1].args, [usd(10)]);
  assert.equal(plan.headline, `You put 10.00 ${C} to work earning interest`);
  assert.equal(plan.destination.kind, "own_vault");
  assert.ok(!plan.notes.some((n) => /mock|testnet/i.test(n)), "no test-network wording");
  // All from the vault: no approval.
  assert.deepEqual(ok(buildPlan({ action: "earn", params: { usdc: "3" } }, c)).calls.map((x) => x.functionName), ["earn"]);
  // No vault yet: create it, approve the predicted vault, earn.
  const fresh = ok(buildPlan({ action: "earn", params: { usdc: "3" } }, ctx({ vault: undefined, yieldAdapter: YIELD })));
  assert.deepEqual(fresh.calls.map((x) => x.functionName), ["createVault", "approve", "earn"]);
  assertOnlyMine(fresh.calls);
  refused(buildPlan({ action: "earn", params: { usdc: "10" } }, ctx({ yieldAdapter: "0x0000000000000000000000000000000000000000" })), /not available/);
  // The factory read failed (undefined): say so, never "not available on this network".
  refused(buildPlan({ action: "earn", params: { usdc: "10" } }, ctx()), /Could not check/);
  refused(buildPlan({ action: "earn", params: { usdc: "10" } }, ctx({ yieldAdapter: YIELD, walletUsdc: usd(1) })), /from your wallet/);
});

test("stop earning: all sends MAX to my wallet; a part is checked against the balance less the fee owed", () => {
  const c = ctx({ yieldAdapter: YIELD, earning: { balance: usd(10.5), principal: usd(10), feeOwed: usd(0.1) } });
  const all = ok(buildPlan({ action: "stop_earning", params: { usdc: "all" } }, c));
  assert.deepEqual(all.calls[0].args, [MAX_UINT, ME]);
  assert.equal(all.calls[0].functionName, "stopEarning");
  assert.equal(all.usdcValue, usd(10.4));
  assert.equal(all.destination.kind, "own_wallet");
  const part = ok(buildPlan({ action: "stop_earning", params: { usdc: "10.4" } }, c));
  assert.deepEqual(part.calls[0].args, [usd(10.4), ME]);
  refused(buildPlan({ action: "stop_earning", params: { usdc: "10.45" } }, c), /up to 10\.40/);
  // Earning reads that failed (undefined) are never reported as "nothing earning" (red audit C-03).
  refused(buildPlan({ action: "stop_earning", params: { usdc: "all" } }, ctx({ yieldAdapter: YIELD })), /Could not read your earning balance/);
  refused(buildPlan({ action: "stop_earning", params: { usdc: "all" } }, ctx({ yieldAdapter: YIELD, earning: { balance: 0n, principal: 0n, feeOwed: 0n } })), /nothing earning/);
  // Not capped: 2,000 USDG earning comes back on one card.
  ok(buildPlan({ action: "stop_earning", params: { usdc: "all" } }, ctx({ yieldAdapter: YIELD, earning: { balance: usd(2000), principal: usd(2000), feeOwed: 0n } })));
});

test("earnFeeNow builds up the yearly fee the way the vault does", () => {
  const year = 365 * 86_400;
  assert.equal(earnFeeNow(0n, usd(1000), 1_000n, 10n, 1_000 + year), usd(1));
  assert.equal(earnFeeNow(5n, 0n, 1_000n, 10n, 1_000 + year), 5n);
});

test("withdraw USDG: idle cash in the vault to my wallet, by amount or percent", () => {
  const c = ctx({ vaultUsdc: usd(40) });
  const plan = ok(buildPlan({ action: "withdraw", params: { asset: C, amount: "25", unit: "usdc" } }, c));
  assert.deepEqual(plan.calls.map((x) => [x.address, x.functionName, x.args]), [[VAULT, "withdraw", [ADDR.cash, usd(25), ME]]]);
  assert.equal(plan.title, `Withdraw ${C}`);
  assert.equal(plan.destination.kind, "own_wallet");
  assert.deepEqual(ok(buildPlan({ action: "withdraw", params: { asset: C, amount: "50", unit: "percent" } }, c)).calls[0].args, [ADDR.cash, usd(20), ME]);
  refused(buildPlan({ action: "withdraw", params: { asset: C, amount: "41", unit: "tokens" } }, c), re(`40.00 ${C} idle`));
  refused(buildPlan({ action: "withdraw", params: { asset: C, amount: "1", unit: "usdc" } }, ctx()), re(`no idle ${C}`));
});

test("card caps: buy, borrow, earn and gift stay at 500; repay, unlock, withdraw and stop earning are exempt", () => {
  assert.equal(capFor("buy"), usd(500));
  assert.equal(capFor("borrow"), usd(500));
  assert.equal(capFor("earn"), usd(500));
  assert.equal(capFor("gift"), usd(500));
  assert.equal(capFor("recurring_buy"), usd(500));
  assert.equal(capFor("send"), usd(100));
  for (const a of ["repay", "unlock", "withdraw", "stop_earning"] as const) assert.equal(capFor(a), undefined);
  // Unlock about 1,360 USDG of the S&P 500 ETF with no loan: allowed.
  ok(buildPlan({ action: "unlock", params: { asset: "SPY", amount: "100", unit: "percent" } }, ctx({ positions: positions({ SPY: { collateral: shares(2) } }) })));
  // Borrowing over the card cap is refused even with plenty of collateral.
  refused(buildPlan({ action: "borrow", params: { asset: "NVDA", usdc: "500.01", risk: "mid" } }, ctx({ positions: positions({ NVDA: { idle: shares(100) } }) })), re(`at most 500 ${C}`));
});

test("buy with a recurring plan running: approve exactly the plans' remaining need plus the buy, never overwrite it", () => {
  const plan = { usdcPerBuy: usd(10), interval: 604800, nextBuyAt: 0, slippageBps: 100, buysLeft: 12 };
  const c = ctx({ routerAllowance: usd(120), positions: positions({ [P1]: { recurring: plan } }), quotes: { oracleOut: 1000n } });
  const p = ok(buildPlan({ action: "buy", params: { asset: P2, usdc: "20" } }, c));
  assert.deepEqual(p.calls.map((x) => x.functionName), ["approve", "invest"]);
  assert.deepEqual(p.calls[0].args, [ADDR.router, usd(140)]);
  assert.ok(p.notes.some((n) => /keep running/.test(n)));
  // Unlimited approval: nothing to add.
  const unlimited = ok(buildPlan({ action: "buy", params: { asset: P2, usdc: "20" } }, { ...c, routerAllowance: MAX_UINT }));
  assert.deepEqual(unlimited.calls.map((x) => x.functionName), ["invest"]);
});

test("repay refuses when nothing is owed", () => {
  refused(buildPlan({ action: "repay", params: { asset: "AAPL", usdc: "5", all: false } }, ctx({ positions: positions({ AAPL: { collateral: shares(1) } }) })), /no loan against Apple/);
});

test("gift: real GiftBox calls to the one resolved recipient; one_stock needs an asset; research needs approved research", () => {
  const c = ctx({ recipient: maria, gift: { allowance: 0n } });
  const plan = ok(buildPlan({ action: "gift", params: { recipient_id: "maria", usdc: "5", box: "one_stock", asset: "NVDA" } }, c));
  assert.deepEqual(plan.calls.map((x) => x.functionName), ["approve", "create"]);
  assert.equal(plan.calls[0].address, ADDR.cash);
  assert.equal(plan.calls[1].address, GIFT_BOX);
  const [to, amount, expires, kind, assets, weights] = plan.calls[1].args as [string, bigint, number, number, string[], number[]];
  assert.equal(to, MARIA);
  assert.equal(amount, usd(5));
  assert.equal(expires, 1_800_000_000 + 30 * 86_400);
  assert.equal(kind, 0);
  assert.deepEqual(assets, [asset("NVDA").token]);
  assert.deepEqual(weights, [10_000]);
  assert.equal(plan.handoff, undefined);
  assert.equal(plan.destination.kind, "recipient");
  assert.match(plan.headline, /to @maria \(EZ-7KQ2M9XA\)$/);
  assert.match(plan.headline, re(`5.00 ${C}`));
  refused(buildPlan({ action: "gift", params: { recipient_id: "maria", usdc: "5", box: "one_stock" } }, c), /Which stock/);
  refused(buildPlan({ action: "gift", params: { recipient_id: "maria", usdc: "5", box: "research_pick" } }, c), /no approved research/);
  const research = ok(buildPlan({ action: "gift", params: { recipient_id: "maria", usdc: "5", box: "research_pick" } }, ctx({ recipient: maria, gift: { allowance: usd(5), researchReady: true } })));
  assert.deepEqual(research.calls.map((x) => x.functionName), ["create"]);
  // My mix copies the person's holdings by value.
  const mine = ok(buildPlan({ action: "gift", params: { recipient_id: "maria", usdc: "5", box: "my_mix" } }, ctx({ recipient: maria, gift: { allowance: 0n }, positions: positions({ AAPL: { idle: shares(1) }, NVDA: { idle: shares(1) } }) })));
  assert.equal((mine.calls[1].args![4] as string[]).length, 2);
  refused(buildPlan({ action: "gift", params: { recipient_id: "maria", usdc: "5", box: "my_mix" } }, c), /hold nothing/);
  // Unresolved, self or typed recipients are refused.
  refused(buildPlan({ action: "gift", params: { recipient_id: "maria", usdc: "5", box: "surprise" } }, ctx({ recipient: { ok: false, reason: "Nobody on SaveEZ has the username @maria." } })), /Nobody/);
  refused(buildPlan({ action: "gift", params: { recipient_id: "maria", usdc: "5", box: "one_stock", asset: "NVDA" } }, ctx({ recipient: { ...maria, wallet: ME } })), /your own/);
  refused(buildPlan({ action: "gift", params: { recipient_id: "maria", usdc: "5", box: "one_stock", asset: "NVDA" } }, ctx({ recipient: { ...maria, typed: true } })), /SaveEZ ID or username/);
});

test("send by ID: USDG to their wallet (from wallet or vault), an asset into their own vault, at most 100 USDG", () => {
  const intent = (over: Record<string, unknown>) => ({ action: "send", params: { to: { kind: "id", id: "maria" }, asset: C, amount: "5", unit: "usdc", from: "wallet", ...over } }) as Intent;
  const c = ctx({ recipient: maria, vaultUsdc: usd(50), positions: positions({ NVDA: { idle: shares(1) } }) });
  const w = ok(buildPlan(intent({}), c));
  assert.deepEqual(w.calls.map((x) => [x.address, x.functionName, x.args]), [[ADDR.cash, "transfer", [MARIA, usd(5)]]]);
  assert.equal(w.headline, `You send 5.00 ${C} to @maria (EZ-7KQ2M9XA)`);
  assert.deepEqual(w.destination, { kind: "recipient", address: MARIA, name: "@maria", id: "EZ-7KQ2M9XA" });
  assert.ok(w.notes.includes("Sends cannot be undone."));
  const v = ok(buildPlan(intent({ from: "vault" }), c));
  assert.deepEqual(v.calls.map((x) => [x.address, x.functionName, x.args]), [[VAULT, "withdraw", [ADDR.cash, usd(5), MARIA]]]);
  const stock = ok(buildPlan(intent({ asset: "NVDA", amount: "0.01", unit: "tokens", from: "vault" }), c));
  assert.deepEqual(stock.calls[0].args, [asset("NVDA").token, shares(0.01), MARIA_VAULT]);
  assert.equal(stock.destination.address, MARIA_VAULT);
  refused(buildPlan(intent({ asset: "NVDA", amount: "0.01", unit: "tokens", from: "vault" }), ctx({ recipient: { ...maria, vault: undefined }, positions: positions({ NVDA: { idle: shares(1) } }) })), /no SaveEZ vault/);
  refused(buildPlan(intent({ amount: "100.01" }), ctx({ recipient: maria })), re(`at most 100 ${C}`));
  ok(buildPlan(intent({ amount: "100" }), ctx({ recipient: maria })));
  refused(buildPlan(intent({ asset: "NVDA", amount: "1", unit: "tokens", from: "vault" }), c), /at most 100/);
  refused(buildPlan(intent({}), ctx({ recipient: { ...maria, wallet: ME } })), /your own/);
  refused(buildPlan(intent({}), ctx({ recipient: { ...maria, wallet: ADDR.router } })), /contract, not a person/);
  refused(buildPlan(intent({}), ctx({ recipient: { ...maria, wallet: ADDR.cash } })), /contract, not a person/);
  refused(buildPlan(intent({}), ctx({ recipient: { ...maria, typed: true } })), /changed/);
  // The send limit is named first, before the balance, so the person learns the limit.
  refused(buildPlan(intent({ amount: "2000" }), ctx({ recipient: maria, walletUsdc: usd(1) })), /at most 100/);
  refused(buildPlan(intent({ amount: "50" }), ctx({ recipient: maria, walletUsdc: usd(1) })), re(`wallet has 1.00 ${C}.`));
  // An empty wallet points to a buy command with the plain ticker.
  refused(buildPlan(intent({ asset: "NVDA", amount: "0.01", unit: "tokens", from: "wallet" }), c), re("/buy $NVDA 5$"));
});

test("send to a typed address: the token goes straight there, with the confirm suffix and the leaves-SaveEZ note", () => {
  const typed = { ok: true as const, typed: true, wallet: TYPED };
  const c = ctx({ recipient: typed, positions: positions({ NVDA: { idle: shares(1) } }) });
  const plan = ok(buildPlan({ action: "send", params: { to: { kind: "typed_address" }, asset: "NVDA", amount: "0.01", unit: "tokens", from: "vault" } }, c));
  assert.deepEqual(plan.calls[0].args, [asset("NVDA").token, shares(0.01), TYPED]);
  assert.equal(plan.destination.confirmSuffix, "169EE7");
  assert.equal(plan.destination.address, TYPED);
  assert.ok(plan.notes.includes("Sends cannot be undone. Check the full address."));
  assert.ok(plan.notes.some((n) => /leave SaveEZ/.test(n)));
  assert.equal(plan.rows[0].value, TYPED);
  refused(buildPlan({ action: "send", params: { to: { kind: "typed_address" }, asset: C, amount: "1", unit: "usdc", from: "wallet" } }, ctx({ recipient: { ok: false, reason: "Your message has more than one address." } })), /more than one/);
  refused(buildPlan({ action: "send", params: { to: { kind: "typed_address" }, asset: C, amount: "1", unit: "usdc", from: "wallet" } }, ctx()), /Could not look up/);
});

test("allowlist: only the one resolved recipient is accepted as an extra address", () => {
  const call: Call = { label: "x", address: ADDR.cash, abi: vaultAbi, functionName: "transfer", args: [MARIA, 1n] };
  assert.match(checkCalls([call], ctx())!, /outside the allowlist/);
  assert.equal(checkCalls([call], ctx(), [MARIA]), null);
  assert.match(checkCalls([{ ...call, args: [ATTACKER, 1n] }], ctx(), [MARIA])!, /outside the allowlist/);
  assert.match(checkCalls([{ ...call, address: MARIA }], ctx(), [MARIA])!, /call to an address outside/);
});

test("allowlist: the zero address is never accepted (no sell desk, nothing undeployed), as a call target or an argument", () => {
  const good: Call = { label: "x", address: VAULT, abi: vaultAbi, functionName: "withdraw", args: [asset("AAPL").token, 1n, ME] };
  assert.equal(checkCalls([good], ctx()), null);
  assert.match(checkCalls([{ ...good, address: ZERO }], ctx())!, /call to an address outside the allowlist/);
  assert.match(checkCalls([{ ...good, args: [asset("AAPL").token, 1n, ZERO] }], ctx())!, /outside the allowlist/);
  // A vault that reads as zero does not put zero on the list either.
  assert.match(checkCalls([{ ...good, address: ZERO }], ctx({ vault: ZERO, predictedVault: ZERO }))!, /call to an address outside/);
  // A send to the zero address is refused before any call is built.
  refused(buildPlan({ action: "send", params: { to: { kind: "typed_address" }, asset: C, amount: "1", unit: "usdc", from: "wallet" } }, ctx({ recipient: { ok: true, typed: true, wallet: ZERO } })), /zero address/);
});

test("only the 21 vault assets: another Robinhood ticker (COIN, NFLX) or USDC gets no card", () => {
  const rich = ctx({ quotes: { oracleOut: 1000n }, vaultUsdc: usd(50), positions: positions({ NVDA: { idle: shares(1) } }) });
  for (const i of [
    { action: "buy", params: { asset: "NFLX", usdc: "5" } },
    { action: "buy", params: { asset: "COIN", usdc: "5" } },
    { action: "recurring_buy", params: { asset: "COIN", usdc: "5", every: "weekly", buys: 4 } },
    { action: "recurring_buy", params: { asset: "NFLX", usdc: "5", every: "weekly", buys: 4 } },
    { action: "borrow", params: { asset: "NFLX", usdc: "5", risk: "mid" } },
    { action: "withdraw", params: { asset: "USDC", amount: "5", unit: "usdc" } },
  ] as unknown as Intent[])
    refused(buildPlan(i, rich), /not available/);
});

test("card copy: amounts say USDG, never USDC, test prices or mock", () => {
  const c = ctx({ quotes: { oracleOut: shares(0.05) }, yieldAdapter: YIELD, positions: positions({ NVDA: { idle: shares(2) } }) });
  const cards = [
    buildPlan({ action: "buy", params: { asset: "AAPL", usdc: "20" } }, c),
    buildPlan({ action: "borrow", params: { asset: "NVDA", usdc: "20", risk: "mid", lock_free_stock: true } }, c),
    buildPlan({ action: "earn", params: { usdc: "20" } }, c),
    buildPlan({ action: "withdraw", params: { asset: "NVDA", amount: "1", unit: "tokens" } }, c),
  ].map(ok);
  for (const p of cards) {
    const text = JSON.stringify([p.title, p.headline, p.rows, p.fee, p.notes, p.receiverLabel, p.doneMessage, p.calls.map((x) => x.label)]);
    assert.doesNotMatch(text, /USDC|testnet|test price|mock|Base Sepolia/i, p.action);
  }
  assert.ok(cards.some((p) => JSON.stringify(p.rows).includes(C)));
});

// ---- docs/BORROW-BASKET.md: one amount across every locked stock, paused legs left out, rebalance, multi-asset lock

const PAUSE = (sym: string) => ({ [asset(sym).token.toLowerCase()]: true });

test("borrow all_collateral splits one amount across the locked stocks in one vault batch, USDG only to me", () => {
  const c = ctx({ positions: positions({ AAPL: { collateral: shares(1) }, NVDA: { collateral: shares(1) } }) });
  const plan = ok(buildPlan({ action: "borrow", params: { asset: "all_collateral", usdc: "60", risk: "mid" } }, c));
  const borrows = flatten(plan.calls).filter((x) => x.functionName === "borrow");
  assert.equal(borrows.length, 2, "both loans take part");
  assert.equal(
    borrows.reduce((s, b) => s + (b.args[2] as bigint), 0n),
    usd(60),
    "parts add up exactly",
  );
  for (const b of borrows) assert.equal(b.args[3], ME);
  assert.equal(plan.calls.length, 1, "one signature: a single vault multicall");
  assert.ok(plan.rows.some((r) => r.label === "Split"));
  assert.ok(plan.notes.some((n) => /its own loan/.test(n)));
  assertOnlyMine(plan.calls);
});

test("borrow leaves out a stock whose price is paused, and refuses that stock alone; repay still works", () => {
  const pos = positions({ AAPL: { collateral: shares(1), debt: usd(10) }, NVDA: { collateral: shares(1) } });
  const c = ctx({ positions: pos, oraclePaused: PAUSE("AAPL") });
  const plan = ok(buildPlan({ action: "borrow", params: { asset: "all_collateral", usdc: "20", risk: "mid" } }, c));
  const borrows = flatten(plan.calls).filter((x) => x.functionName === "borrow");
  assert.deepEqual(
    borrows.map((b) => b.args[0]),
    [asset("NVDA").token],
  );
  assert.ok(plan.notes.some((n) => /AAPL is left out of new borrowing: its price is paused/.test(n)));
  refused(buildPlan({ action: "borrow", params: { asset: "AAPL", usdc: "5", risk: "mid" } }, c), /paused by the issuer/);
  ok(buildPlan({ action: "repay", params: { asset: "AAPL", usdc: "0", all: true } }, c));
});

test("weekend: prices older than 26 hours refuse High and cap new borrowing at Mid", () => {
  const old = BigInt(1_800_000_000 - 30 * 3600);
  const c = ctx({ positions: positions({ AAPL: { collateral: shares(1), priceUpdatedAt: old } }) });
  refused(buildPlan({ action: "borrow", params: { asset: "AAPL", usdc: "10", risk: "high" } }, c), /High risk is off/);
  const mid = ok(buildPlan({ action: "borrow", params: { asset: "AAPL", usdc: "10", risk: "mid" } }, c));
  assert.ok(mid.notes.some((n) => /last market close/.test(n)));
});

test("rebalance: borrow on the strong loan to my wallet, then repay the weak one; gated like a borrow and capped", () => {
  const c = ctx({ positions: positions({ AAPL: { collateral: shares(0.2), debt: usd(30), fee: usd(0.01) }, NVDA: { collateral: shares(2) } }) });
  const plan = ok(buildPlan({ action: "rebalance", params: {} }, c));
  const inner = flatten(plan.calls);
  assert.deepEqual(
    inner.filter((x) => x.address.toLowerCase() === VAULT.toLowerCase()).map((x) => x.functionName),
    ["borrow", "repay"],
  );
  const b = inner.find((x) => x.functionName === "borrow")!;
  const r = inner.find((x) => x.functionName === "repay")!;
  assert.equal(b.args[3], ME);
  assert.equal(b.args[2], r.args[1], "what is borrowed is what is repaid");
  assert.ok(plan.health!.after! > plan.health!.before!);
  assert.equal(capFor("rebalance"), usd(500));
  refused(buildPlan({ action: "rebalance", params: {} }, ctx({ ...c, oraclePaused: PAUSE("AAPL") })), /every loan's price is available/);
  refused(buildPlan({ action: "rebalance", params: {} }, ctx({ positions: positions({ AAPL: { collateral: shares(1), debt: usd(10) } }) })), /at least two stocks/);
  assertOnlyMine(plan.calls);
});

test("lock several assets, or the weakest loan's stock, in one signature (free vault stock only)", () => {
  const c = ctx({ positions: positions({ AAPL: { idle: shares(1), collateral: shares(0.1), debt: usd(20) }, NVDA: { idle: shares(1), collateral: shares(1), debt: usd(5) } }) });
  const both = ok(buildPlan({ action: "lock", params: { asset: "AAPL", amount: "50", unit: "percent", more: [{ asset: "NVDA", amount: "1", unit: "tokens" }] } }, c));
  assert.deepEqual(
    flatten(both.calls).map((x) => x.functionName),
    ["addCollateral", "addCollateral"],
  );
  assert.equal(both.calls.length, 1);
  const weakest = ok(buildPlan({ action: "lock", params: { asset: "weakest", amount: "10", unit: "percent" } }, c));
  assert.equal(flatten(weakest.calls)[0].args[0], asset("AAPL").token, "AAPL's loan is the weakest");
  refused(buildPlan({ action: "lock", params: { asset: "AAPL", amount: "1", unit: "tokens", more: [{ asset: "AAPL", amount: "1", unit: "tokens" }] } }, c), /named twice/);
});

test("balances that could not be read refuse every card (audit C-03)", () => {
  refused(buildPlan({ action: "repay", params: { asset: "every_loan", usdc: "0", all: true } }, ctx({ balancesKnown: false })), /Could not read your balances/);
});

// ---- red audit round 2 (area B)

test("R2-B09: chat unlock with an unread liquidation limit (0 with stock locked) and a loan open unlocks nothing", () => {
  const c = ctx({ positions: positions({ NVDA: { collateral: shares(1), debt: usd(10), maxDebt: 0n } }) });
  // The price is refused with the loan open: the card is the Borrow page's "Repay this loan and unlock", not a dead end.
  const un = ok(buildPlan({ action: "unlock", params: { asset: "NVDA", amount: "1", unit: "percent" } }, c));
  assert.match(un.title, /Repay your NVDA loan and unlock/);
  // ...and with too little USDG in the wallet to close the loan, it says so instead.
  refused(buildPlan({ action: "unlock", params: { asset: "NVDA", amount: "1", unit: "percent" } }, { ...c, walletUsdc: usd(1) }), /Not enough USDG in your wallet/);
  // With the limit read, the same small unlock goes through, and health comes from the basket leg.
  const ok2 = ok(buildPlan({ action: "unlock", params: { asset: "NVDA", amount: "1", unit: "percent" } }, ctx({ positions: positions({ NVDA: { collateral: shares(1), debt: usd(10), maxDebt: usd(118.75) } }) })));
  assert.ok(ok2.health!.before! > ok2.health!.after!);
});

test("chat lock, withdraw and lock-and-borrow never offer what open sell orders hold (the Borrow page's rule and wording)", () => {
  const nv = asset("NVDA");
  // 2 NVDA free in the vault, one vault order holds 1: 1 is available.
  const order = { id: 5n, owner: ME, expiresAt: 0, maxSlippageBps: 100, source: 0, proceedsTo: 0, status: 1, stock: nv.token, createdAt: 1, amount: shares(1), limitPrice: 1n };
  const sell = { vaultSellOn: true, walletAllowances: {}, openOrders: [order] };
  const c = ctx({ positions: positions({ NVDA: { idle: shares(2) } }), sell });
  const said = `Only 1 ${nv.symbol} is available. 1 ${nv.symbol} is held by your open orders.`;
  refused(buildPlan({ action: "lock", params: { asset: "NVDA", amount: "1.5", unit: "tokens" } }, c), re(said));
  refused(buildPlan({ action: "withdraw", params: { asset: "NVDA", amount: "1.5", unit: "tokens" } }, c), re(said));
  refused(buildPlan({ action: "lock", params: { asset: "NVDA", amount: "1.5", unit: "tokens" } }, c), /cancel my NVDA orders/);
  // "All" means all that is available.
  const lockAll = ok(buildPlan({ action: "lock", params: { asset: "NVDA", amount: "100", unit: "percent" } }, c));
  assert.deepEqual(flatten(lockAll.calls).find((x) => x.functionName === "addCollateral")!.args, [nv.token, shares(1)]);
  const out = ok(buildPlan({ action: "withdraw", params: { asset: "NVDA", amount: "100", unit: "percent" } }, c));
  assert.deepEqual(out.calls[0].args, [nv.token, shares(1), ME]);
  assert.ok(out.notes.some((n) => /held by your open sell orders/.test(n)));
  // Lock and borrow locks at most what is available.
  const lb = ok(buildPlan({ action: "borrow", params: { asset: "NVDA", usdc: "20", risk: "mid", lock_free_stock: true } }, c));
  const locked = flatten(lb.calls).filter((x) => x.functionName === "addCollateral").reduce((t, x) => t + (x.args[1] as bigint), 0n);
  assert.ok(locked > 0n && locked <= shares(1), String(locked));
  // An expired order holds nothing.
  const late = ctx({ positions: positions({ NVDA: { idle: shares(2) } }), sell: { ...sell, openOrders: [{ ...order, expiresAt: 1 }] } });
  ok(buildPlan({ action: "withdraw", params: { asset: "NVDA", amount: "1.5", unit: "tokens" } }, late));
});

test("a stock sent from the vault or the wallet never takes what open sell orders hold (same words, orders to cancel)", () => {
  const nv = asset("NVDA");
  const tenth = shares(1) / 10n;
  const order = (id: bigint, source: number, amount: bigint) => ({ id, owner: ME, expiresAt: 0, maxSlippageBps: 100, source, proceedsTo: 0, status: 1, stock: nv.token, createdAt: Number(id), amount, limitPrice: 1n });
  // 0.2 NVDA free in the vault (a vault order holds 0.1), 0.1 NVDA in the wallet (a wallet order holds 0.05).
  const sell = { vaultSellOn: true, walletAllowances: {}, openOrders: [order(5n, 0, tenth), order(6n, 1, tenth / 2n)] };
  const c = ctx({ recipient: maria, positions: positions({ NVDA: { idle: 2n * tenth, wallet: tenth } }), sell });
  const send = (from: "vault" | "wallet", amount: string) => buildPlan({ action: "send", params: { to: { kind: "id", id: "maria" }, asset: "NVDA", amount, unit: "tokens", from } }, c);
  const v = send("vault", "0.15");
  refused(v, re(`Only 0.1 ${nv.symbol} is available. 0.1 ${nv.symbol} is held by your open orders.`));
  refused(v, /cancel my NVDA orders/);
  assert.deepEqual(!v.ok && v.held?.[0].ids, [5n]);
  refused(send("wallet", "0.075"), re(`Only 0.05 ${nv.symbol} is available. 0.05 ${nv.symbol} is held by your open orders.`));
  // What is available still goes.
  assert.deepEqual(ok(send("vault", "0.1")).calls[0].args, [nv.token, tenth, MARIA_VAULT]);
  ok(send("wallet", "0.05"));
  // Without the order read (selling not live), nothing is held, as before.
  ok(buildPlan({ action: "send", params: { to: { kind: "id", id: "maria" }, asset: "NVDA", amount: "0.15", unit: "tokens", from: "vault" } }, { ...c, sell: undefined }));
});

test("lock-and-borrow that needs stock held by open orders says so in the shared words, with the orders to cancel", () => {
  const nv = asset("NVDA");
  // 2 free NVDA, both held by one vault order; 1 NVDA locked with room for a small loan only.
  const order = { id: 9n, owner: ME, expiresAt: 0, maxSlippageBps: 100, source: 0, proceedsTo: 0, status: 1, stock: nv.token, createdAt: 1, amount: shares(2), limitPrice: 1n };
  const pos = positions({ NVDA: { idle: shares(2), collateral: shares(1), maxDebt: usd(118.75) } });
  const c = ctx({ positions: pos, sell: { vaultSellOn: true, walletAllowances: {}, openOrders: [order] } });
  const r = buildPlan({ action: "borrow", params: { asset: "NVDA", usdc: "100", risk: "mid", lock_free_stock: true } }, c);
  refused(r, re(`Only 0 ${nv.symbol} is available. 2 ${nv.symbol} is held by your open orders.`));
  assert.deepEqual(!r.ok && r.held?.map((h) => [h.symbol, h.ids]), [[nv.symbol, [9n]]]);
  // Without the order the same request locks free stock and borrows.
  ok(buildPlan({ action: "borrow", params: { asset: "NVDA", usdc: "100", risk: "mid", lock_free_stock: true } }, { ...c, sell: { vaultSellOn: true, walletAllowances: {}, openOrders: [] } }));
});

test("C-03: cancelling orders is never refused for unread balances; other cards are", () => {
  const nv = asset("NVDA");
  const order = { id: 5n, owner: ME, expiresAt: 0, maxSlippageBps: 100, source: 0, proceedsTo: 0, status: 1, stock: nv.token, createdAt: 1, amount: shares(1), limitPrice: 1n };
  const c = ctx({ balancesKnown: false, sell: { vaultSellOn: true, walletAllowances: {}, openOrders: [order] } });
  ok(buildPlan({ action: "cancel_order", params: { asset: "all" } }, c));
  refused(buildPlan({ action: "buy", params: { asset: "NVDA", usdc: "5" } }, c), /Could not read your balances/);
});

test("R2-B01: chat borrow leaves out a market whose liquidation limit read failed (0 with stock locked)", () => {
  const c = ctx({ positions: positions({ AAPL: { collateral: shares(1), maxDebt: 0n }, NVDA: { collateral: shares(1), maxDebt: usd(118.75) } }) });
  const plan = ok(buildPlan({ action: "borrow", params: { asset: "all_collateral", usdc: "10", risk: "mid" } }, c));
  const borrows = flatten(plan.calls).filter((x) => x.functionName === "borrow");
  assert.deepEqual(
    borrows.map((b) => b.args[0]),
    [asset("NVDA").token],
  );
});

// ---- repay and unlock, and withdraw with a loan open (the Borrow page's limit and card)

test("withdraw with a loan open offers free stock plus the unlockable amount (the page's withdrawLimit), nothing more", () => {
  const nv = asset("NVDA");
  const pos = { idle: shares(1), collateral: shares(2), debt: usd(100), fee: usd(0.05), maxDebt: usd(1000) };
  const c = ctx({ positions: positions({ NVDA: pos }) });
  const lim = withdrawLimit({ idle: pos.idle, collateral: pos.collateral, debt: pos.debt, fee: pos.fee, maxDebt: pos.maxDebt, capBps: 5000n });
  assert.ok(lim.unlockable > 0n && lim.withdrawable > pos.idle);
  // Free stock alone is still fine, and more than free but within the limit now works (it was refused before).
  assert.deepEqual(ok(buildPlan({ action: "withdraw", params: { asset: "NVDA", amount: "1", unit: "tokens" } }, c)).calls[0].args, [nv.token, shares(1), ME]);
  const planMore = ok(buildPlan({ action: "withdraw", params: { asset: "NVDA", amount: formatUnits(lim.withdrawable, 18), unit: "tokens" } }, c));
  assert.equal(planMore.calls[0].functionName, "withdraw");
  assert.ok((planMore.calls[0].args![1] as bigint) > pos.idle);
  // Percent is of what can come out now.
  assert.equal(ok(buildPlan({ action: "withdraw", params: { asset: "NVDA", amount: "100", unit: "percent" } }, c)).calls[0].args![1], lim.withdrawable);
  // Beyond the limit: refused in plain words, with the amount that can come out.
  refused(buildPlan({ action: "withdraw", params: { asset: "NVDA", amount: "3", unit: "tokens" } }, c), /Only .* NVDA can come out now/);
});

test("withdraw or unlock with a loan open and the price refused: the page's repay-and-unlock card, an exit, approval as the page does it", () => {
  const nv = asset("NVDA");
  const loan = { idle: shares(1), collateral: shares(2), debt: usd(100), fee: usd(0.05), maxDebt: 0n };
  const c = ctx({ positions: positions({ NVDA: loan }) });
  const bp = basketOf(c.positions as BorrowPos[], c.nowSec).positions.find((x) => x.asset.symbol === "NVDA")!;
  const page = repayAndUnlockCalls(VAULT, bp, c.nowSec);
  const want = vaultBatch(VAULT, [...approvalIfNeeded(ADDR.cash, VAULT, page.approve, 0n, "x"), ...page.calls], "x");
  const sig = (calls: Call[]) => flatten(calls).map((x) => [x.address, x.functionName, x.args]);
  for (const intent of [
    { action: "withdraw", params: { asset: "NVDA", amount: "2", unit: "tokens" } },
    { action: "unlock", params: { asset: "NVDA", amount: "100", unit: "percent" } },
  ] as const) {
    const p = ok(buildPlan(intent, c));
    assert.deepEqual(sig(p.calls), sig(want), intent.action);
    assert.match(p.title, /Repay your NVDA loan and unlock/);
    assert.equal(p.calls[0].functionName, "approve");
    assert.equal(p.calls[0].args?.[1], page.approve);
    // The unlock is of everything locked, the repay is MAX (the vault takes only what is owed).
    const inner = flatten(p.calls);
    assert.deepEqual(inner.slice(-2).map((x) => [x.functionName, x.args]), [["repay", [nv.token, MAX_UINT]], ["removeCollateral", [nv.token, shares(2)]]]);
    // An exit: no call is an "entry", so the jurisdiction gate never blocks it, with or without the allowance.
    for (const allowance of [0n, page.approve]) {
      const kinds = classifyCalls(p.calls.map(toRaw), { account: ME, allowances: new Map([[allowanceKey(ADDR.cash, VAULT), allowance]]) });
      assert.deepEqual(kinds.filter((k) => k.kind === "entry"), []);
    }
    assert.equal(capFor(p.action), undefined);
    for (const t of [p.title, p.headline, p.fee, p.doneMessage, ...p.notes, ...p.rows.flatMap((r) => [r.label, r.value])]) assert.doesNotMatch(t, /—/);
  }
  // Allowance already enough: no approval step, just the vault batch.
  const enough = ok(buildPlan({ action: "unlock", params: { asset: "NVDA", amount: "100", unit: "percent" } }, { ...c, vaultUsdcAllowance: page.approve }));
  assert.deepEqual(enough.calls.map((x) => x.functionName), ["multicall"]);
  // Percent is of what can come out now, so 100% withdraws the free stock plainly; so does free stock by amount.
  assert.deepEqual(ok(buildPlan({ action: "withdraw", params: { asset: "NVDA", amount: "100", unit: "percent" } }, c)).calls[0].args, [nv.token, shares(1), ME]);
  const plain = ok(buildPlan({ action: "withdraw", params: { asset: "NVDA", amount: "1", unit: "tokens" } }, c));
  assert.deepEqual(plain.calls[0].args, [nv.token, shares(1), ME]);
  // No loan open: no card of this kind (the unlock refusal stays what it was).
  const none = ctx({ positions: positions({ NVDA: { collateral: shares(2), debt: 0n, maxDebt: 0n } }) });
  assert.equal(ok(buildPlan({ action: "unlock", params: { asset: "NVDA", amount: "100", unit: "percent" } }, none)).title, "Unlock NVDA");
  // The token's oracle flag counts as a refused price too.
  const flagged = ctx({ positions: positions({ NVDA: { collateral: shares(2), debt: usd(100), maxDebt: usd(200) } }), oraclePaused: { [nv.token.toLowerCase()]: true } });
  assert.match(ok(buildPlan({ action: "unlock", params: { asset: "NVDA", amount: "100", unit: "percent" } }, flagged)).title, /Repay your NVDA loan and unlock/);
});
