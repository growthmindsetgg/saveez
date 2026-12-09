import { test } from "node:test";
import assert from "node:assert/strict";
import { everyLabel, fmtGasUsd, rankRouters, rateLabel } from "../../../components/markets/format.ts";
import type { RouterQuote, SizeQuotes } from "./types.ts";

/* The route list on a Markets detail page: best return first, a rate per route, network cost. */

const q = (router: RouterQuote["router"], amountOut: string | null, reason?: string): RouterQuote => ({
  router,
  routerName: router,
  kind: "aggregator",
  ok: amountOut !== null,
  ...(amountOut !== null ? { amountOut } : { reason: reason ?? "No route" }),
  usdgIn: "1000000000",
  buildable: router === "kyberswap" || router === "paraswap",
});
const size = (sizeUsd: number, quotes: RouterQuote[]): SizeQuotes => ({ sizeUsd, quotes, best: null, bestBuildable: null, premiumPct: null, impactPct: null });

test("routes: most tokens out first; unquoted venues after, the ones not asked last", () => {
  const sizes = [
    size(1000, [q("kyberswap", "100"), q("paraswap", "300"), q("openocean", null), q("lifi", "200"), q("relay", null, "Router busy"), q("0x", null, "Needs key"), q("uniswap-v3", null, "Not checked")]),
    size(10000, [q("kyberswap", "1000"), q("paraswap", "900"), q("openocean", "800"), q("lifi", null), q("relay", null), q("0x", null, "Needs key"), q("uniswap-v3", null, "Not checked")]),
  ];
  assert.deepEqual(rankRouters(sizes), ["paraswap", "lifi", "kyberswap", "openocean", "relay", "0x", "uniswap-v3"]);
  assert.deepEqual(rankRouters([]), []);
});

test("routes: equal amounts keep the venue order (KyberSwap, the route SaveEZ builds first, stays ahead)", () => {
  assert.deepEqual(rankRouters([size(1000, [q("kyberswap", "5"), q("relay", "5")])]), ["kyberswap", "relay"]);
});

test("rate: what one USDG buys, from the amounts", () => {
  // 1,000 USDG -> 2.822692429935586485 AAPL (the recorded Relay quote).
  assert.equal(rateLabel({ usdgIn: "1000000000", amountOut: "2822692429935586485" }, 18, "AAPL"), "1 USDG ≈ 0.00282269 AAPL");
  assert.equal(rateLabel({ usdgIn: "1000000000", amountOut: undefined }, 18, "AAPL"), null);
  assert.equal(rateLabel({ usdgIn: "0", amountOut: "1" }, 18, "AAPL"), null);
});

test("network cost and refresh wording", () => {
  assert.equal(fmtGasUsd(0.004), "<$0.01");
  assert.equal(fmtGasUsd(0.0254), "$0.03");
  assert.equal(fmtGasUsd(undefined), String.fromCharCode(0x2013));
  assert.equal(everyLabel(15_000), "every 15 seconds");
  assert.equal(everyLabel(60_000), "every minute");
  assert.equal(everyLabel(120_000), "every 2 minutes");
});
