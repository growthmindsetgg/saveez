import { test } from "node:test";
import assert from "node:assert/strict";
import { MIN_CHUNK, chunkRange, classifyError, fetchPaged, type Range } from "./paging.ts";

test("chunkRange cuts [from, to] into ordered pieces with no gap and no overlap", () => {
  assert.deepEqual(chunkRange(0, 9, 4), [
    { from: 0, to: 3 },
    { from: 4, to: 7 },
    { from: 8, to: 9 },
  ]);
  assert.deepEqual(chunkRange(5, 5, 100), [{ from: 5, to: 5 }]);
  assert.deepEqual(chunkRange(10, 9, 4), []);
  const pieces = chunkRange(1000, 2_400_000, 50_000);
  assert.equal(pieces[0].from, 1000);
  assert.equal(pieces[pieces.length - 1].to, 2_400_000);
  for (let i = 1; i < pieces.length; i++) assert.equal(pieces[i].from, pieces[i - 1].to + 1);
});

test("fetchPaged returns results in block order whatever finishes first, up to the concurrency", async () => {
  let inFlight = 0;
  let peak = 0;
  const out = await fetchPaged<number>(
    async (r) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((res) => setTimeout(res, r.from === 0 ? 20 : 1)); // the first chunk is the slowest
      inFlight--;
      return [r.from];
    },
    0,
    39,
    { chunk: 10, concurrency: 3 },
  );
  assert.deepEqual(out, [0, 10, 20, 30]);
  assert.ok(peak <= 3);
});

test("a range the node refuses is halved and retried; a refusal at the smallest size is raised", async () => {
  const seen: Range[] = [];
  const out = await fetchPaged<number>(
    async (r) => {
      seen.push(r);
      if (r.to - r.from + 1 > 4000) throw new Error("range too large");
      return Array.from({ length: 1 }, () => r.from);
    },
    0,
    9999,
    { chunk: 10_000, concurrency: 1 },
  );
  assert.deepEqual(out, [0, 2500, 5000, 7500]); // 10,000 -> 5,000 -> 2,500, in order, nothing lost or repeated
  assert.ok(seen.length > 4);
  await assert.rejects(
    fetchPaged<number>(async () => Promise.reject(new Error("always")), 0, MIN_CHUNK - 1, { chunk: MIN_CHUNK }),
    /always/,
  );
});

test("fetchPaged stops when out of time", async () => {
  await assert.rejects(fetchPaged<number>(async () => [1], 0, 100, { chunk: 10, shouldStop: () => true }), /out of time/);
});

test("classifyError: size problems shrink the range, 429 waits, anything else is raised", () => {
  assert.equal(classifyError(new Error("query exceeds max block range 10000")), "range");
  assert.equal(classifyError(new Error("Log response size exceeded")), "range");
  assert.equal(classifyError(new Error("the request timed out")), "range");
  assert.equal(classifyError(new Error("RPC Request failed. Status: 429 Details: Too Many Requests")), "rate");
  assert.equal(classifyError({ status: 429, message: "x" }), "rate");
  assert.equal(classifyError(new Error("execution reverted")), "other");
});

test("a rate limit is waited out with growing pauses at the same size, never split", async () => {
  const pauses: number[] = [];
  let calls = 0;
  const seen: Range[] = [];
  const out = await fetchPaged<number>(
    async (r) => {
      seen.push(r);
      calls++;
      if (calls <= 3) throw new Error("Status: 429 Too Many Requests");
      return [r.from];
    },
    0,
    9999,
    { chunk: 10_000, sleep: async (ms) => void pauses.push(ms) },
  );
  assert.deepEqual(out, [0]);
  assert.deepEqual(pauses, [1000, 2000, 4000]);
  assert.ok(seen.every((r) => r.from === 0 && r.to === 9999), "never split on a 429");
  // It gives up after the retries and says why.
  await assert.rejects(
    fetchPaged<number>(async () => Promise.reject(new Error("429 Too Many Requests")), 0, 100, { chunk: 100, sleep: async () => {} }),
    /429/,
  );
});

test("an error that is neither size nor rate is raised without retries", async () => {
  let calls = 0;
  await assert.rejects(
    fetchPaged<number>(async () => {
      calls++;
      throw new Error("execution reverted");
    }, 0, 99_999, { chunk: 100_000, sleep: async () => {} }),
    /reverted/,
  );
  assert.equal(calls, 1);
});
