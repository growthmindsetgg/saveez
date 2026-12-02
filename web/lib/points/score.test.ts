import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChainEvent, EventKind } from "./events.ts";
import { EVENT_SPECS } from "./events.ts";
import { eventsHash, inputsHash, scoresHash } from "./hash.ts";
import { CATEGORIES, CATEGORY_RULES, DOLLAR_CAP_PER_WEEK, LEADERBOARD_MIN_POINTS, MAX_ACTIONS_PER_CATEGORY, WEEKLY_CAP, WEEK_SECONDS } from "./rules.ts";
import { dollarPoints, scoreEpoch, streakPriorFrom, streakPriorFromSets, type ScoreInput } from "./score.ts";

const USDG = (n: number) => BigInt(Math.round(n * 1e6));
const START = 4 * 86_400 + 100 * WEEK_SECONDS; // a Monday 00:00 UTC
const DAY = 86_400;
const A = "0x00000000000000000000000000000000000000a1";
const B = "0x00000000000000000000000000000000000000b2";
const NVDA = "0x0000000000000000000000000000000000001111";
const SPY = "0x0000000000000000000000000000000000002222";
const ROUTER = "0x00000000000000000000000000000000000000f1";
const VAULT_A = "0x00000000000000000000000000000000000000c1";
const KEEPER = "0x00000000000000000000000000000000000000d1";

let seq = 0;
/** Builds an event `day` days and `sec` seconds into the epoch. Block numbers grow with time (1 block a second). */
function ev(kind: EventKind, person: string, over: Partial<ChainEvent> & { day?: number; sec?: number } = {}): ChainEvent {
  const { day = 0, sec = 0, ...rest } = over;
  const ts = START + day * DAY + sec;
  seq += 1;
  return { kind, block: ts - START + 1000, logIndex: seq, tx: `0x${seq.toString(16)}`, ts, contract: ROUTER, person, usd: 0n, ...rest };
}

const WINDOW = { fromBlock: 1000, toBlock: 1000 + WEEK_SECONDS - 1, startSec: START };
const base = (events: ChainEvent[], over: Partial<ScoreInput> = {}): ScoreInput => ({ events, window: WINDOW, excluded: new Set([ROUTER, KEEPER]), ...over });
const row = (events: ChainEvent[], wallet = A, over: Partial<ScoreInput> = {}) => scoreEpoch(base(events, over)).find((r) => r.wallet === wallet);
const gift = (id: string, sender: string, usd: number) => new Map([[id, { sender, usd: USDG(usd) }]]);

test("dollarPoints: the table, exact integer maths", () => {
  assert.equal(dollarPoints(0n), 0);
  assert.equal(dollarPoints(USDG(5)), 7); // 12 * log2(1.5) = 7.02
  assert.equal(dollarPoints(USDG(10)), 12);
  assert.equal(dollarPoints(USDG(30)), 24);
  assert.equal(dollarPoints(USDG(50)), 31);
  assert.equal(dollarPoints(USDG(70)), 36);
  assert.equal(dollarPoints(USDG(5000)), 107);
  for (const k of [1, 2, 3, 5, 8, 12]) assert.equal(dollarPoints(USDG(10 * (2 ** k - 1))), 12 * k);
  assert.equal(dollarPoints(USDG(70) - 1n), 35);
});

test("dollarPoints is monotonic and grows slowly", () => {
  let last = -1;
  for (let usd = 0; usd <= 100_000; usd = usd === 0 ? 1 : Math.ceil(usd * 1.37)) {
    const p = dollarPoints(USDG(usd));
    assert.ok(p >= last, `monotonic at ${usd}`);
    last = p;
  }
  assert.equal(20 + dollarPoints(USDG(5)), 27);
  assert.equal(20 + dollarPoints(USDG(5000)), 127);
});

test("a recurring buy scores base plus the dollar part", () => {
  const r = row([ev("PlanExecuted", A, { asset: NVDA, usd: USDG(50) })]);
  assert.equal(r?.breakdown.categories.recurringBuy?.points, 51);
  assert.equal(r?.points, 51 + 10 + 10);
  assert.equal(r?.breakdown.dollarPoints, 31);
});

