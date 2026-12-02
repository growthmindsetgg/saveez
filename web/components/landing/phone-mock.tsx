import { AssetIcon, Badge } from "@/components/ui";

const HOLDINGS = [
  { icon: "SPY", name: "S&P 500 ETF (SPY)", plan: "$50 every Friday", value: "$318.40" },
  { icon: "NVDA", name: "NVIDIA (NVDA)", plan: "One-time buy", value: "$221.60" },
];

/**
 * A phone-shaped picture of the app's portfolio view with sample numbers: the vault total, two
 * holdings and the next buy. Calm on purpose: no XP, no streak, nothing moves. The bezel radius is
 * the one place outside the radius scale (docs/DESIGN.md 3.4).
 */
export function PhoneMock() {
  return (
    <figure aria-label="Picture of the SaveEZ portfolio with sample data" className="mx-auto w-full max-w-[320px]">
      <div className="rounded-[38px] border-2 border-rim bg-outline p-2">
        <div className="relative overflow-hidden rounded-[30px] bg-canvas">
          {/* Notch */}
          <div aria-hidden className="absolute left-1/2 top-2 h-5 w-24 -translate-x-1/2 rounded-full bg-outline" />
          <div className="space-y-3 px-4 pb-5 pt-10">
            <div className="flex items-center justify-between gap-2">
              <span className="text-small font-semibold text-ink">Your vault</span>
              <Badge tone="warn">Sample data</Badge>
            </div>

            <div className="rounded-lg border border-line bg-surface p-4">
              <div className="text-caption font-medium text-muted">Total value</div>
              <div className="figure mt-1 text-display-2 text-ink">
                $540<span className="text-cents">.00</span>
              </div>
              <div className="mt-2 text-caption text-muted tabular-nums">You put in $500.00 over 6 weeks</div>
            </div>

            <ul className="divide-y divide-line-soft rounded-lg border border-line bg-surface px-4">
              {HOLDINGS.map((h) => (
                <li key={h.icon} className="flex items-center gap-3 py-3">
                  <AssetIcon icon={h.icon} size={32} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-small font-semibold text-ink">{h.name}</span>
                    <span className="block truncate text-caption text-muted">{h.plan}</span>
                  </span>
                  <span className="figure text-small text-ink">{h.value}</span>
                </li>
              ))}
            </ul>

            <div className="flex items-center justify-between rounded-lg bg-sunken px-4 py-3">
              <span className="text-small font-medium text-ink-soft">Next buy</span>
              <span className="figure text-small text-ink">Fri, 9:00</span>
            </div>
          </div>
        </div>
      </div>
    </figure>
  );
}
