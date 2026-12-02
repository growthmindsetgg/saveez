import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChainEvent } from "../../points/events.ts";
import { epochStart } from "../../points/epoch.ts";
import { FINALITY_SECONDS, WEEK_SECONDS } from "../../points/rules.ts";
import type { AgentPrepare } from "../../points/score.ts";
import type { PointsChain } from "./chain.ts";
import { OutOfTimeError } from "./paging.ts";
import { loadStreakPrior, runPoints, type RunOptions } from "./run.ts";
import type { EpochRecord, PointsStore, ScoreRecord } from "./store.ts";

const ZERO = Date.parse("2026-12-07T00:00:00Z") / 1000;
const T0 = ZERO - 10 * 86_400; // block 0
const CHAIN_ID = 46630;
const A = "0x00000000000000000000000000000000000000a1";
const B = "0x00000000000000000000000000000000000000b2";
const NVDA = "0x0000000000000000000000000000000000001111";
const ROUTER = "0x00000000000000000000000000000000000000f1";
const usdg = (n: number) => BigInt(Math.round(n * 1e6));

const blockAt = (ts: number) => Math.floor((ts - T0) / 2);

let seq = 0;
/** A recurring buy by `person` that many seconds into `epoch`. */
function buy(person: string, epoch: number, sec: number, usd = 50): ChainEvent {
  const ts = epochStart(ZERO, epoch) + sec;
  seq += 1;
  return { kind: "PlanExecuted", block: blockAt(ts), logIndex: seq, tx: `0x${seq}`, ts: T0 + blockAt(ts) * 2, contract: ROUTER, person, asset: NVDA, usd: usdg(usd) };
}

/** A fake chain: block n has time T0 + 2n; the head is at `headTs`. Events come from `events`. */
function fakeChain(events: ChainEvent[], headTs: number, hooks: { failCollect?: (from: number, to: number) => boolean; onLogs?: () => void } = {}): PointsChain & { collects: number } {
  const state = { collects: 0 };
  return {
    get collects() {
      return state.collects;
    },
    async head() {
      const number = blockAt(headTs);
      return { number, ts: T0 + number * 2 };
    },
    async blockTs(n) {
      return T0 + 2 * n;
    },
    async syncVaults(reg, upTo) {
      reg.block = Math.max(reg.block, upTo);
    },
    async logs(from, to, _reg, o) {
      if (o?.shouldStop?.()) throw new OutOfTimeError();
      state.collects += 1;
      hooks.onLogs?.();
      if (hooks.failCollect?.(from, to)) throw new Error("rpc down");
      return events.filter((e) => e.block >= from && e.block <= to);
    },
    async resolve() {
      return { runEmployer: new Map(), giftInfo: new Map() };
    },
    async inputHashes() {
      return new Map();
    },
  };
}

/** A dumb store: maps and a log of every write, so the tests prove what the writer did, not what the store does. */
function fakeStore() {
  const epochs = new Map<string, EpochRecord>();
  const scores = new Map<string, ScoreRecord>();
  const flagged = new Set<string>();
  const log: string[] = [];
  const states = new Map<string, unknown>();
  const store: PointsStore = {
    async getEpoch(c, e) {
      return epochs.get(`${c}:${e}`) ?? null;
    },
    async lastFinalEpoch(c) {
      const finals = [...epochs.values()].filter((r) => r.chainId === c && r.status === "final").map((r) => r.epoch);
      return finals.length ? Math.max(...finals) : null;
    },
    async upsertScores(c, e, rows) {
      log.push(`scores:${e}:${rows.length}`);
      for (const r of rows) scores.set(`${c}:${e}:${r.wallet}`, { ...r, flagged: scores.get(`${c}:${e}:${r.wallet}`)?.flagged ?? false });
    },
    async deleteScoresExcept(c, e, keep) {
      log.push(`prune:${e}`);
      for (const k of [...scores.keys()]) if (k.startsWith(`${c}:${e}:`) && !keep.includes(k.split(":")[2])) scores.delete(k);
    },
    async upsertEpoch(rec) {
      log.push(`epoch:${rec.epoch}:${rec.status}`);
      epochs.set(`${rec.chainId}:${rec.epoch}`, rec);
    },
    async recurringWallets(c, e) {
      return new Set([...scores.entries()].filter(([k, v]) => k.startsWith(`${c}:${e}:`) && (v.breakdown.categories.recurringBuy?.count ?? 0) > 0).map(([k]) => k.split(":")[2]));
    },
    async listPrepares(): Promise<AgentPrepare[]> {
      return [];
    },
    async prunePrepares() {},
    async getState(key) {
      return states.get(key) ?? null;
    },
    async setState(key, value) {
      log.push(`state:${key}`);
      states.set(key, value);
    },
  };
  return { store, epochs, scores, flagged, log, states };
}

