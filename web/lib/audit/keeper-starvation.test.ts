import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DROP_AFTER_FAILS,
  MAX_FAILED_PER_RUN,
  MAX_FAILED_PER_STEP,
  MAX_PER_OWNER,
  MAX_TX_PER_RUN,
  STEP_CAP,
  backoffSeconds,
  executeRun,
  parseMemory,
  planDecision,
  pruneBook,
  refundExpiredGifts,
  roundRobin,
  rotate,
  scanWindow,
  scheduleDecision,
  type FailureBook,
  type Target,
} from "../server/keeper.ts";

/**
 * Regression tests for docs/audit/WEB.md W-02 (was a PoC of keeper starvation). They run the real
 * `executeRun` and decisions the route uses (app/api/keeper/route.ts collects targets, then calls
 * executeRun), and check the FIXED behaviour: dust is skipped, steps take turns, failures do not use
 * send slots and back off between runs, and the scans resume where the last run stopped.
 */

const NOW = 2_000_000_000;
const ONE_USDC = 1_000_000n;

/** Collects due targets the way the route does, from plain state. */
async function collect(p: {
  schedules: { id: number; employer: string; active: boolean; nextPayAt: number; total: bigint; employerBalance: bigint }[];
  gifts: { status: number; expiresAt: number }[];
  plans: { wallet: string; asset: string; usdcPerBuy: bigint; nextBuyAt: number; allowance: bigint; walletUsdc: bigint }[];
  skip: (why: string) => void;
}): Promise<Target[][]> {
  const paydays: Target[] = [];
  for (const s of p.schedules) {
    const d = scheduleDecision(s, NOW);
    if (d === "run") paydays.push({ kind: "payday", id: String(s.id), owner: s.employer });
    else p.skip(`payday-${d}`);
  }
  const refunds: Target[] = [];
  await refundExpiredGifts(
    { nextId: async () => BigInt(p.gifts.length + 1), giftsOf: async (ids) => ids.map((id) => p.gifts[Number(id) - 1]), refund: async (id) => void refunds.push({ kind: "gift-refund", id: String(id) }), skip: p.skip },
    NOW,
  );
  const buys: Target[] = [];
  for (const pl of p.plans) {
    const d = planDecision(pl, NOW);
    if (d === "run") buys.push({ kind: "buy", id: `${pl.wallet}:${pl.asset}`, owner: pl.wallet });
    else p.skip(`buy-${d}`);
  }
  return [paydays, buys, refunds];
}

const honestPlan = { wallet: "victim", asset: "mAAPL", usdcPerBuy: 10n * ONE_USDC, nextBuyAt: NOW - 1, allowance: 10n ** 12n, walletUsdc: 10n ** 12n };

test("W-02a fixed: dust schedules and plans (under 1 USDC) are never run by the bot", async () => {
  const skipped: Record<string, number> = {};
  const skip = (w: string) => void (skipped[w] = (skipped[w] ?? 0) + 1);
  const dust = Array.from({ length: 25 }, (_, i) => ({ id: 100 + i, employer: `attacker${i}`, active: true, nextPayAt: NOW - 1, total: 1n, employerBalance: 25n }));
  const junkPlans = Array.from({ length: 25 }, (_, i) => ({ ...honestPlan, wallet: `sybil${i}`, usdcPerBuy: 1n }));
  const queues = await collect({ schedules: dust, gifts: [{ status: 1, expiresAt: NOW - 10 }], plans: [...junkPlans, honestPlan], skip });
  assert.equal(skipped["payday-dust"], 25);
  assert.equal(skipped["buy-dust"], 25);
  const sent: string[] = [];
  const r = await executeRun({ queues, book: {}, now: NOW, skip, send: async (t) => (sent.push(t.kind), { hash: "0x1" }) });
  assert.deepEqual(sent.sort(), ["buy", "gift-refund"], "the honest refund and buy both ran");
  assert.equal(r.sent.length, 2);
});

