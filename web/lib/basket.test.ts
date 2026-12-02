import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MIN_LEG_UNITS,
  addValue,
  apyPpm,
  capLimitOf,
  liquidationCost,
  lockNeeded,
  loanReduction,
  roomOf,
  safeLimitOf,
  splitBorrow,
  splitRebalance,
  splitRepay,
  summarize,
  yearly,
  type Leg,
} from "./basket.ts";

const WAD = 10n ** 18n;
const usd = (n: number) => BigInt(Math.round(n * 1e6));
const CAP = 5000n; // 50 percent of the liquidation limit
const stock = (value: number, debt = 0): Leg => ({ value: usd(value), lltv: (625n * WAD) / 1000n, debt: usd(debt) });
const crypto = (value: number, debt = 0): Leg => ({ value: usd(value), lltv: (86n * WAD) / 100n, debt: usd(debt) });

test("one dollar of each asset is a four dollar basket", () => {
  const s = summarize([stock(1), stock(1), crypto(1), crypto(1)], CAP);
  assert.equal(s.locked, usd(4));
  // 0.625 + 0.625 + 0.86 + 0.86 = 2.97 at liquidation, half of that under the cap
  assert.equal(s.maxDebt, usd(2.97));
  assert.equal(s.capLimit, usd(1.485));
  // Each leg is filled to at most 99% of its cap, less one cent (headroom for rounding and interest).
  const safe = [stock(1), stock(1), crypto(1), crypto(1)].reduce((a, l) => a + safeLimitOf(l, CAP), 0n);
  assert.equal(s.available, safe);
  assert.equal(s.safeLimit, safe);
  assert.equal(safeLimitOf(stock(1), CAP), (usd(0.3125) * 99n) / 100n - 10_000n);
  assert.equal(s.health, undefined);
});

test("a borrow is split so every leg ends at the same share of its cap", () => {
  const legs = [stock(100), crypto(100)];
  const parts = splitBorrow(usd(50), legs, CAP)!;
  assert.equal(parts[0] + parts[1], usd(50));
  const ratio = (i: number) => Number(parts[i]) / Number(safeLimitOf(legs[i], CAP));
  assert.ok(Math.abs(ratio(0) - ratio(1)) < 1e-6);
});

test("a borrow tops up the leg that is behind first", () => {
  const legs = [stock(100, 20), crypto(100, 0)];
  const parts = splitBorrow(usd(10), legs, CAP)!;
  assert.equal(parts[0], 0n);
  assert.equal(parts[1], usd(10));
});

test("a borrow above what the basket can lend is refused", () => {
  assert.equal(splitBorrow(usd(2), [stock(1), stock(1), crypto(1), crypto(1)], CAP), undefined);
});

test("a borrow respects a market that is short of cash (2% buffer kept)", () => {
  const legs = [{ ...stock(100), liquidity: usd(2) }, crypto(100)];
  const parts = splitBorrow(usd(30), legs, CAP)!;
  assert.equal(parts[0], usd(1.96));
  assert.equal(parts[1], usd(28.04));
});

test("repay pays the most stretched leg first and never overpays a leg (no fees)", () => {
  const legs = [stock(100, 30), crypto(100, 5)];
  const parts = splitRepay(usd(10), legs, CAP);
  assert.equal(parts[0] + parts[1], usd(10));
  assert.ok(parts[0] > parts[1]);
  assert.deepEqual(splitRepay(usd(1000), legs, CAP), [usd(30), usd(5)]);
});

test("combined and weakest health", () => {
  const s = summarize([stock(100, 31.25), crypto(100, 21.5)], CAP);
  // 62.5 / 31.25 = 2.0 and 86 / 21.5 = 4.0, combined 148.5 / 52.75
  assert.equal(s.weakest, 2n * WAD);
  assert.ok(s.health! > 2n * WAD && s.health! < 4n * WAD);
});

