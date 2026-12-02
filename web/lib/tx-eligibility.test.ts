import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeFunctionData, erc20Abi, toFunctionSignature } from "viem";
import { payrollAbi, vaultAbi } from "./abis.ts";
import {
  approveExactCall,
  borrowCalls,
  cancelPlanCalls,
  createVaultCall,
  emergencyRuleCall,
  executePlanCall,
  investCall,
  lockCalls,
  payrollClaimCall,
  planSetupCalls,
  repayApprovalAmount,
  repayCalls,
  setExecutorCall,
  setKeeperAllowedCall,
  withdrawCall,
  MAX_APPROVAL,
} from "./actions.ts";
import { vaultBatch } from "./batch.ts";
import {
  cancelOrdersCall,
  cancelOrdersCalls,
  expireOrdersCall,
  fillOrderCall,
  limitOrderCalls,
  marketSellCalls,
  setSellExecutorCall,
  setSellKeeperAllowedCall,
  setSellRouterCall,
} from "./sell.ts";
import { ADDR, ASSETS, GIFT_BOX, MAX_UINT, SELL_ROUTER, type Address } from "./contracts.ts";
import { buildCreateCalls, buildDeclineCall, buildOpenCall, buildRefundCall, buildRevokeCall } from "./gifts/calls.ts";
import type { Call } from "./useTx.ts";
import { buildPlan, type Plan, type SellContext } from "./chat/buildCalls.ts";
import { ACTION_NAMES, geoBlocksAction, type Intent } from "./chat/intent.ts";
import { ctx as chatCtx, ME as CHAT_ME, positions, shares, usd as chatUsd } from "./chat/test-fixtures.ts";
import * as abis from "./abis.ts";
import { testUsdgFaucetAbi } from "./testnet-faucet.ts";
import {
  allowanceKey,
  checkTxEligibility,
  classifyCalls,
  ELIGIBILITY_MESSAGES,
  PRODUCTION_ABIS,
  RULES,
  toRaw,
  writeFunctions,
  type EligibilityDeps,
  type RawCall,
} from "./tx-eligibility.ts";

const ME = "0x1111111111111111111111111111111111111111" as Address;
const OTHER = "0x7777777777777777777777777777777777777777" as Address;
const VAULT = "0x2222222222222222222222222222222222222222" as Address;
const GIFTS = (GIFT_BOX ?? "0x4444444444444444444444444444444444444444") as Address;
const [A, B] = ASSETS;
const BORROW = ASSETS.filter((a) => a.borrowable);
const usd = (n: number) => BigInt(Math.round(n * 1e6));

const raw = (calls: Call[]): RawCall[] => calls.map(toRaw);
const kinds = (calls: Call[]) => classifyCalls(raw(calls), { account: ME }).map((c) => c.kind);
const isExit = (calls: Call[]) => kinds(calls).every((k) => k !== "entry");

/** The worst case for an exit: no attestation, blocked country, and a country check that throws. */
const hostile: EligibilityDeps[] = [
  { account: ME, attested: () => false, geo: async () => ({ blocked: true }) },
  { account: ME, attested: () => false, geo: async () => Promise.reject(new Error("down")) },
  { account: ME, attested: () => true, geo: async () => ({ blocked: true }) },
  { account: ME, attested: () => false, geo: async () => ({ blocked: false }), allowance: async () => Promise.reject(new Error("rpc down")) },
];

async function assertNeverBlocked(name: string, calls: Call[]) {
  for (const deps of hostile) assert.equal(await checkTxEligibility(raw(calls), deps), null, `${name} was blocked`);
}

// ---- the table

test("every write function of every production SaveEZ ABI (and ERC-20) has an explicit rule", () => {
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const [name, abi] of Object.entries(PRODUCTION_ABIS))
    for (const fn of writeFunctions(abi)) {
      const sig = toFunctionSignature(fn);
      seen.add(sig);
      if (!(sig in RULES)) missing.push(`${name}.${sig}`);
    }
  assert.deepEqual(missing, [], "add these to RULES in lib/tx-eligibility.ts");
  // No stale rows: every rule matches a real function (so a renamed function cannot hide behind an old row).
  assert.deepEqual(Object.keys(RULES).filter((sig) => !seen.has(sig)), []);
  // Mocks (src/mocks) are fork-only and never deployed: they are not in the table, so they fall to "entry".
  assert.ok(!("mint(address,uint256)" in RULES));
});