const opts = (over: Partial<RunOptions> & Pick<RunOptions, "chain" | "store" | "now">): RunOptions => ({ chainId: CHAIN_ID, zero: ZERO, excluded: new Set([ROUTER]), log: () => {}, ...over });

/** Writes of scores and epochs (not the saved registry, progress and status notes). */
const dataWrites = (f: { log: string[] }) => f.log.filter((l) => !l.startsWith("state:")).length;

/** A moment well inside epoch `e` (the head is also there). */
const mid = (e: number) => epochStart(ZERO, e) + 3 * 86_400;
/** The head has long passed the end of epoch `e`. */
const late = (e: number) => epochStart(ZERO, e + 1) + 2 * 86_400;

test("nothing runs before epoch 0 or when points do not run on the network", async () => {
  const { store, log } = fakeStore();
  const chain = fakeChain([], ZERO);
  assert.equal((await runPoints(opts({ chain, store, now: ZERO - 1 }))).status, "not_started");
  assert.equal((await runPoints(opts({ chain, store, now: ZERO + 5, zero: null }))).status, "not_started");
  assert.equal(log.length, 0);
  assert.equal(chain.collects, 0);
});

test("idempotent: running a closed week twice leaves the same rows and the same hashes, and the second run writes nothing", async () => {
  const f = fakeStore();
  const events = [buy(A, 0, 1000), buy(B, 0, 90_000, 20)];
  const now = late(0);
  const chain = fakeChain(events, now);
  const first = await runPoints(opts({ chain, store: f.store, now, mode: "close" }));
  assert.equal(first.status, "ok");
  assert.equal(first.closed[0].result, "final");
  const snapshot = JSON.stringify([...f.scores.entries()]);
  const epochRow = { ...f.epochs.get(`${CHAIN_ID}:0`) };
  const writes = dataWrites(f);
  const second = await runPoints(opts({ chain, store: f.store, now, mode: "close" }));
  assert.equal(dataWrites(f), writes, "no store writes on the second run");
  assert.deepEqual(second.closed, []); // nothing left to close
  assert.equal(JSON.stringify([...f.scores.entries()]), snapshot);
  assert.deepEqual(f.epochs.get(`${CHAIN_ID}:0`), epochRow);
  assert.equal(f.scores.size, 2);
});

test("the running week is provisional and a second run replaces it with the same result", async () => {
  const f = fakeStore();
  const now = mid(0);
  const chain = fakeChain([buy(A, 0, 1000)], now);
  const one = await runPoints(opts({ chain, store: f.store, now }));
  assert.equal(one.current?.result, "provisional");
  const hash = f.epochs.get(`${CHAIN_ID}:0`)?.scoresHash;
  const two = await runPoints(opts({ chain, store: f.store, now }));
  assert.equal(two.current?.result, "provisional");
  assert.equal(f.epochs.get(`${CHAIN_ID}:0`)?.scoresHash, hash);
  assert.equal(f.scores.size, 1);
});

test("a provisional recompute replaces the rows and removes a wallet that no longer scores; a reviewer's flag survives", async () => {
  const f = fakeStore();
  const now = mid(0);
  await runPoints(opts({ chain: fakeChain([buy(A, 0, 1000), buy(B, 0, 2000)], now), store: f.store, now }));
  assert.equal(f.scores.size, 2);
  f.scores.set(`${CHAIN_ID}:0:${A}`, { ...(f.scores.get(`${CHAIN_ID}:0:${A}`) as ScoreRecord), flagged: true });
  await runPoints(opts({ chain: fakeChain([buy(A, 0, 1000, 80)], now), store: f.store, now }));
  assert.equal(f.scores.size, 1);
  assert.ok(f.scores.has(`${CHAIN_ID}:0:${A}`));
  assert.equal(f.scores.get(`${CHAIN_ID}:0:${A}`)?.flagged, true);
  assert.ok((f.scores.get(`${CHAIN_ID}:0:${A}`)?.points ?? 0) > 0);
});

