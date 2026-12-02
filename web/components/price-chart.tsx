"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { TvFrame, type WidgetState } from "@/components/tradingview";
import { Badge, Button, RealBadge, Segmented, Skeleton, TestDataBadge, cx } from "@/components/ui";
import { DEFAULT_TIMEFRAME, NO_PUBLIC_CHART, TIMEFRAMES, tvEmbedUrl, tvSymbol, type ChartStyle } from "@/lib/charts";
import type { Asset } from "@/lib/contracts";
import { fmtPrice } from "@/lib/format";
import { IS_TESTNET } from "@/lib/network";

const SPOKEN: Record<string, string> = {
  "1m": "1 minute",
  "5m": "5 minutes",
  "1h": "1 hour",
  "1d": "1 day",
  "1w": "1 week",
  "1mo": "1 month",
  "1y": "1 year",
  "5y": "5 years",
};
const TF_KEY = "saveez-chart-timeframe";
const STYLE_KEY = "saveez-chart-style";

/** True when the page shows the dark theme (data-theme on <html>, else the system setting). */
function readDark() {
  const set = document.documentElement.dataset.theme;
  if (set === "dark" || set === "light") return set === "dark";
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}
function subscribeDark(onChange: () => void) {
  const mo = new MutationObserver(onChange);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
  mq?.addEventListener("change", onChange);
  return () => {
    mo.disconnect();
    mq?.removeEventListener("change", onChange);
  };
}

/**
 * What the chart actually shows, in words, for the footer. On testnet the tokens are SaveEZ's own test
 * tokens priced by a settable test feed, so the chart (the listed share) can differ from what a buy uses.
 */
function marketWords(asset: Asset, symbol: string) {
  if (IS_TESTNET)
    return `Market price of ${symbol}, the listed share ${asset.realTicker}. On this test network, buys use a test price feed that can differ from this chart.`;
  return `Live market price of ${symbol}, the listed share ${asset.name} tracks. The Robinhood token is priced on chain by its own Chainlink feed, which pauses when the stock market is closed.`;
}

/** How the token itself is priced on chain, for the no-chart message. */
const feedWords = (asset: Asset) =>
  IS_TESTNET
    ? `On this test network the ${asset.symbol} token is priced by a test price feed.`
    : `The ${asset.symbol} token is priced on chain by its own Chainlink feed, which pauses when the stock market is closed.`;

/**
 * Large market price chart of the listed share with the owner's timeframes (Invest page only, per the
 * design spec). Drawn by TradingView inside a sandboxed iframe on TradingView's own origin, so its code
 * never runs in this page (audit W-06). Looked up by the real ticker, so testnet tokens (tAAPL) show
 * the AAPL chart.
 *
 * Testnet honesty (audit BR-1): never a "Real" badge there. It says "Test data" (TestDataBadge), that the chart is
 * the listed share and not the test feed, and shows the test feed price (`testnetPrice`) next to it.
 */
