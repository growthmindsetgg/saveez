import { test } from "node:test";
import assert from "node:assert/strict";
import { BADGES, BADGE_GUIDE, EMPTY_GAME_INPUT, badgeProgress, xpFor, type GameInput } from "../game.ts";
import { badgeBoard, progressText } from "./badges.ts";

const g = (over: Partial<GameInput>): GameInput => ({ ...EMPTY_GAME_INPUT, ...over });
const ids = (list: { badge: { id: string } }[]) => list.map((x) => x.badge.id);

test("every badge has a guide with a page to go to, and none of it changes XP", () => {
  for (const b of BADGES) {
    const guide = BADGE_GUIDE[b.id];
    assert.ok(guide, `guide for ${b.id}`);
    assert.match(guide.href, /^\/[a-z]/);
    assert.ok(guide.todo.length > 10 && !guide.todo.includes("—"), `no em dash in ${b.id}`);
    assert.ok(guide.cta.length > 0);
  }
  assert.equal(Object.keys(BADGE_GUIDE).length, BADGES.length);
  // XP maths unchanged: a first plan is still 40 + 60 + 2 badges x 50.
  assert.equal(xpFor(g({ assetsHeld: 1, activePlans: 1 })), 200);
});

test("a counted badge shows progress; a yes or no badge never shows 0 of 1", () => {
  const streak = BADGES.find((b) => b.id === "streak-4")!;
  const p = badgeProgress(streak, g({ streak: 3 }))!;
  assert.deepEqual([p.have, p.need, p.unit], [3, 4, "buys in a row"]);
  assert.equal(progressText(p), "3 of 4 buys in a row");
  assert.equal(badgeProgress(BADGES.find((b) => b.id === "earner")!, g({})), null);
  assert.equal(badgeProgress(BADGES.find((b) => b.id === "first-buy")!, g({})), null);
  // Clamped, and money in whole dollars rounded down.
  const hundred = BADGES.find((b) => b.id === "hundred")!;
  assert.equal(badgeProgress(hundred, g({ vaultUsd: 5000 }))!.have, 100);
  assert.equal(badgeProgress(hundred, g({ vaultUsd: -3 }))!.have, 0);
  assert.equal(progressText(badgeProgress(hundred, g({ vaultUsd: 42.99 }))!), "$42 of $100 in your vault");
});

test("earned badges are ready to claim until claimed, then owned with the claim time", () => {
  const input = g({ assetsHeld: 1, activePlans: 1 });
  const fresh = badgeBoard(input, {});
  assert.deepEqual(ids(fresh.claimable), ["first-buy", "autopilot"]);
  assert.equal(fresh.owned.length, 0);
  assert.equal(fresh.locked.length, BADGES.length - 2);

  const at = "2026-12-01T10:00:00.000Z";
  const after = badgeBoard(input, { autopilot: at });
  assert.deepEqual(ids(after.owned), ["autopilot"]);
  assert.equal(after.owned[0].claimedAt, at);
  assert.deepEqual(ids(after.claimable), ["first-buy"]);
});

test("a claim never makes an unearned badge owned; it marks it as held before", () => {
  const board = badgeBoard(g({ vaultUsd: 40 }), { hundred: "2026-11-01T00:00:00Z", thousand: "2026-11-01T00:00:00Z" });
  assert.equal(board.owned.length, 0);
  assert.equal(board.claimable.length, 0);
  const hundred = board.locked.find((x) => x.badge.id === "hundred")!;
  assert.equal(hundred.status, "locked");
  assert.equal(hundred.heldBefore, true);
});

test("read-only view (claims null): every earned badge is owned, nothing to claim", () => {
  const board = badgeBoard(g({ assetsHeld: 3, gifts: 1 }), null);
  assert.deepEqual(ids(board.owned), ["first-buy", "diversified", "gifter"]);
  assert.equal(board.claimable.length, 0);
  assert.ok(board.owned.every((x) => x.claimedAt === null));
});

test("locked badges list the closest first", () => {
  const board = badgeBoard(g({ streak: 3, assetsHeld: 0, vaultUsd: 10 }), {});
  assert.equal(board.locked[0].badge.id, "streak-4"); // 3 of 4
  assert.ok(board.locked.findIndex((x) => x.badge.id === "streak-12") < board.locked.findIndex((x) => x.badge.id === "first-buy"));
  assert.equal(board.total, BADGES.length);
});
