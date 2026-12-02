import { createPublicClient, erc20Abi, http, type ContractFunctionParameters } from "viem";
import { factoryAbi, lendingAdapterAbi, mockFeedAbi, priceGuardAbi, routerAbi, sellRouterAbi, vaultAbi } from "../../abis.ts";
import { earnFeeNow, type PositionLike } from "../../chat/buildCalls.ts";
import { ADDR, ASSETS, EARN_FEE_BPS, SELL_ROUTER, STOCK_TOKEN_REGISTRY, ZERO, type Address } from "../../contracts.ts";
import { MAX_OPEN_ORDERS, zipOrders, type OpenOrder, type OrderData } from "../../sell.ts";
// Robinhood stock tokens expose a per-token pause flag (`tokenPaused()`), and the shared registry a
// global one (`paused()`): either stops transfers (audit D-W-02).
import { REGISTRY_PAUSE_ABI, TOKEN_PAUSE_ABI } from "../../token-pause.ts";
import { adapterLoanView, UI_MULTIPLIER_ABI } from "../../health-margin.ts";
import { CHAIN, RPC_URL } from "../../network.ts";

/**
 * Server-only chain reads for the agent tools, on the network chosen in lib/network.ts (never a
 * hard-coded chain). View calls only: nothing here can send a transaction, and there is no key.
 */

export type AgentPosition = PositionLike & {
  maxDebt: bigint;
  health?: bigint;
  priceUpdatedAt?: bigint;
  /** SipRouter v2 planOf: lifetime recurring buys of this asset by this wallet (kept after a plan ends), for get_progress. */
  runsDone?: number;
  /** SipRouter v2 planOf: when the last recurring buy of this asset ran (unix seconds, 0 = never). */
  lastBuyAt?: number;
  /**
   * False when this asset's free, wallet, locked, loan or fee read failed (red audit R2-B07): those amounts
   * read as 0 but are unknown, so no tool may act on them.
   */
  known?: boolean;
  /** True when the lending market's liquidation limit read failed (its Morpho oracle reverted): no new borrowing there. */
  limitFailed?: boolean;
};

export type WalletState = {
  wallet: Address;
  /** The wallet's vault, if it has been created (factory.vaultOf). */
  vault?: Address;
  /** Where the vault will be created (factory.predictVault). */
  predictedVault?: Address;
  walletUsdc: bigint;
  vaultUsdc: bigint;
  routerAllowance: bigint;
  /** Cash (USDG) the wallet allowed its (existing or predicted) vault to take. */
  vaultUsdcAllowance: bigint;
  borrowCapBps: bigint;
  yieldAdapter?: Address;
  earning?: { balance: bigint; principal: bigint; feeOwed: bigint };
  positions: AgentPosition[];
  /** SipRouter v2: true when the SaveEZ keeper may run this wallet's due buys (false when the network has no keeper). */
  keeperAllowed?: boolean;
  /** True when any balance read the tools rely on failed (red audit R2-B07): answer chain_unavailable, never act on zeros. */
  incomplete?: boolean;
};

/** One open order's SellRouter.canFill / canFillBy answer (reason is the FillCheck index). */
export type FillCheckRead = { ok: boolean; reason: number; minUsdcOut: bigint };

/** What the sell tools read from SellRouter for one wallet (lib/server/agent/sell.ts). */
export type SellState = {
  /** EmployeeVault.isSellRouter(SELL_ROUTER) for the wallet's vault (false without a vault). */
  vaultSellOn: boolean;
  /** SellRouter.keeperAllowed(wallet); undefined when the read failed (audit S-08: never shown as "on"). */
  keeperAllowed?: boolean;
  /** Allowance of each asked token to SellRouter, keyed by the lower-case token address. */
  allowances: Record<string, bigint>;
  /** The wallet's open orders (SellRouter.openOrdersOf, at most MAX_OPEN_ORDERS). */
  orders: OpenOrder[];
  /**
   * Per order id (decimal string): canFill (the keeper's view) when the keeper may fill, else
   * canFillBy(id, wallet) (what the owner could do).
   */
  checks: Record<string, FillCheckRead>;
};

