import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_MAX_BLOCK_AGE_SECONDS,
  DEFAULT_MAX_TX_PER_DAY,
  LOCK_KEY,
  LOCK_TTL_SECONDS,
  MAX_PER_OWNER,
  MAX_TX_PER_INVOCATION,
  MAX_TX_PER_RUN,
  STEP_CAP,
  acquireLock,
  addDailyTx,
  advanceScan,
  chainHealth,
  dailyTxLeft,
  executeRun,
  maxBlockAgeSeconds,
  maxTxPerDay,
  memoryLockStore,
  needsScan,
  newCounters,
  parseMemory,
  readChainHealth,
  runPages,
  scanWindow,
  scheduleDecision,
  withLock,
  type ChainHealth,
  type LockStore,
  type PageOutcome,
  type RunResult,
  type ScanState,
  type Target,
} from "./keeper.ts";

/**
 * Mainnet readiness items A (throughput: pages, one run at a time, time budget, daily cap) and G (chain-stall
 * guard) for the trigger bot. The route (app/api/keeper/route.ts) wires these pure helpers to the chain and the
 * database; the tests drive them with fakes.
 */

const NOW = 2_000_000_000;
const fresh = (): Promise<ChainHealth> => Promise.resolve({ ok: true, blockNumber: 1n, ageSeconds: 1, maxAgeSeconds: 300 });

// ---- item G: chain-stall guard

test("G: KEEPER_MAX_BLOCK_AGE_SECONDS defaults to 5 minutes and is kept within 60 to 1800 seconds", () => {
  assert.equal(DEFAULT_MAX_BLOCK_AGE_SECONDS, 300);
  assert.equal(maxBlockAgeSeconds(undefined), 300);
  assert.equal(maxBlockAgeSeconds(""), 300);
  assert.equal(maxBlockAgeSeconds("abc"), 300);
  assert.equal(maxBlockAgeSeconds("-5"), 300);
  assert.equal(maxBlockAgeSeconds("1.5"), 300);
  assert.equal(maxBlockAgeSeconds("120"), 120);
  assert.equal(maxBlockAgeSeconds(" 600 "), 600);
  assert.equal(maxBlockAgeSeconds("5"), 60, "too low is raised to the floor");
  assert.equal(maxBlockAgeSeconds("999999"), 1800, "too high is lowered to the ceiling");
});

test("G: a latest block older than the threshold is a stall; a fresh one, or one a little ahead of the clock, is fine", () => {
  assert.deepEqual(chainHealth({ number: 10n, timestamp: NOW - 30 }, NOW, 300), { ok: true, blockNumber: 10n, ageSeconds: 30, maxAgeSeconds: 300 });
  assert.equal(chainHealth({ number: 10n, timestamp: NOW - 300 }, NOW, 300).ok, true, "exactly at the threshold still runs");
  const stalled = chainHealth({ number: 10n, timestamp: NOW - 301 }, NOW, 300);
  assert.equal(stalled.ok, false);
  assert.equal(!stalled.ok && stalled.reason, "chain-stalled");
  assert.equal(!stalled.ok && stalled.ageSeconds, 301);
  assert.match(!stalled.ok ? stalled.message : "", /301 s old, more than 300 s/);
  // The chain's clock ran about 83 s ahead of a test PC: never a negative age, never a false alarm.
  assert.deepEqual(chainHealth({ number: 11n, timestamp: NOW + 83 }, NOW, 300), { ok: true, blockNumber: 11n, ageSeconds: 0, maxAgeSeconds: 300 });
});

test("G: a block that cannot be read is a skip too (fail closed)", async () => {
  const h = await readChainHealth(() => Promise.reject(new Error("rpc down")), NOW, 300);
  assert.equal(h.ok, false);
  assert.equal(!h.ok && h.reason, "chain-unreadable");
  assert.equal(chainHealth(undefined, NOW, 300).ok, false);
  assert.equal((await readChainHealth(async () => ({ number: 5n, timestamp: NOW - 10 }), NOW, 300)).ok, true);
});

