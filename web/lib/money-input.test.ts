import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_CASH_UNITS, readMoney, readPercent, readWhole } from "./money-input.ts";

/** What a person can type into a money field (audit I-01, I-02): never a negative, NaN or crash. */

test("a good amount is read in 6-decimal units", () => {
  assert.deepEqual(readMoney("25"), { value: 25_000_000n, empty: false });
  assert.deepEqual(readMoney("25.5"), { value: 25_500_000n, empty: false });
  assert.deepEqual(readMoney(".5"), { value: 500_000n, empty: false });
  assert.deepEqual(readMoney("5."), { value: 5_000_000n, empty: false });
  assert.equal(readMoney("0.000001").value, 1n);
  assert.equal(readMoney("  $ 12 ").value, 12_000_000n);
});

test("thousands commas are separators, never a decimal point (audit C-06)", () => {
  assert.equal(readMoney("1,000").value, 1_000_000_000n);
  assert.equal(readMoney("1,234,567.89").value, 1_234_567_890_000n);
  assert.ok(readMoney("1,00").error, "a comma in the wrong place is an error, not 1.00");
  assert.ok(readMoney("1,5").error);
});

test("empty is empty, not an error", () => {
  assert.deepEqual(readMoney(""), { value: 0n, empty: true });
  assert.deepEqual(readMoney("   "), { value: 0n, empty: true });
  assert.deepEqual(readMoney("$"), { value: 0n, empty: true });
});

test("negative, text, NaN, exponent and double points are errors with value 0", () => {
  for (const bad of ["-5", "-0.5", "+5", "abc", "NaN", "Infinity", "1e6", "0x10", "1.2.3", ".", ",", "5 5", "--5", "5-"]) {
    const r = readMoney(bad);
    assert.equal(r.value, 0n, bad);
    assert.ok(r.error, `${bad} must have an error`);
    assert.equal(r.empty, false, bad);
  }
  assert.match(readMoney("-5").error!, /above zero/);
});

test("more decimals than the token has is an error", () => {
  assert.match(readMoney("1.1234567").error!, /at most 6 decimals/);
  assert.equal(readMoney("1.1234567", { decimals: 18, max: 10n ** 30n }).value, 1_123_456_700_000_000_000n);
});

test("huge amounts are refused before they reach any maths", () => {
  assert.equal(readMoney("1000000000").value, MAX_CASH_UNITS);
  assert.match(readMoney("1000000000.000001").error!, /too large/);
  assert.match(readMoney("9".repeat(200)).error!, /too large/);
  assert.equal(readMoney("0".repeat(100) + "5").value, 5_000_000n, "leading zeros are fine");
});

test("zero is a value of 0 without an error (the button says 'Enter an amount')", () => {
  assert.deepEqual(readMoney("0"), { value: 0n, empty: false });
  assert.deepEqual(readMoney("0.00"), { value: 0n, empty: false });
});

test("whole numbers: digits only, inside the range", () => {
  assert.equal(readWhole("12", 1, 520), 12);
  assert.equal(readWhole("520", 1, 520), 520);
  assert.equal(readWhole("521", 1, 520), undefined);
  assert.equal(readWhole("0", 1, 520), undefined);
  assert.equal(readWhole("-3", 1, 520), undefined);
  assert.equal(readWhole("1.5", 1, 520), undefined);
  assert.equal(readWhole("", 1, 520), undefined);
  assert.equal(readWhole("1e2", 1, 520), undefined);
});

test("percent keeps what is typed: 12.5 works, 12. is allowed while typing, 101 and text do not", () => {
  assert.equal(readPercent("12.5"), 12.5);
  assert.equal(readPercent("12."), 12);
  assert.equal(readPercent("0"), 0);
  assert.equal(readPercent("100"), 100);
  assert.equal(readPercent("100.01"), undefined);
  assert.equal(readPercent("101"), undefined);
  assert.equal(readPercent("-1"), undefined);
  assert.equal(readPercent("12.555"), undefined);
  assert.equal(readPercent("abc"), undefined);
  assert.equal(readPercent(""), undefined);
  assert.equal(readPercent("15%"), 15);
});

test("a decimal comma gets the dot message, the same words as lib/format amountProblem", () => {
  assert.match(readMoney("12,5").error!, /Use a dot for decimals/);
  assert.match(readMoney("1.000,50").error!, /Use a dot for decimals/);
  assert.match(readMoney("abc").error!, /Enter a number/);
});
