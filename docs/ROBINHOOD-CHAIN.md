# Robinhood Chain: assets and infrastructure for SaveEZ

As of 2026-11-29 15:15 UTC, block 125,835,315. This was a Sunday, so the stock price feeds were frozen at Friday's last prints.

The source of truth is `docs/robinhood-assets.json`. This page summarises it and explains how it was built. Everything marked verified was read on chain with `eth_call`, `eth_getCode`, `eth_getStorageAt` or `eth_getLogs` against `https://rpc.mainnet.chain.robinhood.com`. No transactions were sent. Figures for liquidity, 24h volume and holders come from HoodScan, are off-chain, and carry `marketDataVerified: false`.

## Key findings

1. **The token universe is 205, not 191.** Robinhood's registry (`api.robinhood.com/rhj/assets`, which drives the docs' Token Contracts page) lists 205 active tokens on chain 4663. HoodScan's roster dates from 2026-09-09 and lists 191. The 14 tokens HoodScan is missing are V, CRWD, JPM, SKHY, MCD, GDX, PYPL, BND, BMNR, TTEQ, DIS, ANT, UBER and ZETA. All 205 are in the JSON. Every token has 18 decimals, confirmed on chain.
2. **Chainlink has no L2 sequencer uptime feed for Robinhood Chain.** The chain is absent from Chainlink's Robinhood feed directory (62 feeds) and from its sequencer-feeds page, and QuickNode's oracle-health docs say no such feed exists yet. Robinhood's docs tell you to check one but give no address. In the JSON, `infra.sequencerUptimeFeed` is `null`. Our contracts need a fallback check.
3. **Stock feeds stop updating outside market hours.** Chainlink's directory gives a heartbeat of 86,400 s, but the feeds publish 24/5 and hold their last price on weekends and holidays. Today the stock feeds were between 42 hours old (CRWV) and 62 hours old (SGOV). A plain "older than 24h, revert" check will block every weekend SIP run. Chainlink also publishes 24/7 variants, but only for TSLA, NVDA, GOOGL and SNDK.
4. **The feeds return the multiplier-adjusted price of one token,** as Robinhood and Chainlink document. The cleanest on-chain check is SGOV, which has paid the most dividends:
   - SGOV feed: 101.6658
   - Robinhood's raw underlying mid: 100.73
   - feed ÷ underlying = **1.00929**, against `uiMultiplier` = **1.00947**
   
   For the other tokens, feed ÷ HoodScan's DEX price is 0.97–1.006. The gap is from the weekend: feeds are frozen while DEX prices keep moving.
5. **Tiers (205 tokens):**

   | Tier | Count | Notes |
   |---|---|---|
   | borrow | 21 | Also meets every sip condition. Only 5 have a Morpho market with real money in it (≥ 10k USDG supplied): NVDA, SPY, SPCX, GOOGL, AAPL. The other 16 markets are dust ($1–$301 supplied). |
   | sip (only) | 0 | Every sip-qualifying token also has at least a dust Morpho market, so the literal definition puts it in borrow. **Filter with `tier in ('sip','borrow')`.** |
   | buy-once | 49 | Includes COIN since 3 Dec 2026 (see below). |
   | listed | 135 | |

   Use `morphoMarket.usable` before offering borrowing.

## JSON shape notes

- `rpc` is a list of URL strings you can use directly: only the official public endpoint.
- `ws` is empty, because Robinhood has no public JSON-RPC websocket.
- Provider URL templates are in `rpcProviders`.
- Every `infra` entry is an object with `address` and `verified`; `infra.usdg` also has `decimals`. The exception is `infra.sequencerUptimeFeed`, which is `null`.
- Extra top-level keys: `compliance`, `tiers`, `fieldNotes` and `counts`.

## Network

