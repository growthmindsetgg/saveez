import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeErrorResult, getContractError, RawContractError, type Abi } from "viem";
import { payrollAbi, priceGuardAbi, routerAbi, vaultAbi } from "./abis.ts";
import { explainTxError, isPriceOrNetworkPause, KNOWN_ERRORS_ABI, revertName, withKnownErrors } from "./txError.ts";

/** A revert as viem reports it for a call made with `abi` (the way useTx and the chat pre-check see it). */
const revert = (abi: Abi, data: `0x${string}`, functionName = "executePlan") =>
  getContractError(new RawContractError({ data }), { abi, address: "0x0000000000000000000000000000000000000001", functionName, args: [] });

const staleData = encodeErrorResult({ abi: priceGuardAbi, errorName: "StalePrice", args: ["0x0000000000000000000000000000000000000002", 123n] });
const sequencerData = encodeErrorResult({ abi: priceGuardAbi, errorName: "SequencerDown" });
const graceData = encodeErrorResult({ abi: priceGuardAbi, errorName: "SequencerGracePeriod", args: [5n] });

test("PriceGuard's errors are not in the SipRouter ABI, so the call ABI gets every SaveEZ error added", () => {
  const names = (abi: Abi) => abi.filter((x) => x.type === "error").map((x) => (x as { name: string }).name);
  assert.ok(!names(routerAbi as Abi).includes("SequencerDown"), "routerAbi alone cannot name SequencerDown");
  const merged = withKnownErrors(routerAbi);
  for (const n of ["SequencerDown", "SequencerGracePeriod", "StalePrice", "NotExecutor", "UseClaimMany", "UseStopEarning"]) assert.ok(names(merged).includes(n), n);
  // No duplicates of the call's own errors.
  const sigs = merged.filter((x) => x.type === "error").map((x) => JSON.stringify(x));
  assert.equal(new Set(sigs).size, sigs.length);
  assert.ok(names(KNOWN_ERRORS_ABI).length > 20);
});

test("a stale price inside executePlan reads as a calm wait, with the merged ABI or from raw data", () => {
  for (const abi of [withKnownErrors(routerAbi), routerAbi as Abi]) {
    const e = revert(abi, staleData);
    assert.equal(revertName(e), "StalePrice");
    assert.match(explainTxError(e), /older than allowed.*Nothing was bought and nothing is lost/);
    assert.equal(isPriceOrNetworkPause(e), true);
  }
});

test("a sequencer pause or its grace hour reads as a calm wait", () => {
  const down = revert(routerAbi as Abi, sequencerData);
  assert.equal(revertName(down), "SequencerDown");
  assert.match(explainTxError(down), /network is paused.*nothing is lost/);
  const grace = revert(withKnownErrors(routerAbi), graceData);
  assert.match(explainTxError(grace), /wait an hour after a restart/);
  assert.equal(isPriceOrNetworkPause(grace), true);
});

test("v2 refusals have plain words: NotExecutor, BadBuyCount, UseClaimMany, LengthMismatch, UseStopEarning", () => {
  const cases: [Abi, string, RegExp][] = [
    [routerAbi as Abi, "NotExecutor", /Only you, the SaveEZ keeper/],
    [routerAbi as Abi, "BadBuyCount", /between 1 and 520 buys/],
    [payrollAbi as Abi, "UseClaimMany", /own price limit/],
    [payrollAbi as Abi, "LengthMismatch", /Refresh the page/],
    [vaultAbi as Abi, "UseStopEarning", /Take it all back/],
  ];
  for (const [abi, name, re] of cases) {
    const e = revert(abi, encodeErrorResult({ abi, errorName: name }), "x");
    assert.match(explainTxError(e), re, name);
    assert.equal(isPriceOrNetworkPause(e), false);
  }
});
