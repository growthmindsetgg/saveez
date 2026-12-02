import Link from "next/link";
import { AssetIcon } from "@/components/ui";
import { cx } from "@/components/styles";
import { ASSETS, type AssetKind } from "@/lib/contracts";
import { IS_TESTNET } from "@/lib/network";

/** Every SaveEZ asset is a Robinhood stock token or a Robinhood ETF token. */
export const KIND_TAG: Record<AssetKind, string> = { stock: "Stock", fund: "ETF" };

/** The well-known names shown first; anything not in the list is left out. */
const PICKS = ["SPY", "QQQ", "NVDA", "AAPL", "GOOGL", "TSLA"];

/**
 * A calm, static row under the hero: six asset logos and how many more there are, linking to Markets.
 * Names only, no prices, so nothing here can be stale. Replaces the old moving marquee (LD-6).
 */
export function AssetStrip({ className = "" }: { className?: string }) {
  const shown = PICKS.map((icon) => ASSETS.find((a) => a.icon === icon)).filter((a) => a !== undefined);
  const more = ASSETS.length - shown.length;
  if (shown.length === 0) return null;
  return (
    <div className={cx("flex flex-wrap items-center gap-x-4 gap-y-2", className)}>
      <p className="text-small text-muted">
        {ASSETS.length} Robinhood stock and ETF tokens{IS_TESTNET ? " (test versions on testnet)" : ""}, including
      </p>
      {/* Logos and the Markets link travel together, so the link never wraps onto a line of its own. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <ul className="flex items-center gap-1" aria-label="Some of the tokens you can buy">
          {shown.map((a) => (
            <li key={a.symbol} title={`${a.name} (${a.kind === "fund" ? KIND_TAG.fund : KIND_TAG.stock})`}>
              <AssetIcon icon={a.icon} size={28} />
              <span className="sr-only">{a.name}</span>
            </li>
          ))}
        </ul>
        {more > 0 && (
          <Link
            href="/markets"
            className="hit whitespace-nowrap text-small font-medium text-brand-ink underline decoration-brand-ink/30 underline-offset-4 hover:decoration-brand-ink"
          >
            +{more} more on Markets
          </Link>
        )}
      </div>
    </div>
  );
}
