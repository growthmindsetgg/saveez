import { test } from "node:test";
import assert from "node:assert/strict";
import assets from "../../docs/robinhood-assets.json" with { type: "json" };
import { ASSETS } from "./contracts.ts";
import { fmtHealth } from "./format.ts";
import { adapterLoanView, DOUBLE_MULTIPLIER_MARKETS, FALLBACK_MULTIPLIER_WAD, hasDoubleMultiplier, healthDivisor, withMargin } from "./health-margin.ts";
import { loanText, type Snapshot } from "./chat/summary.ts";
import { priceOf, shares, usd } from "./chat/test-fixtures.ts";

const WAD = 10n ** 18n;
/** AAPL.uiMultiplier() read on chain for the delta audit (D-C-10): the oracle/feed ratio was 1.00109. */
const AAPL_MULTIPLIER = 1_001_090_000_000_000_000n;

test("D-C-10: the affected markets are exactly the usable Morpho markets with the custom multiplier oracle", () => {
  type Row = { symbol: string; morphoMarket?: { usable?: boolean; oracleType?: string } };
  const custom = (assets.assets as Row[]).filter((a) => a.morphoMarket?.usable && /^custom/i.test(a.morphoMarket.oracleType ?? "")).map((a) => a.symbol);
  assert.deepEqual([...custom].sort(), [...DOUBLE_MULTIPLIER_MARKETS].sort());
  assert.deepEqual([...DOUBLE_MULTIPLIER_MARKETS].sort(), ["AAPL", "GOOGL", "SPCX"]);
  // The standard Chainlink-oracle markets are left alone even though their tokens have a multiplier too.
  for (const s of ["NVDA", "SPY", "TSLA"]) assert.equal(hasDoubleMultiplier(s), false);
});

test("D-C-10: health and the liquidation limit are divided by uiMultiplier() for SPCX, GOOGL and AAPL only", () => {
  const health = (12n * WAD) / 10n; // 1.20
  const maxDebt = 1_000_000_000n; // 1,000 USDG
  const aapl = adapterLoanView("AAPL", AAPL_MULTIPLIER, health, maxDebt);
  assert.equal(aapl.health, (health * WAD) / AAPL_MULTIPLIER);
  assert.equal(aapl.maxDebt, (maxDebt * WAD) / AAPL_MULTIPLIER);
  assert.ok(aapl.health < health && aapl.maxDebt < maxDebt);
  assert.equal(aapl.maxDebt, 998_911_186n); // about 0.11% less
  // NVDA (standard oracle): unchanged, whatever its multiplier.
  assert.deepEqual(adapterLoanView("NVDA", AAPL_MULTIPLIER, health, maxDebt), { health, maxDebt });
  // No loan: undefined stays undefined, and the adapter's "no debt" value (uint256 max) is kept as it is.
  assert.equal(adapterLoanView("GOOGL", AAPL_MULTIPLIER, undefined, 0n).health, undefined);
  const noDebt = (1n << 256n) - 1n;
  assert.equal(adapterLoanView("GOOGL", AAPL_MULTIPLIER, noDebt, 0n).health, noDebt);
  assert.equal(fmtHealth(adapterLoanView("GOOGL", AAPL_MULTIPLIER, noDebt, 0n).health), "No loan");
});

test("D-C-10: an unread or nonsense multiplier falls back to the 0.5% deploy tolerance; a margin never raises a number", () => {
  assert.equal(FALLBACK_MULTIPLIER_WAD, 1_005_000_000_000_000_000n);
  for (const m of [undefined, 0n, 3n * WAD]) assert.equal(healthDivisor("SPCX", m), FALLBACK_MULTIPLIER_WAD);
  // Below 1.0 would raise the health shown: floored at 1.0 (no change).
  assert.equal(healthDivisor("SPCX", WAD - 1n), WAD);
  assert.equal(withMargin(5n * WAD, healthDivisor("SPCX", WAD - 1n)), 5n * WAD);
  assert.equal(healthDivisor("GOOGL", 1_000_193_924_414_112_587n), 1_000_193_924_414_112_587n);
  assert.equal(healthDivisor("SPY", undefined), WAD);
});

test("D-C-10: the chat's loan summary shows the margin (borrow limit and liquidation price)", () => {
  // The chat reader (lib/chat/chain.ts) applies adapterLoanView before building the snapshot.
  const raw = { health: (223_125n * WAD) / 50_000n, maxDebt: usd(223.125) };
  const snap = (loan: { health?: bigint; maxDebt: bigint }): Snapshot => ({
    hasVault: true,
    walletUsdc: 0n,
    vaultUsdc: 0n,
    borrowCapBps: 5000n,
    holdings: ASSETS.map((asset) => ({
      asset,
      price: priceOf(asset.symbol),
      idle: 0n,
      wallet: 0n,
      collateral: asset.symbol === "AAPL" ? shares(1) : 0n,
      debt: asset.symbol === "AAPL" ? usd(50) : 0n,
      fee: 0n,
      maxDebt: asset.symbol === "AAPL" ? loan.maxDebt : 0n,
      health: asset.symbol === "AAPL" ? loan.health : undefined,
      liquidity: undefined,
    })),
  });
  if (!ASSETS.find((a) => a.symbol === "AAPL")?.borrowable) return; // the test deployment lists AAPL as borrowable
  const before = loanText(snap(raw), "AAPL");
  const after = loanText(snap(adapterLoanView("AAPL", AAPL_MULTIPLIER, raw.health, raw.maxDebt)), "AAPL");
  assert.match(before, /Liquidation price: \$80\.00 per AAPL/);
  assert.match(after, /Liquidation price: \$80\.08 per AAPL/);
  assert.match(before, /Borrow limit at the vault cap: 111\.56/);
  assert.match(after, /Borrow limit at the vault cap: 111\.44/);
});
