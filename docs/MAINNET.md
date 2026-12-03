# SaveEZ on Robinhood Chain

> **Deployed.** The owner deployed SaveEZ on Robinhood Chain mainnet (chain id 4663) on 3 December 2026 with `script/DeployRobinhood.s.sol` (about 29.7 million gas, about 0.0006 ETH). Live at https://saveez.app; the testnet build is at https://testnet.saveez.app. Record: `deployments/robinhood.json` (copied to `web/lib/deployments/robinhood.json`). Every source is verified on Sourcify (exact match).
>
> | Contract | Address |
> |---|---|
> | SipRouter | `0x2587d4972e13566bd52046DB9a7A32011fB9b9dC` |
> | SellRouter | `0xa85167Cd26A38c8b3F7503D15Ae5Cd0837a1a754` |
> | Payroll | `0xdE841fAF83E64Fb1043947FDa75859b44ebC459D` |
> | VaultFactory | `0xF99016f6AC5C1DAFFfAB20BDB1FcE35757C8a276` |
> | EmployeeVault (implementation) | `0x0DAeb6C4aa9DD2cFd678c2002fF7193Bd6D1A64C` |
> | GiftBox | `0x639dbC4557BEF3B0526c83284E5082A3f5a0de40` |
> | PriceGuard | `0xA37480b879E9FBc751353A58b1D5f3898c48d888` |
> | ChainlinkPriceAdapter | `0x0FCd6ee27e6288bafFa6cEA556C9D11a2d49A7C0` |
> | UniswapV3SwapAdapter | `0x8a3b412A55fa7562f12B42214dBF150a9e016957` |
> | ERC4626YieldAdapter | `0xD6df3fBbd67306DDa6ACd4518062Dd1650C11D3c` |
> | MorphoLendingAdapter NVDA, SPY, SPCX, GOOGL, AAPL | `0x045395e82f7D6D69319b23F6C1ea690C7725c093`, `0x4cDA22AeBfC1e7071339084ab65de3Cb59F4f545`, `0x2E602D43520b7c4993428B800AE16e16A8FBe312`, `0x220e43B7630028FAaCB6cdF6B84eA126B563561E`, `0x07142C2eCC8F0e6B5Fb1B7CB53Da53f057E6AAE8` |
>
> Fixed settings: keeper `0x2D9781c85861A43767E3dbAECEDD22138d031bF6` in SipRouter and SellRouter, keeper slippage cap 100 bps and SIP fee 15 bps (all read on chain); borrow and earn fees 10 bps a year, fee recipient `0xAd227730d507dEc3655bc490fc985Ee989d54D5a` and oldest price 26 hours (from `deployments/robinhood.json` and the constructor arguments). Status of the rest of the launch: `docs/MAINNET-READINESS.md`.
>
> The steps below stay as the how-to for a future redeploy (for example after an audit fix). A redeploy makes new addresses; people would move by hand.

How the team deploys SaveEZ to Robinhood Chain mainnet (chain id 4663) and puts the addresses in the website. Everything here costs real money. Only you run it, never an assistant.

SaveEZ also runs on Robinhood Chain testnet (chain id 46630) with test money: Robinhood's testnet has no Chainlink feeds, no Uniswap v3 pools and no official USDG, so `script/DeployRobinhoodTestnet.s.sol` deploys test USDG with a faucet, test stock tokens, settable feeds and a test exchange next to the real SaveEZ contracts (see `docs/TESTNET.md`, addresses in `deployments/robinhood-testnet.json`). The testnet proves the app and the contracts work together, but not the real Uniswap pools, Chainlink feeds or Morpho markets: those are tested on a local copy (fork) of Robinhood Chain mainnet (see "Proof" below).

## What gets deployed

`script/DeployRobinhood.s.sol` deploys the SaveEZ contracts with real adapters only. Nothing is mocked. Every address comes from `docs/robinhood-assets.json` (read on chain).

