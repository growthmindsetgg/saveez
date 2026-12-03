import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildPlan,
  assetOf,
  CATALOG,
  checkPlan,
  RISK_LEVELS,
  splitAmount,
  THEMES,
  toSipLegs,
  type RiskLevel,
} from "./index.ts";
import { ASSETS } from "../contracts.ts";
import assetsJson from "../../../docs/robinhood-assets.json" with { type: "json" };

// What can be bought here: the SaveEZ SIP assets on Robinhood Chain (21 since COIN left on 3 Dec 2026).
const SIP = ASSETS.map((a) => a.symbol);
const ROBINHOOD = new Set((assetsJson as unknown as { assets: { symbol: string }[] }).assets.map((a) => a.symbol));
const EVERYTHING = CATALOG.map((a) => a.ticker);
const RISKS = Object.keys(RISK_LEVELS) as RiskLevel[];
const bpsOf = (plan: ReturnType<typeof buildPlan>, t: string) => plan.holdings.find((h) => h.ticker === t)?.bps ?? 0;

test("the catalog is Robinhood stock and ETF tokens only, every SIP asset but GME is in a theme", () => {
  for (const a of CATALOG) {
    assert.ok(ROBINHOOD.has(a.ticker), `${a.ticker} is a real Robinhood token`);
    assert.ok(a.kind === "stock" || a.kind === "fund", a.ticker);
  }
  assert.deepEqual(CATALOG.filter((a) => !SIP.includes(a.ticker)).map((a) => a.ticker).sort(), ["GLD", "SNDK"], "only two preview-only names");
  for (const t of THEMES) for (const x of t.tickers) assert.ok(assetOf(x), `${t.id}: ${x} is in the catalog`);
  const themed = new Set(THEMES.flatMap((t) => t.tickers));
  assert.deepEqual(SIP.filter((s) => !themed.has(s)), ["GME"]);
  for (const old of ["AAPLc", "NVDAc", "cbBTC", "WETH", "PAXG", "deSPXA"]) assert.equal(assetOf(old), undefined, old);
  assert.deepEqual(CATALOG.filter((a) => a.cryptoLike).map((a) => a.ticker).sort(), ["CRCL", "MSTR"]);
  assert.equal(assetOf("COIN"), undefined, "COIN is not a vault asset (tier buy-once since 3 Dec 2026), so no theme offers it");
});

test("Balanced, AI and big tech: 11 SIP stocks, every cap kept, Sandisk preview only", () => {
  const themes = ["ai-chips", "big-tech"];
  const plan = buildPlan({ themes, risk: "balanced", available: SIP });
  assert.deepEqual(checkPlan(plan, "balanced", themes), []);
  assert.deepEqual(
    plan.holdings.map((h) => [h.ticker, h.bps]),
    [["MSFT", 911], ["AAPL", 843], ["AMZN", 748], ["GOOGL", 748], ["META", 748], ["AMD", 431], ["DELL", 431], ["INTC", 431], ["MU", 431], ["NVDA", 431], ["PLTR", 431]],
  );
  assert.equal(plan.usdcBps, 3416);
  assert.deepEqual(plan.previewOnly, ["SNDK"], "buy-once tokens are preview only");
  assert.ok(plan.notes.some((n) => /No single theme may go above 40%/.test(n)));
  assert.ok(plan.notes.every((n) => !/USDC/.test(n)), "notes name the cash token, USDG");
  assert.ok(plan.holdings.every((h) => h.sleeve === "stocks"));
});

test("full universe: every risk level and theme mix keeps every cap", () => {
  const subsets: string[][] = [];
  for (let mask = 1; mask < 1 << THEMES.length; mask++) subsets.push(THEMES.filter((_, i) => mask & (1 << i)).map((t) => t.id));
  for (const risk of RISKS) {
    for (const themes of subsets) {
      const plan = buildPlan({ themes, risk, available: EVERYTHING });
      assert.deepEqual(checkPlan(plan, risk, themes), [], `${risk} ${themes.join("+")}`);
      assert.ok(plan.usdcBps >= RISK_LEVELS[risk].usdcFloor * 10_000);
    }
  }
});

