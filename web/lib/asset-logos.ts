/**
 * Asset logos: one small local file per Robinhood ticker in public/logos (no third-party request per
 * page view, no CSP change). Keyed on the asset's `icon` (the real Robinhood ticker, lib/contracts.ts),
 * so testnet tokens (tAAPL...) reuse the real logos. Every file is already drawn for the circle:
 * trimmed, centred with optical padding, transparent outside the mark (or a disc of the brand's own
 * colour), so AssetIcon only clips it to a circle on a light plate. Sources and licences per file:
 * public/logos/SOURCES.md. Logos identify the company or fund issuer behind the token (nominative use);
 * the tokens themselves are issued by Robinhood. Tickers without a file get the designed fallback.
 */

/** Single-path SVGs rebuilt from Simple Icons (CC0), in the brand colour. */
const SVG = `
  NVDA META TSLA AAPL AMD PLTR INTC ANT TTWO BA BB UPS QCOM V ZM SMCI PANW CSCO PATH
`;

/** 96 by 96 PNGs (company or issuer site icons and Wikimedia Commons logos, normalised). */
const PNG = `
  SPY SPCX MSTR QQQ CRCL GOOGL USO COIN MU AMZN MSFT GME SLV SGOV DELL GLD HIMS RDDT AMC MRNA SNDK AVGO
  COST BE DJT CRWV NBIS GLXY ORCL LLY NFLX NU F PENG RIVN RBLX QUBT FIG JNJ USAR PFE SKHY MCD IBM TTEQ NET
  LULU SNAP SNOW LITE SHOP ASML VTI WYFI MRVL PYPL DIS LMT DDOG IREN HPE SOXX EWY INDA AMAT SCHD NNE KSS
  AAOI TE CBRS FICO FLY LRCX RKLB ASTS CRM P CIEN ON APLD TEAM QBTS SATS FIX MTSI RUN WDAY CRWD CCL PR JPM
  GE FUTU RCAT RGTI TSEM INTU ELF VST FISV CVNA AXTI MOD OUST BND CEG ALAB TEM BULL CLOV SIMO WDC CLSK
  POWL TER CLS SLS CRDO VRT NOW XLK AMBA JOBY PWR ZS SHY SMR SOUN POET APP AEIS KTOS JBL BMNR ANET CTSH PL
  IONQ NVTS COHR GEV AUR NAVN INOD MPWR LUNR ABCL AXON EWT FTNT VSAT ADBE XNDU RDW UBER OKLO FLNC SOFI
  DOCN WULF TTD HWM CELH SPMO AMKR HII AVAV MDB KLAC ZETA
`;

const words = (s: string) => s.split(/\s+/).filter(Boolean);

/** Ticker -> file type, for every ticker with a real logo. */
export const LOGO_FILES: Readonly<Record<string, "svg" | "png">> = Object.freeze({
  ...Object.fromEntries(words(PNG).map((t) => [t, "png" as const])),
  ...Object.fromEntries(words(SVG).map((t) => [t, "svg" as const])),
});

/** Public path of a ticker's logo, or undefined when it uses the designed fallback. */
export function logoSrc(ticker: string | undefined): string | undefined {
  if (!ticker) return undefined;
  const ext = LOGO_FILES[ticker];
  return ext ? `/logos/${ticker}.${ext}` : undefined;
}
