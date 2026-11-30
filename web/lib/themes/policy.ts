/**
 * The Themes portfolio policy (docs/themes/policy.md). Every number is a proposal for the
 * team. The AI model never sets or overrides these.
 */

export type RiskLevel = "steady" | "balanced" | "bold";

export type SleeveTargets = {
  /** Shares of the whole plan, adding up to 1. `usdc` is the cash cushion (kept in the cash token, USDG). */
  stocks: number;
  risk: number;
  usdc: number;
  /** The cash cushion never goes below this. */
  usdcFloor: number;
  /** Most the crypto-linked stocks (Coinbase, Circle, Strategy) may take together. There is no crypto itself. */
  cryptoCap: number;
};

/** Robinhood Chain has no crypto assets in SaveEZ, so the old crypto slice went to stocks and funds. */
export const RISK_LEVELS: Record<RiskLevel, SleeveTargets & { label: string; blurb: string }> = {
  steady: {
    label: "Steady",
    blurb: "Most of the split stays as cash; less goes into stocks and funds.",
    stocks: 0.7, risk: 0, usdc: 0.3, usdcFloor: 0.2, cryptoCap: 0.05,
  },
  balanced: {
    label: "Balanced",
    blurb: "Mostly stocks and funds, a small slice for volatile names, and some cash.",
    stocks: 0.85, risk: 0.05, usdc: 0.1, usdcFloor: 0.05, cryptoCap: 0.1,
  },
  bold: {
    label: "Bold",
    blurb: "More in stocks and a bigger slice for volatile names. Expect bigger swings.",
    stocks: 0.88, risk: 0.07, usdc: 0.05, usdcFloor: 0.05, cryptoCap: 0.15,
  },
};

/**
 * Caps shape the split for NEW buys. They are not hard limits on holdings: the contracts cannot
 * sell, so a holding that rises can drift above its cap (a 2018 to 2026 backtest saw a crypto slice
 * reach about 41 percent and one stock about 31 percent, docs/themes/research-agent.md). The app shows
 * a drift notice when that happens.
 */
export const CAPS = {
  /** Single stock, share of the whole plan. */
  singleStock: 0.15,
  /** All holdings of one theme together. */
  singleTheme: 0.4,
  /** The AI and chips group (catalog `aiChips`: NVIDIA, AMD, Micron, Intel, Microsoft, Dell, Palantir, Sandisk) together. */
  aiChips: 0.35,
  /** Any single risk-bucket asset. */
  riskAsset: 0.025,
} as const;

/** A value score moves a weight by at most 25 percent either way: weight x (1 + 0.125 x score), score in [-2, 2]. */
export const VALUE_TILT_PER_POINT = 0.125;
export const VALUE_SCORE_LIMIT = 2;

/** Drift bands: out of band when off target by more than 5 points or 25 percent of the target. */
export const DRIFT_ABS = 0.05;
export const DRIFT_REL = 0.25;

/** Payroll plans hold at most 6 assets (Payroll.MAX_ALLOCATIONS). */
export const MAX_LEGS = 6;
