import { test } from "node:test";
import assert from "node:assert/strict";
import { BADGES, EMPTY_GAME_INPUT, FIRST_PLAN_EXAMPLE, STREAK_GRACE_DAYS, STREAK_GRACE_SECONDS, TITLES, XP, XP_RULES, gameState, levelFor, levelStart, levelTable, newlyEarned, planStreak, streakFor, titleFor, xpExplanationText, xpFor, xpGuide, xpMarkdown, type GameInput } from "./game.ts";

const empty: GameInput = { assetsHeld: 0, activePlans: 0, sipRuns: 0, streak: 0, vaultUsd: 0, gifts: 0, borrowed: false, earning: false };

test("a new wallet has no XP, level 1, no badges", () => {
  const s = gameState(empty);
  assert.equal(s.xp, 0);
  assert.equal(s.level, 1);
  assert.equal(s.earned.length, 0);
  assert.equal(s.locked.length, BADGES.length);
});

test("levels follow 100, 300, 600 XP", () => {
  assert.equal(levelFor(99).level, 1);
  assert.equal(levelFor(100).level, 2);
  assert.equal(levelFor(299).level, 2);
  assert.equal(levelFor(300).level, 3);
  assert.equal(levelFor(600).level, 4);
  assert.ok(levelFor(150).progress > 0 && levelFor(150).progress < 1);
});

test("habits earn XP, amounts do not", () => {
  const small = { ...empty, assetsHeld: 1, activePlans: 1, sipRuns: 4, streak: 4, vaultUsd: 20 };
  const big = { ...small, vaultUsd: 50 };
  assert.equal(xpFor(small), xpFor(big));
});

test("negative inputs never produce negative XP", () => {
  assert.equal(xpFor({ ...empty, sipRuns: -5, streak: -2 }), 0);
});

test("badges are celebrated once", () => {
  const g = { ...empty, assetsHeld: 1, activePlans: 1 };
  const fresh = newlyEarned(g, []);
  assert.deepEqual(fresh.map((b) => b.id).sort(), ["autopilot", "first-buy"]);
  assert.equal(newlyEarned(g, ["first-buy", "autopilot"]).length, 0);
});

test("streak badges are real goals now (SipRouter v2 counts runs on chain)", () => {
  for (const id of ["streak-4", "streak-12"]) assert.equal(BADGES.find((b) => b.id === id)?.soon, undefined);
  assert.deepEqual(gameState({ ...empty, streak: 4 }).earned.map((b) => b.id), ["streak-4"]);
  assert.ok(gameState({ ...empty, streak: 12 }).earned.some((b) => b.id === "streak-12"));
});

const WEEK = 7 * 86_400;
const T = 1_900_000_000;

test("streak: an on-schedule weekly plan counts its runs", () => {
  // Ran 5 times, last buy a day ago, next slot in 6 days.
  const p = { active: true, runsDone: 5, lastBuyAt: T - 86_400, interval: WEEK, nextBuyAt: T + 6 * 86_400 };
  assert.equal(planStreak(p, T), 5);
  // A buy that is due but a little late (keeper waits for a fresh price) still keeps it.
  assert.equal(planStreak({ ...p, nextBuyAt: T - 2 * 86_400, lastBuyAt: T - WEEK - 2 * 86_400 }, T), 5);
});

test("streak: it pauses while a buy is overdue, after a late run, or after a restart", () => {
  // Due 5 days ago and still not bought.
  const p = { active: true, runsDone: 5, lastBuyAt: T - 12 * 86_400, interval: WEEK, nextBuyAt: T - 5 * 86_400 };
  assert.equal(planStreak(p, T), 0);
  // The last buy ran 4 days after its slot (late): paused.
  assert.equal(planStreak({ ...p, lastBuyAt: T - 2 * 86_400, nextBuyAt: T + 86_400 }, T), 0);
  // The last buy was long before the current slot (the plan was set again after a pause): paused.
  assert.equal(planStreak({ ...p, lastBuyAt: T - 20 * 86_400, nextBuyAt: T + 86_400 }, T), 0);
});

