import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import deployment from "../../deployments/robinhood.json" with { type: "json" };
import { NotResearchableError, cutSeries, gatherAsset, gatherRun } from "./gather.ts";
import { redactUrl, type DataDeps } from "./deps.ts";
import { barPeriodEnd } from "./prices.ts";
import { fetchOnchainHistory } from "./onchain.ts";
import { rpcKey, type Fixture } from "./record-fixtures.ts";
import { RECORDED_SETUP } from "./fixtures/recorded-onchain-setup.ts";
import type { Fact, MarketResearchInput, PriceSeries } from "../types.ts";

/**
 * Replays recorded responses (see fixtures/*.json `recordedAt`, `note` and record-fixtures.ts).
 * The fake fetch answers HTTP 404 for any URL that was not recorded, so these tests never reach
 * the network and a missing response shows up as a "no reading" problem, as in production.
 */
const dir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const load = (id: string): Fixture => JSON.parse(readFileSync(join(dir, `${id}.json`), "utf8"));

function replayDeps(fx: Fixture, env: Record<string, string>, asset?: string): Partial<DataDeps> {
  // Recorded JSON-RPC answers are replayed in order per call; the last one repeats.
  const rpc = asset ? fx.rpcByAsset?.[asset] : fx.rpc;
  const used = new Map<string, number>();
  const answer = (key: string) => {
    const list = rpc?.[key];
    if (!list?.length) return { error: { code: -32000, message: "not recorded" } };
    const i = used.get(key) ?? 0;
    used.set(key, i + 1);
    return list[Math.min(i, list.length - 1)];
  };
  return {
    fetch: async (url, init) => {
      if (init?.method === "POST") {
        // JSON-RPC: answer each call of the batch from the recorded answers; anything else is an error answer.
        if (!rpc) return { ok: false, status: 404, text: async () => "not recorded" };
        const reqs = JSON.parse(init.body ?? "[]") as { id: number; method: string; params: unknown[] }[];
        const body = reqs.map((q) => ({ jsonrpc: "2.0", id: q.id, ...answer(rpcKey(q.method, q.params)) }));
        return { ok: true, status: 200, text: async () => JSON.stringify(body) };
      }
      const hit = fx.responses[redactUrl(url)];
      if (!hit) return { ok: false, status: 404, text: async () => "not recorded" };
      return { ok: hit.status >= 200 && hit.status < 300, status: hit.status, text: async () => hit.body };
    },
    env,
    now: () => new Date(fx.recordedAt),
    sleep: async () => {},
  };
}

const EMPTY_MARKET = (date: string): MarketResearchInput => ({ date, facts: [], calendar: [], problems: [] });

function checkFacts(facts: Fact[]): Map<string, Fact> {
  const ids = facts.map((f) => f.id);
  assert.equal(new Set(ids).size, ids.length, `fact ids are unique: ${ids.filter((x, i) => ids.indexOf(x) !== i).join(", ")}`);
  for (const f of facts) {
    assert.ok(f.source.name.length > 0, `${f.id} has a source`);
    assert.ok(Number.isFinite(Date.parse(f.asOf)), `${f.id} has a time`);
    if (typeof f.value === "number") assert.ok(Number.isFinite(f.value), `${f.id} is a finite number`);
    if (f.quote !== undefined) assert.ok(f.quote.split(/\s+/).length <= 25, `${f.id} quote <= 25 words`);
    // Our own wording has no em dashes; headlines are copied from their source as published.
    if (f.kind !== "news" && f.kind !== "filing" && f.kind !== "calendar") for (const s of [f.label, String(f.value), f.source.name]) assert.ok(!s.includes(String.fromCharCode(0x2014)), `${f.id} has no em dash`);
  }
  return new Map(facts.map((f) => [f.id, f]));
}


