/**
 * What Themes can choose from: Robinhood stock and ETF tokens on Robinhood Chain, grouped into
 * themes. Tickers are Robinhood symbols (the same as lib/contracts.ts ASSETS). Built only from
 * tokens in docs/robinhood-assets.json (read on chain, 2026-11-29). See docs/themes/concept.md.
 *
 * Buyable here = the SaveEZ SIP assets (tier "sip" or "borrow", lib/contracts.ts ASSETS). Two other Robinhood tokens
 * (tier "buy-once": SNDK and GLD) appear in a theme as a preview only and are never bought.
 * There is no crypto here: SaveEZ offers stock and ETF tokens only. Stocks whose business is crypto
 * (Circle, Strategy) are flagged `cryptoLike` and share one cap. Coinbase (COIN) left on 3 Dec 2026 when it
 * stopped being a vault asset (tier "buy-once": its pool is too thin in range for recurring buys).
 */

export type AssetKind = "stock" | "fund";

export type CatalogAsset = {
  /** Robinhood ticker, for example "AAPL". */
  ticker: string;
  name: string;
  kind: AssetKind;
  /** Moves with crypto prices (an exchange, a stablecoin issuer, a bitcoin holding company): counts toward the crypto-linked cap. */
  cryptoLike?: boolean;
  /** Too volatile or too new for the core: only ever in the small risk bucket. */
  riskOnly?: boolean;
  /** Belongs to the AI and chips cluster, which has its own cap. */
  aiChips?: boolean;
};

export const CATALOG: CatalogAsset[] = [
  { ticker: "AAPL", name: "Apple", kind: "stock" },
  { ticker: "AMZN", name: "Amazon", kind: "stock" },
  { ticker: "GOOGL", name: "Alphabet", kind: "stock" },
  { ticker: "META", name: "Meta", kind: "stock" },
  { ticker: "MSFT", name: "Microsoft", kind: "stock", aiChips: true },
  { ticker: "NVDA", name: "NVIDIA", kind: "stock", aiChips: true },
  { ticker: "AMD", name: "AMD", kind: "stock", aiChips: true },
  { ticker: "MU", name: "Micron", kind: "stock", aiChips: true },
  { ticker: "INTC", name: "Intel", kind: "stock", aiChips: true },
  { ticker: "DELL", name: "Dell", kind: "stock", aiChips: true },
  { ticker: "PLTR", name: "Palantir", kind: "stock", aiChips: true },
  // Preview only (Robinhood tier "buy-once": no SaveEZ SIP route).
  { ticker: "SNDK", name: "Sandisk", kind: "stock", aiChips: true, riskOnly: true },
  { ticker: "TSLA", name: "Tesla", kind: "stock" },
  { ticker: "SPCX", name: "SpaceX", kind: "stock", riskOnly: true },
  { ticker: "CRCL", name: "Circle", kind: "stock", cryptoLike: true },
  { ticker: "MSTR", name: "Strategy", kind: "stock", cryptoLike: true, riskOnly: true },
  // ETFs. They sit in the stock part of a plan and keep the same per-asset target.
  { ticker: "SPY", name: "S&P 500 ETF", kind: "fund" },
  { ticker: "QQQ", name: "Nasdaq-100 ETF", kind: "fund" },
  { ticker: "SGOV", name: "US Treasuries 0-3M ETF", kind: "fund" },
  { ticker: "SLV", name: "Silver ETF", kind: "fund" },
  { ticker: "USO", name: "US Oil Fund", kind: "fund", riskOnly: true },
  // Preview only (Robinhood tier "buy-once": its gold price feed is not verified).
  { ticker: "GLD", name: "Gold ETF", kind: "fund" },
];

export type Theme = {
  id: string;
  name: string;
  /** One line shown on the theme card. Information, not advice. */
  thesis: string;
  tickers: string[];
};

export const THEMES: Theme[] = [
  {
    id: "ai-chips",
    name: "AI and chips",
    thesis: "The companies building and running AI: chips, memory, servers and AI software.",
    tickers: ["NVDA", "AMD", "MU", "INTC", "MSFT", "DELL", "PLTR", "SNDK"],
  },
  {
    id: "big-tech",
    name: "Big tech core",
    thesis: "The largest US tech companies.",
    tickers: ["AAPL", "AMZN", "GOOGL", "MSFT", "META"],
  },
  {
    id: "future-movers",
    name: "Future movers",
    thesis: "Cars, rockets and other bets on what comes next. Volatile, so kept small.",
    tickers: ["TSLA", "SPCX"],
  },
  {
    id: "steady-core",
    name: "Steady core",
    thesis: "The whole US market and the Nasdaq-100 in one fund each, plus short-term US Treasuries. Broad and slower moving.",
    tickers: ["SPY", "QQQ", "SGOV"],
  },
  {
    // The id stays "real-assets" (the old name) so anything that stored or linked it keeps working.
    // Gold (GLD) is a preview only: a buy-once token, never a vault asset, never added to a plan.
    id: "real-assets",
    name: "Commodities",
    thesis: "Funds that follow silver and oil prices. Oil swings a lot, so it is kept small. Gold is shown as a preview only.",
    tickers: ["SLV", "USO", "GLD"],
  },
  {
    id: "crypto-linked",
    name: "Crypto-linked stocks",
    thesis: "Companies whose business is crypto: a stablecoin issuer and a bitcoin holding company. No crypto itself.",
    tickers: ["CRCL", "MSTR"],
  },
];

/** Shown as locked cards until SaveEZ offers these tokens as SIP assets. */
export const COMING_SOON = ["Healthcare", "Clean energy", "Global stocks"];

export const assetOf = (ticker: string) => CATALOG.find((a) => a.ticker === ticker);
export const themeOf = (id: string) => THEMES.find((t) => t.id === id);
