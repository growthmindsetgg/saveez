import { test } from "node:test";
import assert from "node:assert/strict";
import deployment from "./deployments/robinhood.json" with { type: "json" };
import tokens from "./server/aggregator/robinhood-tokens.json" with { type: "json" };
import { buildRouteList, resolveRoute, scaleOut, SAVEEZ_ROUTE_NAME, type RouteInput, type RouteQuote } from "./route-options.ts";

const E18 = 10n ** 18n;
const at1k = "1000000000"; // 1,000 USDG, 6 decimals
const q = (router: RouteQuote["router"], routerName: string, out: bigint | null, extra: Partial<RouteQuote> = {}): RouteQuote => ({
  router,
  routerName,
  ok: out !== null,
  usdgIn: at1k,
  amountOut: out === null ? undefined : out.toString(),
  buildable: router === "kyberswap" || router === "paraswap",
  ...extra,
});
const QUOTES: RouteQuote[] = [
  q("kyberswap", "KyberSwap", 6_600n * E18 / 1000n, { gasUsd: 0.004 }),
  q("paraswap", "Velora", 6_590n * E18 / 1000n),
  q("openocean", "OpenOcean", 6_610n * E18 / 1000n),
  q("lifi", "LI.FI", 6_500n * E18 / 1000n),
  q("relay", "Relay", null, { reason: "Router busy" }),
  q("0x", "0x", null, { reason: "Needs key" }),
  q("1inch", "1inch", null, { reason: "Needs key" }),
  q("uniswap-v3", "Uniswap v3", 6_595n * E18 / 1000n),
  q("uniswap-v4", "Uniswap v4", 6_000n * E18 / 1000n),
];
const base = (o: Partial<RouteInput> = {}): RouteInput => ({
  quotes: QUOTES,
  typedUnits: 1_000_000_000n,
  decimals: 18,
  ticker: "NVDA",
  tokenPriceUsd: 151,
  buyEnabled: true,
  tokenBuyable: true,
  saveez: { available: true, priceOut: 6_620n * E18 / 1000n },
  ...o,
});

test("route list: best return first, only SaveEZ-built routes selectable, the v3 pool shown once as the SaveEZ route", () => {
  const list = buildRouteList(base());
  assert.deepEqual(list.options.map((o) => o.id), ["openocean", "kyberswap", "saveez", "paraswap", "lifi", "uniswap-v4"]);
  assert.equal(list.options[0].best, true, "the top live quote is the best return, even when compare only");
  assert.equal(list.options.filter((o) => o.best).length, 1);
  assert.deepEqual(list.options.filter((o) => o.selectable).map((o) => o.id), ["kyberswap", "saveez", "paraswap"]);
  assert.equal(list.defaultId, "kyberswap", "default: the best route SaveEZ can build");
  const saveez = list.options.find((o) => o.id === "saveez")!;
  assert.equal(saveez.name, SAVEEZ_ROUTE_NAME);
  assert.equal(saveez.basis, "live", "the pool's live quote, not the oracle estimate");
  assert.equal(saveez.amountOut, 6_595n * E18 / 1000n);
  assert.ok(!list.options.some((o) => o.id === "uniswap-v3"));
  for (const o of list.options.filter((x) => !x.selectable)) assert.ok(o.note && o.note.length > 10, `${o.id} says why it is compare only`);
  assert.deepEqual(list.unquoted.map((u) => `${u.name}: ${u.label}`), ["Relay: rate limited", "0x: needs a key", "1inch: needs a key"]);
  const kyber = list.options.find((o) => o.id === "kyberswap")!;
  assert.equal(kyber.gasUsd, 0.004);
  assert.match(kyber.rate!, /^1 USDG ≈ 0\.0066 NVDA$/);
  assert.ok(Math.abs(kyber.usdValue! - 6.6 * 151) < 1e-9);
});

test("route list: estimates scale to the typed amount from the ladder size", () => {
  assert.equal(scaleOut(1000n, 1_000_000_000n, 137_000_000n), 137n);
  assert.equal(scaleOut(1000n, 0n, 1n), 0n);
  const list = buildRouteList(base({ typedUnits: 137_000_000n }));
  assert.equal(list.options.find((o) => o.id === "kyberswap")!.amountOut, (6_600n * E18 / 1000n) * 137n / 1000n);
});