| Piece | On Robinhood Chain |
|---|---|
| Cash token | USDG (Global Dollar, Paxos) `0x5fc5...d168`, 6 decimals |
| Buying and selling | `UniswapV3SwapAdapter`: buys from, and sells into, the Uniswap v3 TOKEN/USDG pool of each asset. Every pool is looked up in the canonical Uniswap v3 factory `0x1f7d...2EfA` (`getPool(token, USDG, fee)`), so no other pool can ever be used. |
| Prices | `ChainlinkPriceAdapter`: the Chainlink feed of each token (standard proxy, 8 decimals). It prices one token, dividend multiplier included. |
| Borrowing | `MorphoLendingAdapter` per borrowable asset, on Morpho Blue `0x9D53...1010` markets that already exist. The script never creates or funds a market. |
| Idle cash | `ERC4626YieldAdapter` on the Steakhouse USDG vault `0xBeEf...09dd` (a Morpho Vault V2) |
| Core | VaultFactory, Payroll, SipRouter, GiftBox, PriceGuard, SellRouter. None of them has an owner. |
| Selling | `SellRouter`: sell now at market, or place a limit sell order ("sell X if I get at least P USDG per token", optional expiry) that the person, the keeper (unless switched off) or an executor the person approved fills later. Tokens can be in the vault (the person switches SellRouter on once in their vault with `setSellRouter`; stock locked as loan collateral is never sold) or in the wallet (exact allowance, pulled only at the fill). USDG goes to the person's vault or wallet, nowhere else. Free: no fee. Every sale needs a fresh, not oracle-paused price, and gets at least the larger of the limit and the oracle value minus the pool fee minus the slippage (at most 10%; at most `KEEPER_MAX_SLIPPAGE_BPS` when the keeper fills). Same keeper and keeper cap as SipRouter; no new setting. |
| Price guard | `PriceGuard`: the price floor for recurring buys, the payroll emergency rule and gift boxes. Oldest price allowed: 26 hours for every asset. It refuses to price a token while the token's `oraclePaused()` flag is on (Robinhood raises it around corporate actions such as splits). The floor is measured after the pool's own fee (0.05%, 0.3% or 1%). There is no sequencer uptime feed on Robinhood Chain, so that check is off (see "Honest limits"). |
| Keeper | The address of the SaveEZ keeper bot (`KEEPER_ADDRESS`) is fixed in SipRouter forever. Only the person, that keeper (unless the person switches it off) or an executor the person approved can run a recurring buy. A buy the keeper runs may fill at most `KEEPER_MAX_SLIPPAGE_BPS` (default 1%) below the oracle after the pool fee, even if the plan allows more. The person and their own executors keep the plan's limit. |
| Settings | Fees from your `.env`, capped at 20 bps (0.2%) in the script and in the contracts. Prices older than 26 hours are refused (the script refuses a longer limit). Shortest payroll schedule: 1 day. |

Assets: the 21 Robinhood stock and ETF tokens with tier `sip` or `borrow` in `docs/robinhood-assets.json` (a Chainlink feed and a Uniswap v3 USDG pool with at least $50k and enough in-range depth that 1,000 USDG moves the price by at most about 2%). No crypto.

- **Borrowable (5):** NVDA, SPY, SPCX, GOOGL, AAPL. Each has a Morpho market with at least 10,000 USDG supplied, and its oracle reads the same Chainlink feed SaveEZ shows. The script checks both and refuses to deploy otherwise.
- **Invest only (16):** MSTR, QQQ, META, CRCL, TSLA, USO, MU, AMZN, AMD, PLTR, INTC, MSFT, GME, SLV, SGOV, DELL. Their Morpho markets are dust (1 to 301 USDG), so they are not offered for borrowing.
- **Never used:** the Morpho market `0x7350ef54...` takes CRWV as collateral but prices it with the CRCL feed.
- **Dropped on 3 Dec 2026:** COIN (Coinbase). The deploy dry run stopped with `COIN: pool too thin in range`: its v3 pool `0x3a6eC0aa...2dED` held about 213k USDG, but only about 704 USDG of depth was in range, under the script's 1,000 USDG minimum (`MIN_POOL_DEPTH_USDG`). The check was not lowered; COIN is tier `buy-once` now and stays on Markets.

The asset list is fixed forever once deployed (no owner can change it). Adding an asset later means a new deployment.

What the script checks on chain before it deploys anything:

