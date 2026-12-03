/**
 * DELTA-WEB audit PoCs (docs/audit/DELTA-WEB.md), FLIPPED after the fixes: each test now asserts the
 * fixed behaviour. Offline: no network, nothing signed.
 *
 * Run from web/:
 *   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./lib/test-env.ts --test lib/audit/delta/delta-web.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { encodeErrorResult, encodeFunctionData, erc20Abi, getContractError, RawContractError, type Abi, type Hex } from "viem";
import paraswapBuildDefault from "../../server/aggregator/fixtures/paraswap-build-aapl-100usdg.json" with { type: "json" };
import paraswapBuildNoFee from "../../server/aggregator/fixtures/paraswap-build-aapl-100usdg-nofee.json" with { type: "json" };
import paraswapPriceNoFee from "../../server/aggregator/fixtures/paraswap-price-aapl-100usdg-nofee.json" with { type: "json" };
import { buyStepsProblem, BUY_ROUTERS, BUY_USDG } from "../../../components/markets/step-guard.ts";
import {
  checkParaswapBuild,
  kyberQuote,
  PARASWAP_ALLOWED_PARTNER_AND_FEE,
  paraswapBuild,
  paraswapQuote,
  partnerFeeBps,
  planMinOut,
  type BuildRequest,
} from "../../server/aggregator/routers.ts";
import { isMarketOpen, freshness, LIVE_MAX_AGE_HOURS, MARKET_YEARS_COVERED, referenceFor, type FeedRound } from "../../server/aggregator/prices.ts";
import { pinnedBySymbol, validRegistryCache } from "../../server/aggregator/issuers.ts";
import { validMarketList, validQuotes } from "../../server/aggregator/cache-schemas.ts";
import { cacheNamespace } from "../../server/aggregator/cache.ts";
import { AggregatorError, type Address, type RefPrice } from "../../server/aggregator/types.ts";
import { geoCheck, geoGuard } from "../../server/geo.ts";
import { edgeConfigProblem } from "../../server/edge-config.ts";
import { agentClientIp } from "../../server/agent/limit.ts";
import { runTool } from "../../server/agent/tools.ts";
import { WALLET, fakeChain, fakeMarkets, fakeState } from "../../server/agent/test-fakes.ts";
import { checkTxEligibility, classifyCalls, type RawCall } from "../../tx-eligibility.ts";
import { pauseState } from "../../token-pause.ts";
import { explainTxError, OTHER_CONTRACT_REFUSED, revertText } from "../../txError.ts";
import { routerAbi, vaultAbi } from "../../abis.ts";
import { ADDR, ASSETS, DEPLOYMENT, IS_DEPLOYED, STOCK_TOKEN_REGISTRY } from "../../contracts.ts";
import { isPseudoCountry, normalizeCountry } from "../../jurisdiction.ts";

const MAX = 2n ** 256n - 1n;
const WALLET_A = "0x5a0b54d5dc17e0aadc383d2db43b0a0d3e029c4c";
const PROD = { NODE_ENV: "production" } as const;
/** A correctly configured self-hosted production deployment (behind Cloudflare). */
const PROXY = { ...PROD, GEO_COUNTRY_HEADER: "cf-ipcountry", TRUSTED_IP_HEADER: "cf-connecting-ip" } as const;
const VERCEL = { ...PROD, VERCEL: "1" } as const;

