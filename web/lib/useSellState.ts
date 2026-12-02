"use client";

import { erc20Abi, type ContractFunctionParameters } from "viem";
import { useReadContracts } from "wagmi";
import { sellRouterAbi, vaultAbi } from "./abis";
import { SELL_ROUTER, ZERO, type Address } from "./contracts";
import { fillCheckOf, zipOrders, type FillCheck, type OpenOrder, type OrderData, ORDER_PAGE } from "./sell";

type Calls = readonly ContractFunctionParameters[];
const REFRESH = 10_000;

export type OrderView = OpenOrder & {
  /** Why the order is (not) filling for the keeper when the keeper is allowed, else for the owner. */
  check?: FillCheck;
  /** The minimum the fill must get right now (0 when the price is unavailable). */
  minimum?: bigint;
  /** True when the owner can fill it right now (canFillBy(id, owner) is Ok). */
  ownerCanFill: boolean;
};

function r<T>(data: readonly { result?: unknown }[] | undefined, i: number): T | undefined {
  return data?.[i]?.result as T | undefined;
}

/**
 * Everything the Sell page shows about selling for one address, kept apart from usePortfolio (whose
 * read offsets are pinned): whether selling is switched on in the vault, the keeper setting, the open
 * orders with why each one is (not) filling, and the wallet allowances to SellRouter. Refreshes every
 * 10 seconds. Does nothing before SellRouter is deployed.
 */
export function useSellState(user: Address | undefined, vault: Address | undefined, tokens: readonly Address[]) {
  const router = SELL_ROUTER ?? ZERO;
  const who = user ?? ZERO;
  const enabled = !!SELL_ROUTER && !!user;
  const v = vault && vault !== ZERO ? vault : undefined;

  const base = useReadContracts({
    contracts: [
      { address: router, abi: sellRouterAbi, functionName: "keeper" },
      { address: router, abi: sellRouterAbi, functionName: "keeperAllowed", args: [who] },
      { address: router, abi: sellRouterAbi, functionName: "openOrdersOf", args: [who, 0n, BigInt(ORDER_PAGE)] },
      { address: router, abi: sellRouterAbi, functionName: "keeperMaxSlippageBps" },
      ...(v ? [{ address: v, abi: vaultAbi, functionName: "isSellRouter", args: [router] }] : []),
      ...tokens.map((t) => ({ address: t, abi: erc20Abi, functionName: "allowance", args: [who, router] })),
    ] as unknown as Calls,
    query: { enabled, refetchInterval: REFRESH },
  });

  const keeper = r<Address>(base.data, 0);
  const keeperAllowed = r<boolean>(base.data, 1) ?? false;
  const page = r<readonly [readonly bigint[], readonly OrderData[]]>(base.data, 2);
  const keeperMaxSlippageBps = r<number>(base.data, 3);
  const vaultSellOn = v ? (r<boolean>(base.data, 4) ?? false) : false;
  const allowanceOffset = v ? 5 : 4;
  const allowances = new Map<string, bigint>();
  tokens.forEach((t, i) => {
    const a = r<bigint>(base.data, allowanceOffset + i);
    if (a !== undefined) allowances.set(t.toLowerCase(), a);
  });
  const orders = zipOrders(page?.[0], page?.[1]);

  // Two checks per order: the keeper's view (canFill) and the owner's (canFillBy(id, owner)).
  const checks = useReadContracts({
    contracts: orders.flatMap((o) => [
      { address: router, abi: sellRouterAbi, functionName: "canFill", args: [o.id] },
      { address: router, abi: sellRouterAbi, functionName: "canFillBy", args: [o.id, who] },
    ]) as unknown as Calls,
    query: { enabled: enabled && orders.length > 0, refetchInterval: REFRESH },
  });

  const views: OrderView[] = orders.map((o, i) => {
    const k = r<readonly [boolean, number, bigint]>(checks.data, 2 * i);
    const own = r<readonly [boolean, number, bigint]>(checks.data, 2 * i + 1);
    const pick = keeperAllowed ? k : own;
    return { ...o, check: pick ? fillCheckOf(pick[1]) : undefined, minimum: pick?.[2], ownerCanFill: !!own?.[0] };
  });

  // A sale's approval maths and its "switch selling on" step need these reads to have succeeded: an
  // unknown order list or allowance must never be taken as "none" (that would approve too little and
  // stop the open wallet orders from filling).
  const ordersKnown = base.data?.[2]?.status === "success";
  const vaultKnown = !v || base.data?.[4]?.status === "success";

  return {
    ready: enabled && !base.isLoading,
    /** True when the open orders and the vault's sell switch were read successfully. */
    known: enabled && ordersKnown && vaultKnown,
    keeper,
    keeperAllowed,
    keeperMaxSlippageBps,
    vaultSellOn,
    orders: views,
    allowanceOf: (token: Address) => allowances.get(token.toLowerCase()),
    refetch: () => {
      void base.refetch();
      void checks.refetch();
    },
  };
}
