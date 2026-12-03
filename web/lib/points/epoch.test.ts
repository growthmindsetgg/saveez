import { test } from "node:test";
import assert from "node:assert/strict";
import { blockWindow, closedAfter, epochAt, epochEnd, epochStart, epochZero, firstBlockAtOrAfter, isFinalizable, isMondayStart, mondayOf } from "./epoch.ts";
import { FINALITY_SECONDS, LOOKBACK_SECONDS, POINTS_GENESIS, WEEK_SECONDS } from "./rules.ts";

const utc = (iso: string) => Date.parse(iso) / 1000;

test("both genesis Mondays are Monday 00:00 UTC; mainnet starts 7 Dec 2026 (owner decision)", () => {
  assert.equal(POINTS_GENESIS.robinhood, "2026-12-07T00:00:00Z");
  const main = epochZero("robinhood");
  assert.ok(main !== null && isMondayStart(main));
  assert.equal(main, utc("2026-12-07T00:00:00Z"));
  const zero = epochZero("robinhood-testnet");
  assert.ok(zero !== null && isMondayStart(zero));
  assert.equal(new Date((zero as number) * 1000).getUTCDay(), 1);
});

test("POINTS_EPOCH0 overrides the constant only when it is a Monday 00:00 UTC", () => {
  assert.equal(epochZero("robinhood", { POINTS_EPOCH0: "2027-01-04T00:00:00Z" }), utc("2027-01-04T00:00:00Z"));
  // A bad value is ignored and the constant stays.
  assert.equal(epochZero("robinhood", { POINTS_EPOCH0: "2027-01-05T00:00:00Z" }), utc("2026-12-07T00:00:00Z")); // a Tuesday: ignored
  assert.equal(epochZero("robinhood", { POINTS_EPOCH0: "2027-01-04T00:00:01Z" }), utc("2026-12-07T00:00:00Z"));
  assert.equal(epochZero("robinhood-testnet", { POINTS_EPOCH0: "nonsense" }), utc(POINTS_GENESIS["robinhood-testnet"] as string));
});

test("mondayOf: month, year and daylight saving boundaries (UTC only)", () => {
  assert.equal(mondayOf(utc("2026-12-02T13:00:00Z")), utc("2026-11-30T00:00:00Z")); // across a month end
  assert.equal(mondayOf(utc("2026-12-31T23:59:59Z")), utc("2026-12-28T00:00:00Z"));
  assert.equal(mondayOf(utc("2027-01-03T23:59:59Z")), utc("2026-12-28T00:00:00Z")); // Sunday, still last year's week
  assert.equal(mondayOf(utc("2027-01-04T00:00:00Z")), utc("2027-01-04T00:00:00Z")); // the new week starts exactly
  assert.equal(mondayOf(utc("2026-11-01T23:59:59Z")), utc("2026-10-26T00:00:00Z")); // US clocks go back that day
  assert.equal(mondayOf(utc("2026-03-29T01:30:00Z")), utc("2026-03-23T00:00:00Z")); // EU clocks go forward that day
  assert.equal(mondayOf(utc("2024-02-29T12:00:00Z")), utc("2024-02-26T00:00:00Z")); // leap day
  // Every Monday start is exactly one week apart, DST or not.
  assert.equal(utc("2026-11-02T00:00:00Z") - utc("2026-10-26T00:00:00Z"), WEEK_SECONDS);
});

test("epochs are half open: the first second belongs to the epoch, the end second to the next", () => {
  const zero = utc("2026-12-07T00:00:00Z");
  assert.equal(epochStart(zero, 0), zero);
  assert.equal(epochEnd(zero, 0), utc("2026-12-14T00:00:00Z"));
  assert.equal(epochEnd(zero, 3), epochStart(zero, 4));
  assert.equal(epochAt(zero, zero - 1), -1);
  assert.equal(epochAt(zero, zero), 0);
  assert.equal(epochAt(zero, epochEnd(zero, 0) - 1), 0);
  assert.equal(epochAt(zero, epochEnd(zero, 0)), 1);
});