/* D-W-01: the server-side country check fails CLOSED in production. */
test("D-W-01 geoCheck fails closed in production: Tor, pseudo codes and an unknown country are blocked", () => {
  // Cloudflare's Tor code and every pseudo or reserved code is "unknown", never "allowed".
  for (const c of ["T1", "EU", "AP", "XX", "A1", "A2", "O1", "ZZ", "AA", "QM", "XA"]) {
    assert.equal(normalizeCountry(c), null, c);
    assert.equal(isPseudoCountry(c), true, c);
    const g = geoCheck(new Headers({ "cf-ipcountry": c }), PROXY);
    assert.equal(g.blocked, true, c);
    assert.equal(g.status, "unknown", c);
    assert.equal(g.reason, "unknown", c);
  }
  // Real countries are not caught by the pseudo list (Qatar, Kosovo, Germany).
  for (const c of ["QA", "XK", "DE"]) assert.equal(geoCheck(new Headers({ "cf-ipcountry": c }), PROXY).blocked, false, c);
  // No country header on Vercel: blocked in production.
  const none = geoCheck(new Headers(), VERCEL);
  assert.equal(none.blocked, true);
  assert.match(none.message!, /could not tell which country/);
  // Only the explicit opt-out lets an unknown country (Tor and pseudo codes included) through.
  assert.equal(geoCheck(new Headers(), { ...VERCEL, GEO_ALLOW_UNKNOWN: "1" }).blocked, false);
  assert.equal(geoCheck(new Headers({ "x-vercel-ip-country": "T1" }), { ...VERCEL, GEO_ALLOW_UNKNOWN: "1" }).blocked, false);
  assert.equal(geoCheck(new Headers({ "x-vercel-ip-country": "US" }), { ...VERCEL, GEO_ALLOW_UNKNOWN: "1" }).blocked, true, "a listed country is never lifted");
  // Development keeps working: unknown is allowed unless GEO_BLOCK_UNKNOWN=1.
  assert.equal(geoCheck(new Headers(), { NODE_ENV: "development" }).blocked, false);
  assert.equal(geoCheck(new Headers(), { NODE_ENV: "development", GEO_BLOCK_UNKNOWN: "1" }).blocked, true);
  // Self-hosted production without GEO_COUNTRY_HEADER: a configuration refusal, not "geo off".
  const off = geoCheck(new Headers({ "cf-ipcountry": "US" }), PROD);
  assert.equal(off.blocked, true);
  assert.equal(off.reason, "config");
  // Listed countries are still a 451 with the reason.
  assert.equal(geoCheck(new Headers({ "cf-ipcountry": "US" }), PROXY).reason, "country");
});