test("random availability and value scores never break a cap (500 cases)", () => {
  let seed = 42;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let i = 0; i < 500; i++) {
    const themes = THEMES.filter(() => rand() < 0.5).map((t) => t.id);
    const available = EVERYTHING.filter(() => rand() < 0.7);
    const valueScores = Object.fromEntries(EVERYTHING.map((t) => [t, rand() * 6 - 3]));
    const risk = RISKS[Math.floor(rand() * RISKS.length)];
    const plan = buildPlan({ themes, risk, available, valueScores });
    assert.deepEqual(checkPlan(plan, risk, themes), [], JSON.stringify({ themes, available, risk }));
    for (const h of plan.holdings) assert.ok(available.includes(h.ticker), "never buys something unavailable");
  }
});

test("the same input always gives the same plan", () => {
  const input = { themes: ["big-tech", "crypto-linked"], risk: "bold" as const, available: EVERYTHING, valueScores: { AAPL: 1.2 } };
  assert.deepEqual(buildPlan(input), buildPlan(input));
});

test("a cheap stock is tilted up, at most 25 percent, and an expensive one down", () => {
  const themes = ["big-tech"];
  const base = buildPlan({ themes, risk: "steady", available: EVERYTHING });
  const tilted = buildPlan({ themes, risk: "steady", available: EVERYTHING, valueScores: { AAPL: 9, AMZN: -2 } });
  assert.ok(bpsOf(tilted, "AAPL") > bpsOf(base, "AAPL"));
  assert.ok(bpsOf(tilted, "AMZN") < bpsOf(base, "AMZN"));
  assert.ok(bpsOf(tilted, "AAPL") <= Math.ceil(bpsOf(base, "AAPL") * 1.25) + 1, "score is clipped to +2, so at most +25%");
  assert.ok(tilted.holdings.find((h) => h.ticker === "AAPL")!.why.some((w) => /Tilted up/.test(w)));
});

test("Steady keeps crypto-linked stocks at or under 5 percent even with that theme", () => {
  const plan = buildPlan({ themes: ["crypto-linked"], risk: "steady", available: EVERYTHING });
  const crypto = plan.holdings.filter((h) => ["CRCL", "MSTR"].includes(h.ticker)).reduce((s, h) => s + h.bps, 0);
  assert.deepEqual(plan.holdings.map((h) => [h.ticker, h.bps]), [["CRCL", 500]], "MSTR is risk bucket only, so Circle alone fills the 5% cap");
  assert.ok(crypto <= 500, `crypto ${crypto}`);
  assert.ok(plan.usdcBps >= 2000);
  assert.ok(plan.holdings[0].why.some((w) => /Crypto-linked stocks capped at 5%/.test(w)));
});

test("risk levels add up to 1 and have no crypto slice", () => {
  for (const r of RISKS) {
    const t = RISK_LEVELS[r];
    assert.ok(Math.abs(t.stocks + t.risk + t.usdc - 1) < 1e-9, r);
    assert.equal("crypto" in t, false, r);
  }
});

test("risk-bucket names only appear for risk levels with a bucket, each at most 2.5 percent", () => {
  const themes = ["future-movers", "ai-chips"];
  assert.equal(bpsOf(buildPlan({ themes, risk: "steady", available: EVERYTHING }), "SPCX"), 0);
  const bold = buildPlan({ themes, risk: "bold", available: EVERYTHING });
  assert.equal(bpsOf(bold, "SPCX"), 250);
  assert.ok(bpsOf(bold, "SNDK") > 0 && bpsOf(bold, "SNDK") <= 250);
  // With only the SIP assets, Sandisk is preview only and never bought.
  assert.equal(bpsOf(buildPlan({ themes, risk: "bold", available: SIP }), "SNDK"), 0);
});

test("one theme alone is held to the 40 percent theme cap, and the plan says so", () => {
  const plan = buildPlan({ themes: ["big-tech"], risk: "balanced", available: EVERYTHING });
  const stocks = plan.holdings.filter((h) => h.sleeve === "stocks").reduce((s, h) => s + h.bps, 0);
  assert.ok(stocks <= 4000);
  assert.ok(plan.notes.some((n) => /No single theme may go above 40%/.test(n)));
});

