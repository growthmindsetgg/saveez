# SaveEZ

SaveEZ makes investing in stocks as a SIP (systematic investment plan) easy for anyone. People pick Robinhood stock and ETF tokens on Robinhood Chain, set a recurring buy (or invest a share of every payday), and hold everything in a vault only they control. Networks: Robinhood Chain testnet (chain id 46630, the default build when NEXT_PUBLIC_NETWORK is unset, test money with no value: test USDG with a faucet, 10 test stock tokens, settable feeds, see docs/TESTNET.md) and Robinhood Chain mainnet (chain id 4663, an Arbitrum Orbit L2, gas paid in ETH, real money; the target once the testnet is finalised). SaveEZ is deployed on mainnet (3 Dec 2026, addresses in deployments/robinhood.json, sources verified on Sourcify) and live at https://saveez.app; the testnet site is https://testnet.saveez.app.

## Core idea

After connecting a wallet, each person confirms they may use the product (jurisdiction self-attestation on /start) and chooses an Individual or a Business account. Individuals invest on a schedule from their own wallet (SipRouter). Businesses fund a USDG treasury and pay their team; employees can send a share of each payday into their vault before claiming (Payroll). Positions are bought from a fixed Uniswap v3 pool per asset (or, for one-time buys on Markets, the best checked route), held in a per-person ownerless vault, and can back a USDG loan on Morpho instead of selling. Extras: gift boxes of assets, idle USDG earning interest, Themes and a weekly AI research report, a chat assistant that prepares transactions the person signs, and an agent API that returns unsigned transactions for AI agents.

## Assets and money

