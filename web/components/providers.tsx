"use client";

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FocusModality } from "@/components/focus-modality";
import { isAddress } from "viem";
import { WagmiProvider, useAccount } from "wagmi";
import { config } from "@/lib/wagmi";
import type { Address } from "@/lib/contracts";
import { hadWalletSession, restorePhase } from "@/lib/wallet-connectors";
import { AnalyticsBeacon } from "./analytics-beacon";
import { ThemeSync } from "./theme";

type Viewer = {
  /** Address whose data is shown: the connected wallet, or a read-only "?view=0x…" address. */
  address?: Address;
  /** True when the shown address is the connected wallet, so actions are allowed. */
  canAct: boolean;
  readOnly: boolean;
  /**
   * True while wagmi restores a returning wallet on page load (red audit W-05). Pages show a quiet
   * placeholder instead of "Connect a wallet" while it is true, so reloads do not flash the signed-out
   * state. It is true only when this browser had a wallet connected, and turns false once the restore
   * settles, or after at most 5 seconds even if the wallet never answers.
   */
  connecting: boolean;
};

const ViewerContext = createContext<Viewer>({ canAct: false, readOnly: false, connecting: false });
export const useViewer = () => useContext(ViewerContext);

const subscribeNever = () => () => {};
function readViewParam(): Address | undefined {
  const v = new URLSearchParams(window.location.search).get("view");
  return v && isAddress(v) ? (v as Address) : undefined;
}

/** True on the server and during hydration, so a returning wallet never gets a "Connect a wallet" first paint. */
function readHadSession(): boolean {
  try {
    return hadWalletSession(window.localStorage.getItem("wagmi.store"));
  } catch {
    return false;
  }
}

function ViewerProvider({ children }: { children: ReactNode }) {
  const { address, status } = useAccount();
  // Red audit W-05: before wagmi restores a saved connection its status is "disconnected", so the old
  // check (status "reconnecting") missed the first paint. A saved connection in localStorage now counts
  // as "connecting" until the restore has been tried and settled, for at most 5 seconds. The server
  // snapshot says "connecting" too, so the server HTML never shows the signed-out prompt either; a
  // visitor who never connected sees the prompt right after hydration.
  const hadSession = useSyncExternalStore(subscribeNever, readHadSession, () => true);
  const [sawAttempt, setSawAttempt] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- records that wagmi started restoring; set once, never loops
    if (status === "reconnecting" || status === "connecting") setSawAttempt(true);
  }, [status]);
  useEffect(() => {
    const t = setTimeout(() => setTimedOut(true), 5000);
    return () => clearTimeout(t);
  }, []);
  // Read "?view=0x…" once on the client; the server snapshot has none, so hydration matches.
  const viewParam = useSyncExternalStore(subscribeNever, readViewParam, () => undefined);

  const connecting = !viewParam && restorePhase({ hadSession, address, sawAttempt, status, timedOut }) === "restoring";
  const value: Viewer = address
    ? { address, canAct: true, readOnly: false, connecting: false }
    : { address: viewParam, canAct: false, readOnly: !!viewParam, connecting };
  return <ViewerContext.Provider value={value}>{children}</ViewerContext.Provider>;
}

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <ThemeSync />
        <FocusModality />
        <AnalyticsBeacon />
        <ViewerProvider>{children}</ViewerProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
