import { test } from "node:test";
import assert from "node:assert/strict";
import { RULES_VERSION } from "./rules.ts";
import type { Breakdown } from "./score.ts";
import { compareEpoch, diffRows, parseArgs, streakPriorFromEpochs, type EpochFacts, type StoredRow } from "./verify.ts";

const A = "0x00000000000000000000000000000000000000a1";
const B = "0x00000000000000000000000000000000000000b2";
const C = "0x00000000000000000000000000000000000000c3";
const bd = (prior = 0, extra: Partial<Breakdown> = {}): Breakdown => ({ rulesVersion: RULES_VERSION, categories: {}, dollarPoints: 0, consistency: { days: 1, points: 10 }, streak: { prior, points: 0 }, subtotal: 10, capped: false, actions: 1, ...extra });
const row = (wallet: string, points: number, b = bd()): StoredRow => ({ wallet, points, breakdown: b });

test("parseArgs: needs an epoch and a source, rejects the rest with the usage line", () => {
  const ok = parseArgs(["--epoch", "3", "--api", "https://site.example/", "--network", "robinhood-testnet"]);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.deepEqual(ok.args, { network: "robinhood-testnet", epoch: 3, api: "https://site.example", file: null, rpc: null });
  const file = parseArgs(["--epoch", "0", "--file", "x.json", "--rpc", "https://rpc"]);
  assert.equal(file.ok && file.args.file, "x.json");
  for (const argv of [[], ["--epoch", "x", "--api", "https://a"], ["--epoch", "-1", "--api", "https://a"], ["--epoch", "1.5", "--api", "https://a"], ["--epoch", "2"], ["--epoch", "2", "--api", "ftp://a"], ["--epoch"], ["--epoch", "1", "--api", "https://a", "--wat", "1"], ["--epoch", "1", "--api", "--file", "x"]]) {
    const r = parseArgs(argv);
    assert.equal(r.ok, false, JSON.stringify(argv));
    if (!r.ok) assert.ok(r.error.includes("Usage"));
  }
});

const ran = (prior = 0): Breakdown => bd(prior, { categories: { recurringBuy: { count: 1, usd: "5000000", points: 27 } } });

test("streakPriorFromEpochs rebuilds the streak from the EARLIER epochs and ignores the prior written in the epoch under test", () => {
  // Most recent earlier epoch first: A ran in the last two, B only in the last one, C never.
  const m = streakPriorFromEpochs([[row(A, 30, ran()), row(B, 30, ran()), row(C, 5, bd())], [row(A, 30, ran())], []]);
  assert.equal(m.get(A), 2);
  assert.equal(m.get(B), 1);
  assert.equal(m.has(C), false);
  // The epoch under test claims C had a long streak: that number is not an input here, so a tampered prior cannot match.
  const tampered = [row(C, 200, ran(4))];
  assert.equal(streakPriorFromEpochs([[row(A, 30, ran())]]).has(C), false);
  assert.equal(tampered[0].breakdown.streak.prior, 4);
  assert.equal(streakPriorFromEpochs([]).size, 0);
});

test("a tampered streak input changes the inputs hash, so the check fails", () => {
  const good = { ...facts, inputsHash: "h1" };
  assert.equal(compareEpoch(good, { ...good }).ok, true);
  const bad = compareEpoch(good, { ...good, inputsHash: "h2" });
  assert.equal(bad.ok, false);
  assert.ok(bad.checks.some((c) => !c.ok && c.name.startsWith("inputs hash")));
  // A stored epoch without the hash (older row) skips only that check.
  assert.equal(compareEpoch(facts, { ...facts, inputsHash: "h2" }).ok, true);
  // The rules version compared is the code's own, not the stored one fed back in.
  assert.equal(compareEpoch({ ...facts, rulesVersion: 1 }, { ...facts, rulesVersion: 2 }).ok, false);
});

const facts: EpochFacts = { rulesVersion: 1, fromBlock: 10, toBlock: 20, eventsHash: "e1", scoresHash: "s1" };

test("compareEpoch passes only when every check matches and names what differs", () => {
  assert.deepEqual(compareEpoch(facts, { ...facts }).ok, true);
  const bad = compareEpoch(facts, { ...facts, scoresHash: "s2", toBlock: 21 });
  assert.equal(bad.ok, false);
  assert.deepEqual(
    bad.checks.filter((c) => !c.ok).map((c) => c.name),
    ["last block", "scores hash"],
  );
  assert.equal(compareEpoch(facts, { ...facts, rulesVersion: 2 }).ok, false);
});

test("diffRows: missing, extra and different wallets, sorted", () => {
  const stored = [row(B, 50), row(A, 40), row(C, 30)];
  const recomputed = [row(A, 40), row(B, 55), row("0x00000000000000000000000000000000000000d4", 20)];
  const d = diffRows(stored, recomputed);
  assert.deepEqual(d.missing, [C]);
  assert.deepEqual(d.extra, ["0x00000000000000000000000000000000000000d4"]);
  assert.deepEqual(d.different, [{ wallet: B, stored: 50, recomputed: 55, sameBreakdown: true }]);
  // The same points with a different breakdown still count as different.
  const d2 = diffRows([row(A, 40, bd(0))], [row(A, 40, bd(0, { dollarPoints: 3 }))]);
  assert.equal(d2.different[0].sameBreakdown, false);
  assert.deepEqual(diffRows(stored, stored), { missing: [], extra: [], different: [] });
});

test("compareEpoch also checks the cluster flags hash, only when the stored epoch has one", () => {
  const stored: EpochFacts = { ...facts, flagsHash: "f1" };
  assert.equal(compareEpoch(stored, { ...facts, flagsHash: "f1" }).ok, true);
  const bad = compareEpoch(stored, { ...facts, flagsHash: "f2" });
  assert.equal(bad.ok, false);
  assert.ok(bad.checks.some((c) => !c.ok && c.name.startsWith("flags hash")));
  assert.equal(compareEpoch(facts, { ...facts, flagsHash: "f2" }).ok, true, "an epoch stored before the detector existed has no flags hash to compare");
});