test("closedAfter: epochs over and not yet final, oldest first, limited", () => {
  const zero = utc("2026-12-07T00:00:00Z");
  const now = epochStart(zero, 6) + 3600; // inside epoch 6
  assert.deepEqual(closedAfter(zero, now, null, 10), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(closedAfter(zero, now, 2, 10), [3, 4, 5]);
  assert.deepEqual(closedAfter(zero, now, null, 2), [0, 1]);
  assert.deepEqual(closedAfter(zero, now, 5, 10), []);
  assert.deepEqual(closedAfter(zero, zero + 10, null, 10), []);
});

/** A fake chain: block n has timestamp t0 + 2n seconds. */
const t0 = utc("2026-12-01T00:00:00Z");
const tsOf = async (n: number) => t0 + 2 * n;

test("firstBlockAtOrAfter finds the first block at or after a time", async () => {
  assert.equal(await firstBlockAtOrAfter(t0, 1000, tsOf), 0);
  assert.equal(await firstBlockAtOrAfter(t0 + 1, 1000, tsOf), 1);
  assert.equal(await firstBlockAtOrAfter(t0 + 2, 1000, tsOf), 1);
  assert.equal(await firstBlockAtOrAfter(t0 + 2000, 1000, tsOf), 1000);
  assert.equal(await firstBlockAtOrAfter(t0 + 2001, 1000, tsOf), 1001); // newer than the head
  assert.equal(await firstBlockAtOrAfter(t0 - 50, 1000, tsOf), 0);
});

test("blockWindow: the first block at the start and the last block before the end; no overlap with the next epoch", async () => {
  const zero = utc("2026-12-07T00:00:00Z");
  const start = epochStart(zero, 0);
  const end = epochEnd(zero, 0);
  const head = { number: 1_000_000, ts: t0 + 2 * 1_000_000 };
  const w = await blockWindow(start, end, head, tsOf);
  assert.equal(w.complete, true);
  assert.ok((await tsOf(w.fromBlock)) >= start && (await tsOf(w.fromBlock - 1)) < start);
  assert.ok((await tsOf(w.toBlock)) < end && (await tsOf(w.toBlock + 1)) >= end);
  assert.ok((await tsOf(w.lookbackBlock)) >= start - LOOKBACK_SECONDS && (await tsOf(w.lookbackBlock - 1)) < start - LOOKBACK_SECONDS);
  // The next epoch starts right after this one's last block.
  const next = await blockWindow(end, epochEnd(zero, 1), head, tsOf);
  assert.equal(next.fromBlock, w.toBlock + 1);
});

test("blockWindow of a running epoch ends at the head and is not complete or final", async () => {
  const zero = utc("2026-12-07T00:00:00Z");
  const start = epochStart(zero, 0);
  const headNumber = Math.floor((start + 3 * 86_400 - t0) / 2);
  const head = { number: headNumber, ts: t0 + 2 * headNumber };
  const w = await blockWindow(start, epochEnd(zero, 0), head, tsOf);
  assert.equal(w.complete, false);
  assert.equal(w.toBlock, headNumber);
  assert.equal(isFinalizable(w, { number: headNumber + 10_000, ts: head.ts + 10 * FINALITY_SECONDS }, epochEnd(zero, 0)), false);
});

test("finality: final only when over, the head is a margin of TIME past the end, and the finalized block (if the node has one) passed the last block", () => {
  const w = { complete: true, toBlock: 5000 };
  const end = 1_000_000;
  const head = (ts: number, finalized?: number) => ({ number: 99_999, ts, finalized });
  assert.equal(isFinalizable(w, head(end + FINALITY_SECONDS - 1), end), false);
  assert.equal(isFinalizable(w, head(end + FINALITY_SECONDS), end), true);
  // The margin is time, so it does not depend on the block time of the chain.
  assert.equal(isFinalizable({ complete: true, toBlock: 90_000_000 }, head(end + FINALITY_SECONDS), end), true);
  assert.equal(isFinalizable(w, head(end + FINALITY_SECONDS, 4999), end), false);
  assert.equal(isFinalizable(w, head(end + FINALITY_SECONDS, 5000), end), true);
  assert.equal(isFinalizable({ complete: false, toBlock: 5000 }, head(end + 10 * FINALITY_SECONDS), end), false);
});
