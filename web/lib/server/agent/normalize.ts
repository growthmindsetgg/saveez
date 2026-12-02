import { isAddress } from "viem";
import { BUY_PRESETS, MAX_PLAN_BUYS, buysFor, validBuyCount } from "../../actions.ts";
import { CARD_CAP_USDC } from "../../chat/intent.ts";
import { EXPLAIN_TOPICS } from "../../chat/tools.ts";
import { ASSETS, type Asset } from "../../contracts.ts";
import { CASH_SYMBOL, NETWORK_INFO } from "./env.ts";

/**
 * Input normalization for the agent tools. Agents send what people say ("AAPL", "aapl", "$AAPL",
 * "Apple", 25, "$25", "25.00 USDG", "biweekly"), so each value is turned into the one canonical form
 * the strict schemas and the shared transaction builder accept, and every change is echoed back in
 * `interpreted`. Only lossless changes are made: no rounding, no guessing a duration, no "monthly"
 * mapped to 4 weeks, no months turned into buys, no comma guessing. Safety-relevant values stay
 * strict: a wallet address must be exact (EIP-55 checksum when mixed case), the per-request cap is
 * never relaxed, and unknown fields (to, data, value, recipient, ...) are refused by name.
 *
 * Tickers are plain Robinhood symbols (AAPL, NVDA, SPY), matched exactly (any case, a leading "$",
 * or the name); no issuer prefix or suffix is stripped, because with 205 real tickers on the chain
 * that could only turn one real ticker into another. Crypto, gold and the cash token itself are
 * refused with a fixed explanation: SaveEZ buys Robinhood stock and ETF tokens only.
 *
 * Problems are written for the agent: what is wrong, what is accepted. They never echo a raw value
 * that failed validation (only lengths or types), so an injected instruction is not reflected back.
 */

/** Most cash (USDG) one agent request may use; a SIP counts the whole plan. */
export const MAX_CASH = CARD_CAP_USDC;
/** @deprecated Same as MAX_CASH (the cash token is USDG). Kept so older imports compile. */
export const MAX_USDC = MAX_CASH;
export const EVERY_VALUES = ["weekly", "every_2_weeks", "every_4_weeks"] as const;
export type Every = (typeof EVERY_VALUES)[number];
export const EVERY_DAYS: Record<Every, number> = { weekly: 7, every_2_weeks: 14, every_4_weeks: 28 };
/** Example plan lengths in buys (the Invest page presets); any whole number from 1 to MAX_PLAN_BUYS is accepted. */
export const BUY_EXAMPLES = BUY_PRESETS;
export { MAX_PLAN_BUYS };
export const WALLET_PLACEHOLDER = "0xYOUR_WALLET_ADDRESS";

export type Ok<T> = { ok: true; value: T; interpreted?: string };
export type Bad = { ok: false; problem: string };
export type Norm<T> = Ok<T> | Bad;
const bad = (problem: string): Bad => ({ ok: false, problem });

/**
 * Looks `key` up in a plain-object map only when the map itself has it. Plain `MAP[key]` with user
 * input finds "constructor", "toString" or "__proto__" on Object.prototype (audit A-10).
 */
export function own<V>(map: Readonly<Record<string, V>>, key: string): V | undefined {
  return Object.hasOwn(map, key) ? map[key] : undefined;
}

// ---- Assets and tickers ---------------------------------------------------------------------------

/** The ticker of an asset: its plain Robinhood symbol (AAPL, NVDA, SPY). */
export function baseTicker(a: Asset): string {
  // Testnet test tokens keep their lower-case "t" prefix ("tAAPL"), so they never read as the real stock.
  return a.mock ? a.symbol : a.symbol.toUpperCase();
}

