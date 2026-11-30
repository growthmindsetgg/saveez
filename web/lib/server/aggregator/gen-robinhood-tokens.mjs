// Generates web/lib/server/aggregator/robinhood-tokens.json from docs/robinhood-assets.json (the source of truth).
// Run from web/:  node lib/server/aggregator/gen-robinhood-tokens.mjs   (reads only local files, no network).
// Every address is re-checksummed (some checksums in the asset list are not valid EIP-55).
import fs from "node:fs";
import { getAddress } from "viem";
const src = JSON.parse(fs.readFileSync("../docs/robinhood-assets.json", "utf8"));
const A = (a) => (a ? getAddress(String(a).toLowerCase()) : null);
const q = (x) => (x ? { tokensOut: x.amountOut, price: x.effectivePrice, impactPct: x.impactPct } : null);
const out = {
  _source: `Generated from docs/robinhood-assets.json (asOf ${src.asOf}, block ${src.asOfBlock}). Only the fields the app needs. Do not edit by hand: regenerate, and the registry test checks it still matches the asset list.`,
  chainId: src.chainId,
  name: src.name,
  asOf: src.asOf,
  asOfBlock: src.asOfBlock,
  rpc: src.rpc[0],
  explorer: src.explorer.official,
  usdg: { address: A(src.infra.usdg.address), symbol: "USDG", decimals: src.infra.usdg.decimals },
  usdgUsdFeed: A(src.infra.chainlinkUsdgUsd?.address ?? src.infra.usdgUsdFeed?.address),
  multicall3: A(src.infra.multicall3.address),
  uniswap: { quoterV2: A(src.infra.uniswapV3QuoterV2?.address ?? src.infra.v3QuoterV2?.address ?? src.infra.quoterV2?.address), v4Quoter: A(src.infra.uniswapV4Quoter?.address ?? src.infra.v4Quoter?.address) },
  tokens: src.assets.map((t) => ({
    symbol: t.symbol,
    name: t.name,
    kind: t.kind,
    address: A(t.token),
    decimals: t.decimals,
    tier: t.tier,
    uiMultiplier: Number(t.uiMultiplier),
    feed: t.feed ? { address: A(t.feed.address), decimals: t.feed.decimals, verified: t.feed.verified === true, ...(t.feed.feed247 ? { feed247: A(t.feed.feed247.address) } : {}) } : null,
    v3: t.v3Pool ? { pool: A(t.v3Pool.address), fee: t.v3Pool.fee, liquidityUsd: t.v3Pool.liquidityUsd, q1k: q(t.v3Pool.quote1kUsdg), q10k: q(t.v3Pool.quote10kUsdg) } : null,
    v4: t.v4Pool
      ? { poolId: t.v4Pool.poolId, key: { currency0: A(t.v4Pool.poolKey.currency0), currency1: A(t.v4Pool.poolKey.currency1), fee: t.v4Pool.poolKey.fee, tickSpacing: t.v4Pool.poolKey.tickSpacing, hooks: A(t.v4Pool.poolKey.hooks) }, hasHooks: t.v4Pool.hasHooks === true, q1k: q(t.v4Pool.quote1kUsdg), q10k: q(t.v4Pool.quote10kUsdg) }
      : null,
    morpho: t.morphoMarket ? { usable: t.morphoMarket.usable === true, lltv: t.morphoMarket.lltv } : null,
    snapshot: { liquidityUsd: t.liquidityUsd ?? null, volume24hUsd: t.volume24hUsd ?? null, holders: t.holders ?? null },
  })),
};
for (const [k, v] of Object.entries({ usdgUsdFeed: out.usdgUsdFeed, quoterV2: out.uniswap.quoterV2, v4Quoter: out.uniswap.v4Quoter })) if (!v) console.error("MISSING", k, Object.keys(src.infra));
fs.writeFileSync("lib/server/aggregator/robinhood-tokens.json", JSON.stringify(out, null, 1) + "\n");
console.log(out.tokens.length, fs.statSync("lib/server/aggregator/robinhood-tokens.json").size, out.usdgUsdFeed, out.uniswap);