test("missed weeks catch up oldest first, a few per run, and the current week is refreshed", async () => {
  const f = fakeStore();
  const now = mid(5);
  const events = [0, 1, 2, 3, 4, 5].map((e) => buy(A, e, 5000));
  const chain = fakeChain(events, now);
  const r1 = await runPoints(opts({ chain, store: f.store, now, maxEpochs: 3 }));
  assert.deepEqual(
    r1.closed.map((c) => [c.epoch, c.result]),
    [
      [0, "final"],
      [1, "final"],
      [2, "final"],
    ],
  );
  assert.equal(r1.remaining, 2);
  assert.equal(r1.current?.epoch, 5);
  const order = f.log.filter((l) => l.startsWith("epoch:")).map((l) => l.split(":")[1]);
  assert.deepEqual(order.slice(0, 3), ["0", "1", "2"]);
  const r2 = await runPoints(opts({ chain, store: f.store, now, maxEpochs: 3 }));
  assert.deepEqual(
    r2.closed.map((c) => c.epoch),
    [3, 4],
  );
  assert.equal(r2.remaining, 0);
  assert.equal(await f.store.lastFinalEpoch(CHAIN_ID), 4);
});

test("the streak bonus grows week by week from the stored previous weeks", async () => {
  const f = fakeStore();
  const now = mid(3);
  const chain = fakeChain([0, 1, 2].map((e) => buy(A, e, 5000)), now);
  await runPoints(opts({ chain, store: f.store, now }));
  const streaks = [0, 1, 2].map((e) => f.scores.get(`${CHAIN_ID}:${e}:${A}`)?.breakdown.streak.points);
  assert.deepEqual(streaks, [10, 20, 30]);
  assert.equal((await loadStreakPrior(f.store, CHAIN_ID, 3)).get(A), 3);
  assert.equal((await loadStreakPrior(f.store, CHAIN_ID, 0)).size, 0);
});

test("a final epoch is never overwritten: a recheck that matches is final_ok, one that differs alerts, and neither writes", async () => {
  const f = fakeStore();
  const now = late(0);
  const e1 = buy(A, 0, 1000);
  const e2 = buy(B, 0, 2000);
  await runPoints(opts({ chain: fakeChain([e1], now), store: f.store, now, mode: "close" }));
  const before = JSON.stringify([...f.scores.entries(), ...f.epochs.entries()]);
  const writes = dataWrites(f);
  const same = await runPoints(opts({ chain: fakeChain([e1], now), store: f.store, now, mode: "close", recheckFinal: true }));
  assert.equal(same.closed[0].result, "final_ok");
  assert.deepEqual(same.alerts, []);
  const diff = await runPoints(opts({ chain: fakeChain([e1, e2], now), store: f.store, now, mode: "close", recheckFinal: true }));
  assert.equal(diff.closed[0].result, "final_mismatch");
  assert.equal(diff.alerts.length, 1);
  assert.equal(dataWrites(f), writes, "nothing was written");
  assert.equal(JSON.stringify([...f.scores.entries(), ...f.epochs.entries()]), before);
  assert.equal(f.scores.size, 1);
  assert.equal(f.epochs.get(`${CHAIN_ID}:0`)?.status, "final");
});

test("without a recheck a final epoch is not even read from the chain", async () => {
  const f = fakeStore();
  const now = late(0);
  await runPoints(opts({ chain: fakeChain([buy(A, 0, 1000)], now), store: f.store, now, mode: "close" }));
  const chain = fakeChain([], now);
  const again = await runPoints(opts({ chain, store: f.store, now, mode: "close" }));
  assert.deepEqual(again.closed, []);
  assert.equal(chain.collects, 0);
});

test("failure then retry: a failed week stops the later ones and the next run finishes with the same inputs", async () => {
  const f = fakeStore();
  const now = mid(3);
  const events = [0, 1, 2].map((e) => buy(A, e, 5000));
  let down = true;
  const lookback1 = blockAt(epochStart(ZERO, 1) - 86_400);
  const range1 = (from: number) => Math.abs(from - lookback1) <= 2;
  const chain = fakeChain(events, now, { failCollect: (from) => down && range1(from) });
  const r1 = await runPoints(opts({ chain, store: f.store, now }));
  assert.equal(r1.status, "error");
  assert.deepEqual(
    r1.closed.map((c) => [c.epoch, c.result]),
    [
      [0, "final"],
      [1, "error"],
    ],
  );
  assert.equal(await f.store.lastFinalEpoch(CHAIN_ID), 0);
  assert.equal(f.epochs.has(`${CHAIN_ID}:2`), false);
  down = false;
  const r2 = await runPoints(opts({ chain, store: f.store, now }));
  assert.equal(r2.status, "ok");
  assert.deepEqual(
    r2.closed.map((c) => [c.epoch, c.result]),
    [
      [1, "final"],
      [2, "final"],
    ],
  );
});