/** Extra names people use, keyed by ticker. Only used when exactly one asset matches. */
const EXTRA_ALIASES: Record<string, string[]> = {
  GOOGL: ["GOOG", "GOOGLE", "ALPHABET"],
  META: ["FACEBOOK", "FB"],
  MSTR: ["MICROSTRATEGY", "STRATEGY"],
  SPY: ["SP500", "SANDP500", "SPX", "SPDR"],
  QQQ: ["NASDAQ", "NASDAQ100", "NDX"],
  SGOV: ["TREASURIES", "TBILLS", "TREASURY"],
  SLV: ["SILVER"],
  USO: ["OIL", "CRUDE"],
  SPCX: ["SPACEX"],
  NVDA: ["NVIDIA"],
  GME: ["GAMESTOP"],
};

/**
 * Inputs that are not Robinhood stock or ETF tokens, answered with fixed text (never the raw input).
 * Compared after upper-casing and removing everything but letters and digits.
 */
const CRYPTO = new Set(["BTC", "BITCOIN", "XBT", "WBTC", "CBBTC", "ETH", "ETHER", "ETHEREUM", "WETH", "STETH", "SOL", "SOLANA", "XRP", "DOGE", "DOGECOIN", "BNB", "ADA", "USDT", "TETHER", "DAI"]);
const GOLD = new Set(["GOLD", "XAU", "PAXG", "XAUT"]);
const CASH_WORDS = new Set(["USDG", "USDC", "USD", "DOLLAR", "DOLLARS", "CASH"]);

const key = (s: string) => s.replace(/^\$/, "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Every lookup key of an asset: ticker, name, aliases. */
function keysOf(a: Asset): string[] {
  const t = baseTicker(a);
  // realTicker equals the symbol on mainnet; on testnet "AAPL" (and Apple's aliases) also find tAAPL.
  const real = a.realTicker.toUpperCase();
  // Testnet names end in " (test)"; "Apple" should still find tAAPL.
  const plainName = a.name.replace(/\s*\(test\)$/i, "");
  return [...new Set([t, a.symbol, real, a.name, plainName, ...(own(EXTRA_ALIASES, real) ?? [])].map(key).filter((k) => k.length > 0))];
}

/** key -> asset, ambiguous keys removed. Built once per process (ASSETS is fixed per deployment). */
const INDEX: Map<string, Asset> = (() => {
  const seen = new Map<string, Asset | null>();
  for (const a of ASSETS) for (const k of keysOf(a)) seen.set(k, seen.has(k) && seen.get(k) !== a ? null : a);
  return new Map([...seen].filter((e): e is [string, Asset] => e[1] !== null));
})();

/** The tickers to show an agent as "accepted values". */
export const ACCEPTED_TICKERS = ASSETS.map(baseTicker);

/** The inputs an asset accepts, for list_assets (display form, not keys). */
export function acceptedInputs(a: Asset): string[] {
  const t = baseTicker(a);
  return [...new Set([t, t.toLowerCase(), `$${t}`, a.name])];
}

/** What kind of Robinhood token an asset is, in words. */
export const kindLabel = (a: Asset) => (a.kind === "fund" ? "ETF" : "stock");

/** A short, safe description of the asset on this network, for echo-backs. */
export function assetEcho(a: Asset): string {
  return `${baseTicker(a)} (${a.name}, Robinhood ${kindLabel(a)} token on ${NETWORK_INFO.name})`;
}

function levenshtein(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length];
}

/** Up to three tickers that look like what was typed. */
export function tickerSuggestions(input: string): string[] {
  const k = key(input);
  if (!k) return [];
  const scored = [...INDEX.entries()]
    .map(([ik, a]) => ({ t: baseTicker(a), d: ik.startsWith(k) || k.startsWith(ik) ? 0 : levenshtein(k, ik) }))
    .filter((x) => x.d <= Math.max(1, Math.floor(k.length / 3)))
    .sort((x, y) => x.d - y.d);
  return [...new Set(scored.map((x) => x.t))].slice(0, 3);
}

