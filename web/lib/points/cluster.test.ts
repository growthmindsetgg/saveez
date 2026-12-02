import { test } from "node:test";
import assert from "node:assert/strict";
import { detectClusters, type ClusterInput } from "./cluster.ts";
import type { ChainEvent, EventKind } from "./events.ts";
import { flagsHash } from "./hash.ts";
import { CLUSTER, WEEK_SECONDS } from "./rules.ts";
import { scoreEpoch } from "./score.ts";

const USDG = (n: number) => BigInt(Math.round(n * 1e6));
const START = 4 * 86_400 + 100 * WEEK_SECONDS;
const DAY = 86_400;
const NVDA = "0x0000000000000000000000000000000000001111";
const ROUTER = "0x00000000000000000000000000000000000000f1";
const GIFTBOX = "0x00000000000000000000000000000000000000f4";
const PAYROLL = "0x00000000000000000000000000000000000000f3";
const w = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const WINDOW = { fromBlock: 1000, toBlock: 1000 + WEEK_SECONDS - 1, startSec: START };

let seq = 0;
function ev(kind: EventKind, person: string, over: Partial<ChainEvent> & { day?: number; sec?: number } = {}): ChainEvent {
  const { day = 0, sec = 0, ...rest } = over;
  const ts = START + day * DAY + sec;
  seq += 1;
  return { kind, block: ts - START + 1000, logIndex: seq, tx: `0x${seq.toString(16)}`, ts, contract: ROUTER, person, usd: 0n, ...rest };
}

type Gifts = Map<string, { sender: string; usd: bigint }>;
type Fixture = { events: ChainEvent[]; gifts: Gifts; runEmployer: Map<string, string> };
const fixture = (): Fixture => ({ events: [], gifts: new Map(), runEmployer: new Map() });

let giftSeq = 0;
/** `from` sends a gift box worth `usd` that `to` opens `day` days in. */
function gift(f: Fixture, from: string, to: string, usd = 10, day = 0) {
  giftSeq += 1;
  const id = String(giftSeq);
  f.gifts.set(id, { sender: from, usd: USDG(usd) });
  f.events.push(ev("GiftOpened", to, { ref: id, contract: GIFTBOX, day, sec: giftSeq }));
}

let runSeq = 1000;
/** `employer` runs a payroll run that assigns salary to each employee. */
function payroll(f: Fixture, employer: string, employees: string[], usd = 100) {
  runSeq += 1;
  const id = String(runSeq);
  f.events.push(ev("RunCreated", employer, { ref: id, contract: PAYROLL, usd: USDG(usd * employees.length) }));
  for (const e of employees) f.events.push(ev("SalaryAssigned", e, { ref: id, contract: PAYROLL, usd: USDG(usd) }));
  f.runEmployer.set(id, employer);
}

const buy = (person: string, day = 0, sec = 0, usd = 20) => ev("Invested", person, { asset: NVDA, usd: USDG(usd), recurring: false, day, sec });

const run = (f: Fixture, over: Partial<ClusterInput> = {}) => {
  const excluded = new Set([ROUTER, GIFTBOX, PAYROLL]);
  const rows = scoreEpoch({ events: f.events, window: WINDOW, excluded, runEmployer: f.runEmployer, giftInfo: f.gifts });
  return detectClusters({ events: f.events, window: WINDOW, rows, excluded, runEmployer: f.runEmployer, giftInfo: f.gifts, ...over });
};
const flaggedWallets = (flags: ReturnType<typeof detectClusters>) => flags.map((x) => x.wallet);

test("a ring of 5 wallets gifting in a circle is flagged, with a machine-readable reason", () => {
  const f = fixture();
  const ring = [1, 2, 3, 4, 5].map(w);
  ring.forEach((a, i) => gift(f, a, ring[(i + 1) % 5]));
  const flags = run(f);
  assert.deepEqual(flaggedWallets(flags), ring);
  for (const x of flags) {
    assert.equal(x.reason.v, 1);
    assert.equal(x.reason.hits.length, 1);
    assert.equal(x.reason.hits[0].rule, "value_ring");
    assert.equal(x.reason.hits[0].size, 5);
    assert.match(x.reason.hits[0].group, /^[0-9a-f]{12}$/);
  }
  assert.equal(new Set(flags.map((x) => x.reason.hits[0].group)).size, 1, "one group id for the whole ring");
});

