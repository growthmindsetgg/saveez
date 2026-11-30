import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_TIMEFRAME, NO_PUBLIC_CHART, TIMEFRAMES, TV_EMBED_ORIGIN, TV_SYMBOLS, timeframe, tvEmbedUrl, tvSymbol } from "./charts.ts";
import d from "./deployments/robinhood.json" with { type: "json" };

test("every deployed asset has a real market symbol to chart", () => {
  for (const s of d.assetSymbols as string[]) assert.ok(TV_SYMBOLS[s] || NO_PUBLIC_CHART.has(s), `no chart symbol for ${s}`);
  assert.equal(tvSymbol("AAPL"), "NASDAQ:AAPL");
  assert.equal(tvSymbol("SPY"), "AMEX:SPY");
  assert.equal(tvSymbol("unknown"), undefined);
});

test("the owner's timeframes, in order, each with a candle size and a window", () => {
  assert.deepEqual(
    TIMEFRAMES.map((t) => t.label),
    ["1m", "5m", "1H", "1D", "1W", "1M", "1Y", "5Y"],
  );
  for (const t of TIMEFRAMES) assert.ok(t.interval);
  assert.deepEqual(TIMEFRAMES.filter((t) => t.range).map((t) => t.label), ["1Y", "5Y"]);
  assert.equal(new Set(TIMEFRAMES.map((t) => t.id)).size, TIMEFRAMES.length);
  assert.equal(timeframe(DEFAULT_TIMEFRAME).label, "1D");
  assert.equal(timeframe("nope").label, "1D");
});

test("charts load as TradingView's hosted page in a frame, built only from known symbols and timeframes (audit W-06)", () => {
  const u = new URL(tvEmbedUrl({ symbol: "NASDAQ:AAPL", timeframeId: "1y", style: "candles" })!);
  assert.equal(u.origin, TV_EMBED_ORIGIN);
  assert.equal(u.searchParams.get("symbol"), "NASDAQ:AAPL");
  assert.equal(u.searchParams.get("interval"), "D");
  assert.equal(u.searchParams.get("range"), "12M");
  assert.equal(u.searchParams.get("style"), "1");
  assert.equal(new URL(tvEmbedUrl({ symbol: "NYSE:CRCL", timeframeId: "1h", style: "area" })!).searchParams.get("interval"), "60");
  assert.equal(tvEmbedUrl({ symbol: "javascript:alert(1)", timeframeId: "1d", style: "area" }), null, "unknown symbols are refused");
});
