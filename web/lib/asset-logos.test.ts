import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tokens from "./server/aggregator/robinhood-tokens.json" with { type: "json" };
import { LOGO_FILES, logoSrc } from "./asset-logos.ts";
import { TESTNET_TICKERS } from "./contracts.ts";

const DIR = fileURLToPath(new URL("../public/logos/", import.meta.url));
const TICKERS = new Set((tokens.tokens as { symbol: string }[]).map((t) => t.symbol));
/** The 22 vault assets (tier sip or borrow). */
const VAULT = (tokens.tokens as { symbol: string; tier: string }[]).filter((t) => t.tier === "sip" || t.tier === "borrow").map((t) => t.symbol);

test("every logo in the manifest is a file in public/logos, small, and keyed on a real Robinhood ticker", () => {
  for (const [ticker, ext] of Object.entries(LOGO_FILES)) {
    assert.ok(TICKERS.has(ticker), `${ticker} is not a Robinhood ticker`);
    const file = `${DIR}${ticker}.${ext}`;
    const size = statSync(file).size;
    assert.ok(size > 100 && size <= 8 * 1024, `${ticker}.${ext} is ${size} bytes`);
    assert.equal(logoSrc(ticker), `/logos/${ticker}.${ext}`);
  }
});

test("every file in public/logos is in the manifest (no orphans) and SOURCES.md lists every ticker", () => {
  const sources = readFileSync(`${DIR}SOURCES.md`, "utf8");
  for (const f of readdirSync(DIR)) {
    if (f === "SOURCES.md") continue;
    const m = /^([A-Z]+)\.(svg|png)$/.exec(f);
    assert.ok(m, `unexpected file ${f}`);
    assert.equal(LOGO_FILES[m[1]], m[2], `${f} is not in LOGO_FILES`);
  }
  for (const t of TICKERS) assert.match(sources, new RegExp(`^\\| ${t} \\|`, "m"), `${t} missing from SOURCES.md`);
});

test("SVG logos are a single allowlisted path: no scripts, styles, links or foreign content", () => {
  const SAFE = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="[-0-9. ]+"><path fill="#[0-9A-F]{6}" d="[MmZzLlHhVvCcSsQqTtAa0-9eE.,\s+-]+"\/><\/svg>$/;
  for (const [ticker, ext] of Object.entries(LOGO_FILES)) {
    if (ext !== "svg") continue;
    assert.match(readFileSync(`${DIR}${ticker}.svg`, "utf8"), SAFE, ticker);
  }
});

test("PNG logos are real 96 by 96 PNGs", () => {
  for (const [ticker, ext] of Object.entries(LOGO_FILES)) {
    if (ext !== "png") continue;
    const b = readFileSync(`${DIR}${ticker}.png`);
    assert.equal(b.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${ticker} signature`);
    assert.equal(b.readUInt32BE(16), 96, `${ticker} width`);
    assert.equal(b.readUInt32BE(20), 96, `${ticker} height`);
  }
});

test("all 22 vault assets and all testnet tokens have a real logo", () => {
  assert.equal(VAULT.length, 22);
  for (const t of [...VAULT, ...TESTNET_TICKERS]) assert.ok(logoSrc(t), `${t} has no logo`);
});

test("tickers without a logo (and empty keys) fall back", () => {
  assert.equal(logoSrc(undefined), undefined);
  assert.equal(logoSrc(""), undefined);
  assert.equal(logoSrc("USDG"), undefined);
  assert.equal(logoSrc("tAAPL"), undefined, "callers pass the real ticker (asset.icon), not the test symbol");
});
