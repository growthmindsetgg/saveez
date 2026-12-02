"use client";

import { useQuery } from "@tanstack/react-query";
import { Notice } from "@/components/ui";
import type { JurisdictionStatus } from "@/lib/jurisdiction";
import { JURISDICTION_ENFORCED } from "@/lib/network";

export type GeoAnswer = { country: string | null; status: JurisdictionStatus; blocked: boolean; reason?: "country" | "unknown" | "config"; message?: string };

/**
 * The visitor's country check from /api/geo (lib/server/geo.ts). While loading, or when the check
 * cannot be reached, `blocked` is false: the server routes still refuse on their own.
 */
export function useGeo() {
  return useQuery<GeoAnswer>({
    queryKey: ["geo"],
    staleTime: 10 * 60_000,
    retry: 1,
    queryFn: async () => {
      const r = await fetch("/api/geo", { cache: "no-store" });
      if (!r.ok) throw new Error("geo check failed");
      return (await r.json()) as GeoAnswer;
    },
  });
}

/**
 * A clear notice for visitors from a country where Robinhood stock tokens may not be offered. Renders
 * nothing otherwise, and nothing on testnet (test tokens are not securities; /api/geo never blocks there).
 */
export function GeoNotice() {
  const geo = useGeo();
  if (!JURISDICTION_ENFORCED || !geo.data?.blocked) return null;
  return (
    <div role="alert">
      <Notice tone="danger">{geo.data.message}</Notice>
    </div>
  );
}