test("each category scores as in the table", () => {
  const events: ChainEvent[] = [
    ev("Invested", A, { asset: NVDA, usd: USDG(10), recurring: false }),
    ev("Claimed", A, { usd: USDG(10), ref: "7" }),
    ev("EarningStarted", A, { contract: VAULT_A, usd: USDG(10) }),
    ev("GiftOpened", B, { ref: "1", contract: "0x00000000000000000000000000000000000000f4" }),
    ev("Borrowed", A, { contract: VAULT_A, asset: SPY, usd: USDG(1000) }),
  ];
  const all = scoreEpoch(base(events, { giftInfo: gift("1", A, 10) }));
  const c = all.find((r) => r.wallet === A)!.breakdown.categories;
  assert.equal(c.oneTimeBuy?.points, 10 + 12);
  assert.equal(c.paydayShare?.points, 15 + 12);
  assert.equal(c.earn?.points, 5);
  assert.equal(c.giftSent?.points, 10);
  assert.equal(c.borrow?.points, 10); // flat: a bigger loan earns nothing more
  assert.equal(all.find((r) => r.wallet === B)!.breakdown.categories.giftOpened?.points, 5);
});

test("sells and limit fills are half weight", () => {
  const r = row([ev("Sold", A, { asset: NVDA, usd: USDG(30) }), ev("OrderFilled", A, { asset: SPY, usd: USDG(30), day: 1 })])!;
  assert.equal(r.breakdown.categories.sell?.points, 8 + 12);
  assert.equal(r.breakdown.categories.orderFill?.points, 8 + 12);
});

test("minimum: under 5 USDG of real value earns nothing at all, for every category", () => {
  const tiny = USDG(4.99);
  assert.equal(row([ev("PlanExecuted", A, { asset: NVDA, usd: tiny })]), undefined);
  assert.ok(row([ev("PlanExecuted", A, { asset: NVDA, usd: USDG(5) })]));
  const dust: ChainEvent[] = [
    ev("Invested", A, { asset: NVDA, usd: tiny, recurring: false, day: 0 }),
    ev("Sold", A, { asset: SPY, usd: tiny, day: 1 }),
    ev("OrderFilled", A, { asset: SPY, usd: tiny, day: 2 }),
    ev("Claimed", A, { usd: tiny, ref: "1", day: 3 }),
    ev("Borrowed", A, { contract: VAULT_A, asset: NVDA, usd: tiny, day: 4 }),
    ev("EarningStarted", A, { contract: VAULT_A, usd: tiny, day: 5 }),
    ev("GiftOpened", B, { ref: "1", day: 6 }),
  ];
  assert.equal(scoreEpoch(base(dust, { giftInfo: gift("1", A, 4.99) })).length, 0);
});

test("same asset, same day: only the first counts; another asset or another day counts", () => {
  const r = row([
    ev("PlanExecuted", A, { asset: NVDA, usd: USDG(10), sec: 10 }),
    ev("PlanExecuted", A, { asset: NVDA, usd: USDG(10), sec: 20 }),
    ev("PlanExecuted", A, { asset: SPY, usd: USDG(10), sec: 30 }),
    ev("PlanExecuted", A, { asset: NVDA, usd: USDG(10), day: 1 }),
  ])!;
  assert.equal(r.breakdown.categories.recurringBuy?.count, 3);
});

test("at most five actions of a category count a week (the sixth earns nothing)", () => {
  const six = Array.from({ length: 6 }, (_, i) => ev("Invested", A, { asset: NVDA, usd: USDG(5), recurring: false, day: i }));
  const r = row(six)!;
  assert.equal(r.breakdown.categories.oneTimeBuy?.count, MAX_ACTIONS_PER_CATEGORY);
  assert.equal(r.breakdown.categories.oneTimeBuy?.points, MAX_ACTIONS_PER_CATEGORY * (CATEGORY_RULES.oneTimeBuy.base + 7));
});

test("a recurring buy is counted once: the Invested event it also emits is skipped", () => {
  const r = row([ev("Invested", A, { asset: NVDA, usd: USDG(50), recurring: true }), ev("PlanExecuted", A, { asset: NVDA, usd: USDG(50) })])!;
  assert.equal(r.breakdown.categories.oneTimeBuy, undefined);
  assert.equal(r.breakdown.categories.recurringBuy?.count, 1);
});