test("G: a stalled chain before the first page sends nothing and reads nothing", async () => {
  let pages = 0;
  const r = await runPages({
    maxTx: 100,
    health: async () => chainHealth({ number: 9n, timestamp: NOW - 3600 }, NOW, 300),
    page: async () => (pages++, { sent: [], drop: [], more: false }),
    shouldStop: () => false,
  });
  assert.equal(pages, 0);
  assert.equal(r.pages, 0);
  assert.equal(r.stopped, "chain-stalled");
  assert.deepEqual(r.sent, []);
  assert.equal(r.health?.ok, false);
});

test("G: a stall that starts mid-run stops before the next page's sends", async () => {
  let checks = 0;
  const r = await runPages({
    maxTx: 100,
    health: async () => (++checks <= 2 ? { ok: true, blockNumber: BigInt(checks), ageSeconds: 1, maxAgeSeconds: 300 } : chainHealth(undefined, NOW, 300)),
    page: async (i) => ({ sent: [{ kind: "buy", id: `p${i}`, hash: "0x1" }], drop: [], more: true }),
    shouldStop: () => false,
  });
  assert.equal(r.pages, 2);
  assert.equal(r.stopped, "chain-unreadable");
  assert.deepEqual(
    r.sent.map((s) => s.id),
    ["p0", "p1"],
  );
});

// ---- item A: pages, caps and time budget

/** A page source with `due` targets of one kind spread over windows of `window`, sending through the real executeRun. */
function backlog(due: number, window: number) {
  const done = new Set<string>();
  const counters = newCounters();
  let scan: ScanState = { cursor: 1, scanned: 0, total: Number.MAX_SAFE_INTEGER, done: false };
  const reads: number[][] = [];
  const page = async (index: number, budget: number): Promise<PageOutcome> => {
    if (!needsScan(scan, index)) return { sent: [], drop: [], more: false };
    const win = scanWindow(scan.cursor, due, window);
    reads.push(win.ids);
    // Each target belongs to its own owner, so only the page and step caps matter.
    const queue: Target[] = win.ids.filter((id) => !done.has(String(id))).map((id) => ({ kind: "buy", id: String(id), owner: `w${id}`, dueAt: id }));
    const out = await executeRun({
      queues: [[], queue, [], []],
      book: {},
      now: NOW,
      skip: () => {},
      maxTx: budget,
      counters,
      send: async (t) => (done.add(t.id), { hash: `0x${t.id}` }),
    });
    scan = advanceScan(scan, win.ids.length, win.next, due, out.capped.includes("buy"));
    return { sent: out.sent, drop: out.drop, more: needsScan(scan, index + 1) };
  };
  return { page, done, reads };
}

test("A: a backlog larger than one page is worked through in pages until no due work remains", async () => {
  const b = backlog(40, 300);
  const r = await runPages({ maxTx: MAX_TX_PER_INVOCATION, health: fresh, page: b.page, shouldStop: () => false });
  assert.equal(r.stopped, "done");
  assert.equal(b.done.size, 40, "every due buy ran in this one call");
  // 15 buys a page (the step cap), so three pages; the capped window is read again each time.
  assert.equal(r.pages, Math.ceil(40 / STEP_CAP.buy));
  assert.ok(r.sent.every((s) => s.hash));
  assert.equal(new Set(r.sent.map((s) => s.id)).size, 40, "nothing is sent twice");
});

test("A: the scan moves window by window and stops after going round once", async () => {
  const b = backlog(10, 4);
  const r = await runPages({ maxTx: MAX_TX_PER_INVOCATION, health: fresh, page: b.page, shouldStop: () => false });
  assert.equal(r.stopped, "done");
  assert.deepEqual(b.reads, [
    [1, 2, 3, 4],
    [5, 6, 7, 8],
    [9, 10, 1, 2],
  ]);
  assert.equal(b.done.size, 10);
});

test("A: one call never sends more than MAX_TX_PER_INVOCATION, whatever the backlog", async () => {
  const b = backlog(1000, 300);
  const r = await runPages({ maxTx: MAX_TX_PER_INVOCATION, health: fresh, page: b.page, shouldStop: () => false });
  assert.equal(r.stopped, "tx-cap");
  assert.equal(r.sent.filter((s) => s.hash).length, MAX_TX_PER_INVOCATION);
});