test("a whole run from recorded responses: market input, every research asset, sources and times on every fact", async () => {
  const fx = load("run");
  const date = fx.recordedAt.slice(0, 10);
  const run = await gatherRun(date, replayDeps(fx, {}), { onchainBackfill: { note: "", generatedAt: "", assets: {} } });
  assert.deepEqual(run.refused, []);
  assert.deepEqual(run.assets.map((a) => a.assetId).sort(), ["AAPL", "GOOGL", "NVDA", "SPY"]);

  // Market: FRED macro, the official week ahead, market headlines.
  const m = checkFacts(run.market.facts);
  for (const id of ["macro.dgs2", "macro.dgs10", "macro.dfii10", "macro.dtwexbgs", "macro.vixcls", "macro.dff", "macro.fedTarget", "macro.curve2s10s", "macro.sp500.trend", "macro.payems.chg", "macro.unrate"]) {
    assert.ok(m.has(id), `market has ${id}`);
  }
  // CPI for October 2025 was never published (FRED shows "."), so year over year can be a no-reading line.
  for (const s of ["cpiaucsl", "cpilfesl"]) assert.ok(m.has(`macro.${s}.yoy`) || run.market.problems.some((p) => p.includes(`FRED ${s.toUpperCase()}`)), s);
  assert.ok(!m.has("macro.sp500"), "the S&P 500 level is never published (owner forbids reproduction)");
  // S&P 500 and VIX facts stay internal until RESEARCH_SHOW_SP_VIX is set.
  for (const [id, f] of m) if (id.startsWith("macro.vixcls") || id.startsWith("macro.sp500")) assert.equal(f.display, false, id);
  assert.equal(m.get("macro.dgs10")!.display, undefined);
  assert.ok(run.market.calendar.length > 0);
  for (const e of run.market.calendar) {
    assert.ok(e.date >= date, "week ahead starts at the run date");
    assert.ok(m.has(e.id), `calendar event ${e.id} is also a fact`);
  }
  assert.ok(!run.market.calendar.some((e) => /Bitcoin and Ether options/.test(e.name)), "no crypto events without a crypto asset");
  assert.ok(run.market.problems.some((p) => /Fed funds expectations/.test(p)));

  for (const a of run.assets) {
    const f = checkFacts(a.facts);
    // The recorded responses hold no Robinhood Chain answers and the backfill is empty: the head block
    // fails twice (one retry) and is reported, and no price, bar, pool or loan price is made up.
    assert.ok(a.problems.some((p) => /latest Robinhood Chain block not read after a retry \(Robinhood Chain RPC answered HTTP 404\); no backfill either, no reading/.test(p)), a.problems.join(" | "));
    assert.equal(a.series["1d"], undefined, `${a.assetId}: no bars without the chain`);
    assert.ok(!f.has("px.last") && !f.has("px.pool.last") && !f.has("px.pool.premium") && !f.has("px.loan"), a.assetId);
    assert.ok(f.has("macro.dgs10"), `${a.assetId}: the asset input carries the macro facts that matter for it`);
    assert.ok(a.calendar.every((e) => e.assetIds.length === 0 || e.assetIds.includes(a.assetId)));
    assert.ok(!a.problems.some((p) => /funding rate/.test(p)), `${a.assetId}: crypto flows are off`);
  }
  const nvda = run.assets.find((a) => a.assetId === "NVDA")!;
  const news = nvda.facts.filter((f) => f.kind === "news");
  assert.ok(news.some((f) => f.tags?.includes("reputable-outlet")), "NVIDIA has outlet headlines");
  assert.ok(news.some((f) => f.tags?.includes("export-controls")), "export controls are tagged in code");
  assert.ok(nvda.problems.some((p) => /earnings dates: no official machine-readable source/.test(p)));
});

test("Apple newsroom and SEC EDGAR from recorded responses", async () => {
  const fx = load("mAAPL");
  const date = fx.recordedAt.slice(0, 10);
  const input = await gatherAsset("AAPL", date, replayDeps(fx, { SEC_USER_AGENT: "Test Runner test@example.invalid" }), { market: EMPTY_MARKET(date), onchainBackfill: { note: "", generatedAt: "", assets: {} } });
  for (const p of input.problems) assert.doesNotMatch(p, /SEC EDGAR failed|Newsroom feed failed/, p);
  assert.equal(input.marketOpenToday, true); // 2026-11-19 is a Thursday
  const facts = checkFacts(input.facts);
  for (const id of ["news.0", "filing.0", "filing.1"]) assert.ok(facts.has(id), `missing ${id}`);
  const press = [...facts.values()].find((f) => f.source.name === "Apple Newsroom")!;
  assert.ok(press.tags?.includes("press-release"));
  assert.ok(press.source.url!.startsWith("https://www.apple.com/newsroom/"));
  assert.equal(facts.get("filing.0")!.source.name, "SEC EDGAR");
  assert.ok([...facts.values()].some((f) => f.id.startsWith("filing.") && f.value === "10-K"));
  assert.ok(input.problems.some((p) => /only company press releases/.test(p)), "press releases alone are flagged as one side");
});