export interface ChainReader {
  walletState(wallet: Address): Promise<WalletState>;
  /** SipRouter.quoteAtOracle: asset units a cash (USDG) amount buys at the oracle price. */
  quoteAtOracle(token: Address, usdc: bigint): Promise<bigint | undefined>;
  /** SellRouter reads for one wallet: vault switch, keeper setting, token allowances, open orders and fill checks. */
  sellState(wallet: Address, vault: Address | undefined, tokens: readonly Address[]): Promise<SellState>;
  /**
   * PriceGuard.minUsdcOut: the least cash a guarded sale of `amount` must get (oracle value minus the
   * pool fee minus `slippageBps`). Undefined while PriceGuard refuses the price (stale on weekends and
   * holidays, oracle paused, network paused).
   */
  sellMinimum(token: Address, amount: bigint, slippageBps: number): Promise<bigint | undefined>;
  /**
   * PriceGuard.priceStatus: whether PriceGuard accepts the token's price now (`ok`). Undefined when the
   * network did not answer (audit S-10: an outage is not a market pause).
   */
  priceStatus(token: Address): Promise<{ ok: boolean } | undefined>;
  /** PriceGuard.poolFeeOf: the asset's exchange pool fee in millionths (audit C-01). Undefined when the read fails. */
  poolFee(token: Address): Promise<number | undefined>;
  /**
   * Each token's oraclePaused() flag (Robinhood's corporate-action pause), keyed by lower-case address. A
   * token whose read failed is left out (unknown). Used by the loan tools to leave paused stocks out.
   */
  oraclePaused(tokens: readonly Address[]): Promise<Record<string, boolean>>;
}

/** Robinhood's corporate-action flag on every stock token (and on the testnet tokens). */
const ORACLE_PAUSE_ABI = [{ type: "function", name: "oraclePaused", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] }] as const;

const PER = 12;