test("every ABI in lib/abis.ts is either classified or a known mock (gen-abis.py adding one fails here)", () => {
  const MOCKS = new Set(["mockFeedAbi", "mockStockAbi", "mockSwapAbi", "mockSellDeskAbi"]);
  const classified = new Set(Object.values(PRODUCTION_ABIS));
  for (const [name, abi] of Object.entries(abis)) {
    if (MOCKS.has(name)) continue;
    assert.ok(classified.has(abi as never), `${name} is not in PRODUCTION_ABIS (lib/tx-eligibility.ts) nor a known mock`);
  }
});

test("unknown or undecodable calls need eligibility (fail closed)", () => {
  const unknown = classifyCalls([{ to: ADDR.router, data: "0xdeadbeef" }], { account: ME });
  assert.equal(unknown[0].kind, "entry");
  assert.equal(unknown[0].fn, "unknown");
  assert.equal(classifyCalls([{ to: ADDR.router, data: "0x" }])[0].kind, "entry");
  // A known selector with broken arguments.
  assert.equal(classifyCalls([{ to: VAULT, data: "0x2e1a7d4d" + "00".repeat(3) }] as RawCall[])[0].kind, "entry");
  // ETH attached is never an exit.
  const repay = toRaw(repayCalls(VAULT, [{ asset: BORROW[0], usdc: usd(1) }], false)[0]);
  assert.equal(classifyCalls([{ ...repay, value: 1n }])[0].kind, "entry");
  // A call that cannot be encoded is unknown.
  assert.equal(toRaw({ address: ADDR.router, abi: vaultAbi, functionName: "nope", args: [] }).data, "0x");
});

// ---- exits are never blocked (the real builders the pages and the chat use)

test("exits pass with no attestation, a blocked country, or no country answer", async () => {
  const debt = BORROW.slice(0, 2).map((asset) => ({ asset, usdc: usd(25) }));
  // Repay two loans: the approval to the vault, then one vault multicall of two repays.
  const repayAll = vaultBatch(VAULT, [approveTo(ADDR.cash, VAULT, repayApprovalAmount(usd(50), true)), ...repayCalls(VAULT, debt, true)], "Repay every loan");
  assert.deepEqual(repayAll.map((c) => c.functionName), ["approve", "multicall"]);
  await assertNeverBlocked("repay two loans", repayAll);
  await assertNeverBlocked("repay one loan", [approveTo(ADDR.cash, VAULT, usd(10)), ...repayCalls(VAULT, [debt[0]], false)]);
  // Cancel a plan with other plans left: cancel, then lower the approval to what they still need.
  const plans = [
    { token: A.token, usdcPerBuy: usd(5), buysLeft: 10 },
    { token: B.token, usdcPerBuy: usd(2), buysLeft: 4 },
  ];
  const cancel = cancelPlanCalls(A, plans, usd(58));
  assert.deepEqual(cancel.map((c) => c.functionName), ["cancelPlan", "approve"]);
  assert.equal((cancel[1].args as unknown[])[1], usd(8));
  // The approval lowers 58 -> 8: an exit once the current allowance is read.
  for (const deps of hostile) assert.equal(await checkTxEligibility(raw(cancel), { ...deps, allowance: async () => usd(58) }), null);
  await assertNeverBlocked("cancel the last plan", cancelPlanCalls(A, [plans[0]], usd(50)));
  await assertNeverBlocked("withdraw to my wallet", [withdrawCall(VAULT, A, 1n, ME)]);
  await assertNeverBlocked("unlock and withdraw", vaultBatch(VAULT, [unlock(A, 5n), withdrawCall(VAULT, A, 5n, ME)], "Unlock"));
  await assertNeverBlocked("stop earning", [{ label: "Stop", address: VAULT, abi: vaultAbi, functionName: "stopEarning", args: [MAX_UINT, ME] }]);
  await assertNeverBlocked("keeper opt-out", [setKeeperAllowedCall(false)]);
  await assertNeverBlocked("remove an executor", [setExecutorCall(OTHER, false)]);
  await assertNeverBlocked("turn off the payday plan", [{ label: "Off", address: ADDR.payroll, abi: payrollAbi, functionName: "setSipPlanMany", args: [[], []] }]);
  await assertNeverBlocked("turn off the emergency rule", [emergencyRuleCall(null)]);
  await assertNeverBlocked("claim salary as cash", [payrollClaimCall(1n, ME, [], false)]);
  await assertNeverBlocked("claim salary as cash, zero lines", [payrollClaimCall(1n, ME, [{ token: A.token, bps: 0, minOut: 0n }], false)]);
  await assertNeverBlocked("claim with an empty saved plan", [payrollClaimCall(1n, ME, [], true)]);
  await assertNeverBlocked("release a due payday", [{ label: "Release", address: ADDR.payroll, abi: payrollAbi, functionName: "runSchedule", args: [3n] }]);
  await assertNeverBlocked("pause recurring pay", [{ label: "Pause", address: ADDR.payroll, abi: payrollAbi, functionName: "setScheduleActive", args: [3n, false] }]);
  await assertNeverBlocked("employer takes cash back", [{ label: "Back", address: ADDR.payroll, abi: payrollAbi, functionName: "withdrawUnallocated", args: [usd(5)] }]);
  await assertNeverBlocked("decline a gift", [buildDeclineCall(GIFTS, 1n) as Call]);
  await assertNeverBlocked("take a gift back", [buildRevokeCall(GIFTS, 1n) as Call]);
  await assertNeverBlocked("refund an expired gift", [buildRefundCall(GIFTS, 1n) as Call]);
  await assertNeverBlocked("remove an approval", [approveExactCall(0n, "Remove")]);
});

