import { test } from "node:test";
import assert from "node:assert/strict";
import type { Track } from "../../points/api-types.ts";
import { POINTS_NOTE } from "../../points/copy.ts";
import { epochStart } from "../../points/epoch.ts";
import { LEADERBOARD_MIN_POINTS, RULES_VERSION } from "../../points/rules.ts";
import type { Breakdown } from "../../points/score.ts";
import { agentLeaderboard, agentWalletPoints, chainMatches } from "./agent.ts";
import { isAddress, leaderboard, metaAnswer, metaOf, parseScope, parseTrack, walletPoints, type ApiDeps, type PointsReader, type StoredScore } from "./api.ts";
import { prepareRows } from "./prepares.ts";
import type { EpochRecord } from "./store.ts";

const ZERO = Date.parse("2026-12-07T00:00:00Z") / 1000;
const NOW = epochStart(ZERO, 3) + 86_400; // inside epoch 3
const A = "0x00000000000000000000000000000000000000a1";
const B = "0x00000000000000000000000000000000000000b2";
const C = "0x00000000000000000000000000000000000000c3";
const NETWORK = { chainId: 46630, name: "Robinhood Chain Testnet", testnet: true };

const bd: Breakdown = { rulesVersion: RULES_VERSION, categories: {}, dollarPoints: 0, consistency: { days: 1, points: 10 }, streak: { prior: 0, points: 0 }, subtotal: 0, capped: false, actions: 1 };
const epochRow = (epoch: number, status: "final" | "provisional"): EpochRecord => ({
  chainId: 46630,
  epoch,
  startsAt: new Date(epochStart(ZERO, epoch) * 1000).toISOString(),
  endsAt: new Date(epochStart(ZERO, epoch + 1) * 1000).toISOString(),
  fromBlock: 1,
  toBlock: 2,
  rulesVersion: 1,
  status,
  eventsHash: "e",
  scoresHash: "s",
});

const SCORES: (StoredScore & { flagged?: boolean })[] = [
  { epoch: 3, wallet: A, points: 87, track: "person", breakdown: bd },
  { epoch: 2, wallet: A, points: 142, track: "person", breakdown: bd },
  { epoch: 1, wallet: A, points: 60, track: "person", breakdown: bd },
  { epoch: 2, wallet: B, points: 200, track: "person", breakdown: bd },
  { epoch: 2, wallet: C, points: 15, track: "person", breakdown: bd }, // under the minimum: not listed
  { epoch: 2, wallet: "0x00000000000000000000000000000000000000d4", points: 300, track: "agent", breakdown: bd },
  { epoch: 2, wallet: "0x00000000000000000000000000000000000000e5", points: 999, track: "person", breakdown: bd, flagged: true },
];
const EPOCHS = [epochRow(1, "final"), epochRow(2, "final"), epochRow(3, "provisional")];

function reader(): PointsReader {
  const listed = (epoch: number, track: Track) => SCORES.filter((s) => s.epoch === epoch && s.track === track && !s.flagged && s.points >= LEADERBOARD_MIN_POINTS).sort((a, b) => b.points - a.points || (a.wallet < b.wallet ? -1 : 1));
  const totals = (track: Track) => {
    const m = new Map<string, { points: number; weeks: number }>();
    for (const s of SCORES.filter((x) => x.track === track && !x.flagged && EPOCHS.find((e) => e.epoch === x.epoch)?.status === "final")) {
      const t = m.get(s.wallet) ?? { points: 0, weeks: 0 };
      m.set(s.wallet, { points: t.points + s.points, weeks: t.weeks + 1 });
    }
    return [...m].map(([wallet, t]) => ({ wallet, ...t })).filter((x) => x.points >= LEADERBOARD_MIN_POINTS).sort((a, b) => b.points - a.points);
  };
  return {
    async epochs(_c, ns) {
      return EPOCHS.filter((e) => ns.includes(e.epoch));
    },
    async lastFinalEpoch() {
      return 2;
    },
    async walletScores(_c, w, limit) {
      return SCORES.filter((s) => s.wallet === w).sort((a, b) => b.epoch - a.epoch).slice(0, limit);
    },
    async countAbove(_c, e, t, p) {
      return listed(e, t).filter((s) => s.points > p).length;
    },
    async board(_c, e, t, n) {
      return listed(e, t).slice(0, n).map((s) => ({ wallet: s.wallet, points: s.points }));
    },
    async allTimeBoard(_c, t, n) {
      return totals(t).slice(0, n);
    },
    async allTime(_c, w, track) {
      const all = (track ? [track] : (["person", "agent"] as Track[])).flatMap((t) => totals(t)).filter((x) => x.wallet === w);
      return { points: all.reduce((n, x) => n + x.points, 0), weeks: all.reduce((n, x) => n + x.weeks, 0) };
    },
    async countAboveAllTime(_c, t, p) {
      return totals(t).filter((x) => x.points > p).length;
    },
    async hiddenCount(_c, scope, t) {
      return SCORES.filter((s) => s.track === t && s.flagged && s.points >= LEADERBOARD_MIN_POINTS && (scope === "all" ? EPOCHS.find((e) => e.epoch === s.epoch)?.status === "final" : s.epoch === scope.epoch)).length;
    },
  };
}