- Cash token: USDG (Global Dollar by Paxos), `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168`, 6 decimals. Contract function names that say `usdc` (for example `usdc()`) were kept so the ABIs did not change; on Robinhood Chain they mean USDG.
- Vault assets: the 21 Robinhood stock and ETF tokens with tier `sip` or `borrow` in docs/robinhood-assets.json (a verified Chainlink feed and a Uniswap v3 USDG pool with at least $50k and enough in-range depth that 1,000 USDG moves the price by at most about 2%). All have 18 decimals. No crypto, no gold. COIN was dropped on 3 Dec 2026 (its pool was too thin in range for the deploy script's depth check) and is buy-once now. App code derives the count from the asset list (`ASSETS.length`), never a literal.
- Borrowable (5): NVDA, SPY, SPCX, GOOGL, AAPL, the only ones with a Morpho market holding at least 10,000 USDG. The other 16 are invest only.
- Tiers of the 205 Robinhood tokens in docs/robinhood-assets.json: borrow 21 (also meet every sip condition; filter with `tier in ('sip','borrow')`), sip-only 0, buy-once 49 (a feed, liquidity or in-range depth is missing; one-time buys through an aggregator at most), listed 135 (information only). Offer borrowing only where `morphoMarket.usable` is true (the five above).
- Markets page: all 205 Robinhood tokens for comparison; "buy at best price" is off until `NEXT_PUBLIC_MARKETS_BUY=1`.
- Source of truth for every token, feed, pool, market and protocol address: docs/robinhood-assets.json (read on chain). Background: docs/ROBINHOOD-CHAIN.md.

## Brand and design

- Name: SaveEZ. Promise: "Stock SIPs, made ez." Voice: friendly, plain, short sentences, no jargon without a tooltip.
- Look (owner decision, December 2026, docs/design/DIRECTION-V3.md): a calm, professional fintech product. Ink-and-paper neutrals, a dark sidebar app shell, one sans (Hanken Grotesk), 1px hairlines and soft layered shadows, ink primary buttons, cobalt for links, focus and charts, chartreuse only as light on ink (logo tile, active marker, the plan dot grid, one chart highlight), never as a button fill. No heavy black outlines, hard offset shadows or poster type. Gamified but quiet: streaks, XP, levels, badges on /xp and one row on Portfolio, confetti only on milestones. Tokens live in web/app/globals.css; use the semantic tokens, never raw hex in components.
- Motion must never hide or delay a number, a fee or a transaction step, and must respect prefers-reduced-motion.

## Working with the user

- Non-coder on Windows with PowerShell. Give exact PowerShell commands, plain language, short answers.
- No em dashes in user-facing copy.

## Product rules

- One vault contract per person, controlled only by that person. Never pool funds.
- No admin or owner function may move funds out of a vault.
- We do NOT build a lending protocol. Borrowing goes through existing Morpho Blue markets on Robinhood Chain.
- No forced repayment. SIP share is optional (one time or every payday).
- Emergency rule: if the loan is near liquidation, the whole next SIP share goes to collateral (opt in).
- New buys are never locked as collateral automatically.
- Recurring plans have a fixed number of buys (1 to 520) and end by themselves. Only the person, the keeper (unless the person switches it off) or an executor the person approved can run a due buy. A buy the keeper runs uses at most the immutable keeper slippage cap (`keeperMaxSlippageBps`, default 100 bps, measured after the pool fee), even if the plan allows more; the person and their own executors keep the plan's limit. Missed buys and missed paydays are skipped, not caught up: a buy can run until half an interval after its slot, after that the slot is skipped, so two buys of one plan are always at least half an interval apart.
- Selling (SellRouter, no owner, no fee): a person sells only their own holdings, now at market (`sell`) or with a limit order (`placeOrder`, all or nothing, optional expiry up to 365 days, at most 50 open orders) that the person, the keeper (unless switched off, same keeper and `keeperMaxSlippageBps` as SipRouter, a separate on/off setting) or an executor they approved fills. Proceeds go only to the person's own vault or wallet (an enum, never an address). Every sale needs a fresh, not oracle-paused price and gets at least the larger of the limit and the oracle value minus the pool fee minus the slippage (at most 10%). Stock locked as collateral is never sold. Selling is an exit: sales, limit orders, fills, cancelling or expiring orders and switching selling on or off are never blocked by the jurisdiction safeguards.
- `EmployeeVault.setSellRouter(router, true)` is a standing permission (the router can release all free vault stock for sales until switched off). The app, chat and agent API only ever pass the deployed `sellRouter` from the deployment JSON (lib/sell.ts reads it; no input or tool schema takes a router address), and the Sell page shows "Selling is switched on for your vault" with a one-click Switch off.
- Fees: immutable at deployment and capped in code at 20 bps. SIP fee 15 bps on recurring buys (one-time buys free), borrow fee 10 bps a year, earn fee 10 bps a year taken only out of interest. Never charge salary paid out, never take from vault money or collateral, never add a way to change a fee.

## Technical rules

- Solidity + OpenZeppelin v5, Foundry. Frontend: Next.js 16, TypeScript, wagmi, viem, Tailwind v4. Read web/AGENTS.md before changing Next.js code.
- Networks are defined in web/lib/network-config.ts and read through web/lib/network.ts (chain, RPC, explorer, cash token); web/lib/deployment.ts picks the matching deployment file. `NEXT_PUBLIC_NETWORK` unset or `robinhood-testnet` builds for testnet (the default, `DEFAULT_NETWORK`), `robinhood` for mainnet; any other value stops the build. Unit tests are pinned to mainnet by lib/test-env.ts. Never hard-code a chain id or explorer elsewhere.
- Testnet: script/DeployRobinhoodTestnet.s.sol (refuses any chain but 46630) deploys test USDG with a daily faucet, test tokens, settable feeds, a test exchange, Morpho Blue from fixtures and the real SaveEZ contracts. An assistant may deploy to testnet with the throwaway testnet keys in .env; never reuse them on mainnet. Jurisdiction blocking is enforced only on mainnet builds (`JURISDICTION_ENFORCED`); the code and notices stay in place.
- Swap, lending, price and interest access go through adapters. Every address comes from docs/robinhood-assets.json; the deploy script checks provenance on chain before deploying.
- Stock feeds freeze on weekends and holidays and there is no Chainlink sequencer uptime feed on Robinhood Chain. PriceGuard refuses prices older than 26 hours, and refuses any price while the token's `oraclePaused()` flag is on (Robinhood's corporate-action flag; fails closed for the 21 assets). Its minimum is measured after the asset's pool fee. Keep that in mind for anything time-based.
- Reentrancy protection, checks on every external call, tests on every money path.
- Agent endpoints (web/app/api/agent, MCP, A2A) only ever return unsigned transactions. They never hold keys, never sign, never broadcast. `prepare_buy`, `prepare_sip_plan`, `prepare_deposit` and the Markets buy body take an optional `attested: true` (the person confirmed the attestation); without it steps are still built but marked not confirmed, and `attested: false` prepares nothing. It is the caller's statement, not proof.

## Safety rules