test("no theme picked: nothing is bought", () => {
  const plan = buildPlan({ themes: [], risk: "balanced", available: EVERYTHING });
  assert.equal(plan.holdings.length, 0);
  assert.equal(plan.usdcBps, 10_000);
  assert.equal(buildPlan({ themes: ["not-a-theme"], risk: "balanced", available: EVERYTHING }).usdcBps, 10_000);
});

test("payday legs: a 20 percent share is split across at most 6 assets, the rest is paid as cash", () => {
  const plan = buildPlan({ themes: ["ai-chips", "big-tech", "crypto-linked"], risk: "bold", available: EVERYTHING });
  assert.ok(plan.holdings.length > 6);
  const legs = toSipLegs(plan, 2000);
  assert.ok(legs.tickers.length <= 6);
  assert.equal(legs.tickers.length, legs.bps.length);
  const invested = legs.bps.reduce((s, b) => s + b, 0);
  assert.ok(invested <= 2000);
  assert.equal(legs.cashBps, 10_000 - invested);
  assert.ok(legs.dropped.length > 0);
  for (const d of legs.dropped) assert.ok(!legs.tickers.includes(d));
  assert.throws(() => toSipLegs(plan, 10_001));
  assert.deepEqual(toSipLegs(plan, 0).tickers, []);
});

test("payday legs for the SIP assets match the plan", () => {
  const plan = buildPlan({ themes: ["ai-chips", "big-tech"], risk: "balanced", available: SIP });
  const legs = toSipLegs(plan, 2000);
  // 11 holdings, only 6 fit in a payday plan: the five smallest are left out and paid as cash.
  assert.deepEqual(legs.tickers, ["MSFT", "AAPL", "AMZN", "GOOGL", "META", "AMD"]);
  assert.deepEqual(legs.bps, [182, 168, 149, 149, 149, 86]);
  assert.deepEqual(legs.dropped, ["DELL", "INTC", "MU", "NVDA", "PLTR"]);
  assert.equal(legs.cashBps, 9117);
});

test("the commodities theme is called Commodities, keeps its id, and gold is a preview that is never a vault asset", () => {
  const commodities = THEMES.find((t) => t.id === "real-assets");
  assert.ok(commodities, "the id stays real-assets");
  assert.equal(commodities.name, "Commodities");
  assert.equal(THEMES.some((t) => /real assets/i.test(t.name)), false, "the old name is gone");
  assert.ok(commodities.tickers.includes("GLD"), "gold is still listed, as a preview");
  assert.equal(SIP.includes("GLD"), false, "gold is not a vault asset");
  // Gold can never be added to a plan built from the vault assets, whatever the risk level.
  for (const risk of RISKS) {
    const plan = buildPlan({ themes: ["real-assets"], risk, available: SIP });
    assert.equal(bpsOf(plan, "GLD"), 0, risk);
    assert.deepEqual(plan.previewOnly, ["GLD"], risk);
    assert.equal(toSipLegs(plan, 2000).tickers.includes("GLD"), false, risk);
  }
});

test("Steady core and commodities: funds in the stock part, oil only in the risk bucket, gold preview only", () => {
  const themes = ["steady-core", "real-assets"];
  const plan = buildPlan({ themes, risk: "balanced", available: SIP });
  assert.deepEqual(checkPlan(plan, "balanced", themes), []);
  assert.deepEqual(
    plan.holdings.map((h) => [h.ticker, h.bps, h.sleeve]),
    [["SLV", 1500, "stocks"], ["QQQ", 1333, "stocks"], ["SGOV", 1333, "stocks"], ["SPY", 1333, "stocks"], ["USO", 250, "risk"]],
  );
  assert.deepEqual(plan.previewOnly, ["GLD"]);
});

test("splitting a cash amount never spends more than the amount", () => {
  const plan = buildPlan({ themes: ["big-tech"], risk: "balanced", available: EVERYTHING });
  const { buys, cash } = splitAmount(plan, 100_000_000n);
  assert.equal(buys.reduce((s, b) => s + b.usdc, 0n) + cash, 100_000_000n);
  assert.ok(cash >= (100_000_000n * BigInt(plan.usdcBps)) / 10_000n);
});