test("the dollar part is capped at 300 a week in total", () => {
  const assets = Array.from({ length: 6 }, (_, i) => `0x00000000000000000000000000000000000100${i}${i}`);
  const r = row(assets.map((a, i) => ev("PlanExecuted", A, { asset: a, usd: USDG(1_000_000), day: i % 5 })))!;
  assert.equal(r.breakdown.dollarPoints, DOLLAR_CAP_PER_WEEK);
});

test("consistency bonus: 10 a distinct UTC day, at most 7 days", () => {
  const r = row([0, 0, 1, 2].map((d, i) => ev("Invested", A, { asset: i % 2 ? NVDA : SPY, usd: USDG(5), recurring: false, day: d, sec: i })))!;
  assert.equal(r.breakdown.consistency.days, 3);
  assert.equal(r.breakdown.consistency.points, 30);
});

test("plan streak: +10 a consecutive epoch, capped at +50, only with a recurring buy this week", () => {
  const ran = [ev("PlanExecuted", A, { asset: NVDA, usd: USDG(5) })];
  assert.equal(row(ran, A, { streakPrior: new Map([[A, 0]]) })!.breakdown.streak.points, 10);
  assert.equal(row(ran, A, { streakPrior: new Map([[A, 2]]) })!.breakdown.streak.points, 30);
  assert.equal(row(ran, A, { streakPrior: new Map([[A, 4]]) })!.breakdown.streak.points, 50);
  assert.equal(row(ran, A, { streakPrior: new Map([[A, 99]]) })!.breakdown.streak.points, 50);
  const noPlan = [ev("Invested", A, { asset: NVDA, usd: USDG(5), recurring: false })];
  assert.equal(row(noPlan, A, { streakPrior: new Map([[A, 4]]) })!.breakdown.streak.points, 0);
  assert.equal(streakPriorFrom([true, true, false, true]), 2);
  assert.equal(streakPriorFrom([true, true, true, true, true]), 4);
  assert.equal(streakPriorFrom([false, true]), 0);
  const s = (...w: string[]) => new Set(w);
  assert.deepEqual([...streakPriorFromSets([s(A, B), s(A), s(B)])], [[A, 2], [B, 1]]);
});

test("the most a wallet can reach is below the weekly cap, which stays as a backstop", () => {
  const e: ChainEvent[] = [];
  const asset = (n: number) => `0x00000000000000000000000000000000000${(300 + n).toString(16).padStart(5, "0")}`;
  const infos = new Map<string, { sender: string; usd: bigint }>();
  for (let i = 0; i < 5; i++) {
    const big = USDG(1e9);
    e.push(ev("PlanExecuted", A, { asset: asset(i), usd: big, day: i }));
    e.push(ev("Invested", A, { asset: asset(i + 10), usd: big, recurring: false, day: i, sec: 5 }));
    e.push(ev("Sold", A, { asset: asset(i + 20), usd: big, day: i, sec: 10 }));
    e.push(ev("OrderFilled", A, { asset: asset(i + 30), usd: big, day: i, sec: 11 }));
    e.push(ev("Claimed", A, { usd: big, ref: String(i), day: i, sec: 20 }));
    e.push(ev("RunCreated", A, { usd: big, ref: String(100 + i), day: i, sec: 21 }));
    e.push(ev("SalaryAssigned", B, { usd: big, ref: String(100 + i), day: i, sec: 21 }));
    e.push(ev("GiftOpened", B, { ref: `g${i}`, day: i, sec: 22 }));
    e.push(ev("GiftOpened", A, { ref: `h${i}`, day: (i + 5) % 7, sec: 23 }));
    infos.set(`g${i}`, { sender: A, usd: big });
    infos.set(`h${i}`, { sender: B, usd: big });
  }
  e.push(ev("Borrowed", A, { contract: VAULT_A, asset: asset(50), usd: USDG(100), day: 0 }));
  e.push(ev("Repaid", A, { contract: VAULT_A, asset: asset(51), usd: USDG(100), day: 6 }));
  e.push(ev("EarningStarted", A, { contract: VAULT_A, usd: USDG(100), day: 5 }));
  const r = row(e, A, { streakPrior: new Map([[A, 4]]), giftInfo: infos })!;
  assert.ok(r.points <= WEEKLY_CAP);
  assert.equal(r.points, Math.min(WEEKLY_CAP, r.breakdown.subtotal));
  assert.equal(r.breakdown.dollarPoints, DOLLAR_CAP_PER_WEEK);
  assert.equal(r.breakdown.consistency.days, 7);
});

