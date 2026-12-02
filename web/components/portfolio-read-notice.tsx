"use client";

import { Button } from "./ui";
import type { Portfolio } from "@/lib/usePortfolio";

/**
 * The one message for failed balance reads (red audit I-03, R2-A04), shared by every page that uses
 * usePortfolio. It never says money buttons are off for everything when only one asset failed:
 * - shared reads failed (no `ready`): nothing can be acted on yet; Try again;
 * - only some assets failed (`failedAssets`): those assets are unknown, everything else (selling,
 *   repaying, withdrawing other assets) works as normal; Try again;
 * - a refresh failed but earlier numbers are there: they are shown as "from a moment ago".
 * A failed read is never shown as 0.
 */
export function PortfolioReadNotice({ p, networkName }: { p: Pick<Portfolio, "error" | "ready" | "failedAssets" | "retry">; networkName?: string }) {
  if (!p.error) return null;
  const where = networkName ? ` from ${networkName}` : "";
  const text = !p.ready
    ? `Your balances could not be read${where} just now. Nothing is lost; amounts show once they load.`
    : p.failedAssets.length === 0
      ? `Your balances could not be refreshed${where} just now, so the amounts shown are from a moment ago.`
      : `Could not read ${list(p.failedAssets)}${where} just now, so ${p.failedAssets.length === 1 ? "it shows" : "they show"} as unknown. Everything else works as normal.`;
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-sunken px-4 py-3">
      <p className="min-w-0 flex-1 text-small text-ink">{text}</p>
      <Button size="sm" variant="secondary" onClick={p.retry}>
        Try again
      </Button>
    </div>
  );
}

function list(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  if (items.length > 4) return `${items.slice(0, 3).join(", ")} and ${items.length - 3} more`;
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