test("on-chain run-time tail: rounds and pool swaps after a days-old backfill, within the time budget", async () => {
  const fx = load("onchain");
  const bf = fx.backfill!;
  for (const id of ["mAAPL", "mNVDA", "mSPX"]) {
    const deps = { ...replayDeps(fx, {}, id), now: () => new Date(fx.recordedAt) } as DataDeps;
    const h = await fetchOnchainHistory(id, deps, bf, RECORDED_SETUP);
    assert.ok(h.daily && h.daily.length > 20, `${id}: ${h.problems.join(" | ")}`);
    assert.ok(h.requests <= 10, `${id}: ${h.requests} requests`);
    assert.ok(!h.problems.some((p) => /not read|budget/.test(p) && !/pool volume after/.test(p)), `${id}: ${h.problems.join(" | ")}`);
    if (id === "mSPX") {
      // 7 days of pool logs after the backfill: about 61 ranges of 50,000 blocks in batches of 10.
      const ranges = Object.keys(fx.rpcByAsset![id]).filter((k) => k.startsWith("eth_getLogs")).length;
      assert.ok(ranges > 50, `${ranges} getLogs ranges replayed`);
      const lastBf = Math.max(...bf.assets.mSPX.pool!.hours.map((r) => r[0]!));
      assert.ok(Date.parse(h.daily!.at(-1)!.t) > lastBf * 1000, "bars continue after the backfill");
    } else {
      const lastBfRound = bf.assets[id].feed!.lastRound["2"];
      const m = h.source!.name.match(/rounds 1\.1 to 2\.(\d+)/);
      assert.ok(m && Number(m[1]) > lastBfRound, `${id}: rounds after 2.${lastBfRound} were read (${h.source!.name.slice(0, 120)})`);
    }
  }
});

test("assets that are not researchable are refused", async () => {
  const off: Partial<DataDeps> = { fetch: async () => ({ ok: false, status: 503, text: async () => "" }), env: {}, now: () => new Date("2026-11-19T15:00:00Z"), sleep: async () => {} };
  for (const id of ["MSFT", "SPCX", "mAAPL", "cbBTC", "XYZ"]) await assert.rejects(gatherAsset(id, "2026-11-19", off), NotResearchableError, id);
  const noMarket = { ...(deployment as Record<string, unknown>), AAPLMarketId: `0x${"0".repeat(64)}`, AAPLLltv: 0 };
  await assert.rejects(gatherAsset("AAPL", "2026-11-19", off, { deployment: noMarket }), /no usable lending market/);
});

test("holidays and failing sources: closed market, no prices, problems say why", async () => {
  const off: Partial<DataDeps> = { fetch: async () => ({ ok: false, status: 503, text: async () => "" }), env: {}, now: () => new Date("2026-11-26T15:00:00Z"), sleep: async () => {} };
  const input = await gatherAsset("SPY", "2026-11-26", off, { market: EMPTY_MARKET("2026-11-26") });
  assert.equal(input.marketOpenToday, false);
  const facts = checkFacts(input.facts);
  assert.equal(facts.get("cal.holiday")!.value, "Thanksgiving Day");
  assert.equal(facts.get("cal.lastTradingDay")!.value, "2026-11-25");
  // Chain down and the backfill empty: no current price and no bars are made up.
  assert.ok(input.problems.some((p) => /latest Robinhood Chain block not read after a retry/.test(p)), input.problems.join(" | "));
  assert.ok(!facts.has("px.last") && !facts.has("px.loan") && !facts.has("px.pool.last"));
  assert.ok(input.problems.some((p) => /GDELT\) failed, no reading/.test(p)));
});