const deps = (over: Partial<ApiDeps> = {}): ApiDeps => ({ configured: true, chainId: 46630, network: NETWORK, zero: ZERO, now: NOW, reader: reader(), ...over });

test("input parsing", () => {
  assert.equal(isAddress(A), true);
  assert.equal(isAddress("0x123"), false);
  assert.equal(isAddress("0xZZ00000000000000000000000000000000000000"), false);
  assert.equal(parseTrack("people"), "person");
  assert.equal(parseTrack("agents"), "agent");
  assert.equal(parseTrack(null), "person");
  assert.equal(parseTrack("robots"), null);
  assert.equal(parseScope(null), "last");
  assert.equal(parseScope("all"), "all");
  assert.equal(parseScope("year"), null);
});

test("meta: the running week, the network, the note", () => {
  const m = metaOf(deps());
  assert.equal(m.started, true);
  assert.equal(m.currentEpoch?.epoch, 3);
  assert.equal(m.network.testnet, true);
  assert.equal(m.rulesVersion, RULES_VERSION);
  assert.ok(m.note.startsWith(POINTS_NOTE));
  const before = metaOf(deps({ now: ZERO - 100 }));
  assert.equal(before.started, false);
  assert.equal(before.currentEpoch, null);
  assert.equal(before.firstEpochStartsAt, new Date(ZERO * 1000).toISOString());
  assert.equal(metaOf(deps({ zero: null })).firstEpochStartsAt, null);
});

test("without the database: configured false, empty, no reader needed, no crash", async () => {
  const d = deps({ configured: false, reader: null });
  const w = await walletPoints(d, A);
  assert.equal(w.configured, false);
  assert.equal(w.thisWeek, null);
  assert.deepEqual(w.history, []);
  assert.ok(w.note.includes("not connected"));
  const b = await leaderboard(d, "person", "last", A);
  assert.equal(b.configured, false);
  assert.deepEqual(b.rows, []);
  const agent = await agentWalletPoints(d, A, null);
  assert.equal(agent.ok, false);
  assert.equal(agent.ok === false && agent.code, "not_available");
});

test("a wallet's points: this week provisional, last week final with a rank, all time over final weeks", async () => {
  const w = await walletPoints(deps(), A);
  assert.equal(w.thisWeek?.points, 87);
  assert.equal(w.thisWeek?.provisional, true);
  assert.equal(w.lastWeek?.points, 142);
  assert.equal(w.lastWeek?.provisional, false);
  assert.equal(w.lastWeek?.rank, 2); // B has 200; the flagged wallet and the agent are not counted
  assert.deepEqual(w.allTime, { points: 202, weeks: 2, excludesFlagged: false }); // epochs 1 and 2 are final; epoch 3 is not
  // History lists closed weeks (not the running one), newest first.
  assert.deepEqual(
    w.history.map((x) => x.epoch),
    [2, 1],
  );
  assert.equal(w.address, A);
});

test("a new wallet has no rows: empty, not an error", async () => {
  const w = await walletPoints(deps(), "0x0000000000000000000000000000000000000fff");
  assert.equal(w.thisWeek, null);
  assert.equal(w.lastWeek, null);
  assert.deepEqual(w.allTime, { points: 0, weeks: 0, excludesFlagged: false });
});