export function viemChainReader(): ChainReader {
  const client = createPublicClient({ chain: CHAIN, transport: http(RPC_URL, { timeout: 8_000 }) });
  return {
    async quoteAtOracle(token, usdc) {
      try {
        return (await client.readContract({ address: ADDR.router, abi: routerAbi, functionName: "quoteAtOracle", args: [token, usdc] })) as bigint;
      } catch {
        return undefined;
      }
    },
    async sellMinimum(token, amount, slippageBps) {
      try {
        return (await client.readContract({ address: ADDR.priceGuard, abi: priceGuardAbi, functionName: "minUsdcOut", args: [token, amount, slippageBps] })) as bigint;
      } catch {
        return undefined;
      }
    },
    async priceStatus(token) {
      try {
        const r = (await client.readContract({ address: ADDR.priceGuard, abi: priceGuardAbi, functionName: "priceStatus", args: [token] })) as unknown as readonly [boolean, ...unknown[]];
        return { ok: r[0] === true };
      } catch {
        return undefined;
      }
    },
    async poolFee(token) {
      try {
        return Number(await client.readContract({ address: ADDR.priceGuard, abi: priceGuardAbi, functionName: "poolFeeOf", args: [token] }));
      } catch {
        return undefined;
      }
    },
    async oraclePaused(tokens) {
      const out: Record<string, boolean> = {};
      if (tokens.length === 0) return out;
      try {
        const res = await client.multicall({ contracts: tokens.map((t) => ({ address: t, abi: ORACLE_PAUSE_ABI, functionName: "oraclePaused" })), allowFailure: true });
        tokens.forEach((t, i) => {
          if (res[i]?.status === "success") out[t.toLowerCase()] = res[i].result as boolean;
        });
      } catch {
        /* unknown: nothing left out by this read */
      }
      return out;
    },
    async sellState(wallet, vault, tokens) {
      const router = SELL_ROUTER;
      if (!router) throw new Error("SellRouter is not deployed");
      const head = await client.multicall({
        contracts: [
          { address: router, abi: sellRouterAbi, functionName: "keeperAllowed", args: [wallet] },
          { address: router, abi: sellRouterAbi, functionName: "openOrdersOf", args: [wallet, 0n, BigInt(MAX_OPEN_ORDERS)] },
          { address: vault ?? ZERO, abi: vaultAbi, functionName: "isSellRouter", args: [router] },
          ...tokens.map((t) => ({ address: t, abi: erc20Abi, functionName: "allowance", args: [wallet, router] })),
        ] as unknown as readonly ContractFunctionParameters[],
        allowFailure: true,
      });
      if (head[1]?.status !== "success") throw new Error("could not read SellRouter");
      const [ids, list] = head[1].result as unknown as [readonly bigint[], readonly OrderData[]];
      const orders = zipOrders(ids, list);
      const keeperAllowed = head[0]?.status === "success" ? (head[0].result as boolean) : undefined;
      const allowances: Record<string, bigint> = {};
      tokens.forEach((t, i) => {
        const r = head[3 + i];
        if (r?.status === "success") allowances[t.toLowerCase()] = r.result as bigint;
      });
      const checks: Record<string, FillCheckRead> = {};
      if (orders.length) {
        // Pinned to one block so every check sees the same state.
        const blockNumber = await client.getBlockNumber();
        const res = await client.multicall({
          blockNumber,
          contracts: orders.map((o) =>
            keeperAllowed
              ? { address: router, abi: sellRouterAbi, functionName: "canFill", args: [o.id] }
              : { address: router, abi: sellRouterAbi, functionName: "canFillBy", args: [o.id, wallet] },
          ) as unknown as readonly ContractFunctionParameters[],
          allowFailure: true,
        });
        orders.forEach((o, i) => {
          const r = res[i];
          if (r?.status !== "success") return;
          const [ok, reason, minUsdcOut] = r.result as unknown as [boolean, number, bigint];
          checks[o.id.toString()] = { ok, reason: Number(reason), minUsdcOut };
        });
      }
      return { vaultSellOn: !!vault && head[2]?.status === "success" && head[2].result === true, keeperAllowed, allowances, orders, checks };
    },
    async walletState(wallet) {
      const head = await client.multicall({
        contracts: [
          { address: ADDR.factory, abi: factoryAbi, functionName: "vaultOf", args: [wallet] },
          { address: ADDR.factory, abi: factoryAbi, functionName: "predictVault", args: [wallet] },
        ] as unknown as readonly ContractFunctionParameters[],
        allowFailure: true,
      });
      if (head[0]?.status !== "success") throw new Error("could not read the vault factory");
      const vaultRaw = head[0].result as Address;
      const vault = vaultRaw && vaultRaw.toLowerCase() !== ZERO ? vaultRaw : undefined;
      const predictedVault = head[1]?.status === "success" ? (head[1].result as Address) : undefined;
      const v = vault ?? ZERO;
      const spenderVault = vault ?? predictedVault ?? ZERO;
      const per = ASSETS.flatMap((a) => [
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
        { address: a.token, abi: TOKEN_PAUSE_ABI, functionName: "tokenPaused" },
        // Last (o + 11): the dividend multiplier, for the D-C-10 health margin (lib/health-margin.ts).
        { address: a.token, abi: UI_MULTIPLIER_ABI, functionName: "uiMultiplier" },
      ]);
      const tail = [
        { address: ADDR.usdc, abi: erc20Abi, functionName: "balanceOf", args: [wallet] },
        // Free cash in the vault: unpaid SaveEZ fees held there are not the owner's (EmployeeVault v2 idleOf).
        { address: v, abi: vaultAbi, functionName: "idleOf", args: [ADDR.usdc] },
        { address: ADDR.usdc, abi: erc20Abi, functionName: "allowance", args: [wallet, ADDR.router] },
        { address: ADDR.usdc, abi: erc20Abi, functionName: "allowance", args: [wallet, spenderVault] },
        { address: v, abi: vaultAbi, functionName: "borrowCapBps" },
        { address: v, abi: vaultAbi, functionName: "earningBalance" },
        { address: v, abi: vaultAbi, functionName: "earnPrincipal" },
        { address: v, abi: vaultAbi, functionName: "earnFeeOwed" },
        { address: v, abi: vaultAbi, functionName: "earnFeeUpdatedAt" },
        { address: ADDR.factory, abi: factoryAbi, functionName: "yieldAdapter" },
        { address: ADDR.router, abi: routerAbi, functionName: "keeperAllowed", args: [wallet] },
        // Last (t + 11): the registry's global pause, when the deployment record names the registry.
        ...(STOCK_TOKEN_REGISTRY ? [{ address: STOCK_TOKEN_REGISTRY, abi: REGISTRY_PAUSE_ABI, functionName: "paused" }] : []),
      ];
      const res = await client.multicall({ contracts: [...per, ...tail] as unknown as readonly ContractFunctionParameters[], allowFailure: true });
      const get = <T>(i: number): T | undefined => (res[i]?.status === "success" ? (res[i].result as T) : undefined);
      const okAt = (i: number) => res[i]?.status === "success";
      const has = !!vault;
      const registryPaused = STOCK_TOKEN_REGISTRY ? get<boolean>(ASSETS.length * PER + 11) === true : false;
      const positions: AgentPosition[] = ASSETS.map((asset, n) => {
        const o = n * PER;
        const round = get<readonly [bigint, bigint, bigint, bigint, bigint]>(o);
        // SipRouter v2 planOf: stock, usdcPerBuy, interval, nextBuyAt, maxSlippageBps, buysLeft, runsDone, lastBuyAt.
        const plan = get<readonly [Address, bigint, number, number, number, number, number, number]>(o + 8);
        const lend = asset.borrowable && has;
        // SPCX, GOOGL, AAPL: the adapter's numbers divided by uiMultiplier() (delta audit D-C-10).
        const loan = adapterLoanView(asset.symbol, get<bigint>(o + 11), lend ? get<bigint>(o + 6) : undefined, lend ? (get<bigint>(o + 5) ?? 0n) : 0n);
        return {
          asset,
          price: round && round[1] > 0n ? round[1] : undefined,
          priceUpdatedAt: round?.[3],
          idle: has ? (get<bigint>(o + 1) ?? 0n) : 0n,
          wallet: get<bigint>(o + 2) ?? 0n,
          collateral: lend ? (get<bigint>(o + 3) ?? 0n) : 0n,
          debt: lend ? (get<bigint>(o + 4) ?? 0n) : 0n,
          maxDebt: loan.maxDebt,
          health: loan.health,
          liquidity: asset.borrowable ? get<bigint>(o + 7) : undefined,
          recurring:
            plan && plan[1] > 0n
              ? {
                  usdcPerBuy: plan[1],
                  interval: Number(plan[2]),
                  nextBuyAt: Number(plan[3]),
                  slippageBps: Number(plan[4]),
                  buysLeft: Number(plan[5]),
                }
              : undefined,
          fee: lend ? (get<bigint>(o + 9) ?? 0n) : 0n,
          transfersPaused: get<boolean>(o + 10) === true || registryPaused,
          // Same planOf result as `recurring` above (no extra call): the XP streak inputs.
          runsDone: plan ? Number(plan[6]) : 0,
          lastBuyAt: plan ? Number(plan[7]) : 0,
          known: okAt(o + 2) && (!has || okAt(o + 1)) && (!lend || (okAt(o + 3) && okAt(o + 4) && okAt(o + 9))),
          limitFailed: lend && !okAt(o + 5),
        };
      });
      const t = ASSETS.length * PER;
      const yieldAdapter = get<Address>(t + 9);
      const principal = has ? (get<bigint>(t + 6) ?? 0n) : 0n;
      return {
        wallet,
        vault,
        predictedVault,
        walletUsdc: get<bigint>(t) ?? 0n,
        vaultUsdc: has ? (get<bigint>(t + 1) ?? 0n) : 0n,
        routerAllowance: get<bigint>(t + 2) ?? 0n,
        vaultUsdcAllowance: spenderVault === ZERO ? 0n : (get<bigint>(t + 3) ?? 0n),
        borrowCapBps: BigInt(has ? (get<number | bigint>(t + 4) ?? 5000) : 5000),
        yieldAdapter: yieldAdapter && yieldAdapter.toLowerCase() !== ZERO ? yieldAdapter : undefined,
        earning: has
          ? {
              balance: get<bigint>(t + 5) ?? 0n,
              principal,
              feeOwed: earnFeeNow(get<bigint>(t + 7) ?? 0n, principal, BigInt(get<number | bigint>(t + 8) ?? 0), EARN_FEE_BPS, Math.floor(Date.now() / 1000)),
            }
          : undefined,
        positions,
        keeperAllowed: get<boolean>(t + 10),
        incomplete: positions.some((p) => p.known === false) || !okAt(t) || (has && !okAt(t + 1)),
      };
    },
  };
}
