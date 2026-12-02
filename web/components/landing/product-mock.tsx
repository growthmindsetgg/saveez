import { DotGrid } from "@/components/charts/dot-grid";
import { AssetIcon, Badge, DeltaPill, KpiTile } from "@/components/ui";

/*
 * A desktop picture of the SaveEZ portfolio (DIRECTION-V3 7.1), built from the real components
 * (KpiTile, the plan dot grid, holdings rows) with sample numbers only. The "Sample data" badge sits
 * top left, so the crop at the stage's right and bottom edges never hides it. Nothing here moves,
 * nothing is interactive (inert), and screen readers get one plain description instead.
 */

const HOLDINGS = [
  { icon: "SPY", name: "S&P 500 ETF", ticker: "SPY", plan: "$50 every Friday", value: "$6,240.18", change: 5.2 },
  { icon: "NVDA", name: "NVIDIA", ticker: "NVDA", plan: "$25 every Monday", value: "$3,912.40", change: 8.1 },
  { icon: "AAPL", name: "Apple", ticker: "AAPL", plan: "One-time buy", value: "$2,327.74", change: -1.4 },
];

function Glyph({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

export function ProductMock() {
  return (
    <figure aria-label="Picture of the SaveEZ portfolio with sample data" className="relative m-0">
      {/* The light sheet on ink: a deep soft shadow and a white catch light on its top-left edge (R2, R4). */}
      <div inert aria-hidden data-catch="sheet" className="finish-catch w-[640px] select-none rounded-xl border border-line bg-canvas p-5 text-ink shadow-sheet-on-ink">
        <div className="flex items-center gap-3">
          <Badge tone="warn" dot>
            Sample data
          </Badge>
          <span className="text-caption text-muted">Personal / Portfolio</span>
        </div>
        <p className="mt-3 text-[22px] font-semibold leading-7 tracking-[-0.02em]">Portfolio</p>

        <div className="mt-4 grid grid-cols-3 gap-3">
          <KpiTile
            className="col-span-1 min-h-0! px-4! py-3!"
            label="Net worth"
            icon={<Glyph d="M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z" />}
            value={
              <>
                $12,480<span className="text-cents">.32</span>
              </>
            }
            sub="Put in $11,900.00"
            delta={<DeltaPill value={4.9}>4.9%</DeltaPill>}
          />
          <KpiTile
            className="min-h-0! px-4! py-3!"
            label="Plans running"
            icon={<Glyph d="M3.5 16.5 9 11l4 4 7.5-7.5M15 7.5h5.5V13" />}
            value="3"
            sub="Next buy Fri 9:00"
          />
          <KpiTile
            className="min-h-0! px-4! py-3!"
            label="Cash earning interest"
            icon={<Glyph d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13v8m-3-6h4.5a1.5 1.5 0 0 1 0 3h-3a1.5 1.5 0 0 0 0 3H15" />}
            value="$420.00"
            sub="In your vault"
          />
        </div>

        <div className="mt-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] gap-3">
          <section className="rounded-lg border border-line bg-surface p-4 shadow-xs">
            <div className="flex items-center gap-2">
              <AssetIcon icon="SPY" size={20} />
              <span className="text-small font-medium">SPY plan</span>
              <span className="ml-auto text-caption text-muted">$50 weekly</span>
            </div>
            <DotGrid className="mt-3" done={12} left={40} />
            <p className="mt-3 text-caption text-muted tabular-nums">12 of 52 buys, next Fri 9:00</p>
          </section>

          <section className="rounded-lg border border-line bg-surface shadow-xs">
            <div className="flex h-9 items-center justify-between border-b border-line px-4 text-caption font-medium text-muted">
              <span>Holdings</span>
              <span>Value</span>
            </div>
            <ul>
              {HOLDINGS.map((h) => (
                <li key={h.ticker} className="flex h-12 items-center gap-2.5 border-b border-line-soft px-4 last:border-0">
                  <AssetIcon icon={h.icon} size={24} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-small font-medium leading-4">{h.name}</span>
                    <span className="block truncate text-caption text-muted">{h.plan}</span>
                  </span>
                  <span className="figure text-small">{h.value}</span>
                  <DeltaPill value={h.change}>{Math.abs(h.change).toFixed(1)}%</DeltaPill>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </figure>
  );
}

/** The small floating card that overlaps the mock's left edge. Sample data, like the mock. */
export function NextBuyCard({ className = "" }: { className?: string }) {
  return (
    // The one glass chip in the product (FINISH-LAYER R11): smoked glass over the stage dot grid, an ink chip where blur is unsupported.
    <div aria-hidden className={`glass-smoke flex items-center gap-3 rounded-lg py-2.5 pl-2.5 pr-4 ${className}`}>
      <AssetIcon icon="SPY" size={32} />
      <span>
        <span className="block text-caption text-muted">Next buy</span>
        <span className="block text-small font-medium tabular-nums">SPY, $50, Fri 9:00</span>
      </span>
    </div>
  );
}
