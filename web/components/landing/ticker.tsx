import { AssetIcon } from "@/components/ui";
import { ASSETS, type AssetKind } from "@/lib/contracts";
import { MarqueeBand } from "./marquee";

/** Every SaveEZ asset is a Robinhood stock token or a Robinhood ETF token. */
export const KIND_TAG: Record<AssetKind, string> = { stock: "Stock", fund: "ETF" };

function Items({ hidden = false }: { hidden?: boolean }) {
  return (
    // The second copy only exists to make the loop seamless: hidden from screen readers, and gone
    // when motion is reduced (the strip then scrolls by hand instead of looping).
    <ul className={hidden ? "flex shrink-0 items-center motion-reduce:hidden" : "flex shrink-0 items-center"} aria-hidden={hidden || undefined}>
      {ASSETS.map((a) => (
        <li key={a.symbol} className="flex shrink-0 items-center gap-2.5 px-5">
          <AssetIcon icon={a.icon} size={32} />
          <span className="text-[15px] font-extrabold">{a.symbol}</span>
          <span className="text-[13px] font-semibold">{a.name}</span>
          <span className="rounded-[7px] border-2 border-outline bg-surface px-1.5 text-[11px] font-bold leading-[18px] text-ink">
            {a.kind === "fund" ? KIND_TAG.fund : KIND_TAG.stock}
          </span>
          <span aria-hidden className="ml-3 h-2.5 w-2.5 rotate-45 bg-outline" />
        </li>
      ))}
    </ul>
  );
}

/** Endless strip of the Robinhood tickers you can buy, with a pause button. Names and kinds only: no prices, so nothing here can be stale. */
export function AssetTicker() {
  return (
    <MarqueeBand label="Robinhood stock and ETF tokens you can buy">
      <div className="fx-marquee">
        <Items />
        <Items hidden />
      </div>
    </MarqueeBand>
  );
}
