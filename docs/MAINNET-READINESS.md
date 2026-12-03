# SaveEZ mainnet readiness: go / no-go checklist

Status: review of 2 December 2026, commit `58f9b6e` on `main`, updated 3 December 2026 (keeper throughput and chain-stall guard built, held amounts everywhere, stale docs fixed), and **updated again on 3 December 2026 after the owner deployed SaveEZ on Robinhood Chain mainnet** (commit `aa695e1`). The assistant that wrote this update sent no transaction and read no `.env` file; the on-chain checks below are read-only calls against the public RPC.

**Who runs a deployment: the owner only.** An assistant must never run the dry run with your keystore, never run `--broadcast`, never fund a wallet and never hold a key. Every transaction on Robinhood Chain mainnet (chain id 4663) is real money, including "test" ones. This file is the checklist; the step-by-step commands are in `docs/MAINNET.md` (contracts) and `docs/LAUNCH.md` (website, database, keeper).

Legend: **Done** (with evidence), **Not done** (who must do it), **Owner decision** (you decide, then write it down here). **Partly done** means some of the work is in place and the rest is listed as not done.

---

## Verdict: DEPLOYED on 3 December 2026, live, with open items

The owner deployed the SaveEZ contracts on Robinhood Chain mainnet on 3 December 2026 and switched https://saveez.app to the mainnet build. The testnet build moved to https://testnet.saveez.app. Addresses: `deployments/robinhood.json` and the box at the top of `docs/MAINNET.md`.

What is still open now that real money can come in (keep amounts small and invite-only until these are done):

1. **No independent audit** (item E). Both audit rounds are internal, AI-assisted reviews. This is the biggest open risk.
2. **Owner's real-money smoke test** (`docs/LAUNCH.md` section 8): setup checks, then tiny amounts through a one-time buy, a recurring plan and its cancel, a market sell and a limit order, a withdrawal, optionally earn, sign-in and the chat, and the agent smoke script. Not recorded yet.
3. **Fairblock private payroll** runs on a Fairblock contract owned by a single key (an EOA). Owner question for Fairblock: who holds that key and what it can do; until answered, keep the warning and do not advertise private pay as tested (its own 1 USDG smoke test, `docs/FAIRBLOCK-PRIVATE-PAYROLL.md` section 0b, comes first).
4. **Monitoring and alerts** (`docs/LAUNCH.md` 9.1; items A, H, L, M): keeper ETH balance, keeper daily cap and skip logs, registry pause and blocklist, USDG freezes, `oraclePaused()`, the fee wallet. Not set up.
5. **Load test** of the keeper with the expected number of plans (item A) and a choice of `KEEPER_MAX_TX_PER_DAY` (D8). Not done.
6. **Stop loss decision** (owner): SellRouter only has limit sells that fill at or above a price; there is no stop loss. Building one needs a contract change (a new SellRouter) or a keeper-side trigger.
7. **No written legal review** of who may use SaveEZ (item F), and written acceptance of Robinhood's and Paxos's admin powers (items L and M) and of D-C-02 and D-C-15. Still open.
8. **Blockscout source** for 8 of the 15 contracts (section 3.11). Sourcify has all 15.

The list below is the pre-deployment blocker list as it stood on 3 December, kept for the record.

Top blockers before deployment, in order:

1. ~~Fee decision (owner).~~ **Decided 3 December 2026: option A** (D1): 0.15% on recurring buys, private payroll free, no code change. Borrow and earn stay 0.1% a year unless set to 0 in the deploy `.env`.
2. **No independent audit** (checklist item E). Both audit rounds are internal, AI-assisted reviews.
3. **No written legal review** of who may use SaveEZ (item F). Robinhood stock tokens are Reg S securities.
4. ~~Keeper chain-health skip not built~~ **Partly done 3 December** (item G): the keeper skips a run on a latest block older than 5 minutes (configurable 60 s to 30 min) or an unreadable block. Open: the status page is not read by the bot (a person watches it), and whether 5 minutes or 60 seconds is the threshold (owner or team choice).
5. **No re-test on a mainnet production build with a staging database** (item J).
6. **Risk acceptances not written down** (items L and M: Robinhood's and Paxos's admin powers; D-C-02 permanent keeper key; D-C-15 no sequencer feed).
7. **Keeper throughput** (item A): **partly done 3 December**: every 15 minutes on weekdays, paged runs of up to 100 transactions, a run lock and a daily cap. Open: alerts on the cap and skip logs, a load test with the expected plan count, and the value of `KEEPER_MAX_TX_PER_DAY`.

## Update of 3 December 2026

