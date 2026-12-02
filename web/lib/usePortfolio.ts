"use client";

import { useQuery } from "@tanstack/react-query";
import { erc20Abi, type ContractFunctionParameters } from "viem";
import { usePublicClient, useReadContracts } from "wagmi";
import { factoryAbi, lendingAdapterAbi, mockFeedAbi, payrollAbi, routerAbi, vaultAbi } from "./abis";
import { ADDR, ASSETS, STOCK_TOKEN_REGISTRY, ZERO, type Address, type Asset } from "./contracts";
import { assetValue } from "./format";
import { adapterLoanView, UI_MULTIPLIER_ABI } from "./health-margin";
import { pauseState, REGISTRY_PAUSE_ABI, TOKEN_PAUSE_ABI } from "./token-pause";
import { emptyPayCache, payRefreshMs, readPayData, type MulticallClient, type PayCache } from "./pay-runs";
import { assetReads, coreReadsOk } from "./portfolio-core";

type Calls = readonly ContractFunctionParameters[];
const REFRESH = 10_000;

export type Position = {
  asset: Asset;
  price?: bigint; // 8 decimals
  priceUpdatedAt?: bigint;
  feedFrozen?: boolean;
  /** The issuer paused transfers (token pause or the registry's global pause). Undefined while unknown. */
  transfersPaused?: boolean;
  idle: bigint; // in vault, not collateral
  wallet: bigint;
  collateral: bigint;
  debt: bigint; // USDC owed to the Morpho market
  /** SaveEZ's yearly borrow fee built up on this loan, paid on repayment before the loan (USDC). */
  fee: bigint;
  /**
   * USDC debt at which liquidation starts, and the health factor, from the lending adapter. For SPCX, GOOGL and
   * AAPL both are divided by the token's uiMultiplier() (delta audit D-C-10, lib/health-margin.ts).
   */
  maxDebt: bigint;
  health?: bigint;
  ratePerSecond?: bigint;
  liquidity?: bigint;
  value: bigint; // USDC value of idle + collateral
  /** Lifetime USDC put into this asset through buys and payday shares (before fees). Never goes down. */
  putIn: bigint;
  /** Active recurring buy plan from the wallet (SipRouter v2, no employer needed). */
  recurring?: {
    usdcPerBuy: bigint;
    interval: number;
    nextBuyAt: number;
    slippageBps: number;
    /** Buys still to run; the plan ends by itself after the last one. */
    buysLeft: number;
  };
  /** Lifetime recurring buys of this asset (kept after a plan ends or is cancelled), for XP and streaks. */
  runsDone: number;
  /** When the last recurring buy of this asset ran (unix seconds, 0 = never). */
  lastBuyAt: number;
  /**
   * SipRouter.planView for this asset: `due` (the slot is reached and not more than half an interval old; a
   * later slot is skipped, delta audit D-C-03) and whether PriceGuard would accept the price now (`priceOk` is
   * false for a stale price, an issuer's feed pause (D-C-01) or a network pause).
   */
  planCheck?: { due: boolean; priceOk: boolean; sequencerOk: boolean; priceUpdatedAt: number; maxPriceAge: number };
  /**
   * True when this asset's own reads came back: wallet balance, free vault balance and, for borrowable
   * assets, the locked amount and the loan. That is all an exit (sell, repay, unlock, withdraw) needs.
   * False means the amounts above are unknown, not 0 (red audit R2-A04): say so for this asset only.
   */
  known: boolean;
  /**
   * True when the loan limit (maxDebt, health) was read. A paused or stale market oracle makes it
   * fail; then only borrowing more on this market is unknown, repay and unlock still work (R2-B01).
   */
  limitKnown: boolean;
  /**
   * True when the SaveEZ borrow fee (`fee`) was read. False: `fee` shows 0 but is unknown. The loan still
   * counts for Repay all and Unlock; Repay all approves a safe upper bound for the fee (lib/borrow-legs.ts).
   */
  feeKnown: boolean;
};