test("a lowered approval is an exit only when the allowance read shows it is lower", async () => {
  const lower = [approveExactCall(usd(8), "Lower the approval")];
  const notAttested = (allowance?: () => Promise<bigint>): EligibilityDeps => ({ account: ME, attested: () => false, geo: async () => ({ blocked: false }), allowance });
  assert.equal(await checkTxEligibility(raw(lower), notAttested(async () => MAX_APPROVAL)), null);
  assert.equal(await checkTxEligibility(raw(lower), notAttested(async () => usd(8))), null);
  assert.equal((await checkTxEligibility(raw(lower), notAttested(async () => usd(7))))?.reason, "attestation");
  assert.equal((await checkTxEligibility(raw(lower), notAttested()))?.reason, "attestation");
  // The read failed: "try again", never "you are not eligible" (cancel a plan, then lower the approval, while the RPC is down).
  const failed = await checkTxEligibility(raw(lower), notAttested(async () => Promise.reject(new Error("x"))));
  assert.equal(failed?.reason, "approval-unknown");
  const cancel = cancelPlanCalls(A, [{ token: B.token, usdcPerBuy: usd(2), buysLeft: 4 }], usd(58));
  assert.equal((await checkTxEligibility(raw(cancel), notAttested(async () => Promise.reject(new Error("x")))))?.reason, "approval-unknown");
  // A real raise next to an unreadable approval is still a plain "not eligible".
  assert.equal((await checkTxEligibility(raw([...lower, investCall(A, usd(10), 1n)]), notAttested(async () => Promise.reject(new Error("x")))))?.reason, "attestation");
  // The allowance is keyed by token and spender.
  const k = classifyCalls(raw(lower), { account: ME, allowances: new Map([[allowanceKey(ADDR.usdc, ADDR.router), usd(100)]]) });
  assert.equal(k[0].kind, "exit");
});

test("audit D-W-04 regression: an approval is an exit only when it does not raise the allowance or a repay covers it", async () => {
  // The PoC: raise the router approval, then cancel a plan. The cancel is an exit; the raise is not.
  const raise = [approveTo(ADDR.cash, ADDR.router, MAX_UINT / 2n), ...cancelPlanCalls(A, [], 0n)];
  assert.deepEqual(kinds(raise), ["entry", "exit"]);
  const blocked: EligibilityDeps = { account: ME, attested: () => false, geo: async () => ({ blocked: true }), allowance: async () => 0n };
  assert.equal((await checkTxEligibility(raw(raise), blocked))?.reason, "country");
  // Same batch when the approval does not raise what is already allowed: an exit.
  assert.equal(await checkTxEligibility(raw(raise), { ...blocked, allowance: async () => MAX_UINT }), null);
  // Repay pairing: the approval must be covered by what the repays to that same spender take.
  const loan = BORROW[0];
  assert.deepEqual(kinds([approveTo(ADDR.cash, VAULT, usd(10)), ...repayCalls(VAULT, [{ asset: loan, usdc: usd(10) }], false)]), ["exit", "exit"]);
  assert.deepEqual(kinds([approveTo(ADDR.cash, VAULT, usd(100)), ...repayCalls(VAULT, [{ asset: loan, usdc: usd(10) }], false)]), ["entry", "exit"]);
  // Partial repays of two loans approve the total once and repay in parts (inside one vault batch): covered.
  const two = BORROW.slice(0, 2).map((asset) => ({ asset, usdc: usd(15) }));
  assert.deepEqual(kinds(vaultBatch(VAULT, [approveTo(ADDR.cash, VAULT, usd(30)), ...repayCalls(VAULT, two, false)], "Repay two")), ["exit", "exit"]);
  // A repay to another spender does not cover the approval; nor does a withdrawal to the same one.
  assert.deepEqual(kinds([approveTo(ADDR.cash, OTHER, usd(10)), ...repayCalls(VAULT, [{ asset: loan, usdc: usd(10) }], false)])[0], "entry");
  assert.deepEqual(kinds([approveTo(ADDR.cash, VAULT, usd(10)), withdrawCall(VAULT, A, 1n, ME)])[0], "entry");
  // A repay selector sent to a SaveEZ contract that is not a vault (router, payroll, gift box, factory) covers nothing.
  for (const notVault of [ADDR.router, ADDR.payroll, ADDR.factory, GIFTS]) {
    const fake = { label: "Fake repay", address: notVault, abi: vaultAbi, functionName: "repay", args: [loan.token, MAX_UINT] } as Call;
    assert.equal(kinds([approveTo(ADDR.cash, notVault, MAX_UINT / 2n), fake])[0], "entry", notVault);
  }
});