/** Letters, digits, spaces and a few symbols ("S&P 500", "BRK.B", "$NVDA"). */
export const TICKER_INPUT = /^\$?[A-Za-z0-9][A-Za-z0-9 .&-]{0,31}$/;

/**
 * A fixed explanation when the input names crypto, gold or the cash token itself, else null. Safe to
 * show: it never contains the input.
 */
export function notOffered(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const k = key(input.trim());
  if (CASH_WORDS.has(k)) return `${CASH_SYMBOL} is the cash you pay with, not something to buy. To earn interest on idle ${CASH_SYMBOL} use prepare_deposit`;
  if (CRYPTO.has(k)) return `SaveEZ buys Robinhood stock and ETF tokens on ${NETWORK_INFO.name}, not crypto: Bitcoin, Ether and other coins are not offered. Accepted tickers: ${ACCEPTED_TICKERS.join(", ")}`;
  if (GOLD.has(k)) return `gold is not a SaveEZ asset. Robinhood Chain lists a gold ETF token (GLD) that search_markets and get_stock_aggregate can show, but SaveEZ does not buy it. Accepted tickers: ${ACCEPTED_TICKERS.join(", ")}`;
  return null;
}

export type Resolved = { asset: Asset; ticker: string; interpreted: string };

/** A ticker or name ("aapl", "$AAPL", "Apple") to a SaveEZ asset. Exact keys only, never a guess. */
export function resolveAsset(input: unknown): Norm<Resolved> {
  if (typeof input !== "string" || !input.trim()) return bad(`required: a ticker such as "${ACCEPTED_TICKERS[0] ?? "AAPL"}"`);
  const raw = input.trim();
  if (!TICKER_INPUT.test(raw)) return bad("must be a ticker or name: letters, digits, spaces, '.', '&' or '-', at most 32 characters");
  const refused = notOffered(raw);
  if (refused) return bad(refused);
  const asset = INDEX.get(key(raw));
  if (!asset) {
    const sug = tickerSuggestions(raw);
    return bad(`not an asset SaveEZ can buy on ${NETWORK_INFO.name}.${sug.length ? ` Did you mean ${sug.join(" or ")}?` : ""} Accepted tickers: ${ACCEPTED_TICKERS.join(", ")}`);
  }
  const ticker = baseTicker(asset);
  const head = raw === ticker ? raw : `${raw} -> ${ticker}`;
  const interpreted = `${head} -> ${assetEcho(asset)}`;
  return { ok: true, value: { asset, ticker, interpreted }, interpreted };
}

/**
 * The ticker to send to the Robinhood Chain market data: the SaveEZ ticker when the input names a
 * SaveEZ asset ("Apple", "$aapl" -> AAPL), else the input upper-cased without "$" (any of the 205
 * Robinhood tokens).
 */
export function marketTicker(input: string): { ticker: string; interpreted?: string } {
  const r = resolveAsset(input);
  const trimmed = input.trim();
  const t = r.ok ? r.value.ticker : trimmed.replace(/^\$/, "").toUpperCase();
  return { ticker: t, ...(t !== trimmed ? { interpreted: `${trimmed} -> ${t}` } : {}) };
}

// ---- Amounts --------------------------------------------------------------------------------------

/**
 * A cash amount as people and models write it: "25", 25, "25.00", "$25", "25 USDG", "USD 25" (and the
 * older "25 USDC"). The cash token is USDG (1 USDG = 1 US dollar, 6 decimals). Returns the canonical
 * decimal string ("25", "12.5"). Commas, exponents and more than 6 decimals are refused, never
 * guessed. Above zero and at most `max`.
 */