/** One SipRouter.planViews entry as viem decodes it. */
type PlanView = {
  plan: { stock: Address; usdcPerBuy: bigint; interval: number; nextBuyAt: number; maxSlippageBps: number; buysLeft: number; runsDone: number; lastBuyAt: number };
  active: boolean;
  due: boolean;
  keeperAllowed: boolean;
  priceOk: boolean;
  priceUpdatedAt: bigint;
  maxPriceAge: number;
  sequencerOk: boolean;
  usdcStillToSpend: bigint;
  allowance: bigint;
  balance: bigint;
  invested: bigint;
};

export type Schedule = {
  id: bigint;
  employer: Address;
  interval: number;
  nextPayAt: number;
  active: boolean;
  total: bigint;
  employees: readonly Address[];
  amounts: readonly bigint[];
  /** Salary of the viewed address in this schedule (0 if not in it). */
  mine: bigint;
  /** True when the employer treasury holds one payday; undefined when unknown. Unfunded schedules are listed last, never hidden. */
  funded?: boolean;
};

export type Portfolio = ReturnType<typeof usePortfolio>;

function r<T>(data: readonly { result?: unknown }[] | undefined, i: number): T | undefined {
  return data?.[i]?.result as T | undefined;
}

/** What each address's pay reads learned so far (lib/pay-runs.ts PayCache), kept for the page's lifetime. */
const payCaches = new Map<string, PayCache>();
function payCacheFor(key: string): PayCache {
  let c = payCaches.get(key);
  if (!c) payCaches.set(key, (c = emptyPayCache()));
  return c;
}

