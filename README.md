# SaveEZ

Stock SIPs, made ez.

SaveEZ makes recurring investing (a SIP, or systematic investment plan) easy for anyone. Pick Robinhood stock and ETF tokens on Robinhood Chain, set a small buy that repeats, and hold everything in a vault that only you control. Everything is counted in USDG, a digital dollar issued by Paxos. 21 stock and ETF tokens can go in a vault, the Markets page compares all 205 Robinhood tokens, and AI agents can prepare (never sign) transactions through an agent API.

**SaveEZ is an independent project. It is not affiliated with, endorsed by or sponsored by Robinhood or Paxos.** "Robinhood" and the token names belong to their owners and are used only to say which tokens SaveEZ works with.

- App (Robinhood Chain mainnet, real money): https://saveez.app
- Test version (Robinhood Chain testnet, test money with no value): https://testnet.saveez.app
- Guide: https://saveez.app/guide/index.html

## Status, honestly

- **Live on Robinhood Chain mainnet since 3 December 2026.** The project owner deployed the contracts with `script/DeployRobinhood.s.sol` (chain id 4663). The addresses are in [Contracts](#contracts) below and in `deployments/robinhood.json`. Every contract's source is verified on Sourcify (exact match). Nothing in SaveEZ is mocked on mainnet.
- **A test network too.** https://testnet.saveez.app runs the same SaveEZ contracts on Robinhood Chain testnet (chain id 46630) with SaveEZ's own test USDG (daily faucet), 10 test stock tokens and settable test prices. See [docs/TESTNET.md](docs/TESTNET.md).
- **Not independently audited.** There are tests on every money path, fork tests against the real Robinhood Chain contracts, an end-to-end run on a local fork, and two rounds of internal review with AI assistance (see [Security](#security)). An independent audit and a bug bounty are still open. Keep amounts small.
- **Who may use it.** Robinhood stock tokens are Reg S securities. They may not be offered to US persons, are restricted in Canada, the UK and Switzerland, and are prohibited in the countries Robinhood lists. The app asks for a self-attestation and checks the visitor's country by IP address (in production an unknown country is refused); both can be got around, and a legal review is still open.
- Nothing here is investment advice.

## Features

- **Recurring buys (SIPs).** Buy once (free) or set one recurring plan per asset from your own wallet: any amount from 1 USDG, weekly or every 2 or 4 weeks, for 1 to 520 buys. The plan ends by itself after the last buy. Only you, the SaveEZ trigger bot (unless you switch it off) or a helper wallet you approve can run a due buy. A buy the bot runs fills at most 1% below the Chainlink price after the pool fee (the keeper slippage cap, set at deployment), even if your plan allows more. A buy can run until half an interval after its slot; after that it is skipped, not caught up. Automatic buys wait while a token's price is stale or Robinhood has flagged it with `oraclePaused()`.
- **21 assets.** The Robinhood stock and ETF tokens that have a verified Chainlink price feed and a Uniswap v3 USDG pool with at least $50k and enough in-range depth: NVDA, SPY, SPCX, MSTR, QQQ, META, CRCL, GOOGL, TSLA, USO, AAPL, MU, AMZN, AMD, PLTR, INTC, MSFT, GME, SLV, SGOV and DELL. No crypto. Coinbase (COIN) was dropped on 3 Dec 2026 because its pool was too thin in range; it stays on Markets.
- **Markets.** The Markets page (`/markets`) lists all 205 Robinhood tokens with Chainlink reference prices, market data from HoodScan and quotes from several DEX routers. "Buy at best price" builds a checked, price-protected buy through KyberSwap or Velora. It is switched off until `NEXT_PUBLIC_MARKETS_BUY=1`.
- **Your own vault.** One ownerless vault contract per person. No admin or owner function can move funds out. Idle USDG in the vault can earn interest in the Steakhouse USDG vault (a Morpho Vault V2).
- **Payday investing for businesses.** A business funds a USDG treasury and pays its team once or on a schedule (at most once a day). Each team member claims to any wallet and can send a share of each payday into assets, once or every payday. Missed paydays are skipped.
- **Borrow instead of selling.** Lock NVDA, SPY, SPCX, GOOGL or AAPL and borrow USDG from an existing Morpho market. New buys are never locked automatically. An optional emergency rule sends the next payday share to collateral when a loan gets close to liquidation.
- **Streaks, XP, levels and badges.** Worked out from on-chain state only (`web/lib/game.ts`). XP rewards habits, not amounts.
- **Gift boxes.** Send a box of assets that opens into a friend's vault. No owner, no fee.
- **Themes and weekly research.** Themes suggest a split from fixed, published rules. A weekly AI research report on NVDA, AAPL, GOOGL and SPY, with every number sourced and a scorecard that is published once a reviewer has graded it.
- **Chat assistant.** Ask in plain words; it prepares action cards that are simulated first and signed in your own wallet.
- **Agent API and MCP.** `/agents`, `/mcp`, `/api/agent/<tool>`, `/openapi.json` and `/llms.txt` let AI agents read markets and portfolios and prepare unsigned transactions. They never hold keys, never sign and never broadcast. See [docs/AGENTS-API.md](docs/AGENTS-API.md).
- **Private pay: mainnet builds only.** Fairblock's confidential transfers are live on Robinhood Chain mainnet (found in Fairblock's app, not yet in their docs), so private pay is on for mainnet builds and off on the testnet. Not yet tried with a real payment; see docs/FAIRBLOCK-PRIVATE-PAYROLL.md.

## Architecture

```
Browser (Next.js app, wagmi, viem)  --asks to sign-->  your wallet  --transactions-->  SaveEZ contracts on Robinhood Chain
        |                                                                                  |
        +--HTTPS--> server routes (accounts, chat, research, markets, agent API, keeper)   +--> Morpho Blue, USDG, Uniswap v3,
                    never hold a key that can move user funds                                   Chainlink feeds (via adapters)
```

- **Contracts** (`src/`, Solidity, OpenZeppelin v5, Foundry). Everything that holds or moves money.
- **Web app** (`web/`, Next.js 16, TypeScript, wagmi, viem, Tailwind v4). Reads the chain directly and asks your wallet to sign. Read `web/AGENTS.md` before changing Next.js code.
- **Two builds, one chain family.** `web/lib/network-config.ts` defines Robinhood Chain mainnet (chain id 4663, gas in ETH, Blockscout explorer, USDG) and Robinhood Chain testnet (chain id 46630, test money). `NEXT_PUBLIC_NETWORK=robinhood` builds for mainnet; unset or `robinhood-testnet` builds for testnet; any other value, such as a leftover Base setting, stops the build.
- **Adapters.** Swaps, lending, prices and interest go through adapters. Every address comes from `docs/robinhood-assets.json`, which was read on chain.
- **Markets aggregation** (`web/lib/server/aggregator`). The pinned Robinhood token list, Chainlink reference prices, HoodScan market data, router quotes and the checked best-buy builder.
- **Jurisdiction controls** (`web/lib/jurisdiction.ts`, `web/lib/attestation.ts`, `web/lib/server/geo.ts`). The country lists, the self-attestation on `/start` and the IP country check.
- **Account database** (`supabase/schema.sql`). Names, team lists, attendance, gift messages, research, the chat spending counter and the trigger bot's memory. Money never depends on it, and the site loads without it, but on mainnet the trigger bot, the chat assistant and sign-in need it.
- **Docs site** (`docs-site/`). A static guide built into `docs-site/index.html` and copied to `web/public/guide`, which the app serves at `/guide/index.html`.

Code map:

| Path | What it is |
|---|---|
| `src/Payroll.sol` | Employer treasury, one-off runs, recurring schedules, claim, multi-asset payday plans, emergency rule |
| `src/EmployeeVault.sol`, `src/VaultFactory.sol` | One ownerless vault per person (also holds idle USDG earning interest) |
| `src/SipRouter.sol` | SIPs for individuals: one-time buys and one recurring plan per asset, with a buy count, approved executors and a fixed keeper |
| `src/PriceGuard.sol` | Oldest price allowed per asset (26 hours), the `oraclePaused()` refusal, and the on-chain minimum (after the pool fee) for recurring buys, the emergency rule and gift boxes |
| `src/GiftBox.sol` | Asset gift boxes, no owner, no fee |
| `src/adapters/` | `UniswapV3SwapAdapter`, `MorphoLendingAdapter`, `ERC4626YieldAdapter`, `ChainlinkPriceAdapter` |
| `src/mocks/` | Local unit tests only, never deployed |
| `script/DeployRobinhood.s.sol` | The deploy script (checks every token, pool, feed and market on chain first) |
| `web/lib/network.ts`, `web/lib/contracts.ts` | The chain, the addresses and the assets |
| `web/lib/usePortfolio.ts`, `web/lib/useTx.ts` | Load one address; simulate and send transactions |
| `web/lib/server/aggregator/` | Markets for the 205 Robinhood tokens |
| `web/app/api/agent`, `web/app/mcp`, `web/lib/server/agent/` | Agent-facing surface (MCP, HTTP tools, discovery files) |

## Contracts

| Contract | What it does | Owner |
|---|---|---|
| Payroll | Employer treasuries, paydays, claims, payday plans, emergency rule | None |
| SipRouter | One-time and recurring buys from your own wallet | None |
| GiftBox | Holds USDG until a box is opened, then buys into the recipient's vault | None |
| VaultFactory | Creates one vault per person; holds the fixed fee settings | None |
| EmployeeVault | The code every personal vault runs; only its owner can withdraw, borrow, unlock or earn | The person |
| PriceGuard | Price age limits and on-chain minimums | None |
| SellRouter | Market sells and limit sell orders of your own holdings, no fee | None |
| Adapters | Uniswap v3 swaps, Morpho lending, Chainlink prices, interest | None |

Deployed on Robinhood Chain mainnet (chain id 4663) on 3 December 2026. Sources verified on Sourcify (exact match); links go to Blockscout.

| Contract | Address |
|---|---|
| SipRouter | [`0x2587d4972e13566bd52046DB9a7A32011fB9b9dC`](https://robinhoodchain.blockscout.com/address/0x2587d4972e13566bd52046DB9a7A32011fB9b9dC) |
| SellRouter | [`0xa85167Cd26A38c8b3F7503D15Ae5Cd0837a1a754`](https://robinhoodchain.blockscout.com/address/0xa85167Cd26A38c8b3F7503D15Ae5Cd0837a1a754) |
| Payroll | [`0xdE841fAF83E64Fb1043947FDa75859b44ebC459D`](https://robinhoodchain.blockscout.com/address/0xdE841fAF83E64Fb1043947FDa75859b44ebC459D) |
| VaultFactory | [`0xF99016f6AC5C1DAFFfAB20BDB1FcE35757C8a276`](https://robinhoodchain.blockscout.com/address/0xF99016f6AC5C1DAFFfAB20BDB1FcE35757C8a276) |
| EmployeeVault (implementation) | [`0x0DAeb6C4aa9DD2cFd678c2002fF7193Bd6D1A64C`](https://robinhoodchain.blockscout.com/address/0x0DAeb6C4aa9DD2cFd678c2002fF7193Bd6D1A64C) |
| GiftBox | [`0x639dbC4557BEF3B0526c83284E5082A3f5a0de40`](https://robinhoodchain.blockscout.com/address/0x639dbC4557BEF3B0526c83284E5082A3f5a0de40) |
| PriceGuard | [`0xA37480b879E9FBc751353A58b1D5f3898c48d888`](https://robinhoodchain.blockscout.com/address/0xA37480b879E9FBc751353A58b1D5f3898c48d888) |
| ChainlinkPriceAdapter | [`0x0FCd6ee27e6288bafFa6cEA556C9D11a2d49A7C0`](https://robinhoodchain.blockscout.com/address/0x0FCd6ee27e6288bafFa6cEA556C9D11a2d49A7C0) |
| UniswapV3SwapAdapter | [`0x8a3b412A55fa7562f12B42214dBF150a9e016957`](https://robinhoodchain.blockscout.com/address/0x8a3b412A55fa7562f12B42214dBF150a9e016957) |
| ERC4626YieldAdapter (Steakhouse USDG vault) | [`0xD6df3fBbd67306DDa6ACd4518062Dd1650C11D3c`](https://robinhoodchain.blockscout.com/address/0xD6df3fBbd67306DDa6ACd4518062Dd1650C11D3c) |
| MorphoLendingAdapter NVDA | [`0x045395e82f7D6D69319b23F6C1ea690C7725c093`](https://robinhoodchain.blockscout.com/address/0x045395e82f7D6D69319b23F6C1ea690C7725c093) |
| MorphoLendingAdapter SPY | [`0x4cDA22AeBfC1e7071339084ab65de3Cb59F4f545`](https://robinhoodchain.blockscout.com/address/0x4cDA22AeBfC1e7071339084ab65de3Cb59F4f545) |
| MorphoLendingAdapter SPCX | [`0x2E602D43520b7c4993428B800AE16e16A8FBe312`](https://robinhoodchain.blockscout.com/address/0x2E602D43520b7c4993428B800AE16e16A8FBe312) |
| MorphoLendingAdapter GOOGL | [`0x220e43B7630028FAaCB6cdF6B84eA126B563561E`](https://robinhoodchain.blockscout.com/address/0x220e43B7630028FAaCB6cdF6B84eA126B563561E) |
| MorphoLendingAdapter AAPL | [`0x07142C2eCC8F0e6B5Fb1B7CB53Da53f057E6AAE8`](https://robinhoodchain.blockscout.com/address/0x07142C2eCC8F0e6B5Fb1B7CB53Da53f057E6AAE8) |

Fixed settings: keeper `0x2D9781c85861A43767E3dbAECEDD22138d031bF6` (read on chain, the same in SipRouter and SellRouter), keeper slippage cap 100 bps and SIP fee 15 bps (read on chain), borrow and earn fees 10 bps a year and fee recipient `0xAd227730d507dEc3655bc490fc985Ee989d54D5a` (from the deployment record and the constructor arguments). The testnet addresses are in `deployments/robinhood-testnet.json`.

Fees are fixed at deployment and capped in code at 20 bps: 0.15% on recurring buys (one-time buys are free), 0.1% a year on loans, and 0.1% a year on earning taken only out of interest. No fee is ever taken from salary paid out, from vault money or from collateral, and no function can change a fee. If a fee transfer fails (for example Paxos freezes the fee wallet), the fee is kept aside and the user's action still goes through.

Addresses: `deployments/robinhood.json` (copied to `web/lib/deployments/robinhood.json` by `gen-abis.py`) holds the SaveEZ contracts plus the Robinhood token, feed, pool, Morpho market and protocol addresses. The docs site's "Contracts and addresses" page is generated from it.

## Network

| | Robinhood Chain mainnet |
|---|---|
| Chain id | 4663 (an Arbitrum Orbit L2) |
| Gas | ETH, bridged from Ethereum through the Arbitrum bridge linked from https://docs.robinhood.com/chain/connecting |
| Cash token | USDG (Global Dollar, Paxos), 6 decimals |
| RPC | `https://rpc.mainnet.chain.robinhood.com` (official, rate limited, not for production); Alchemy is Robinhood's recommended provider |
| Explorer | https://robinhoodchain.blockscout.com |
| Buying | One fixed Uniswap v3 TOKEN/USDG pool per asset; one-time buys can also use the best checked route on Markets |
| Prices | Chainlink feeds per token, frozen on weekends and holidays; prices older than 26 hours, or flagged by the token's `oraclePaused()`, are refused for recurring buys, the emergency rule and gift boxes |
| Shortest payroll rhythm | 1 day |
| Private pay | Mainnet only (off on testnet) |

## Quick start (PowerShell)

Needs Foundry 1.8.4 or later, Node 22.18 or later, and Python for the ABI script.

Contracts:

    forge build
    forge test

Web app:

    cd web
    npm install
    npm run dev

Then open http://localhost:3000. With `NEXT_PUBLIC_NETWORK` unset this is the testnet build; set `$env:NEXT_PUBLIC_NETWORK="robinhood"` before `npm run dev` for the mainnet build (real money, so look, do not send). To look at any address read-only, add `?view=0x...` to an app page.

Local fork for click-testing with real Robinhood Chain data and no real money:

    anvil --fork-url https://rpc.mainnet.chain.robinhood.com --auto-impersonate

Then put `NEXT_PUBLIC_RPC_URL=http://127.0.0.1:8545` (and optionally `NEXT_PUBLIC_DEV_ACCOUNT=<address>` to act as that address without a wallet) in `web/.env.local`, restart `npm run dev`, and use the `/demo` page to fund USDG and stock tokens and move time on the fork. The page refuses to work unless the RPC is on this machine. Delete `web/.env.local` afterwards.

After contract changes or a deployment, refresh the app's contract interfaces and addresses:

    forge build
    python web/scripts/gen-abis.py

That writes `web/lib/abis.ts` and, when `deployments/robinhood.json` exists, copies it to `web/lib/deployments/robinhood.json` (only if it is for chain 4663 and keeps every token, feed and pool address).

Docs site:

    node docs-site/build.mjs

Account database: create a Supabase project, run `supabase/schema.sql` in its SQL editor, and set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `SESSION_SECRET` (at least 32 random characters) on your host and in `web/.env.local`. The service role key is a secret: never commit it or paste it in a chat.

## Testing

Counts at the last run: 191 local contract tests, 30 fork tests and about 860 web unit tests (that count was still growing at the time of writing), all passing.

Local contract tests (real Morpho code, local mock tokens and feeds):

    forge test

Fork tests on a private copy of Robinhood Chain mainnet (deploys SaveEZ with the real deploy logic, buys all 21 assets through the real pools, borrows and repays on the five Morpho markets, earns in the Steakhouse vault, checks that a sandwich attempt is refused, that the keeper slippage cap and the `oraclePaused()` refusal work on real pools, and that a look-alike token is refused at deployment; costs nothing):

    $env:FOUNDRY_PROFILE="fork"; forge test; $env:FOUNDRY_PROFILE=$null

The public RPC keeps only about 10 minutes of state. If a run fails with "historical state is not available", set `ROBINHOOD_RPC_URL` to a provider URL first.

Web unit tests (Node's own test runner; `npm test` loads `lib/test-env.ts` first, which hands the tests `lib/deployments/robinhood.test.json`: real Robinhood addresses plus placeholder SaveEZ addresses. App code never imports that file, so it cannot end up in a bundle):

    cd web; npm test

Production build check:

    cd web; npm run build

## Deploy

- Contracts: deployed on mainnet on 3 December 2026 (see [Contracts](#contracts)). A future redeploy is run by the project owner only, from their own machine, following [docs/MAINNET.md](docs/MAINNET.md): a dry run first, then `forge script script/DeployRobinhood.s.sol --rpc-url robinhood --account saveez-robinhood --sender 0xYourDeployer --broadcast --slow`. Settings go in `.env` (copy `.env.example`; never share `.env`), including `KEEPER_MAX_SLIPPAGE_BPS` (default 100). The keeper bot address is fixed at deployment and must be its own wallet (not the deployer or the fee recipient), so make that wallet first. The script checks every token, pool, feed and market on chain before it deploys anything.
- Web app: [docs/LAUNCH.md](docs/LAUNCH.md) is the full runbook (Vercel, domain, Supabase, keeper, go-live checks) with every environment variable. The country check reads Vercel's own country header and, in production, refuses visitors whose country is unknown unless `GEO_ALLOW_UNKNOWN=1` (only on legal advice). Off Vercel, production needs both `GEO_COUNTRY_HEADER` and `TRUSTED_IP_HEADER`, set to headers your proxy overwrites, or every transaction route refuses.

## Agent API

AI agents can use SaveEZ through `/mcp` (Model Context Protocol, JSON-RPC over HTTP), `/a2a` and `/api/agent/<tool>` (HTTP JSON), described in `/openapi.json`, `/llms.txt`, the `/agents` page and the discovery files under `/.well-known/`. They return data and unsigned transactions only: no keys, no signing, no broadcasting. Callers never pass a recipient or calldata, and bought assets always land in the wallet's own vault. Full reference: [docs/AGENTS-API.md](docs/AGENTS-API.md).

## Security

Two rounds of internal review by the builders with AI assistance, **not an independent audit**: a first round (54 findings) on the code as written for Base, and a second, delta round (27 findings) on the code that ships on Robinhood Chain, by reviewers who did not read the first round's reports first. Of the 81 findings, none let anyone take money out of someone else's vault; 54 are fixed, 8 partly fixed, 11 accepted and 8 open. Every High and Medium is fixed except the keeper key, which is now bounded by the keeper slippage cap rather than removed. The fixes were also run end to end on a local fork: real deploy script, an agent-built plan, four keeper buys, the plan ending by itself, a stranger refused, a withdrawal.

- Full report with every finding and its status: [docs/SECURITY-AUDIT.md](docs/SECURITY-AUDIT.md)
- Plain-language version: [docs/SECURITY-IN-PLAIN-WORDS.md](docs/SECURITY-IN-PLAIN-WORDS.md)
- Open items, each with an owner: [docs/SECURITY-CHECKLIST.md](docs/SECURITY-CHECKLIST.md)
- Area reports: [docs/audit/](docs/audit/)

An independent audit and a public bug bounty are still open now that SaveEZ is live. Keep amounts small until they are done.

What the contracts guarantee (each has a test): only the vault owner can move value out; a vault cannot be re-initialised or hijacked, and creating someone else's vault first is harmless; the lending and interest adapters only act on the caller's own position and hold nothing between calls; employer treasuries are separate; over-repaying only takes the debt; a failed purchase never blocks a salary (only the failed part is paid in cash); fees are fixed and capped and the fee wallet has no powers; a recurring plan stops after its last buy and only its owner, the keeper or an approved executor can run it.

Known limits:

- No independent audit yet. Keep amounts small until there is one.
- **Robinhood controls the stock tokens.** Its issuer can block any address (including a SaveEZ vault), pause one or all tokens, burn tokens from any address and upgrade all 205 tokens at once. SaveEZ cannot see this coming or stop it.
- **Paxos controls USDG.** It can freeze addresses, pause all transfers or change the contract.
- **Stock prices freeze when markets are closed.** Recurring buys, the emergency rule and gift boxes refuse prices older than 26 hours, so they wait for the next trading day, or are skipped once they are more than half an interval late. They also wait while Robinhood has flagged a token with `oraclePaused()`.
- **No sequencer uptime feed.** Chainlink publishes none for Robinhood Chain, so the contracts cannot tell when the chain was just down. The trigger bot should skip runs when Robinhood's status page reports trouble.
- **Thin lending markets.** The five Morpho markets are about 88 to 90% borrowed, so large loans can fail. Three of them (SPCX, GOOGL, AAPL) use a custom oracle that stops pricing when the feed is very old and counts the dividend multiplier twice (it values collateral about 0.02% to 0.11% above SaveEZ's price, growing slowly).
- **"Buy at best price" stays off** until the KyberSwap router's source on Robinhood Chain has been verified (it could not be read) and a small real buy has been tested.
- Each asset is bought from one Uniswap v3 pool; a 10,000 USDG buy costs 0.2% to about 5% in price impact depending on the asset.
- Selling goes through SellRouter (market sells and limit orders) on the same single pool per asset, so the same price impact applies. Stock locked as collateral is never sold.
- The keeper address is fixed at deployment. If its key is lost, people can still run their own buys or approve another executor. If it leaks, the thief can make keeper-run buys worse by at most the keeper slippage cap (plus the pool fee and any oracle-to-pool gap) per due buy until people switch the keeper off; the default bot cannot be replaced without a new deployment.
- A vault has one owner key and no recovery.
- The account database is a normal web service: names, team lists (including typed salaries), attendance and gift messages are only as private as it and its keys.

Safety rules for anyone working on this repo: never paste a private key or seed phrase in a chat, keep keys in `.env` (git-ignored), and stop before any mainnet transaction.