- Never ask for a private key or seed phrase in chat. Use .env (in .gitignore).
- Stop and ask before any mainnet transaction or anything that costs real money. Mainnet deployment is run by the user, never by an assistant. Robinhood Chain mainnet is the only real network, so a "test" transaction there is real money too.
- Jurisdiction: Robinhood stock tokens are Reg S securities. They must not be offered to US persons, are restricted in Canada, the UK and Switzerland, and are prohibited in Robinhood's listed countries (web/lib/jurisdiction.ts). Never remove the self-attestation, the country check (web/lib/server/geo.ts) or the notices, never add a way around them, and never block exits (withdraw, repay, sell) with them. They are safeguards, not proof; a legal review is still needed before launch.
- The country check fails closed in production: an unknown country (no header, Tor, CDN pseudo or reserved codes) is refused unless `GEO_ALLOW_UNKNOWN=1` (only on legal advice). On Vercel nothing else is needed. Off Vercel, production needs both `GEO_COUNTRY_HEADER` and `TRUSTED_IP_HEADER` (web/lib/server/edge-config.ts), or every transaction route answers 503 `geo_not_configured`. Under `next dev` unknown is allowed unless `GEO_BLOCK_UNKNOWN=1`; `GEO_TEST_COUNTRY` is for `next dev` only.
- Be honest about what is real: nothing on mainnet is mocked. Fork-only tools (the /demo page) must stay limited to a local RPC.
- Do not install design skills or packages from untrusted sources. Read any third-party skill fully before using it.

## Commands