test("A: the last page only gets what is left of the call's send budget", async () => {
  const budgets: number[] = [];
  const r = await runPages({
    maxTx: 30,
    health: fresh,
    page: async (i, budget) => (budgets.push(budget), { sent: Array.from({ length: budget }, (_, k) => ({ kind: "buy", id: `${i}-${k}`, hash: "0x1" }) as RunResult), drop: [], more: true }),
    shouldStop: () => false,
  });
  assert.deepEqual(budgets, [MAX_TX_PER_RUN, 30 - MAX_TX_PER_RUN]);
  assert.equal(r.stopped, "tx-cap");
});

test("A: the time budget stops new pages, and executeRun stops new sends mid-page", async () => {
  let pages = 0;
  let stop = false;
  const r = await runPages({
    maxTx: 100,
    health: fresh,
    page: async () => {
      pages++;
      stop = true; // the budget runs out during the first page
      return { sent: [{ kind: "payday", id: "1", hash: "0x1" }], drop: [], more: true };
    },
    shouldStop: () => stop,
  });
  assert.equal(pages, 1);
  assert.equal(r.stopped, "time-budget");
  // Inside a page: targets after the deadline are skipped as "time-limit", nothing is sent for them.
  const skipped: string[] = [];
  let sends = 0;
  await executeRun({
    queues: [[], Array.from({ length: 5 }, (_, i) => ({ kind: "buy", id: `b${i}`, owner: `o${i}` }) as Target)],
    book: {},
    now: NOW,
    skip: (w) => skipped.push(w),
    shouldStop: () => sends >= 2,
    send: async () => (sends++, { hash: "0x1" }),
  });
  assert.equal(sends, 2);
  assert.equal(skipped.filter((w) => w === "time-limit").length, 3);
});

test("A: the page cap bounds a call even if every page reports more work", async () => {
  const r = await runPages({ maxTx: 1000, maxPages: 3, health: fresh, page: async () => ({ sent: [], drop: [], more: true }), shouldStop: () => false });
  assert.equal(r.pages, 3);
  assert.equal(r.stopped, "page-cap");
});

test("A: executeRun keeps the per-owner and failure caps across a call's pages, and reports which kinds were capped", async () => {
  const counters = newCounters();
  const owner = (n: number): Target[] => Array.from({ length: n }, (_, i) => ({ kind: "buy", id: `same:${i}`, owner: "same" }));
  const first = await executeRun({ queues: [[], owner(2)], book: {}, now: NOW, skip: () => {}, counters, send: async () => ({ hash: "0x1" }) });
  const skipped: string[] = [];
  const second = await executeRun({ queues: [[], owner(5)], book: {}, now: NOW, skip: (w) => skipped.push(w), counters, send: async () => ({ hash: "0x1" }) });
  assert.equal(first.sent.length + second.sent.filter((s) => s.hash).length, MAX_PER_OWNER, "one owner gets MAX_PER_OWNER per call, not per page");
  assert.ok(skipped.includes("owner-limit"));
  assert.deepEqual(second.capped, [], "an owner limit is not a capped window");
  // A page budget of 2 caps the step.
  const capped = await executeRun({
    queues: [[], Array.from({ length: 4 }, (_, i) => ({ kind: "buy", id: `x${i}`, owner: `x${i}` }) as Target)],
    book: {},
    now: NOW,
    skip: () => {},
    maxTx: 2,
    send: async () => ({ hash: "0x1" }),
  });
  assert.equal(capped.sent.length, 2);
  assert.deepEqual(capped.capped, ["buy"]);
});

test("A: advanceScan re-reads a capped window, moves on otherwise, and is done after one full cycle", () => {
  const s0: ScanState = { cursor: 101, scanned: 0, total: Number.MAX_SAFE_INTEGER, done: false };
  assert.equal(needsScan(s0, 0), true);
  const capped = advanceScan(s0, 300, 401, 700, true);
  assert.equal(capped.cursor, 101, "same window next page");
  assert.equal(capped.done, false);
  assert.equal(needsScan(capped, 1), true);
  const a = advanceScan(capped, 300, 401, 700, false);
  assert.deepEqual(a, { cursor: 401, scanned: 300, total: 700, done: false });
  const b = advanceScan(a, 300, 1, 700, false);
  const c = advanceScan(b, 100, 101, 700, false);
  assert.equal(c.done, true, "went round once");
  assert.equal(needsScan(c, 3), false);
  assert.equal(advanceScan(s0, 0, 1, 0, false).done, true, "nothing to read");
  assert.equal(needsScan(undefined, 0), false);
});

