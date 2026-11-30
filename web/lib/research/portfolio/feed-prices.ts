import { createPublicClient, http } from "viem";
import { ASSETS } from "../../contracts.ts";
import { CHAIN, EXPLORER, NETWORK_NAME, RPC_URL } from "../../network.ts";
import type { PriceQuote } from "./analyze.ts";
import type { FeedPriceReader } from "./handlers.ts";

/** The two Chainlink AggregatorV3 reads we need. */
const aggregatorV3Abi = [
  {
    type: "function",
    name: "latestRoundData",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "roundId", type: "uint80" },
      { name: "answer", type: "int256" },
      { name: "startedAt", type: "uint256" },
      { name: "updatedAt", type: "uint256" },
      { name: "answeredInRound", type: "uint80" },
    ],
  },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint8" }] },
] as const;

/**
 * Prices for holdings research has no price for (assets outside the research universe, or a day with
 * no reading), read from each asset's Chainlink Robinhood price feed in the deployment (the feed
 * prices one token, dividend multiplier included). The feeds hold their last price outside market
 * hours. Server only; read calls, never a transaction.
 */
const SOURCE = { name: `Chainlink Robinhood price feed on ${NETWORK_NAME} (on-chain reference price)`, url: EXPLORER };

export const readSaveEZFeedPrices: FeedPriceReader = async (assetIds) => {
  const assets = ASSETS.filter((a) => assetIds.includes(a.symbol) && /^0x[0-9a-fA-F]{40}$/.test(a.feed ?? ""));
  if (!assets.length) return {};
  const client = createPublicClient({ chain: CHAIN, transport: http(RPC_URL, { timeout: 5_000 }) });
  // Read the decimals instead of assuming 8.
  const results = await client.multicall({
    contracts: assets.flatMap((a) => [
      { address: a.feed, abi: aggregatorV3Abi, functionName: "latestRoundData" } as const,
      { address: a.feed, abi: aggregatorV3Abi, functionName: "decimals" } as const,
    ]),
    allowFailure: true,
  });
  const out: Partial<Record<string, PriceQuote>> = {};
  assets.forEach((asset, i) => {
    const r = results[2 * i];
    const dec = results[2 * i + 1];
    if (r?.status !== "success") return;
    const decimals = dec?.status === "success" ? Number(dec.result) : 8;
    const [, answer, , updatedAt] = r.result as readonly [bigint, bigint, bigint, bigint, bigint];
    const price = Number(answer) / 10 ** decimals;
    if (!(price > 0)) return;
    out[asset.symbol] = { price, source: SOURCE, asOf: new Date(Number(updatedAt) * 1000).toISOString() };
  });
  return out;
};
