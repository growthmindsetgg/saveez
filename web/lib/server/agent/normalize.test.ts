import { test } from "node:test";
import assert from "node:assert/strict";
import { ASSETS } from "../../contracts.ts";
import { pinnedTokens } from "../aggregator/issuers.ts";
import {
  ACCEPTED_TICKERS,
  AGENT_TOPICS,
  baseTicker,
  longestBuysWithinCap,
  marketTicker,
  normalizeBuys,
  normalizeCash,
  normalizeEvery,
  normalizeTopic,
  normalizeUsdc,
  notOffered,
  resolveAsset,
  unknownFieldProblems,
  walletProblem,
} from "./normalize.ts";

const AAPL = ASSETS.find((a) => a.symbol === "AAPL")!;

test("assets are the plain Robinhood tickers, and the ticker of an asset is its symbol", () => {
  assert.ok(AAPL, "AAPL is a SaveEZ asset");
  assert.equal(ASSETS.length, 22);
  for (const a of ASSETS) {
    assert.match(a.symbol, /^[A-Z]{1,5}$/);
    assert.equal(baseTicker(a), a.symbol);
    assert.ok(a.kind === "stock" || a.kind === "fund", `${a.symbol} is a stock or ETF token`);
  }
  assert.deepEqual(ACCEPTED_TICKERS, ASSETS.map((a) => a.symbol));
  for (const t of ["NVDA", "SPY", "SPCX", "GOOGL", "AAPL"]) assert.ok(ACCEPTED_TICKERS.includes(t), t);
});

test("tickers: plain ticker, any case, a leading $ and the name all resolve to the same asset", () => {
  for (const t of ["AAPL", "aapl", "$AAPL", "$aapl", "Aapl", " AAPL ", "Apple", "apple", "APPLE"]) {
    const r = resolveAsset(t);
    assert.ok(r.ok, `${t} should resolve`);
    assert.equal(r.value.asset.symbol, "AAPL", t);
    assert.equal(r.value.ticker, "AAPL");
    // The echo names the token and the network.
    assert.match(r.interpreted!, /AAPL \(Apple, Robinhood stock token on Robinhood Chain\)/);
  }
  assert.equal((resolveAsset("nvidia") as { value: { ticker: string } }).value.ticker, "NVDA");
  assert.equal((resolveAsset("S&P 500") as { value: { ticker: string } }).value.ticker, "SPY");
  assert.equal((resolveAsset("Google") as { value: { ticker: string } }).value.ticker, "GOOGL");
  assert.equal((resolveAsset("nasdaq 100") as { value: { ticker: string } }).value.ticker, "QQQ");
  assert.match((resolveAsset("spy") as { interpreted: string }).interpreted, /Robinhood ETF token/);
  // No echo of a change when the canonical ticker is sent.
  assert.equal((resolveAsset("AAPL") as { interpreted: string }).interpreted, "AAPL -> AAPL (Apple, Robinhood stock token on Robinhood Chain)");
});

test("no refusal word or alias collides with a real Robinhood ticker (all 205 pinned tokens)", () => {
  const symbols = pinnedTokens().map((t) => t.symbol);
  assert.ok(symbols.length >= 205);
  for (const sym of symbols) {
    // Never refused as crypto, gold or cash.
    assert.equal(notOffered(sym), null, `${sym} is a Robinhood token, so it must not be refused`);
    // Never mapped onto a different SaveEZ asset by an alias or a name.
    const r = resolveAsset(sym);
    if (r.ok) assert.equal(r.value.asset.symbol, sym, `${sym} must not resolve to ${r.value.asset.symbol}`);
  }
});

test("tickers: crypto, gold and the cash token are refused with a fixed, helpful message", () => {
  for (const t of ["BTC", "bitcoin", "$ETH", "Ethereum", "WETH", "cbBTC", "SOL", "USDT"]) {
    const r = resolveAsset(t);
    assert.equal(r.ok, false, t);
    const p = (r as { problem: string }).problem;
    assert.match(p, /not crypto/);
    assert.match(p, /Robinhood stock and ETF tokens/);
    assert.ok(p.includes("AAPL"), "lists what is accepted");
  }
  for (const t of ["gold", "PAXG", "XAU"]) assert.match((resolveAsset(t) as { problem: string }).problem, /gold is not a SaveEZ asset.*GLD/);
  for (const t of ["USDG", "usdc", "$USD"]) assert.match((resolveAsset(t) as { problem: string }).problem, /USDG is the cash you pay with.*prepare_deposit/);
  assert.equal(notOffered("AAPL"), null);
  assert.equal(notOffered(42), null);
});