// ---- entries need eligibility

test("buys, plans, deposits, earning, locking, borrowing, gifts, sends and employer funding need eligibility", () => {
  const plan = planSetupCalls([{ asset: A, usdcPerBuy: usd(10), intervalSeconds: 604800, buys: 4, firstBuyAt: 1_800_000_000 }], [], 0n);
  const cases: [string, Call[]][] = [
    ["one-time buy", [approveExactCall(usd(10), "Allow"), investCall(A, usd(10), 1n)]],
    ["recurring plan", plan.calls],
    ["run a due buy", [executePlanCall(ME, A)]],
    ["keeper back on", [setKeeperAllowedCall(true)]],
    ["add an executor", [setExecutorCall(OTHER, true)]],
    ["create a vault", [createVaultCall(ME)]],
    ["earn", [approveTo(ADDR.cash, VAULT, usd(5)), { label: "Earn", address: VAULT, abi: vaultAbi, functionName: "earn", args: [usd(5)] }]],
    ["lock from the wallet", vaultBatch(VAULT, lockCalls(VAULT, A, 0n, 5n, [approveTo(A.token, VAULT, 5n)]), "Lock")],
    ["borrow", vaultBatch(VAULT, borrowCalls(VAULT, BORROW.slice(0, 2).map((asset) => ({ asset, usdc: usd(10) })), ME, true), "Borrow")],
    ["withdraw to someone else", [withdrawCall(VAULT, A, 1n, OTHER)]],
    ["send tokens from the wallet", [{ label: "Send", address: ADDR.cash, abi: erc20Abi, functionName: "transfer", args: [OTHER, usd(5)] }]],
    ["gift", buildCreateCalls({ sender: ME, recipient: OTHER, giftBox: GIFTS, usdc: ADDR.cash, amount: usd(5), expiresAt: 1_800_000_000, mix: "research", allowance: 0n }) as Call[]],
    ["open a gift", [buildOpenCall(GIFTS, 1n) as Call]],
    ["salary with a buy", [payrollClaimCall(1n, ME, [{ token: A.token, bps: 1000, minOut: 1n }], false)]],
    ["salary with the saved plan", [payrollClaimCall(1n, ME, [{ token: A.token, bps: 1000, minOut: 1n }], true)]],
    ["save a payday plan", [{ label: "Plan", address: ADDR.payroll, abi: payrollAbi, functionName: "setSipPlanMany", args: [[A.token], [1000]] }]],
    ["emergency rule", [emergencyRuleCall({ stock: BORROW[0].token, bps: 1000, thresholdWad: 11n * 10n ** 17n, slippageBps: 100 })]],
    ["fund payroll", [approveTo(ADDR.cash, ADDR.payroll, usd(100)), { label: "Fund", address: ADDR.payroll, abi: payrollAbi, functionName: "deposit", args: [usd(100)] }]],
    ["create a payday", [{ label: "Run", address: ADDR.payroll, abi: payrollAbi, functionName: "createRun", args: [[OTHER], [usd(1)]] }]],
    ["resume recurring pay", [{ label: "On", address: ADDR.payroll, abi: payrollAbi, functionName: "setScheduleActive", args: [3n, true] }]],
    ["unlimited approval on its own", [approveTo(ADDR.cash, ADDR.router, MAX_APPROVAL)]],
  ];
  for (const [name, calls] of cases) assert.ok(!isExit(calls), `${name} should need eligibility`);
  // An approval paying for a buy stays an entry even next to an exit (cancel one plan, buy another).
  assert.ok(!isExit([...cancelPlanCalls(A, [], 0n), approveExactCall(usd(10), "Allow"), investCall(B, usd(10), 1n)]));
  // A vault batch with one entry inside is an entry.
  assert.ok(!isExit(vaultBatch(VAULT, [...repayCalls(VAULT, [{ asset: BORROW[0], usdc: usd(1) }], false), ...borrowCalls(VAULT, [{ asset: BORROW[1], usdc: usd(1) }], ME, false)], "Mixed")));
  // No connected wallet: a withdrawal cannot be shown to go back to it.
  assert.deepEqual(classifyCalls(raw([withdrawCall(VAULT, A, 1n, ME)]), {}).map((c) => c.kind), ["entry"]);
});