test("yield is dividends earned minus interest paid", () => {
  const perSecond = (5n * WAD) / 100n / 31_536_000n; // about 5 percent a year
  const y = yearly([
    { ...stock(1000, 100), dividendBps: 40, ratePerSecond: perSecond },
    { ...crypto(1000), dividendBps: 0, ratePerSecond: perSecond },
  ]);
  assert.equal(y.earn, usd(4));
  // Interest is the compounded APY on each leg's debt (checked exactly in the next test).
  assert.ok(y.cost > 0n);
  assert.equal(y.net, y.earn - y.cost);
});

test("borrow APY compounds every second, and the SaveEZ fee adds on top", () => {
  const perSecond = (5n * WAD) / 100n / 31_536_000n; // 5% simple a year
  assert.ok(Math.abs(apyPpm(perSecond) - 51_271) <= 2, `got ${apyPpm(perSecond)}`); // e^0.05 - 1 = 5.1271%
  const leg = { ...crypto(1000), debt: usd(1000), dividendBps: 0, ratePerSecond: perSecond };
  const without = yearly([leg]).cost;
  const withFee = yearly([leg], 10n).cost;
  assert.ok(without > usd(51.26) && without < usd(51.28), `cost ${without}`);
  assert.equal(withFee - without, usd(1), "0.1% a year on a 1,000 loan");
});

// ---- docs/BORROW-BASKET.md rules: headroom, dust, paused legs, fee-aware repay, rebalance, lock and borrow

test("parts always add up exactly to the amount, and no leg passes its safe limit", () => {
  const legs = [stock(37.13, 3.3), crypto(91.7, 0), stock(12.01, 1.2)];
  for (const amt of [usd(1), usd(7.77), usd(13.333333), usd(20)]) {
    const parts = splitBorrow(amt, legs, CAP);
    if (!parts) continue;
    assert.equal(parts.reduce((a, b) => a + b, 0n), amt, `sum for ${amt}`);
    parts.forEach((p, i) => assert.ok(legs[i].debt + p <= safeLimitOf(legs[i], CAP), `leg ${i} within its 99% limit`));
  }
});

test("max borrow leaves 1% headroom: a leg filled to Available is still under its cap after 1% interest", () => {
  const legs = [stock(100), crypto(100)];
  const max = summarize(legs, CAP).available;
  const parts = splitBorrow(max, legs, CAP)!;
  legs.forEach((l, i) => {
    const debtLater = ((l.debt + parts[i]) * 1005n) / 1000n; // 0.5% interest later
    assert.ok(debtLater <= capLimitOf(l, CAP), `leg ${i} stays under its cap`);
  });
  assert.equal(splitBorrow(max + 1n, legs, CAP), undefined);
});

test("dust rule: no leg gets under $1 or under 2% of the amount", () => {
  // A nearly full leg would get a few cents: it is dropped and the other leg takes it all.
  const nearlyFull = { ...stock(100), debt: safeLimitOf(stock(100), CAP) - usd(0.3) };
  const parts = splitBorrow(usd(10), [nearlyFull, crypto(100)], CAP)!;
  assert.equal(parts[0], 0n);
  assert.equal(parts[1], usd(10));
  // A small borrow goes to one leg rather than being split into tiny parts.
  const small = splitBorrow(usd(1.5), [stock(100), crypto(100)], CAP)!;
  assert.equal(small.filter((p) => p > 0n).length, 1);
  assert.equal(small[0] + small[1], usd(1.5));
  for (const p of splitBorrow(usd(40), [stock(100), crypto(100), stock(100)], CAP)!) assert.ok(p === 0n || p >= MIN_LEG_UNITS);
});

test("a leg that is not usable (price paused) gets no new borrowing but its debt still counts", () => {
  const paused = { ...stock(100, 10), usable: false };
  const legs = [paused, crypto(100)];
  assert.equal(roomOf(paused, CAP), 0n);
  const parts = splitBorrow(usd(10), legs, CAP)!;
  assert.equal(parts[0], 0n);
  assert.equal(parts[1], usd(10));
  const s = summarize(legs, CAP);
  assert.equal(s.debt, usd(10));
  assert.equal(s.weakestIndex, 0);
});

