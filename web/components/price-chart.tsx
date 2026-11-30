"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { TvFrame, type WidgetState } from "@/components/tradingview";
import { Button, RealBadge, Segmented, Skeleton, cx } from "@/components/ui";
import { DEFAULT_TIMEFRAME, NO_PUBLIC_CHART, TIMEFRAMES, tvEmbedUrl, tvSymbol, type ChartStyle } from "@/lib/charts";
import type { Asset } from "@/lib/contracts";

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

/** What the chart actually shows, in words, for the footer. */
function marketWords(asset: Asset, symbol: string) {
  return `Live market price of ${symbol}, the listed share ${asset.name} tracks. The Robinhood token is priced on chain by its own Chainlink feed, which pauses when the stock market is closed.`;
}

/**
 * Large real-market price chart with the owner's timeframes (Invest page only, per the design
 * spec). Drawn by TradingView inside a sandboxed iframe on TradingView's own origin, so its code
 * never runs in this page (audit W-06).
 * `testnetPrice` is no longer used (there are no test prices on Robinhood Chain); it stays optional so callers compile.
 */
export function PriceChart({ asset }: { asset: Asset; testnetPrice?: bigint }) {
  const symbol = tvSymbol(asset.symbol);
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
    return NO_PUBLIC_CHART.has(asset.symbol) ? (
      <p className="mt-5 rounded-[14px] border-2 border-outline bg-popover px-4 py-3 text-[13px] leading-relaxed text-muted">
        There is no chart for {asset.name} here yet. The {asset.symbol} token is priced on chain by its own Chainlink feed, which pauses when the stock market is closed.
      </p>
    ) : null;
  const src = tvEmbedUrl({ symbol, timeframeId: tf, style, dark });

  return (
    <section aria-labelledby="price-chart-title" className="mt-5 sm:rounded-[16px] sm:border-2 sm:border-outline sm:bg-popover sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id="price-chart-title" className="text-sm font-bold">
            {asset.name} price
          </h3>
          <RealBadge>Real market price</RealBadge>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="w-[9.5rem] shrink-0">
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
          <div className="basis-full sm:basis-auto sm:w-[26rem]">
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

      <div className="relative mt-4 h-60 w-full overflow-hidden rounded-xl sm:h-80" style={{ touchAction: "pan-y" }}>
        {state === "error" ? (
          <div className="grid h-full place-items-center rounded-[12px] border-2 border-dashed border-line-strong text-center text-[13px] text-muted">
            <div>
              <p>Chart unavailable right now. Buying still works.</p>
              <Button className="mt-3" size="sm" variant="ghost" onClick={() => setRetry((r) => r + 1)}>
                Try again
              </Button>
            </div>
          </div>
        ) : (
          <>
            {state !== "ready" && <Skeleton className="absolute inset-0 h-full w-full rounded-xl" />}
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

      <p className="mt-3 text-[11.5px] leading-relaxed text-muted">
        {marketWords(asset, symbol)}
        {state === "error" && " Chart by TradingView."}
      </p>
    </section>
  );
}
