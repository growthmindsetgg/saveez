/**
 * Real market price charts, drawn by TradingView's hosted chart page inside a sandboxed iframe
 * (components/tradingview.tsx). TradingView's code runs only on TradingView's own origin: never in
 * SaveEZ's page, so it cannot reach the wallet, SaveEZ's cookies, storage or APIs (audit W-06).
 *
 * The charts show the listed share (for example Apple on Nasdaq), not the Robinhood token itself, so
 * every chart is labelled as the underlying market price. No API key is needed. TradingView draws its own
 * attribution inside the frame.
 *
 * No imports, so it can be unit tested (charts.test.ts).
 */

/** TradingView's hosted chart page. The only chart origin, also listed in the security policy (frame-src). */
export const TV_EMBED_ORIGIN = "https://s.tradingview.com";
export const TV_EMBED_URL = `${TV_EMBED_ORIGIN}/widgetembed/`;

/**
 * TradingView symbol of the listed share or ETF each Robinhood token tracks, keyed on the SaveEZ asset
 * symbol (lib/contracts.ts). Exchange prefixes are TradingView's: NYSE Arca ETFs use "AMEX:".
 * Not checked against TradingView's symbol search by script (it refuses automated requests); a wrong
 * prefix only makes TradingView show "symbol not found" inside its own frame.
 */
export const TV_SYMBOLS: Record<string, string> = {
  NVDA: "NASDAQ:NVDA",
  SPY: "AMEX:SPY",
  MSTR: "NASDAQ:MSTR",
  QQQ: "NASDAQ:QQQ",
  META: "NASDAQ:META",
  CRCL: "NYSE:CRCL",
  GOOGL: "NASDAQ:GOOGL",
  TSLA: "NASDAQ:TSLA",
  USO: "AMEX:USO",
  COIN: "NASDAQ:COIN",
  AAPL: "NASDAQ:AAPL",
  MU: "NASDAQ:MU",
  AMZN: "NASDAQ:AMZN",
  AMD: "NASDAQ:AMD",
  PLTR: "NASDAQ:PLTR",
  INTC: "NASDAQ:INTC",
  MSFT: "NASDAQ:MSFT",
  GME: "NYSE:GME",
  SLV: "AMEX:SLV",
  SGOV: "AMEX:SGOV",
  DELL: "NYSE:DELL",
};

/** Assets whose listing we could not confirm on TradingView (SpaceX): the chart is left out. */
export const NO_PUBLIC_CHART = new Set(["SPCX"]);

/** `range` empty means "let the candle size decide the window" (a window can override the candle size). */
export type Timeframe = { id: string; label: string; interval: string; range: string };

/**
 * the owner's timeframes. The short ones set the candle size (1 minute, 5 minutes, 1 hour, 1 day,
 * 1 week, 1 month) over a window that suits it; 1Y and 5Y set the window. `interval` and `range`
 * use TradingView's own values (ranges: 1D, 5D, 1M, 3M, 6M, 12M, 60M, ALL).
 */
export const TIMEFRAMES: Timeframe[] = [
  { id: "1m", label: "1m", interval: "1", range: "" },
  { id: "5m", label: "5m", interval: "5", range: "" },
  { id: "1h", label: "1H", interval: "60", range: "" },
  { id: "1d", label: "1D", interval: "1D", range: "" },
  { id: "1w", label: "1W", interval: "1W", range: "" },
  { id: "1mo", label: "1M", interval: "1M", range: "" },
  { id: "1y", label: "1Y", interval: "1D", range: "12M" },
  { id: "5y", label: "5Y", interval: "1W", range: "60M" },
];

export const DEFAULT_TIMEFRAME = "1d";

export const tvSymbol = (assetSymbol: string): string | undefined => TV_SYMBOLS[assetSymbol];
export const timeframe = (id: string): Timeframe => TIMEFRAMES.find((t) => t.id === id) ?? TIMEFRAMES[3];

export type ChartStyle = "area" | "candles";

/** TradingView's interval codes for the hosted chart page ("1D" there is "D"). */
const EMBED_INTERVAL: Record<string, string> = { "1D": "D", "1W": "W", "1M": "M" };

/**
 * The iframe address for one chart. Only fixed, known values go into it: the symbol must be one of
 * TV_SYMBOLS and the timeframe one of TIMEFRAMES, so nothing a visitor types reaches the URL.
 */
export function tvEmbedUrl(p: { symbol: string; timeframeId: string; style: ChartStyle; dark?: boolean }): string | null {
  if (!Object.values(TV_SYMBOLS).includes(p.symbol)) return null;
  const t = timeframe(p.timeframeId);
  const q = new URLSearchParams({
    symbol: p.symbol,
    interval: EMBED_INTERVAL[t.interval] ?? t.interval,
    style: p.style === "candles" ? "1" : "3",
    theme: p.dark ? "dark" : "light",
    timezone: "Etc/UTC",
    locale: "en",
    hidesidetoolbar: "1",
    hidetoptoolbar: "1",
    symboledit: "0",
    saveimage: "0",
    withdateranges: "0",
    hidevolume: "1",
  });
  if (t.range) q.set("range", t.range);
  return `${TV_EMBED_URL}?${q}`;
}
