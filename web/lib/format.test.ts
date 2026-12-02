import { test } from "node:test";
import assert from "node:assert/strict";
import { assetForUsdc, assetValue, fmtAsset, fmtHealth, fmtPct, fmtUsdc, parseAmount, parseUsdc, usdcInput, WAD } from "./format.ts";

test("I-01: parseAmount rejects negatives, signs, NaN, exponents and too many decimals", () => {
  for (const bad of ["-5", "-0.01", "+5", "NaN", "Infinity", "1e6", "1E-3", "0x10", "1.2.3", "5 5", "abc", ".", "-", " - 5"]) {
    assert.equal(parseUsdc(bad), 0n, bad);
  }
  // More decimals than the token has: refused, never rounded.
  assert.equal(parseUsdc("1.0000001"), 0n);
  assert.equal(parseAmount("0.0000000000000000001", 18), 0n);
  // Plain amounts still work.
  assert.equal(parseUsdc("12"), 12_000_000n);
  assert.equal(parseUsdc("12."), 12_000_000n);
  assert.equal(parseUsdc(".5"), 500_000n);
  assert.equal(parseUsdc(" 1,000.123456 "), 1_000_123_456n);
  assert.equal(parseAmount("0.000000000000000001", 18), 1n);
  assert.equal(parseUsdc("0"), 0n);
});

test("I-14: usdcInput fills every decimal, so Use all leaves no dust", () => {
  assert.equal(usdcInput(1_234_567_891n), "1234.567891");
  assert.equal(usdcInput(5_000_000n), "5");
  assert.equal(usdcInput(10n), "0.00001");
  assert.equal(usdcInput(0n), "0");
  assert.equal(usdcInput(-5n), "0");
  // It parses back to the same amount.
  assert.equal(parseUsdc(usdcInput(1_234_567_891n)), 1_234_567_891n);
});

test("fmtUsdc groups thousands and pads decimals", () => {
  assert.equal(fmtUsdc(1_234_567_890n), "1,234.56");
  assert.equal(fmtUsdc(5_000_000n, 0), "5");
  assert.equal(fmtUsdc(undefined), "…");
});

test("fmtAsset trims zeros and shows tiny amounts", () => {
  assert.equal(fmtAsset(150_000_000n, 8), "1.5");
  assert.equal(fmtAsset(1n, 8), "0.00000001");
  assert.equal(fmtAsset(0n, 18), "0");
});

test("fmtHealth shows no loan above the cap", () => {
  assert.equal(fmtHealth(2n * WAD), "2.00");
  assert.equal(fmtHealth(10_000n * WAD), "No loan");
});

test("fmtPct from basis points", () => {
  assert.equal(fmtPct(2500), "25%");
  assert.equal(fmtPct(125), "1.25%");
});

test("asset value and asset amount round trip at an 8 decimal price", () => {
  const price = 357_00000000n; // 357 dollars
  const amount = assetForUsdc(357_000_000n, price, 8); // 357 USDC
  assert.equal(amount, 100_000_000n); // 1 whole token
  assert.equal(assetValue(amount, price, 8), 357_000_000n);
  assert.equal(assetForUsdc(1n, 0n, 8), 0n);
});

test("parseUsdc and parseAmount never throw on bad input", () => {
  assert.equal(parseUsdc("1,000.5"), 1_000_500_000n);
  assert.equal(parseUsdc(""), 0n);
  assert.equal(parseAmount("abc", 6), 0n);
});

test("cash maths uses the cash token's decimals (USDG, 6) and 18-decimal Robinhood tokens", async () => {
  const { CASH_DEC } = await import("./format.ts");
  const { CASH } = await import("./network.ts");
  assert.equal(CASH_DEC, CASH.decimals);
  const price = 150n * 10n ** 8n; // $150, 8-decimal feed
  const shares = assetForUsdc(300_000_000n, price, 18); // 300 USDG
  assert.equal(shares, 2n * 10n ** 18n);
  assert.equal(assetValue(shares, price, 18), 300_000_000n);
  assert.equal(fmtAsset(shares, 18), "2");
});

test("R2-A03: a comma is a thousands separator only; '0,5' and '12,5' are refused, never read as 5 or 125", async () => {
  const { amountProblem } = await import("./format.ts");
  for (const bad of ["0,5", "12,5", "1,00", "1.000,50", "1,0000", ",5", "1,", "12,345,6"]) {
    assert.equal(parseUsdc(bad), 0n, bad);
    assert.match(amountProblem(bad, 6) ?? "", /dot for decimals/, bad);
  }
  assert.equal(parseUsdc("1,000"), 1_000_000_000n);
  assert.equal(parseUsdc("12,345.67"), 12_345_670_000n);
  assert.equal(amountProblem("1,000", 6), undefined);
  assert.equal(amountProblem("", 6), undefined);
  assert.equal(amountProblem("-5", 6), "Enter an amount above zero.");
  assert.equal(amountProblem("1.1234567", 6), "Use at most 6 decimals.");
  assert.equal(amountProblem("abc", 6), "Enter a number, like 25 or 25.50.");
});