test("a normal family of 2 is not flagged, even when they gift each other and invest", () => {
  const f = fixture();
  gift(f, w(1), w(2), 10, 0);
  gift(f, w(2), w(1), 10, 1);
  f.events.push(buy(w(1)), buy(w(2), 0, 5));
  assert.deepEqual(run(f), []);
});

test("a sender with a few friends, and a business paying many employees, are not flagged", () => {
  const f = fixture();
  for (const friend of [2, 3, 4]) gift(f, w(1), w(friend));
  // a business with 12 employees: a big star, never a ring
  const staff = Array.from({ length: 12 }, (_, i) => w(100 + i));
  payroll(f, w(50), staff);
  for (const s of staff) f.events.push(ev("Claimed", s, { contract: PAYROLL, usd: USDG(10), ref: String(runSeq), sec: 5 }));
  assert.deepEqual(run(f), []);
});

test("a loop of 3 wallets is the smallest ring; a loop of 2 never is", () => {
  const three = fixture();
  gift(three, w(1), w(2));
  gift(three, w(2), w(3));
  gift(three, w(3), w(1));
  assert.deepEqual(flaggedWallets(run(three)), [w(1), w(2), w(3)]);
  const two = fixture();
  gift(two, w(1), w(2));
  gift(two, w(2), w(1));
  assert.deepEqual(run(two), []);
});

test("a payroll ring (A pays B, B pays C, C pays A) is flagged, but the same businesses paying in a line are not", () => {
  const ring = fixture();
  payroll(ring, w(1), [w(2)]);
  payroll(ring, w(2), [w(3)]);
  payroll(ring, w(3), [w(1)]);
  const flags = run(ring);
  assert.deepEqual(flaggedWallets(flags), [w(1), w(2), w(3)]);
  assert.ok(flags.every((x) => x.reason.hits[0].rule === "value_ring"));
  const line = fixture();
  payroll(line, w(1), [w(2)]);
  payroll(line, w(2), [w(3)]);
  assert.deepEqual(run(line), []);
});

test("a mixed ring of a gift and payroll pay is found too", () => {
  const f = fixture();
  gift(f, w(1), w(2));
  payroll(f, w(2), [w(3)]);
  gift(f, w(3), w(1));
  assert.deepEqual(flaggedWallets(run(f)), [w(1), w(2), w(3)]);
});

test("gift fan-out: one sender and 10 wallets that only open the gift are flagged; 9 are caught only as a closed group, and receivers who also invest are not", () => {
  const many = fixture();
  const receivers = Array.from({ length: CLUSTER.fanOutMin }, (_, i) => w(100 + i));
  for (const r of receivers) gift(many, w(1), r);
  const flags = run(many);
  assert.deepEqual(flaggedWallets(flags), [w(1), ...receivers].sort());
  assert.ok(flags.every((x) => x.reason.hits.some((h) => h.rule === "gift_fan_out")));

  const nine = fixture();
  for (const r of receivers.slice(0, CLUSTER.fanOutMin - 1)) gift(nine, w(1), r);
  // 9 is below the fan-out size; a closed group of 10 gift-only wallets is still caught, by the other rule.
  assert.ok(run(nine).every((x) => x.reason.hits.every((h) => h.rule === "gift_closed_group")));
  assert.ok(run(nine).length > 0);

  const active = fixture();
  receivers.forEach((r, i) => {
    gift(active, w(1), r);
    active.events.push(buy(r, 1, i * 1000));
  });
  assert.deepEqual(run(active), []);
});

test("a closed group of 6 that only trades gifts is flagged; 5 is not; one member who invests clears it", () => {
  const group = [1, 2, 3, 4, 5, 6].map(w);
  const six = fixture();
  for (const r of group.slice(1)) gift(six, group[0], r);
  const flags = run(six);
  assert.deepEqual(flaggedWallets(flags), group);
  assert.ok(flags.every((x) => x.reason.hits.some((h) => h.rule === "gift_closed_group")));

  const five = fixture();
  for (const r of group.slice(1, 5)) gift(five, group[0], r);
  assert.deepEqual(run(five), []);

  const invests = fixture();
  for (const r of group.slice(1)) gift(invests, group[0], r);
  invests.events.push(buy(group[3], 2));
  assert.deepEqual(run(invests), []);
});

/** The wallets all did the very same three person-driven actions in the very same minutes. */
function lockstep(f: Fixture, wallets: string[]) {
  for (const x of wallets) {
    f.events.push(buy(x, 0, 100), buy(x, 1, 100), ev("EarningStarted", x, { usd: USDG(20), day: 2, sec: 100 }));
  }
}