| Item | Value |
|---|---|
| Chain ID | 4663 (`0x1237`), gas in ETH, Arbitrum Nitro (Orbit) L2 using Ethereum blobs |
| Public RPC (official) | `https://rpc.mainnet.chain.robinhood.com`. Rate-limited and not for production. `eth_getLogs` allows at most 10,000,000 blocks per query, but only 100,000 when a topic is an OR-list, and returns at most 10,000 logs. |
| Production RPC | Alchemy `https://robinhood-mainnet.g.alchemy.com/v2/{KEY}` (Robinhood's recommendation, archive available). Also Chainstack, QuickNode, Blockdaemon, dRPC, Validation Cloud. |
| WebSocket | Alchemy `wss://robinhood-mainnet.g.alchemy.com/v2/{KEY}`. Robinhood has no public JSON-RPC websocket. `wss://feed.mainnet.chain.robinhood.com` (and `delayed-feed.`) is the Nitro sequencer feed for node relays, not an RPC. |
| Explorer (official) | `https://robinhoodchain.blockscout.com` (API at `/api/v2`) |
| Other explorers | `https://robin.etherscan.io`: Etherscan's explorer. It is behind Cloudflare, so we couldn't check it by script (`verified:false`). The robinscan.io, .xyz and .site sites are community-run, unaffiliated, and should not be linked. HoodScan (`hoodscan.co`) is an independent market-data site. |
| Status page | `http://status.robinhoodchain.offchain.io/` |
| Chain behaviour | The sequencer screens transactions and drops any linked to a sanctioned address. Ordering is first-come first-served, with no priority-gas auctions. `block.number` returns the L1 block number. |

## Infrastructure contracts (mainnet, all verified on chain)

| Name | Address | Check |
|---|---|---|
| USDG (Global Dollar) | `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` | 6 decimals. Upgradeable proxy, implementation `0x68184c44…`. Has admin, pause and supply-control roles. |
| WETH | `0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73` | 18 decimals |
| Morpho Blue | `0x9D53D5E3BD5e8D4cBfa6db1ca238aEA02e651010` | LLTVs 0.385, 0.625, 0.77, 0.86, 0.915, 0.945, 0.965 and 0.98 are enabled |
| AdaptiveCurveIrm | `0x2BD3d5965B26B51814AC95127B2b80dD6CcC0fa1` | `isIrmEnabled` returns true |
| MorphoChainlinkOracleV2 factory | `0xB7c16F6f8cf531447Bf27Ca7220f981e79C9cdF2` | `isMorphoChainlinkOracleV2` returns true for every chosen V2 oracle |
| Steakhouse USDG vault (steakUSDG) | `0xBEEFf033F34c046626b8d0a041844C5D1a5409dd` | ERC4626, `asset()` is USDG, totalAssets ≈ 573.4M USDG. It has no `MORPHO()` or `withdrawQueue`, so it is a Vault V2-style vault, not MetaMorpho V1. |
| Uniswap v3 factory | `0x1F7d7550b1b028F7571E69a784071F0205FD2EfA` | fee tiers 100, 500, 3000 and 10000 |
| SwapRouter02 | `0xcaf681a66D020601342297493863E78C959E5Cb2` | `factory()` and `WETH9()` match |
| v3 QuoterV2 | `0x33e885ed0Ec9bF04eCfb19341582aaDcB4c8a9E7` | from Uniswap sdk-core; `factory()` matches |
| UniversalRouter v2.1.1 | `0x8876789976dECBfcbBBe364623C63652dB8c0904` | from Uniswap universal-router-sdk |
| v4 PoolManager | `0x8366a39CC670B4001A1121B8F6A443A643e40951` | code present |
| v4 Quoter | `0x8dC178eFB8111bb0973dd9d722EbEFf267C98F94` | `poolManager()` matches |
| v4 StateView | `0xf3334192d15450cDD385C8B70e03F9a6bd9e673b` | code present |
| Permit2 | `0x000000000022D473030F116dDEE9F6B43aC78BA3` | code present; also listed in Robinhood docs |
| Multicall3 | `0xcA11bde05977b3631167028862bE2a173976CA11` | code present (3,808 bytes); every read in this work went through it. Robinhood's docs list a different contract as "L2 Multicall" (`0x2cAC2D89…`); it is not Multicall3. |
| Chainlink USDG/USD | `0x61B7e5650328764B076A108EFF5fa7282a1B9aD2` | `description()` returns "USDG / USD", 8 decimals. SVR proxy `0x901f5668…`. |
| Chainlink ETH/USD | `0x78F3556b67E17Df817D51Ef5a990cDaF09E8d3A9` | `description()` returns "ETH / USD", 8 decimals |
| Sequencer uptime feed | **none** | see key finding 2 |
| Stock-token registry | `0xe10b6f6B275de231345c20D14Ab812db62151b00` | Shared by all 205 tokens. It is the upgrade beacon, the blocklist and the global pause in one contract. `paused()` returns false. |

## Chainlink stock and ETF feeds

Chainlink lists 39 Robinhood feeds on this chain, covering 35 tickers. Four tickers (TSLA, NVDA, GOOGL, SNDK) also have a 24/7 variant. All feeds report 8 decimals, a heartbeat of 86,400 s and a 0.5 % deviation threshold.

The 35 tickers are AAPL, AMD, AMZN, ASML, BABA, CLSK, COIN, CRCL, CRWV, DELL, EWY, GME, GOOGL, INTC, IONQ, META, MSFT, MSTR, MU, NBIS, NVDA, ORCL, PLTR, QQQ, RGTI, RKLB, SGOV, SLV, SNDK, SPCX, SPY, TSLA, TSM, USAR and USO.

How the feeds were mapped to tokens:
- Each feed was matched by its on-chain `description()`. That string can take the forms `Robinhood X / USD`, `Robinhood X-USD` or `RHX / USD`.
- Each feed has a standard proxy, an SVR proxy and an aggregator. The JSON stores the standard proxy as `feed.address`, and the other two in `svrProxy` and `aggregator`.

The `GLD / USD` feed is a special case:
- It is not Robinhood-branded. Chainlink tags it "Crypto", and it updated over the weekend.
- We could not confirm that it prices the Robinhood GLD token, so it is marked `verified:false` and GLD is not tiered as sip.

## SIP and borrow list (21)

How to read this table:
- "v3 TVL" comes from the pool's balances, read on chain. It matches HoodScan's per-pool figure (AAPL: 114,798 vs 114,809).
- "1k / 10k impact" is a real `eth_call` quote from QuoterV2 for buying the token with 1,000 and 10,000 USDG. It is shown as the effective price relative to HoodScan's current DEX price. **Size SIP swaps with these numbers, not with TVL.**
- "v4 10k" is the V4Quoter result for the best v4 USDG pool. It is shown only where that pool beats v3.
- Each pool was checked with `factory.getPool(token, USDG, fee)`, `liquidity()` and `slot0()`. Each market id was recomputed as `keccak256(USDG, token, oracle, irm, lltv)`.
- Every MorphoChainlinkOracleV2 oracle in this list returns `true` from the factory's `isMorphoChainlinkOracleV2`, and its `BASE_FEED_2`, `QUOTE_FEED_2` and vaults are all zero.

| Symbol | Kind | Token | Feed proxy | Best v3 pool (fee) | v3 TVL | 1k / 10k impact | v4 10k | Morpho market (LLTV) | Supply / borrow USDG | Usable |
|---|---|---|---|---|---|---|---|---|---|---|
| NVDA | stock | 0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC | 0x379EC4f7…9F15 | 0xd4EB2120…14a3 (500) | $1,881,393 | -0.08% / 0.02% | – | 0xf5ff7d54… (0.625) | 351,539 / 316,386 | yes |
| SPY | etf | 0x117cc2133c37B721F49dE2A7a74833232B3B4C0C | 0x31972439…9f6A | 0xa7Bb1AC6…9167 (500) | $55,841 | 0.14% / 1.51% | – | 0xeb1739b2… (0.77) | 179,249 / 161,974 | yes |
| SPCX | stock | 0x4a0E65A3EcceC6dBe60AE065F2e7bb85Fae35eEa | 0xB2658109…Bffb | 0xc6128433…0029 (500) | $1,565,986 | 0.05% / 0.2% | – | 0x9b4b47cd… (0.625) | 632,982 / 534,693 | yes |
| MSTR | stock | 0xec262a75e413fAfD0dF80480274532C79D42da09 | 0x396118bd…dc3D | 0x17578C0e…53EA (10000) | $188,064 | 0.39% / 1.25% | 0.87% | 0x01baec96… (0.625) | 12 / 0 | no |
| QQQ | etf | 0xD5f3879160bc7c32ebb4dC785F8a4F505888de68 | 0x80901d84…C2ae | 0xD60A5d14…597d (500) | $1,061,080 | 0.05% / 0.35% | – | 0x315b99ab… (0.625) | 3 / 0 | no |
| META | stock | 0xc0D6457C16Cc70d6790Dd43521C899C87ce02f35 | 0x7C38C00C…71b1 | 0x107a7Cb4…0922 (3000) | $101,130 | 0.34% / 1.32% | 0.62% | 0x69400cfe… (0.625) | 65 / 0 | no |
| CRCL | stock | 0xdF0992E440dD0be65BD8439b609d6D4366bf1CB5 | 0x6652eDf6…482a | 0x654E4143…95a8 (3000) | $1,688,896 | 0.21% / 0.41% | – | 0xf0959f62… (0.625) | 30 / 0 | no |
| GOOGL | stock | 0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3 | 0xF6f373a0…638b | 0x34D0dC12…19b7 (500) | $528,658 | 0.3% / 0.69% | – | 0x7fa81b10… (0.625) | 308,138 / 269,001 | yes |
| TSLA | stock | 0x322F0929c4625eD5bAd873c95208D54E1c003b2d | 0x4A1166a6…7C38 | 0xf4ACdAEE…89E3 (3000) | $508,011 | 0.55% / 0.79% | – | 0xb41b34c5… (0.625) | 301 / 12 | no |
| USO | etf | 0xa30FA36Db767ad9eD3f7a60fC79526fB4d56D344 | 0x75a9c76E…431c | 0x02175608…D915 (3000) | $1,473,108 | 0.31% / 0.35% | – | 0x6b8a1f62… (0.625) | 3 / 0 | no |
| AAPL | stock | 0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9 | 0x6B22A786…2cD0 | 0xAae0d815…2d6D (500) | $114,798 | 0.21% / 1.83% | 0.55% | 0xdeb4782d… (0.625) | 234,739 / 204,068 | yes |
| MU | stock | 0xfF080c8ce2E5feadaCa0Da81314Ae59D232d4afD | 0x425EEFdC…d596 | 0xd057B1Bc…35E5 (3000) | $375,687 | 0.14% / 0.99% | – | 0x9df4f54a… (0.625) | 12 / 0 | no |
| AMZN | stock | 0x12f190a9F9d7D37a250758b26824B97CE941bF54 | 0xD5a1508c…651C | 0x8AC92DA7…79Ef (3000) | $411,185 | 0.32% / 0.49% | – | 0xb35a172b… (0.77) | 1 / 1 | no |
| AMD | stock | 0x86923f96303D656E4aa86D9d42D1e57ad2023fdC | 0x943A29E7…2C72 | 0x48D284A2…a51f (3000) | $138,510 | 1.32% / 2.28% | – | 0x4d207583… (0.625) | 12 / 0 | no |
| PLTR | stock | 0x894E1EC2D74FFE5AEF8Dc8A9e84686acCB964F2A | 0x820ABedF…eB4c | 0x85168041…54c0 (3000) | $74,098 | 0.54% / 5.2% | 1.11% | 0xb5ba72c0… (0.625) | 31 / 31 | no |
| INTC | stock | 0xc72b96e0E48ecd4DC75E1e45396e26300BC39681 | 0x3f390C5C…1913 | 0x2e5a92f5…F56a (3000) | $148,425 | 0.48% / 2.03% | – | 0xda558463… (0.625) | 11 / 5 | no |
| MSFT | stock | 0xe93237C50D904957Cf27E7B1133b510C669c2e74 | 0x45C3C877…Af2E | 0xeb60bCD1…1510 (3000) | $171,702 | 0.37% / 0.78% | – | 0x2e1859aa… (0.625) | 8 / 6 | no |
| GME | stock | 0x1b0E319c6A659F002271B69dB8A7df2F911c153E | 0x27C71df6…5B67 | 0xE9713f45…2fDF (10000) | $365,654 | 1.05% / 1.25% | – | 0x4979137c… (0.625) | 11 / 0 | no |
| SLV | etf | 0x411eFb0E7f985935DAec3D4C3ebaEa0d0AD7D89f | 0x209b7390…a2ce | 0x8cB787e6…cb3D (3000) | $133,737 | 0.34% / 1.35% | – | 0x4edbd2f2… (0.625) | 11 / 0 | no |
| SGOV | etf | 0x92FD66527192E3e61d4DDd13322Aa222DE86F9B5 | 0xa0DF4ee0…7A11 | 0xfAb52005…1bFe (3000) | $165,105 | 0.31% / 0.35% | – | 0xf6f3dbe0… (0.86) | 19 / 0 | no |
| DELL | stock | 0x941AE714EC6D8130c7B75d67160Ca08f1e7d11Dd | 0x1C6c8cAD…206b | 0xc30c89cB…Fc5a (10000) | $200,310 | 1.23% / 1.85% | – | 0xd8b502d5… (0.625) | 11 / 0 | no |

Full addresses are in the JSON. Notes on specific rows:
- **SPY:** its TVL ($55.8k) only just clears the $50k bar, and a 10k USDG buy pays 1.5 %.
- **PLTR:** most of its v3 liquidity is out of range, so a 10k USDG buy pays 5.2 %. Cap order sizes, or route it through v4 or an aggregator.
- **COIN (dropped on 3 Dec 2026):** it was in this list (pool `0x3a6eC0aa…2dED`, fee 500, a 10k USDG buy paid 5.9 %). On 3 Dec 2026 its pool held about 213k USDG but only about 704 USDG of depth in range, under the deploy script's 1,000 USDG minimum, so it is tier `buy-once` now and left the vault list. It stays on Markets.
- **v4 alternatives:** for AAPL, META, MSTR and PLTR (and COIN, now buy-once), the v4 pool quotes better at 10k (`v4Pool` holds the full PoolKey). The tier rules still route SIP through v3.
- **Failed quotes:** 78 of 180 v4 quote calls reverted, mostly on pools with hooks. Those pools were skipped.

How the Morpho markets were chosen:
- **Discovery.** We pulled every market with chain 4663 from the Morpho API: 905 in total, of which 224 have a stock token as collateral and USDG as the loan asset. Each was re-read on chain with `idToMarketParams` and `market`, and every oracle's feeds were resolved.
- **Oracle check.** A market qualifies when its oracle's base feed resolves to the token's own Chainlink feed (standard proxy, SVR proxy or aggregator), the quote is either none or USDG/USD, and the oracle's `price()` is within 3 % of the feed.
- **Custom oracles.** The four biggest markets (SPCX, GOOGL, NVDA-2, AAPL) use a custom oracle, not MorphoChainlinkOracleV2. It reads the same Chainlink proxy plus USDG/USD, honours the token's `oraclePaused()`, and has `MAX_QUOTE_AGE` of 90,000 s.
- **Choosing one per token.** Proxy-based oracles were preferred over oracles that read an aggregator directly; then the market with the largest supply won.
- **Utilisation.** The usable markets are 88–90 % utilised, so there is little idle USDG to borrow.
- **Bad market.** Market `0x7350ef54…` takes CRWV as collateral but prices it with the CRCL feed. It is excluded and flagged.

## Buy-once (49)

These tokens have no qualifying feed or no v3 pool of $50k or more, but do have at least $10k of liquidity somewhere. One-time buys should go through an aggregator.

- **Have a feed but too little v3 liquidity:** TSM ($42.7k v3), SNDK, CRWV, BABA, USAR, ASML. NBIS and ORCL have no v3 USDG pool at all.
- **COIN (since 3 Dec 2026):** feed verified and $254k in v3, but too little in-range depth for the deploy script (about 704 USDG against 1,000), so it left the SIP list.
- **GLD:** $1.54M in v3, but its feed is unverified.
- **ANT (Anthropic):** $1.19M in v3, no feed.
- **The rest:** HIMS, TTWO, RDDT, AMC, MRNA, AVGO, COST, BE, DJT, GLXY, LLY, NFLX, NU, F, PENG, RIVN, RBLX, QUBT, FIG, BA, JNJ, PFE, SKHY, MCD, IBM, TTEQ, NET, LULU, BB, SNAP, SNOW, LITE, SHOP, VTI, WYFI, MRVL, UPS and PYPL.

The other 135 tokens are **listed** (information only). Among them, EWY, RKLB, RGTI, CLSK and IONQ have a Chainlink feed but almost no DEX liquidity.

## DEX aggregators on 4663

Each live quote was for 100 USDG → AAPL token, read-only.

| Aggregator | ID used | Result |
|---|---|---|
| KyberSwap | path slug `robinhood`: `https://aggregator-api.kyberswap.com/robinhood/api/v1/routes` | Quoted 0.27755 AAPL, from source `pmm-19`. Router `0x6131B5fae19EA4f9D964eAc0408E4408b66337b5`. No key needed; send an `x-client-id` header. |
| Velora / ParaSwap | `network=4663` (API v6.2) | Quoted 0.27750 AAPL via ramsesv2. Augustus `0x6a000f20005980200259b80c5102003040001068`. |
| LI.FI | `chainId 4663` (chain key `out`) | Quoted 0.27688 AAPL via nordstern. Approval address `0xB477751B76CF82d00a686A1232f5fCD772414Af3`. |
| OpenOcean | path `/v4/4663/` | Quoted 0.27753 AAPL |
| 0x | `chainId=4663` | Listed in 0x's docs (Swap and Gasless; stock tokens via RFQ from Tokka Labs). Needs an API key, so not quoted (`verified:false`). |
| 1inch | `/swap/v6.0/4663` | Announced support for Swap API, Fusion and cross-chain. Needs an API key, so not quoted (`verified:false`). |
| Odos | none | The API returned a Cloudflare 1033 error; support not determined. |

Robinhood's docs note that stock tokens trade mainly through RFQ (0x RFQ, 1inch Fusion, LI.FI), AMMs, propAMMs (Rialto) and Lighter.

## Testnet

| Item | Value |
|---|---|
| Chain ID | 46630 (`0xb626`) |
| RPC | `https://rpc.testnet.chain.robinhood.com`, or Alchemy at `robinhood-testnet.g.alchemy.com` |
| Explorer | `https://explorer.testnet.chain.robinhood.com` |
| Faucet | `https://faucet.testnet.chain.robinhood.com` (ETH plus test stock tokens), and Alchemy's faucet |
| Test stock tokens | Same contract family as mainnet, verified source: TSLA `0xC9f9c869…3Bd4E`, AMZN `0x5884aD2f…09E02`, PLTR `0x1FBE1a0e…298d0`, NFLX `0x3b8262A6…68C93`, AMD `0x71178BAc…9778d` |
| USDG | No official address has been published. The mainnet address has no code here, and several look-alikes exist. |
| Chainlink, Uniswap v3, Morpho | None present. Uniswap v4 PoolManager, Quoter, StateView and UniversalRouter, Permit2 and Multicall3 are at the same addresses as mainnet. |

**Recommendation:** run SIP and vault tests on a **mainnet fork** (anvil or hardhat `--fork-url <archive RPC>`, chain id 4663). The testnet can't run the v3-plus-Chainlink path. Use it only for wallet and UX smoke tests.

## Transfer restrictions and other risks

**Can contracts hold stock tokens?** Yes, today: Morpho Blue, the v4 PoolManager and the v3 pools all hold large balances. Chainlink's docs also say that once tokens are on chain, anyone can hold them. Holding is not limited to an allowlist.

The tokens do carry issuer controls, read from the bytecode and the shared registry `0xe10b6f6B…151b00`:
- A blocklist: `isBlocked(address)`, with `blockAccounts` / `unblockAccounts` on the registry.
- A pause on each token (`pause()` / `tokenPaused()`) and a global pause on the registry.
- `adminBurn(address,uint256)`, which lets the issuer burn tokens from any address.
- A single `UpgradeableBeacon` behind all 205 tokens, so one upgrade changes every token's logic at once.

At the time of reading, none of our test addresses were blocked and nothing was paused. A SaveEZ vault could be frozen or have its balance burned by the issuer.

Other risks to plan for:
- **Legal restrictions on who can buy.** Stock tokens are Reg S debt securities issued by Robinhood Assets (Jersey). They may not be offered or sold to US persons. Offers are also restricted in Canada, the UK and Switzerland. Robinhood lists these "Prohibited Investor" jurisdictions: Cuba, Belarus, Iran, North Korea, Russia, Syria, Ukraine, South Sudan, Sudan, Myanmar and Venezuela (docs.robinhood.com/rhj/restricted-jurisdictions). Only Authorised Participants (currently BBVI, after KYB) can mint or redeem; everyone else trades on the secondary market. **SaveEZ needs geo-gating and terms review.**
- **No sequencer uptime feed.** Use the latest block's age (roughly more than 60 s means trouble), Robinhood's status page and staleness bounds instead.
- **Off-hours feed freeze and corporate-action pauses.**
  - Read `oraclePaused()` on the token. It is advisory, and Robinhood still recommends a staleness check as the main guard.
  - A staleness check needs a market-hours or weekend allowance. Otherwise either skip SIP runs while the market is closed, or use the 24/7 feeds where they exist.
  - The tokenization window is Monday 02:00 to Saturday 02:00 CET. On-chain trading continues outside it, but market makers can't mint or burn, so liquidity thins.
- **USDG is admin-controlled.** It is an upgradeable Paxos proxy with pause and supply-control roles.
- **Thin depth behind high TVL.** Size SIP orders with `quote1kUsdg`/`quote10kUsdg`, or run a live QuoterV2 simulation, never with TVL. `depth2pctUsdUpperBound` is only a rough upper bound.
- **Spam pools.** There are 5,457 stock/USDG v4 pools and 363 v3 pools. Many are empty or mispriced; anything priced more than 5 % off the reference was filtered out. Always use the pool and PoolKey from the JSON. Check any hooked v4 pool (`hasHooks`) before routing through it.
- **Dust Morpho markets and one mispriced market.** See the borrow section.

## Method and sources

| Data | Source |
|---|---|
| Token list, multipliers, ISIN, trading capabilities | `https://api.robinhood.com/rhj/assets`; raw underlying prices from `/rhj/prices` |
| Feeds | Chainlink RDD `https://reference-data-directory.vercel.app/feeds-robinhood-mainnet.json` (the data behind docs.chain.link `?network=robinhood`), then `description()`, `decimals()`, `latestRoundData()` and `aggregator()` read through Multicall3 |
| v3 pools | `getPool` for all 205 tokens × 4 fee tiers, then `liquidity`, `slot0`, `token0` and balances |
| v4 pools | `Initialize` logs on the PoolManager filtered by USDG, then `getSlot0` and `getLiquidity` on StateView |
| Quotes | QuoterV2 `quoteExactInputSingle` (v3) and V4Quoter `quoteExactInputSingle` (v4) for 1k and 10k USDG, via `eth_call` |
| Geo restrictions | https://docs.robinhood.com/rhj/restricted-jurisdictions |
| Morpho | `https://blue-api.morpho.org/graphql` (`chainId_in:[4663]`), then on-chain `idToMarketParams`, `market` and the oracle's `BASE_FEED_1`/`QUOTE_FEED_1`/`price()` (or `baseFeed`/`quoteFeed` for the custom oracles) |
| Robinhood docs | https://docs.robinhood.com/chain/connecting · /contracts · /protocol-contracts · /stock-tokens · /building-with-stock-tokens · /stock-token-apis · /oracles-and-price-feeds · /differences-from-ethereum · /notices-and-upgrades |
| Chainlink | https://docs.chain.link/data-feeds/tokenized-equity-feeds/robinhood · https://docs.chain.link/data-feeds/l2-sequencer-feeds |
| QuickNode | https://www.quicknode.com/docs/robinhood/stock-token-api/qn_getOracleHealth (says no sequencer uptime feed) |
| Uniswap addresses | https://github.com/Uniswap/sdks (`sdk-core/src/addresses.ts`, `universal-router-sdk/src/utils/constants.ts`) |
| Aggregators | the KyberSwap, ParaSwap, LI.FI and OpenOcean APIs above · https://docs.0x.org/docs/introduction/supported-chains · https://business.1inch.com/whats-new/robinhood-chain-support |
| Testnet | https://blog.arbitrum.io/robinhood-chain-testnet/ · the testnet explorer's `/api/v2/search` |
| Market data | HoodScan (`hoodscan.co`, via its MCP tools): liquidity, volume, holders and protocol contract labels |
