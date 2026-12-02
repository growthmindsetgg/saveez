import type { CSSProperties, ReactNode } from "react";
import { DotGrid } from "@/components/charts/dot-grid";
import { LogoMark } from "@/components/shell";
import { cx } from "@/components/styles";
import { AssetIcon, Badge, DeltaPill, KpiTile } from "@/components/ui";

/*
 * The landing hero's picture of the product (DIRECTION-V3 7.1, FINISH-LAYER R6/R7): a complete app window,
 * never cropped. A title bar, the ink rail and the light sheet with the real components (KpiTile, the
 * plan dot grid, holdings rows), sample numbers only and the "Sample data" badge top left. The desktop
 * window is drawn at a fixed design size (WINDOW_W x WINDOW_H, mirrored as --mock-w / --mock-h on
 * .hero-stage in globals.css) and scaled per breakpoint to fit its stage, so its edges are always in view. Phones get a narrower one-column window instead of a
 * tiny scaled copy. Nothing here moves or is interactive (inert); screen readers get one description.
 */

/** Design size of the desktop window in CSS px. Keep in step with .hero-stage in globals.css. */
export const WINDOW_W = 720;
export const WINDOW_H = 452;

const HOLDINGS = [
  { icon: "SPY", name: "S&P 500 ETF", plan: "$50 every Friday", value: "$6,240.18", change: 5.2 },
  { icon: "NVDA", name: "NVIDIA", plan: "$25 every Monday", value: "$3,912.40", change: 8.1 },
  { icon: "AAPL", name: "Apple", plan: "One-time buy", value: "$2,327.74", change: -1.4 },
];