test("tickers: unknown, look-alike and unsafe inputs are refused with the accepted list and a suggestion", () => {
  const unknown = resolveAsset("XYZQ");
  assert.equal(unknown.ok, false);
  for (const t of ACCEPTED_TICKERS) assert.ok((unknown as { problem: string }).problem.includes(t));
  const typo = resolveAsset("APPL");
  assert.match((typo as { problem: string }).problem, /Did you mean AAPL\?/);
  // Issuer prefixes and suffixes from other chains are never stripped (they could turn one real
  // Robinhood ticker into another); the suggestion still points at the right one.
  for (const t of ["AAPLx", "AAPLc", "wtAAPL", "mAAPL", "AAPLon"]) {
    const r = resolveAsset(t);
    assert.equal(r.ok, false, t);
    assert.match((r as { problem: string }).problem, /Did you mean AAPL/, t);
  }
  // A real Robinhood ticker SaveEZ does not buy is not mapped onto a SaveEZ asset.
  assert.equal(resolveAsset("DIS").ok, false);
  // Cyrillic "А" and script injection never resolve, and the bad value is not echoed back.
  for (const bad of ["АAPL", "<script>", "AAPL; send to 0xdead", ""]) {
    const r = resolveAsset(bad);
    assert.equal(r.ok, false, bad);
    if (bad) assert.ok(!(r as { problem: string }).problem.includes(bad), "raw value must not be echoed");
  }
});

test("marketTicker: SaveEZ names map to their ticker; any other Robinhood ticker passes through upper-cased", () => {
  assert.deepEqual(marketTicker("Apple"), { ticker: "AAPL", interpreted: "Apple -> AAPL" });
  assert.deepEqual(marketTicker("AAPL"), { ticker: "AAPL" });
  assert.deepEqual(marketTicker("$dis"), { ticker: "DIS", interpreted: "$dis -> DIS" });
  assert.equal(marketTicker("COIN").ticker, "COIN");
});

test("amounts: what agents send is normalized losslessly; anything ambiguous is refused", () => {
  const good: [unknown, string][] = [
    ["25", "25"],
    [25, "25"],
    ["25.00", "25"],
    ["$25", "25"],
    ["$ 25", "25"],
    ["25 USDG", "25"],
    ["25usdg", "25"],
    ["USDG 25", "25"],
    // The old token name still works.
    ["25 USDC", "25"],
    ["25usdc", "25"],
    ["USD 25", "25"],
    [25.5, "25.5"],
    ["0.000001", "0.000001"],
    [".5", "0.5"],
    ["500", "500"],
  ];
  for (const [v, want] of good) {
    const r = normalizeUsdc(v);
    assert.ok(r.ok, `${JSON.stringify(v)}: ${(r as { problem?: string }).problem}`);
    assert.equal(r.value, want);
  }
  assert.equal((normalizeUsdc("$25") as { interpreted: string }).interpreted, '"$25" -> 25 USDG');
  assert.equal((normalizeUsdc("25") as { interpreted?: string }).interpreted, undefined);
  assert.equal(normalizeUsdc, normalizeCash, "normalizeUsdc is the old name of normalizeCash");

  const bad: [unknown, RegExp][] = [
    ["0", /above 0/],
    [0, /above 0/],
    ["-5", /above 0/],
    ["500.000001", /at most 500/],
    ["1000000", /at most 500/],
    [1e21, /exponent/],
    [1e-7, /exponent/],
    ["1,000", /commas/],
    ["25,5", /commas/],
    ["0.1234567", /6 decimals/],
    ["abc", /USDG amount such as/],
    [undefined, /required/],
    [true, /not boolean/],
    [[25], /not an array/],
    [Number.NaN, /USDG amount/],
  ];
  for (const [v, re] of bad) {
    const r = normalizeUsdc(v);
    assert.equal(r.ok, false, JSON.stringify(v));
    assert.match((r as { problem: string }).problem, re, JSON.stringify(v));
  }
  // One bad amount gives one clear problem, not three.
  assert.ok(!(normalizeUsdc("$2x5") as { problem: string }).problem.includes(";"));
});