export function normalizeCash(v: unknown, opts: { max?: number; field?: string } = {}): Norm<string> {
  const max = opts.max ?? MAX_CASH;
  const accepted = `a ${CASH_SYMBOL} amount such as "25", 25, "12.50" or "$25" (above 0, at most ${max})`;
  if (v === undefined || v === null || v === "") return bad(`required: ${accepted}`);
  let s: string;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return bad(`must be ${accepted}`);
    s = String(v);
    if (/e/i.test(s)) return bad(`write the number as a plain decimal such as "0.5" or "25", not in exponent form`);
  } else if (typeof v === "string") {
    if (v.length > 32) return bad(`must be ${accepted}`);
    s = v
      .trim()
      .replace(/^(US\$|USDG\s*|USDC\s*|USD\s*|\$)\s*/i, "")
      .replace(/\s*(USDG|USDC|USD|\$)$/i, "")
      .trim();
  } else {
    return bad(`must be ${accepted}, not ${Array.isArray(v) ? "an array" : typeof v}`);
  }
  if (s.includes(",")) return bad(`commas are not accepted (is "1,000" a thousand or "2,5" two and a half?). Send "1000" or "2.5"`);
  if (s.startsWith("-")) return bad("must be above 0");
  if (!/^\d+(\.\d+)?$/.test(s) && !/^\.\d+$/.test(s)) return bad(`must be ${accepted}`);
  const [whole, frac = ""] = (s.startsWith(".") ? `0${s}` : s).split(".");
  if (frac.length > 6) return bad(`${CASH_SYMBOL} has 6 decimals: send at most 6 digits after the point (no rounding is done for you)`);
  const w = whole.replace(/^0+(?=\d)/, "");
  const f = frac.replace(/0+$/, "");
  const canonical = f ? `${w}.${f}` : w;
  const units = BigInt(w) * 1_000_000n + BigInt((f + "000000").slice(0, 6));
  if (units <= 0n) return bad("must be above 0");
  if (units > BigInt(max) * 1_000_000n) return bad(`at most ${max} ${CASH_SYMBOL} per request${opts.field === "plan" ? " for the whole plan" : ""}. This limit is fixed for agents`);
  const original = typeof v === "number" ? String(v) : v.trim();
  return { ok: true, value: canonical, ...(original !== canonical ? { interpreted: `${JSON.stringify(typeof v === "number" ? v : original)} -> ${canonical} ${CASH_SYMBOL}` } : {}) };
}

/** @deprecated Same as normalizeCash (the cash token is USDG). Kept so older imports compile. */
export const normalizeUsdc = normalizeCash;

/** Cash units (6 decimals) of a canonical amount string. */
export const cashUnits = (canonical: string): bigint => {
  const [w, f = ""] = canonical.split(".");
  return BigInt(w) * 1_000_000n + BigInt((f + "000000").slice(0, 6));
};
/** @deprecated Same as cashUnits. */
export const usdcUnits = cashUnits;

// ---- Schedule -------------------------------------------------------------------------------------

const EVERY_SYNONYMS: Record<string, Every> = {
  weekly: "weekly",
  week: "weekly",
  every_week: "weekly",
  once_a_week: "weekly",
  "1w": "weekly",
  "7d": "weekly",
  "7_days": "weekly",
  "7": "weekly",
  every_7_days: "weekly",
  every_2_weeks: "every_2_weeks",
  every_two_weeks: "every_2_weeks",
  biweekly: "every_2_weeks",
  bi_weekly: "every_2_weeks",
  fortnightly: "every_2_weeks",
  "2w": "every_2_weeks",
  "14d": "every_2_weeks",
  "14_days": "every_2_weeks",
  "14": "every_2_weeks",
  every_14_days: "every_2_weeks",
  every_4_weeks: "every_4_weeks",
  every_four_weeks: "every_4_weeks",
  four_weekly: "every_4_weeks",
  "4w": "every_4_weeks",
  "28d": "every_4_weeks",
  "28_days": "every_4_weeks",
  "28": "every_4_weeks",
  every_28_days: "every_4_weeks",
};

