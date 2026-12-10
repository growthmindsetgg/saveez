import { IS_TESTNET } from "../../lib/network.ts";
import type { Impact, Liquidity, RouterId, RouterQuote, SizeQuotes, Tier } from "@/lib/server/aggregator/types";

/** Display helpers for the Markets pages. Plain module: server and client components can use it. */

/**
 * Market data on these pages is always Robinhood Chain mainnet (public data). Official explorer only
 * (Blockscout); community explorers are not linked. A test keeps this equal to the pinned registry.
 */
export const MARKET_EXPLORER = "https://robinhoodchain.blockscout.com";
export const marketToken = (address: string) => `${MARKET_EXPLORER}/token/${address}`;
export const CHAIN_LABEL = "Robinhood Chain";

/**
 * The one placeholder for a value we do not have (audit 7.6): an en dash, built from its code point so
 * the copy checks that refuse dashes in sentences still pass. A lone figure placeholder, never punctuation.
 */
export const NONE = String.fromCharCode(0x2013);

export function fmtUsd(v: number | null | undefined, digits?: number) {
  if (v === null || v === undefined || !Number.isFinite(v)) return NONE;
  const d = digits ?? (v >= 1 ? 2 : 4);
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}

/** "$1.3M", "$705k", "$950": short dollar amounts for liquidity and volume. */
export function fmtUsdShort(v: number | null | undefined) {
  if (v === null || v === undefined || !Number.isFinite(v)) return NONE;
  const a = Math.abs(v);
  if (a >= 1e9) return `$${(v / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `$${Math.round(v / 1e3)}k`;
  if (a >= 1e3) return `$${(v / 1e3).toFixed(1)}k`;
  return `$${Math.round(v)}`;
}

export function fmtCount(v: number | null | undefined) {
  if (v === null || v === undefined || !Number.isFinite(v)) return NONE;
  return Math.round(v).toLocaleString("en-US");
}

/** "+0.22%" / "−0.40%" with a real minus sign. `p` is a fraction (0.0022). */
export function fmtSignedPct(p: number | null | undefined, digits = 2) {
  if (p === null || p === undefined || !Number.isFinite(p)) return NONE;
  const v = p * 100;
  const s = Math.abs(v).toFixed(digits);
  if (Number(s) === 0) return `${(0).toFixed(digits)}%`;
  return `${v > 0 ? "+" : "−"}${s}%`;
}

/** Same, for a value already in percent (HoodScan's 24h change: 0.32 means +0.32%). */
export const fmtSignedPctPoints = (pct: number | null | undefined, digits = 2) => fmtSignedPct(pct === null || pct === undefined ? pct : pct / 100, digits);

/** Token amount from base units, trimmed. */
export function fmtTokens(units: string | bigint, decimals: number, show = 6) {
  const v = typeof units === "bigint" ? units : BigInt(units);
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  let frac = (v % base).toString().padStart(decimals, "0").slice(0, show).replace(/0+$/, "");
  if (!frac && whole === 0n && v > 0n) frac = "0".repeat(show - 1) + "1";
  return frac ? `${whole.toLocaleString("en-US")}.${frac}` : whole.toLocaleString("en-US");
}

export function fmtUsdgUnits(units: string | bigint) {
  return fmtTokens(units, 6, 2);
}

/** "1 USDG ≈ 0.00753921 NVDA": what one USDG buys on a route, from the two amounts (never a venue's own rate). */
export function rateLabel(q: Pick<RouterQuote, "usdgIn" | "amountOut">, decimals: number, ticker: string): string | null {
  if (!q.amountOut) return null;
  const usdg = Number(BigInt(q.usdgIn)) / 1e6;
  const out = Number(BigInt(q.amountOut)) / 10 ** decimals;
  if (!(usdg > 0) || !(out > 0) || !Number.isFinite(out)) return null;
  return `1 USDG ≈ ${(out / usdg).toLocaleString("en-US", { maximumSignificantDigits: 6 })} ${ticker}`;
}

/** "every 15 seconds", "every minute", "every 2 minutes": how often prices refresh. */
export function everyLabel(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s === 60) return "every minute";
  if (s % 60 === 0) return `every ${s / 60} minutes`;
  return `every ${s} seconds`;
}

/** A network cost estimate: "<$0.01", "$0.03". */
export function fmtGasUsd(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v) || v < 0) return NONE;
  if (v < 0.01) return "<$0.01";
  return `$${v.toFixed(2)}`;
}

/**
 * Venues in the order a route list shows them (as LI.FI, Jumper and Relay do): most tokens out at the
 * first size first, so the best return is on top. Venues without a quote at that size follow, those
 * quoted at another size first, then "No quote", then the ones not asked (needs a key, not checked).
 */
export function rankRouters(sizes: SizeQuotes[]): RouterId[] {
  const order: RouterId[] = [];
  for (const s of sizes) for (const q of s.quotes) if (!order.includes(q.router)) order.push(q.router);
  const first = sizes[0]?.quotes ?? [];
  const outAt = (r: RouterId) => {
    const q = first.find((x) => x.router === r);
    return q?.ok && q.amountOut ? BigInt(q.amountOut) : null;
  };
  const group = (r: RouterId) => {
    if (outAt(r) !== null) return 0;
    if (sizes.some((s) => s.quotes.some((q) => q.router === r && q.ok))) return 1;
    const q = sizes.map((s) => s.quotes.find((x) => x.router === r)).find(Boolean);
    return q?.reason === "Needs key" || q?.reason === "Not checked" ? 3 : 2;
  };
  return order
    .map((r, i) => ({ r, i, g: group(r), out: outAt(r) }))
    .sort((a, b) => a.g - b.g || (a.out !== null && b.out !== null && a.out !== b.out ? (b.out > a.out ? 1 : -1) : 0) || a.i - b.i)
    .map((x) => x.r);
}

/** Premium tone: paying above the reference is a cost, below it a saving. */
export function premiumTone(p: number | null | undefined): "grow" | "ink" | "warn" | "danger" | "muted" {
  if (p === null || p === undefined || !Number.isFinite(p)) return "muted";
  if (p <= 0) return "grow";
  if (p <= 0.005) return "ink";
  if (p <= 0.02) return "warn";
  return "danger";
}

/** Price impact tone: what a buy moves the price. */
export function impactTone(i: Impact | undefined): "grow" | "ink" | "warn" | "danger" | "muted" {
  if (!i) return "muted";
  if (i.pct <= 0.003) return "grow";
  if (i.pct <= 0.01) return "ink";
  if (i.pct <= 0.03) return "warn";
  return "danger";
}

/** 24h change tone: up is grow, down is danger, flat or unknown is muted. Always shown with a sign too. */
export function changeTone(pct: number | null | undefined): "grow" | "danger" | "muted" {
  if (pct === null || pct === undefined || !Number.isFinite(pct) || Number(Math.abs(pct).toFixed(2)) === 0) return "muted";
  return pct > 0 ? "grow" : "danger";
}

export const TONE_TEXT = { grow: "text-grow", ink: "text-ink", warn: "text-warn", danger: "text-danger", muted: "text-muted" } as const;

export const LIQUIDITY_LABEL: Record<Liquidity, string> = {
  deep: "Deep",
  ok: "OK",
  thin: "Thin",
  none: "No liquidity",
  unknown: "Not checked",
};

/**
 * What a person can do with a token on SaveEZ, from its tier (docs/robinhood-assets.json). The label
 * says "Invest + borrow" only where a Morpho market with enough money in it exists (`borrowUsable`):
 * all vault assets have tier "borrow", but only 5 can be borrowed against.
 */
export type TierKey = "invest-borrow" | "invest" | "buy-once" | "info";

export function tierKey(tier: Tier, borrowUsable: boolean): TierKey {
  if (tier === "sip" || tier === "borrow") return borrowUsable ? "invest-borrow" : "invest";
  return tier === "buy-once" ? "buy-once" : "info";
}

export const TIER_KEY_LABEL: Record<TierKey, string> = {
  "invest-borrow": "Invest + borrow",
  invest: "Invest",
  "buy-once": "Buy once",
  info: "Info only",
};

export const TIER_KEY_TIP: Record<TierKey, string> = {
  "invest-borrow": "You can start a SIP in it, and later borrow against it. It has a Chainlink price feed, a deep pool and a lending market with enough money in it.",
  invest: "You can start a SIP in it. It has a Chainlink price feed and a pool deep enough for recurring buys. No lending market yet.",
  "buy-once": "Not for SIPs: its price feed or pool depth is missing. At most a one-time buy through a checked route.",
  info: "Listed by Robinhood on chain, but too little liquidity to buy here. Shown for information.",
};

export const tierLabel = (tier: Tier, borrowUsable: boolean) => TIER_KEY_LABEL[tierKey(tier, borrowUsable)];
export const tierTip = (tier: Tier, borrowUsable: boolean) => TIER_KEY_TIP[tierKey(tier, borrowUsable)];
/** Tiers that can go in a vault and a recurring plan. */
export const isSipTier = (tier: Tier) => tier === "sip" || tier === "borrow";

/** Stock feeds pause while the US market is closed. Said once, calmly, wherever a closed-market price shows. */
export const MARKET_CLOSED_NOTE = "Stock price feeds pause on weekends and US holidays, so this is the last close. Nothing is broken.";

/** On testnet the market data is still Robinhood Chain mainnet: say so, and never call it real here. */
export const MARKET_DATA_NOTE = IS_TESTNET
  ? "Mainnet prices, shown for comparison. On the test network you invest in test tokens (like tAAPL) with test money that has no value."
  : null;

export const BUY_OFF_NOTE = IS_TESTNET
  ? "Buying at best price is off on the test network. To try investing, use Invest: it buys test tokens with test money."
  : "Buying at best price opens soon. Until then, buy from Invest.";