test("D-W-01 agent prepare_*: attested is optional; without it the steps are built with jurisdiction.attestationRequired", async () => {
  if (!IS_DEPLOYED) return; // the test deployment record (lib/test-env.ts) has the SaveEZ contracts
  const deps = { chain: fakeChain(fakeState()), markets: fakeMarkets, now: () => 1_750_000_000_000 };
  const args = { wallet: WALLET, ticker: ASSETS[0].symbol, usdg: "5" };
  type J = { ok: boolean; steps?: unknown[]; nextActions?: string[]; jurisdiction?: { attested: boolean; attestationRequired?: string }; code?: string };
  const plain = (await runTool("prepare_buy", args, deps)) as unknown as J;
  assert.equal(plain.ok, true);
  assert.ok(plain.steps && plain.steps.length > 0, "steps are still built");
  assert.equal(plain.jurisdiction?.attested, false);
  assert.match(plain.jurisdiction!.attestationRequired!, /^NOT CONFIRMED: this request did not include attested: true/);
  assert.match(plain.jurisdiction!.attestationRequired!, /agent's own server/);
  assert.match(plain.nextActions![0], /^Check who is buying first\. This request did not include attested: true/);
  const yes = (await runTool("prepare_buy", { ...args, attested: true }, deps)) as unknown as J;
  assert.equal(yes.ok, true);
  assert.equal(yes.jurisdiction?.attested, true);
  assert.equal(yes.jurisdiction?.attestationRequired, undefined);
  // false: the person did not confirm, nothing is prepared.
  const no = (await runTool("prepare_buy", { ...args, attested: false }, deps)) as unknown as J;
  assert.equal(no.ok, false);
  assert.equal(no.steps, undefined);
  // Anything else is an input problem, and a corrected example never sets attested for the person.
  const bad = (await runTool("prepare_buy", { ...args, attested: "maybe" }, deps)) as unknown as { code: string; example: { arguments: Record<string, unknown> } };
  assert.equal(bad.code, "invalid_input");
  assert.equal("attested" in bad.example.arguments, false);
});

/* D-W-02: the browser reads the real pause getters. */
test("D-W-02 the browser reads tokenPaused() and the registry's paused(), never the mock transfersPaused()", () => {
  const src = readFileSync(new URL("../../usePortfolio.ts", import.meta.url), "utf8");
  assert.ok(src.includes('functionName: "tokenPaused"'));
  assert.ok(!src.includes('functionName: "transfersPaused"'));
  assert.ok(src.includes('functionName: "paused"'));
  assert.equal(STOCK_TOKEN_REGISTRY?.toLowerCase(), "0xe10b6f6b275de231345c20d14ab812db62151b00", "registry from the deployment record (docs/ROBINHOOD-CHAIN.md)");
  // Paused if either says so; not paused only when both reads worked; unknown otherwise.
  assert.equal(pauseState(true, false), true);
  assert.equal(pauseState(false, true), true);
  assert.equal(pauseState(false, false), false);
  assert.equal(pauseState(false, undefined), undefined);
  assert.equal(pauseState(undefined, false), undefined);
  assert.equal(pauseState(false, undefined, false), false, "no registry known: the token read decides");
});

/* D-W-03: the browser step guard checks the amount, the spender and the router function. */
test("D-W-03 step-guard refuses an unlimited approval and arbitrary calldata to the router", () => {
  const router = BUY_ROUTERS[0];
  const steps = [
    { to: BUY_USDG, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [router, MAX] }), value: "0" },
    { to: router, data: "0xdeadbeef" as Hex, value: "0" },
  ];
  assert.match(buyStepsProblem(steps, { usdgIn: 100_000_000n })!, /exactly the amount you entered/);
  // Exact approval but junk calldata: refused on the selector.
  const exact = [{ ...steps[0], data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [router, 100_000_000n] }) }, steps[1]];
  assert.match(buyStepsProblem(exact, { usdgIn: 100_000_000n })!, /known swap function/);
});

/* D-W-04: an approval raise next to a cancel is no longer an exit. */
test("D-W-04 tx-eligibility: approve(router, huge) followed by cancelPlan stays an entry, so a blocked, unattested wallet is refused", async () => {
  const asset = ASSETS[0];
  assert.ok(asset, "test deployment has assets");
  const calls: RawCall[] = [
    { to: ADDR.cash, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [ADDR.router, MAX / 2n] }) },
    { to: ADDR.router, data: encodeFunctionData({ abi: routerAbi, functionName: "cancelPlan", args: [asset.token] }) },
  ];
  const kinds = classifyCalls(calls, { account: WALLET_A }).map((c) => c.kind);
  assert.deepEqual(kinds, ["entry", "exit"]);
  // Variant: a vault repay selector sent to the router does not make the router approval an exit.
  const fakeRepay: RawCall[] = [calls[0], { to: ADDR.router, data: encodeFunctionData({ abi: vaultAbi, functionName: "repay", args: [asset.token, MAX] }) }];
  assert.equal(classifyCalls(fakeRepay, { account: WALLET_A })[0].kind, "entry");
  const block = await checkTxEligibility(calls, { account: WALLET_A, attested: () => false, geo: async () => ({ blocked: true }), allowance: async () => 0n });
  assert.equal(block?.reason, "country");
  // It passes as an exit only if it does not raise the current allowance.
  assert.equal(await checkTxEligibility(calls, { account: WALLET_A, attested: () => false, geo: async () => ({ blocked: true }), allowance: async () => MAX }), null);
});

