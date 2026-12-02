import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { MIN_WINDOW, clearLogScanCache, scanLogs } from "./log-scan.ts";

/** Log searches the public RPC accepts: bounded windows from the deployment block (audit R2-C02, I-08, P-08). */

beforeEach(() => clearLogScanCache());

/** A fake node holding one log per listed block; it refuses any range wider than `maxRange`. */
function node(head: bigint, logAt: bigint[], maxRange = 10_000_000n) {
  const calls: [bigint, bigint][] = [];
  return {
    calls,
    getBlockNumber: async () => head,
    getLogs: async (from: bigint, to: bigint) => {
      calls.push([from, to]);
      if (to - from + 1n > maxRange) throw new Error("range too large");
      return logAt.filter((b) => b >= from && b <= to);
    },
  };
}

test("finds logs from the deployment block to the head, newest window first, in bounded windows", async () => {
  const n = node(160_000_000n, [159_000_000n, 159_900_000n]);
  const r = await scanLogs({ key: "a", startBlock: 150_000_000n, ...n });
  assert.deepEqual(r.logs.sort(), [159_000_000n, 159_900_000n]);
  assert.equal(r.complete, true);
  assert.ok(n.calls.every(([f, t]) => t - f + 1n <= 10_000_000n), "no window over the node limit");
  assert.equal(n.calls[0][1], 160_000_000n, "newest window first");
  assert.equal(n.calls.at(-1)![0], 150_000_000n, "stops at the deployment block");
});

test("a node that refuses wide ranges is answered with narrower ones", async () => {
  const n = node(160_000_000n, [159_999_000n, 155_000_000n], 1_000_000n);
  const r = await scanLogs({ key: "b", startBlock: 154_000_000n, ...n });
  assert.equal(r.complete, true);
  assert.equal(r.logs.length, 2);
});

test("a node that refuses everything gives a partial result, never an exception", async () => {
  const n = { getBlockNumber: async () => 100n, getLogs: async () => { throw new Error("no"); } };
  const r = await scanLogs({ key: "c", startBlock: 0n, ...n });
  assert.deepEqual(r, { logs: [], complete: false });
});

test("when the node gives up half way the newest logs are kept and it says incomplete", async () => {
  // Fails for anything below block 158,000,000 whatever the window.
  const head = 160_000_000n;
  const getLogs = async (from: bigint, to: bigint) => {
    if (from < 158_000_000n) throw new Error("pruned");
    return from <= 159_500_000n && to >= 159_500_000n ? [159_500_000n] : [];
  };
  const r = await scanLogs({ key: "d", startBlock: 100_000_000n, getBlockNumber: async () => head, getLogs });
  assert.deepEqual(r.logs, [159_500_000n]);
  assert.equal(r.complete, false);
});

test("a second search reads only the blocks since the first", async () => {
  const logs = [149_500_000n];
  let head = 150_000_000n;
  const calls: [bigint, bigint][] = [];
  const io = {
    getBlockNumber: async () => head,
    getLogs: async (f: bigint, t: bigint) => {
      calls.push([f, t]);
      return logs.filter((b) => b >= f && b <= t);
    },
  };
  const first = await scanLogs({ key: "e", startBlock: 140_000_000n, ...io });
  assert.equal(first.logs.length, 1);
  calls.length = 0;
  logs.push(150_000_500n);
  head = 150_001_000n;
  const second = await scanLogs({ key: "e", startBlock: 140_000_000n, ...io });
  assert.equal(second.logs.length, 2);
  assert.equal(second.complete, true);
  assert.deepEqual(calls, [[150_000_001n, 150_001_000n]]);
});

test("with no deployment block only the last windows are read, so it cannot run for ever", async () => {
  const n = node(1_000_000_000n, []);
  const r = await scanLogs({ key: "f", maxWindows: 3, ...n });
  assert.ok(n.calls.length <= 3 + 1);
  assert.equal(typeof r.complete, "boolean");
  assert.ok(MIN_WINDOW > 0n);
});