test("Markets raw buy steps (approve USDG to a router, then the router) need eligibility", () => {
  const router = "0x6131B5fae19EA4f9D964eAc0408E4408b66337b5";
  const steps: RawCall[] = [
    { to: ADDR.cash, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [router, usd(100)] }), value: 0n },
    { to: router, data: "0xe21fd0e9" + "00".repeat(64) as `0x${string}`, value: 0n },
  ];
  assert.deepEqual(classifyCalls(steps, { account: ME }).map((c) => c.kind), ["entry", "entry"]);
});

// ---- the gate

test("the gate: country first, then the attestation, then a missing country answer; eligible passes", async () => {
  const buy = raw([approveExactCall(usd(10), "Allow"), investCall(A, usd(10), 1n)]);
  const run = (attested: boolean, geo: () => Promise<{ blocked: boolean }>) => checkTxEligibility(buy, { account: ME, attested: () => attested, geo });
  assert.equal(await run(true, async () => ({ blocked: false })), null);
  assert.equal((await run(true, async () => ({ blocked: true })))?.reason, "country");
  assert.equal((await run(false, async () => ({ blocked: true })))?.reason, "country");
  assert.equal((await run(false, async () => ({ blocked: false })))?.reason, "attestation");
  assert.equal((await run(false, async () => Promise.reject(new Error("x"))))?.reason, "attestation");
  assert.equal((await run(true, async () => Promise.reject(new Error("x"))))?.reason, "country-unknown");
  assert.equal((await checkTxEligibility(buy, { account: undefined, attested: () => true, geo: async () => ({ blocked: false }) }))?.reason, "attestation");
  const msg = (await run(false, async () => ({ blocked: false })))!.message;
  assert.equal(msg, ELIGIBILITY_MESSAGES.attestation);
  for (const m of Object.values(ELIGIBILITY_MESSAGES)) assert.ok(!m.includes("—"), "no em dashes in user-facing copy");
});

test("testnet: enforced false lets every call through without reading storage or the network; missing means enforced", async () => {
  const buy = raw([approveExactCall(usd(10), "Allow"), investCall(A, usd(10), 1n)]);
  let touched = 0;
  const off: EligibilityDeps = {
    account: ME,
    enforced: false,
    attested: () => (touched++, false),
    geo: async () => (touched++, { blocked: true, reason: "country" }),
  };
  assert.equal(await checkTxEligibility(buy, off), null);
  assert.equal(await checkTxEligibility([{ to: ADDR.router, data: "0xdeadbeef" }], off), null, "even unknown calls");
  assert.equal(touched, 0);
  const { enforced: _drop, ...on } = off;
  void _drop;
  assert.equal((await checkTxEligibility(buy, on))?.reason, "country", "without the flag the mainnet rules apply");
  assert.equal((await checkTxEligibility(buy, { ...on, enforced: true }))?.reason, "country");
});

test("the testnet tUSDG faucet() is neutral (it buys nothing)", () => {
  const data = encodeFunctionData({ abi: testUsdgFaucetAbi, functionName: "faucet", args: [] });
  const [c] = classifyCalls([{ to: ADDR.cash, data }], { account: ME });
  assert.equal(c.kind, "neutral");
  assert.equal(c.fn, "faucet()");
  assert.equal(PRODUCTION_ABIS.testUsdgFaucet, testUsdgFaucetAbi as unknown);
});

test("exits never touch storage or the network", async () => {
  let touched = 0;
  const deps: EligibilityDeps = {
    account: ME,
    attested: () => (touched++, false),
    geo: async () => (touched++, { blocked: true }),
    allowance: async () => (touched++, 0n),
  };
  assert.equal(await checkTxEligibility(raw([withdrawCall(VAULT, A, 1n, ME), setKeeperAllowedCall(false)]), deps), null);
  assert.equal(touched, 0);
});