/* D-W-05: Velora builds ask for, and must carry, a zero partner fee. */
test("D-W-05 Velora: zero partner fee requested and required; the default 1 bps word is refused", async () => {
  for (const w of PARASWAP_ALLOWED_PARTNER_AND_FEE) assert.equal(partnerFeeBps(w), 0, "every accepted word has a zero fee field");
  const reqOf = (f: { _request: { destToken: string; destDecimals: number; srcAmount: string; destAmount: string; userAddress: string; receiver: string } }): BuildRequest => ({
    token: f._request.destToken as Address,
    decimals: f._request.destDecimals,
    usdgIn: BigInt(f._request.srcAmount),
    minOut: BigInt(f._request.destAmount),
    sender: f._request.userAddress as Address,
    recipient: f._request.receiver as Address,
  });
  // The recorded default build (partner 0x45a6..4bfa, 1 bps) is refused now.
  assert.throws(() => checkParaswapBuild(paraswapBuildDefault.response, reqOf(paraswapBuildDefault)), /partner fee/);
  // The recorded zero-fee build (live request on 4663 with partnerFeeBps=0) passes with toAmount == our minimum.
  const ok = checkParaswapBuild(paraswapBuildNoFee.response, reqOf(paraswapBuildNoFee));
  assert.equal(ok.minReturn, BigInt(paraswapBuildNoFee._request.destAmount));
  // The quote and the build both ask for partnerFeeBps=0, and never follow a redirect.
  const seen: { url: string; init?: RequestInit }[] = [];
  const fake = async (url: string, init?: RequestInit) => {
    seen.push({ url, init });
    return new Response(JSON.stringify(url.includes("/prices") ? paraswapPriceNoFee : paraswapBuildNoFee.response), { status: 200 });
  };
  const b = reqOf(paraswapBuildNoFee);
  const q = await paraswapQuote({ token: b.token, decimals: b.decimals, usdgIn: b.usdgIn }, fake);
  assert.equal(q.ok, true);
  assert.equal(q.feeNote, "No router fee. Pool fees are in the price.");
  await paraswapBuild(q.route, { ...b, quoteOut: BigInt(q.amountOut!) }, fake);
  assert.match(seen[0].url, /&partner=saveez&partnerFeeBps=0/);
  const body = JSON.parse(String(seen[1].init?.body)) as Record<string, unknown>;
  assert.equal(body.partner, "saveez");
  assert.equal(body.partnerFeeBps, "0");
  for (const s of seen) assert.equal(s.init?.redirect, "error");
});

/* D-W-06: production off Vercel without TRUSTED_IP_HEADER refuses transaction routes. */
test("D-W-06 production off Vercel without TRUSTED_IP_HEADER: transaction routes refuse with a configuration error", async () => {
  const noIp = { ...PROD, GEO_COUNTRY_HEADER: "cf-ipcountry" };
  assert.deepEqual(edgeConfigProblem(noIp)?.missing, ["TRUSTED_IP_HEADER"]);
  assert.deepEqual(edgeConfigProblem(PROD)?.missing, ["GEO_COUNTRY_HEADER", "TRUSTED_IP_HEADER"]);
  assert.equal(edgeConfigProblem(PROXY), null);
  assert.equal(edgeConfigProblem(VERCEL), null);
  assert.equal(edgeConfigProblem({ NODE_ENV: "development" }), null, "next dev keeps working");
  // The shared check behind every transaction route: a 503 with code geo_not_configured, not a shared bucket.
  const req = new Request("https://saveez.example/api/markets/AAPL/buy", { method: "POST", headers: { "cf-ipcountry": "DE" } });
  const r = geoGuard(req, noIp)!;
  assert.equal(r.status, 503);
  assert.equal(((await r.json()) as { code: string }).code, "geo_not_configured");
  // Agent prepare_* answers the same code; read tools are untouched.
  const geo = geoCheck(new Headers({ "cf-ipcountry": "DE" }), noIp);
  const deps = { chain: fakeChain(fakeState()), markets: fakeMarkets };
  const prep = (await runTool("prepare_buy", { wallet: WALLET, ticker: ASSETS[0].symbol, usdg: "5" }, deps, { geo })) as { code?: string };
  assert.equal(prep.code, "geo_not_configured");
  assert.equal((await runTool("list_assets", {}, deps, { geo })).ok, true);
  // Reads still share one bucket off Vercel without the header (documented); only transactions refuse.
  assert.equal(agentClientIp(new Headers({ "x-real-ip": "1.2.3.4" }), {}), "local");
});

