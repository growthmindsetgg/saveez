"use client";

import type { ReactNode } from "react";
import { useViewer } from "@/components/providers";
import { Skeleton } from "@/components/ui";
import { ConnectButton } from "./connect-button";

/**
 * The signed-out notice with its own Connect button (red audit W-04), so no page says "Connect a
 * wallet" without a way to do it (phones included, where the shell's button sits in the menu sheet).
 * - Connected (or a read-only "?view=" page): renders nothing.
 * - A saved wallet is being restored on page load (viewer.connecting): a quiet placeholder of the same
 *   height, so a reload never flashes the prompt (red audit W-05).
 * - Otherwise: the line of text and the shared ConnectButton.
 *
 * Use: <SignedOutNotice>Connect a wallet to invest.</SignedOutNotice>
 */
export function SignedOutNotice({ children }: { children: ReactNode }) {
  const viewer = useViewer();
  if (viewer.address) return null;
  if (viewer.connecting) return <Skeleton className="h-[58px] rounded-lg" label="Connecting your wallet" />;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-sunken px-3.5 py-3">
      <p className="min-w-0 flex-1 text-small text-ink">{children}</p>
      <ConnectButton size="sm" />
    </div>
  );
}