test("no look-ahead: bars after the run date and bars still forming are cut, weekly and monthly bars rebuilt", () => {
  const day = (iso: string, c: number) => ({ t: `${iso}T00:00:00.000Z`, o: c, h: c, l: c, c });
  const mk = (interval: PriceSeries["interval"], bars: ReturnType<typeof day>[]): PriceSeries => ({ assetId: "mcbBTC", interval, bars, source: { name: "test" }, fetchedAt: "2026-12-02T00:00:00Z" });
  const daily = [day("2026-10-30", 1), day("2026-11-18", 2), day("2026-11-22", 3), day("2026-11-23", 4), day("2026-12-01", 9)];
  const all = { "1d": mk("1d", daily), "1w": mk("1w", []), "1mo": mk("1mo", []) };
  // Run on Monday 2026-11-23 at 12:00 UTC: Monday's bar, the week so far and November are not closed.
  const cut = cutSeries(all, "2026-11-23", true, new Date("2026-11-23T12:00:00Z"));
  assert.deepEqual(cut["1d"]!.bars.map((b) => b.c), [1, 2, 3]);
  assert.deepEqual(cut["1w"]!.bars.map((b) => [b.t.slice(0, 10), b.c]), [["2026-10-30", 1], ["2026-11-18", 3]]);
  assert.deepEqual(cut["1mo"]!.bars.map((b) => b.c), [1]);
  // A backfill (no clock, or a clock long after the run date) is cut at 12:00 UTC on the run date,
  // like the live run: Monday's bar is still forming then, even though it has closed by now.
  for (const late of [cutSeries(all, "2026-11-23", true), cutSeries(all, "2026-11-23", true, new Date("2026-12-02T00:00:00Z"))]) {
    assert.deepEqual(late["1d"]!.bars.map((b) => b.c), [1, 2, 3]);
    assert.deepEqual(late["1w"]!.bars.map((b) => b.c), [1, 3]);
  }
  // Stocks: Monday's NYSE session closes at 21:00 UTC, after the 12:00 cut, so a backfill never sees it.
  const stock = (d: string, c: number) => ({ t: `${d}T14:30:00.000Z`, o: c, h: c, l: c, c });
  const s = cutSeries({ "1d": { ...mk("1d", []), bars: [stock("2026-11-20", 1), stock("2026-11-23", 2)] } }, "2026-11-23", false, new Date("2026-12-02T00:00:00Z"));
  assert.deepEqual(s["1d"]!.bars.map((b) => b.c), [1]);
});

test("cutAt: a 22:30 UTC run includes the day's closed NYSE bar and crypto hours up to 22:00; a 12:00 run does not; early close", () => {
  const src = { name: "test" };
  const mk = (interval: PriceSeries["interval"], bars: { t: string; o: number; h: number; l: number; c: number }[]): PriceSeries => ({ assetId: "x", interval, bars, source: src, fetchedAt: "2026-12-02T00:00:00Z" });
  const bar = (t: string, c: number) => ({ t, o: c, h: c, l: c, c });
  const late = new Date("2026-12-02T00:00:00Z");
  // Crypto, Tuesday 2026-11-24: hourly bars 00:00 to 23:00 (close = the hour), daily bars for the 23rd and 24th.
  const hours = Array.from({ length: 24 }, (_, h) => bar(`2026-11-24T${String(h).padStart(2, "0")}:00:00.000Z`, h));
  const crypto = { "1h": mk("1h", hours), "1d": mk("1d", [bar("2026-11-23T00:00:00.000Z", 23), bar("2026-11-24T00:00:00.000Z", 24)]) };
  const evening = cutSeries(crypto, "2026-11-24", true, new Date("2026-11-24T22:31:00Z"), "2026-11-24T22:30:00Z");
  assert.equal(evening["1h"]!.bars.at(-1)!.t, "2026-11-24T21:00:00.000Z", "the 21:00 hour closed at 22:00 and is in");
  assert.equal(evening["1d"]!.bars.at(-1)!.c, 23, "the UTC day of the 24th is still open at 22:30");
  const noon = cutSeries(crypto, "2026-11-24", true, late);
  assert.equal(noon["1h"]!.bars.at(-1)!.t, "2026-11-24T11:00:00.000Z");
  assert.equal(noon["1d"]!.bars.at(-1)!.c, 23);
  // Capped at the end of the run date: a cut on the next morning never takes the 24th's UTC day or later hours.
  const nextDay = cutSeries(crypto, "2026-11-24", true, late, "2026-11-25T05:00:00Z");
  assert.equal(nextDay["1d"]!.bars.at(-1)!.c, 23);
  assert.equal(nextDay["1h"]!.bars.at(-1)!.t, "2026-11-24T22:00:00.000Z");
  // A cut time that is not a time falls back to 12:00 instead of dropping every bar.
  assert.deepEqual(cutSeries(crypto, "2026-11-24", true, late, "tonight"), noon);

  // Stocks: Tuesday's NYSE session closes at 21:00 UTC (16:00 New York, winter time).
  const stock = { "1d": mk("1d", [bar("2026-11-23T14:30:00.000Z", 1), bar("2026-11-24T14:30:00.000Z", 2)]) };
  assert.equal(cutSeries(stock, "2026-11-24", false, late, "2026-11-24T22:30:00Z")["1d"]!.bars.at(-1)!.c, 2, "22:30 run: today's close is in");
  assert.equal(cutSeries(stock, "2026-11-24", false, late, "2026-11-24T20:59:00Z")["1d"]!.bars.at(-1)!.c, 1, "before the close");
  assert.equal(cutSeries(stock, "2026-11-24", false, late)["1d"]!.bars.at(-1)!.c, 1, "default 12:00 run: previous close");
  assert.equal(cutSeries(stock, "2026-11-24", false, new Date("2026-11-24T20:00:00Z"), "2026-11-24T22:30:00Z")["1d"]!.bars.at(-1)!.c, 1, "never later than now");
  // Early close: Friday 2026-11-27 closes at 13:00 New York, 18:00 UTC.
  const friday = { "1d": mk("1d", [bar("2026-11-25T14:30:00.000Z", 1), bar("2026-11-27T14:30:00.000Z", 2)]) };
  assert.equal(cutSeries(friday, "2026-11-27", false, late, "2026-11-27T18:00:00Z")["1d"]!.bars.at(-1)!.c, 2);
  assert.equal(cutSeries(friday, "2026-11-27", false, late, "2026-11-27T17:59:00Z")["1d"]!.bars.at(-1)!.c, 1);
  assert.equal(cutSeries(friday, "2026-11-27", false, late)["1d"]!.bars.at(-1)!.c, 1);
});

