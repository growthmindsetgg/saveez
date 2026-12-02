import { ADDR, ASSETS, type Address } from "../../contracts.ts";
import type { AgentPosition, ChainReader, SellState, WalletState } from "./chain.ts";
import type { MarketsProvider } from "./markets.ts";

/** Test doubles for the agent tools: a chain with a funded wallet, and a canned market list. */

/** Fake Chainlink prices (USD, 8 decimals as on chain) for the fake chain. Real assets have no fixed price. */
const PRICES: Record<string, number> = { NVDA: 182.4, AAPL: 278.1, SPY: 680, QQQ: 610, GOOGL: 320, TSLA: 430, SPCX: 95 };
export const fakePrice = (symbol: string): bigint => BigInt(Math.round((PRICES[symbol] ?? 100) * 1e8));

export const WALLET: Address = "0x1111111111111111111111111111111111111111";
export const PREDICTED: Address = "0x2222222222222222222222222222222222222222";
export const VAULT: Address = "0x3333333333333333333333333333333333333333";
export const YIELD: Address = "0x4444444444444444444444444444444444444444";

export function fakeState(over: Partial<WalletState> = {}): WalletState {
  const positions: AgentPosition[] = ASSETS.map((asset) => ({
    asset,
    price: fakePrice(asset.symbol),
    idle: 0n,
    wallet: 0n,
    collateral: 0n,
    debt: 0n,
    fee: 0n,
    maxDebt: 0n,
    liquidity: 0n,
    transfersPaused: false,
  }));
  return {
    wallet: WALLET,
    vault: undefined,
    predictedVault: PREDICTED,
    walletUsdc: 1_000n * 1_000_000n,
    vaultUsdc: 0n,
    routerAllowance: 0n,
    vaultUsdcAllowance: 0n,
    borrowCapBps: 5000n,
    yieldAdapter: YIELD,
    earning: undefined,
    positions,
    ...over,
  };
}

/** A SellRouter read for the fake chain: selling off, keeper allowed, no orders, no allowances. */
export function fakeSell(over: Partial<SellState> = {}): SellState {
  return { vaultSellOn: false, keeperAllowed: true, allowances: {}, orders: [], checks: {}, ...over };
}

export function fakeChain(
  state: WalletState = fakeState(),
  opts: { fail?: boolean; sell?: SellState; marketClosed?: boolean; poolFee?: number | null; paused?: readonly string[] } = {},
): ChainReader & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async walletState(w) {
      calls.push(`walletState:${w}`);
      if (opts.fail) throw new Error("rpc down");
      return { ...state, wallet: w };
    },
    async quoteAtOracle(token, usdc) {
      calls.push(`quote:${token}:${usdc}`);
      const a = ASSETS.find((x) => x.token.toLowerCase() === token.toLowerCase());
      if (!a) return undefined;
      // cash (6 dp) / price (8 dp) in token units
      return (usdc * 10n ** BigInt(a.decimals + 2)) / fakePrice(a.symbol);
    },
    async sellState(w, vault, tokens) {
      calls.push(`sellState:${w}:${vault ?? "none"}:${tokens.length}`);
      if (opts.fail) throw new Error("rpc down");
      return opts.sell ?? fakeSell();
    },
    async priceStatus(token) {
      calls.push(`priceStatus:${token}`);
      if (opts.fail) return undefined;
      return { ok: !opts.marketClosed };
    },
    async poolFee(token) {
      calls.push(`poolFee:${token}`);
      return opts.poolFee === null ? undefined : (opts.poolFee ?? 3000);
    },
    async oraclePaused(tokens) {
      calls.push(`oraclePaused:${tokens.length}`);
      const paused = new Set((opts.paused ?? []).map((s) => s.toUpperCase()));
      return Object.fromEntries(tokens.map((t) => [t.toLowerCase(), paused.has(ASSETS.find((a) => a.token.toLowerCase() === t.toLowerCase())?.symbol.toUpperCase() ?? "")]));
    },
    async sellMinimum(token, amount, slippageBps) {
      calls.push(`sellMinimum:${token}:${amount}:${slippageBps}`);
      if (opts.marketClosed) return undefined;
      const a = ASSETS.find((x) => x.token.toLowerCase() === token.toLowerCase());
      if (!a) return undefined;
      // oracle value (6 dp) minus a 0.3% pool fee minus the slippage
      const value = (amount * fakePrice(a.symbol)) / 10n ** BigInt(a.decimals + 2);
      return (value * 997n * BigInt(10_000 - slippageBps)) / 10_000_000n;
    },
  };
}

export const fakeMarkets: MarketsProvider = {
  list: async () => [{ ticker: "NVDA", name: "NVIDIA", kind: "stock", tier: "borrow", buyable: true, issuers: [{ issuer: "robinhood", issuerName: "Robinhood", symbol: "NVDA", status: "live" }], reference: { price: 182.4 }, liquidity: "deep", big: 10n }],
  search: async (q) => (q.toLowerCase().includes("nv") ? [{ ticker: "NVDA", name: "NVIDIA" }] : []),
  aggregate: async (t) => ({ ticker: t, chainId: 4663, token: { symbol: t, buyable: true, tier: "borrow" }, best: { effPrice: 182.5, routerName: "KyberSwap", sizeUsd: 100 }, reference: { price: 182.4, source: "Chainlink" }, units: 123n }),
};

/** SaveEZ contracts a prepared step may call, computed here independently of prepare.ts. */
export function expectedAllowlist(vault?: Address, predicted?: Address): Set<string> {
  return new Set([ADDR.cash, ADDR.router, ADDR.factory, ...(vault ? [vault] : []), ...(predicted ? [predicted] : [])].map((a) => a.toLowerCase()));
}
