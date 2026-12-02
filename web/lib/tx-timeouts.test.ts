import { test } from "node:test";
import assert from "node:assert/strict";
import { isWaitTimeout, withTimeout } from "./tx-timeouts.ts";

test("R2-A06: a wallet that never answers gives the fallback after the time limit", async () => {
  const never = new Promise<string>(() => {});
  assert.equal(await withTimeout(never, 20, "fallback"), "fallback");
  assert.equal(await withTimeout(Promise.resolve("answer"), 1_000, "fallback"), "answer");
  assert.equal(await withTimeout(Promise.reject(new Error("no")), 1_000, "fallback"), "fallback");
});

test("R2-A06: receipt and call-status timeouts are told apart from real failures", () => {
  assert.equal(isWaitTimeout({ name: "WaitForTransactionReceiptTimeoutError" }), true);
  assert.equal(isWaitTimeout({ name: "X", cause: { name: "WaitForCallsStatusTimeoutError" } }), true);
  assert.equal(isWaitTimeout(new Error("execution reverted")), false);
  assert.equal(isWaitTimeout(undefined), false);
});

test("round 2 blocker: every wallet_getCapabilities shape is read safely, never throws", async () => {
  const { atomicBatchSupported } = await import("./tx-timeouts.ts");
  const ID = 46630;
  // Nothing useful: send the steps one by one.
  for (const caps of [undefined, null, "", 0, [], {}, { atomic: null }, { atomic: "supported" }, { atomic: { status: "unsupported" } }, { "0xb626": null }, { "0x1": { atomic: { status: "supported" } } }]) {
    assert.equal(atomicBatchSupported(caps, ID), false, JSON.stringify(caps));
  }
  // The chain's own capabilities, the full map keyed by hex or decimal id, and the older shape.
  assert.equal(atomicBatchSupported({ atomic: { status: "supported" } }, ID), true);
  assert.equal(atomicBatchSupported({ atomic: { status: "ready" } }, ID), true);
  assert.equal(atomicBatchSupported({ "0xb626": { atomic: { status: "supported" } } }, ID), true);
  assert.equal(atomicBatchSupported({ "46630": { atomic: { status: "ready" } } }, ID), true);
  assert.equal(atomicBatchSupported({ atomicBatch: { supported: true } }, ID), true);
});