// ---- the chat cards agree with the chat's own exit list

test("every chat card's calls are classified the way the chat's EXIT_ACTIONS says", () => {
  const maria = { ok: true as const, typed: false, wallet: OTHER, uid: "EZ-7KQ2M9XA", username: "maria", vault: "0x7777777777777777777777777777777777777778" as Address };
  const yieldAdapter = "0x3333333333333333333333333333333333333333" as Address;
  const aaplPlan = { usdcPerBuy: chatUsd(5), interval: 604800, nextBuyAt: 0, slippageBps: 100, buysLeft: 10 };
  const P = ASSETS[1].symbol;
  const cards: [Intent, ReturnType<typeof chatCtx>][] = [
    [{ action: "buy", params: { asset: "NVDA", usdc: "5" } } as Intent, chatCtx({ quotes: { oracleOut: shares(0.0274) } })],
    [{ action: "recurring_buy", params: { asset: P, usdc: "10", every: "weekly", buys: 12 } } as Intent, chatCtx({ routerAllowance: chatUsd(3) })],
    [{ action: "cancel_plan", params: { asset: P } } as Intent, chatCtx({ routerAllowance: chatUsd(50), positions: positions({ [P]: { recurring: aaplPlan } }) })],
    [{ action: "withdraw", params: { asset: "SPY", amount: "0.01", unit: "tokens" } } as Intent, chatCtx({ positions: positions({ SPY: { idle: shares(1) } }) })],
    // Free stock is locked only when the person asks for it (lock_free_stock), never by itself.
    [{ action: "borrow", params: { asset: "NVDA", usdc: "1", risk: "mid", lock_free_stock: true } } as Intent, chatCtx({ positions: positions({ NVDA: { idle: shares(1) } }) })],
    [{ action: "borrow", params: { asset: "all_collateral", usdc: "5", risk: "mid" } } as Intent, chatCtx({ positions: positions({ NVDA: { collateral: shares(1) }, AAPL: { collateral: shares(1) } }) })],
    [{ action: "rebalance", params: {} } as Intent, chatCtx({ positions: positions({ AAPL: { collateral: shares(0.2), debt: chatUsd(30) }, NVDA: { collateral: shares(2) } }) })],
    [{ action: "repay", params: { asset: "every_loan", usdc: "0", all: true } } as Intent, chatCtx({ positions: positions({ AAPL: { collateral: shares(1), debt: chatUsd(50), fee: chatUsd(0.01) } }) })],
    [{ action: "repay", params: { asset: "every_loan", usdc: "30", all: false } } as Intent, chatCtx({ positions: positions({ AAPL: { collateral: shares(1), debt: chatUsd(60) }, NVDA: { collateral: shares(2), debt: chatUsd(40) } }) })],
    [{ action: "lock", params: { asset: "NVDA", amount: "1", unit: "usdc" } } as Intent, chatCtx({ positions: positions({ NVDA: { idle: shares(0.034), price: 19_000_000_000n } }) })],
    [{ action: "unlock", params: { asset: "NVDA", amount: "10", unit: "percent" } } as Intent, chatCtx({ positions: positions({ NVDA: { collateral: shares(0.02), debt: chatUsd(1), price: 19_000_000_000n } }) })],
    [{ action: "gift", params: { recipient_id: "maria", usdc: "5", box: "one_stock", asset: "NVDA" } } as Intent, chatCtx({ recipient: maria, gift: { allowance: 0n } })],
    [{ action: "earn", params: { usdc: "10" } } as Intent, chatCtx({ yieldAdapter, vaultUsdc: chatUsd(4), vaultUsdcAllowance: 0n })],
    [{ action: "stop_earning", params: { usdc: "all" } } as Intent, chatCtx({ yieldAdapter, earning: { balance: chatUsd(10.5), principal: chatUsd(10), feeOwed: chatUsd(0.1) } })],
    [{ action: "send", params: { to: { kind: "id", id: "maria" }, asset: "USDG", amount: "5", unit: "usdc", from: "wallet" } } as Intent, chatCtx({ recipient: maria, vaultUsdc: chatUsd(50) })],
    [{ action: "send", params: { to: { kind: "id", id: "maria" }, asset: "NVDA", amount: "0.01", unit: "tokens", from: "vault" } } as Intent, chatCtx({ recipient: maria, positions: positions({ NVDA: { idle: shares(1) } }) })],
    // Selling is an exit: sell from the vault (switch on + sell), from the wallet (approve + sell), a limit order, cancelling.
    [{ action: "sell", params: { asset: "NVDA", amount: "50", unit: "percent" } } as Intent, chatCtx({ positions: positions({ NVDA: { idle: shares(1) } }), sell: sellCtx({ quote: { amount: shares(0.5), minUsdcOut: chatUsd(90), valueUsdc: chatUsd(91) } }) })],
    [{ action: "sell", params: { asset: "NVDA", amount: "1", unit: "tokens", from: "wallet" } } as Intent, chatCtx({ positions: positions({ NVDA: { wallet: shares(1) } }), sell: sellCtx({ quote: { amount: shares(1), minUsdcOut: chatUsd(180), valueUsdc: chatUsd(182) } }) })],
    [{ action: "limit_sell", params: { asset: "NVDA", amount: "1", unit: "tokens", price: "400", from: "wallet" } } as Intent, chatCtx({ positions: positions({ NVDA: { wallet: shares(1) } }), sell: sellCtx() })],
    [{ action: "cancel_order", params: { asset: "all" } } as Intent, chatCtx({ positions: positions({ NVDA: { idle: shares(1) } }), sell: sellCtx({ openOrders: [{ id: 3n, owner: CHAT_ME, expiresAt: 0, maxSlippageBps: 100, source: 0, proceedsTo: 0, status: 1, stock: ASSETS.find((a) => a.symbol === "NVDA")!.token, createdAt: 1, amount: shares(1), limitPrice: 1n }] }) })],
  ];
  const covered = new Set<string>();
  for (const [intent, c] of cards) {
    const r = buildPlan(intent, c);
    assert.equal(r.ok, true, `${intent.action}: ${r.ok ? "" : (r as { reason: string }).reason}`);
    const plan = r as Plan;
    assert.ok(plan.calls.length > 0, intent.action);
    const exit = classifyCalls(raw(plan.calls), { account: CHAT_ME }).every((k) => k.kind !== "entry");
    assert.equal(exit, !geoBlocksAction(intent.action), `${intent.action}: classifier says ${exit ? "exit" : "entry"}`);
    covered.add(intent.action);
  }
  // Every action is covered, the selling cards included.
  assert.deepEqual([...covered].sort(), [...ACTION_NAMES].sort());
});