| Item | Status | Evidence |
|---|---|---|
| G: keeper chain-stall guard | **Done in code, partly closed.** Before the first page and every later one the keeper reads the latest block; older than `KEEPER_MAX_BLOCK_AGE_SECONDS` (default 300, kept within 60 to 1,800) or unreadable means nothing is sent, the cursors and failure book stay as they were, and the answer carries `skippedRun` (`chain-stalled` or `chain-unreadable`) plus a `keeper run skipped` log. A block ahead of the server clock counts as fresh (on 3 December the chain's clock ran about 83 s ahead of this PC). **Not done:** the bot does not read Robinhood's status page; the checklist asked for about 60 s (set `KEEPER_MAX_BLOCK_AGE_SECONDS=60` if wanted). On a chain that only makes blocks when there are transactions a quiet spell would read as a stall; on 3 December mainnet and testnet both made a block every few seconds. | `web/lib/server/keeper.ts` (`maxBlockAgeSeconds`, `chainHealth`, `readChainHealth`, `runPages`); `web/app/api/keeper/route.ts`; tests `web/lib/server/keeper-run.test.ts` ("G: ...", 5 tests) |
| A: keeper throughput | **Done in code, partly closed.** Cron `*/15 * * * 1-5` plus `0 0 * * 6` (Saturday 00:00 UTC, for Friday's last quarter hour) (Vercel Pro allows per-minute cron jobs and 800 s functions; the route sets `maxDuration = 300`). One call works in pages of at most 25 sends, re-reading a window whose step hit its cap and moving on otherwise, until every list has been read once; caps: 100 sends and 20 pages per call, `KEEPER_MAX_TX_PER_DAY` (default 500, 25 to 5,000) per UTC day, 3 attempts per owner per call, 240 s time budget, 30 s receipt timeout. The price-refusal back-off is now 2 hours (was 20 hours, which would have cost a daily plan its slot); failure back-off stays in days. Two calls never send together: a lock row `keeper-lock` in `keeper_state` (atomic INSERT, or an UPDATE that only takes over a lock older than 6 minutes; released with the run's own token; a lock error skips the run). The longest weekday gap between runs (15 minutes) is far under half the shortest plan interval (12 hours). Payroll: one `runSchedule` pays one payday for any missed slots, so under a 15-minute cron a stale weekend slot pressed early on Monday would have been a sixth payday a week; the bot now skips a daily schedule whose latest slot fell on a weekend (`scheduleDecision` "weekend-slot"), keeping five a week as the "Weekdays" label says (audit P-07), tested over three weeks of runs for four slot times. **Not done:** alerts on the logs, a load test with the expected plan count on staging, choosing `KEEPER_MAX_TX_PER_DAY`. | `web/vercel.json`; `web/lib/server/keeper.ts` (`runPages`, `advanceScan`, `needsScan`, `executeRun` counters and `capped`, `acquireLock`, `withLock`, `dailyTxLeft`); route as above; tests `web/lib/server/keeper-run.test.ts` (paging, page budget, time budget, page cap, per-call caps, daily cap, lock overlap, stale lock, database error) |
| Held amounts everywhere | **Done.** The Sell page's rule (`web/lib/sell.ts` `holdingOf`, `reservedBlock`, `lockReservedBlock`) and wording now also apply to: agent `prepare_lock` and `prepare_borrow` with `lockFreeStock` (they read the open orders, answer `chain_unavailable` if that read fails, and refuse above Available with `available` and `ordersToCancel`); `get_portfolio` (`inOpenOrders` and `available` per asset, `{ vault, wallet }`, null when the orders cannot be read); the chat's send of a stock from the wallet or the vault, the only way stock leaves for another person (gift boxes are funded in USDG only, which orders never hold, so the Gifts page needed no change); chat lock-and-borrow; Borrow's Lock tab (the button reads "More than is available" instead of quietly locking less; "$10 each" stays within each stock's Available); Take assets out with a loan open (the over-limit message quotes the smaller of the loan limit and Available). | `web/lib/server/agent/prepare.ts`, `tools.ts`; `web/lib/chat/buildCalls.ts`, `usePlan.ts`; `web/components/collateral-basket.tsx`; `web/app/(app)/borrow/page.tsx`; tests `web/lib/server/agent/held-amounts.test.ts`, `web/lib/chat/buildCalls.test.ts`; checked by hand on port 3200 against an anvil fork of testnet with a real open order (Lock tab disabled at $400 with 1.5 tNVDA held, cancel freed it, $400 then enabled; Take assets out quoted 0.5 tNVDA) |
| Stale docs and comments (section 8) | **Done.** See section 8. | |

Private payroll with Fairblock is **not** a blocker. Update 3 December 2026: Fairblock is live on Robinhood Chain mainnet (found in their app, not yet in their docs), so private payroll is switched on for mainnet builds only, pinned to Fairblock's contract (see `docs/FAIRBLOCK-PRIVATE-PAYROLL.md`, section 0a). It is off on the testnet. Do not advertise it as tested until your smoke test (section 0b there) has passed with a real 1 USDG payment. Fairblock's contract on Robinhood Chain is owned by a single key, which users are warned about.

---

## 1. What was checked today (read only)

