import { createPublicClient, erc20Abi, http, type ContractFunctionParameters } from "viem";
import { factoryAbi, lendingAdapterAbi, mockFeedAbi, routerAbi, vaultAbi } from "../abis.ts";
import { ADDR, ASSETS, EARN_FEE_BPS, IS_DEPLOYED, ZERO, type Address } from "../contracts.ts";
import { CHAIN, NETWORK_NAME, RPC_URL } from "../network.ts";
import { adapterLoanView, UI_MULTIPLIER_ABI } from "../health-margin.ts";
import { earnFeeNow } from "./buildCalls.ts";
import type { Holding, Snapshot } from "./summary.ts";

/**
 * Server only: reads one wallet's balances, loans and plans from the site's network for the chat read
 * tools, with view calls only (never a transaction). The same contract reads usePortfolio makes in
 * the browser, in one multicall. Addresses stay here; summary.ts turns this into symbol-only text.
 */

const PER = 11;

export async function readSnapshot(wallet: Address): Promise<Snapshot> {
  if (!IS_DEPLOYED) throw new Error(`SaveEZ is not deployed on ${NETWORK_NAME} yet.`);
  const client = createPublicClient({ chain: CHAIN, transport: http(RPC_URL, { timeout: 8_000 }) });
  const vault = (await client.readContract({ address: ADDR.factory, abi: factoryAbi, functionName: "vaultOf", args: [wallet] })) as Address;
  const hasVault = vault !== ZERO;
  const v = hasVault ? vault : ZERO;
  const calls = ASSETS.flatMap((a) => [
    { address: a.feed, abi: mockFeedAbi, functionName: "latestRoundData" },
    { address: v, abi: vaultAbi, functionName: "idleOf", args: [a.token] },
    { address: a.token, abi: erc20Abi, functionName: "balanceOf", args: [wallet] },
    { address: a.adapter, abi: lendingAdapterAbi, functionName: "collateralOf", args: [v] },
    { address: a.adapter, abi: lendingAdapterAbi, functionName: "debtOf", args: [v] },
    { address: a.adapter, abi: lendingAdapterAbi, functionName: "maxDebt", args: [v] },
    { address: a.adapter, abi: lendingAdapterAbi, functionName: "healthFactor", args: [v] },
    { address: a.adapter, abi: lendingAdapterAbi, functionName: "availableLiquidity" },
    { address: ADDR.router, abi: routerAbi, functionName: "planOf", args: [wallet, a.token] },
    { address: v, abi: vaultAbi, functionName: "borrowFeeOf", args: [a.token] },
    // Last (o + 10): the dividend multiplier, for the D-C-10 health margin (lib/health-margin.ts).
    { address: a.token, abi: UI_MULTIPLIER_ABI, functionName: "uiMultiplier" },
  ]);
  const tail = [
    { address: ADDR.cash, abi: erc20Abi, functionName: "balanceOf", args: [wallet] },
    // Free cash (USDG) in the vault: unpaid SaveEZ fees it holds back are not the owner's (EmployeeVault v2 idleOf).
    { address: v, abi: vaultAbi, functionName: "idleOf", args: [ADDR.cash] },
    { address: v, abi: vaultAbi, functionName: "borrowCapBps" },
    { address: v, abi: vaultAbi, functionName: "earningBalance" },
    { address: v, abi: vaultAbi, functionName: "earnPrincipal" },
    { address: v, abi: vaultAbi, functionName: "earnFeeOwed" },
    { address: v, abi: vaultAbi, functionName: "earnFeeUpdatedAt" },
    { address: ADDR.factory, abi: factoryAbi, functionName: "yieldAdapter" },
  ];
  const res = await client.multicall({ contracts: [...calls, ...tail] as unknown as readonly ContractFunctionParameters[], allowFailure: true });
  const get = <T>(i: number): T | undefined => (res[i]?.status === "success" ? (res[i].result as T) : undefined);

  const holdings: Holding[] = ASSETS.map((asset, n) => {
    const o = n * PER;
    const round = get<readonly [bigint, bigint, bigint, bigint, bigint]>(o);
    // SipRouter v2 planOf: stock, usdcPerBuy, interval, nextBuyAt, maxSlippageBps, buysLeft, runsDone, lastBuyAt.
    const plan = get<readonly [Address, bigint, number, number, number, number, number, number]>(o + 8);
    const lend = asset.borrowable && hasVault;
    // SPCX, GOOGL, AAPL: the adapter's numbers divided by uiMultiplier() (delta audit D-C-10).
    const loan = adapterLoanView(asset.symbol, get<bigint>(o + 10), lend ? get<bigint>(o + 6) : undefined, lend ? (get<bigint>(o + 5) ?? 0n) : 0n);
    return {
      asset,
      price: round?.[1],
      priceUpdatedAt: round?.[3],
      idle: hasVault ? (get<bigint>(o + 1) ?? 0n) : 0n,
      wallet: get<bigint>(o + 2) ?? 0n,
      collateral: lend ? (get<bigint>(o + 3) ?? 0n) : 0n,
      debt: lend ? (get<bigint>(o + 4) ?? 0n) : 0n,
      maxDebt: loan.maxDebt,
      health: loan.health,
      liquidity: asset.borrowable ? get<bigint>(o + 7) : undefined,
      recurring: plan && plan[1] > 0n ? { usdcPerBuy: plan[1], interval: Number(plan[2]), nextBuyAt: Number(plan[3]), buysLeft: Number(plan[5]), runsDone: Number(plan[6]) } : undefined,
      fee: lend ? (get<bigint>(o + 9) ?? 0n) : 0n,
    };
  });
  const t = ASSETS.length * PER;
  const yieldAdapter = get<Address>(t + 7);
  const principal = hasVault ? (get<bigint>(t + 4) ?? 0n) : 0n;
  return {
    earnAvailable: !!yieldAdapter && yieldAdapter !== ZERO,
    earning: {
      balance: hasVault ? (get<bigint>(t + 3) ?? 0n) : 0n,
      principal,
      feeOwed: hasVault ? earnFeeNow(get<bigint>(t + 5) ?? 0n, principal, BigInt(get<number>(t + 6) ?? 0), EARN_FEE_BPS, Math.floor(Date.now() / 1000)) : 0n,
    },
    hasVault,
    walletUsdc: get<bigint>(t) ?? 0n,
    vaultUsdc: hasVault ? (get<bigint>(t + 1) ?? 0n) : 0n,
    borrowCapBps: BigInt(hasVault ? (get<number>(t + 2) ?? 5000) : 5000),
    holdings,
  };
}
