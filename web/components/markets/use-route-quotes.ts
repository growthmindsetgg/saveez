"use client";

import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { snapSize } from "@/lib/server/aggregator/sizes";
import { DETAIL_REFRESH_MS } from "@/lib/server/aggregator/ttl";
import { fetchMarketAt } from "./api";

/**
 * Live venue quotes for the route picker. Asks /api/markets/T at the ladder size nearest the typed
 * amount (sizes snap server side too, audit A-04), re-quoting every 15 seconds while the tab is visible
 * (React Query pauses hidden tabs). Typing is debounced before a new size is asked for; meanwhile the
 * last quotes stay on screen and the picker scales them to the new amount at once, so no number waits.
 * `ticker` null (testnet: mainnet quotes would mean nothing there) asks for nothing.
 */
export function useRouteQuotes(ticker: string | null, typedUnits: bigint) {
  const [settled, setSettled] = useState(typedUnits);
  useEffect(() => {
    const id = setTimeout(() => setSettled(typedUnits), 400);
    return () => clearTimeout(id);
  }, [typedUnits]);
  const usd = Number(settled) / 1e6;
  const size = usd >= 1 ? snapSize(usd) : null;
  const q = useQuery({
    queryKey: ["market-route", ticker, size],
    queryFn: () => fetchMarketAt(ticker!, size!),
    enabled: !!ticker && size !== null,
    placeholderData: keepPreviousData,
    staleTime: 5_000,
    refetchInterval: DETAIL_REFRESH_MS,
    refetchIntervalInBackground: false,
    retry: 1,
  });
  const market = q.data?.market ?? null;
  return {
    market,
    quotes: market?.sizes[0]?.quotes ?? null,
    buyEnabled: q.data?.buyEnabled === true,
    /** USD per whole token for value lines: the Chainlink reference, else the DEX price. */
    tokenPriceUsd: market?.reference?.price ?? market?.dex?.priceUsd ?? null,
    loading: q.isLoading && !!ticker && size !== null,
    error: q.error instanceof Error ? q.error.message : null,
    refresh: { intervalMs: DETAIL_REFRESH_MS, updatedAt: q.dataUpdatedAt, fetching: q.isFetching, onRefresh: () => void q.refetch() },
  };
}