| Check | Result | Evidence |
|---|---|---|
| `forge build` | Done: compiles | Solc 0.8.28, "Compiler run successful" |
| `forge test` (local unit tests) | Done: **281 passed, 0 failed, 2 skipped** (34 suites). The 2 skipped are the delta audit fork proofs, which only run on a fork | Run on 2026-12-02 |
| Fork tests: `$env:FOUNDRY_PROFILE="fork"; forge test` | Done: **39 passed, 0 failed** (6 suites: Provenance, Sell, Basket, DeltaFixes, DeployRobinhood, Sandwich) | Run on 2026-12-02. Forge loads `ROBINHOOD_RPC_URL` from `.env` by itself; this review did not read `.env`, so which RPC was used is not known. No "historical state" error happened. |
| Delta audit fork proofs: `--match-path "test/audit/delta/*Fork*"` with the fork profile | Done: **2 passed** (D-C-01, D-C-04) | Run on 2026-12-02 |
| Web unit tests: `cd web; npm test` | 1,114 tests: 1,088 passed, **26 failed**, on a working tree with uncommitted edits made by something other than this review (see section 9) | Run on 2026-12-02 |
| Fork runs wrote nothing under `deployments/` | Done | `git status --short` after the runs |
| **3 December re-run** on the working tree with this update | `forge build` compiles; `forge test` **281 passed, 0 failed, 2 skipped**; `cd web; npx tsc --noEmit` clean; `npx eslint .` **0 errors** (3 old warnings); `npm test` **1,418 passed, 0 failed**; `npm run build` succeeds (testnet build). Fork tests not re-run (no contract logic changed; `src/` edits are comments only) | Run on 2026-12-03 |
| **3 December keeper route smoke test** (local only: anvil fork of testnet, a throwaway key, no database, `KEEPER_MAX_BLOCK_AGE_SECONDS=60`) | A normal call answered `run: { pages: 1, stopped: "done" }` with the order scan; two calls at once: one ran, the other answered `skippedRun.reason: "another-run-in-progress"`; after the fork sat idle 76 s the call answered `skippedRun.reason: "chain-stalled"` and sent nothing. The Supabase lock row path was not exercised (no database) | Run on 2026-12-03 |
| Mainnet gas price | 0.02 gwei (`cast gas-price`, 2026-12-02) | Read only |
| Mainnet deployment record | As found on 2 December: not deployed. **Since 3 December: deployed**, see section 3 | `deployments/robinhood.json`, `broadcast/DeployRobinhood.s.sol/4663/run-latest.json` |

Not run by this review, on purpose: the deploy dry run (`forge script ... --account saveez-robinhood`) uses your keystore and is yours to run (step 3 below).

Working tree note: `git status --short` shows an untracked `broadcast/DeployRobinhoodTestnet.s.sol/46630/run-latest.recovery.lock` and, during this review, about 20 modified or new files under `web/` (for example `web/lib/sell.ts`, `web/lib/server/keeper.ts`, agent routes) that were changed by something other than this review. This review only wrote the three docs. `docs/LAUNCH.md` section 3 says `git status --short` must print nothing before you deploy. Finish, test and commit that work, and remove the lock file, first.

---

## 2. Decisions to make before deploying (cannot be changed later)

Update 3 December 2026: D1 to D5 and D7 are now fixed on chain by the deployment: SIP fee 15 bps, borrow and earn fees 10 bps a year, fee recipient `0xAd227730d507dEc3655bc490fc985Ee989d54D5a`, keeper `0x2D9781c85861A43767E3dbAECEDD22138d031bF6`, keeper slippage cap 100 bps, price age 93,600 s (26 hours), 21 assets. D6, D8 and D9 are still open.

