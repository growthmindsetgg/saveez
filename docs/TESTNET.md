# SaveEZ on Robinhood Chain testnet

> **TEST MONEY, NO VALUE.** Everything on the SaveEZ testnet is pretend: the dollars (tUSDG), the stocks
> (tAAPL, tNVDA, ...), their prices and the exchange. Nothing here can ever be swapped for real money or real
> stock. The real product runs on Robinhood Chain mainnet (chain id 4663) only.

## What is on the testnet

Robinhood Chain testnet (chain id **46630**) has no Chainlink feeds, no Uniswap v3, no Morpho and no official
USDG. So `script/DeployRobinhoodTestnet.s.sol` brings its own test versions, and puts the **real, unchanged
SaveEZ contracts** on top of them.

| Piece | On the testnet | On mainnet |
|---|---|---|
| Cash | **SaveEZ Test USDG** (tUSDG, 6 decimals) with a faucet | USDG by Paxos |
| Assets | 10 test stock tokens: tNVDA, tSPY, tSPCX, tQQQ, tMETA, tGOOGL, tTSLA, tAAPL, tAMZN, tMSFT ("SaveEZ Test Apple" and so on, 18 decimals) | 21 Robinhood stock and ETF tokens |
| Prices | test feeds, started at the real mainnet price on 30 Nov 2026; the team can move them | Chainlink |
| Exchange | a test exchange that buys **and sells** at the test price minus the real pool's fee (0.05% or 0.3%) | Uniswap v3 pools |
| Borrowing | Morpho Blue (the real Morpho code) with test markets for tNVDA, tSPY, tSPCX, tGOOGL, tAAPL, 1,000,000 tUSDG each | existing Morpho markets |
| Earning on idle cash | a test vault paying 4% a year | Steakhouse USDG |
| SaveEZ | Payroll, SipRouter, SellRouter (market sells and limit orders), VaultFactory, EmployeeVault, GiftBox, PriceGuard, adapters: **the real contracts, same settings and fee caps as mainnet** | the same |

Starting test prices (8 decimals, read from the mainnet Chainlink feeds on 30 Nov 2026 around 07:20 UTC):
NVDA 151.19, SPY 733.41, SPCX 133.84, QQQ 657.38, META 637.22, GOOGL 279.50, TSLA 409.22, AAPL 359.12,
AMZN 258.45, MSFT 497.15.

## For testers: getting test money

You need two things, both free and both worthless:

1. **Test ETH for gas.** Go to <https://faucet.testnet.chain.robinhood.com>, paste your wallet address and ask for
   ETH. (Alchemy also has a Robinhood Chain testnet faucet.)
