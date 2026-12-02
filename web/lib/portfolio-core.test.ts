import { test } from "node:test";
import assert from "node:assert/strict";
import { assetReads, coreReadsOk, failedCoreReads, type CoreReadsInput } from "./portfolio-core.ts";
import { portfolioReady } from "./portfolio-ready.ts";

const PER = 15;
const ok = { status: "success" };
const bad = { status: "failure" };
const results = (n: number, failAt: number[] = []) => Array.from({ length: n }, (_, i) => (failAt.includes(i) ? bad : ok));
const N = 3;
const DETAIL = N * PER + 4;

function input(over: Partial<CoreReadsInput> = {}): CoreReadsInput {
  return {
    base: results(15),
    detail: results(DETAIL),
    hasUser: true,
    hasVault: true,
    borrowable: [true, true, false],
    per: PER,
    vaultOffset: N * PER,
    ...over,
  };
}

test("I-03: ready when the shared reads came back", () => {
  assert.equal(coreReadsOk(input()), true);
});

test("I-03: a failed wallet cash, treasury, allowance, plans or vault cash read is not ready (never shown as 0)", () => {
  for (const i of [0, 6, 7, 10, 11]) assert.equal(coreReadsOk(input({ base: results(15, [i]) })), false, `base ${i}`);
  for (const i of [N * PER + 1, N * PER + 2]) assert.equal(coreReadsOk(input({ detail: results(DETAIL, [i]) })), false, `vault ${i}`);
  assert.equal(coreReadsOk(input({ base: undefined })), false);
  assert.deepEqual(failedCoreReads(input({ base: results(15, [6]) })).base, [6]);
});

test("R2-A04: one asset's failed read never turns ready off; only that asset is unknown", () => {
  // Asset 1's free vault balance and loan fail.
  const i = input({ detail: results(DETAIL, [PER + 3, PER + 6]) });
  assert.equal(coreReadsOk(i), true);
  assert.deepEqual(assetReads(i, 0, true), { known: true, limitKnown: true, feeKnown: true });
  assert.equal(assetReads(i, 1, true).known, false);
  assert.equal(assetReads(i, 2, false).known, true);
});

test("R2-B01: a market's failing loan limit (oracle price) never blocks exits, only borrowing on that market", () => {
  // maxDebt (offset 7) and health (8) fail for asset 0, as when its Morpho oracle reverts.
  const i = input({ detail: results(DETAIL, [7, 8]) });
  assert.equal(coreReadsOk(i), true);
  assert.deepEqual(assetReads(i, 0, true), { known: true, limitKnown: false, feeKnown: true });
  assert.deepEqual(assetReads(i, 1, true), { known: true, limitKnown: true, feeKnown: true });
});

test("reads that fail for good reasons never count: invest-only adapters, test-only flags, no vault", () => {
  const adapterFails = [2 * PER + 5, 2 * PER + 6, 2 * PER + 7];
  const optional = [0, 1, 2].flatMap((n) => [n * PER + 1, n * PER + 2, n * PER + 14]);
  const i = input({ detail: results(DETAIL, [...adapterFails, ...optional]), base: results(15, [12, 13, 14]) });
  assert.equal(coreReadsOk(i), true);
  assert.equal(assetReads(i, 2, false).known, true);
  // Without a vault: no idle, collateral or loan reads are needed, only the wallet balance.
  const nv = input({ hasVault: false, detail: results(DETAIL, [3, 5, 6, 7, N * PER + 1, N * PER + 2]) });
  assert.equal(coreReadsOk(nv), true);
  assert.deepEqual(assetReads(nv, 0, true), { known: true, limitKnown: true, feeKnown: true });
  // The wallet balance itself is needed.
  assert.equal(assetReads(input({ detail: results(DETAIL, [4]) }), 0, true).known, false);
});

test("no address: nothing to check; no detail read yet: assets unknown", () => {
  assert.equal(coreReadsOk(input({ hasUser: false, base: undefined, detail: undefined })), true);
  assert.equal(assetReads(input({ detail: undefined }), 0, true).known, false);
});

test("portfolioReady reads usePortfolio's ready flag, with the old loaded test as a fallback", () => {
  assert.equal(portfolioReady({ ready: false, loading: false, user: "0x1" }), false);
  assert.equal(portfolioReady({ ready: true, loading: true, user: "0x1" }), true);
  assert.equal(portfolioReady({ loading: false, user: "0x1" }), true);
  assert.equal(portfolioReady({ loading: false }), false);
});
