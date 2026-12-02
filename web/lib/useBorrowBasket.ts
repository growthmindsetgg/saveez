"use client";

import { useEffect, useState } from "react";
import { type ContractFunctionParameters } from "viem";
import { useReadContracts } from "wagmi";
import { mockFeedAbi, vaultAbi } from "./abis";
import { BORROWABLE, DEPLOYMENT, type Address } from "./contracts";
import { basketOf, type BorrowPos } from "./borrow-legs";
import type { Portfolio, Position } from "./usePortfolio";

type Calls = readonly ContractFunctionParameters[];

/** Robinhood's corporate-action flag on every stock token (and on the testnet tokens). */
export const ORACLE_PAUSE_ABI = [{ type: "function", name: "oraclePaused", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] }] as const;

/** The cash token's USD feed, which the custom Morpho oracles also read (they revert past 25 hours). */
const CASH_FEED = (DEPLOYMENT as { usdgFeed?: string }).usdgFeed;
const cashFeed = CASH_FEED && !/^0x0{40}$/i.test(CASH_FEED) ? (CASH_FEED as Address) : undefined;

/** The wall clock in whole seconds, ticking every 30 seconds (0 before the first effect, so renders stay pure). */
export function useNowSeconds(everyMs = 30_000): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    tick();
    const id = setInterval(tick, everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

/** What one asset's exits can rely on, from usePortfolio's own per-asset flags (the one source of truth). */
export type ExitRead = {
  /** The asset's own reads came back (wallet, free, locked, loan): selling, repaying, unlocking can use them. */
  balancesKnown: boolean;
  /** Same as balancesKnown (kept so callers say what they need). */
  loanKnown: boolean;
  /** The loan limit (maxDebt) read failed: that market takes no new borrowing; repay and unlock still work. */
  limitFailed: boolean;
};

/**
 * The borrow basket for the Borrow page (lib/borrow-legs.ts): each position with its `oraclePaused()` flag
 * (read here, kept apart from usePortfolio whose read offsets are pinned) and the legs the basket maths uses.
 *
 * Red audit round 2 (R2-A04, R2-B01): usePortfolio's per-asset flags are the one source of truth. A position
 * whose own reads failed (`known` false) is "loan not read" and takes no new borrowing; a market whose loan
 * limit failed (`limitKnown` false, for example its Morpho oracle reverts) only takes that market out of new
 * borrowing. Repay, unlock and withdraw on every other asset keep working.
 */
export function useBorrowBasket(p: Portfolio) {
  const now = useNowSeconds();
  const vault = p.vault;
  const flags = useReadContracts({
    contracts: [
      ...BORROWABLE.map((a) => ({ address: a.token, abi: ORACLE_PAUSE_ABI, functionName: "oraclePaused" })),
      ...(cashFeed ? [{ address: cashFeed, abi: mockFeedAbi, functionName: "latestRoundData" }] : []),
      // The fee's last checkpoint per loan (EmployeeVault.borrowFeeOwed / borrowFeeUpdatedAt). Only used when
      // borrowFeeOf itself could not be read: Repay all then approves an upper bound (lib/borrow-legs.ts repayAllPlan).
      ...(vault
        ? BORROWABLE.flatMap((a) => [
            { address: vault, abi: vaultAbi, functionName: "borrowFeeOwed", args: [a.token] },
            { address: vault, abi: vaultAbi, functionName: "borrowFeeUpdatedAt", args: [a.token] },
          ])
        : []),
    ] as unknown as Calls,
    query: { refetchInterval: 10_000, enabled: BORROWABLE.length > 0 },
  });
  const feed = cashFeed ? flags.data?.[BORROWABLE.length] : undefined;
  const checkpointAt = BORROWABLE.length + (cashFeed ? 1 : 0);
  const okResult = <T,>(i: number): T | undefined => (flags.data?.[i]?.status === "success" ? (flags.data[i].result as T) : undefined);
  const cashFeedUpdatedAt = feed?.status === "success" ? (feed.result as readonly bigint[])[3] : undefined;
  const settled = p.ready;
  const positions: (Position & BorrowPos)[] = p.positions.map((x) => {
    const i = BORROWABLE.findIndex((a) => a.token === x.asset.token);
    const r = i >= 0 ? flags.data?.[i] : undefined;
    const feeOwed = vault && i >= 0 ? okResult<bigint>(checkpointAt + 2 * i) : undefined;
    const feeAt = vault && i >= 0 ? okResult<number | bigint>(checkpointAt + 2 * i + 1) : undefined;
    return {
      ...x,
      maxDebt: x.limitKnown ? x.maxDebt : 0n,
      oraclePaused: r?.status === "success" ? (r.result as boolean) : undefined,
      loanKnown: settled ? x.known : undefined,
      limitFailed: settled && x.asset.borrowable && !x.limitKnown,
      // A failed fee read keeps the loan in Repay all and Unlock; Repay all allows for an upper bound instead.
      feeKnown: x.feeKnown,
      feeOwed,
      feeUpdatedAt: feeAt === undefined ? undefined : BigInt(feeAt),
      cashFeedUpdatedAt,
    };
  });
  const exit = {
    /** The shared reads came back (per-asset flags below are meaningful). */
    settled,
    /** Some asset's own reads failed (usePortfolio failedAssets). */
    anyFailed: p.failedAssets.length > 0,
    get: (token: Address): ExitRead => {
      const x = p.positions.find((y) => y.asset.token.toLowerCase() === token.toLowerCase());
      const known = settled && !!x?.known;
      return { balancesKnown: known, loanKnown: known, limitFailed: settled && !!x?.asset.borrowable && !x.limitKnown };
    },
    refetch: p.retry,
  };
  return { basket: basketOf(positions, now), now, positions, exit };
}