// ---- helpers

function sellCtx(over: Partial<SellContext> = {}): SellContext {
  return { vaultSellOn: false, walletAllowances: {}, openOrders: [], keeperAllowed: true, ...over };
}

function approveTo(token: Address, spender: Address, amount: bigint): Call {
  return { label: "Approve", address: token, abi: erc20Abi, functionName: "approve", args: [spender, amount] };
}

function unlock(asset: (typeof ASSETS)[number], amount: bigint): Call {
  return { label: "Unlock", address: VAULT, abi: vaultAbi, functionName: "removeCollateral", args: [asset.token, amount] };
}

// ---- selling (SellRouter)

test("selling: cancelling, cleaning up and switching selling off are exits, never blocked", async () => {
  await assertNeverBlocked("cancel one order", [cancelOrdersCall([1n])]);
  await assertNeverBlocked("cancel all orders", [cancelOrdersCall([1n, 2n, 3n])]);
  await assertNeverBlocked("clean up expired orders", [expireOrdersCall([4n, 5n])]);
  await assertNeverBlocked("switch selling off for the vault", [setSellRouterCall(VAULT, false)]);
  await assertNeverBlocked("sell keeper off", [setSellKeeperAllowedCall(false)]);
  await assertNeverBlocked("remove a sell executor", [setSellExecutorCall(OTHER, false)]);
  // Cancelling a wallet order also lowers the wallet approval: an exit once the allowance is read.
  const wallet = { id: 7n, owner: ME, expiresAt: 0, maxSlippageBps: 100, source: 1, proceedsTo: 1, status: 1, stock: A.token, createdAt: 1, amount: 10n, limitPrice: 1n };
  const calls = cancelOrdersCalls([7n], [wallet], () => 10n);
  assert.deepEqual(calls.map((c) => c.functionName), ["cancelOrder", "approve"]);
  for (const deps of hostile) assert.equal(await checkTxEligibility(raw(calls), { ...deps, allowance: async () => 10n }), null);
});

