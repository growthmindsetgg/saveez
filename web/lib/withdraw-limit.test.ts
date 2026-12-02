import { test } from "node:test";
import assert from "node:assert/strict";
import { fromCollateral, withdrawLimit } from "./withdraw-limit.ts";

const ONE = 10n ** 18n;
const usd = (n: number) => BigInt(Math.round(n * 1e6));

test("no loan: everything can come out", () => {
  const w = withdrawLimit({ idle: ONE, collateral: 2n * ONE, debt: 0n, maxDebt: usd(100), capBps: 5000n });
  assert.equal(w.withdrawable, 3n * ONE);
  assert.equal(w.unlockable, 2n * ONE);
  assert.equal(w.limitedByLoan, false);
});

test("with a loan the vault cap decides, with the fee and a 1% margin (EmployeeVault._checkCap)", () => {
  // 1 token locked, liquidation limit $20, cap 50% -> $10 allowed. Loan $5 + $0 fee: half must stay, plus 1%.
  const w = withdrawLimit({ idle: 0n, collateral: ONE, debt: usd(5), fee: 0n, maxDebt: usd(20), capBps: 5000n });
  assert.equal(w.stays, (ONE * 101n + 199n) / 200n, "ceil(1e18 * 5 * 10100 / (20 * 5000))");
  assert.equal(w.unlockable, ONE - w.stays);
  assert.equal(w.withdrawable, w.unlockable);
  assert.equal(w.limitedByLoan, true);
  // What is left after taking the max still respects the cap: debt <= maxDebt * left / collateral * cap.
  const left = ONE - w.unlockable;
  assert.ok(usd(5) * 10_000n * ONE <= usd(20) * left * 5000n);
});

test("idle comes first and is always free; the fee counts as loan", () => {
  const noFee = withdrawLimit({ idle: ONE, collateral: ONE, debt: usd(5), maxDebt: usd(20), capBps: 5000n });
  const withFee = withdrawLimit({ idle: ONE, collateral: ONE, debt: usd(5), fee: usd(1), maxDebt: usd(20), capBps: 5000n });
  assert.ok(withFee.withdrawable < noFee.withdrawable);
  assert.ok(noFee.withdrawable > ONE);
  assert.equal(fromCollateral(ONE + 5n, ONE), 5n);
  assert.equal(fromCollateral(ONE / 2n, ONE), 0n);
});

test("loan at or past its cap: nothing locked comes out", () => {
  const w = withdrawLimit({ idle: 3n, collateral: ONE, debt: usd(10), maxDebt: usd(20), capBps: 5000n });
  assert.equal(w.unlockable, 0n);
  assert.equal(w.withdrawable, 3n);
  assert.equal(w.stays, ONE);
});

test("a loan with an unknown limit (price paused, read failed) never divides by zero and unlocks nothing", () => {
  for (const maxDebt of [0n, undefined]) {
    const w = withdrawLimit({ idle: 7n, collateral: ONE, debt: usd(1), maxDebt, capBps: 5000n });
    assert.equal(w.unlockable, 0n);
    assert.equal(w.withdrawable, 7n);
    assert.equal(w.limitUnknown, true);
  }
});