test("W-02b fixed: 1-USDC schedules from one attacker cannot take every slot; steps take turns", async () => {
  const skipped: Record<string, number> = {};
  const skip = (w: string) => void (skipped[w] = (skipped[w] ?? 0) + 1);
  // 100 schedules of exactly 1 USDC spread over 50 employer wallets (passes the dust floor).
  const attack = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, employer: `att${i % 50}`, active: true, nextPayAt: NOW - 1, total: ONE_USDC, employerBalance: 10n ** 9n }));
  const plans = Array.from({ length: 10 }, (_, i) => ({ ...honestPlan, wallet: `honest${i}` }));
  const gifts = Array.from({ length: 5 }, () => ({ status: 1, expiresAt: NOW - 10 }));
  const queues = await collect({ schedules: attack, gifts, plans, skip });
  const r = await executeRun({ queues, book: {}, now: NOW, skip, send: async () => ({ hash: "0x1" }) });
  const by = (k: string) => r.sent.filter((s) => s.kind === k).length;
  assert.equal(r.sent.length, MAX_TX_PER_RUN);
  assert.equal(by("buy"), 10, "every honest buy ran");
  assert.equal(by("gift-refund"), 5, "every expired gift was refunded");
  assert.ok(by("payday") <= STEP_CAP.payday);
});

const DAY = 86_400; // back-off is counted in time (days); vercel.json now calls the bot every 15 minutes on weekdays, and one run a day is the slowest case

test("W-02c fixed: failing simulations do not use send slots, are capped per run, back off between daily runs, and never block proven plans", async () => {
  const book: FailureBook = {};
  const junk: Target[] = Array.from({ length: 25 }, (_, i) => ({ kind: "buy", id: `sybil${i}:mAAPL`, owner: `sybil${i}`, dueAt: NOW - 10 }));
  const honest: Target[] = Array.from({ length: 10 }, (_, i) => ({ kind: "buy", id: `honest${i}:mAAPL`, owner: `honest${i}`, dueAt: NOW - 10 }));
  // The honest plans ran before (the bot remembers successes), the junk plans are new.
  for (const t of honest) book[`buy:${t.id}`] = { fails: 0, until: 0, ok: NOW - 7 * DAY };
  const send = async (t: Target) => (t.id.startsWith("sybil") ? { error: "ZeroAmount" } : { hash: "0x1" });
  const skipped: Record<string, number> = {};
  const skip = (w: string) => void (skipped[w] = (skipped[w] ?? 0) + 1);
  const payday: Target = { kind: "payday", id: "1", owner: "employer" };
  const refund: Target = { kind: "gift-refund", id: "7" };
  let previousFailed: string[] = [];
  for (let run = 0; run < 5; run++) {
    const r = await executeRun({ queues: [[payday], [...junk, ...honest], [refund]], book, now: NOW + run * DAY, skip, send });
    const failed = r.sent.filter((s) => s.error);
    assert.ok(failed.length <= MAX_FAILED_PER_STEP && failed.length <= MAX_FAILED_PER_RUN, `run ${run}: ${failed.length} failures`);
    assert.equal(r.sent.filter((s) => s.kind === "buy" && s.hash).length, 10, `run ${run}: every proven honest buy ran`);
    assert.ok(r.sent.some((s) => s.kind === "payday" && s.hash) && r.sent.some((s) => s.kind === "gift-refund" && s.hash), `run ${run}: failing buys never block paydays or refunds`);
    assert.ok(failed.every((s) => !previousFailed.includes(s.id)), `run ${run}: yesterday's failures are backed off today`);
    previousFailed = failed.map((s) => s.id);
  }
  assert.ok((skipped["buy-backoff"] ?? 0) > 0);
});

test("W-02c2: new honest plans go before new junk when they have waited longer, and within a few runs otherwise", async () => {
  const send = async (t: Target) => (t.id.startsWith("sybil") ? { error: "reverted" } : { hash: "0x1" });
  const junk: Target[] = Array.from({ length: 25 }, (_, i) => ({ kind: "buy", id: `sybil${i}:x`, owner: `sybil${i}`, dueAt: NOW - 10 }));
  const older: Target[] = Array.from({ length: 5 }, (_, i) => ({ kind: "buy", id: `honest${i}:x`, owner: `honest${i}`, dueAt: NOW - DAY }));
  const r = await executeRun({ queues: [[], [...junk, ...older], []], book: {}, now: NOW, skip: () => {}, send });
  assert.equal(r.sent.filter((s) => s.hash).length, 5, "oldest due first: the honest plans that waited longer ran");
  // Same due time as the junk: still all run within ceil(25 / MAX_FAILED_PER_STEP) + 1 daily runs, and from then on every run.
  const book: FailureBook = {};
  const fresh: Target[] = older.map((t) => ({ ...t, dueAt: NOW - 10 }));
  const ran = new Set<string>();
  for (let run = 0; run < Math.ceil(25 / MAX_FAILED_PER_STEP) + 1; run++) {
    const x = await executeRun({ queues: [[], [...junk, ...fresh], []], book, now: NOW + run * DAY, skip: () => {}, send });
    for (const s of x.sent) if (s.hash) ran.add(s.id);
  }
  assert.equal(ran.size, 5);
});

