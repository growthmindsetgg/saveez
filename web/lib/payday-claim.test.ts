import { test } from "node:test";
import assert from "node:assert/strict";
import { claimGate, claimGateReason, claimLineMath, claimOutcomeNote, claimStaleNote, summarizeClaim, type ClaimEvent } from "./payday-claim.ts";

/** The invested part of a payday claim (audit P-01, P-02): a line with money never goes out with a minimum of 0. */

const PRICE = 200_00000000n;
const base = { usdc: 100_000_000n, price: PRICE as bigint | undefined, decimals: 18, poolFee: 500 as number | undefined, sipFeeBps: 15n, recurring: false };

test("a ready line has a minimum above zero, counted after the pool fee", () => {
  const m = claimLineMath(base);
  assert.equal(m.ready, true);
  assert.ok(m.min > 0n && m.min < m.est);
  // 100 USDG at $200 = 0.5 tokens; 0.05% pool fee; 1% room
  assert.equal(m.est, 499_750_000_000_000_000n);
  assert.equal(m.min, (5n * 10n ** 17n * 999_500n * 9_900n) / 10_000_000_000n);
});

test("the SaveEZ fee comes off first on the every-payday plan only", () => {
  const once = claimLineMath(base);
  const always = claimLineMath({ ...base, recurring: true });
  assert.equal(once.fee, 0n);
  assert.equal(always.fee, 150_000n);
  assert.ok(always.min < once.min);
});

test("a 1% pool still gives a minimum the pool can meet", () => {
  const m = claimLineMath({ ...base, poolFee: 10_000 });
  assert.equal(m.ready, true);
  assert.ok(m.min <= m.est);
});

test("no price or no pool fee read: the line is not ready and has no minimum", () => {
  for (const bad of [{ price: undefined }, { price: 0n }, { poolFee: undefined }, { poolFee: 99_999 }]) {
    const m = claimLineMath({ ...base, ...bad });
    assert.equal(m.ready, false);
    assert.equal(m.min, 0n);
  }
});

const line = (over: Partial<{ symbol: string; usdc: bigint; ready: boolean; priceOk: boolean | undefined }> = {}) => ({
  symbol: "AAPL",
  usdc: 5_000_000n,
  ready: true,
  priceOk: true as boolean | undefined,
  ...over,
});

test("gate: all lines ready and the price fresh goes", () => {
  assert.deepEqual(claimGate([line(), line({ symbol: "NVDA" })], false), { kind: "go", stale: [] });
});

test("gate: a line with money but no price or pool fee waits (the share part), never a zero minimum", () => {
  const g = claimGate([line(), line({ symbol: "NVDA", ready: false })], false);
  assert.equal(g.kind, "waiting-price");
  assert.match(claimGateReason(g)!, /claim it all as cash/i);
});

test("gate: a failed pool fee read says so, and is not 'waiting'", () => {
  const g = claimGate([line({ ready: false })], false, true);
  assert.equal(g.kind, "fee-failed");
  assert.match(claimGateReason(g)!, /exchange fee/);
});

test("gate: an old reference price does not block (a claim line never calls PriceGuard), it adds a note (audit R2-C04)", () => {
  const g = claimGate([line({ priceOk: false }), line({ symbol: "NVDA" })], false);
  assert.deepEqual(g, { kind: "go", stale: ["AAPL"] });
  assert.equal(claimGateReason(g), undefined);
  assert.match(claimStaleNote(g)!, /AAPL/);
  assert.equal(claimStaleNote({ kind: "go", stale: [] }), undefined);
});

test("gate: cash only has no lines, so it never waits", () => {
  assert.deepEqual(claimGate([], false), { kind: "go", stale: [] });
});

test("gate: a line with no money does not hold the claim", () => {
  assert.deepEqual(claimGate([line({ usdc: 0n, ready: false, priceOk: false })], false), { kind: "go", stale: [] });
});

test("gate: with the emergency rule the contract works its own minimum out, so chosen lines never wait", () => {
  assert.deepEqual(claimGate([line({ ready: false, priceOk: false })], true), { kind: "go", stale: [] });
});

test("no ready line with money has a minimum of 0 (the invariant the page also enforces before sending)", () => {
  for (const usdc of [1n, 1_000n, 5_000_000n, 10n ** 12n]) {
    const m = claimLineMath({ ...base, usdc });
    if (m.ready) assert.ok(m.min > 0n, `usdc ${usdc}`);
  }
});

test("receipt note: says when the share was paid as cash", () => {
  assert.equal(claimOutcomeNote({ bought: 2, skipped: 0 }, "USDG"), undefined);
  assert.match(claimOutcomeNote({ bought: 0, skipped: 1 }, "USDG")!, /paid as USDG because the price moved/);
  assert.match(claimOutcomeNote({ bought: 1, skipped: 1 }, "USDG")!, /Part of your share/);
});

test("claim summary: cash, what was bought, and what was paid as cash because the buy did not fill", () => {
  const ev: ClaimEvent[] = [
    { eventName: "SipBought", args: { runId: 7n, asset: "0xA", usdcIn: 2_000_000n, assetOut: 5n } },
    { eventName: "SipSkipped", args: { runId: 7n, asset: "0xB", sipUsdc: 3_000_000n } },
    { eventName: "Claimed", args: { runId: 7n, recipient: "0xR", usdcPaid: 18_000_000n, sipUsdc: 2_000_000n, emergencyTriggered: false } },
    // another run in the same transaction is never mixed in
    { eventName: "SipBought", args: { runId: 8n, asset: "0xC", usdcIn: 9n, assetOut: 9n } },
  ];
  const s = summarizeClaim(7n, ev);
  assert.equal(s.confirmed, true);
  assert.equal(s.cashPaid, 18_000_000n);
  assert.equal(s.recipient, "0xR");
  assert.equal(s.invested, 2_000_000n);
  assert.equal(s.bought.length, 1);
  assert.deepEqual(s.skipped, [{ asset: "0xB", usdc: 3_000_000n }]);
  assert.equal(s.skippedTotal, 3_000_000n);
});

test("claim summary: a cash-only claim has a Claimed event and nothing else", () => {
  const s = summarizeClaim(1n, [{ eventName: "Claimed", args: { runId: 1n, recipient: "0xR", usdcPaid: 5n, sipUsdc: 0n, emergencyTriggered: false } }]);
  assert.equal(s.confirmed, true);
  assert.equal(s.cashPaid, 5n);
  assert.equal(s.bought.length + s.skipped.length, 0);
});

test("claim summary: no events means not confirmed, so the page shows its own numbers and says the receipt was unreadable", () => {
  assert.equal(summarizeClaim(1n, []).confirmed, false);
});