test("route list: with buying off, KyberSwap and Velora show their estimate but cannot be picked", () => {
  const list = buildRouteList(base({ buyEnabled: false }));
  assert.deepEqual(list.options.filter((o) => o.selectable).map((o) => o.id), ["saveez"]);
  assert.equal(list.defaultId, "saveez");
  assert.match(list.options.find((o) => o.id === "kyberswap")!.note!, /not switched on yet/);
  // No reference price right now, or Invest without a vault: the same.
  assert.deepEqual(buildRouteList(base({ tokenBuyable: false })).options.filter((o) => o.selectable).map((o) => o.id), ["saveez"]);
  const noVault = buildRouteList(base({ aggregatorBlocked: "Needs your vault." }));
  assert.equal(noVault.options.find((o) => o.id === "paraswap")!.note, "Needs your vault.");
  assert.equal(noVault.defaultId, "saveez");
});

test("route list: an oracle estimate never ranks above or wins against live quotes", () => {
  const noPool = QUOTES.map((x) => (x.router === "uniswap-v3" ? { ...x, ok: false, amountOut: undefined, reason: "No route" } : x));
  const list = buildRouteList(base({ quotes: noPool }));
  const saveez = list.options.find((o) => o.id === "saveez")!;
  assert.equal(saveez.basis, "price");
  assert.equal(saveez.amountOut, 6_620n * E18 / 1000n, "the oracle estimate is more than any quote here");
  assert.equal(list.options.at(-1)!.id, "saveez", "but it is listed after every live quote");
  assert.equal(saveez.best, false);
  assert.equal(list.defaultId, "kyberswap");
});

test("route list: testnet (no venue quotes) is the one SaveEZ route, no badge, no clutter", () => {
  const list = buildRouteList(base({ quotes: null, buyEnabled: false }));
  assert.deepEqual(list.options.map((o) => o.id), ["saveez"]);
  assert.equal(list.options[0].best, false);
  assert.deepEqual(list.unquoted, []);
  assert.equal(list.defaultId, "saveez");
  assert.match(list.options[0].rate!, /^1 USDG ≈ 0\.00662 NVDA$/);
  assert.match(buildRouteList(base({ quotes: null, cash: "tUSDG" })).options[0].rate!, /^1 tUSDG ≈ /);
});

test("route list: a token that is not a SaveEZ asset keeps the v3 pool as compare only", () => {
  const list = buildRouteList(base({ saveez: null }));
  assert.ok(!list.options.some((o) => o.id === "saveez"));
  const v3 = list.options.find((o) => o.id === "uniswap-v3")!;
  assert.equal(v3.selectable, false);
  assert.equal(list.defaultId, "kyberswap");
});

test("route choice: the person's pick sticks while it can be picked, else the default", () => {
  const list = buildRouteList(base());
  assert.equal(resolveRoute(list, "paraswap")!.id, "paraswap");
  assert.equal(resolveRoute(list, "saveez")!.id, "saveez");
  assert.equal(resolveRoute(list, "lifi")!.id, "kyberswap", "a compare-only venue is never the route");
  assert.equal(resolveRoute(list, null)!.id, "kyberswap");
  assert.equal(resolveRoute(buildRouteList(base({ buyEnabled: false })), "paraswap")!.id, "saveez");
});

test("the SaveEZ route's pool is the pinned v3 pool the aggregator quotes, for every SaveEZ asset", () => {
  const d = deployment as Record<string, unknown>;
  const pinned = new Map(tokens.tokens.map((t) => [t.symbol, (t as { v3?: { pool: string } | null }).v3?.pool?.toLowerCase()]));
  const pools = Object.keys(d).filter((k) => k.endsWith("Pool") && typeof d[k] === "string");
  assert.ok(pools.length >= 20);
  for (const k of pools) assert.equal(pinned.get(k.slice(0, -4)), String(d[k]).toLowerCase(), `${k.slice(0, -4)}: SipRouter pool is the pinned v3 pool`);
});
