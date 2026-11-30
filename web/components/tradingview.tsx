"use client";

import { useEffect, useRef, useState } from "react";

export type WidgetState = "waiting" | "loading" | "ready" | "error";

/**
 * A TradingView chart in a sandboxed, cross-origin iframe (audit W-06). TradingView's script runs
 * only inside the frame, on TradingView's own origin, never in SaveEZ's page: it cannot reach
 * SaveEZ's wallet connection (window.ethereum of this page), localStorage, cookies or APIs, or
 * navigate the SaveEZ tab (no allow-top-navigation). A wallet extension may still inject its own
 * provider into the frame, but any request from there shows TradingView's origin, not SaveEZ's.
 * The page's CSP allows only this origin in frame-src and no TradingView script at all.
 *
 * Why `allow-same-origin` is set: without it the frame gets an opaque origin, and TradingView's chart
 * page then renders nothing (checked in a browser on 2026-11-29, from a neutral parent page with these
 * exact attributes and `frame-src https://s.tradingview.com`). The flag keeps the frame on its own
 * origin (https://s.tradingview.com), which is a different site from SaveEZ, so it grants no access
 * to SaveEZ. The risky pair (allow-scripts with allow-same-origin) only matters for frames that load
 * the embedding site's own origin, which this one never does.
 *
 * The frame is mounted once the box scrolls into view, so pages do not load charts they never show.
 */
export const CHART_SANDBOX = "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox";

/** How long to wait for the frame before showing the "chart unavailable" message. */
const LOAD_TIMEOUT_MS = 15_000;

export function TvFrame({ src, title, className, onState }: { src: string; title: string; className?: string; onState?: (s: WidgetState) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const loaded = useRef<string | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el || visible) return;
    // Very old browsers without IntersectionObserver: show the chart straight away.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (typeof IntersectionObserver === "undefined") return setVisible(true);
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setVisible(true), { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    onState?.("loading");
    const timer = window.setTimeout(() => loaded.current !== src && onState?.("error"), LOAD_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
    // onState is a callback from the parent; restarting only when the address changes is intended.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, src]);

  return (
    <div ref={box} className={className}>
      {visible && (
        <iframe
          key={src}
          src={src}
          title={title}
          sandbox={CHART_SANDBOX}
          referrerPolicy="no-referrer"
          loading="lazy"
          allow=""
          className="block h-full w-full border-0"
          onLoad={() => {
            loaded.current = src;
            onState?.("ready");
          }}
        />
      )}
    </div>
  );
}