export function normalizeEvery(v: unknown): Norm<Every> {
  const list = `one of ${EVERY_VALUES.map((e) => `"${e}"`).join(", ")}`;
  if (v === undefined || v === null || v === "") return bad(`required: how often the buy runs, ${list}`);
  if (typeof v !== "string" && typeof v !== "number") return bad(`must be ${list}`);
  const s = String(v).trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (s.length > 32) return bad(`must be ${list}`);
  const hit = own(EVERY_SYNONYMS, s);
  if (hit) return { ok: true, value: hit, ...(hit !== v ? { interpreted: `${JSON.stringify(v)} -> ${hit}` } : {}) };
  if (/month/.test(s)) return bad(`SaveEZ has no calendar-monthly option. The closest is "every_4_weeks" (every 28 days, 13 buys a year). Accepted: ${list}`);
  if (/day|daily/.test(s)) return bad(`there is no daily option. Accepted: ${list}`);
  return bad(`must be ${list}`);
}

/** The most buys whose total (per buy x buys) fits the per-request cap, at most MAX_PLAN_BUYS; null when not even one fits. */
export function longestBuysWithinCap(perBuyCanonical: string | undefined): number | null {
  if (!perBuyCanonical) return null;
  const per = cashUnits(perBuyCanonical);
  if (per <= 0n) return null;
  const n = Number((BigInt(MAX_CASH) * 1_000_000n) / per);
  return n >= 1 ? Math.min(n, MAX_PLAN_BUYS) : null;
}

/**
 * How many buys a plan runs before it ends by itself (SipRouter v2 buysLeft): a whole number from 1 to
 * 520. "12", 12 and "12 buys" are accepted. "12 weeks" is turned into buys only when `every` is known
 * (12 weeks every_2_weeks -> 6 buys) and echoed; months are refused (not lossless).
 */
export function normalizeBuys(v: unknown, hint?: { cash?: string; every?: Every }): Norm<number> {
  const range = `a whole number from 1 to ${MAX_PLAN_BUYS} (for example ${BUY_EXAMPLES.join(", ")})`;
  const fit = longestBuysWithinCap(hint?.cash);
  const fitText = fit ? ` For ${hint?.cash} ${CASH_SYMBOL} per buy, at most ${fit} buys fit the ${MAX_CASH} ${CASH_SYMBOL} cap per request.` : "";
  if (v === undefined || v === null || v === "")
    return bad(`required: how many buys the plan runs before it ends by itself, ${range}. It is not defaulted because it sets how much the plan may use.${fitText}`);
  if (typeof v !== "string" && typeof v !== "number") return bad(`must be ${range}`);
  const s = String(v).trim().toLowerCase();
  if (s.length > 24) return bad(`must be ${range}`);
  let n: number | undefined;
  let note: string | undefined;
  const m = /^(\d{1,4})(\s*(buys?|times?|x))?$/.exec(s);
  const w = /^(\d{1,3})\s*(w|wk|wks|week|weeks)$/.exec(s);
  if (m) n = Number(m[1]);
  else if (w) {
    if (!hint?.every) return bad(`give the number of buys, not weeks: ${range}.${fitText}`);
    n = buysFor(Number(w[1]), EVERY_DAYS[hint.every]);
    note = `${JSON.stringify(v)} ${hint.every} -> ${n} buys`;
  } else if (/month|year/.test(s)) return bad(`give the number of buys, not a length of time: ${range} (52 weekly buys is about a year).${fitText}`);
  if (n === undefined || !Number.isInteger(n)) return bad(`must be ${range}.${fitText}`);
  if (!validBuyCount(n)) return bad(`must be ${range}; ${n} is out of range.${fitText}`);
  if (note) return { ok: true, value: n, interpreted: note };
  return { ok: true, value: n, ...(n !== v ? { interpreted: `${JSON.stringify(v)} -> ${n} buys` } : {}) };
}

// ---- Wallet ---------------------------------------------------------------------------------------