test("selling is an exit: a sale, a new order, a fill and switching selling on are never blocked (decision)", async () => {
  assert.ok(SELL_ROUTER, "the test deployment has a SellRouter");
  const setup = { source: "vault" as const, vault: VAULT, vaultSellOn: false, walletAllowance: 0n, openOrders: [] };
  // Sell now from the vault, first time: switch selling on (deployed SellRouter), then sell.
  const sellVault = marketSellCalls({ asset: A, amount: 10n ** 18n, slippageBps: 100, minUsdcOut: 1n, source: "vault", proceedsTo: "vault" }, setup);
  assert.deepEqual(sellVault.map((c) => c.functionName), ["setSellRouter", "sell"]);
  assert.deepEqual(kinds(sellVault), ["exit", "exit"]);
  await assertNeverBlocked("sell now from the vault", sellVault);
  // Sell now from the wallet: the exact stock approval to SellRouter is part of the exit.
  const sellWallet = marketSellCalls({ asset: A, amount: 10n ** 18n, slippageBps: 100, minUsdcOut: 1n, source: "wallet", proceedsTo: "wallet" }, { ...setup, source: "wallet" });
  assert.deepEqual(sellWallet.map((c) => c.functionName), ["approve", "sell"]);
  assert.deepEqual(kinds(sellWallet), ["exit", "exit"]);
  await assertNeverBlocked("sell now from the wallet", sellWallet);
  // A limit order from the vault and from the wallet.
  const orderVault = limitOrderCalls({ asset: A, amount: 10n ** 18n, limitPrice: 1n, slippageBps: 100, expiresAt: 0, source: "vault", proceedsTo: "vault" }, setup);
  assert.deepEqual(orderVault.map((c) => c.functionName), ["setSellRouter", "placeOrder"]);
  await assertNeverBlocked("limit order from the vault", orderVault);
  const orderWallet = limitOrderCalls({ asset: A, amount: 10n ** 18n, limitPrice: 1n, slippageBps: 100, expiresAt: 0, source: "wallet", proceedsTo: "wallet" }, { ...setup, source: "wallet" });
  assert.deepEqual(orderWallet.map((c) => c.functionName), ["approve", "placeOrder"]);
  assert.deepEqual(kinds(orderWallet), ["exit", "exit"]);
  await assertNeverBlocked("limit order from the wallet", orderWallet);
  // Filling an order (the person, the keeper or their executor completing the person's own sale).
  assert.equal(kinds([fillOrderCall(1n)])[0], "exit");
  await assertNeverBlocked("fill an order", [fillOrderCall(1n)]);
  // Switching selling on for the vault (the deployed SellRouter) and off.
  assert.equal(kinds([setSellRouterCall(VAULT, true)])[0], "exit");
  await assertNeverBlocked("switch selling on for the vault", [setSellRouterCall(VAULT, true)]);
  await assertNeverBlocked("switch selling off for the vault", [setSellRouterCall(VAULT, false)]);
  // releaseForSale is only ever called by the router during the person's own sale.
  assert.equal((RULES["releaseForSale(address,uint256)"] as { kind: string }).kind, "exit");
});

test("selling exit rules stay narrow: another router, another spender or a non-stock token is still an entry", () => {
  // setSellRouter for any address but the deployed SellRouter could take vault stock anywhere: treated like a gift.
  const otherRouter: Call = { label: "Switch on", address: VAULT, abi: vaultAbi, functionName: "setSellRouter", args: [OTHER, true] };
  assert.equal(kinds([otherRouter])[0], "entry");
  const otherOff: Call = { label: "Switch off", address: VAULT, abi: vaultAbi, functionName: "setSellRouter", args: [OTHER, false] };
  assert.equal(kinds([otherOff])[0], "exit");
  // A stock approval to anyone but SellRouter, or USDG approved to SellRouter, stays an entry.
  assert.equal(kinds([approveTo(A.token, OTHER, 10n ** 18n)])[0], "entry");
  assert.equal(kinds([approveTo(ADDR.cash, SELL_ROUTER!, usd(10))])[0], "entry");
  assert.equal(kinds([approveTo(A.token, SELL_ROUTER!, 10n ** 18n)])[0], "exit");
});

test("the blocked-country and attestation messages never say selling is off, and list it among what still works", () => {
  for (const [reason, text] of Object.entries(ELIGIBILITY_MESSAGES)) {
    assert.doesNotMatch(text, /buying, selling|buy, sell|selling (and new orders )?(is|are) off/i, reason);
    assert.doesNotMatch(text, /—/, `${reason}: no em dash`);
  }
  for (const reason of ["country", "country-undetermined"] as const) assert.match(ELIGIBILITY_MESSAGES[reason], /still sell, withdraw, repay/, reason);
  for (const reason of ["country-unknown", "site-config"] as const) assert.match(ELIGIBILITY_MESSAGES[reason], /Selling, withdrawing, repaying/, reason);
  assert.match(ELIGIBILITY_MESSAGES.attestation, /Selling, withdrawing and repaying never need it/);
});