// ---- Farms (round 2 audit D01 to D03): points need real money moved and kept ----

test("farm: plan changes and stock deposits no longer exist as scored events, so gas-only activity earns nothing", () => {
  const kinds = EVENT_SPECS.map((s) => s.kind as string);
  for (const gone of ["PlanSet", "StockDeposited", "Withdrawn", "GiftCreated"]) assert.ok(!kinds.includes(gone), gone);
  assert.ok(!(CATEGORIES as readonly string[]).includes("planSet"));
  assert.ok(!(CATEGORIES as readonly string[]).includes("stockDeposit"));
  // A week of the best a gas-only wallet can do with what is still scored (cash under the minimum every day) stays unlisted.
  const dust = Array.from({ length: 7 }, (_, d) => ev("Invested", A, { asset: NVDA, usd: USDG(1), recurring: false, day: d }));
  assert.equal(row(dust), undefined);
});

test("farm: a gift that was revoked, declined or refunded never emits GiftOpened, so it scores nothing for sender or recipient", () => {
  // The only gift event read is GiftOpened. No opening, no points: the sender gets the money back at once.
  assert.equal(scoreEpoch(base([], { giftInfo: gift("1", A, 100) })).length, 0);
  // Opened by someone else: both sides score once. Opened by the sender's own wallet: nothing.
  const opened = scoreEpoch(base([ev("GiftOpened", B, { ref: "1" })], { giftInfo: gift("1", A, 100) }));
  assert.equal(opened.find((r) => r.wallet === A)?.breakdown.categories.giftSent?.points, 10);
  assert.equal(scoreEpoch(base([ev("GiftOpened", A, { ref: "1" })], { giftInfo: gift("1", A, 100) })).length, 0);
  // An opening whose gift record could not be read scores nothing (no guessing).
  assert.equal(scoreEpoch(base([ev("GiftOpened", B, { ref: "9" })])).length, 0);
  // A gift under the minimum scores nothing.
  assert.equal(scoreEpoch(base([ev("GiftOpened", B, { ref: "1" })], { giftInfo: gift("1", A, 4) })).length, 0);
});

test("farm: borrow then repay 61 minutes later scores nothing, and a loan repaid the same week scores once, flat", () => {
  const quick = [ev("Borrowed", A, { contract: VAULT_A, asset: NVDA, usd: USDG(5000) }), ev("Repaid", A, { contract: VAULT_A, asset: NVDA, usd: USDG(5000), sec: 3660 })];
  assert.equal(row(quick), undefined);
  // Repaid two days later: the borrow nets out, only the repayment counts, with no amount part.
  const later = [ev("Borrowed", A, { contract: VAULT_A, asset: NVDA, usd: USDG(5000) }), ev("Repaid", A, { contract: VAULT_A, asset: NVDA, usd: USDG(5000), day: 2 })];
  const r = row(later)!;
  assert.equal(r.breakdown.categories.borrow, undefined);
  assert.equal(r.breakdown.categories.repay?.points, 10);
  assert.equal(r.breakdown.dollarPoints, 0);
  // A loan still open at the end of the week scores the flat base once, whatever its size.
  const open = row([ev("Borrowed", A, { contract: VAULT_A, asset: NVDA, usd: USDG(5) }), ev("Borrowed", A, { contract: VAULT_A, asset: SPY, usd: USDG(1e6), day: 1 })])!;
  assert.equal(open.breakdown.categories.borrow?.count, 1);
  assert.equal(open.breakdown.categories.borrow?.points, 10);
  // Repeated loops each week cannot beat one repayment: 5 loops in a week still score one repayment.
  const loops: ChainEvent[] = [];
  for (let d = 0; d < 5; d++) {
    loops.push(ev("Borrowed", A, { contract: VAULT_A, asset: NVDA, usd: USDG(100), day: d, sec: 0 }));
    loops.push(ev("Repaid", A, { contract: VAULT_A, asset: NVDA, usd: USDG(100), day: d, sec: 90_000 % DAY + 4000 }));
  }
  // Every repayment came within a day of its loan and every loan was repaid that week: all of it nets out.
  assert.equal(row(loops), undefined);
  // Even when each repayment waits just over a day, at most one repayment counts in the week and the loans do not.
  const slow: ChainEvent[] = [];
  for (let d = 0; d < 3; d++) {
    slow.push(ev("Borrowed", A, { contract: VAULT_A, asset: NVDA, usd: USDG(100), day: d * 2, sec: 0 }));
    slow.push(ev("Repaid", A, { contract: VAULT_A, asset: NVDA, usd: USDG(100), day: d * 2 + 1, sec: 3600 }));
  }
  const l = row(slow)!;
  assert.equal(l.breakdown.categories.repay?.count, 1);
  assert.equal(l.breakdown.categories.borrow, undefined);
  assert.ok(l.points < LEADERBOARD_MIN_POINTS + 10);
});

