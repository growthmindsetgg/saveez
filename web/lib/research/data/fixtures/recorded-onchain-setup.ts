import type { OnchainAsset, OnchainSetup } from "../onchain.ts";

/**
 * TEST FIXTURE ONLY. The chain and contracts the recorded RPC answers in ./onchain.json and ./run.json
 * were read from (recorded on 2026-11-25, before SaveEZ moved to Robinhood Chain). The on-chain reader
 * is network-agnostic, so the tests replay these answers through it with this setup to check feed
 * bars, pool bars, the tail store and the retry rules. Production reads Robinhood Chain
 * (onchain.ts ONCHAIN_SETUP); nothing here is used by the app.
 *
 * The fixtures cannot be re-recorded for Robinhood Chain without network access and keys
 * (record-fixtures.ts); until they are, these keep the reader's logic covered.
 */

const factory = "0x9cb220581b91b0c83223012fe69688b92ad07a76";

const assets: Record<string, OnchainAsset> = {
  mAAPL: {
    assetId: "mAAPL",
    token: { symbol: "AAPLc", address: "0xb200000000000000000000c2e324d24d7eecd1fb", decimals: 8 },
    underlying: "Apple's exchange price",
    feed: { address: "0x787f13dEa48Db0897CbCDD985de77809D837F988", description: "Coinbase AAPL", decimals: 8 },
    pool: { address: "0xf5fcb9cdafce67d50afef298f88e709d2b946ba6", venue: "concentrated-liquidity pool", factory, cashIsToken0: true },
    bars: "feed",
    poolTail: false,
    logsPerBatch: 2,
  },
  mNVDA: {
    assetId: "mNVDA",
    token: { symbol: "NVDAc", address: "0xb20000000000000000000078ee7ce2fe4908108c", decimals: 8 },
    underlying: "NVIDIA's exchange price",
    feed: { address: "0x04689a41629776563E6822F76f2e57D148d28513", description: "Coinbase NVDA", decimals: 8 },
    pool: { address: "0xf668e21993f0acd7ab00bb1cfbaed0df28a3c8ec", venue: "concentrated-liquidity pool", factory, cashIsToken0: true },
    bars: "feed",
    poolTail: false,
    logsPerBatch: 1,
  },
  mSPX: {
    assetId: "mSPX",
    token: { symbol: "deSPXA", address: "0x9c5c365e764829876243d0b289733b9d2b729685", decimals: 18 },
    underlying: "the S&P 500 index",
    oracle: {
      address: "0x98c27f1C7772d66bCF837F0b8A435A31E6e85b6d",
      morphoMarket: "0x4440abd9eff38ebf76b8f64c074682acef8c89e77555075478a7582883206604",
      baseFeed: "0x97165ad36d96567a521958cc46914160b968752b",
      loanDecimals: 6,
      collateralDecimals: 18,
    },
    pool: { address: "0xd08f1fb797bfacded23323178672557034c64cfa", venue: "Uniswap v3 pool", factory: "0x33128a8fc17869897dce68ed026d694621f6fdfd", cashIsToken0: true },
    bars: "pool",
    poolTail: true,
    logsPerBatch: 10,
  },
};

export const RECORDED_SETUP: OnchainSetup = {
  network: {
    name: "the recorded chain",
    // The chain id in the recorded eth_chainId answers.
    chainId: 0x2105,
    rpcEnv: "RECORDED_FIXTURE_RPC_URL",
    defaultRpcUrl: "https://recorded-fixture.invalid",
    explorer: "https://explorer.recorded-fixture.invalid",
    cash: { symbol: "USDC", address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", decimals: 6 },
    morpho: "0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb",
  },
  assets,
};

/** The oracle base feed of the recorded mSPX asset (its reads revert for most callers). */
export const RECORDED_DESPXA_FEED = "0x97165ad36d96567a521958cc46914160b968752b";
