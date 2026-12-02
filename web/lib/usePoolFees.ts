"use client";

import type { ContractFunctionParameters } from "viem";
import { useReadContracts } from "wagmi";
import { priceGuardAbi } from "./abis";
import { ADDR, ASSETS, ZERO } from "./contracts";
import { isPoolFee } from "./pool-fee";

/**
 * The exchange pool fee of every SaveEZ asset, from PriceGuard.poolFeeOf (millionths, 10,000 = 1%).
 * It is fixed forever at deployment, so it is read once and kept. `feeOf` is undefined until it has been read
 * (never 0): a buy minimum needs it, so buttons wait (WP-C, audit P-02).
 */
export function usePoolFees() {
  const enabled = ADDR.priceGuard !== ZERO;
  const q = useReadContracts({
    contracts: ASSETS.map((a) => ({ address: ADDR.priceGuard, abi: priceGuardAbi, functionName: "poolFeeOf", args: [a.token] })) as unknown as readonly ContractFunctionParameters[],
    // The fees never change, so a good read is kept for good. A read with any failed fee is tried again every 10 seconds.
    query: {
      enabled,
      staleTime: Infinity,
      gcTime: Infinity,
      retry: 3,
      refetchInterval: (query) => ((query.state.data as readonly { status: string }[] | undefined)?.some((r) => r.status !== "success") || query.state.status === "error" ? 10_000 : false),
    },
  });
  const feeOf = (token: string): number | undefined => {
    const i = ASSETS.findIndex((a) => a.token.toLowerCase() === token.toLowerCase());
    if (i < 0) return undefined;
    const r = q.data?.[i] as { status: string; result?: unknown } | undefined;
    if (r?.status !== "success") return undefined;
    const fee = Number(r.result);
    return isPoolFee(fee) ? fee : undefined;
  };
  // One or more fees failed to read (a node that cannot serve the contract's storage): say so, never "waiting" forever.
  const someFailed = !!q.data && (q.data as readonly { status: string }[]).some((r) => r.status !== "success");
  return { feeOf, loading: enabled && q.isLoading, failed: enabled && (q.isError || someFailed), refetch: q.refetch };
}