test("farm: cash put to earn and taken out the same week does not count", () => {
  assert.equal(row([ev("EarningStarted", A, { contract: VAULT_A, usd: USDG(100) }), ev("EarningStopped", A, { contract: VAULT_A, usd: USDG(100), day: 1 })]), undefined);
  assert.equal(row([ev("EarningStarted", A, { contract: VAULT_A, usd: USDG(100) })])?.breakdown.categories.earn?.points, 5);
});

test("farm: a payroll run counts only what went to other people", () => {
  const self = (usd: number) => [ev("RunCreated", A, { usd: USDG(usd), ref: "5" }), ev("SalaryAssigned", A, { usd: USDG(usd), ref: "5" })];
  assert.equal(row(self(100)), undefined);
  // 100 to yourself and 4 to someone else: under the minimum, so nothing.
  const tiny = [ev("RunCreated", A, { usd: USDG(104), ref: "6" }), ev("SalaryAssigned", A, { usd: USDG(100), ref: "6" }), ev("SalaryAssigned", B, { usd: USDG(4), ref: "6" })];
  assert.equal(row(tiny), undefined);
  // 100 to yourself and 60 to a colleague: scored on the 60.
  const mixed = [ev("RunCreated", A, { usd: USDG(160), ref: "7" }), ev("SalaryAssigned", A, { usd: USDG(100), ref: "7" }), ev("SalaryAssigned", B, { usd: USDG(60), ref: "7" })];
  const r = row(mixed)!;
  assert.equal(r.breakdown.categories.payrollRun?.usd, USDG(60).toString());
  assert.equal(r.breakdown.categories.payrollRun?.points, 15 + Math.floor((dollarPoints(USDG(60)) * 50) / 100));
});

test("exclusions: employee claiming from their own run, buy then sell in 24h, contracts", () => {
  assert.equal(row([ev("Claimed", A, { usd: USDG(50), ref: "8" })], A, { runEmployer: new Map([["8", A]]) }), undefined);
  assert.ok(row([ev("Claimed", A, { usd: USDG(50), ref: "8" })], A, { runEmployer: new Map([["8", B]]) }));
  assert.equal(row([ev("Claimed", A, { usd: 0n, ref: "8" })]), undefined);

  const wash = row([ev("Invested", A, { asset: NVDA, usd: USDG(50), recurring: false }), ev("Sold", A, { asset: NVDA, usd: USDG(50), sec: 3600 })])!;
  assert.equal(wash.breakdown.categories.sell, undefined);
  const later = row([ev("Invested", A, { asset: NVDA, usd: USDG(50), recurring: false, day: 0 }), ev("Sold", A, { asset: NVDA, usd: USDG(50), day: 2 })])!;
  assert.ok(later.breakdown.categories.sell);
  assert.ok(row([ev("Invested", A, { asset: NVDA, usd: USDG(50), recurring: false }), ev("Sold", A, { asset: SPY, usd: USDG(50), sec: 60 })])!.breakdown.categories.sell);

  assert.equal(scoreEpoch(base([ev("PlanExecuted", ROUTER, { asset: NVDA, usd: USDG(50) }), ev("PlanExecuted", KEEPER, { asset: NVDA, usd: USDG(50) })])).length, 0);
  // A gift from a SaveEZ contract does not count.
  assert.equal(scoreEpoch(base([ev("GiftOpened", B, { ref: "1" })], { giftInfo: gift("1", KEEPER, 50) })).length, 0);
});