/** What is wrong with a wallet address, or null when it is exact. Strict on purpose: never guessed. */
export function walletProblem(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return "required: the 0x address of the wallet that will sign (assets go to that wallet's own SaveEZ vault)";
  if (typeof v !== "string") return `must be a 0x address string, not ${typeof v}`;
  const s = v.trim();
  if (/\.(eth|xyz|id)$/i.test(s) || (!s.startsWith("0x") && s.includes("."))) return "names such as ENS are not resolved. Send the 0x address (0x followed by 40 hex characters)";
  if (!/^0x[0-9a-fA-F]{40}$/.test(s)) return `must be 0x followed by exactly 40 hex characters (this one has ${Math.max(0, s.length - (s.startsWith("0x") ? 2 : 0))} characters after 0x or is not hex)`;
  if (/^0x0{40}$/i.test(s)) return "the zero address cannot sign";
  const body = s.slice(2);
  const mixed = body !== body.toLowerCase() && body !== body.toUpperCase();
  if (mixed && !isAddress(s, { strict: true })) return "has mixed upper and lower case but its EIP-55 checksum does not match, which usually means a typo. Copy the address again from the wallet";
  return null;
}

// ---- Explain topics -------------------------------------------------------------------------------

/**
 * Topics `explain` answers: the chat assistant's topics, except its old "testnet" one (there is no test
 * network), plus "network" (Robinhood Chain, USDG, launch status), which the agent tools answer.
 */
/**
 * The chat assistant's topics, plus "network", "xp" (XP, levels, streaks and badges, written from
 * lib/game.ts) and "business" (account types, business registration, team lists and payroll).
 */
export const AGENT_TOPICS = [...new Set<string>([...EXPLAIN_TOPICS.filter((t) => t !== "testnet"), "network", "xp", "business"])] as [string, ...string[]];
export type Topic = string;
const TOPIC_SYNONYMS: Record<string, Topic> = {
  fee: "fees",
  pricing: "fees",
  cost: "fees",
  costs: "fees",
  sip: "recurring_buys",
  sips: "recurring_buys",
  recurring: "recurring_buys",
  recurring_buy: "recurring_buys",
  schedule: "recurring_buys",
  borrow: "borrowing",
  loan: "borrowing",
  loans: "borrowing",
  sell: "selling",
  interest: "earn",
  yield: "earn",
  earning: "earn",
  gift: "gifts",
  send: "sending",
  vaults: "vault",
  test: "network",
  testnet: "network",
  test_network: "network",
  chain: "network",
  robinhood: "network",
  robinhood_chain: "network",
  usdg: "network",
  launch: "network",
  status: "network",
  jurisdiction: "network",
  countries: "network",
  level: "xp",
  levels: "xp",
  badge: "xp",
  badges: "xp",
  streak: "xp",
  streaks: "xp",
  experience: "xp",
  experience_points: "xp",
  gamification: "xp",
  achievements: "xp",
  titles: "xp",
  businesses: "business",
  company: "business",
  employer: "business",
  employers: "business",
  employee: "business",
  employees: "business",
  payroll: "business",
  team: "business",
  teams: "business",
  invitation: "business",
  invitations: "business",
  invite: "business",
  account_type: "business",
  account_types: "business",
  registration: "business",
  business_registration: "business",
  register_business: "business",
  saveez_id: "business",
};

export function normalizeTopic(v: unknown): Norm<Topic> {
  const list = AGENT_TOPICS.join(", ");
  if (typeof v !== "string" || !v.trim()) return bad(`required: one of ${list}`);
  const s = v.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (AGENT_TOPICS.includes(s)) return { ok: true, value: s, ...(s !== v ? { interpreted: `${JSON.stringify(v)} -> ${s}` } : {}) };
  const hit = own(TOPIC_SYNONYMS, s);
  if (hit) return { ok: true, value: hit, interpreted: `${JSON.stringify(v.slice(0, 32))} -> ${hit}` };
  return bad(`must be one of ${list}`);
}