test("A: the daily cap (KEEPER_MAX_TX_PER_DAY) counts sends per UTC day and starts again the next day", () => {
  assert.equal(maxTxPerDay(undefined), DEFAULT_MAX_TX_PER_DAY);
  assert.equal(maxTxPerDay("1"), 25);
  assert.equal(maxTxPerDay("100000"), 5000);
  assert.equal(maxTxPerDay("800"), 800);
  const day = 1_796_256_000; // 2026-12-03 00:00 UTC
  assert.equal(dailyTxLeft({}, day, 500), 500);
  const used = addDailyTx({}, day + 3600, 120);
  assert.deepEqual(used, { day: "2026-12-03", tx: 120 });
  assert.deepEqual(addDailyTx({ daily: used }, day + 7200, 30), { day: "2026-12-03", tx: 150 });
  assert.equal(dailyTxLeft({ daily: { day: "2026-12-03", tx: 480 } }, day + 50_000, 500), 20);
  assert.equal(dailyTxLeft({ daily: { day: "2026-12-03", tx: 900 } }, day + 50_000, 500), 0);
  assert.equal(dailyTxLeft({ daily: { day: "2026-12-03", tx: 480 } }, day + 86_400, 500), 500, "a new UTC day");
  // Stored and read back; malformed values are dropped.
  assert.deepEqual(parseMemory({ scheduleCursor: 3, planOffset: 0, book: {}, daily: used }).daily, used);
  assert.equal(parseMemory({ daily: { day: "yesterday", tx: 5 } }).daily, undefined);
  assert.equal(parseMemory({ daily: { day: "2026-12-03", tx: -1 } }).daily, undefined);
});

// ---- item A: one run at a time

test("lock: the first run takes it, an overlapping run is refused, and the lock is free again after release", async () => {
  const store = memoryLockStore();
  const t = 1_000_000;
  assert.equal(await acquireLock(store, "run-a", t), "acquired");
  assert.equal(await acquireLock(store, "run-b", t + 1000), "held");
  await store.release(LOCK_KEY, "run-b"); // not the holder: nothing happens
  assert.equal(store.rows.get(LOCK_KEY)?.holder, "run-a");
  await store.release(LOCK_KEY, "run-a");
  assert.equal(await acquireLock(store, "run-b", t + 2000), "acquired");
});

test("lock: two overlapping runs never both send; the second sends nothing", async () => {
  const store = memoryLockStore();
  const sent: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const a = withLock(store, "a", 0, async () => {
    sent.push("a");
    await gate; // still working when the next cron call arrives
    return "a done";
  });
  // A minute later (a repeated cron call, or a manual call), well inside the lock's time to live.
  const b = await withLock(store, "b", 60_000, async () => (sent.push("b"), "b done"));
  assert.deepEqual(b, { ran: false, reason: "held" });
  release();
  assert.deepEqual(await a, { ran: true, value: "a done" });
  assert.deepEqual(sent, ["a"]);
  assert.equal(store.rows.size, 0, "released after the run");
});

test("lock: a run that died leaves a lock that is taken over only after its time to live", async () => {
  const store = memoryLockStore();
  await store.insert(LOCK_KEY, "dead", 0);
  assert.equal(await acquireLock(store, "next", LOCK_TTL_SECONDS * 1000 - 1), "held");
  assert.equal(await acquireLock(store, "next", LOCK_TTL_SECONDS * 1000 + 1), "acquired");
  assert.equal(store.rows.get(LOCK_KEY)?.holder, "next");
  // Two runs racing for the same stale lock: the atomic take-over lets only one through.
  const s2 = memoryLockStore();
  await s2.insert(LOCK_KEY, "dead", 0);
  const later = LOCK_TTL_SECONDS * 1000 + 5;
  const results = await Promise.all([acquireLock(s2, "p", later), acquireLock(s2, "q", later)]);
  assert.deepEqual(results.sort(), ["acquired", "held"]);
});