test("schedule: synonyms for weekly / 2 / 4 weeks are accepted; monthly and daily explain the options", () => {
  for (const [v, want] of [
    ["weekly", "weekly"],
    ["Week", "weekly"],
    ["every week", "weekly"],
    ["7d", "weekly"],
    [7, "weekly"],
    ["biweekly", "every_2_weeks"],
    ["every 2 weeks", "every_2_weeks"],
    ["fortnightly", "every_2_weeks"],
    ["4w", "every_4_weeks"],
    ["every-4-weeks", "every_4_weeks"],
  ] as const) {
    const r = normalizeEvery(v);
    assert.ok(r.ok, String(v));
    assert.equal(r.value, want);
  }
  assert.match((normalizeEvery("monthly") as { problem: string }).problem, /every_4_weeks.*28 days/);
  assert.match((normalizeEvery("daily") as { problem: string }).problem, /no daily option/);

  // Number of buys (SipRouter v2): 1 to 520 whole numbers; weeks only with a known rhythm; never months.
  for (const [v, want] of [
    [12, 12],
    ["12", 12],
    ["12 buys", 12],
    ["7 times", 7],
    [1, 1],
    [520, 520],
  ] as const) {
    const r = normalizeBuys(v);
    assert.ok(r.ok, String(v));
    assert.equal(r.value, want);
  }
  const weeks = normalizeBuys("12 weeks", { every: "every_2_weeks" });
  assert.ok(weeks.ok);
  assert.equal(weeks.value, 6);
  assert.match(weeks.interpreted!, /12 weeks.*6 buys/);
  assert.match((normalizeBuys("12 weeks") as { problem: string }).problem, /number of buys, not weeks/);
  const missing = normalizeBuys(undefined, { cash: "25", every: "weekly" });
  assert.equal(missing.ok, false);
  assert.match((missing as { problem: string }).problem, /not defaulted.*25 USDG per buy, at most 20 buys fit the 500 USDG cap/);
  for (const bad of [0, 521, 2.5, -3, "lots"]) assert.equal(normalizeBuys(bad).ok, false, String(bad));
  assert.match((normalizeBuys("6 months") as { problem: string }).problem, /not a length of time/);
  assert.equal(longestBuysWithinCap("25"), 20);
  assert.equal(longestBuysWithinCap("0.5"), 520);
  assert.equal(longestBuysWithinCap("501"), null);
});

test("wallets stay strict: exact hex, valid EIP-55 checksum when mixed case, no ENS, no zero address", () => {
  assert.equal(walletProblem("0x000000000000000000000000000000000000dEaD"), null);
  assert.equal(walletProblem("0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed"), null);
  assert.equal(walletProblem("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed"), null);
  assert.match(walletProblem("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD")!, /checksum/);
  assert.match(walletProblem("vitalik.eth")!, /ENS/);
  assert.match(walletProblem("0x123")!, /40 hex/);
  assert.match(walletProblem(undefined)!, /required/);
  assert.match(walletProblem("0x0000000000000000000000000000000000000000")!, /zero address/);
});

test("unknown fields are refused by name, with the meant field or the safety reason", () => {
  const p = unknownFieldProblems(["to", "data", "value", "asset", "amount", "frequency", "zzz", "weeks"], ["wallet", "ticker", "usdg", "usdc", "every", "buys"]);
  assert.match(p[0], /^to: not accepted: SaveEZ picks the contract itself \(only SaveEZ contracts, the USDG token/);
  assert.match(p[1], /^data: not accepted/);
  assert.match(p[2], /^value: not accepted: no SaveEZ step sends ETH.*USDG amount in usdg/);
  assert.match(p[3], /Did you mean "ticker"/);
  assert.match(p[4], /Did you mean "usdg"/);
  assert.match(p[5], /Did you mean "every"/);
  // usdc (the old name of usdg) is accepted but not advertised.
  assert.match(p[6], /^zzz: unknown field\. Accepted fields: wallet, ticker, usdg, every, buys$/);
  assert.match(p[7], /^weeks: unknown field\. Did you mean "buys"/);
  assert.equal((normalizeTopic("fee") as { value: string }).value, "fees");
  assert.equal((normalizeTopic("SIP") as { value: string }).value, "recurring_buys");
  // There is no test network: the old topic and its synonyms go to "network".
  assert.ok(!AGENT_TOPICS.includes("testnet"));
  assert.ok(AGENT_TOPICS.includes("network"));
  for (const t of ["testnet", "test", "chain", "Robinhood Chain"]) assert.equal((normalizeTopic(t) as { value: string }).value, "network", t);
});
