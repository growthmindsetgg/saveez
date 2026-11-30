"use client";

import { erc20Abi, type ContractFunctionParameters } from "viem";
import { useReadContracts } from "wagmi";
import { factoryAbi, lendingAdapterAbi, mockFeedAbi, payrollAbi, routerAbi, vaultAbi } from "./abis";
import { ADDR, ASSETS, STOCK_TOKEN_REGISTRY, ZERO, type Address, type Asset } from "./contracts";
import { assetValue } from "./format";
import { adapterLoanView, UI_MULTIPLIER_ABI } from "./health-margin";
import { pauseState, REGISTRY_PAUSE_ABI, TOKEN_PAUSE_ABI } from "./token-pause";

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
};

export type Portfolio = ReturnType<typeof usePortfolio>;

function r<T>(data: readonly { result?: unknown }[] | undefined, i: number): T | undefined {
  return data?.[i]?.result as T | undefined;
}

/** Everything the app shows about one address, refreshed every 10 seconds. */
export function usePortfolio(user: Address | undefined) {
  const who = user ?? ZERO;

  const base = useReadContracts({
    contracts: [
      { address: ADDR.factory, abi: factoryAbi, functionName: "vaultOf", args: [who] },
      { address: ADDR.factory, abi: factoryAbi, functionName: "predictVault", args: [who] },
      { address: ADDR.payroll, abi: payrollAbi, functionName: "runIdsOf", args: [who] },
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
  const runIds = (r<readonly bigint[]>(base.data, 2) ?? []).slice(-60);
  const asEmployee = user ? (r<readonly bigint[]>(base.data, 8) ?? []).slice(-12) : [];
  const asEmployer = user ? (r<readonly bigint[]>(base.data, 9) ?? []).slice(-12) : [];
  const scheduleIds = Array.from(new Set([...asEmployee, ...asEmployer].map((x) => x.toString()))).map(BigInt);
  const v = hasVault ? vault! : ZERO;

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
  const claimCalls = runIds.map((id) => ({
    address: ADDR.payroll,
    abi: payrollAbi,
    functionName: "claimable",
    args: [id, who],
  }));
  const scheduleCalls = scheduleIds.map((id) => ({
    address: ADDR.payroll,
    abi: payrollAbi,
    functionName: "getSchedule",
    args: [id],
  }));

  const detail = useReadContracts({
    contracts: [...assetCalls, ...vaultCalls, ...claimCalls, ...scheduleCalls] as unknown as Calls,
    query: { refetchInterval: REFRESH, enabled: base.isSuccess },
  });

  const views = user ? r<readonly PlanView[]>(base.data, 11) : undefined;
  const registryPaused = STOCK_TOKEN_REGISTRY ? r<boolean>(base.data, 14) : undefined;
  const positions: Position[] = ASSETS.map((asset, n) => {
    const o = n * PER;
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
    };
  });

  const vo = ASSETS.length * PER;
  const borrowCapBps = hasVault ? (r<number>(detail.data, vo) ?? 5000) : 5000;
  const earning = hasVault ? (r<bigint>(detail.data, vo + 1) ?? 0n) : 0n;
  const vaultUsdc = hasVault ? (r<bigint>(detail.data, vo + 2) ?? 0n) : 0n;
  const reservedFees = hasVault ? (r<bigint>(detail.data, vo + 3) ?? 0n) : 0n;
  const keeper = r<Address>(base.data, 12);
  const co = vo + vaultCalls.length;
  const claims = runIds
    .map((id, i) => ({ runId: id, amount: r<bigint>(detail.data, co + i) ?? 0n }))
    .filter((c) => c.amount > 0n)
    .reverse();
  const so = co + claimCalls.length;
  const schedules: Schedule[] = scheduleIds
    .map((id, i) => {
      const s = r<readonly [Address, number, number, boolean, bigint, readonly Address[], readonly bigint[]]>(
        detail.data,
        so + i,
      );
      if (!s) return undefined;
      const idx = s[5].findIndex((e) => e.toLowerCase() === who.toLowerCase());
      return {
        id,
        employer: s[0],
        interval: s[1],
        nextPayAt: s[2],
        active: s[3],
        total: s[4],
        employees: s[5],
        amounts: s[6],
        mine: idx >= 0 ? s[6][idx] : 0n,
      };
    })
    .filter((s): s is Schedule => !!s);

  const plan = r<readonly [readonly Address[], readonly number[]]>(base.data, 3);
  const emergencyRule = r<readonly [Address, number, bigint, number]>(base.data, 4);

  return {
    user,
    loading: base.isLoading || detail.isLoading,
    vault: hasVault ? vault! : undefined,
    predictedVault,
    positions,
    claims,
    totalClaimable: claims.reduce((a, c) => a + c.amount, 0n),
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
