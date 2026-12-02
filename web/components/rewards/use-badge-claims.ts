"use client";

import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "@/lib/useAccount";
import { CHAIN_ID } from "@/lib/network";
import type { BadgeClaims } from "@/lib/rewards/badges";
import { cleanClaims, deviceClaimsKey, mergeClaims, missingOnServer, writeDeviceClaims, type KeyValueStorage } from "@/lib/rewards/claims";

/**
 * Badge claims for one wallet: the account database when it is connected and the wallet is signed in
 * (GET/POST /api/rewards/claims), else this device (localStorage). Claims made on the device before
 * signing in are sent up once after sign-in. Every claim is also kept on the device, so a failed save
 * never loses the moment. A claim is an acknowledgement only: no token, no money, no XP.
 *
 * `claims` is null in read-only view (someone else's wallet): claims do not apply there.
 */

const EVENT = "saveez-badge-claims";

function storage(): KeyValueStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

/** The raw stored string (stable between renders, so useSyncExternalStore does not loop). "" when empty or blocked. */
function useDeviceRaw(wallet: string | undefined): string | null {
  return useSyncExternalStore(
    subscribe,
    () => {
      if (!wallet) return "";
      try {
        return storage()?.getItem(deviceClaimsKey(CHAIN_ID, wallet)) ?? "";
      } catch {
        return "";
      }
    },
    () => null,
  );
}

type ServerAnswer = { configured: boolean; claims: BadgeClaims };

async function call(path: string, init?: RequestInit): Promise<ServerAnswer> {
  const res = await fetch(path, { ...init, headers: { "Content-Type": "application/json", Accept: "application/json", ...(init?.headers ?? {}) } });
  const body = (await res.json().catch(() => ({}))) as { claims?: unknown; configured?: boolean; code?: string };
  if (!res.ok) throw new Error(body.code ?? `claims ${res.status}`);
  return { configured: true, claims: cleanClaims(body.claims) };
}

export type ClaimMode = "account" | "device";

export function useBadgeClaims(address: string | undefined, canAct: boolean) {
  const wallet = address?.toLowerCase();
  const session = useSession();
  const qc = useQueryClient();
  const raw = useDeviceRaw(canAct ? wallet : undefined);
  const device = useMemo<BadgeClaims | null>(() => {
    if (raw === null) return null;
    try {
      return raw ? cleanClaims(JSON.parse(raw)) : {};
    } catch {
      return {};
    }
  }, [raw]);

  const serverOn = !!wallet && canAct && session.configured && session.signedIn;
  const key = useMemo(() => ["badge-claims", CHAIN_ID, wallet ?? ""] as const, [wallet]);
  const server = useQuery({ queryKey: key, queryFn: () => call("/api/rewards/claims"), enabled: serverOn, staleTime: 60_000, retry: 1 });
  const account = serverOn && server.isSuccess;

  // Claims made on this device before signing in go up once, after sign-in.
  const synced = useRef("");
  useEffect(() => {
    if (!account || !device || !server.data || !wallet) return;
    const missing = missingOnServer(device, server.data.claims);
    const tag = `${wallet}:${missing.join(",")}`;
    if (missing.length === 0 || synced.current === tag) return;
    synced.current = tag;
    call("/api/rewards/claims", { method: "POST", body: JSON.stringify({ badges: missing }) })
      .then((d) => qc.setQueryData(key, d))
      .catch(() => {
        /* kept on the device; tried again next visit */
      });
  }, [account, device, server.data, wallet, qc, key]);

  const claim = useCallback(
    async (ids: string[]): Promise<ClaimMode> => {
      if (!wallet || !canAct || ids.length === 0) return "device";
      writeDeviceClaims(storage(), CHAIN_ID, wallet, ids, new Date().toISOString());
      window.dispatchEvent(new Event(EVENT));
      if (!serverOn) return "device";
      try {
        const d = await call("/api/rewards/claims", { method: "POST", body: JSON.stringify({ badges: ids }) });
        qc.setQueryData(key, d);
        return "account";
      } catch {
        return "device";
      }
    },
    [wallet, canAct, serverOn, qc, key],
  );

  const serverClaims = server.data?.claims;
  const claims = useMemo<BadgeClaims | null>(() => (!canAct ? null : mergeClaims(device ?? {}, serverClaims ?? {})), [canAct, device, serverClaims]);
  const loaded = !canAct || (device !== null && !session.loading && (!serverOn || !server.isPending));

  return {
    claims,
    loaded,
    mode: (account ? "account" : "device") as ClaimMode,
    claim,
    /** The database is connected but this wallet is not signed in: offer sign-in to keep claims on every device. */
    canSignIn: !!wallet && canAct && session.configured && !session.signedIn,
    signIn: session.signIn,
    signingIn: session.busy,
    signInError: session.error,
  };
}