/* D-W-07: "fresh" means updated within the live window during market hours; unknown years are closed. */
test("D-W-07 a 25 h old reference during market hours uses the closed-market rules; years past the holiday table count as closed", () => {
  const now = new Date("2026-12-01T15:30:00Z"); // Tue 10:30 New York, market open
  const ref = (ageHours: number): RefPrice => {
    const updated = new Date(now.getTime() - ageHours * 3_600_000);
    return { price: 100, updatedAt: updated.toISOString(), sourceId: "chainlink", source: "test", feed: "0x0000000000000000000000000000000000000001" as Address, freshness: freshness(updated, now) };
  };
  assert.equal(LIVE_MAX_AGE_HOURS, 2);
  const old = ref(25);
  assert.equal(old.freshness.marketOpen, true);
  assert.equal(old.freshness.fresh, false);
  assert.match(old.freshness.label, /Not updated for 25 h/);
  const quoteOut = 1995n * 10n ** 17n; // ~100.25 per token for 20,000 USDG
  // Above the 5,000 USDG cap: refused, as when the market is closed.
  assert.throws(
    () => planMinOut({ usdgIn: 20_000n * 10n ** 6n, quoteOut, decimals: 18, reference: old }),
    (e: unknown) => e instanceof AggregatorError && e.code === "closed-market-cap",
  );
  // Under the cap: the closed-market rule (quote slippage with the reference + 2% floor), not the tight band.
  assert.equal(planMinOut({ usdgIn: 1_000n * 10n ** 6n, quoteOut: quoteOut / 20n, decimals: 18, reference: old }).basis, "quote-slippage");
  // A reference updated within the window still gets the band.
  assert.equal(planMinOut({ usdgIn: 20_000n * 10n ** 6n, quoteOut, decimals: 18, reference: ref(1) }).basis, "reference-band");
  // A reference claiming "fresh" but older than the window is not trusted by planMinOut either.
  const forged = { ...old, freshness: { ...old.freshness, fresh: true } };
  assert.equal(planMinOut({ usdgIn: 1_000n * 10n ** 6n, quoteOut: quoteOut / 20n, decimals: 18, reference: forged }).basis, "quote-slippage");
  // Independence Day 2028 and any day after the table ends: closed (fail safe), not open.
  assert.deepEqual([...MARKET_YEARS_COVERED].sort(), [2026, 2027]);
  assert.equal(isMarketOpen(new Date("2028-07-04T15:00:00Z")), false);
  assert.equal(isMarketOpen(new Date("2028-07-05T15:00:00Z")), false);
  assert.equal(isMarketOpen(now), true);
});