test("streak: no runs, an ended plan, or no plan count 0; the wallet takes its best plan", () => {
  assert.equal(planStreak({ active: true, runsDone: 0, lastBuyAt: 0, interval: WEEK, nextBuyAt: T + 1 }, T), 0);
  assert.equal(planStreak({ active: false, runsDone: 9, lastBuyAt: T - 86_400, interval: 0, nextBuyAt: 0 }, T), 0);
  const a = { active: true, runsDone: 3, lastBuyAt: T - 86_400, interval: WEEK, nextBuyAt: T + 6 * 86_400 };
  const b = { ...a, runsDone: 8 };
  assert.equal(streakFor([a, b], T), 8);
  assert.equal(streakFor([], T), 0);
});

test("streak: documented limit, a skipped buy leaves no trace once the next buy runs on time", () => {
  // The keeper ran a whole slot late (SipRouter skipped that slot); the next buy then ran on time.
  // runsDone counts buys, not slots, and lastBuyAt only keeps the latest: the full count is back.
  assert.equal(planStreak({ active: true, runsDone: 7, lastBuyAt: T, interval: WEEK, nextBuyAt: T + WEEK }, T), 7);
});

test("streak: documented limit, a restarted plan counts lifetime runs once its first new buy runs", () => {
  // Old plan ran 10 times and was cancelled long ago; a new plan has not run yet: no streak.
  const restarted = { active: true, runsDone: 10, lastBuyAt: T - 200 * 86_400, interval: WEEK, nextBuyAt: T + 3 * 86_400 };
  assert.equal(planStreak(restarted, T), 0);
  // Its first new buy runs: runsDone is now 11 (lifetime), and that is what the streak shows.
  assert.equal(planStreak({ ...restarted, runsDone: 11, lastBuyAt: T, nextBuyAt: T + WEEK }, T), 11);
});

test("the XP explainer is generated from the rules, so it cannot drift", () => {
  // levelStart is exactly where levelFor moves up.
  for (let n = 1; n <= 30; n++) {
    assert.equal(levelFor(levelStart(n)).level, n, `level ${n} starts at ${levelStart(n)}`);
    if (n > 1) assert.equal(levelFor(levelStart(n) - 1).level, n - 1);
  }
  assert.deepEqual(levelTable(5).map((l) => l.startsAt), [0, 100, 300, 600, 1000]);
  assert.deepEqual(levelTable(8).map((l) => l.title), [...TITLES, TITLES[TITLES.length - 1]]);
  // Every XP source is listed once, with the value xpFor uses.
  assert.deepEqual(XP_RULES.map((r) => r.key).sort(), Object.keys(XP).sort());
  for (const r of XP_RULES) assert.equal(r.xp, XP[r.key]);
  const g = xpGuide();
  assert.deepEqual(g.badges.map((b) => b.id), BADGES.map((b) => b.id));
  assert.equal(g.streak.graceDays, STREAK_GRACE_SECONDS / 86_400);
  assert.equal(STREAK_GRACE_DAYS, 3);
  assert.equal(g.titles.at(-1)!.andAbove, true);
  assert.equal(titleFor(g.titles.at(-1)!.fromLevel + 5), g.titles.at(-1)!.title);
  // The worked example is real maths: one asset + one plan + their two badges.
  assert.equal(g.example.xp, xpFor(FIRST_PLAN_EXAMPLE));
  assert.equal(g.example.xp, XP.perAsset + XP.perPlan + 2 * XP.perBadge);
  assert.equal(g.example.level, levelFor(g.example.xp).level);
  assert.equal(gameState(EMPTY_GAME_INPUT).xp, 0);
  // Text and markdown carry the same numbers and every badge name; no em dashes in copy.
  const text = xpExplanationText();
  const md = xpMarkdown();
  for (const out of [text, md]) {
    for (const r of XP_RULES) assert.ok(out.includes(`${r.xp}`), `${r.key} missing`);
    for (const b of BADGES) assert.ok(out.includes(b.name), `${b.name} missing`);
    for (const t of TITLES) assert.ok(out.includes(t), `${t} missing`);
    assert.ok(!out.includes(String.fromCharCode(0x2014)), "no em dash");
  }
  assert.match(md, /^\| 4 \| 600 \| Committed \|$/m);
});

test("level titles are the calm set, on the same thresholds", () => {
  assert.deepEqual([...TITLES], ["Starter", "Regular", "Steady", "Committed", "Long term", "Veteran", "Legend"]);
  assert.equal(titleFor(1), "Starter");
  assert.equal(gameState(EMPTY_GAME_INPUT).title, "Starter");
  assert.equal(titleFor(levelFor(300).level), "Steady");
  assert.equal(titleFor(7), "Legend");
  assert.equal(titleFor(12), "Legend");
});
