"use client";

import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { erc20Abi } from "viem";
import { usePublicClient } from "wagmi";
import { hasAttested } from "./attestation";
import { JURISDICTION_ENFORCED } from "./network";
import { checkTxEligibility, type EligibilityBlock, type GeoResult, type RawCall } from "./tx-eligibility";

/** Same cache key and answer as useGeo (components/geo-notice.tsx), so the notice and the gate share one fetch. */
const GEO_KEY = ["geo"] as const;

async function fetchGeo(): Promise<GeoResult> {
  const r = await fetch("/api/geo", { cache: "no-store" });
  if (!r.ok) throw new Error("geo check failed");
  return (await r.json()) as GeoResult;
}

/**
 * The browser side of lib/tx-eligibility.ts: reads the attestation for this wallet and the visitor's
 * country at click time (a cached country answer up to a minute old is reused), and the current
 * allowance when an approval might be a lowering. Used by useTx and useSendSteps right before the
 * wallet is asked to sign, so every transaction path goes through it.
 */
export function useTxEligibility() {
  const queryClient = useQueryClient();
  const publicClient = usePublicClient();
  return useCallback(
    (calls: readonly RawCall[], account: string | undefined): Promise<EligibilityBlock | null> =>
      checkTxEligibility(calls, {
        account,
        // False only on the Robinhood Chain testnet (test tokens, not securities): nothing is blocked there.
        enforced: JURISDICTION_ENFORCED,
        attested: (a) => hasAttested(a),
        geo: () => queryClient.fetchQuery({ queryKey: GEO_KEY, queryFn: fetchGeo, staleTime: 60_000 }),
        allowance:
          publicClient && account
            ? (token, spender) =>
                publicClient.readContract({ address: token as `0x${string}`, abi: erc20Abi, functionName: "allowance", args: [account as `0x${string}`, spender as `0x${string}`] })
            : undefined,
      }),
    [queryClient, publicClient],
  );
}
