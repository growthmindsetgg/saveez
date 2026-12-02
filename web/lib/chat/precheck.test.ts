import { test } from "node:test";
import assert from "node:assert/strict";
import { AbiDecodingZeroDataError, encodeErrorResult, getContractError, RawContractError, type Abi } from "viem";
import { priceGuardAbi } from "../abis.ts";
import { explainTxError } from "../txError.ts";
import { buildPlan, type Plan } from "./buildCalls.ts";
import { confirmAllowed, decidePrecheck, needsPrecheck, precheckLine, PRECHECK_NETWORK_LINE, type SimOutcome } from "./precheck.ts";
import { ctx, positions, shares } from "./test-fixtures.ts";
import { CASH, NETWORK_NAME } from "../network.ts";

/** The pre-check's decision logic: simulation answer to card state. No network here. */

const ABI = [
  { type: "function", name: "go", inputs: [], outputs: [], stateMutability: "nonpayable" },
  { type: "error", name: "SlippageExceeded", inputs: [] },
  { type: "error", name: "StalePrice", inputs: [] },
] as const satisfies Abi;
const STRING_ERROR = [{ type: "error", name: "Error", inputs: [{ name: "message", type: "string" }] }] as const satisfies Abi;

/** A revert as viem's simulateCalls reports it for one call. */
const reverted = (data: `0x${string}` | undefined) =>
  getContractError(data === undefined || data === "0x" ? new AbiDecodingZeroDataError() : new RawContractError({ data }), {
    abi: ABI,
    address: "0x0000000000000000000000000000000000000001",
    functionName: "go",
    args: [],
  });
const custom = (name: "SlippageExceeded" | "StalePrice") => reverted(encodeErrorResult({ abi: ABI, errorName: name }));
const requireMsg = (msg: string) => reverted(encodeErrorResult({ abi: STRING_ERROR, errorName: "Error", args: [msg] }));

const ok = { status: "success" as const };
const fail = (error: unknown) => ({ status: "failure" as const, error });

function buyPlan(): Plan {
  const r = buildPlan(
    { action: "buy", params: { asset: "AAPL", usdc: "20" } },
    ctx({ quotes: { oracleOut: shares(0.056) } }),
  );
  assert.ok(r.ok);
  return r as Plan;
}

test("every call passing shows 'passes' and allows Confirm", () => {
  const plan = buyPlan();
  const s = decidePrecheck({ kind: "results", results: plan.calls.map(() => ok) }, plan);
  assert.deepEqual(s, { status: "passes" });
  assert.equal(confirmAllowed(s), true);
  assert.ok(precheckLine(s).startsWith(`Pre-checked on ${NETWORK_NAME}: passes.`));
});

test("a failing call blocks Confirm, names the step, and reuses useTx's wording", () => {
  const plan = buyPlan();
  assert.ok(plan.calls.length >= 2);
  const err = requireMsg("insufficient liquidity");
  const results = plan.calls.map((_, i) => (i === 1 ? fail(err) : ok));
  const s = decidePrecheck({ kind: "results", results }, plan);
  assert.equal(s.status, "blocked");
  assert.equal(confirmAllowed(s), false);
  if (s.status !== "blocked") return;
  assert.ok(s.reason.startsWith(`Step 2 of ${plan.calls.length} (${plan.calls[1].label}) would fail.`));
  // Same text the wallet step would show (useTx uses explainTxError), and readable: not "Error".
  assert.ok(s.reason.endsWith(explainTxError(err)));
  // Morpho's own require text is shown in SaveEZ's words, never as is (audit D-W-11).
  assert.match(s.reason, /The lending market does not have enough cash/);
  // A buy can be retried smaller; the copy says what to try, without advice.
  assert.match(s.hint ?? "", /smaller amount/);
  assert.doesNotMatch(`${s.reason} ${s.hint}`, /should|recommend/i);
});

test("the first failure in call order decides, even if a later call fails too", () => {
  const plan = buyPlan();
  const results = plan.calls.map(() => fail(custom("SlippageExceeded")));
  const s = decidePrecheck({ kind: "results", results }, plan);
  assert.equal(s.status, "blocked");
  if (s.status === "blocked") assert.match(s.reason, /^Step 1 of/);
  if (s.status === "blocked") assert.match(s.reason, /The price moved too much/);
});