test("a wallet under the minimum has points but no rank", async () => {
  const w = await walletPoints(deps(), C);
  assert.equal(w.lastWeek?.points, 15);
  assert.equal(w.lastWeek?.rank, null);
  assert.equal(w.lastWeek?.listed, false);
});

test("older weeks have no place worked out (listed null, shown as a dash), never a false 'not listed'", async () => {
  const w = await walletPoints(deps(), A);
  const old = w.history.find((x) => x.epoch === 1)!;
  assert.equal(old.rank, null);
  assert.equal(old.listed, null);
  assert.equal(w.lastWeek?.listed, true);
});

test("a flagged wallet sees the flag, no rank, and a note that hidden weeks are left out of the total", async () => {
  const w = await walletPoints(deps(), "0x00000000000000000000000000000000000000e5");
  assert.equal(w.lastWeek?.flagged, true);
  assert.equal(w.lastWeek?.rank, null);
  assert.equal(w.lastWeek?.listed, false);
  assert.equal(w.allTime.excludesFlagged, true);
});

test("ties share a place (competition ranking), the same rule as the single-wallet rank", async () => {
  const tie: StoredScore[] = [
    { epoch: 2, wallet: "0x00000000000000000000000000000000000000f6", points: 200, track: "person", breakdown: bd },
    { epoch: 2, wallet: "0x00000000000000000000000000000000000000f7", points: 200, track: "person", breakdown: bd },
  ];
  SCORES.push(...tie);
  try {
    const b = await leaderboard(deps(), "person", "last", null);
    assert.deepEqual(b.rows.map((r) => r.rank), [1, 1, 1, 4]);
    const mine = await walletPoints(deps(), tie[0].wallet);
    assert.equal(mine.lastWeek?.rank, 1);
  } finally {
    SCORES.splice(SCORES.length - 2, 2);
  }
});

test("the all-time 'you' row ranks within the same track as the board", async () => {
  const all = await leaderboard(deps(), "person", "all", A, 1);
  assert.equal(all.rows.length, 1);
  assert.equal(all.you?.wallet, A);
  assert.equal(all.you?.rank, 1); // 202 is the best person total; the agent's 300 is on another board
});

test("a request without a wallet answers from the meta only: no database read", async () => {
  const d = deps({ reader: new Proxy({}, { get: () => () => Promise.reject(new Error("must not read")) }) as PointsReader });
  const m = metaAnswer(d);
  assert.equal(m.thisWeek, null);
  assert.equal(m.configured, true);
  assert.equal(m.currentEpoch?.epoch, 3);
});

test("the people leaderboard hides flagged wallets, the agent track and anyone under the minimum", async () => {
  const b = await leaderboard(deps(), "person", "last", null);
  assert.equal(b.epoch, 2);
  assert.deepEqual(
    b.rows.map((r) => [r.rank, r.wallet, r.points]),
    [
      [1, B, 200],
      [2, A, 142],
    ],
  );
  assert.equal(b.provisional, false);
  assert.equal(b.you, null);
  const agents = await leaderboard(deps(), "agent", "last", null);
  assert.equal(agents.rows.length, 1);
});

test("your own row is returned even outside the top rows", async () => {
  const mine = await leaderboard(deps(), "person", "last", A, 1);
  assert.equal(mine.rows.length, 1);
  assert.equal(mine.you?.wallet, A);
  assert.equal(mine.you?.rank, 2);
  const nobody = await leaderboard(deps(), "person", "last", C);
  assert.equal(nobody.you, null); // under the minimum
});

test("this week and all time boards", async () => {
  const cur = await leaderboard(deps(), "person", "current", null);
  assert.equal(cur.epoch, 3);
  assert.equal(cur.provisional, true);
  assert.deepEqual(cur.rows.map((r) => r.wallet), [A]);
  const all = await leaderboard(deps(), "person", "all", A);
  assert.equal(all.epoch, null);
  assert.deepEqual(all.rows.map((r) => [r.wallet, r.points, r.weeks]), [
    [B, 200, 1],
    [A, 202, 2],
  ].sort((x, y) => (y[1] as number) - (x[1] as number)));
  assert.equal(all.you?.wallet, A);
});

test("the first epoch has no 'last week'", async () => {
  const b = await leaderboard(deps({ now: epochStart(ZERO, 0) + 3600 }), "person", "last", null);
  assert.deepEqual(b.rows, []);
});

