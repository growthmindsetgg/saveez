"use client";

import { useQuery } from "@tanstack/react-query";
import type { Board, BoardScope, PointsMeta, Track, WalletPoints } from "@/lib/points/api-types";

/**
 * Reads of the public points API (GET /api/points, /api/points/leaderboard). Read only; no sign-in. An answer
 * with `configured: false` is a normal answer (the account database is not connected), not an error.
 */

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`points ${res.status}`);
  return (await res.json()) as T;
}

/** The network, the running week and whether points are on, without a wallet. */
export function usePointsMeta() {
  return useQuery({ queryKey: ["points", "meta"], queryFn: () => getJson<PointsMeta>("/api/points"), staleTime: 60_000, retry: 1 });
}

/** One wallet's points. Disabled until there is an address. */
export function useWalletPoints(address: string | undefined) {
  return useQuery({
    queryKey: ["points", "wallet", address?.toLowerCase() ?? ""],
    queryFn: () => getJson<WalletPoints>(`/api/points?address=${address}`),
    enabled: !!address,
    staleTime: 60_000,
    retry: 1,
  });
}

export function usePointsBoard(track: Track, scope: BoardScope, address: string | undefined, enabled: boolean) {
  const q = new URLSearchParams({ track: track === "agent" ? "agents" : "people", scope });
  if (address) q.set("address", address);
  return useQuery({
    queryKey: ["points", "board", track, scope, address?.toLowerCase() ?? ""],
    queryFn: () => getJson<Board>(`/api/points/leaderboard?${q.toString()}`),
    enabled,
    staleTime: 60_000,
    retry: 1,
  });
}