test("identical fingerprints alone do not flag 5 wallets; 8 with no link at all are flagged as bulk", () => {
  const five = fixture();
  lockstep(five, [1, 2, 3, 4, 5].map(w));
  assert.deepEqual(run(five), []);
  const eight = fixture();
  const group = Array.from({ length: 8 }, (_, i) => w(i + 1));
  lockstep(eight, group);
  const flags = run(eight);
  assert.deepEqual(flaggedWallets(flags), group);
  assert.ok(flags.every((x) => x.reason.hits[0].rule === "fingerprint_bulk"));
});

test("a fingerprint plus a link (a business that assigned pay to 3 of them) flags the group", () => {
  const f = fixture();
  const group = [1, 2, 3, 4, 5].map(w);
  lockstep(f, group);
  payroll(f, w(60), [w(1), w(2), w(3)]);
  const flags = run(f);
  assert.deepEqual(flaggedWallets(flags), group);
  assert.ok(flags.every((x) => x.reason.hits[0].rule === "fingerprint_linked"));
  // Only two of them linked: not enough.
  const two = fixture();
  lockstep(two, group);
  payroll(two, w(60), [w(1), w(2)]);
  assert.deepEqual(run(two), []);
});

test("buys the keeper runs on a schedule are not a fingerprint: 30 plans run in one batch flag nobody", () => {
  const f = fixture();
  for (let i = 1; i <= 30; i++) {
    for (const day of [0, 1, 2]) f.events.push(ev("PlanExecuted", w(i), { asset: NVDA, usd: USDG(50), day, sec: 10 }));
  }
  assert.deepEqual(run(f), []);
});

test("different amounts or times break a fingerprint", () => {
  const f = fixture();
  const group = Array.from({ length: 8 }, (_, i) => w(i + 1));
  lockstep(f, group.slice(0, 7));
  const odd = group[7];
  f.events.push(buy(odd, 0, 100, 21), buy(odd, 1, 100, 21), ev("EarningStarted", odd, { usd: USDG(21), day: 2, sec: 100 }));
  assert.deepEqual(run(f), [], "7 identical and 1 different is below the bulk size");
});

test("SaveEZ contracts are never part of a ring, and events outside the epoch are ignored", () => {
  const f = fixture();
  gift(f, w(1), w(2));
  gift(f, w(2), ROUTER); // a contract in the loop: it is not a node
  gift(f, ROUTER, w(1));
  assert.deepEqual(run(f), []);
  const outside = fixture();
  const ring = [1, 2, 3].map(w);
  ring.forEach((a, i) => gift(outside, a, ring[(i + 1) % 3]));
  assert.deepEqual(run(outside, { window: { fromBlock: 1000 + WEEK_SECONDS, toBlock: 1000 + 2 * WEEK_SECONDS } }), []);
});

test("a flagged wallet keeps its points: the detector never changes a score", () => {
  const f = fixture();
  const ring = [1, 2, 3].map(w);
  ring.forEach((a, i) => gift(f, a, ring[(i + 1) % 3]));
  const excluded = new Set([ROUTER, GIFTBOX, PAYROLL]);
  const input = { events: f.events, window: WINDOW, excluded, runEmployer: f.runEmployer, giftInfo: f.gifts };
  const before = JSON.stringify(scoreEpoch(input));
  detectClusters({ ...input, rows: scoreEpoch(input) });
  assert.equal(JSON.stringify(scoreEpoch(input)), before);
  assert.ok(scoreEpoch(input).every((r) => r.points > 0));
});

test("deterministic: shuffled events give the same flags and the same hash; a different ring gives another", () => {
  const f = fixture();
  const ring = [1, 2, 3, 4, 5].map(w);
  ring.forEach((a, i) => gift(f, a, ring[(i + 1) % 5]));
  const group = Array.from({ length: 8 }, (_, i) => w(200 + i));
  lockstep(f, group);
  const a = run(f);
  assert.equal(a.length, 13);
  const b = run({ ...f, events: [...f.events].reverse() });
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.equal(flagsHash(a), flagsHash(b));
  assert.equal(flagsHash([...a].reverse()), flagsHash(a), "the hash does not depend on the list order");
  const g = fixture();
  [1, 2, 3].forEach((x, i, l) => gift(g, w(x), w(l[(i + 1) % 3])));
  assert.notEqual(flagsHash(run(g)), flagsHash(a));
});
