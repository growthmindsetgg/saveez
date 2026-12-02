import { formatUnits, parseUnits } from "viem";

/**
 * Decimals of the cash token. It is USDG (Global Dollar) on Robinhood Chain, 6 decimals like USDC
 * (verified on chain, docs/robinhood-assets.json infra.usdg). The "Usdc" names below are kept so older
 * code compiles; they format and parse USDG amounts. format.test.ts checks this matches CASH.decimals.
 */
export const USDC_DEC = 6;
export const CASH_DEC = USDC_DEC;
export const WAD = 10n ** 18n;

function group(whole: string) {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function fmtUsdc(v: bigint | undefined, decimals = 2) {
  if (v === undefined) return "…";
  const s = formatUnits(v, USDC_DEC);
  const [whole, frac = ""] = s.split(".");
  const padded = (frac + "000000").slice(0, decimals);
  return `${group(whole)}${decimals ? "." + padded : ""}`;
}

/** Asset amount with up to 6 decimals shown, whatever the token's own decimals. */
export function fmtAsset(v: bigint | undefined, tokenDecimals: number, show = 6) {
  if (v === undefined) return "…";
  const [whole, frac = ""] = formatUnits(v, tokenDecimals).split(".");
  let f = frac.slice(0, show).replace(/0+$/, "");
  // Very small amounts (for example a few cents of a high-priced share) would round to 0: show more digits instead.
  if (!f && whole === "0" && v > 0n) f = frac.slice(0, Math.min(tokenDecimals, 10)).replace(/0+$/, "");
  return f ? `${group(whole)}.${f}` : group(whole);
}

/** Price with 8 decimals to a dollar string. */
export function fmtPrice(v: bigint | undefined) {
  if (v === undefined) return "…";
  return fmtUsdc(v / 100n, 2);
}

/** Health factor: 1.00 is the liquidation line. */
export function fmtHealth(v: bigint | undefined) {
  if (v === undefined) return "…";
  if (v > 1000n * WAD) return "No loan";
  return (Number(v / 10n ** 14n) / 10_000).toFixed(2);
}

export function fmtPct(bps: bigint | number, decimals = 2) {
  return `${(Number(bps) / 100).toFixed(decimals).replace(/\.?0+$/, "")}%`;
}

/** Cash value (6 decimals) of an asset amount (token decimals, 18 for Robinhood tokens) at a price (8 decimals). */
export function assetValue(amount: bigint, price: bigint, tokenDecimals: number) {
  return (amount * price) / 10n ** BigInt(tokenDecimals + 2);
}

/** Asset amount (token decimals) that a cash amount (6 decimals) buys at a price (8 decimals). */
export function assetForUsdc(usdc: bigint, price: bigint, tokenDecimals: number) {
  if (price === 0n) return 0n;
  return (usdc * 10n ** BigInt(tokenDecimals + 2)) / price;
}

/**
 * Cash amount as plain text for an input field: every decimal the token has (6), trailing zeros
 * trimmed, no thousands commas. "Use all" fills the exact amount, so no dust is left behind (red audit
 * I-14; it used to cut to cents). A negative value gives "0".
 */
export function usdcInput(v: bigint) {
  if (v <= 0n) return "0";
  return formatUnits(v, USDC_DEC);
}

export function parseUsdc(s: string): bigint {
  return parseAmount(s, USDC_DEC);
}

/** Digits with an optional decimal point: "12", "12.5", ".5", "12." (no sign, no exponent, no spaces inside). */
const PLAIN_DECIMAL = /^(\d+\.?\d*|\.\d+)$/;
/** Thousands commas only in real groups of three: "1,000", "12,345.67". The same rule as lib/money-input.ts. */
const GROUPED = /^\d{1,3}(,\d{3})+(\.\d*)?$/;

/**
 * Why a typed amount cannot be read, in plain words, or undefined when it can (or the field is empty).
 * A comma is accepted only as a thousands separator in groups of three ("1,000.5"). Anything else with a
 * comma ("0,5", "12,5", "1.000,50") is refused rather than guessed, because deleting the comma would turn
 * "0,5" into 5 (red audit R2-A03).
 */
export function amountProblem(s: string, decimals: number): string | undefined {
  if (typeof s !== "string") return "Enter a number, like 25 or 25.50.";
  const t = s.trim();
  if (!t) return undefined;
  if (/^[-+]/.test(t)) return "Enter an amount above zero.";
  if (t.includes(",") && !GROUPED.test(t)) return "Use a dot for decimals, like 0.5. Commas only separate thousands, like 1,000.";
  const clean = t.replace(/,/g, "");
  if (!PLAIN_DECIMAL.test(clean)) return "Enter a number, like 25 or 25.50.";
  const frac = clean.split(".")[1] ?? "";
  if (frac.length > decimals) return `Use at most ${decimals} decimals.`;
  return undefined;
}

/**
 * What someone typed, in token units, or 0n when it is not a plain positive amount (red audit I-01,
 * R2-A03). Thousands commas are allowed only in groups of three ("1,000.5"); "0,5" or "12,5" give 0n
 * (never 5 or 125). A sign ("-5", "+5"), an exponent ("1e6"), NaN, Infinity, letters, a second point, or
 * more decimals than the token has all give 0n, so a negative, rounded or misread amount can never reach
 * the maths or a money button. Show amountProblem() next to the field to say why. Never throws.
 */
export function parseAmount(s: string, decimals: number): bigint {
  if (typeof s !== "string" || amountProblem(s, decimals)) return 0n;
  const clean = s.trim().replace(/,/g, "");
  if (!clean) return 0n;
  try {
    const v = parseUnits((clean.endsWith(".") ? clean.slice(0, -1) : clean) as `${number}`, decimals);
    return v > 0n ? v : 0n;
  } catch {
    return 0n;
  }
}

export function shortAddr(a?: string) {
  if (!a) return "";
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

/** Yearly rate in percent from Morpho's per-second rate (1e18 = 100%). */
export function aprFromPerSecond(rate: bigint | undefined) {
  if (rate === undefined) return undefined;
  return (Number(rate) / 1e18) * 31_536_000 * 100;
}

export function ago(timestamp: bigint | undefined, now: number) {
  if (timestamp === undefined) return "…";
  const s = Math.max(0, now - Number(timestamp));
  if (s < 90) return `${s} seconds ago`;
  if (s < 5400) return `${Math.round(s / 60)} minutes ago`;
  if (s < 172800) return `${Math.round(s / 3600)} hours ago`;
  return `${Math.round(s / 86400)} days ago`;
}

/** "in 3 days", "in 2 hours", or "now" for a future unix time. */
export function until(timestamp: number, now: number) {
  const s = timestamp - now;
  if (s <= 0) return "now";
  if (s < 90) return `in ${s} seconds`;
  if (s < 5400) return `in ${Math.round(s / 60)} minutes`;
  if (s < 172800) return `in ${Math.round(s / 3600)} hours`;
  return `in ${Math.round(s / 86400)} days`;
}

export function intervalLabel(seconds: number) {
  if (seconds === 60) return "Every minute";
  if (seconds === 86400) return "Daily";
  if (seconds === 604800) return "Weekly";
  if (seconds === 1209600) return "Every 2 weeks";
  if (seconds === 2592000) return "Monthly";
  if (seconds % 86400 === 0) return `Every ${seconds / 86400} days`;
  return `Every ${Math.round(seconds / 60)} minutes`;
}