test("no private data: only the documented keys leave", async () => {
  const w = await walletPoints(deps(), A);
  const keys = new Set(Object.keys(w));
  for (const k of keys) assert.ok(["configured", "started", "network", "rulesVersion", "currentEpoch", "firstEpochStartsAt", "note", "address", "thisWeek", "lastWeek", "allTime", "history"].includes(k), k);
  assert.deepEqual(Object.keys(w.network).sort(), ["chainId", "name", "testnet"]);
});

test("agent answer: shape, the no cash value note, and never a transaction", async () => {
  const r = await agentWalletPoints(deps(), A, null);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.address, A);
  assert.equal(r.thisWeek?.points, 87);
  assert.equal(r.thisWeek?.provisional, true);
  assert.equal(r.lastWeek?.points, 142);
  assert.equal(r.rank, 2);
  assert.equal(r.rulesVersion, RULES_VERSION);
  assert.ok(r.note.includes("No cash value"));
  assert.ok(r.note.includes("not a token"));
  const text = JSON.stringify(r);
  for (const banned of ["transactions", "calldata", "data\":\"0x", "walletSendCalls", "steps"]) assert.equal(text.includes(banned), false, banned);
  assert.equal(r.testnet?.includes("test"), true);
});

test("agent inputs are validated, and the chain must be this site's network", async () => {
  const bad = await agentWalletPoints(deps(), "0x12", null);
  assert.equal(bad.ok === false && bad.code, "invalid_input");
  const none = await agentWalletPoints(deps(), null, null);
  assert.equal(none.ok === false && none.code, "invalid_input");
  assert.equal((await agentWalletPoints(deps(), A, "4663")).ok, false);
  assert.equal((await agentWalletPoints(deps(), A, "46630")).ok, true);
  assert.equal((await agentWalletPoints(deps(), A, "robinhood-testnet")).ok, true);
  assert.equal(chainMatches("Robinhood Chain Testnet", deps()), true);
  assert.equal(chainMatches("base", deps()), false);
  const lb = await agentLeaderboard(deps(), { track: "agents", scope: "last", address: null, chain: null });
  assert.equal(lb.ok, true);
  assert.equal(lb.ok && lb.rows[0].points, 300);
  assert.equal((await agentLeaderboard(deps(), { track: "x", scope: "last", address: null, chain: null })).ok, false);
});

test("the prepare log: rows only for a successful prepare, hash only, never calldata", () => {
  const tx = { step: 1, label: "Buy", chainId: 46630, from: A.toUpperCase().replace("0X", "0x"), to: "0x00000000000000000000000000000000000000F1", data: "0xdeadbeef", value: "0" };
  const rows = prepareRows({ ok: true, transactions: [tx, tx] }, { surface: "mcp", tool: "prepare_buy", chainId: 46630 });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].wallet, A);
  assert.equal(rows[0].to_address, "0x00000000000000000000000000000000000000f1");
  assert.equal(rows[0].surface, "mcp");
  assert.equal(rows[0].calldata_hash.length, 64);
  assert.equal(JSON.stringify(rows).includes("deadbeef"), false);
  assert.deepEqual(prepareRows({ ok: false }, { surface: "rest", tool: "prepare_buy" }), []);
  assert.deepEqual(prepareRows({ ok: true, transactions: [tx] }, { surface: "rest", tool: "get_portfolio" }), []);
  assert.deepEqual(prepareRows({ ok: true, transactions: [{ ...tx, from: "nope" }] }, { surface: "rest", tool: "prepare_buy" }), []);
  assert.deepEqual(prepareRows(null, { surface: "rest", tool: "prepare_buy" }), []);
});

test("a week under review is counted in a note on the board, never named, and the wallet is not ranked against the list", async () => {
  const E5 = "0x00000000000000000000000000000000000000e5";
  const last = await leaderboard(deps(), "person", "last", E5);
  assert.equal(last.hidden, 1);
  assert.equal(last.you, null, "a wallet under review has no place on the list");
  assert.ok(!last.rows.some((r) => r.wallet === E5));
  const all = await leaderboard(deps(), "person", "all", E5);
  assert.equal(all.hidden, 1);
  assert.equal((await leaderboard(deps(), "agent", "last", null)).hidden, 0);
  assert.equal((await leaderboard(deps({ configured: false, reader: null }), "person", "last", null)).hidden, 0);
});