export function PriceChart({ asset, testnetPrice }: { asset: Asset; testnetPrice?: bigint }) {
  const symbol = tvSymbol(asset.realTicker);
  const [tf, setTf] = useState(DEFAULT_TIMEFRAME);
  const [style, setStyle] = useState<ChartStyle>("area");
  const [state, setState] = useState<WidgetState>("waiting");
  const [retry, setRetry] = useState(0);
  const dark = useSyncExternalStore(subscribeDark, readDark, () => false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(TF_KEY);
      // Saved choices are read after mount (localStorage is browser-only), so the first render matches the server.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved && TIMEFRAMES.some((t) => t.id === saved)) setTf(saved);
      const savedStyle = localStorage.getItem(STYLE_KEY);
      if (savedStyle === "area" || savedStyle === "candles") setStyle(savedStyle);
    } catch {
      /* private mode: keep the default */
    }
  }, []);

  function choose(id: string) {
    setTf(id);
    try {
      localStorage.setItem(TF_KEY, id);
    } catch {
      /* ignore */
    }
  }

  function chooseStyle(s: ChartStyle) {
    setStyle(s);
    try {
      localStorage.setItem(STYLE_KEY, s);
    } catch {
      /* ignore */
    }
  }

  if (!symbol)
    return NO_PUBLIC_CHART.has(asset.realTicker) ? (
      <p className="rounded-lg bg-sunken px-4 py-3 text-small text-muted">
        There is no chart for {asset.name} here yet. {feedWords(asset)}
      </p>
    ) : null;
  const src = tvEmbedUrl({ symbol, timeframeId: tf, style, dark });

  return (
    <section aria-labelledby="price-chart-title">
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id="price-chart-title" className="text-subhead font-semibold text-ink">
            {asset.name} price
          </h3>
          {IS_TESTNET ? (
            <>
              <TestDataBadge />
              <Badge>Listed share price, not the test feed</Badge>
            </>
          ) : (
            <RealBadge>Real market price</RealBadge>
          )}
        </div>
        {IS_TESTNET && testnetPrice !== undefined && (
          <p className="text-small text-muted">
            Test feed price used for buys: <span className="figure text-ink">${fmtPrice(testnetPrice)}</span>
          </p>
        )}
        <div className="flex w-full flex-wrap items-center gap-2">
          <div className="w-38 shrink-0">
            <Segmented
              value={style}
              onChange={chooseStyle}
              ariaLabel="Chart style"
              compact
              options={[
                { value: "area", label: "Line" },
                { value: "candles", label: "Candles", ariaLabel: "Candlesticks" },
              ]}
            />
          </div>
          <div className="min-w-0 flex-1 basis-full sm:basis-64">
            <Segmented
              value={tf}
              onChange={choose}
              ariaLabel="Chart timeframe"
              compact
              options={TIMEFRAMES.map((x) => ({ value: x.id, label: x.label, ariaLabel: SPOKEN[x.id] }))}
            />
          </div>
        </div>
      </div>

      <div className="relative mt-4 h-60 w-full overflow-hidden rounded-md sm:h-80" style={{ touchAction: "pan-y" }}>
        {state === "error" ? (
          // The chart frame did not load (TradingView unreachable from this network, or blocked): a calm,
          // designed state instead of a blank box. Prices for buying come from the feed, not from here.
          <div className="flex h-full flex-col items-center justify-center rounded-md bg-sunken px-6 text-center">
            <span aria-hidden className="grid h-10 w-10 place-items-center rounded-full bg-surface text-icon-quiet shadow-xs">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3.5 16.5 9 11l4 4 7.5-7.5M3.5 20.5h17" />
              </svg>
            </span>
            <p className="mt-3 text-[15px] font-semibold leading-[22px] text-ink">Chart unavailable right now</p>
            <p className="mt-1 max-w-[40ch] text-small text-muted">The price chart could not load. Buying still works: every buy is checked against the on-chain price feed.</p>
            <Button className="mt-4" size="sm" variant="secondary" onClick={() => setRetry((r) => r + 1)}>
              Try again
            </Button>
          </div>
        ) : (
          <>
            {state !== "ready" && (
              <div className="absolute inset-0">
                <Skeleton className="h-full w-full rounded-md" />
                <span className="absolute inset-0 grid place-items-center text-small text-muted">Loading chart…</span>
              </div>
            )}
            {src && (
              <TvFrame
                key={`${src}#${retry}`}
                src={src}
                title={`${asset.name} price chart by TradingView`}
                className={cx("h-full w-full transition-opacity duration-150", state === "ready" ? "opacity-100" : "opacity-0")}
                onState={setState}
              />
            )}
          </>
        )}
      </div>

      <p className="mt-3 text-caption text-muted">
        {marketWords(asset, symbol)}
        {state === "error" && " Chart by TradingView."}
      </p>
    </section>
  );
}
