import { test } from "node:test";
import assert from "node:assert/strict";
import { ASSETS } from "../contracts.ts";
import { CASH, NETWORK_NAME } from "../network.ts";
import sampleWeekly from "../research/sample-weekly.json" with { type: "json" };
import type { WeeklyReport } from "../research/types.ts";
import { earningText, loanText, portfolioText, pricesText, weeklyAnswer, type Snapshot } from "./summary.ts";
import { priceOf, shares, usd } from "./test-fixtures.ts";

const ADDRESS = /0x[0-9a-fA-F]{40}/;
const C = CASH.symbol;

function snap(): Snapshot {
  return {
    hasVault: true,
    walletUsdc: usd(120),
    vaultUsdc: usd(3),
    borrowCapBps: 5000n,
    holdings: ASSETS.map((asset) => ({
      asset,
      price: priceOf(asset.symbol),
      priceUpdatedAt: 1_800_000_000n,
      idle: asset.symbol === "SPY" ? shares(0.01) : 0n,
      wallet: 0n,
      collateral: asset.symbol === "AAPL" ? shares(1) : 0n,
      debt: asset.symbol === "AAPL" ? usd(50) : 0n,
      fee: asset.symbol === "AAPL" ? usd(0.02) : 0n,
      maxDebt: asset.symbol === "AAPL" ? usd(223.125) : 0n,
      health: asset.symbol === "AAPL" ? (223_125n * 10n ** 18n) / 50_000n : undefined,
      liquidity: undefined,
    })),
  };
}

test("earning: the model can answer how much is earning, the interest so far and the fee", () => {
  const s = { ...snap(), earnAvailable: true, earning: { balance: usd(10.5), principal: usd(10), feeOwed: usd(0.01) } };
  const text = portfolioText(s);
  assert.ok(text.includes(`Earning interest: 10.50 ${C} now, of which 10.00 ${C} put in and 0.50 ${C} interest so far. SaveEZ earn fee owed: 0.01 ${C}`));
  assert.doesNotMatch(text, /MOCK|mock|testnet/);
  assert.match(earningText({ ...snap(), earnAvailable: false }), /not available/);
  assert.match(earningText({ ...snap(), earnAvailable: true }), /nothing earning/);
  assert.ok(!ADDRESS.test(text));
});

test("portfolio text uses each asset's own decimals, says Robinhood Chain and USDG, and never contains an address", () => {
  const t = portfolioText(snap());
  assert.ok(t.includes("SPY (S&P 500 ETF (SPDR)): vault 0.01 free"));
  assert.ok(t.includes(`AAPL (Apple): vault 0 free, 1 locked, worth 357.00 ${C}; loan 50.00 ${C} plus 0.02 ${C} SaveEZ fee, health 4.46`));
  assert.ok(t.startsWith(`Network: ${NETWORK_NAME}, real ${C} and Robinhood stock tokens.`));
  assert.ok(t.includes(`Wallet ${C}: 120.00 ${C}.`));
  assert.ok(t.includes(`Idle ${C} in vault: 3.00 ${C}.`));
  assert.doesNotMatch(t, /USDC|testnet|Sepolia|mock/i);
  assert.ok(!ADDRESS.test(t));
});

test("loan text gives health, the fall it survives and the liquidation price", () => {
  const t = loanText(snap(), "AAPL");
  assert.match(t, /Health 4\.46/);
  assert.match(t, /Liquidation price: \$80\.00 per AAPL \(now \$357\.00\)/);
  assert.ok(t.includes(`50.00 ${C} owed to the lending market`));
  assert.match(loanText(snap(), "TSLA"), /invest only/);
  assert.match(loanText(snap(), "NFLX"), /not a SaveEZ asset/);
});

test("prices are labelled as Chainlink feed prices with their update time, not mock test prices", () => {
  const t = pricesText(snap(), ["AAPL"]);
  assert.ok(t.includes(`Chainlink feeds SaveEZ's contracts use on ${NETWORK_NAME}`));
  assert.match(t, /hold their last price while the market is closed/);
  assert.match(t, /AAPL \(Apple\): \$357\.00, updated 2027-01-15 08:00 UTC/);
  assert.doesNotMatch(t, /mock|test price|Sepolia/i);
});

test("weekly view: none approved means no view; an approved report gives notes with its date and disclaimer", () => {
  assert.equal(weeklyAnswer(null, "SPY").notes.length, 0);
  assert.match(weeklyAnswer(null, "SPY").text, /no approved/);
  const report = sampleWeekly as unknown as WeeklyReport;
  const spy = weeklyAnswer(report, "SPY");
  if (report.assets.some((a) => a.assetId === "SPY" && a.status === "ok")) {
    assert.equal(spy.notes[0].weekOf, report.weekOf);
    assert.equal(spy.notes[0].assetId, "SPY");
    assert.ok(spy.notes[0].disclaimer.length > 20);
  }
  // An asset outside the research universe: the covered names come from the universe, not a fixed list.
  assert.match(weeklyAnswer(report, "TSLA").text, /covers NVIDIA, Apple, Alphabet and S&P 500 ETF only, not TSLA\./);
  assert.doesNotMatch(weeklyAnswer(report, "TSLA").text, /Bitcoin|Ether|Gold/);
});
