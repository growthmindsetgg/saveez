"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getAbiItem } from "viem";
import { findLogs } from "@/lib/chain-logs";
import { usePublicClient, useReadContract, useReadContracts } from "wagmi";
import { giftBoxAbi } from "@/lib/abis";
import { GIFT_BOX, type Address } from "@/lib/contracts";
import { useSession } from "@/lib/useAccount";
import type { MixLeg } from "./mix";
import { giftsFor, openable, recentIds, type ChainGift } from "./status";

/**
 * Newest boxes read when the log search is not available. GiftBox has no per-wallet list, so the normal way is
 * to find this wallet's boxes by their GiftCreated logs (indexed sender and recipient); only if the node refuses
 * that search does the page fall back to the newest ids, and then it says the list may be partial.
 */
const MAX_READ = 200;
const GIFT_CREATED = getAbiItem({ abi: giftBoxAbi, name: "GiftCreated" });

export type Gift = ChainGift & { legs: MixLeg[] };

/** Seconds since 1970, ticking every 15 seconds (0 until the page is in the browser). */
export function useNowSeconds() {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    tick();
    const id = setInterval(tick, 15_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/**
 * Every gift box this wallet sent or received, read straight from GiftBox (giftOf and legsOf for the
 * newest boxes). The chain is the truth for status. Messages come from /api/gifts when the account
 * database is connected and the wallet is signed in.
 */
export function useGifts(address: string | undefined) {
  const enabled = !!GIFT_BOX && !!address;
  const next = useReadContract({
    address: GIFT_BOX,
    abi: giftBoxAbi,
    functionName: "nextId",
    query: { enabled, refetchInterval: 20_000 },
  });
  const client = usePublicClient();
  // This wallet's own boxes, however old: every GiftCreated log with this wallet as sender or recipient (audit I-08).
  const mine = useQuery({
    queryKey: ["gift-ids", address?.toLowerCase(), String(next.data ?? "")],
    enabled: enabled && !!client && next.data !== undefined,
    staleTime: 20_000,
    // A new gift anywhere changes nextId and so the key: keep showing the lists while the new search runs.
    placeholderData: (previous) => previous,
    queryFn: async (): Promise<{ ids: string[]; complete: boolean }> => {
      // Bounded block windows from the deployment block (lib/chain-logs.ts): the public RPC refuses "earliest".
      const [sent, got] = await Promise.all([
        findLogs(client!, { address: GIFT_BOX!, event: GIFT_CREATED, args: { sender: address }, key: `gift-sent:${address!.toLowerCase()}` }),
        findLogs(client!, { address: GIFT_BOX!, event: GIFT_CREATED, args: { recipient: address }, key: `gift-got:${address!.toLowerCase()}` }),
      ]);
      const ids = [...new Set([...sent.logs, ...got.logs].map((l) => String(l.args.id)))];
      return { ids, complete: sent.complete && got.complete };
    },
  });
  // The search may stop early (a node that refuses): the list then says it may be incomplete, and the newest boxes are
  // still added from the id counter, so a new gift is never missing.
  const partial = mine.data !== undefined && !mine.data.complete;
  const ids = useMemo(() => {
    if (!next.data) return [];
    // Still searching: nothing yet (no flash of a partial list).
    if (!mine.data) return mine.isLoading ? [] : recentIds(next.data as bigint, MAX_READ);
    const set = new Set(mine.data.ids);
    if (!mine.data.complete) for (const id of recentIds(next.data as bigint, MAX_READ)) set.add(String(id));
    return [...set].map(BigInt).sort((x, y) => (x < y ? 1 : x > y ? -1 : 0));
  }, [next.data, mine.data, mine.isLoading]);
  const reads = useReadContracts({
    contracts: ids.flatMap((id) => [
      { address: GIFT_BOX!, abi: giftBoxAbi, functionName: "giftOf", args: [id] } as const,
      { address: GIFT_BOX!, abi: giftBoxAbi, functionName: "legsOf", args: [id] } as const,
    ]),
    // Another device may open, decline or take back a gift: statuses are read again every 20 seconds.
    query: { enabled: enabled && ids.length > 0, refetchInterval: 20_000 },
  });

  const all = useMemo<Gift[]>(() => {
    const out: Gift[] = [];
    ids.forEach((id, i) => {
      const g = reads.data?.[i * 2]?.result as
        | { sender: Address; recipient: Address; usdc: bigint; expiresAt: number; kind: number; status: number }
        | undefined;
      const legs = (reads.data?.[i * 2 + 1]?.result as readonly { asset: Address; weightBps: number }[] | undefined) ?? [];
      if (!g || Number(g.status) === 0) return;
      out.push({
        id,
        sender: g.sender,
        recipient: g.recipient,
        usdc: g.usdc,
        expiresAt: Number(g.expiresAt),
        kind: Number(g.kind),
        status: Number(g.status),
        legs: legs.map((l) => ({ token: l.asset, weightBps: Number(l.weightBps) })),
      });
    });
    return out;
  }, [ids, reads.data]);

  const { received, sent } = useMemo(() => giftsFor(all, address), [all, address]);
  const mineIds = useMemo(() => [...received, ...sent].map((g) => g.id.toString()).sort(), [received, sent]);

  const session = useSession();
  const messages = useQuery({
    queryKey: ["gift-messages", address?.toLowerCase(), mineIds.join(",")],
    queryFn: async () => {
      const res = await fetch(`/api/gifts?ids=${mineIds.join(",")}`);
      if (!res.ok) return {} as Record<string, string>;
      return ((await res.json()) as { messages: Record<string, string> }).messages ?? {};
    },
    enabled: session.configured && session.signedIn && mineIds.length > 0,
    staleTime: 30_000,
  });

  return {
    deployed: !!GIFT_BOX,
    received: received as Gift[],
    sent: sent as Gift[],
    messages: messages.data ?? {},
    /** The newest boxes were read because the node refused the log search: older ones may be missing. */
    partial,
    loading: enabled && (next.isLoading || mine.isLoading || (ids.length > 0 && reads.isLoading)),
    error: next.error ?? reads.error,
    refetch: async () => {
      await next.refetch();
      await reads.refetch();
    },
  };
}

/** How many gifts this wallet can open right now (for the menu badge and the Home card). */
export function usePendingGifts(address: string | undefined) {
  const g = useGifts(address);
  const now = useNowSeconds();
  const list = now ? (openable(g.received, now) as Gift[]) : [];
  return { list, count: list.length, messages: g.messages };
}
