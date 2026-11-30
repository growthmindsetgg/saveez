import { test } from "node:test";
import assert from "node:assert/strict";
import { isPublishedScore, scoresReply, snapshotReply, weeklyReply } from "../research/engine/snapshot.ts";
import { memoryStore } from "../research/engine/store.ts";
import { handlePreviewPortfolio, type Deps } from "../research/portfolio/handlers.ts";
import { staticResearchLoader } from "../research/portfolio/research-source.ts";
import { FIXTURE_CATALOG, makeWeekly, quote } from "../research/portfolio/fixtures.ts";
import type { AccessCheck, DailyScore } from "../research/types.ts";

/**
 * Regression tests for docs/audit/WEB.md W-04, W-05 and W-07 (were PoCs). They check the FIXED
 * behaviour: unreviewed daily calls stay internal, the free preview hides the paid weekly views, and
 * reading a weekly report never spends a credit without an explicit unlock.
 */

const internal: DailyScore = { assetId: "AAPL", date: "2026-11-27", view: "avoid-new-buys", conviction: "high", priceAtNote: 231.5, factsShare: 1 };

test("W-04 fixed: the public scores endpoint never shows an unreviewed daily call; reviewers still see it", async () => {
  const { store } = memoryStore();
  await store.upsertScores([internal]);
  const snap = await snapshotReply(store, false);
  assert.equal((snap.body as { internal: boolean }).internal, true);

  const pub = await scoresReply(store, null, "2026-11-29");
  assert.deepEqual((pub.body as { scores: DailyScore[] }).scores, [], "the fresh, ungraded call is not published");
  const rev = await scoresReply(store, null, "2026-11-29", true);
  assert.equal((rev.body as { scores: DailyScore[] }).scores[0].view, "avoid-new-buys");
  assert.equal(rev.publicCache, false);

  // Graded by a reviewer but its 5-day result not in yet: still not public. Graded and finished: public.
  assert.equal(isPublishedScore({ ...internal, humanGrade: 4 }), false);
  assert.equal(isPublishedScore({ ...internal, humanGrade: 4, direction5d: false }), true, "wrong calls are published too, once reviewed");
});

function previewDeps(access: () => Promise<AccessCheck>, counter: { n: number }): Deps {
  const weekly = makeWeekly([
    { assetId: "AAPL", price: 90, view: "accumulate" },
    { assetId: "SPY", price: 45, view: "reduce" },
  ], { kind: "live" });
  return {
    wallet: null,
    store: null,
    catalog: FIXTURE_CATALOG,
    loadResearch: staticResearchLoader(weekly, null),
    readFeedPrices: async () => ({ AAPL: quote(90), SPY: quote(45) }),
    checkAccess: async () => {
      counter.n++;
      return access();
    },
    now: () => new Date("2026-11-29T12:00:00Z"),
  };
}
const HOLDINGS = { holdings: [{ assetId: "AAPL", amount: 0.001 }, { assetId: "SPY", amount: 0.001 }] };
const viewsOf = (body: unknown) =>
  Object.fromEntries((body as { analysis: { holdings: { assetId: string; generalView: string | null }[] } }).analysis.holdings.map((h) => [h.assetId, h.generalView]));

test("W-05 fixed: with the paywall on, the free preview asks the access gate and hides the paid weekly views", async () => {
  const gate = { n: 0 };
  const r = await handlePreviewPortfolio(previewDeps(async () => ({ allowed: false, reason: "payment-required" }), gate), HOLDINGS);
  assert.equal(r.status, 200, "the preview itself still works");
  assert.equal(gate.n, 1);
  assert.deepEqual(viewsOf(r.body), { AAPL: null, SPY: null });
  assert.equal((r.body as { viewsLocked: boolean }).viewsLocked, true);
  // A check that would spend a credit does not count as access either.
  const credit = await handlePreviewPortfolio(previewDeps(async () => ({ allowed: true, consumesCredit: true }), { n: 0 }), HOLDINGS);
  assert.deepEqual(viewsOf(credit.body), { AAPL: null, SPY: null });
  // Paywall off (or a monthly plan): the views are shown, as before.
  const free = await handlePreviewPortfolio(previewDeps(async () => ({ allowed: true, consumesCredit: false }), { n: 0 }), HOLDINGS);
  assert.deepEqual(viewsOf(free.body), { AAPL: "accumulate", SPY: "reduce" });
});

test("W-07 fixed: reading a paid weekly report (GET) never spends a credit; it says how to unlock it with a POST", async () => {
  const { store } = memoryStore();
  const report = makeWeekly([{ assetId: "AAPL", price: 90, view: "accumulate" }], { kind: "live", weekOf: "2026-11-23" });
  await store.writeWeekly(report.runId, report);
  await store.approveWeekly("2026-11-23", report.runId, "0x" + "a".repeat(40));
  const spends = async (): Promise<AccessCheck> => ({ allowed: true, consumesCredit: true });
  // GET: no `consume` is passed by the route, so nothing can be spent.
  const viaGet = await weeklyReply(store, { weekOf: "2026-11-23", reviewer: false, access: spends, paidCheck: true });
  assert.equal(viaGet.status, 402);
  assert.equal((viaGet.body as { report: unknown }).report, null);
  assert.deepEqual((viaGet.body as { unlock: unknown }).unlock, { weekOf: "2026-11-23", method: "POST", url: "/api/research/weekly/unlock" });
  // POST /api/research/weekly/unlock passes `consume`: the credit is spent, then the report is sent.
  const spent: string[] = [];
  const viaPost = await weeklyReply(store, { weekOf: "2026-11-23", reviewer: false, access: spends, consume: async (w) => void spent.push(w), paidCheck: true });
  assert.equal(viaPost.status, 200);
  assert.deepEqual(spent, ["2026-11-23"]);
});