test("weekend cap: a leg with an old price is capped below the vault cap", () => {
  const fresh = stock(100);
  const old = { ...stock(100), borrowCapBps: 3000n };
  assert.ok(safeLimitOf(old, CAP) < safeLimitOf(fresh, CAP));
  assert.equal(safeLimitOf(old, CAP), safeLimitOf(fresh, 3000n));
});

test("headline is the weakest leg; average second; adapter maxDebt is used when known", () => {
  const legs: Leg[] = [{ ...stock(100, 50), maxDebt: usd(49) }, crypto(100, 10)];
  const s = summarize(legs, CAP);
  assert.equal(s.weakestIndex, 0);
  assert.equal(s.weakest, (usd(49) * WAD) / usd(50), "below 1.0: liquidatable, even though the average looks fine");
  assert.ok(s.average! > WAD);
});

test("fee-aware repay: the fee is paid first and parts never exceed debt plus fee", () => {
  const legs: Leg[] = [
    { ...stock(100, 30), fee: usd(0.5) },
    { ...crypto(100, 5), fee: usd(0.02) },
  ];
  const parts = splitRepay(usd(10), legs, CAP);
  assert.equal(parts[0] + parts[1], usd(10));
  assert.ok(parts[0] > parts[1], "riskiest first");
  assert.deepEqual(splitRepay(usd(1000), legs, CAP), [usd(30.5), usd(5.02)]);
  assert.equal(loanReduction(legs[0], usd(5)), usd(4.5));
  assert.equal(loanReduction(legs[0], usd(0.2)), 0n);
});

test("rebalance moves debt from the weakest leg to the others and lifts the weakest health", () => {
  const legs: Leg[] = [{ ...stock(100, 30), fee: usd(0.01) }, crypto(100, 0)];
  const r = splitRebalance(legs, CAP)!;
  assert.equal(r.from, 0);
  assert.equal(r.to[0], 0n);
  assert.equal(r.to[1], r.x);
  const before = summarize(legs, CAP).weakest!;
  const afterWeakest = r.after.filter((h): h is bigint => h !== undefined).reduce((m, h) => (h < m ? h : m));
  assert.ok(afterWeakest > before);
  // Not offered while a leg with a loan cannot take part (price paused).
  assert.equal(splitRebalance([{ ...legs[0], usable: false }, legs[1]], CAP), undefined);
  // Nothing to move with a single leg.
  assert.equal(splitRebalance([legs[0]], CAP), undefined);
});

test("lock just enough: locks the least free value, never more than is free", () => {
  const legs = [stock(10), crypto(0)];
  const want = usd(5);
  assert.equal(splitBorrow(want, legs, CAP), undefined);
  const extra = lockNeeded(want, legs, CAP, [usd(5), usd(50)])!;
  assert.ok(extra[0] <= usd(5) && extra[1] <= usd(50));
  const after = legs.map((l, i) => addValue(l, extra[i]));
  assert.ok(splitBorrow(want, after, CAP));
  // Not enough free stock anywhere.
  assert.equal(lockNeeded(usd(500), legs, CAP, [usd(5), usd(5)]), undefined);
  // Already enough: nothing to lock.
  assert.deepEqual(lockNeeded(usd(1), [stock(100)], CAP, [usd(5)]), [0n]);
});

test("liquidation cost per market (Morpho incentive): about 12.7% of the debt at 62.5%, 7.4% at 77%", () => {
  const a = liquidationCost((625n * WAD) / 1000n);
  assert.equal(a.ofDebtBps, 1268);
  assert.equal(a.ofCollateralBps, 1125);
  const b = liquidationCost((77n * WAD) / 100n);
  assert.equal(b.ofDebtBps, 741);
  assert.equal(b.ofCollateralBps, 690);
});
