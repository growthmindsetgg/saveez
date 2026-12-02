import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchVaultLogs, vaultBatches, vaultBatchSize, VAULT_BATCH_DEFAULT } from "./vault-logs.ts";
import type { Range } from "./paging.ts";

type Log = { address: string; block: number; logIndex: number };

const vaultAddr = (n: number) => `0x${(0x1000 + n).toString(16).padStart(40, "0")}`;
const fakeAddr = (n: number) => `0x${(0xf000_0000 + n).toString(16).padStart(40, "0")}`;
const VAULTS = Array.from({ length: 1000 }, (_, i) => vaultAddr(i));
const FAKES = Array.from({ length: 300 }, (_, i) => fakeAddr(i));

/** A fake node: 1,000 real vaults and 300 copycat contracts each emit logs spread over blocks 0 to 999,999. It answers eth_getLogs by address filter. */
function fakeNode() {
  const logs: Log[] = [];
  let idx = 0;
  VAULTS.forEach((a, i) => {
    for (const block of [i * 997 + 5, i * 997 + 6, 500_000 + i]) logs.push({ address: a, block: block % 1_000_000, logIndex: idx++ % 50 });
  });
  FAKES.forEach((a, i) => {
    for (let k = 0; k < 20; k++) logs.push({ address: a, block: (i * 3331 + k * 41_117) % 1_000_000, logIndex: idx++ % 50 });
  });
  const calls: { range: Range; addresses: string[] }[] = [];
  const request = async (r: Range, addresses: string[]): Promise<Log[]> => {
    calls.push({ range: r, addresses });
    const set = new Set(addresses.map((a) => a.toLowerCase()));
    return logs.filter((l) => l.block >= r.from && l.block <= r.to && set.has(l.address));
  };
  return { logs, calls, request };
}

const order = (a: Log, b: Log) => a.block - b.block || a.logIndex - b.logIndex || (a.address < b.address ? -1 : 1);

test("vaultBatches: lower case, de-duplicated, sorted, cut into batches of at most the size", () => {
  const out = vaultBatches([...VAULTS, ...VAULTS.map((a) => a.toUpperCase().replace("0X", "0x"))], 150);
  assert.equal(out.length, Math.ceil(1000 / 150));
  assert.ok(out.every((b) => b.length <= 150));
  assert.equal(out.flat().length, 1000);
  assert.deepEqual(out.flat(), [...VAULTS].sort());
  assert.deepEqual(vaultBatches([], 150), []);
  assert.deepEqual(vaultBatches(VAULTS, 150), vaultBatches([...VAULTS].reverse(), 150), "the same vaults always make the same batches");
});

test("the batch size is a safe number between 20 and 500, default 150", () => {
  assert.equal(vaultBatchSize({}), VAULT_BATCH_DEFAULT);
  assert.equal(vaultBatchSize({ POINTS_VAULT_BATCH: "100" }), 100);
  assert.equal(vaultBatchSize({ POINTS_VAULT_BATCH: "5" }), VAULT_BATCH_DEFAULT);
  assert.equal(vaultBatchSize({ POINTS_VAULT_BATCH: "100000" }), VAULT_BATCH_DEFAULT);
  assert.equal(vaultBatchSize({ POINTS_VAULT_BATCH: "abc" }), VAULT_BATCH_DEFAULT);
});

test("1,000 vaults: calls are batched, every call is bounded in addresses and blocks, and the result equals the unbatched reference", async () => {
  const node = fakeNode();
  const opts = { chunk: 250_000, concurrency: 2, sleep: async () => {} };
  const batched = await fetchVaultLogs(node.request, VAULTS, 0, 999_999, { ...opts, batch: 150 });
  assert.equal(node.calls.length, Math.ceil(1000 / 150) * 4, "7 batches over 4 block windows");
  for (const c of node.calls) {
    assert.ok(c.addresses.length <= 150, "at most 150 addresses a call");
    assert.ok(c.range.to - c.range.from + 1 <= 250_000, "a bounded block window");
  }
  // Every vault is asked about exactly once per block window, never twice, never skipped.
  const asked = new Map<string, number>();
  for (const c of node.calls) for (const a of c.addresses) asked.set(a, (asked.get(a) ?? 0) + 1);
  assert.equal(asked.size, 1000);
  assert.ok([...asked.values()].every((n) => n === 4));
  // The reference: one request for everything (a node with no address limit), filtered the same way.
  const reference = node.logs.filter((l) => VAULTS.includes(l.address)).sort(order);
  assert.equal(batched.length, 3000);
  assert.deepEqual([...batched].sort(order), reference);
  // The copycat contracts never appear: they are in no address filter.
  assert.ok(batched.every((l) => !FAKES.includes(l.address)));
  // And the batch size changes nothing about the result.
  const one = await fetchVaultLogs(fakeNode().request, VAULTS, 0, 999_999, { ...opts, batch: 100_000 });
  assert.deepEqual([...one].sort(order), [...batched].sort(order));
  const small = await fetchVaultLogs(fakeNode().request, VAULTS, 0, 999_999, { ...opts, batch: 100 });
  assert.deepEqual([...small].sort(order), [...batched].sort(order));
});

test("cost grows with real vaults only: 300 copycat emitters add no requests and no results", async () => {
  const withFakes = fakeNode();
  await fetchVaultLogs(withFakes.request, VAULTS.slice(0, 300), 0, 999_999, { chunk: 500_000, batch: 150, sleep: async () => {} });
  assert.equal(withFakes.calls.length, 2 * 2, "2 batches of real vaults over 2 block windows");
  const none = fakeNode();
  assert.deepEqual(await fetchVaultLogs(none.request, [], 0, 999_999, { batch: 150 }), []);
  assert.equal(none.calls.length, 0, "no vaults, no requests");
});

test("batches run one after the other, never together", async () => {
  let inFlight = 0;
  let peak = 0;
  const node = fakeNode();
  const request = async (r: Range, a: string[]) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((res) => setTimeout(res, 1));
    const out = await node.request(r, a);
    inFlight--;
    return out;
  };
  await fetchVaultLogs(request, VAULTS, 0, 999_999, { chunk: 250_000, concurrency: 2, batch: 150 });
  assert.ok(peak <= 2, `at most the paging concurrency (2) at once, saw ${peak}`);
});

test("a rate limit is waited out and a refused range is halved, per batch, with the same result", async () => {
  const node = fakeNode();
  const sleeps: number[] = [];
  let limited = 0;
  let refused = 0;
  const request = async (r: Range, a: string[]) => {
    if (limited < 2) {
      limited++;
      throw new Error("HTTP request failed. Status: 429 Too Many Requests");
    }
    if (r.to - r.from + 1 > 100_000 && refused < 3) {
      refused++;
      throw new Error("query exceeds max block range");
    }
    return node.request(r, a);
  };
  const out = await fetchVaultLogs(request, VAULTS, 0, 999_999, { chunk: 500_000, concurrency: 1, batch: 150, sleep: async (ms) => void sleeps.push(ms) });
  assert.deepEqual(sleeps, [1000, 2000], "growing pauses for a 429");
  assert.equal(refused, 3);
  assert.deepEqual([...out].sort(order), node.logs.filter((l) => VAULTS.includes(l.address)).sort(order));
});

test("a real failure is raised, not swallowed", async () => {
  await assert.rejects(fetchVaultLogs(async () => { throw new Error("bad request"); }, VAULTS.slice(0, 10), 0, 100, { batch: 150 }), /bad request/);
});