/** Everything the app shows about one address, refreshed every 10 seconds. */
export function usePortfolio(user: Address | undefined) {
  const who = user ?? ZERO;

  const base = useReadContracts({
    contracts: [
      { address: ADDR.factory, abi: factoryAbi, functionName: "vaultOf", args: [who] },
      { address: ADDR.factory, abi: factoryAbi, functionName: "predictVault", args: [who] },
      // Index 2: the run count only. Unclaimed pay is read in full by the pay query below (lib/pay-runs.ts).
      { address: ADDR.payroll, abi: payrollAbi, functionName: "runIdsCount", args: [who] },
      { address: ADDR.payroll, abi: payrollAbi, functionName: "sipPlan", args: [who] },
      { address: ADDR.payroll, abi: payrollAbi, functionName: "emergencyRuleOf", args: [who] },
      { address: ADDR.payroll, abi: payrollAbi, functionName: "emergencyActive", args: [who] },
      { address: ADDR.usdc, abi: erc20Abi, functionName: "balanceOf", args: [who] },
      { address: ADDR.payroll, abi: payrollAbi, functionName: "employerBalance", args: [who] },
      { address: ADDR.payroll, abi: payrollAbi, functionName: "schedulesOfEmployee", args: [who] },
      { address: ADDR.payroll, abi: payrollAbi, functionName: "schedulesOfEmployer", args: [who] },
      { address: ADDR.usdc, abi: erc20Abi, functionName: "allowance", args: [who, ADDR.router] },
      // SipRouter v2: every plan (active or ended) with its buys left, runs done, price check and keeper setting.
      { address: ADDR.router, abi: routerAbi, functionName: "planViews", args: [who, ASSETS.map((a) => a.token)] },
      { address: ADDR.router, abi: routerAbi, functionName: "keeper" },
      { address: ADDR.router, abi: routerAbi, functionName: "keeperAllowed", args: [who] },
      // Last on purpose (index 14), so the offsets above never move: the registry's global pause.
      ...(STOCK_TOKEN_REGISTRY ? [{ address: STOCK_TOKEN_REGISTRY, abi: REGISTRY_PAUSE_ABI, functionName: "paused" }] : []),
    ] as unknown as Calls,
    query: { refetchInterval: REFRESH },
  });

  const vault = r<Address>(base.data, 0);
  const hasVault = !!vault && vault !== ZERO;
  const predictedVault = r<Address>(base.data, 1);
  const v = hasVault ? vault! : ZERO;

  // Unclaimed pay and schedules, read in full in their own query (red audit P-03, P-04; lib/pay-runs.ts).
  // The old reads kept only the newest 60 runs and 12 schedules, so spam could hide real pay.
  const client = usePublicClient();
  const payEnabled = !!user && !!client && ADDR.payroll !== ZERO;
  const pay = useQuery({
    queryKey: ["saveez-pay", ADDR.payroll, user?.toLowerCase()],
    queryFn: () => readPayData(client as unknown as MulticallClient, ADDR.payroll, user!, payCacheFor(`${ADDR.payroll}:${user!.toLowerCase()}`)),
    enabled: payEnabled,
    // 20 s for a normal list, slower for one that looks like spam (red audit R2-C03).
    refetchInterval: (q) => payRefreshMs(q.state.data),
  });

  const PER = 15;
  const assetCalls = ASSETS.flatMap((a) => [
    { address: a.feed, abi: mockFeedAbi, functionName: "latestRoundData" },
    { address: a.feed, abi: mockFeedAbi, functionName: "frozen" },
    { address: a.token, abi: TOKEN_PAUSE_ABI, functionName: "tokenPaused" },
    // The owner's free balance: the vault's balance less any fee it holds back (EmployeeVault v2 idleOf).
    { address: v, abi: vaultAbi, functionName: "idleOf", args: [a.token] },
    { address: a.token, abi: erc20Abi, functionName: "balanceOf", args: [who] },
    { address: a.adapter, abi: lendingAdapterAbi, functionName: "collateralOf", args: [v] },
    { address: a.adapter, abi: lendingAdapterAbi, functionName: "debtOf", args: [v] },
    { address: a.adapter, abi: lendingAdapterAbi, functionName: "maxDebt", args: [v] },
    { address: a.adapter, abi: lendingAdapterAbi, functionName: "healthFactor", args: [v] },
    { address: a.adapter, abi: lendingAdapterAbi, functionName: "borrowRatePerSecond" },
    { address: a.adapter, abi: lendingAdapterAbi, functionName: "availableLiquidity" },
    { address: ADDR.router, abi: routerAbi, functionName: "investedOf", args: [who, a.token] },
    { address: ADDR.payroll, abi: payrollAbi, functionName: "investedOf", args: [who, a.token] },
    { address: v, abi: vaultAbi, functionName: "borrowFeeOf", args: [a.token] },
    // Last (o + 14): the dividend multiplier, for the D-C-10 health margin.
    { address: a.token, abi: UI_MULTIPLIER_ABI, functionName: "uiMultiplier" },
  ]);
  const vaultCalls = hasVault
    ? [
        { address: v, abi: vaultAbi, functionName: "borrowCapBps" },
        { address: v, abi: vaultAbi, functionName: "earningBalance" },
        // Free cash in the vault: unpaid SaveEZ fees held there are not the owner's (EmployeeVault v2).
        { address: v, abi: vaultAbi, functionName: "idleOf", args: [ADDR.usdc] },
        { address: v, abi: vaultAbi, functionName: "unpaidFees", args: [ADDR.usdc] },
      ]
    : [];

  const detail = useReadContracts({
    contracts: [...assetCalls, ...vaultCalls] as unknown as Calls,
    query: { refetchInterval: REFRESH, enabled: base.isSuccess },
  });

  const views = user ? r<readonly PlanView[]>(base.data, 11) : undefined;
  const registryPaused = STOCK_TOKEN_REGISTRY ? r<boolean>(base.data, 14) : undefined;
  const positions: Position[] = ASSETS.map((asset, n) => {
    const o = n * PER;
    const reads = assetReads({ detail: detail.data, hasUser: !!user, hasVault, per: PER }, n, asset.borrowable);
    const round = r<readonly [bigint, bigint, bigint, bigint, bigint]>(detail.data, o);
    const price = round?.[1];
    const idle = hasVault ? (r<bigint>(detail.data, o + 3) ?? 0n) : 0n;
    const collateral = r<bigint>(detail.data, o + 5) ?? 0n;
    const view = views?.[n];
    const plan = view?.plan;
    const loan = adapterLoanView(asset.symbol, r<bigint>(detail.data, o + 14), r<bigint>(detail.data, o + 8), r<bigint>(detail.data, o + 7) ?? 0n);
    return {
      asset,
      price,
      priceUpdatedAt: round?.[3],
      feedFrozen: r<boolean>(detail.data, o + 1),
      transfersPaused: pauseState(r<boolean>(detail.data, o + 2), registryPaused, !!STOCK_TOKEN_REGISTRY),
      idle,
      wallet: user ? (r<bigint>(detail.data, o + 4) ?? 0n) : 0n,
      collateral,
      debt: r<bigint>(detail.data, o + 6) ?? 0n,
      fee: hasVault ? (r<bigint>(detail.data, o + 13) ?? 0n) : 0n,
      maxDebt: loan.maxDebt,
      health: loan.health,
      ratePerSecond: r<bigint>(detail.data, o + 9),
      liquidity: r<bigint>(detail.data, o + 10),
      value: price ? assetValue(idle + collateral, price, asset.decimals) : 0n,
      putIn: user ? (r<bigint>(detail.data, o + 11) ?? 0n) + (r<bigint>(detail.data, o + 12) ?? 0n) : 0n,
      recurring:
        view?.active && plan && plan.usdcPerBuy > 0n
          ? {
              usdcPerBuy: plan.usdcPerBuy,
              interval: Number(plan.interval),
              nextBuyAt: Number(plan.nextBuyAt),
              slippageBps: Number(plan.maxSlippageBps),
              buysLeft: Number(plan.buysLeft),
            }
          : undefined,
      runsDone: plan ? Number(plan.runsDone) : 0,
      lastBuyAt: plan ? Number(plan.lastBuyAt) : 0,
      planCheck: view
        ? { due: view.due, priceOk: view.priceOk, sequencerOk: view.sequencerOk, priceUpdatedAt: Number(view.priceUpdatedAt), maxPriceAge: Number(view.maxPriceAge) }
        : undefined,
      known: reads.known,
      limitKnown: reads.limitKnown,
      feeKnown: reads.feeKnown,
    };
  });

  const vo = ASSETS.length * PER;
  const borrowCapBps = hasVault ? (r<number>(detail.data, vo) ?? 5000) : 5000;
  const earning = hasVault ? (r<bigint>(detail.data, vo + 1) ?? 0n) : 0n;
  const vaultUsdc = hasVault ? (r<bigint>(detail.data, vo + 2) ?? 0n) : 0n;
  const reservedFees = hasVault ? (r<bigint>(detail.data, vo + 3) ?? 0n) : 0n;
  const keeper = r<Address>(base.data, 12);
  // Newest first, every run with pay left (older pay is never cut off); see lib/pay-runs.ts.
  const claims = user ? (pay.data?.claims ?? []) : [];
  // Ranked: active and funded first, unfunded and paused after (never dropped).
  const schedules: Schedule[] = user
    ? (pay.data?.schedules ?? []).map((s) => {
        const idx = s.employees.findIndex((e) => e.toLowerCase() === who.toLowerCase());
        return { ...s, mine: idx >= 0 ? s.amounts[idx] : 0n };
      })
    : [];

  // Red audit I-03: "ready" only once the reads that money buttons depend on came back (lib/portfolio-core.ts).
  // A failed read is never shown as 0: pages check `ready` and offer `retry` on `error`.
  // The pay lists are kept out of `ready` on purpose: anyone can add runs and schedules naming anyone,
  // so a slow or failed pay read must never hold the money buttons (exits included). They have their own flags.
  // Ready once there is data; a failed later refetch keeps the last good lists (with payError), so the
  // Claim button never disappears because one poll failed (R2-A04).
  const payReady = !payEnabled || pay.data !== undefined;
  const settled = !base.isPending && (!base.isSuccess || !detail.isPending);
  const coreOk = coreReadsOk({
    base: base.data,
    detail: detail.data,
    hasUser: !!user,
    hasVault,
    borrowable: ASSETS.map((a) => a.borrowable),
    per: PER,
    vaultOffset: ASSETS.length * PER,
  });
  // Data present, not "the last fetch succeeded": one failed 10-second refetch keeps the last good
  // numbers (and sets `error` for the notice) instead of switching every button off (round 2 review).
  const ready = !!user && base.data !== undefined && detail.data !== undefined && coreOk;
  // Assets whose own reads failed: shown as unknown with a retry, while every other asset keeps working.
  const failedAssets = ready ? positions.filter((x) => !x.known).map((x) => x.asset.symbol) : [];
  const error = !!user && settled && (!ready || failedAssets.length > 0 || base.isError || detail.isError);

  const plan = r<readonly [readonly Address[], readonly number[]]>(base.data, 3);
  const emergencyRule = r<readonly [Address, number, bigint, number]>(base.data, 4);

  return {
    user,
    loading: base.isLoading || detail.isLoading || (payEnabled && pay.isLoading),
    /**
     * True once the shared reads every money action depends on (vault, wallet cash, allowance, plans,
     * vault cash) came back. Each asset has its own `known` (exits) and `limitKnown` (borrowing); pay
     * lists have `payReady`. One asset failing never turns this off (red audit R2-A04, R2-B01). Until then amounts below may be 0 because
     * they are unknown: never offer a money action or show a total as real before `ready`.
     */
    ready,
    /** True when some reads finished with a failure (shared ones, or one asset's). Show a calm error with `retry`, not zeros. */
    error,
    /**
     * Symbols whose own reads failed while the shared reads are fine (red audit R2-A04). Only those
     * assets are unknown (Position.known false); everything else, exits included, keeps working.
     */
    failedAssets,
    /** True once the unclaimed pay and schedules are read (claims, totalClaimable, schedules*). */
    payReady: !!user && payReady,
    /** True when the last pay read failed. With payReady it means the lists shown may be out of date; without it, nothing could be read. Offer `retry`. */
    payError: !!user && payEnabled && pay.isError,
    /** Read everything again now. */
    retry: () => {
      void base.refetch();
      void detail.refetch();
      void pay.refetch();
    },
    vault: hasVault ? vault! : undefined,
    predictedVault,
    positions,
    claims,
    /** Payroll.totalClaimable: every run, including any the list could not show. */
    totalClaimable: user ? (pay.data?.totalClaimable ?? claims.reduce((a, c) => a + c.amount, 0n)) : 0n,
    /** False when some unclaimed runs could not be listed (spam far beyond the scan window, or a failed read). */
    claimsComplete: pay.data?.claimsComplete ?? true,
    borrowCapBps: BigInt(borrowCapBps),
    earning,
    vaultUsdc,
    walletUsdc: user ? (r<bigint>(base.data, 6) ?? 0n) : 0n,
    employerBalance: user ? (r<bigint>(base.data, 7) ?? 0n) : 0n,
    /** Cash the plan contract may still take from the wallet (the approval). Plans end by their own buy count. */
    routerAllowance: user ? (r<bigint>(base.data, 10) ?? 0n) : 0n,
    /** The SaveEZ keeper fixed in SipRouter, or undefined when this network has none. */
    keeper: keeper && keeper !== ZERO ? keeper : undefined,
    /** True when the SaveEZ keeper may run this wallet's due buys (SipRouter.keeperAllowed; false without a keeper). */
    keeperAllowed: user ? (r<boolean>(base.data, 13) ?? false) : false,
    /** Fees the vault holds back for SaveEZ because sending them failed: not the owner's, not counted in vaultUsdc. */
    reservedFees,
    /** Standing instruction: share of every salary per asset. */
    sipPlan: plan && user ? plan[0].map((asset, i) => ({ asset, bps: BigInt(plan[1][i]) })) : [],
    emergencyRule:
      emergencyRule && emergencyRule[1] > 0
        ? { asset: emergencyRule[0], bps: BigInt(emergencyRule[1]), threshold: emergencyRule[2], slippageBps: Number(emergencyRule[3] ?? 0) }
        : undefined,
    emergencyActive: r<boolean>(base.data, 5) ?? false,
    schedulesPayingMe: schedules.filter((s) => s.mine > 0n),
    schedulesIRun: schedules.filter((s) => user && s.employer.toLowerCase() === user.toLowerCase()),
    totalAssetValue: positions.reduce((a, p) => a + p.value, 0n),
    /** Lifetime USDC put into assets, all assets together. */
    totalPutIn: positions.reduce((a, p) => a + p.putIn, 0n),
    totalDebt: positions.reduce((a, p) => a + p.debt, 0n),
    /** SaveEZ borrow fees owed across all loans, paid on repayment. */
    totalBorrowFees: positions.reduce((a, p) => a + p.fee, 0n),
  };
}