function Glyph({ d, size = 16 }: { d: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

const G = {
  grid: "M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z",
  up: "M3.5 16.5 9 11l4 4 7.5-7.5M15 7.5h5.5V13",
  down: "M3.5 7.5 9 13l4-4 7.5 7.5M15 16.5h5.5V11",
  bars: "M4 20V10M10 20V4M16 20v-7M21 20H3",
  bank: "M3 9.5 12 4.5l9 5M5.5 11v6M10 11v6M14 11v6M18.5 11v6M3.5 20h17",
  gift: "M4 11h16v9H4zM3 7.5h18V11H3zM12 7.5V20M12 7.5c-1.5-3-5-3.5-5-1s3.5 1 5 1Zm0 0c1.5-3 5-3.5 5-1s-3.5 1-5 1Z",
  coin: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13v8m-3-6h4.5a1.5 1.5 0 0 1 0 3h-3a1.5 1.5 0 0 0 0 3H15",
};

/** The window's title bar: three quiet dots and the page name. Neutral, so it reads as a frame, not a brand. */
function TitleBar({ title }: { title: string }) {
  return (
    <div className="relative flex h-9 shrink-0 items-center px-3.5">
      <span className="flex gap-1.5">
        <i className="h-2.5 w-2.5 rounded-full bg-rail-active" />
        <i className="h-2.5 w-2.5 rounded-full bg-rail-active" />
        <i className="h-2.5 w-2.5 rounded-full bg-rail-active" />
      </span>
      <span className="absolute inset-x-0 text-center text-[11px] font-medium tracking-[0.01em] text-rail-muted">{title}</span>
    </div>
  );
}

/** The ink rail, as in the real app: the logo, nav icons, the active one lit in chartreuse. */
function MiniRail() {
  const items = [G.grid, G.up, G.down, G.bars, G.bank, G.gift];
  return (
    <div className="flex w-[52px] shrink-0 flex-col items-center gap-1 pb-3 pt-1.5">
      <LogoMark size={22} onInk />
      <div className="mt-3 grid gap-1">
        {items.map((d, i) => (
          <span key={i} className={cx("relative grid h-8 w-8 place-items-center rounded-md", i === 0 ? "bg-rail-active text-brand" : "text-rail-muted")}>
            {i === 0 && <i className="absolute -left-[9px] top-1/2 h-3.5 w-0.5 -translate-y-1/2 rounded-full bg-brand" />}
            <Glyph d={d} />
          </span>
        ))}
      </div>
      <span className="mt-auto h-6 w-6 rounded-full bg-rail-active" />
    </div>
  );
}

function SheetHeader() {
  return (
    <>
      <div className="flex items-center gap-2.5">
        <Badge tone="warn" dot>
          Sample data
        </Badge>
        <span className="text-caption text-muted">Personal / Portfolio</span>
      </div>
      <p className="mt-2.5 text-[22px] font-semibold leading-7 tracking-[-0.022em]">Portfolio</p>
    </>
  );
}

function NetWorthTile({ className = "" }: { className?: string }) {
  return (
    <KpiTile
      className={cx("min-h-0! px-4! py-3!", className)}
      label="Net worth"
      icon={<Glyph d={G.grid} />}
      value={
        <>
          $12,480<span className="text-cents">.32</span>
        </>
      }
      sub="Put in $11,900"
      delta={<DeltaPill value={4.9}>4.9%</DeltaPill>}
    />
  );
}

function PlanCard({ className = "" }: { className?: string }) {
  return (
    <section className={cx("surface-card flex flex-col rounded-lg p-4", className)}>
      <div className="flex items-center gap-2">
        <AssetIcon icon="SPY" size={20} />
        <span className="text-small font-medium">SPY plan</span>
        <span className="ml-auto whitespace-nowrap text-caption text-muted">$50 weekly</span>
      </div>
      <DotGrid className="mt-3" done={12} left={40} />
      <p className="mt-3 text-caption text-muted tabular-nums">12 of 52 buys, next Fri 9:00</p>
      <div className="mt-auto pt-3">
        <div className="flex items-center justify-between border-t border-line-soft pt-2.5 text-caption">
          <span className="text-muted">Put in so far</span>
          <span className="figure text-ink">$600.00</span>
        </div>
      </div>
    </section>
  );
}

function HoldingsCard({ rows = HOLDINGS.length, className = "" }: { rows?: number; className?: string }) {
  return (
    <section className={cx("surface-card rounded-lg", className)}>
      <div className="flex h-9 items-center justify-between border-b border-line px-4 text-caption font-medium text-muted">
        <span>Holdings</span>
        <span>Value</span>
      </div>
      <ul>
        {HOLDINGS.slice(0, rows).map((h) => (
          <li key={h.icon} className="flex h-12 items-center gap-2.5 border-b border-line-soft px-4 last:border-0">
            <AssetIcon icon={h.icon} size={24} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-small font-medium leading-4">{h.name}</span>
              <span className="block truncate text-caption text-muted">{h.plan}</span>
            </span>
            <span className="figure whitespace-nowrap text-small">{h.value}</span>
            <DeltaPill value={h.change}>{Math.abs(h.change).toFixed(1)}%</DeltaPill>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The window frame: lacquered ink with a catch light, a deep soft shadow, and the light sheet set into it. */
function WindowFrame({
  title,
  rail,
  children,
  className = "",
  sheetClassName = "",
  style,
}: {
  title: string;
  rail: boolean;
  children: ReactNode;
  className?: string;
  sheetClassName?: string;
  style?: CSSProperties;
}) {
  return (
    <div inert aria-hidden className={cx("product-window finish-catch flex select-none flex-col rounded-xl", className)} style={style}>
      <TitleBar title={title} />
      <div className="flex min-h-0 flex-1 pb-1.5 pr-1.5">
        {rail ? <MiniRail /> : <span className="w-1.5 shrink-0" />}
        <div data-catch="sheet" className={cx("finish-catch min-w-0 flex-1 rounded-[10px] bg-canvas p-4 text-ink", sheetClassName)}>
          {children}
        </div>
      </div>
    </div>
  );
}

/** The desktop window at its design size; .stage-scale scales it to the stage. */
export function ProductMock() {
  return (
    <figure aria-label="Picture of the SaveEZ portfolio with sample data" className="m-0">
      <WindowFrame title="SaveEZ" rail sheetClassName="flex flex-col" style={{ width: WINDOW_W, height: WINDOW_H }}>
        <SheetHeader />
        <div className="mt-3.5 grid grid-cols-3 gap-3">
          <NetWorthTile />
          <KpiTile className="min-h-0! px-4! py-3!" label="Plans running" icon={<Glyph d={G.up} />} value="3" sub="Next buy Fri 9:00" />
          <KpiTile className="min-h-0! px-4! py-3!" label="Earning interest" icon={<Glyph d={G.coin} />} value="$420.00" sub="Idle cash in your vault" />
        </div>
        <div className="mt-3 grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] gap-3">
          <PlanCard />
          <HoldingsCard />
        </div>
      </WindowFrame>
    </figure>
  );
}

/** The phone version: the same window, one column, no rail. Complete at 320px and up. */
export function ProductMockCompact() {
  return (
    <figure aria-label="Picture of the SaveEZ portfolio with sample data" className="m-0">
      <WindowFrame title="SaveEZ" rail={false} className="w-full">
        <SheetHeader />
        <NetWorthTile className="mt-3" />
        <PlanCard className="mt-3" />
      </WindowFrame>
    </figure>
  );
}

/** The small floating card that rests on the window's title bar. Sample data, like the window. */
export function NextBuyCard({ className = "" }: { className?: string }) {
  return (
    // The one glass chip in the product (FINISH-LAYER R11): smoked glass over the stage dot grid, an ink chip where blur is unsupported.
    <div aria-hidden className={`glass-smoke flex items-center gap-3 rounded-lg py-2.5 pl-2.5 pr-4 ${className}`}>
      <AssetIcon icon="SPY" size={32} />
      <span>
        <span className="block text-caption text-muted">Next buy</span>
        <span className="block whitespace-nowrap text-small font-medium tabular-nums">SPY, $50, Fri 9:00</span>
      </span>
    </div>
  );
}