- the chain is 4663, USDG has 6 decimals, the interest rate model is enabled at Morpho;
- the keeper is its own wallet: not the deployer and not the fee recipient; the price age limit is at most 26 hours; the keeper's slippage cap is 25 to 300 bps;
- every token is a genuine Robinhood stock token: the exact Robinhood proxy code, the Robinhood registry `0xe10b...1b00` in its EIP-1967 beacon slot, and tokens in circulation. A look-alike token with the same name fails. A copy of the proxy pointed at the same registry also fails, because only Robinhood can mint, so the copy has no supply and no pool depth;
- every pool is the factory's `getPool(token, USDG, fee)` pool, is TOKEN/USDG and has that fee. It holds at least 10,000 USDG and has enough liquidity in range that 1,000 USDG moves its price by at most about 2%. The swap adapter derives the same pool from the factory itself, and PriceGuard allows for exactly that pool's fee;
- every feed is a Chainlink proxy run by Chainlink: the exact proxy code and the same owner as the USDG / USD feed. It has the exact expected description (for example `Robinhood AAPL / USD`, `RHNVDA / USD`), 8 decimals, a price, and an update within the last 4 days. Every token has the expected symbol and 18 decimals, and no token or feed is listed twice;
- every token answers `oraclePaused()`, so PriceGuard honours the corporate-action flag;
- SellRouter sells through the same swap adapter (same checked pools) under the same PriceGuard, with the same keeper and keeper slippage cap as SipRouter;
- every borrowable market lends USDG against that token at the expected LLTV and interest rate model, has at least 10,000 USDG supplied, and its oracle agrees with SaveEZ's feed within 0.5%:
  - NVDA and SPY: the oracle was created by Morpho's oracle factory `0xB7c1...cdF2`, has the plain shape and reads the token's feed (through its SVR proxy, which reads the same Chainlink aggregator);
  - SPCX, GOOGL and AAPL: these big markets use a custom oracle that Morpho's factory did not create. It is a small contract with no owner and no storage that reads the token's feed and USDG / USD. The script pins its exact code (code hash) and checks it prices this token from this feed;
- the Steakhouse vault is an ERC-4626 vault whose asset is USDG.

## Step 1. Make a fresh deployer wallet and fund it

Use a new wallet that has never held anything else. It only pays gas, and after deploying it has no power over SaveEZ.

```powershell
cd C:\SaveEz
cast wallet new
```

Write the address down. Store the private key in an encrypted keystore (it asks for the key and a password; nothing is shown on screen):

```powershell
cast wallet import saveez-robinhood --interactive
cast wallet list
```

Gas on Robinhood Chain is paid in ETH. Bring ETH to the deployer through the Arbitrum bridge (Robinhood Chain is an Arbitrum Orbit chain): open the bridge linked from Robinhood's docs (https://docs.robinhood.com/chain/connecting), send ETH from Ethereum to Robinhood Chain, and wait for it to arrive (deposits take several minutes). Check it arrived:

```powershell
cast balance 0xYourDeployer --rpc-url https://rpc.mainnet.chain.robinhood.com --ether
```

About **0.01 ETH** is plenty: a dry run on 29 November 2026 estimated 32.6 million gas, about 0.0013 ETH at that day's 0.02 gwei. The dry run (step 3) prints the real estimate.

Also decide which wallet receives the fees (`FEE_RECIPIENT`). Best is a hardware wallet or a multisig (Safe). It never controls any vault. If a fee transfer ever fails (for example Paxos freezes that wallet), the fee is kept aside in the contract and the fee wallet collects it later with `claimFees()`; customers are never blocked.

Make the **keeper bot wallet now, before deploying**: its address is written into SipRouter forever (`KEEPER_ADDRESS`). Use a new wallet that only ever pays gas:

```powershell
cast wallet new
```

Keep its private key for the website's keeper setting and put its address in `.env` below. Send it a little ETH on Robinhood Chain the same way. The script refuses a keeper that is the deployer or the fee recipient. If this key is ever lost or leaked, the bot cannot be changed without a new deployment (people can still run their own buys or approve another executor in the app). See "If the keeper key leaks" below.

## Step 2. Fill in .env

Open `C:\SaveEz\.env` (copy `.env.example` to `.env` first; it lists every variable below) and add:

```
ROBINHOOD_RPC_URL=https://robinhood-mainnet.g.alchemy.com/v2/your-key
FEE_RECIPIENT=0xYourFeeWallet
KEEPER_ADDRESS=0xYourKeeperBotAddress
SIP_FEE_BPS=15
BORROW_FEE_BPS=10
EARN_FEE_BPS=10
# Optional, this is the default (26 hours, in seconds). The script accepts 10 minutes to 26 hours.
MAX_PRICE_AGE=93600
# Optional, this is the default (1%). Most a keeper-run buy may fill below the oracle price, after the
# pool fee. The script accepts 25 to 300 (0.25% to 3%).
KEEPER_MAX_SLIPPAGE_BPS=100
```

