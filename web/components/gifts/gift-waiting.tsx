"use client";

import Link from "next/link";
import { buttonClass } from "@/components/ui";
import { fmtUsdc } from "@/lib/format";
import { CASH } from "@/lib/network";
import { usePendingGifts } from "@/lib/gifts/useGifts";
import { useNames } from "@/lib/useAccount";
import { GiftBoxArt } from "./gift-box";

/**
 * Portfolio: "You have a gift to open" while this wallet has an unopened, unexpired gift. Renders
 * nothing otherwise. Flat (it sits on a money screen): a still box, no idle bob, and an ink button so
 * the screen's one chartreuse primary stays with the main action. The opening itself is the Poster moment.
 */
export function GiftWaitingCard({ address }: { address: string }) {
  const { list, count } = usePendingGifts(address);
  const names = useNames(list.map((g) => g.sender));
  if (count === 0) return null;
  const first = list[0];
  const total = list.reduce((s, g) => s + g.usdc, 0n);
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-line bg-surface p-4 sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <div className="gift-stage shrink-0" data-phase="still">
          <GiftBoxArt small />
        </div>
        <div className="min-w-0">
          <div className="text-subhead font-semibold text-ink">{count === 1 ? "You have a gift to open" : `You have ${count} gifts to open`}</div>
          <div className="mt-0.5 text-small text-muted">
            {count === 1 ? `From ${names.display(first.sender)}, $${fmtUsdc(first.usdc)}` : `$${fmtUsdc(total)} in all`} · {CASH.symbol}, bought into your vault when opened
          </div>
        </div>
      </div>
      <Link href="/gifts" className={buttonClass("secondary", "md")}>
        Open
      </Link>
    </div>
  );
}

/** The count for the menu badge, or nothing when there is no gift to open. Neutral, never chartreuse (counts stay quiet). */
export function GiftBadge({ address }: { address?: string }) {
  const { count } = usePendingGifts(address);
  if (!count) return null;
  return (
    <span
      className="ml-auto mr-1 grid h-5 min-w-5 place-items-center rounded-sm border border-line bg-sunken px-1.5 text-caption font-semibold text-ink-soft tabular-nums"
      aria-label={`${count} to open`}
    >
      {count}
    </span>
  );
}