test("W-02d: back-off is counted in daily runs and doubles; a plan failing DROP_AFTER_FAILS times in a row is dropped", async () => {
  assert.equal(backoffSeconds(1), DAY + 3600, "skips the next daily run");
  assert.equal(backoffSeconds(2), 2 * DAY + 3600);
  assert.equal(backoffSeconds(30), 8 * DAY + 3600);
  const book: FailureBook = {};
  const t: Target = { kind: "buy", id: "w:a", owner: "w" };
  let now = NOW;
  let dropped: Target[] = [];
  for (let i = 0; i < DROP_AFTER_FAILS; i++) {
    const r = await executeRun({ queues: [[], [t], []], book, now, skip: () => {}, send: async () => ({ error: "reverted" }) });
    dropped = r.drop;
    now += backoffSeconds(i + 1) + 1;
  }
  assert.deepEqual(dropped, [t]);
  // A success clears the failures and marks the target as proven.
  await executeRun({ queues: [[], [t], []], book, now, skip: () => {}, send: async () => ({ hash: "0x1" }) });
  assert.deepEqual(book["buy:w:a"], { fails: 0, until: 0, ok: now });
});

test("W-02g: a run stops sending near the time limit, so it can save its state", async () => {
  const targets: Target[] = Array.from({ length: 10 }, (_, i) => ({ kind: "buy", id: `p${i}`, owner: `o${i}` }));
  let calls = 0;
  const skipped: Record<string, number> = {};
  await executeRun({ queues: [[], targets, []], book: {}, now: NOW, skip: (w) => void (skipped[w] = (skipped[w] ?? 0) + 1), send: async () => (calls++, { hash: "0x1" }), shouldStop: () => calls >= 3 });
  assert.equal(calls, 3);
  assert.equal(skipped["time-limit"], 7);
});

test("W-02e: one owner gets at most MAX_PER_OWNER attempts per run", async () => {
  const many: Target[] = Array.from({ length: 20 }, (_, i) => ({ kind: "payday", id: String(i + 1), owner: "employer" }));
  const r = await executeRun({ queues: [many, [], []], book: {}, now: NOW, skip: () => {}, send: async () => ({ hash: "0x1" }) });
  assert.equal(r.sent.length, MAX_PER_OWNER);
});

test("W-02f: scans resume where the last run stopped and wrap around; memory is read defensively", () => {
  assert.deepEqual(scanWindow(1, 5, 3), { ids: [1, 2, 3], next: 4 });
  assert.deepEqual(scanWindow(4, 5, 3), { ids: [4, 5, 1], next: 2 });
  assert.deepEqual(scanWindow(99, 5, 3), { ids: [1, 2, 3], next: 4 }, "a stale cursor restarts at 1");
  assert.deepEqual(scanWindow(1, 0, 3), { ids: [], next: 1 });
  assert.deepEqual(roundRobin<number | string>([[1, 2, 3], ["a"], ["x", "y"]]), [1, "a", "x", 2, "y", 3]);
  assert.deepEqual(rotate([1, 2, 3, 4], 5), [2, 3, 4, 1]);
  assert.deepEqual(parseMemory({ scheduleCursor: -3, planOffset: "x", book: [] }), { scheduleCursor: 1, planOffset: 0, book: {} });
  assert.deepEqual(
    Object.keys(pruneBook({ old: { fails: 1, until: NOW - 8 * 86_400 }, fresh: { fails: 2, until: NOW + 10 }, provenRecently: { fails: 0, until: 0, ok: NOW - DAY }, provenLongAgo: { fails: 0, until: 0, ok: NOW - 60 * DAY } }, NOW)).sort(),
    ["fresh", "provenRecently"],
  );
});