test("a single-call card says 'This would fail', and a failure a smaller amount cannot fix has no amount hint", () => {
  const plan = { action: "buy" as const, calls: [buyPlan().calls[0]] };
  const s = decidePrecheck({ kind: "results", results: [fail(custom("StalePrice"))] }, plan);
  assert.equal(s.status, "blocked");
  if (s.status !== "blocked") return;
  assert.match(s.reason, /^This would fail\. The reference price for this asset is older than allowed/);
  assert.equal(s.hint, undefined);
});

test("delta audit D-C-01: an issuer's feed pause blocks calmly, with no amount hint", () => {
  const plan = { action: "buy" as const, calls: [buyPlan().calls[0]] };
  const data = encodeErrorResult({ abi: priceGuardAbi, errorName: "OraclePaused", args: ["0x0000000000000000000000000000000000000002"] });
  const s = decidePrecheck({ kind: "results", results: [fail(reverted(data))] }, plan);
  assert.equal(s.status, "blocked");
  if (s.status !== "blocked") return;
  assert.match(s.reason, /paused this asset's price feed for a corporate action.*nothing is lost/);
  assert.equal(s.hint, undefined);
});

test("an unreadable revert still blocks, with plain fallback copy", () => {
  const plan = { action: "borrow" as const, calls: [buyPlan().calls[0]] };
  for (const error of [reverted("0x"), undefined]) {
    const s = decidePrecheck({ kind: "results", results: [fail(error)] }, plan);
    assert.equal(s.status, "blocked");
    if (s.status === "blocked") assert.match(s.reason, /would refuse it as it stands/);
    assert.equal(confirmAllowed(s), false);
  }
});

test("an RPC error or a mismatched answer is 'could not pre-check' and does NOT block Confirm", () => {
  const plan = buyPlan();
  const outcomes: SimOutcome[] = [{ kind: "rpc-error" }, { kind: "results", results: [ok] }, { kind: "results", results: [] }];
  for (const o of outcomes) {
    const s = decidePrecheck(o, plan);
    assert.deepEqual(s, { status: "unavailable" });
    assert.equal(confirmAllowed(s), true);
    assert.match(precheckLine(s), /Could not pre-check right now/);
  }
});

test("Confirm is off while checking; no pre-check (and no 'passes') for refusals or hand-offs", () => {
  assert.equal(confirmAllowed({ status: "checking" }), false);
  assert.equal(confirmAllowed(undefined), true);
  assert.equal(needsPrecheck(buyPlan()), true);
  assert.equal(needsPrecheck({ ok: false, reason: "no" }), false);
  const gift = buildPlan({ action: "gift", params: { recipient_id: "EZ-ABCDEFGH", usdc: "5", box: "surprise" } }, ctx());
  assert.equal(needsPrecheck(gift), false);
  assert.equal(needsPrecheck(null), false);
});

test("an arithmetic underflow (Panic 0x11) says the balances changed, with no smaller-amount hint", () => {
  const PANIC = [{ type: "error", name: "Panic", inputs: [{ name: "code", type: "uint256" }] }] as const satisfies Abi;
  const panic = (code: bigint) => reverted(encodeErrorResult({ abi: PANIC, errorName: "Panic", args: [code] }));
  const plan = buyPlan();
  const s = decidePrecheck({ kind: "results", results: plan.calls.map((_, i) => (i === 0 ? fail(panic(0x11n)) : ok)) }, plan);
  assert.equal(s.status, "blocked");
  if (s.status !== "blocked") return;
  assert.match(s.reason, /Your balances changed since this card was made\. Close it and ask again\.$/);
  assert.equal(s.hint, undefined);
  assert.equal(explainTxError(panic(0x11n)), "Your balances changed since this card was made. Close it and ask again.");
  // Another panic is not reworded that way.
  assert.notEqual(explainTxError(panic(0x12n)), "Your balances changed since this card was made. Close it and ask again.");
});

test("hints speak Robinhood Chain: a borrow names the lending market and USDG, a refused sell is never pre-checked", () => {
  const borrow = buildPlan({ action: "borrow", params: { asset: "NVDA", usdc: "20", risk: "mid", lock_free_stock: true } }, ctx({ positions: positions({ NVDA: { idle: shares(2) } }) }));
  assert.ok(borrow.ok);
  if (!borrow.ok) return;
  const s = decidePrecheck({ kind: "results", results: borrow.calls.map(() => fail(requireMsg("not enough liquidity"))) }, borrow);
  assert.equal(s.status, "blocked");
  if (s.status !== "blocked") return;
  assert.ok(s.hint?.includes(`lending market can only lend the ${CASH.symbol} lenders have put in`));
  assert.doesNotMatch(`${s.reason} ${s.hint}`, /testnet|test USDC|USDC/i);
  const sell = buildPlan({ action: "sell", params: { asset: "AAPL", amount: "50", unit: "percent" } }, ctx({ positions: positions({ AAPL: { idle: shares(1) } }) }));
  assert.equal(needsPrecheck(sell), false);
  assert.match(precheckLine({ status: "checking" }), new RegExp(NETWORK_NAME));
});

// ---- network and node failures are not the contract's answer

/** What viem hands over for a node's own failure, per the shared classification in lib/txError.ts. */
const nodeFailures: [string, unknown][] = [
  ["-32603 internal error", Object.assign(new Error("Internal error"), { name: "InternalRpcError", code: -32603 })],
  ["historical state", Object.assign(new Error("historical state is not available"), { name: "RpcRequestError" })],
  ["429", Object.assign(new Error("Too many requests"), { name: "HttpRequestError", status: 429 })],
  ["timeout", new Error("pre-check timed out")],
  ["failed to fetch", new TypeError("Failed to fetch")],
];

test("a call that failed because of the node says 'network problem' and keeps Confirm on, never 'would refuse'", () => {
  const plan = buyPlan();
  for (const [name, err] of nodeFailures) {
    // As one failed call of the simulation...
    const s = decidePrecheck({ kind: "results", results: plan.calls.map((_, i) => (i === 0 ? fail(err) : ok)) }, plan);
    assert.deepEqual(s, { status: "unavailable", network: true }, name);
    assert.equal(precheckLine(s), "Could not pre-check this right now (network problem). You can still review it.", name);
    assert.equal(precheckLine(s), PRECHECK_NETWORK_LINE);
    assert.equal(confirmAllowed(s), true, name);
    assert.doesNotMatch(precheckLine(s), /refuse|would fail/i);
    // ...and as the whole request failing.
    assert.deepEqual(decidePrecheck({ kind: "rpc-error", error: err }, plan), { status: "unavailable", network: true }, name);
  }
});

test("a real revert, a gas failure and an unknown error keep their own lines; a bare rpc-error stays the generic could-not-check", () => {
  const plan = buyPlan();
  // A real revert with data still blocks, with the contract's reason.
  const rev = decidePrecheck({ kind: "results", results: plan.calls.map((_, i) => (i === 0 ? fail(custom("StalePrice")) : ok)) }, plan);
  assert.equal(rev.status, "blocked");
  // A bare revert (no data) is a revert, not the network.
  assert.equal(decidePrecheck({ kind: "results", results: plan.calls.map((_, i) => (i === 0 ? fail(reverted("0x")) : ok)) }, plan).status, "blocked");
  // An error nobody can classify, and no error at all, do not claim a network problem.
  assert.equal(decidePrecheck({ kind: "results", results: plan.calls.map((_, i) => (i === 0 ? fail(new Error("something odd")) : ok)) }, plan).status, "blocked");
  assert.deepEqual(decidePrecheck({ kind: "rpc-error" }, plan), { status: "unavailable" });
  assert.deepEqual(decidePrecheck({ kind: "rpc-error", error: new Error("something odd") }, plan), { status: "unavailable" });
  assert.match(precheckLine({ status: "unavailable" }), /^Could not pre-check right now\./);
  assert.doesNotMatch(PRECHECK_NETWORK_LINE, /—/);
});