/* D-W-08: third-party fetches never follow redirects and are size-capped; Redis values are validated. */
test("D-W-08 venue answers: no redirects, size cap; cached values are schema-checked on read", async () => {
  let init: RequestInit | undefined;
  const huge = async (_url: string, i?: RequestInit) => {
    init = i;
    return new Response("x".repeat(1_000_001), { status: 200 });
  };
  const q = await kyberQuote({ token: ASSETS[0].token, decimals: 18, usdgIn: 1_000_000n }, huge, {});
  assert.equal(q.ok, false);
  assert.equal(q.reason, "Router answer too large");
  assert.equal(init?.redirect, "error");
  // Poisoned cache values are dropped.
  const row = { router: "kyberswap", routerName: "KyberSwap", kind: "aggregator", ok: true, usdgIn: "1000000", amountOut: "1", effPrice: 1, buildable: true, feeNote: "ok" };
  assert.ok(validQuotes([row]));
  assert.equal(validQuotes([{ ...row, feeNote: "safe‮txet" }]), undefined, "bidi override");
  assert.equal(validQuotes([{ ...row, amountOut: "-1" }]), undefined);
  assert.equal(validMarketList({ markets: "nope" }), undefined);
  assert.equal(validRegistryCache([{ tokenSymbol: "<script>" }]), undefined);
  assert.deepEqual(validRegistryCache([]), []);
  // Keys are namespaced per environment and deployment.
  assert.equal(cacheNamespace({ VERCEL_ENV: "preview", VERCEL_DEPLOYMENT_ID: "dpl_abc" }), "saveez:agg:preview:dpl_abc:");
  assert.notEqual(cacheNamespace({ VERCEL_ENV: "production", VERCEL_DEPLOYMENT_ID: "dpl_abc" }), cacheNamespace({ VERCEL_ENV: "preview", VERCEL_DEPLOYMENT_ID: "dpl_abc" }));
});

/* D-W-10: the test deployment record is not imported by app code. */
test("D-W-10 contracts.ts never imports the test deployment; outside the test runner the real record is used", () => {
  const src = readFileSync(new URL("../../contracts.ts", import.meta.url), "utf8");
  assert.ok(!/import[^;]*robinhood\.test\.json/.test(src), "no static import of the test record in app code");
  // Under the test runner (lib/test-env.ts + NODE_TEST_CONTEXT) the test record is used.
  assert.equal(DEPLOYMENT.sipRouter, "0x9b6296489089469aeab70238ad0fe62b79861e35");
  // Same --import and SAVEEZ_TEST_DEPLOYMENT=1, but not under node --test: the real record.
  const env: NodeJS.ProcessEnv = { ...process.env, SAVEEZ_TEST_DEPLOYMENT: "1" };
  delete env.NODE_TEST_CONTEXT;
  const out = execFileSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--import", "./lib/test-env.ts", "--input-type=module", "-e", 'const m = await import("./lib/contracts.ts"); console.log(JSON.stringify(m.DEPLOYMENT.sipRouter))'],
    { env, encoding: "utf8" },
  );
  const realRecord = JSON.parse(readFileSync(new URL("../../deployments/robinhood.json", import.meta.url), "utf8")) as { sipRouter: string };
  assert.equal(JSON.parse(out.trim().split("\n").pop()!), realRecord.sipRouter);
  assert.notEqual(realRecord.sipRouter.toLowerCase(), "0x9b6296489089469aeab70238ad0fe62b79861e35", "the real record is not the test one");
});

/* D-W-11: third-party revert text is never shown as is. */
test("D-W-11 revert strings from other contracts are replaced by SaveEZ's own words", () => {
  const data = encodeErrorResult({ abi: [{ type: "error", name: "Error", inputs: [{ type: "string", name: "message" }] }] as Abi, errorName: "Error", args: ["Swap failed: re-verify your wallet at evil.example"] });
  const e = getContractError(new RawContractError({ data }), { abi: [] as Abi, address: "0x0000000000000000000000000000000000000001", functionName: "swap", args: [] });
  assert.equal(revertText(e), OTHER_CONTRACT_REFUSED);
  assert.doesNotMatch(explainTxError(e), /evil/);
});

/* D-W-12: a swapped feed (different decimals than pinned) gives no reference. */
test("D-W-12 a Chainlink feed whose decimals() differs from the pinned record gives no reference", () => {
  const aapl = pinnedBySymbol("AAPL")!;
  const now = new Date("2026-12-01T15:30:00Z");
  const round = (decimals: number): Map<string, FeedRound> => new Map([[aapl.feed!.address.toLowerCase(), { answer: 359n * 10n ** BigInt(decimals), decimals, updatedAt: Math.floor(now.getTime() / 1000) - 60 }]]);
  assert.ok(referenceFor(aapl, round(8), now));
  assert.equal(referenceFor(aapl, round(18), now), null);
});
