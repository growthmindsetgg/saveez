import { createPublicClient, decodeFunctionResult, defineChain, encodeFunctionData, erc20Abi, http, parseAbi, type PublicClient } from "viem";
import * as network from "../../network.ts";
import { ROBINHOOD } from "./issuers.ts";
import type { FeedReader, FeedRound } from "./prices.ts";
import type { PoolQuoter } from "./routers.ts";
import type { Address, Hex, Simulation } from "./types.ts";

/**
 * Robinhood Chain MAINNET reads for the aggregator (chain 4663, pinned in robinhood-tokens.json):
 * Chainlink feeds, direct Uniswap pool quotes and the buy simulation. Read-only eth_call /
 * eth_simulateV1; nothing is signed or sent.
 *
 * RPC: ROBINHOOD_RPC_URL, else the app's own RPC when the app runs on chain 4663, else the official
 * public endpoint (rate limited; set a paid RPC in production).
 */

/**
 * The app's network as lib/network.ts describes it, read defensively: that file is owned elsewhere
 * and its export names may change. Missing names are treated as unknown, never as a match.
 * TODO(network.ts): drop the defensive reads once CHAIN_ID, RPC_URL and CASH are settled there.
 */
const NET = network as unknown as Record<string, unknown>;
export function appNetwork(): { chainId: number | null; rpcUrl: string | null; cash: string | null } {
  const chainId = typeof NET.CHAIN_ID === "number" ? NET.CHAIN_ID : null;
  const rpcUrl = typeof NET.RPC_URL === "string" ? NET.RPC_URL : null;
  const c = NET.CASH;
  const cash = typeof c === "string" ? c : c && typeof c === "object" && typeof (c as { address?: unknown }).address === "string" ? (c as { address: string }).address : null;
  return { chainId, rpcUrl, cash };
}

/**
 * True when this deployment may build buys: the app runs on Robinhood Chain (4663) and its cash
 * token, when named, is the pinned USDG. Anything else (another chain, a different cash token, or
 * names missing from network.ts) refuses builds.
 */
export function appCanBuild(): boolean {
  const n = appNetwork();
  if (n.chainId !== ROBINHOOD.chainId) return false;
  if (n.cash !== null && n.cash.toLowerCase() !== ROBINHOOD.usdg.toLowerCase()) return false;
  return true;
}

export function robinhoodRpcUrl(env: { ROBINHOOD_RPC_URL?: string } = process.env as Record<string, string | undefined>) {
  const n = appNetwork();
  return env.ROBINHOOD_RPC_URL || (n.chainId === ROBINHOOD.chainId && n.rpcUrl) || ROBINHOOD.rpc;
}

const chain = defineChain({
  id: ROBINHOOD.chainId,
  name: ROBINHOOD.name,
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [ROBINHOOD.rpc] } },
  contracts: { multicall3: { address: ROBINHOOD.multicall3 } },
});

let client: PublicClient | undefined;
export function robinhoodClient(): PublicClient {
  if (!client) client = createPublicClient({ chain, transport: http(robinhoodRpcUrl(), { timeout: 8000 }), batch: { multicall: true } }) as PublicClient;
  return client;
}

const AGGREGATOR_V3 = parseAbi([
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
  "function decimals() view returns (uint8)",
]);

/** Reads latestRoundData and decimals of every feed in one multicall. Feeds that fail are left out. */
export const readFeedsOnchain: FeedReader = async (feeds) => {
  const results = await robinhoodClient().multicall({
    allowFailure: true,
    multicallAddress: ROBINHOOD.multicall3,
    contracts: feeds.flatMap((address) => [
      { address, abi: AGGREGATOR_V3, functionName: "latestRoundData" } as const,
      { address, abi: AGGREGATOR_V3, functionName: "decimals" } as const,
    ]),
  });
  const out = new Map<string, FeedRound>();
  feeds.forEach((feed, i) => {
    const round = results[i * 2];
    const dec = results[i * 2 + 1];
    if (round.status !== "success" || dec.status !== "success") return;
    const [roundId, answer, , updatedAt, answeredInRound] = round.result as readonly [bigint, bigint, bigint, bigint, bigint];
    // A round answered in an earlier round is a carried-over answer: no reference from it (audit D-W-07).
    if (answeredInRound < roundId) return;
    out.set(feed.toLowerCase(), { answer, decimals: Number(dec.result), updatedAt: Number(updatedAt) });
  });
  return out;
};

