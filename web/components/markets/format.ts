import type { Impact, Liquidity, RefPrice, Tier } from "@/lib/server/aggregator/types";

/** Display helpers for the Markets pages. Plain module: server and client components can use it. */

/**
 * Market data on these pages is always Robinhood Chain mainnet (public data). Official explorer only
 * (Blockscout); community explorers are not linked. A test keeps this equal to the pinned registry.
 */
export const MARKET_EXPLORER = "https://robinhoodchain.blockscout.com";
export const marketToken = (address: string) => `${MARKET_EXPLORER}/token/${address}`;
export const CHAIN_LABEL = "Robinhood Chain";

export function fmtUsd(v: number | null | undefined, digits?: number) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "–";
  const d = digits ?? (v >= 1 ? 2 : 4);
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}

/** "$1.3M", "$705k", "$950": short dollar amounts for liquidity and volume. */
export function fmtUsdShort(v: number | null | undefined) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "–";
  const a = Math.abs(v);
  if (a >= 1e9) return `$${(v / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `$${Math.round(v / 1e3)}k`;
  if (a >= 1e3) return `$${(v / 1e3).toFixed(1)}k`;
  return `$${Math.round(v)}`;
}

export function fmtCount(v: number | null | undefined) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "–";
  return Math.round(v).toLocaleString("en-US");
}

/** "+0.22%" / "−0.40%" with a real minus sign. `p` is a fraction (0.0022). */
export function fmtSignedPct(p: number | null | undefined, digits = 2) {
  if (p === null || p === undefined || !Number.isFinite(p)) return "–";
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

export const TONE_TEXT = { grow: "text-grow", ink: "text-ink", warn: "text-warn", danger: "text-danger", muted: "text-muted" } as const;

export const LIQUIDITY_LABEL: Record<Liquidity, string> = {
  deep: "Deep",
  ok: "OK",
  thin: "Thin",
  none: "No liquidity",
  unknown: "Not checked",
};

/** Tier badges (docs/robinhood-assets.json tiers). */
export const TIER_LABEL: Record<Tier, string> = {
  sip: "Recurring buys",
  borrow: "Recurring buys",
  "buy-once": "One-time buy",
  listed: "Listed",
};
export const TIER_TIP: Record<Tier, string> = {
  sip: "Has a Chainlink price feed and a deep enough pool for recurring buys.",
  borrow: "Has a Chainlink price feed and a deep enough pool for recurring buys, plus a lending market.",
  "buy-once": "Enough liquidity for a one-time buy through a route, not for recurring buys.",
  listed: "Listed by Robinhood on chain. Too little liquidity to buy here; shown for information.",
};

export function refLabel(ref: RefPrice | null | undefined) {
  if (!ref) return "No reference";
  return ref.freshness.label;
}

export const BUY_OFF_NOTE = "Live Robinhood Chain prices. Buying at best price opens soon; until then, buy from Invest.";