| # | Decision | Status | What to decide | Evidence |
|---|---|---|---|---|
| D1 | Fees | **Decided 3 December 2026: option A** | `SIP_FEE_BPS=15` (0.15% on recurring buys and the every-payday share). Private (confidential) payroll is free: no confidential fee. One-time buys, sells, gifts and salary paid out stay free. `BORROW_FEE_BPS` and `EARN_FEE_BPS` stay at the defaults (10 each, 0.1% a year) unless the owner sets them to 0 in the deploy `.env` before deploying. No code change. | `docs/REVENUE-MODEL.md` section 5, option A; `script/DeployRobinhood.s.sol:273-279` |
| D2 | Fee recipient | **Owner decision** | A Safe or hardware wallet that can receive USDG, never an exchange address. Fixed forever. | `docs/MAINNET.md` step 1; audit D-C-13 |
| D3 | Keeper address | **Owner decision** | A new gas-only wallet, made before deploying. Fixed forever in SipRouter and SellRouter. | `docs/MAINNET.md` step 1; script refuses keeper = deployer or fee recipient (`script/DeployRobinhood.s.sol:301`, `:306-307`) |
| D4 | Keeper slippage cap | **Owner decision** | `KEEPER_MAX_SLIPPAGE_BPS`, 25 to 300, default 100 (1%). Lower is safer if the key leaks; higher means fewer refused keeper buys. | `script/DeployRobinhood.s.sol:160-162`; audit D-C-02 |
| D5 | Price age | **Owner decision** | `MAX_PRICE_AGE`, 10 minutes to 26 hours, default 26 hours (needed for frozen weekend feeds). | `script/DeployRobinhood.s.sol:154-158` |
| D6 | Accept the contract-level open items | **Owner decision** | Write down acceptance of: no sequencer feed (D-C-15), permanent keeper key (D-C-02), fail-closed `oraclePaused()` check, double multiplier in the SPCX/GOOGL/AAPL Morpho oracle (D-C-10), borrow fee skippable at Morpho (D-C-09). | `docs/SECURITY-AUDIT.md`, "Recommendations, before mainnet deployment" item 1 |
| D8 | Keeper daily send cap (can change later, a Vercel setting) | **Owner decision** | `KEEPER_MAX_TX_PER_DAY`, default 500, 25 to 5,000. Once reached, the keeper stops for the rest of the UTC day for everything: buys, paydays, order fills and gift refunds (people can still run their own). Size it for the expected plans and paydays; about 500 sends at today's gas is well under 0.01 ETH. | `web/lib/server/keeper.ts` `maxTxPerDay`; `docs/LAUNCH.md` 7.1 |
| D9 | Keeper chain-stall threshold and status page (can change later) | **Owner or team decision** | Keep the 5-minute default or set `KEEPER_MAX_BLOCK_AGE_SECONDS=60` (the checklist's "about 60 seconds"; lower means more skipped runs on a quiet chain). The bot does not read Robinhood's status page: decide who watches it and when the cron is switched off. | `web/lib/server/keeper.ts` `maxBlockAgeSeconds`; checklist G |
| D7 | Asset list | **Done** (fixed in the script) | 21 assets, 5 borrowable (NVDA, SPY, SPCX, GOOGL, AAPL). COIN was dropped on 3 Dec 2026 (owner decision) after the deploy dry run failed with `COIN: pool too thin in range` (about 704 USDG in range against the 1,000 USDG minimum); the depth check was not lowered. Adding one later needs a new deployment. | `script/DeployRobinhood.s.sol` `assetList()`; `docs/MAINNET.md` |

---

## 3. Deployment steps (owner runs every one)

Run by the owner on 3 December 2026. The evidence column names what is in the repo or on chain; the assistant that wrote this update only read files and made read-only calls.

| Step | What | Status | Evidence or command |
|---|---|---|---|
| 3.1 | Final commit, clean tree, all tests pass | **Partly done.** Tests passed on the 3 December re-run (section 1). The tree was not clean at the broadcast: the deploy-script edit that dropped COIN (`script/DeployRobinhood.s.sol`) and two helper scripts were committed afterwards, in `aa695e1` (13:43 local, after the 13:35 broadcast). What was deployed matches the repo: the creation code of all 14 deploy transactions equals the current `forge build` output byte for byte (checked 3 December) | `git show --stat aa695e1 -- script src`; `broadcast/DeployRobinhood.s.sol/4663/run-latest.json` against `out/` |
| 3.2 | Fresh deployer wallet in an encrypted keystore | **Done** (owner). Deployer `0x39Ce87Ac4b331c9BB2bD024399052E2DeA73A786` | `"deployer"` in `deployments/robinhood.json` |
| 3.3 | Fund the deployer with ETH on Robinhood Chain (Arbitrum bridge) | **Done** (owner). It paid the deployment gas | 14 transactions with status 1 in `broadcast/DeployRobinhood.s.sol/4663/run-latest.json` |
| 3.4 | Fee recipient chosen (D2) | **Done** (owner). `0xAd227730d507dEc3655bc490fc985Ee989d54D5a` | `"feeRecipient"` in the record; constructor argument of SipRouter and Payroll |
| 3.5 | Keeper wallet made before deploying (D3), funded with a little ETH | **Done** (owner). Keeper `0x2D9781c85861A43767E3dbAECEDD22138d031bF6`, not the deployer or the fee recipient; balance 0.001 ETH and nonce 0 on 3 December (the keeper wallet had sent no transaction yet). Top up towards the suggested 0.003 ETH | `cast balance 0x2D9781c85861A43767E3dbAECEDD22138d031bF6 --rpc-url https://rpc.mainnet.chain.robinhood.com --ether` |
| 3.6 | Root `.env` filled | **Done** (owner). Not read by any assistant; the resulting settings are visible on chain (3.12) | Template: `.env.example` |
| 3.7 | Load `.env` and set `CONFIRM_MAINNET` only in the deploying PowerShell window | **Done** (owner). The broadcast would have been refused without it (`script/DeployRobinhood.s.sol`) | The broadcast exists |
| 3.8 | Dry run on a trading day (sends nothing) | **Done** (owner), 3 December 2026 (a Thursday). Three dry-run files from 13:26 to 13:32 local, about 3 minutes before the broadcast. An earlier dry run stopped on `COIN: pool too thin in range` (D7), which is why COIN was dropped | `broadcast/DeployRobinhood.s.sol/4663/dry-run/`, `deployments/robinhood.dryrun.json`; D7 below |
| 3.9 | Provenance checks pass in the dry run | **Done** (owner's dry run and the broadcast both run every check before deploying anything) | The script refuses to deploy if any check fails; the broadcast completed |
| 3.10 | Real deployment | **Done** (owner only). 14 transactions, all status 1, blocks 128,827,482 to 128,827,810 (first block 08:06:39 UTC on 3 December 2026), 29,737,693 gas in total, about 0.0006 ETH | `broadcast/DeployRobinhood.s.sol/4663/run-latest.json`; first transaction `0x79cfd4dcfe18a7cbc1ceca6d194a280ae6c3663ee00a62ce57723477c5748b53` |
| 3.11 | Verify source | **Done on Sourcify** for all 15 contracts (exact match). **Blockscout: 7 of 15 show verified source** on 3 December: SipRouter, Payroll, VaultFactory, EmployeeVault implementation and ERC4626YieldAdapter (exact match, filled in automatically from the "Blockscout Bytecode Database"), ChainlinkPriceAdapter and UniswapV3SwapAdapter (partial match: flattened source with comments removed, submitted through Blockscout's website; same compiler settings, only the metadata hash differs). **Not yet on Blockscout:** SellRouter, GiftBox, PriceGuard and the five MorphoLendingAdapters. The `forge verify-contract --verifier blockscout` route is blocked by a Cloudflare challenge for scripts, and the website's flattened-source form answered error 504 twice for the NVDA MorphoLendingAdapter (the only one of these tried) | Owner: in a normal browser, use Blockscout's "Verify & publish" with "Solidity (Standard JSON input)", see `docs/MAINNET.md` step 5 |
| 3.12 | Check every contract has code and both `keeper()` calls print your keeper | **Done.** Re-checked read-only on 3 December: all 15 addresses have code; `keeper()` is `0x2D9781c85861A43767E3dbAECEDD22138d031bF6` in SipRouter and SellRouter; `keeperMaxSlippageBps()` is 100 in both; `sipFeeBps()` is 15 | `cast code` and `cast call ... "keeper()(address)"` (`docs/MAINNET.md` step 6) |
| 3.13 | Copy the record and regenerate ABIs | **Done.** `web/lib/deployments/robinhood.json` holds the same JSON as `deployments/robinhood.json` (compared key by key on 3 December) | Commit `aa695e1`; `python web/scripts/gen-abis.py` |
| 3.14 | Production build for mainnet | **Done**: https://saveez.app serves the mainnet build (section 4) | Vercel project `saveez` |
| 3.15 | Commit and tag the addresses | **Partly done**: committed in `aa695e1` on `main`. No `mainnet-v1` tag exists yet (owner: `git tag mainnet-v1 aa695e1`, then `git push origin mainnet-v1`) | `git tag --list` |
| 3.16 | Empty the deployer | **Not done** (owner). The deployer still held about 0.00115 ETH on 3 December. Real money, cannot be undone | `docs/LAUNCH.md` 3.2 |

Costs (gas is paid in ETH on Robinhood Chain):

- Deployment: about 32.6 million gas (dry run of 29 November 2026, `docs/MAINNET.md` step 1). Today's gas price is 0.02 gwei; 32.6 million gas at 0.02 gwei is about 0.00065 ETH, while `docs/MAINNET.md` says about 0.0013 ETH. The gap is not explained by this review. Fund 0.01 ETH, which covers both; **the dry run prints the real estimate**, trust that number.
- Keeper: start with about 0.003 ETH and watch it weekly.
- Your smoke test wallet: about 20 USDG and a little ETH.
- Off chain: Vercel Pro, domain, Supabase, RPC provider, Claude API (capped by `CHAT_DAILY_BUDGET_USD`), and the independent audit (usually the largest cost). See `docs/LAUNCH.md` 1.5.

---

## 4. Website, database and keeper on mainnet

| Item | Status | Evidence |
|---|---|---|
| Web build switched to mainnet with `NEXT_PUBLIC_NETWORK=robinhood` (Production only; unset means testnet, any other value stops the build) | **Done** (owner, 3 December 2026). https://saveez.app serves the mainnet build: its Markdown home page says `network: "Robinhood Chain (chain id 4663)"` | Vercel project `saveez`; `web/lib/network-config.ts` |
| Testnet site moved | **Done** (3 December 2026): the testnet build is at https://testnet.saveez.app (Vercel project `saveez-testnet`) | `npx vercel domains inspect saveez.app` lists `testnet.saveez.app` under `saveez-testnet` |
| Custom domain `saveez.app` (registered at Namecheap, DNS on Namecheap BasicDNS: A `@` and CNAME `www` to Vercel; `www.saveez.app` redirects 308 to the apex; HTTPS certificate issued) | **Done** (3 December 2026) | Vercel project `saveez`, Domains; `https://saveez.app` answers 200 |
| `NEXT_PUBLIC_SITE_URL` set (production build refuses without it) | **Done** for Production: `https://saveez.app`, with `SITE_DOMAIN=saveez.app` (3 December 2026). Sign-in messages must now name saveez.app, so sign-in works on saveez.app, not on saveez-sand.vercel.app | `docs/LAUNCH.md` 4.3; audit A-12 |
| Vercel Production env: `NEXT_PUBLIC_RPC_URL` (browser key), `ROBINHOOD_RPC_URL` and `KEEPER_RPC_URL` (server keys, `eth_simulateV1`), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET` (32+ characters), `SITE_DOMAIN`, `CRON_SECRET`, `KEEPER_PRIVATE_KEY`, chat key and `CHAT_*` budgets | **Not checked by this update** (owner set them for the live site; secrets are never read by an assistant) | `docs/LAUNCH.md` 4.3; template `web/.env.production.example` |
| Left unset in Production: `NEXT_PUBLIC_MARKETS_BUY`, `GEO_ALLOW_UNKNOWN`, `GEO_TEST_COUNTRY`, `NEXT_PUBLIC_DEV_ACCOUNT`, research flags | **Owner decision** (recommended: unset) | `docs/LAUNCH.md` 4.3 |
| Previews stay on testnet, no keeper key, no production database, behind Standard Protection | **Not checked by this update** (owner to confirm in Vercel) | `docs/LAUNCH.md` 4.3, 4.5 |
| Jurisdiction enforced on the mainnet build | **Done in code**: `JURISDICTION_ENFORCED = !IS_TESTNET`, so a `robinhood` build turns on the attestation, the country check and the send-time gate. Exits are never blocked | `web/lib/network.ts:41`; `web/lib/server/geo.ts` |
| Country check fails closed in production | **Done in code** (D-W-01). On Vercel nothing else is needed. Off Vercel, `GEO_COUNTRY_HEADER` and `TRUSTED_IP_HEADER` are both required or transaction routes answer 503 `geo_not_configured` | `web/lib/server/geo.ts`, `web/lib/server/edge-config.ts` |
| Live check of `/api/geo` (451 for a blocked country, 503 off Vercel without headers) | **Not done** (team, item J) | `docs/SECURITY-CHECKLIST.md` J |
| Supabase on mainnet: project created, latest `supabase/schema.sql` applied (incl. `spend_add`, `profiles.session_version`, `keeper_state`), RLS on, no public policies | **Done** (owner): mainnet database `saveez-mainnet`. RLS and the absence of public policies were not re-checked by this update | `docs/LAUNCH.md` 6.1 to 6.5 |
| Keeper key in Vercel (Production only), cron listed, first run checked | **Not checked by this update.** On 3 December the keeper wallet had sent no transaction yet (nonce 0), so no keeper run has been confirmed on chain | `docs/LAUNCH.md` 7.2, 7.3. Cron: `/api/keeper` every 15 minutes on weekdays, `*/15 * * * 1-5`, plus `/api/keeper?run=saturday` at `0 0 * * 6` (`web/vercel.json`). Optional: `KEEPER_MAX_BLOCK_AGE_SECONDS`, `KEEPER_MAX_TX_PER_DAY` |
| Keeper is the same address in SipRouter and SellRouter | **Done in the script**, check after deploy | `docs/MAINNET.md` step 6 |
| Chat spend limit in the Claude Console | **Not checked by this update** (owner) | Checklist "Owner steps before deploying" |
| Go-live smoke test with tiny real amounts | **Not done** (owner). Real money. Not recorded on 3 December; the keeper wallet had sent nothing yet (nonce 0) | `docs/LAUNCH.md` section 8 |
| Monitoring and alerts (keeper caps, keeper ETH, registry pause and blocklist, USDG freezes, `oraclePaused()`, fee wallet) | **Not done** (team and owner) | `docs/LAUNCH.md` 9.1; checklist items H, L, M |

---

## 5. Open security items (from `docs/SECURITY-CHECKLIST.md` and `docs/SECURITY-AUDIT.md`)

| Item | What | Owner | Status today | Evidence |
|---|---|---|---|---|
| A | Keeper throughput | Team | **Partly done (3 Dec).** Every 15 minutes on weekdays, paged runs (25 per page, 100 per call), daily cap, run lock, time budget, with tests. Open: alerts, load test, the daily cap value | `web/vercel.json`; `web/lib/server/keeper.ts`; `web/lib/server/keeper-run.test.ts`; `docs/MAINNET.md` "Keeper schedule and limits"; `docs/LAUNCH.md` 7.1 |
| B | Uncapped portfolio reads (I-03, D-C-12) | Team | **Partly done.** `web/lib/usePortfolio.ts:11` uses `web/lib/pay-runs.ts`, which reads run ids in pages (`runIdsCount`, `runIdsPage`, oldest first) up to `MAX_RUN_SCAN` = 20,000, keeping the oldest and newest halves past that; one-call `runIdsOf` is only a fallback for a Payroll without paged views. The checklist item is now reworded to this design (3 Dec); the load check (a wallet with thousands of runs) has not been run. Team to run it and close | `web/lib/pay-runs.ts:16-18`, `:183`, `:195`, `:204` |
| D | Dependency audit (W-17) | Team | **Not done.** Still `wagmi ^2.19.5` | `web/package.json` |
| E | Independent audit | Auditor, hired by owner | **Not done.** The scope in checklist E now names SellRouter (fixed 3 Dec) | `docs/SECURITY-CHECKLIST.md` E |
| F | Legal review of jurisdiction, attestation, terms, `GEO_ALLOW_UNKNOWN` | Lawyer | **Not done** | `docs/LEGAL-REVIEW-PACK.md` exists as input |
| G | No sequencer feed: keeper must skip when the latest block is over about 60 s old or the status page shows trouble | Team | **Partly done (3 Dec).** Block-age skip built with tests: default 5 minutes, settable down to 60 s with `KEEPER_MAX_BLOCK_AGE_SECONDS`; an unreadable block also skips. Not done: the bot does not read the status page | `web/lib/server/keeper.ts` `chainHealth`, `readChainHealth`, `runPages`; `web/lib/server/keeper-run.test.ts` |
| H | Permanent keeper key | Team and owner | **Partly done**: script refuses keeper = deployer or fee recipient; cap `KEEPER_MAX_SLIPPAGE_BPS`. Not done: alerts, a named owner for the leak playbook, a ready notice | `docs/MAINNET.md` "If the keeper key leaks" |
| I | Markets "buy at best price" prerequisites (KyberSwap source unverified, D-W-09) | Team, auditor to confirm | **Not done.** Keep `NEXT_PUBLIC_MARKETS_BUY` unset at launch (not a launch blocker if it stays off) | `docs/LAUNCH.md` 9.4 |
| J | Re-test on a mainnet production build with a staging database | Team | **Not done** | Checklist J |
| K | Small items: W-12, W-18, W-19 (RPC chain-id check), A-08, A-12 to A-16 | Team | **Not done** (open or partly fixed in the audit table) | `docs/SECURITY-AUDIT.md` lines 198 to 210 |
| L | Robinhood's powers over the stock tokens (block, pause, burn, upgrade all 205) | Team discloses, lawyer reviews, owner accepts | **Not done** (no written acceptance, no alerts) | Checklist L |
| M | Paxos's powers over USDG (freeze, pause, upgrade) | Same | **Not done** | Checklist M |
| O | Bug bounty | Team, budget from owner | **Not done** | Checklist O |
| Q | Market holiday table ends in 2027 | Team | Not a launch blocker; due before 1 January 2028 | Checklist Q |
| D-C-10 | Double multiplier in SPCX/GOOGL/AAPL market oracle | Team | **Done in app** (checklist N; `web/lib/health-margin.ts`, used by the agent loan reader `web/lib/server/agent/chain.ts` `adapterLoanView`). The audit text now matches (3 Dec). Re-check the gap before deploying and quarterly | Checklist "Closed in the final pass"; `docs/SECURITY-AUDIT.md` D-C-10 row |

---

## 6. What has only been tested on testnet or on forks

Update 3 December 2026: the contracts are deployed on mainnet, but apart from the deployment itself no use of them on mainnet is recorded here yet. The owner's smoke test (section 4) closes most of the gaps below.

| Area | Tested where | Gap |
|---|---|---|
| Deploy script with every provenance check | Mainnet **fork** (passes today) | Never run against the live chain with your keystore (your dry run) |
| Real Uniswap v3 pools, real Chainlink feeds, real Robinhood tokens, real Morpho markets, Steakhouse vault | Mainnet **fork** (buys of all 21 assets, borrow and repay on the 5 markets, 30-day earn, sells, sandwich matrix) | Fork tests give stale weekend feeds a fresh timestamp; live trading-day behaviour and real keeper timing are untested |
| Web app against real contracts | **Testnet** 46630 uses SaveEZ's own test tokens, settable test feeds, a test exchange (not Uniswap) and fixture Morpho. The repo also documents click-testing on a local anvil fork of mainnet (`CLAUDE.md`, "Local fork") | No record found in this review of a full app run against a mainnet fork with the current code; never against live mainnet |
| Keeper bot | Unit tests (`web/lib/server/keeper.test.ts`, `keeper-run.test.ts`, `web/lib/audit/keeper-starvation.test.ts`); fork tests drive keeper-style calls directly | The route itself (paging, lock row in Supabase, stall guard) has not run against a live database or chain; never on mainnet. Run it once on testnet with a staging database (item J) |
| Blockscout verification flags | Tried on 3 December: `forge verify-contract --verifier blockscout` is blocked by a Cloudflare challenge for scripts. Sourcify has all 15; Blockscout shows 7 of 15 (section 3.11) | Owner uploads Standard JSON input in a browser (`docs/MAINNET.md` step 5) |
| Markets aggregator buy | Fixtures and simulation | Off; needs item I and one small real buy |
| Private pay (Fairblock) | An earlier test network; unit tests for the payday tracker, chain gating, jurisdiction rule and CSP; a read-only check of Fairblock's mainnet contract (`web/scripts/fairblock-check.mjs`) | On for mainnet builds only (contract `0xe76F...F4E0` on 4663; not on testnet). Never run end to end on Robinhood Chain: the owner's 1 USDG smoke test (`docs/FAIRBLOCK-PRIVATE-PAYROLL.md` section 0b) comes first. Fairblock's owner there is a single key (EOA) |

---

## 7. Real-money risks to accept in writing

- **No owner, no pause, no upgrade.** A contract bug means a new deployment and every user moving by hand. There is no on-chain deposit cap; invite-only and small amounts are your job (`docs/LAUNCH.md` 9.5).
- **Fixed forever:** fees, fee recipient, keeper address, keeper slippage cap, asset list, pools, price age.
- **Keeper key leak:** per due buy, a loss up to the keeper cap plus pool fee plus oracle-to-pool gap, for everyone who left the keeper on, until they switch it off (`docs/MAINNET.md`).
- **Issuer powers:** Robinhood can block, pause, burn and upgrade the stock tokens, even inside vaults. Paxos can freeze or pause USDG.
- **Frozen weekend prices and no sequencer feed:** buys wait for fresh prices; after an outage, a price up to 26 hours old can look fresh.
- **Thin borrow markets:** the five Morpho markets were 88 to 90% borrowed; big loans fail. Liquidations are Morpho's, not SaveEZ's.
- **Steakhouse vault curator** can change allocations and fees within Vault V2 limits.
- **Jurisdiction controls are safeguards, not proof** (VPNs, direct contract calls).

---

## 8. Doc inconsistencies found (fix before launch, no code change)

**All fixed on 3 December 2026**: `docs/MAINNET.md` line 5 (testnet described), `docs/LAUNCH.md` section 8 step 7 (now sells, then withdraws) and 9.3 step 7 (keeper cap since D-C-02), checklist items B and E, the audit's D-C-10, D-C-12, D-C-15 and I-03 rows and its "App follow-ups" note, `src/Payroll.sol` comments (lines 16 and 41: stock and ETF tokens; 15 = 0.15% default, at most 20 = 0.2%). Also: `web/lib/server/agent/skills.ts` and `steps.ts` ("keep them there" replaced by the held-amount rule), `docs/AGENTS-API.md` (`ordersLeftUnableToFill` removed; `available`, `ordersToCancel`, `reservedForThisOrder`, `get_portfolio` fields documented), `docs/SECURITY-IN-PLAIN-WORDS.md`, `docs/design/REDESIGN-REPORT.md`, `docs/design/FINISH-LAYER.md` (the removed focus halo), the keeper schedule in `docs/LAUNCH.md`, `docs/LEGAL-REVIEW-PACK.md`, `docs/POINTS-PROGRAM.md`, the app's payday and sell-keeper notes, and the docs site (fees: 15 bps recurring, 10 bps a year borrow, 10 bps a year earn from interest only; one-time buys, selling, gifts, withdrawals and salary free; keeper schedule; testnet; selling no longer "not built"), rebuilt with `node docs-site/build.mjs`. The list below is kept as found on 2 December.


- `docs/MAINNET.md` line 5 says there is no hosted test network for SaveEZ. There is now one on Robinhood Chain testnet 46630 (`docs/TESTNET.md`, `deployments/robinhood-testnet.json`).
- `docs/LAUNCH.md` section 8 step 7 says "There is no sell route yet". SellRouter exists and is deployed on testnet.
- `docs/LAUNCH.md` 9.3 step 7 says a leaked keeper key brings back sandwich risk "within each plan's slippage limit (audit M-01)". Since D-C-02 a keeper-run buy is capped at `keeperMaxSlippageBps`.
- `docs/SECURITY-CHECKLIST.md` item B still says open, but paged reads are in `web/lib/pay-runs.ts`. Item E's audit scope omits SellRouter.
- `docs/SECURITY-AUDIT.md` D-C-10 says the app health margin is "not done yet"; checklist N says it is done.
- `src/Payroll.sol:41` comment says "(25 = 0.25%)"; `src/Payroll.sol:17` mentions BTC and ETH tokens. Comments only.

---

## 9. Web unit tests

**Update 3 December 2026:** `cd web; npm test` on the working tree: **1,418 tests, 1,418 passed, 0 failed**. The half-finished edit described below was finished before this update. The working tree is still not committed; commit it before deploying (section 3.1).

As found on 2 December: `cd web; npm test`: **1,114 tests, 1,088 passed, 26 failed** (Node 24.11.1, 166 s).

Important: this ran on the **working tree**, not on commit `58f9b6e`. At the time about 20 files under `web/` had uncommitted changes made by something other than this review. The failures are whole test files that could not load, for example:

```
file:///C:/SaveEz/web/lib/chat/buildCalls.ts:54
SyntaxError: The requested module '../sell.ts' does not provide an export named 'ordersLeftShort'
```

So the cause is the half-finished edit in `web/lib/sell.ts` and its callers, not the committed code. This result is **not a pass**. Re-run `cd C:\SaveEz\web; npm test` after that work is finished and committed; it must show 0 failed before you deploy. The test run also warned that the checked-in BEA release dates end on 2026-12-23 (`events.ts`).

---

## 10. Go criteria (all must be true)

1. D1 to D6 decided and written in this file.
2. Independent audit done (SellRouter in scope), findings fixed or accepted, and any contract change re-tested (`forge test` and the fork profile).
3. Lawyer's written review (item F), and written acceptance of items L and M.
4. Items G and J done (G is built; decide on the status-page check and the threshold); item A sized for the expected number of plans (built; load test and `KEEPER_MAX_TX_PER_DAY` still to do).
5. Clean tree on the final commit; your dry run passes on a trading day.
6. Then, and only then, you run the real deployment yourself (section 3), followed by `docs/LAUNCH.md` sections 3.1 to 8, invite only, small amounts.

Update 3 December 2026: the deployment (point 6) happened before points 2 to 4 were met. These criteria now read as the list to close while the product is live; until they are closed, keep it invite only with small amounts.