// ---- Unknown fields -------------------------------------------------------------------------------

/** Fields SaveEZ always sets itself. Sending them is refused, with the reason. */
const REFUSED_FIELDS: Record<string, string> = {
  to: `SaveEZ picks the contract itself (only SaveEZ contracts, the ${CASH_SYMBOL} token and the wallet's own vault); it cannot be set`,
  data: "SaveEZ encodes the call itself; calldata cannot be supplied",
  calldata: "SaveEZ encodes the call itself; calldata cannot be supplied",
  value: `no SaveEZ step sends ETH, so value cannot be set. Put the ${CASH_SYMBOL} amount in usdg`,
  recipient: "assets always go to the wallet's own SaveEZ vault; a recipient cannot be set",
  receiver: "assets always go to the wallet's own SaveEZ vault; a receiver cannot be set",
  spender: "approvals always go to a SaveEZ contract for the exact amount; the spender cannot be set",
  chainId: `the network is fixed by the server (${NETWORK_INFO.name}, chain id ${NETWORK_INFO.chainId})`,
  chain: `the network is fixed by the server (${NETWORK_INFO.name}, chain id ${NETWORK_INFO.chainId})`,
  network: `the network is fixed by the server (${NETWORK_INFO.name}, chain id ${NETWORK_INFO.chainId})`,
  slippage: "slippage is fixed at 1% by SaveEZ",
  slippageBps: "slippage is fixed at 1% by SaveEZ",
  gas: "the wallet estimates gas when it signs",
  nonce: "the wallet sets the nonce when it signs",
  from: "use wallet for the signing address",
};

/** Likely meant field, by tool field. */
const DID_YOU_MEAN: Record<string, string[]> = {
  ticker: ["asset", "symbol", "stock", "token", "coin", "name", "tickerSymbol"],
  usdg: ["amount", "amountUsd", "amountUsdg", "amountUsdc", "usd", "usdAmount", "dollars", "cash", "size", "perBuy", "amountPerBuy"],
  wallet: ["address", "walletAddress", "owner", "account", "user", "userAddress"],
  every: ["frequency", "interval", "period", "cadence", "schedule"],
  buys: ["weeks", "count", "times", "numberOfBuys", "buyCount", "buysLeft", "runs", "duration", "length"],
  query: ["q", "search", "term", "text", "keyword"],
  sizesUsd: ["sizes", "size", "amounts", "tradeSizes"],
  topic: ["subject", "about", "question"],
};

/** The tool field an unknown field name most likely meant ("amount" -> "usdg"), if any. */
export function meantField(f: string, allowed: readonly string[]): string | undefined {
  if (own(REFUSED_FIELDS, f)) return undefined;
  const lower = f.toLowerCase();
  return Object.entries(DID_YOU_MEAN).find(([target, list]) => allowed.includes(target) && list.some((x) => x.toLowerCase() === lower))?.[0];
}

/** One problem line per unknown field, naming the right field or why it is refused. */
export function unknownFieldProblems(fields: string[], allowed: readonly string[]): string[] {
  return fields.slice(0, 8).map((f) => {
    const name = /^[A-Za-z_][A-Za-z0-9_]{0,40}$/.test(f) ? f : "(unnamed field)";
    const refused = own(REFUSED_FIELDS, f);
    if (refused) return `${name}: not accepted: ${refused}`;
    const meant = meantField(f, allowed);
    // `usdc` is still accepted as the old name of `usdg`, but only `usdg` is advertised.
    const shown = allowed.filter((x) => !(x === "usdc" && allowed.includes("usdg")));
    return `${name}: unknown field.${meant ? ` Did you mean "${meant}"?` : ""} Accepted fields: ${shown.join(", ") || "(none)"}`;
  });
}
