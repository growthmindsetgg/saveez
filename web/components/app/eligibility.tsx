"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { useGeo } from "@/components/geo-notice";
import { Notice } from "@/components/ui";
import { ATTESTATION_EVENT, hasAttested } from "@/lib/attestation";
import { JURISDICTION_ENFORCED } from "@/lib/network";

function subscribe(onChange: () => void) {
  window.addEventListener(ATTESTATION_EVENT, onChange);
  // Another tab gave (or cleared) the attestation.
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(ATTESTATION_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/**
 * Whether this wallet gave the jurisdiction self-attestation on /start (lib/attestation.ts). Read
 * from browser storage, so the server render and the first paint say "not attested" and it updates
 * right after loading, and whenever /start or another tab saves or clears it.
 */
export function useAttested(address: string | undefined): boolean {
  return useSyncExternalStore(
    subscribe,
    () => hasAttested(address),
    () => false,
  );
}

/**
 * May this wallet buy Robinhood stock tokens or start a plan here? For display only (notices and
 * disabled buttons): the self-attestation for this wallet and the visitor's country (lib/server/geo.ts
 * via /api/geo). The binding check runs at send time for every transaction, on every page and chat
 * card, in useTx and useSendSteps (lib/tx-eligibility.ts), which also lets exits through always.
 */
export function useBuyEligibility(address: string | undefined) {
  const attested = useAttested(address);
  const geo = useGeo();
  const geoBlocked = !!geo.data?.blocked;
  return {
    attested,
    geoBlocked,
    // Testnet (JURISDICTION_ENFORCED false): test tokens are not securities, so nothing waits on the
    // attestation or the country there. Mainnet unchanged.
    canBuy: !!address && (!JURISDICTION_ENFORCED || (attested && !geoBlocked)),
  };
}

/**
 * Why buying is off, with the way forward. The country notice itself is in the shell (GeoNotice), so
 * a blocked visitor gets one short line here; a wallet without the attestation is sent to /start.
 */
export function EligibilityNotice({ address, attested, geoBlocked }: { address: string | undefined; attested: boolean; geoBlocked: boolean }) {
  // Not used on the Sell page: selling is an exit and is never blocked (lib/tx-eligibility.ts).
  if (!address || !JURISDICTION_ENFORCED) return null;
  if (geoBlocked)
    return <Notice tone="danger">Buying and new plans are off in your country. You can still sell, cancel plans, take cash back and claim salary as cash.</Notice>;
  if (attested) return null;
  return (
    <Notice tone="warn">
      <p>Before your first buy, confirm you are not a US person and not in a restricted country.</p>
      <Link href="/start" className="hit mt-1 inline-block font-semibold text-ink underline underline-offset-4 hover:text-brand-ink">
        Confirm where you live
      </Link>
    </Notice>
  );
}
