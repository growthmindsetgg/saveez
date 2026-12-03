import { test } from "node:test";
import assert from "node:assert/strict";
import deployment from "../deployments/robinhood.json" with { type: "json" };
import testnetDeployment from "../deployments/robinhood-testnet.json" with { type: "json" };
import { UNIVERSE, universeAsset, searchUniverse, checkResearchable, researchableUniverse, isBorrowable, deployedLltv, recordKey } from "./universe.ts";
import { VIEWS, CHART_INTERVALS, RESEARCH_DISCLAIMER, BETA_LABEL, PLANS } from "./types.ts";

const dep = deployment as Record<string, unknown>;

test("the universe is the four researched Robinhood tokens with a usable lending market", () => {
  assert.deepEqual(UNIVERSE.map((a) => a.assetId).sort(), ["AAPL", "GOOGL", "NVDA", "SPY"]);
  for (const a of UNIVERSE) assert.equal(a.realToken, a.assetId);
});

test("every research asset is deployed, has a usable lending market, and the deployed liquidation limit", () => {
  const deployed = new Set(dep.assetSymbols as string[]);
  for (const a of UNIVERSE) {
    assert.ok(deployed.has(a.assetId), `${a.assetId} is not deployed`);
    assert.ok(isBorrowable(a.assetId, dep), `${a.assetId} has no lending market`);
    assert.equal(deployedLltv(a.assetId, dep), a.lltv, `${a.assetId} LLTV`);
  }
  assert.deepEqual(researchableUniverse(dep).refused, []);
});

test("checkResearchable refuses invest-only, excluded and unknown assets", () => {
  assert.equal(checkResearchable("AAPL", dep).ok, true);
  // SPCX has a market but is not researched yet; MSFT, TSLA and SGOV are invest only; old Base symbols are gone.
  for (const id of ["SPCX", "MSFT", "TSLA", "SGOV", "mAAPL", "AAPLc", "cbBTC", "nope"]) {
    assert.equal(checkResearchable(id, dep).ok, false, id);
  }
  // An asset in the universe whose market disappears from the deployment is refused too.
  const noMarket = { ...dep, AAPLMarketId: `0x${"0".repeat(64)}`, AAPLLltv: 0 };
  const c = checkResearchable("AAPL", noMarket);
  assert.equal(c.ok, false);
  if (!c.ok) assert.match(c.reason, /no usable lending market/);
  assert.equal(researchableUniverse(noMarket).assets.length, UNIVERSE.length - 1);
  assert.equal(isBorrowable("MSFT", dep), false);
  assert.equal(isBorrowable("SPCX", dep), true, "SPCX has a market, it is only not researched");
});

test("the testnet record (test token keys such as tNVDAMarketId) covers the same four assets", () => {
  const tdep = testnetDeployment as Record<string, unknown>;
  for (const a of UNIVERSE) {
    assert.equal(recordKey(a.assetId, tdep), `t${a.assetId}`, a.assetId);
    assert.equal(checkResearchable(a.assetId, tdep).ok, true, a.assetId);
    assert.equal(deployedLltv(a.assetId, tdep), a.lltv, `${a.assetId} LLTV on testnet`);
  }
  assert.deepEqual(researchableUniverse(tdep).refused, []);
  assert.equal(recordKey("NVDA", dep), "NVDA", "mainnet keys stay the real ticker");
  assert.equal(checkResearchable("MSFT", tdep).ok, false, "not in the research universe");
});

test("stocks have an SEC id", () => {
  assert.equal(new Set(UNIVERSE.map((a) => a.assetId)).size, UNIVERSE.length);
  for (const a of UNIVERSE) if (a.assetClass === "stock") assert.match(a.cik ?? "", /^\d{10}$/, a.assetId);
});

test("lookup and search", () => {
  assert.equal(universeAsset("AAPL")?.underlying, "AAPL");
  assert.equal(universeAsset("MSFT"), undefined);
  assert.equal(universeAsset("tNVDA")?.assetId, "NVDA", "a testnet test token maps to its research asset");
  assert.equal(universeAsset("tMSFT"), undefined);
  assert.equal(universeAsset("TSLA"), undefined, "an upper-case T ticker is never read as a test token");
  assert.deepEqual(searchUniverse("alphabet").map((a) => a.assetId), ["GOOGL"]);
  assert.deepEqual(searchUniverse("s&p").map((a) => a.assetId), ["SPY"]);
  assert.equal(searchUniverse("").length, UNIVERSE.length);
});

test("fixed option lists and wording stay as agreed", () => {
  assert.deepEqual([...VIEWS], ["accumulate", "hold", "reduce", "avoid-new-buys"]);
  assert.deepEqual([...CHART_INTERVALS], ["1d", "1w", "1mo"]);
  assert.deepEqual([...PLANS], ["free", "weekly-single", "monthly"]);
  assert.match(RESEARCH_DISCLAIMER, /not financial advice/);
  for (const s of [RESEARCH_DISCLAIMER, BETA_LABEL]) assert.doesNotMatch(s, /—/);
});