2. **Test USDG (tUSDG).** In the SaveEZ testnet app (https://testnet.saveez.app, not saveez.app, which is mainnet with real money), press **Get test USDG**. It sends 1,000 tUSDG to your wallet, once a
   day. Without the app you can call `faucet()` on the tUSDG contract (address `faucet` in
   `deployments/robinhood-testnet.json`) from the testnet explorer
   <https://explorer.testnet.chain.robinhood.com>.

Add the network to your wallet:

| Setting | Value |
|---|---|
| Network name | Robinhood Chain Testnet |
| RPC URL | `https://rpc.testnet.chain.robinhood.com` |
| Chain ID | `46630` |
| Currency | ETH |
| Explorer | `https://explorer.testnet.chain.robinhood.com` |

Then everything works like the real app, with test money: one-time buys, recurring plans (the keeper runs them),
selling (now, or with a limit order the keeper fills), borrowing against tNVDA, tSPY, tSPCX, tGOOGL or tAAPL, earning on idle tUSDG,
gift boxes and payroll.

## For the team: deploying

The deployer needs a **throwaway testnet key** with some test ETH (from the faucet above). Never use a mainnet
key. 0.01 test ETH is plenty for a full deployment (see "Cost" below).

In PowerShell, from the repository root (`C:\SaveEz`):

```powershell
# 1. Dry run: simulates everything against the testnet, sends nothing.
$env:TESTNET_DEPLOYER_PRIVATE_KEY = "0x...throwaway testnet key..."
$env:TESTNET_KEEPER_ADDRESS = "0x...keeper bot wallet (not the deployer)..."
forge script script/DeployRobinhoodTestnet.s.sol --rpc-url https://rpc.testnet.chain.robinhood.com

# 2. Real testnet deployment (test money only).
forge script script/DeployRobinhoodTestnet.s.sol --rpc-url https://rpc.testnet.chain.robinhood.com --broadcast --slow

# 3. Clear the key from this window.
Remove-Item Env:TESTNET_DEPLOYER_PRIVATE_KEY, Env:TESTNET_KEEPER_ADDRESS
```

The public RPC is rate limited and the deployment is 80 transactions. If it stalls or fails with "rate limit",
use an Alchemy testnet URL instead (`https://robinhood-testnet.g.alchemy.com/v2/your-key`) in both commands. With
`--slow` forge waits for each transaction before sending the next; if a run stops halfway, add `--resume` to the
same command to finish it.

You can also put `TESTNET_DEPLOYER_PRIVATE_KEY` and `TESTNET_KEEPER_ADDRESS` in the root `.env` (it is in
`.gitignore`); forge reads it.

Optional settings (same rules as mainnet): `TESTNET_FEE_RECIPIENT` (default: the deployer),
`TESTNET_SIP_FEE_BPS` / `TESTNET_BORROW_FEE_BPS` / `TESTNET_EARN_FEE_BPS` (default 15 / 10 / 10, at most 20),
`TESTNET_MAX_PRICE_AGE` (default 93600 = 26 hours), `TESTNET_KEEPER_MAX_SLIPPAGE_BPS` (default 100). The keeper
must be its own wallet: not the deployer and not the fee recipient.

The script refuses every chain except 46630, so it cannot touch mainnet. A broadcast writes
`deployments/robinhood-testnet.json`; a dry run writes `deployments/robinhood-testnet.dryrun.json`. It also
prints the JSON between `-----BEGIN` and `-----END` lines.

### What the deployer wallet ends up holding

The deployer owns the test pieces (never a SaveEZ vault and never anyone's money): the test stock tokens (can mint,
can raise `oraclePaused()`), the test feeds (can set prices and add updaters), the test exchange (can move its own
inventory) and the test Morpho (can enable more LLTVs). It also keeps the rest of the one-time tUSDG supply
(20,000,000 minted: 5,000,000 to the Morpho markets, 5,000,000 to the exchange, 100,000 as the earn vault's interest
reserve, about 9,900,000 left for the team). After deployment tUSDG can only be created by the faucet.

### The deployment record

`deployments/robinhood-testnet.json` has the same keys as `web/lib/deployments/robinhood.json`, so the website can
read it the same way:

- network: `chainId` (46630), `deployer`, `feeRecipient`, `keeper`, `sipFeeBps`, `borrowFeeBps`, `earnFeeBps`,
  `minScheduleInterval`, `maxPriceAge`, `usdg` and `usdc` (both tUSDG), `morpho`, `morphoIrm`, `yieldVault`,
  `payroll`, `sipRouter`, `priceGuard`, `vaultFactory`, `vaultImplementation`, `priceAdapter`, `swapAdapter` (the
  test exchange), `giftBox`, `yieldAdapter`, `permit2`, `multicall3`, `assetSymbols`;
  things the testnet does not have are the zero address: `uniswapV3Factory`, `morphoOracleFactory`, `usdgFeed`,
  `sequencerUptimeFeed`, `stockTokenRegistry`, `weth`, `swapRouter02`, `quoterV2`;
- `sellRouter` (SellRouter, as in the mainnet record);
- per asset (keys use the test ticker, as in `web/lib/deployments/robinhood-testnet.json`; `assetSymbols` is
  `tNVDA`, `tSPY`, ...): `tAAPL` (the token), `tAAPLFeed`, `tAAPLPool` (the test exchange), `tAAPLPoolFee`,
  `tAAPLOracle`, `tAAPLLendingAdapter`, `tAAPLMarketId`, `tAAPLLltv`, `tAAPLMaxPriceAge`;
- testnet extras: `testnet` (true), `network`, `notice`, `faucet` (the tUSDG address), `faucetAmount`
  (1000000000 = 1,000 tUSDG), `faucetCooldown` (86400), `faucetFunction`, `ethFaucetUrl`, `keeperMaxSlippageBps`,
  `yieldVaultAprBps`, `testSwapVenue`, `sellAdapter` (both the test exchange), and per asset `tAAPLRealTicker`
  (`AAPL`), `tAAPLName`, `tAAPLStartPrice`.

`web/scripts/gen-abis.py` only copies mainnet records (chain 4663). After a testnet deployment, copy the file over
the placeholder by hand:

```powershell
Copy-Item deployments/robinhood-testnet.json web/lib/deployments/robinhood-testnet.json
```

The tUSDG faucet is `faucet()` (returns the amount, 1,000 tUSDG; reverts with `FaucetCooldown(uint256 nextAt)` within
a day of the last claim). `nextFaucetAt(address)` says when a wallet can claim again, and `faucetTo(address)` lets
someone else pay the gas.

### Prices and the price bot

The test feeds report the current time as their update time by default ("always fresh"), so recurring buys never
wait for a price. To move prices for a demo, run the price bot with the keeper wallet (an updater on every feed):

```powershell
$env:TESTNET_PRICE_BOT_PRIVATE_KEY = "0x...keeper key..."
# Refresh every feed (same price, new time):
forge script script/TestnetPrices.s.sol --rpc-url https://rpc.testnet.chain.robinhood.com --broadcast
# Move every price by a random amount up to 1.5%:
$env:TESTNET_NUDGE_BPS = "150"; forge script script/TestnetPrices.s.sol --rpc-url https://rpc.testnet.chain.robinhood.com --broadcast; Remove-Item Env:TESTNET_NUDGE_BPS
# Set one price (cents), for example a crash to show liquidation (SPY or tSPY both work):
$env:TESTNET_SET_SYMBOL = "SPY"; $env:TESTNET_SET_PRICE_CENTS = "40000"; forge script script/TestnetPrices.s.sol --rpc-url https://rpc.testnet.chain.robinhood.com --broadcast
Remove-Item Env:TESTNET_SET_SYMBOL, Env:TESTNET_SET_PRICE_CENTS, Env:TESTNET_PRICE_BOT_PRIVATE_KEY
```

`TESTNET_ALWAYS_FRESH=false` makes the feeds report their real last update instead, so they go stale after 26 hours
without a poke, like a closed market (good for showing PriceGuard refusing a stale price). Set it back with
`TESTNET_ALWAYS_FRESH=true`. The deployer (owner of the test stock tokens) can also raise `oraclePaused()` on a
token to show the corporate-action pause.

### Redeploying

Run the deployment again. It makes a completely new stack with new addresses (old test balances stay on the old
contracts and are simply abandoned) and overwrites `deployments/robinhood-testnet.json`. Testers then claim tUSDG
again from the new faucet.

### Cost

A local rehearsal on anvil (same script, chain id 46630, 30 Nov 2026) used **51.6 million gas in 80
transactions** (the largest, Morpho itself, about 4 million). Forge's own estimate before sending is 64 million gas.
The testnet gas price read that day was 0.01 gwei, so the deployment costs about 0.0006 to 0.0013 test ETH. Robinhood
Chain is an Arbitrum chain, which can add a data fee on top, so have **at least 0.01 test ETH** on the deployer.

### Checking it locally first

`forge test --match-path "test/testnet/*"` runs the whole deployment in-process on chain id 46630 and uses every
feature. `test/testnet/run-anvil-e2e.ps1` does the same with real transactions on a local anvil chain (chain id
46630, port 8546), then stops anvil:

```powershell
powershell -ExecutionPolicy Bypass -File test/testnet/run-anvil-e2e.ps1
```

It also runs the price bot (nudge, poke, set one price, switch timestamps), a dry run and a full redeploy. It writes
only to `cache/anvil-broadcast` and temporary `deployments/robinhood-testnet.anvil*.json` files (deleted at the end;
add `-KeepRecord` to keep the record), never the real testnet files.