test("lock: the lock outlives the route's longest run, and a database error skips the run instead of risking a second sender", async () => {
  assert.ok(LOCK_TTL_SECONDS > 300, "longer than maxDuration (300 s)");
  const broken: LockStore = {
    insert: () => Promise.reject(new Error("relation keeper_state does not exist")),
    takeOverStale: () => Promise.reject(new Error("down")),
    release: () => Promise.resolve(),
  };
  let ran = false;
  const r = await withLock(broken, "a", 0, async () => (ran = true));
  assert.deepEqual(r, { ran: false, reason: "unavailable" });
  assert.equal(ran, false);
  // The lock is released even when the run throws.
  const store = memoryLockStore();
  await assert.rejects(withLock(store, "a", 0, async () => Promise.reject(new Error("boom"))));
  assert.equal(store.rows.size, 0);
});

// ---- paydays under the 15-minute cron (audit P-07: "Weekdays" means five paydays a week)

/** Payroll.runSchedule: pays one payday and moves to the next future slot, however many were missed. */
function runSchedule(s: { nextPayAt: number; interval: number }, now: number) {
  const missed = Math.floor((now - s.nextPayAt) / s.interval);
  s.nextPayAt = s.nextPayAt + (missed + 1) * s.interval;
}

/** vercel.json: every 15 minutes Monday to Friday UTC, plus Saturday 00:00, for `weeks` weeks from a Monday 00:00. */
function cronWeeks(monday: number, weeks: number): number[] {
  const out: number[] = [];
  for (let w = 0; w < weeks; w++) {
    for (let d = 0; d < 5; d++) for (let q = 0; q < 96; q++) out.push(monday + w * 7 * 86_400 + d * 86_400 + q * 900);
    out.push(monday + w * 7 * 86_400 + 5 * 86_400);
  }
  return out;
}

test("A: a daily schedule pays five times a week under the 15-minute cron, never a stale weekend slot on top", () => {
  const MONDAY = 1_796_601_600; // 2026-12-07 00:00 UTC, a Monday
  for (const slotHour of [0.1, 9, 16, 23.9]) {
    const s = { nextPayAt: MONDAY - 7 * 86_400 + Math.round(slotHour * 3600), interval: 86_400 };
    let paid = 0;
    for (const now of cronWeeks(MONDAY - 7 * 86_400, 3)) {
      const d = scheduleDecision({ active: true, nextPayAt: s.nextPayAt, total: 10_000_000n, employerBalance: 10n ** 12n, interval: s.interval }, now);
      if (d === "run") {
        runSchedule(s, now);
        paid++;
      }
    }
    assert.equal(paid, 15, `slot at ${slotHour} h: 5 paydays a week for 3 weeks`);
  }
});

test("A: a weekly payday that falls on a Saturday is paid early on Monday, once", () => {
  const MONDAY = 1_796_601_600;
  const s = { nextPayAt: MONDAY - 2 * 86_400 + 9 * 3600, interval: 7 * 86_400 }; // Saturday 09:00
  const paidAt: number[] = [];
  for (const now of cronWeeks(MONDAY, 1)) {
    if (scheduleDecision({ active: true, nextPayAt: s.nextPayAt, total: 10_000_000n, employerBalance: 10n ** 12n, interval: s.interval }, now) === "run") {
      runSchedule(s, now);
      paidAt.push(now);
    }
  }
  assert.deepEqual(paidAt, [MONDAY]);
  // A daily schedule whose latest slot was Sunday 16:00, seen on Monday 00:00: wait for Monday's slot.
  assert.equal(scheduleDecision({ active: true, nextPayAt: MONDAY - 32 * 3600, total: 10_000_000n, employerBalance: 10n ** 12n, interval: 86_400 }, MONDAY), "weekend-slot");
  assert.equal(scheduleDecision({ active: true, nextPayAt: MONDAY - 32 * 3600, total: 10_000_000n, employerBalance: 10n ** 12n, interval: 86_400 }, MONDAY + 16 * 3600), "run");
  // Without the interval (older callers) a late slot still runs.
  assert.equal(scheduleDecision({ active: true, nextPayAt: MONDAY - 39 * 3600, total: 10_000_000n, employerBalance: 10n ** 12n }, MONDAY), "run");
});
