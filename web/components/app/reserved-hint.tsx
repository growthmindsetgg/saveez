"use client";

import { cx } from "@/components/ui";
import { fmtAsset } from "@/lib/format";
import type { Holding, ReservedBlock } from "@/lib/sell";

/**
 * The calm line under an amount that is above Available (lib/sell.ts reservedBlock): "Only X is available.
 * Y is held by your open orders." with one action that cancels the orders needed to free it. Cancelling is
 * an exit, so it is never gated by the attestation or the country check; only a connected wallet and no
 * other transaction in flight. Shared by the Sell page and Take assets out on Borrow.
 */
export function ReservedHint({ block, onCancel, disabled }: { block: ReservedBlock; onCancel: (ids: bigint[]) => void; disabled?: boolean }) {
  return (
    <span className="text-ink-soft">
      {block.text}{" "}
      {block.cancel && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => block.cancel && onCancel(block.cancel.ids)}
          className="hit font-medium text-brand-ink underline underline-offset-4 transition-colors hover:decoration-2 disabled:cursor-not-allowed disabled:text-faint disabled:no-underline"
        >
          {block.cancel.label}
        </button>
      )}
    </span>
  );
}

/**
 * Total, In open orders and Available of one asset, per place, the way an exchange shows a balance.
 * `rows` with an undefined holding show "…" (not read yet: never shown as 0).
 */
export function HoldingTable({ rows, symbol, decimals, className }: { rows: { label: string; h?: Holding; active?: boolean }[]; symbol: string; decimals: number; className?: string }) {
  const n = (v: bigint | undefined) => (v === undefined ? "…" : fmtAsset(v, decimals));
  return (
    <table className={cx("w-full text-caption tabular-nums", className)}>
      <caption className="sr-only">Your {symbol}: total, in open orders and available</caption>
      <thead>
        <tr className="text-muted">
          <th scope="col" className="py-1 pr-2 text-left font-medium">
            <span className="sr-only">Where</span>
          </th>
          <th scope="col" className="py-1 px-2 text-right font-medium">
            Total
          </th>
          <th scope="col" className="py-1 px-2 text-right font-medium">
            In open orders
          </th>
          <th scope="col" className="py-1 pl-2 text-right font-medium">
            Available
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-line">
        {rows.map((r) => (
          <tr key={r.label} className={r.active ? "text-ink" : "text-ink-soft"}>
            <th scope="row" className={cx("py-1.5 pr-2 text-left font-medium", r.active && "font-semibold")}>
              {r.label}
            </th>
            <td className="py-1.5 px-2 text-right">{n(r.h?.total)}</td>
            <td className="py-1.5 px-2 text-right">{n(r.h?.reserved)}</td>
            <td className={cx("py-1.5 pl-2 text-right", r.active && "font-semibold")}>{n(r.h?.available)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