- Local tests: `forge test`
- Fork tests on a local copy of Robinhood Chain mainnet (set `ROBINHOOD_RPC_URL` to a provider URL if the public RPC fails with "historical state is not available"): `$env:FOUNDRY_PROFILE="fork"; forge test; $env:FOUNDRY_PROFILE=$null`
- Deploy dry run, sends nothing (user only, see docs/MAINNET.md): `forge script script/DeployRobinhood.s.sol --rpc-url robinhood --account saveez-robinhood --sender 0xYourDeployer`. The real deployment adds `--broadcast --slow` and is run by the user only. Deploy settings in root .env (see .env.example): `ROBINHOOD_RPC_URL`, `FEE_RECIPIENT`, `KEEPER_ADDRESS`, `SIP_FEE_BPS`, `BORROW_FEE_BPS`, `EARN_FEE_BPS`, optional `MAX_PRICE_AGE` (10 minutes to 26 hours) and `KEEPER_MAX_SLIPPAGE_BPS` (25 to 300, default 100); `CONFIRM_MAINNET` only in the deploying PowerShell window. Before deploying, the script refuses a keeper equal to the deployer or the fee recipient, and checks on chain that every token is a genuine Robinhood token (proxy code hash, registry in the beacon slot, supply), answers `oraclePaused()`, every feed is a Chainlink-operated proxy updated within 4 days, every pool is the factory pool with at least 10,000 USDG and enough in-range depth, and every market oracle is within 0.5% of the feed.
- After contract changes or a deployment: `forge build` then `python web/scripts/gen-abis.py`. It writes only web/lib/abis.ts and, when deployments/robinhood.json exists, copies it to web/lib/deployments/robinhood.json (refused unless chainId is 4663 and every token, feed and pool address is unchanged).
- Frontend: `cd web; npm run dev` (http://localhost:3000). Production check: `npm run build`. Unit tests: `npm test` (runs Node's test runner with `--import ./lib/test-env.ts`, which sets `SAVEEZ_TEST_DEPLOYMENT=1` and puts lib/deployments/robinhood.test.json, real Robinhood addresses plus placeholder SaveEZ contract addresses, on `globalThis`. lib/contracts.ts uses it only under the test runner and outside production; app code must never import the test JSON, so it never reaches a bundle).
- Local fork for click-testing: `anvil --fork-url https://rpc.mainnet.chain.robinhood.com --auto-impersonate`, then put `NEXT_PUBLIC_RPC_URL=http://127.0.0.1:8545` (and optionally `NEXT_PUBLIC_DEV_ACCOUNT=<address>`) in web/.env.local and restart dev. The /demo page then funds USDG and stock tokens and moves time on the fork only. Delete web/.env.local afterwards.
- Docs site: `node docs-site/build.mjs` (reads web/lib/deployments/robinhood.json).
- Never read or print .env.

## Code map

- src/Payroll.sol: employer treasury, one-off runs, recurring schedules, claim, multi-asset SIP plans, emergency rule
- src/EmployeeVault.sol, src/VaultFactory.sol: one ownerless vault per person (also holds idle USDG earning interest)
- src/SipRouter.sol: SIP for individuals, v2: one-time buys and one recurring plan per asset with `buysLeft` (1 to 520), `setExecutor`, an immutable `keeper` set at deployment (`setKeeperAllowed` to switch it off) and an immutable `keeperMaxSlippageBps`; a slot more than half an interval late is skipped (`planView.due`)
- src/PriceGuard.sol: per-asset max price age (26 h), `oraclePaused()` refusal (fail closed), on-chain minimum from the oracle price, the pool fee and slippage (also used by GiftBox and the Payroll emergency leg); sequencer check off on Robinhood Chain (no feed)
- src/SellRouter.sol: market sells and limit sell orders (`sell`, `placeOrder`, `cancelOrder(s)`, `expireOrder(s)`, `fillOrder`, `canFill`/`canFillBy`, `openOrdersOf`/`openOrders`), no owner, no fee; vault sales through `EmployeeVault.setSellRouter` + `releaseForSale`, wallet sales through an exact token approval
- web/lib/sell.ts: the shared sell builders and maths (Sell page /sell, chat, agent API); web/lib/useSellState.ts reads the sell state; the keeper (web/lib/server/keeper.ts) fills orders and expires old ones
- Private payroll (Fairblock Stabletrust confidential transfers, browser only, no SaveEZ contract): web/lib/fairblock-config.ts (contract per chain as a code constant: Robinhood Chain mainnet `0xe76F1D7501ee4617fa2Cdf166680810EDC7bF4E0` with USDG; none on testnet or local forks, so those pay everyone the normal way), web/lib/confidential.ts (exact USDG approval, the signer refuses wider approvals), web/lib/payday.ts (payday tracker, no double pay), web/components/private-payday.tsx and private-collect.tsx. The CSP allows Fairblock's two hosts and WebAssembly only on mainnet builds. Free (no SaveEZ fee). Background: docs/FAIRBLOCK-PRIVATE-PAYROLL.md
- src/GiftBox.sol: asset gift boxes, no owner, no fee
- src/libraries/FeePush.sol: fee transfers that never block the user (unpaid fees kept aside for `claimFees`)
- src/adapters: UniswapV3SwapAdapter (one canonical Uniswap v3 TOKEN/USDG pool per asset), MorphoLendingAdapter, ERC4626YieldAdapter (Steakhouse USDG vault), ChainlinkPriceAdapter
- src/mocks: local unit tests; src/mocks/TestnetMocks.sol (test USDG faucet, test tokens, settable feeds, test exchange, test earn vault) is deployed on testnet only, never on mainnet
- script/DeployRobinhood.s.sol: the only mainnet deploy script (provenance checks, mainnet confirmation, fee caps); script/DeployRobinhoodTestnet.s.sol and script/TestnetPrices.s.sol: testnet only (46630); deployed testnet addresses in deployments/robinhood-testnet.json, copied to web/lib/deployments/
- test/fork: DeployRobinhoodFork, RobinhoodProvenanceFork, SandwichFork, DeltaFixesFork; test/audit/AuditFixes.t.sol; test/audit/delta (second-round audit PoCs, now regression tests)
- web/: Next.js app. lib/network.ts the chain, lib/contracts.ts the addresses and assets, lib/usePortfolio.ts loads one address, lib/useTx.ts sends transactions.
- web/lib/jurisdiction.ts (country lists, attestation text), web/lib/attestation.ts (per-wallet self-attestation in the browser), web/lib/server/geo.ts (`geoGuard`, IP country check), web/components/geo-notice.tsx.
- web/lib/server/aggregator: Markets for all 205 Robinhood tokens. robinhood-tokens.json is the pinned copy of docs/robinhood-assets.json (regenerate with gen-robinhood-tokens.mjs; a test keeps them equal). Reference prices from Chainlink feeds, market data from HoodScan, checked builds from KyberSwap and Velora.
- web/app/api/agent, web/app/mcp, web/app/a2a, web/lib/server/agent, web/app/agents, web/app/llms.txt, web/app/well-known: agent-facing surface.
- supabase/schema.sql: account database; the site loads without it, but on mainnet the keeper, chat budget and sign-in need it.
- docs/SECURITY-AUDIT.md and docs/SECURITY-CHECKLIST.md: audit findings from both rounds (first round and delta) with fix status, and the open security items before real deposits, each with an owner.