test("events before the epoch are context only: they never score", () => {
  const old = { ...ev("Invested", A, { asset: NVDA, usd: USDG(50), recurring: false, sec: -3600 }), block: 5 };
  assert.equal(scoreEpoch(base([old, ev("Sold", A, { asset: NVDA, usd: USDG(50), sec: 100 })])).length, 0);
  const older = { ...ev("Invested", A, { asset: NVDA, usd: USDG(50), recurring: false, day: -2 }), block: 5 };
  assert.ok(row([older, ev("Sold", A, { asset: NVDA, usd: USDG(50), sec: 100 })])?.breakdown.categories.sell);
});

test("track: agent only when this very transaction carried calldata the agent API prepared for this wallet", () => {
  const h = "aa".repeat(32);
  const prepared = [{ wallet: A, hash: h, at: START - 10 }];
  const one = (inputHash?: string) => [ev("Invested", A, { asset: NVDA, usd: USDG(5), recurring: false, sec: 100, inputHash })];
  assert.equal(row(one(h), A, { prepares: prepared })!.track, "agent");
  // Someone else prepared calls for this wallet, but the wallet sent something else: still a person.
  assert.equal(row(one("bb".repeat(32)), A, { prepares: prepared })!.track, "person");
  assert.equal(row(one(undefined), A, { prepares: prepared })!.track, "person");
  // A prepare older than a day does not match.
  assert.equal(row(one(h), A, { prepares: [{ wallet: A, hash: h, at: START - 3 * DAY }] })!.track, "person");
  // A rival cannot move another wallet: a prepare for A does not label B.
  assert.equal(row([ev("Invested", B, { asset: NVDA, usd: USDG(5), recurring: false, inputHash: h })], B, { prepares: prepared })!.track, "person");
  // 50 percent is the agent track, a third is not.
  const two = [ev("Invested", A, { asset: NVDA, usd: USDG(5), recurring: false, sec: 100, inputHash: h }), ev("Invested", A, { asset: SPY, usd: USDG(5), recurring: false, sec: 200 })];
  const half = row(two, A, { prepares: prepared })!;
  assert.equal(half.agentShare, 0.5);
  assert.equal(half.track, "agent");
  const three = [...two, ev("Invested", A, { asset: NVDA, usd: USDG(5), recurring: false, day: 1 })];
  assert.equal(row(three, A, { prepares: prepared })!.track, "person");
  assert.equal(half.points, row(two, A)!.points); // the log never changes points
});

test("output order and hashes are stable under shuffled input; the track and the inputs are handled apart", () => {
  const events = [
    ev("PlanExecuted", A, { asset: NVDA, usd: USDG(20), day: 0 }),
    ev("PlanExecuted", B, { asset: NVDA, usd: USDG(30), day: 0, sec: 1 }),
    ev("Invested", A, { asset: SPY, usd: USDG(10), recurring: false, day: 1 }),
    ev("Sold", B, { asset: SPY, usd: USDG(40), day: 3 }),
  ];
  const shuffled = [events[3], events[1], events[0], events[2]];
  const one = scoreEpoch(base(events));
  const two = scoreEpoch(base(shuffled));
  assert.deepEqual(one, two);
  assert.deepEqual(one.map((r) => r.wallet), [A, B]);
  assert.equal(scoresHash(one), scoresHash(two));
  assert.equal(eventsHash(events), eventsHash(shuffled));
  assert.notEqual(eventsHash(events), eventsHash(events.slice(1)));
  assert.equal(scoresHash(one), scoresHash(one.map((r) => ({ ...r, track: "agent" as const }))));
  // The input hash is not affected by an inputHash annotation on events (server data) but is by the streak input and the exclusion list.
  assert.equal(eventsHash(events), eventsHash(events.map((e) => ({ ...e, inputHash: "ab" }))) );
  const i = (streak: number, ex: string[]) => inputsHash({ rulesVersion: 2, excluded: ex, zero: START, streakPrior: new Map([[A, streak]]) });
  assert.equal(i(1, [A, B]), i(1, [B, A]));
  assert.notEqual(i(1, [A]), i(2, [A]));
  assert.notEqual(i(1, [A]), i(1, [A, B]));
});