Use a provider RPC (Alchemy is Robinhood's recommendation). The public `https://rpc.mainnet.chain.robinhood.com` is rate limited and keeps only about the last 10 minutes of state, which can break a long run. Never paste `.env` anywhere.

Load it into the open PowerShell window, then set the confirmation (it disappears when you close the window):

```powershell
Get-Content .env | Where-Object { $_ -match '^[A-Z_]+=' } | ForEach-Object { $k, $v = $_ -split '=', 2; Set-Item "Env:$k" $v }
$env:CONFIRM_MAINNET="I understand this costs real money"
```

## Step 3. Dry run (sends nothing)

```powershell
cd C:\SaveEz
forge build
$env:FOUNDRY_PROFILE="fork"; forge test; $env:FOUNDRY_PROFILE=$null
forge script script/DeployRobinhood.s.sol --rpc-url robinhood --account saveez-robinhood --sender 0xYourDeployer
```

Note there is NO `--broadcast`. The script runs every check against the live chain, prints the addresses it would deploy, the estimated cost and a JSON block, and writes `deployments/robinhood.dryrun.json`. Nothing is sent.

Check in the output:

- `DRY RUN ONLY: nothing was sent.`
- `SIMULATION COMPLETE.` and an estimated amount of ETH that you have in the deployer.
- No line starting with `Error`. If a check fails it says which asset and why (for example `NVDA: market has under 10,000 USDG supplied`, `AAPL: custom oracle code changed`, `GOOGL: market oracle reads another feed`, `MSFT: feed description is not RHMSFT / USD`, `AAPL: pool not registered in the Uniswap v3 factory`, `DELL: token is not a Robinhood stock token`, `MSFT: feed is not a Chainlink-operated proxy`, `PLTR: pool too thin in range`, `AAPL: market oracle price is more than 0.5% off the feed`, `KEEPER_ADDRESS must be its own wallet, not the deployer`). Then stop and ask. A borrowable market whose lenders withdrew below 10,000 USDG stops the deployment on purpose. Run the dry run and the deployment on a trading day: after a long holiday weekend (token feeds older than 97 hours) the SPCX, GOOGL and AAPL market oracles refuse to price and the script stops.
- `Keeper` shows your keeper bot address and `Keeper max slippage (bps)` shows 100 (or your value).

## Step 4. Deploy for real

Same command plus `--broadcast --slow`:

```powershell
forge script script/DeployRobinhood.s.sol --rpc-url robinhood --account saveez-robinhood --sender 0xYourDeployer --broadcast --slow
```

It asks for the keystore password, sends the transactions one after another, and writes every address to `deployments/robinhood.json`. It also prints the same JSON between `-----BEGIN web/lib/deployments/robinhood.json-----` and `-----END ...-----`.

If it stops halfway (network error), run the same command with `--resume` instead of starting again.

Then close the confirmation:

```powershell
Remove-Item Env:CONFIRM_MAINNET
```

## Step 5. Verify the source code on Blockscout

Robinhood Chain's official explorer is Blockscout (https://robinhoodchain.blockscout.com). Blockscout needs no API key. Verify everything the broadcast deployed:

```powershell
forge script script/DeployRobinhood.s.sol --rpc-url robinhood --account saveez-robinhood --sender 0xYourDeployer --resume --verify --verifier blockscout --verifier-url https://robinhoodchain.blockscout.com/api/
```

Or one contract at a time, for example:

```powershell
forge verify-contract 0xPayrollAddress src/Payroll.sol:Payroll --rpc-url robinhood --verifier blockscout --verifier-url https://robinhoodchain.blockscout.com/api/ --guess-constructor-args --watch
```

These flags come from `forge verify-contract --help` (Blockscout is a built-in verifier). **Tried on 3 December 2026: they fail**, because Blockscout's API answers scripts with a Cloudflare "Just a moment..." challenge. What worked instead:

- **Sourcify** (`--verifier sourcify`): all 15 contracts of the 3 December deployment are verified there (exact match).
- **Blockscout filled some in by itself**: SipRouter, Payroll, VaultFactory, the EmployeeVault implementation and ERC4626YieldAdapter showed verified source (exact match, "verified using Blockscout Bytecode Database"). ChainlinkPriceAdapter and UniswapV3SwapAdapter were verified through Blockscout's website with flattened source, comments removed (partial match: same compiler settings, only the metadata hash differs).
- **Still missing on Blockscout** (3 December): SellRouter, GiftBox, PriceGuard and the five MorphoLendingAdapters. The website's flattened-source form answered error 504 twice for the NVDA MorphoLendingAdapter, the only one of these tried.

To add the missing ones by hand, in your own browser (no sign-in is needed; a human passes the Cloudflare check):

1. In PowerShell, make one Standard JSON input file per contract (this sends nothing). `cmd /c` keeps the file byte-exact:

```powershell
cd C:\SaveEz
cmd /c "forge verify-contract 0xa85167Cd26A38c8b3F7503D15Ae5Cd0837a1a754 src/SellRouter.sol:SellRouter --show-standard-json-input > SellRouter.json"
cmd /c "forge verify-contract 0x639dbC4557BEF3B0526c83284E5082A3f5a0de40 src/GiftBox.sol:GiftBox --show-standard-json-input > GiftBox.json"
cmd /c "forge verify-contract 0xA37480b879E9FBc751353A58b1D5f3898c48d888 src/PriceGuard.sol:PriceGuard --show-standard-json-input > PriceGuard.json"
cmd /c "forge verify-contract 0x045395e82f7D6D69319b23F6C1ea690C7725c093 src/adapters/MorphoLendingAdapter.sol:MorphoLendingAdapter --show-standard-json-input > MorphoLendingAdapter.json"
```

2. Open `https://robinhoodchain.blockscout.com/address/<address>/contract-verification`. Optionally pick the licence (**MIT License**). Under **Verification method** choose **Solidity (Standard JSON input)**, under **Compiler** choose **v0.8.28+commit.7893614a**, drop the matching `.json` file on **Standard Input JSON**, and press **Verify & publish**. The form has no contract name or constructor field; Blockscout works those out itself. The same `MorphoLendingAdapter.json` is meant for all five lending adapters (NVDA, SPY, SPCX, GOOGL, AAPL addresses at the top of this file). Not tried yet as of 3 December: the form fields above were read, nothing was submitted this way, and it may also answer error 504 on a busy server; if so, try again later.
3. Delete the `.json` files afterwards (`Remove-Item SellRouter.json, GiftBox.json, PriceGuard.json, MorphoLendingAdapter.json`); they are build output, not part of the repo.

Then open each address on the explorer and check the "Contract" tab shows the source.

## Step 6. Put the addresses in the website

First make sure every contract really exists on chain (`deployments/robinhood.json` is written by the script even if a transaction failed afterwards). Each command must print a long `0x6080...` code, not `0x`:

```powershell
cast code 0xPayrollAddress --rpc-url robinhood
cast code 0xSipRouterAddress --rpc-url robinhood
cast code 0xVaultFactoryAddress --rpc-url robinhood
cast code 0xGiftBoxAddress --rpc-url robinhood
cast code 0xPriceGuardAddress --rpc-url robinhood
cast code 0xSellRouterAddress --rpc-url robinhood
cast call 0xSellRouterAddress "keeper()(address)" --rpc-url robinhood
cast call 0xSipRouterAddress "keeper()(address)" --rpc-url robinhood
```

The two `keeper()` lines must print your keeper bot address. If one prints `0x`, run the step 4 command again with `--resume` and check again. Then:

```powershell
Copy-Item deployments\robinhood.json web\lib\deployments\robinhood.json
python web/scripts/gen-abis.py
cd web; npm test
```

Look at `web\lib\deployments\robinhood.json`: `payroll`, `sipRouter`, `sellRouter`, `vaultFactory`, `swapAdapter`, `giftBox` and the five `...LendingAdapter` entries of NVDA, SPY, SPCX, GOOGL and AAPL now hold addresses instead of `""`. That is what turns "Launching soon" into the live app. The key shape is the same as `deployments/robinhood.template.json` (the pre-deployment version the website already uses).

## Keeper schedule and limits

The keeper bot is the website route `GET /api/keeper` (`web/app/api/keeper/route.ts`, rules in `web/lib/server/keeper.ts`). Vercel's cron (`web/vercel.json`) calls it **every 15 minutes, Monday to Friday (UTC)**: `*/15 * * * 1-5`, plus once at Saturday 00:00 UTC (`0 0 * * 6`) so slots in Friday's last quarter hour still run. Vercel Pro allows cron jobs as often as once a minute and functions up to 800 seconds; the route sets `maxDuration = 300`.

- **Pages.** One call reads a window (300 payroll schedules, 300 registered plans, up to 1,000 sell orders, the newest 1,000 gift boxes) and sends at most 25 transactions, then reads the next window, until every list has been read once. A window whose step hit its cap is read again on the next page, so what was left gets its turn in the same call.
- **Caps.** At most 100 transactions per call, 20 pages per call, `KEEPER_MAX_TX_PER_DAY` per UTC day (default 500, kept within 25 to 5,000), 3 attempts per person per call, and the failure caps. No new page or send starts after 240 seconds.
- **One run at a time.** A lock row (`keeper-lock`) in the `keeper_state` table: a second call while one is running sends nothing (`skippedRun.reason: "another-run-in-progress"`). A lock left by a run that died expires after 6 minutes. If the database is connected but the lock cannot be written, the call sends nothing (`"lock-unavailable"`).
- **Chain-stall guard.** Before the first page and every later one, the bot reads the latest block. If it is older than `KEEPER_MAX_BLOCK_AGE_SECONDS` (default 300, kept within 60 to 1,800) or cannot be read, nothing is sent and the stored cursors stay as they were (`skippedRun.reason: "chain-stalled"` or `"chain-unreadable"`). It does not read Robinhood's status page.
- **Timing.** A due buy or payday runs within about 15 minutes on weekdays. The shortest plan is daily (`SipRouter.MIN_INTERVAL`), so a slot can run up to 12 hours late, far more than the 15-minute gap. From Saturday 00:00 to Monday 00:00 UTC there are no runs: weekend slots of daily plans are skipped (the price is usually frozen anyway). A daily payroll schedule pays on weekdays only: the bot does not press it for a weekend slot, because one press on Monday would pay a sixth payday (`Payroll.runSchedule` pays one payday for any missed slots). A weekly or longer schedule's weekend payday is paid early on Monday.

## If the keeper key leaks

The keeper is a hot key: it sits on a server and signs around the clock, and its address is fixed in SipRouter forever. Nothing on chain can retire it.

**What a thief can do with it (delta audit D-C-02).** Run due recurring buys of everyone who left the keeper on, at a moment of their choosing, against a pool they pushed first. Per due buy, the loss is bounded by:

- `keeperMaxSlippageBps` (1% by default), however wide the person's own plan limit is (up to 10%);
- plus the pool fee (0.05% to 1%, paid to the pool's liquidity providers, not to the thief);
- plus any gap between the Chainlink price and the pool (the feeds update on a 0.5% move or every 24 hours).

They cannot change a plan's amount, asset or destination, cannot run a buy that is not due, cannot run a slot more than half an interval late, and cannot touch any vault. Buys refused on price simply wait for the next slot.

The same key can fill open limit sell orders in SellRouter of everyone who left the keeper on there, at a moment of its choosing. Per order the loss is bounded the same way: the fill is never below the person's limit and never more than `keeperMaxSlippageBps` (plus the pool fee and any oracle/pool gap) below the Chainlink value, whatever the order allows. It cannot change an order, place or cancel one, sell collateral, or send the USDG anywhere but the person's vault or wallet.

**Playbook.**

1. Stop the keeper bot (in the website's keeper setting) so the leaked key is not also being used by you.
2. Tell people at once (app banner, email, social): "Switch off the SaveEZ keeper on your plans page and your sell orders page". That calls `setKeeperAllowed(false)` on SipRouter and on SellRouter (two separate switches). From then on only they and the executors they approved can run their buys, with their own limits. People can also cancel plans or lower their USDG approval to SipRouter.
3. If keeper-run buys must continue, deploy a new SipRouter (and the rest of the set, with a new keeper key) and move people over: in the new app, each person approves the new router and sets their plans again. The old router keeps working for anyone who stays, with the keeper switched off.
4. Watch `PlanExecuted` (SipRouter) and `OrderFilled` (SellRouter) events where `executor` is the old keeper and compare fills with the Chainlink price to size the loss.

Prevention: a fresh key used only for the keeper, never the deployer or fee wallet (the script refuses both), stored in the hosting provider's secret store, with a small ETH balance topped up as needed.

## Pre-launch checklist

Do not accept real deposits until every line is done or consciously accepted in writing.

- [ ] **Independent audit** of the contracts (Payroll, SipRouter, SellRouter, EmployeeVault, VaultFactory, GiftBox, PriceGuard and the adapters, including the new `UniswapV3SwapAdapter` and its sell direction). Until then cap exposure (small amounts, invite only).
- [ ] **Keeper load** (SECURITY-CHECKLIST item A): the cron now runs every 15 minutes on weekdays in pages, with a run lock and a daily cap ("Keeper schedule and limits" above); size `KEEPER_MAX_TX_PER_DAY` for the expected number of plans. **Uncapped portfolio reads** (item B), **dependency audit** (item D). The chat assistant now has daily spending caps (`CHAT_DAILY_BUDGET_USD` and the per-wallet and per-address caps).
- [ ] **Who may buy.** Robinhood stock tokens may not be offered or sold to US persons, and are restricted in Canada, the UK, Switzerland and the "Prohibited Investor" countries Robinhood lists. Geo-gating and terms are reviewed by a lawyer.
- [ ] Selling (SellRouter) is wired into the app: the vault switch (`setSellRouter`), market sell and limit orders. The keeper bot side is in place (`web/app/api/keeper/route.ts`: `canFill` at a pinned block, then a simulated `fillOrder`, and `expireOrders` for expired ones; docs/LAUNCH.md 7.1). After deploying, check `cast call 0xSellRouterAddress "keeper()(address)"` prints the same keeper as SipRouter and run the bot once by hand (LAUNCH.md 7.3).
- [ ] Fee recipient is a wallet you control safely (hardware wallet or Safe). The deployer wallet is emptied afterwards.

## Honest limits

- **No sequencer uptime feed.** Chainlink publishes none for Robinhood Chain, so PriceGuard cannot pause guarded buys while the sequencer is down or just restarted. What still protects buys: the 26 hour age limit, the on-chain minimum from a Chainlink price and the plan's slippage (at most 1% after the pool fee when the keeper runs it), and the rule that only the person, the keeper or an approved executor can trigger a recurring buy. The keeper skips the whole run when the latest block is more than `KEEPER_MAX_BLOCK_AGE_SECONDS` old (default 5 minutes; "Keeper schedule and limits" above). It does not read Robinhood's status page (http://status.robinhoodchain.offchain.io/): watch it yourself, and switch the keeper off if it reports trouble.
- **Stock prices are frozen when markets are closed.** The feeds have a 24 hour heartbeat and hold Friday's price over weekends and holidays (42 to 62 hours old on a Sunday). Recurring buys, the emergency rule and gift boxes refuse prices older than 26 hours, so they wait for Monday's first update; a payday claimed over a weekend pays the emergency share in USDG. One-time buys still work, protected by the minimum the person accepts. Chainlink's 24/7 variants (TSLA, NVDA, GOOGL, SNDK) were measured on chain with gaps of up to 24 hours between updates, so a short limit on them would not help; SaveEZ uses the standard feeds that the Morpho oracles read.
- **The issuer controls the tokens.** Robinhood Assets can block any address, pause a token or every token at once, burn tokens from any address (`adminBurn`), and upgrade all 205 tokens at once (one shared beacon). A blocked vault cannot move that stock; a burn takes it out of the vault. The fork test proves that today a vault can receive and send every listed token; it cannot promise the issuer never acts.
- **USDG is admin controlled.** It is an upgradeable Paxos contract with pause, freeze and supply roles. A frozen address cannot move USDG; a pause stops every buy, loan repayment and payroll run.
- **The Steakhouse vault has a curator.** It is a Morpho Vault V2 (read on chain, November 2026): its curator and allocators choose where the USDG is lent (new adapters and higher caps wait 7 days; allocators act at once), and the curator can raise the vault's fees at once (Vault V2 caps them). The gates on receiving assets and on sending or receiving shares are abdicated (can never be set), so withdrawals cannot be gated; the gate on depositing could be set after 7 days. Withdrawals can still fail while its markets are fully borrowed.
- **Thin lending markets.** The five usable Morpho markets are 88 to 90% borrowed, so only about 10% of their supply can be borrowed at a time. A loan larger than what is available simply fails. The custom oracle of SPCX, GOOGL and AAPL refuses to price (borrowing and liquidations stop) when the token's feed is older than 97 hours, when the USDG / USD feed is older than 25 hours, or while the token's `oraclePaused()` is on.
- **The SPCX, GOOGL and AAPL market oracle counts the dividend multiplier twice (delta audit D-C-10).** The feed already includes the multiplier and the custom oracle multiplies by `uiMultiplier()` again. These markets value collateral 0.02% to 0.11% above SaveEZ's price (29 November 2026), and the gap grows with every reinvested dividend (roughly 0.4% a year for AAPL). It is third-party code SaveEZ cannot change. **Decision:** keep borrowing on all three, with no on-chain limit. The vault's own borrow cap stops at 50% of the liquidation limit by default and 85% at most, far more headroom than the gap. The script refuses to deploy if any market oracle is more than 0.5% off the feed. The app should show the health factor of these three markets divided by the token's `uiMultiplier()` (a website change). Re-check the gap before deploying and every quarter.
- **Corporate actions.** While a token's `oraclePaused()` is on, recurring buys, the payroll emergency rule and gift openings of that token wait (the emergency share is paid in USDG). One-time buys still work, protected by the minimum the person accepts. PriceGuard fails closed: if Robinhood ever upgrades its shared token logic so that `oraclePaused()` no longer answers, guarded buys of every affected token stay refused until SaveEZ is redeployed. People can still make one-time buys, withdraw, borrow and repay.
- **Selling waits for a good price.** Market sells and limit fills use the same price checks as recurring buys: no sale while the price is older than 26 hours (weekends and holidays) or the token's `oraclePaused()` is on. Withdraw and cancel always work, so a person can still take the tokens to their wallet and sell elsewhere. Limit orders are all or nothing (no partial fills) and reserve nothing: if the free balance or the wallet allowance is too small when the price is reached, the fill fails and the order stays open.
- **Keeper-run buys and wide plan limits.** A buy the keeper runs never fills more than 1% (after the pool fee) below the oracle, even if the plan allows up to 10%. When the pool is further away, the keeper's run is refused. Once the slot is more than half an interval old it is skipped. To use the full plan limit, the person runs the buy themselves or approves their own executor.
- **The borrow fee can be skipped (delta audit D-C-09, accepted).** Someone who repays their loan at Morpho directly, not through their vault, ends the loan without paying SaveEZ's 10 bps a year borrow fee. Only fee revenue is lost; nobody's money is at risk.
- **Fees owed to a frozen fee wallet stay stuck (delta audit D-C-13, accepted).** If Paxos freezes the fee wallet, fees that could not be sent stay in the contracts and only that wallet can collect them. Customers are never affected. Use a Safe as the fee recipient.
- **Pool depth.** Buys go to one Uniswap v3 pool per asset. A 10,000 USDG buy costs 0.2% to about 5% in price impact depending on the asset (PLTR is the worst at 5.2%; COIN, which was as thin, was dropped on 3 Dec 2026); recurring buys stop at the slippage the person chose.
- **Recurring plans end by themselves.** Each plan has a number of buys (1 to 520) and stops after the last one. Missed buys and missed payroll paydays are skipped, not caught up. A buy can run from its slot until half an interval later (12 hours for a daily plan, 3.5 days for a weekly one); after that the slot is skipped, so two buys of one plan are always at least half an interval apart. For a daily plan, Sunday's slot (no fresh price on Sundays) is skipped rather than bought on Monday morning just before Monday's own slot.

## Proof (fork tests)

The fork tests run the deploy logic itself on a local copy of Robinhood Chain mainnet. Nothing is sent and no key is used.

```powershell
$env:FOUNDRY_PROFILE="fork"; forge test; $env:FOUNDRY_PROFILE=$null
```

- `test/fork/DeployRobinhoodFork.t.sol`: deploys, then buys 20 USDG of every one of the 21 assets through the deployed SipRouter (fill within 5% of the feed), withdraws each token to the owner's wallet (and checks no token is paused and the vault is not blocked), runs recurring AAPL and SPY buys through the keeper (a stranger is refused, a 27 hour old price is refused, the fee is charged), locks and unlocks collateral and borrows and repays 20 USDG on each of the five Morpho markets, checks every market oracle agrees with its feed within 0.5%, earns in the Steakhouse vault for 30 days and takes it out, checks the script refuses a wrong chain, a missing confirmation, fee recipient or keeper, a keeper that is the deployer or the fee recipient, a price age out of range (over 26 hours included), a keeper slippage cap out of range and fees above 20 bps, and checks the printed JSON has the same keys and asset data as `deployments/robinhood.template.json`.
- `test/fork/RobinhoodProvenanceFork.t.sol`: every token, pool, feed, market and the vault pass the checks; a non-Robinhood token, a feed not run by Chainlink or not updated for 4 days, a pool under the wrong fee tier, another token's pool, a swapped feed, a wrong token, a swapped market oracle, a changed custom oracle, an oracle reading another feed, a market under 10,000 USDG and the mispriced CRWV market are all refused.
- `test/fork/SandwichFork.t.sol`: for AAPL, MSTR, NVDA and SPY at 20, 100, 1,000 and 10,000 USDG per buy, an attacker who front-runs on the real pool (100 to 1,000,000 USDG) and triggers the victim's buy is refused every time, while the person's own trigger fills and the keeper's trigger fills at or above its 1% floor or is refused on price.
- `test/fork/DeltaFixesFork.t.sol`: with SPCX's `oraclePaused()` raised, the keeper's buy and a gift opening are refused, and both run once it drops; a keeper run after the real AAPL pool is pushed 3% is refused while the person's own 10% run fills; the 1% pools (MSTR, GME, DELL) fill the default 1% plan; the deployment refuses a look-alike DELL token; every pool clears the depth and USDG floors.
- `test/fork/SellFork.t.sol`: a market sell of AAPL from the vault to the wallet and of SPY from the wallet into the vault on the real pools, each at or above the oracle floor; an NVDA limit order that a stranger cannot fill, that the keeper cannot fill while the oracle sits 5% above the pool (its 1% cap binds although the limit is lower), and that the keeper fills at weekday conditions with the USDG landing in the vault.
- `test/audit/delta/*Fork*` (run with `--match-path "test/audit/delta/*Fork*"`): the delta audit's two fork proofs, now asserting the fixes.

Stock feeds are stale at weekends, so the tests that need a fresh price give the feed a fresh timestamp with its real price (keeper-run buys use the pool's own price, as on a trading day). The public RPC keeps only about 10 minutes of state; set `ROBINHOOD_RPC_URL` to a provider URL if a run fails with "historical state is not available".