test("a week is only final when the head is far past its end, and only after the week before it is final", async () => {
  const f = fakeStore();
  // The head is just 100 blocks past the end of epoch 0: closed but not final.
  const endBlock = blockAt(epochStart(ZERO, 1));
  const nowFresh = T0 + 2 * (endBlock + 100);
  const r1 = await runPoints(opts({ chain: fakeChain([buy(A, 0, 1000)], nowFresh), store: f.store, now: nowFresh, mode: "close" }));
  assert.equal(r1.closed[0].result, "provisional");
  assert.ok(200 < FINALITY_SECONDS);
  assert.equal(await f.store.lastFinalEpoch(CHAIN_ID), null);
  // Later the head moves on and the same run finalises it.
  const now = late(0);
  const r2 = await runPoints(opts({ chain: fakeChain([buy(A, 0, 1000)], now), store: f.store, now, mode: "close" }));
  assert.equal(r2.closed[0].result, "final");
  assert.equal(WEEK_SECONDS, 604_800);
});

test("running out of time is partial, not an error: the reading progress is saved and the next run continues from it", async () => {
  const f = fakeStore();
  const now = late(0);
  const events = [buy(A, 0, 1000), buy(B, 0, 200_000, 20)];
  const calls: number[] = [];
  const chain = fakeChain(events, now, { onLogs: () => calls.push(1) });
  // A clock that moves 100 ms on every reading: a 250 ms budget runs out after a few segments.
  let t = 0;
  const clock = () => (t += 100);
  const r1 = await runPoints(opts({ chain, store: f.store, now, mode: "close", segment: 50_000, budgetMs: 250, clock }));
  assert.equal(r1.status, "partial");
  assert.equal(r1.closed[0].result, "out_of_time");
  assert.equal(f.epochs.has(`${CHAIN_ID}:0`), false, "nothing is committed for an unfinished epoch");
  assert.ok(f.states.has(`points:progress:${CHAIN_ID}:0`), "progress was saved");
  const first = calls.length;
  assert.ok(first >= 1 && first < 8);
  // The next run has the time and finishes; it does not read the segments again.
  const r2 = await runPoints(opts({ chain, store: f.store, now, mode: "close", segment: 50_000 }));
  assert.equal(r2.status, "ok");
  assert.equal(r2.closed[0].result, "final");
  assert.equal(calls.length, 7, "every segment of the epoch was read exactly once over the two runs");
  // The result equals a run that was never interrupted.
  const g = fakeStore();
  await runPoints(opts({ chain: fakeChain(events, now), store: g.store, now, mode: "close", segment: 50_000 }));
  assert.equal(f.epochs.get(`${CHAIN_ID}:0`)?.scoresHash, g.epochs.get(`${CHAIN_ID}:0`)?.scoresHash);
  assert.equal(f.epochs.get(`${CHAIN_ID}:0`)?.eventsHash, g.epochs.get(`${CHAIN_ID}:0`)?.eventsHash);
});

test("overlapping runs: an epoch finalised while another run was reading is not overwritten with provisional data", async () => {
  const f = fakeStore();
  const now = mid(0);
  const events = [buy(A, 0, 1000)];
  let fired = false;
  const chain = fakeChain(events, now, {
    onLogs: () => {
      if (fired) return;
      fired = true;
      // Another run finishes the epoch while this one is still reading the chain.
      f.epochs.set(`${CHAIN_ID}:0`, { chainId: CHAIN_ID, epoch: 0, startsAt: new Date(ZERO * 1000).toISOString(), endsAt: new Date((ZERO + WEEK_SECONDS) * 1000).toISOString(), fromBlock: 1, toBlock: 2, rulesVersion: 2, status: "final", eventsHash: "x", scoresHash: "y" });
    },
  });
  const r = await runPoints(opts({ chain, store: f.store, now, mode: "refresh" }));
  assert.equal(r.current?.result, "skipped_final");
  assert.equal(f.epochs.get(`${CHAIN_ID}:0`)?.status, "final");
  assert.equal(f.epochs.get(`${CHAIN_ID}:0`)?.scoresHash, "y");
  assert.equal(f.scores.size, 0, "no score row was written");
});

test("a changed epoch numbering is refused, never overwritten", async () => {
  const f = fakeStore();
  const now = mid(1);
  f.epochs.set(`${CHAIN_ID}:1`, { chainId: CHAIN_ID, epoch: 1, startsAt: "2026-01-05T00:00:00.000Z", endsAt: "2026-01-12T00:00:00.000Z", fromBlock: 1, toBlock: 2, rulesVersion: 2, status: "provisional", eventsHash: "x", scoresHash: "y" });
  const r = await runPoints(opts({ chain: fakeChain([buy(A, 1, 1000)], now), store: f.store, now, mode: "refresh" }));
  assert.equal(r.current?.result, "error");
  assert.ok(r.current?.error?.includes("numbering"));
  assert.equal(f.scores.size, 0);
  assert.equal(f.epochs.get(`${CHAIN_ID}:1`)?.scoresHash, "y");
});