const QUOTER_V2 = parseAbi([
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);
const V4_QUOTER = parseAbi([
  "function quoteExactInputSingle(((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 exactAmount, bytes hookData) params) returns (uint256 amountOut, uint256 gasEstimate)",
]);

/**
 * Quotes the token's pinned v3 pool (QuoterV2) and its pinned hook-free v4 pool (V4Quoter) for
 * `usdgIn`, with eth_call. Only pools from robinhood-tokens.json are ever quoted.
 */
export const quotePoolsOnchain: PoolQuoter = async ({ token, usdgIn }) => {
  const c = robinhoodClient();
  const usdg = ROBINHOOD.usdg;
  const { v3, v4 } = token.pools;
  const [a, b] = await Promise.allSettled([
    v3
      ? c.simulateContract({ address: ROBINHOOD.quoterV2, abi: QUOTER_V2, functionName: "quoteExactInputSingle", args: [{ tokenIn: usdg, tokenOut: token.address, amountIn: usdgIn, fee: v3.fee, sqrtPriceLimitX96: 0n }] })
      : Promise.resolve(null),
    v4 && !v4.hasHooks
      ? c.simulateContract({
          address: ROBINHOOD.v4Quoter,
          abi: V4_QUOTER,
          functionName: "quoteExactInputSingle",
          args: [{ poolKey: v4.key, zeroForOne: v4.key.currency0.toLowerCase() === usdg.toLowerCase(), exactAmount: usdgIn, hookData: "0x" }],
        })
      : Promise.resolve(null),
  ]);
  const pick = (r: PromiseSettledResult<{ result: readonly [bigint, ...unknown[]] } | null>, has: boolean) =>
    !has ? undefined : r.status === "fulfilled" && r.value ? r.value.result[0] : null;
  return { v3: pick(a, !!v3), v4: pick(b, !!v4) };
};

export type Simulator = (p: { sender: Address; recipient: Address; token: Address; minOut: bigint; steps: { to: Address; data: Hex }[] }) => Promise<Simulation>;

/**
 * Runs approve + swap in order from the sender with eth_simulateV1 and measures what the recipient
 * receives. If the RPC does not support it, the result says so (ok: null), and buildBestBuyTx then
 * refuses the buy: a passing simulation is required (audit A-02). The public Robinhood Chain RPC
 * answered eth_simulateV1 on 2026-11-29. Reasons are SaveEZ's own text; the RPC's error text is
 * only logged by name (it can contain a URL with a key).
 */
export const simulateOnchain: Simulator = async ({ sender, recipient, token, minOut, steps }) => {
  const balanceCall = { to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [recipient] }) };
  let res;
  try {
    res = await robinhoodClient().simulateCalls({ account: sender, calls: [balanceCall, ...steps.map((s) => ({ to: s.to, data: s.data })), balanceCall] });
  } catch (e) {
    console.error("buy simulation unavailable:", e instanceof Error ? e.name : "error");
    return { ok: null, reason: "Simulation is not available right now." };
  }
  const failed = res.results.findIndex((r) => r.status !== "success");
  if (failed >= 0) {
    const step = failed === 0 || failed === res.results.length - 1 ? "balance check" : failed === 1 ? "approval" : "swap";
    return { ok: false, reason: `The ${step} failed in simulation, so this buy is not offered. Check that your wallet holds enough USDG on Robinhood Chain.` };
  }
  const decode = (data: Hex) => decodeFunctionResult({ abi: erc20Abi, functionName: "balanceOf", data });
  const received = decode(res.results[res.results.length - 1].data) - decode(res.results[0].data);
  if (received < minOut) return { ok: false, reason: "The simulated swap received less than the minimum.", received: received.toString() };
  return { ok: true, received: received.toString() };
};