test("deSPXA: a partial pool read that also loses the block time keeps the backfill's coverage instead of dropping the series", async () => {
  // Fixture: the recorded mSPX answers (fixtures/onchain.json) with the first batch of 10
  // eth_getLogs ranges answered with no swaps and every later range unrecorded (an error answer),
  // so the tail read stops after the first batch. The block lookup for its last block is not
  // recorded either, so the block time fails too.
  const fx = load("onchain");
  const bf = fx.backfill!;
  const answers = fx.rpcByAsset!.mSPX;
  const logKeys = Object.keys(answers).filter((k) => k.startsWith("eth_getLogs"));
  const partial = (keepSwaps: boolean): Fixture => {
    const rpc: NonNullable<Fixture["rpc"]> = {};
    for (const [k, v] of Object.entries(answers)) {
      if (!k.startsWith("eth_getLogs")) rpc[k] = v;
      else if (logKeys.indexOf(k) < 10) rpc[k] = keepSwaps ? v : [{ result: [] }];
    }
    return { ...fx, rpcByAsset: { mSPX: rpc } };
  };
  const deps = (f: Fixture) => ({ ...replayDeps(f, {}, "mSPX"), now: () => new Date(fx.recordedAt) }) as DataDeps;
  const bfEnd = bf.assets.mSPX.pool!.toTime * 1000;

  const none = await fetchOnchainHistory("mSPX", deps(partial(false)), bf, RECORDED_SETUP);
  const why = none.problems.join(" | ");
  assert.ok(none.daily && none.daily.length >= 20, `series kept: ${why}`);
  assert.ok(none.problems.some((p) => /pool swaps after block \d+ not read/.test(p)), why);
  assert.ok(none.problems.some((p) => /time of block \d+ not read; pool coverage ends at the backfill's end/.test(p)), why);
  assert.ok(!none.problems.some((p) => /no on-chain daily bars/.test(p)), why);
  assert.ok(none.daily!.every((b) => barPeriodEnd(b.t, "1d", false) <= bfEnd), "no bar after the backfill's coverage");

  // With swaps in the batch that was read, coverage reaches the newest swap read, never less than the backfill.
  const some = await fetchOnchainHistory("mSPX", deps(partial(true)), bf, RECORDED_SETUP);
  assert.ok(some.problems.some((p) => /time of block \d+ not read; pool coverage ends at the last swap read/.test(p)), some.problems.join(" | "));
  assert.ok(some.daily!.length >= none.daily!.length);
  assert.ok(some.daily!.at(-1)!.t >= none.daily!.at(-1)!.t);
});
