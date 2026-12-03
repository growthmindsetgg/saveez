# SaveEZ security audit report

Reviews: a first round on 29 November 2026, and a second round (the delta audit) on 29 and 30 November 2026. Reviewed by: the SaveEZ team as an internal review with AI assistance (Claude). **This is not an independent third-party audit** and it does not replace one. We recommend an independent audit and a public bug bounty before SaveEZ accepts real deposits.

This is the master report. It brings together five area reports, which hold the full detail, evidence and tests for every finding:

- First round, smart contracts: [docs/audit/CONTRACTS.md](audit/CONTRACTS.md) (including its "Robinhood Chain migration" note)
- First round, web app and API: [docs/audit/WEB.md](audit/WEB.md)
- First round, agent API and market aggregator: [docs/audit/AGENTS-AND-MARKETS.md](audit/AGENTS-AND-MARKETS.md)
- Second round, contracts: [docs/audit/DELTA-CONTRACTS.md](audit/DELTA-CONTRACTS.md)
- Second round, web app, agents and markets: [docs/audit/DELTA-WEB.md](audit/DELTA-WEB.md)

A plain-language version for founders, users and partners is in [docs/SECURITY-IN-PLAIN-WORDS.md](SECURITY-IN-PLAIN-WORDS.md). The open items, with an owner each, are in [docs/SECURITY-CHECKLIST.md](SECURITY-CHECKLIST.md). The accessibility and performance review ([docs/audit/UX-A11Y-PERF.md](audit/UX-A11Y-PERF.md)) is not a security review and is not counted here.

**Network.** The first round was done while SaveEZ targeted Base. The same day, SaveEZ moved to Robinhood Chain mainnet (chain id 4663), with USDG as its cash token and 22 Robinhood stock and ETF tokens as vault assets. First-round findings keep their original wording (for example "USDC"); on Robinhood Chain read USDG. The second round reviewed the Robinhood Chain code itself. SaveEZ is not deployed yet.

**Asset list change (3 Dec 2026).** Both rounds reviewed a list of 22 vault assets, and the findings below keep that number; the limits and recommendations use the current count. On 3 Dec 2026 COIN was removed because the deploy dry run stopped with `COIN: pool too thin in range` (about 704 USDG of in-range depth against the script's 1,000 USDG minimum); the check was not lowered. The deploy script now lists 21 assets (5 borrowable, 16 invest only), and COIN is tier `buy-once`.

---

## Fix status

> **This section is updated by hand as fixes land.** The per-finding status is in the Status column of the [first-round findings table](#findings-table-first-round), the [second-round findings table](#second-round-findings) and in each key finding. When a finding changes status, update it in those places and in the counts below, and add a line to the change log.

**Last updated:** 30 November 2026, from the "Fix status" sections of the five area reports and a check of the current code.

Status values used in this report:

| Status | Meaning |
|---|---|
| Fixed | The fix is in the source code and the matching proof-of-concept test now asserts the safe behaviour (a regression test). Update 3 December 2026: the contracts with these fixes are deployed on Robinhood Chain mainnet (commit `aa695e1`) and the website runs the mainnet build; a live run of each fix on mainnet is not recorded yet. |
| Partly fixed | Part of the problem is fixed in code; the rest is still open, as the one-line note says. |
| Accepted | The team decided not to change the code, and wrote down why. |
| Open | Not fixed and not accepted. |

Three second-round statuses use other words in DELTA-CONTRACTS.md. They are counted here as: D-C-02 "Fixed (bounded)" as **Partly fixed** (the damage is capped, the key still cannot be replaced); D-C-10 "Documented, decision taken" as **Accepted**; D-C-15 "Documented" (gap unchanged) as **Open**.

Counts by status, both rounds together (54 first-round findings plus 27 second-round findings, 81 raised):

| Severity | Total | Fixed | Partly fixed | Accepted | Open |
|---|---|---|---|---|---|
| Critical | 0 | 0 | 0 | 0 | 0 |
| High | 2 | 2 | 0 | 0 | 0 |
| Medium | 10 | 9 | 1 | 0 | 0 |
| Low | 34 | 30 | 3 | 1 | 0 |
| Informational | 35 | 13 | 4 | 10 | 8 |
| **Total** | **81** | **54** | **8** | **11** | **8** |

By round and area:

| Round and area | Total | Fixed | Partly fixed | Accepted | Open |
|---|---|---|---|---|---|
| First round: smart contracts | 19 | 10 | 2 | 7 | 0 |
| First round: web app and API | 19 | 14 | 1 | 1 | 3 |
| First round: agent API and market aggregator | 16 | 10 | 3 | 0 | 3 |
| Second round: contracts | 15 | 10 | 1 | 3 | 1 |
| Second round: web app, agents and markets | 12 | 10 | 1 | 0 | 1 |
| **Total** | **81** | **54** | **8** | **11** | **8** |

81 is the number of findings raised, not of distinct problems. Five second-round findings overlap the first round: D-C-09 is the same issue as I-01 (both accepted), D-C-15 restates the sequencer half of L-06, D-C-11 is a residual of L-03, D-W-06 is a residual of A-06, and D-W-05 is the partner-fee gap A-02 already described.

What "fixed" does not cover:

- **Owner steps.** Several web fixes fail closed until the owner applies the new parts of `supabase/schema.sql` (`spend_add`, `profiles.session_version`, `keeper_state`), sets `SESSION_SECRET`, and (off Vercel) sets `GEO_COUNTRY_HEADER` and `TRUSTED_IP_HEADER` (see [docs/LAUNCH.md](LAUNCH.md)).
- **Rebuilds and live checks.** The contract fixes are proven by unit and fork tests (191 local tests and 30 fork tests at the last run). The web and agent fixes pass `npm test` (about 860 tests; the count is still moving while web work finishes), but the production build used for the live checks predates them and was not rebuilt, and nothing was run against a live database.
- **App follow-ups.** The app changes the second-round fixes needed are now in place (update of 3 December 2026): the keeper runs a plan only while `planView.due` is true (`web/lib/server/keeper.ts` `planDecision`, D-C-03), the app shows the SPCX, GOOGL and AAPL health factor and liquidation limit divided by `uiMultiplier()` (`web/lib/health-margin.ts`, D-C-10, checklist N), and portfolio reads use the paged views in bounded windows (`web/lib/pay-runs.ts`, D-C-12; checklist item B still needs its load check). The keeper also skips runs on a stale latest block (D-C-15, checklist G, partly).
- **New risks.** The Robinhood Chain risks are not findings with IDs and are not counted here.

Change log:

| Date | Change |
|---|---|
| 29 Nov 2026 | Report written. All 54 findings set to "Fix in progress". |
| 29 Nov 2026 | Fixes from the three area reports recorded: 34 fixed, 4 partly fixed, 8 accepted, 8 open. Status values changed to Fixed, Partly fixed, Accepted and Open. Added "Moving to Robinhood Chain". |
| 30 Nov 2026 | Second round (delta) audit added: 27 findings (3 Medium, 13 Low, 11 Informational), of which 20 fixed, 2 partly fixed, 3 accepted and 2 open. First-round rows updated where a second-round fix changed them: I-03 Open to Partly fixed (paged views, D-C-12), A-14 Open to Partly fixed (capped upstream bodies, D-W-08); new wording, same status, for L-06 (GiftBox now uses PriceGuard), A-02 (zero-fee Velora builds), A-06 (fails closed off Vercel), W-14 (stricter browser guard) and W-16. Added the end-to-end fork proof. |

---

## Executive summary

**What was audited.** The SaveEZ smart contracts (Payroll, EmployeeVault, VaultFactory, SipRouter, PriceGuard, GiftBox, the adapters and the mainnet deploy script), the Next.js web app and its API routes, and the agent-facing surface (agent REST API, MCP, A2A, discovery documents) together with the tokenized-stock market aggregator and its buy route. The first round reviewed the code as written for Base. The second round reviewed the code that actually ships on Robinhood Chain.

**When and by whom.** 29 and 30 November 2026, as internal reviews by the SaveEZ team with AI assistance. The second-round reviewers formed their findings before reading the first-round reports. Neither round is an independent third-party audit.

**Overall verdict.** In 81 findings across both rounds, none let anyone take money out of another person's vault, sign in as another wallet, change a fee or read another wallet's private account data, and no admin path to vault funds was found. The core rules (one ownerless vault per person, no admin keys over funds, fixed and capped fees, agents return only unsigned transactions) held under every test. Every High and Medium finding is fixed in code except one Medium that is bounded rather than removed: the keeper key is fixed forever, so a leaked key can still make keeper-run buys worse, but now by at most the keeper slippage cap (1% by default, after the pool fee) per due buy. The fixes were proven on a local fork of Robinhood Chain, including an end-to-end run from the real deploy script to an agent-built plan, four keeper buys, the plan ending by itself and a withdrawal.

What remains open: the KyberSwap router's source on Robinhood Chain is unverified (so "buy at best price" stays off), there is no sequencer uptime feed, the keeper key cannot be replaced without a redeploy, Robinhood can pause, block or burn its stock tokens, Paxos can freeze or pause USDG, the custom Morpho oracle on three markets counts the dividend multiplier twice, and the jurisdiction controls need a legal review. An independent audit and a bug bounty are still needed before real deposits.

Findings by round, area and severity (at the time of each review):

| Round and area | Critical | High | Medium | Low | Informational | Total |
|---|---|---|---|---|---|---|
| First round: smart contracts | 0 | 0 | 1 | 8 | 10 | 19 |
| First round: web app and API | 0 | 1 | 3 | 6 | 9 | 19 |
| First round: agent API and market aggregator | 0 | 1 | 3 | 7 | 5 | 16 |
| Second round: contracts | 0 | 0 | 2 | 7 | 6 | 15 |
| Second round: web app, agents and markets | 0 | 0 | 1 | 6 | 5 | 12 |
| **Total** | **0** | **2** | **10** | **34** | **35** | **81** |

---

## Scope and method

This section describes the first round. The second round has its own [scope and method](#second-round-scope-and-method).

### In scope

| Area | What was reviewed |
|---|---|
| Smart contracts | `src/Payroll.sol`, `src/EmployeeVault.sol`, `src/VaultFactory.sol`, `src/SipRouter.sol`, `src/GiftBox.sol`, `src/adapters/*`, `src/interfaces/*` and the mainnet deploy script. After the move: `src/PriceGuard.sol`, `src/libraries/FeePush.sol`, `src/adapters/UniswapV3SwapAdapter.sol` and `script/DeployRobinhood.s.sol` (see the migration note in CONTRACTS.md). |
| Web app and API | The Next.js 16 app in `web/`: sign-in and sessions, account routes, chat assistant, research, gifts, keeper (trigger bot), people search, client-side transaction code, security headers and dependencies. |
| Agent surface and aggregator | `web/lib/server/agent/**`, `web/lib/server/aggregator/**`, `/mcp`, `/a2a`, `/api/agent/**`, `/api/markets/**` (including the buy route), `/.well-known/**`, `/md/**`, `llms*.txt`, `openapi.json`, robots and sitemap, and the agent and markets components. |

### Method

- **Static review.** Every external and public contract function was mapped (who can call it, what money moves, which rules must hold) and checked against the product rules in `CLAUDE.md`. Every in-scope web and agent route and library was read in full.
- **Proof-of-concept tests.** 36 tests that each passed because the weakness was present: 7 Foundry tests for the contracts, 13 Node tests for the web app and 16 for the agent surface and aggregator. They now assert the fixed behaviour (see the [appendix](#appendix-how-to-run-the-regression-tests)).
- **Live checks.** A read-only fork simulation measured the M-01 sandwich attack on real pools, and the web and agent reviews sent requests to a local production build. Both ran on the earlier Base setup.
- **Dependency audit.** `npm audit --omit=dev` and a search of the production bundle for vulnerable packages and secrets.

### Evidence, and which network it comes from

| Tier | What | Network |
|---|---|---|
| Measured during the first round | The M-01 profit figures (24.75 and 290.28 per 10,000 buy), the "422 tokens without a reference price" count in A-01, the curl checks of headers, origin and cron secrets, the 40 prepared transactions in A-04 | Base (earlier setup). These numbers do not describe Robinhood Chain. |
| Measured during the second round | Read-only `cast` and `eth_call` probes of the custom Morpho oracle, `oraclePaused()`, `uiMultiplier()`, the token beacon slots, the feed owners, QuoterV2 quotes and `tokenPaused()`; about 90 requests to a local production build; live Velora zero-fee quotes | Robinhood Chain (read only, nothing sent) |
| Re-proven after the fixes | `forge test` 191 passed; fork tests 30 passed (deploy and use, provenance, sandwich matrix, the delta fixes); the end-to-end fork run; `npm test` about 860 passed | Robinhood Chain (local fork, nothing sent) and offline unit tests |
| Not re-verified | The web and agent live checks against a build that contains the fixes; the source code of the KyberSwap router on Robinhood Chain; the live database (row level security was checked from the schema file only) | None |

### Not covered

- **Load and denial-of-service testing** under real traffic.
- **Formal verification** of the contracts.
- **Third-party protocols' own code**: Morpho Blue and its oracles, the Steakhouse USDG vault (Morpho Vault V2), Uniswap v3, Chainlink feeds, Paxos USDG, the Robinhood stock tokens and their registry, the KyberSwap and Velora (ParaSwap) routers, HoodScan, Fairblock and TradingView.
- **Live testing limits:** the web and agent checks ran with **no account database**, so database routes, rate limiting through the database and the live chat loop were not exercised end to end; the markets buy route was switched off, so every buy-path result is from unit-level tests. A re-test with a staging database on a Robinhood Chain build is recommended.

---

## Severity definitions

Each finding is rated on likelihood (how easy and how probable) and impact (what is lost and by whom). The area reports give both for each finding.

| Severity | Meaning |
|---|---|
| Critical | Direct loss or permanent freezing of user funds, or takeover of accounts, that an outsider can carry out easily. |
| High | Real money can be lost (by users or by the company) with little effort, or a serious loss is likely once a feature that is already built is switched on. |
| Medium | Loss or harm that needs specific conditions (large amounts, a compromised third party or key, a particular setup), or a reliable way to disrupt service for everyone. |
| Low | Limited loss, unusual conditions, fee revenue only, or hygiene issues that could become worse after a future change. |
| Informational | No direct risk today. Good-practice improvements, documentation mismatches and defence in depth. |

---

## Findings table, first round

Contract finding IDs (M-, L-, I-) are kept exactly as in `CONTRACTS.md`; web findings start with W- and agent and market findings with A-. Links go to the detailed section in the area report. Contract Informational items are a list in their report, so they link to its "Informational" section. Where a second-round fix changed a row, the row says so.

| ID | Area | Title | Severity | Status | Fix, in one line | Details |
|---|---|---|---|---|---|---|
| W-03 | Web/API | No overall spending ceiling on the chat model (known checklist item C) | High | Fixed | Every model call is reserved first against daily budgets for the site, the wallet and the visitor address (fail closed in production); fewer, smaller calls; 40 sign-ins a day per address. | [WEB.md](audit/WEB.md#w-03-no-overall-spending-ceiling-on-the-chat-model-known-item-c-confirmed-and-quantified) |
| A-01 | Agents/markets | No price-sanity guard when the reference price is missing or older than 5 days (markets buy; latent while the route is off) | High | Fixed | A buy is refused without a reference from the token's pinned Chainlink feed, more than 2% above or 5% below it, or above 5,000 USDG while the market is closed or the price is not live (D-W-07: "live" now means updated within 2 hours). | [AGENTS-AND-MARKETS.md](audit/AGENTS-AND-MARKETS.md#a-01-no-price-sanity-guard-when-the-reference-price-is-missing-or-older-than-5-days-markets-buy) |
| M-01 | Contracts | Anyone who triggers a recurring buy can sandwich it in the same transaction | Medium | Fixed | Only the person, the keeper (unless switched off) or an approved executor can run a plan; re-proven on the Robinhood Chain pools. A leaked keeper key is the residual, bounded by the keeper slippage cap (D-C-02). | [CONTRACTS.md](audit/CONTRACTS.md#m-01-anyone-who-triggers-a-recurring-buy-can-sandwich-it-in-the-same-transaction) |
| W-01 | Web/API | "N buys, then it stops" is not enforced: plans share one USDC allowance | Medium | Fixed | SipRouter v2 stores a buy count per plan (1 to 520) and ends the plan at zero; the app approves exactly what the plans still need. | [WEB.md](audit/WEB.md#w-01-n-buys-then-it-stops-is-not-enforced-plans-share-one-usdc-allowance) |
| W-02 | Web/API | Anyone can starve the trigger bot (keeper) on every run | Medium | Fixed | Fair rotation with caps per step and per owner, failed simulations kept out of the send budget, back-off, dust skipped, paged reads with a stored cursor. Throughput (25 sends a run) is tracked separately as checklist item A. | [WEB.md](audit/WEB.md#w-02-anyone-can-starve-the-trigger-bot-keeper-on-every-run) |
| W-06 | Web/API | TradingView script runs with full page and wallet access on the Invest page | Medium | Fixed | Charts are TradingView's own page in a sandboxed cross-site frame; the security policy allows no TradingView script. | [WEB.md](audit/WEB.md#w-06-tradingview-script-runs-with-full-page-and-wallet-access-on-the-invest-page) |
| A-02 | Agents/markets | Router calldata checks leave executor, src receivers, permit, flags and ParaSwap fee fields unchecked; simulation is advisory | Medium | Fixed | Every security field is pinned to values from recorded Robinhood Chain builds, simulation is required, and the browser checks the exact amount and the pinned router function. Velora builds now carry no partner fee (D-W-05). The KyberSwap router source is still unverified (D-W-09). | [AGENTS-AND-MARKETS.md](audit/AGENTS-AND-MARKETS.md#a-02-router-calldata-checks-leave-executor-src-receivers-permit-flags-and-paraswap-fee-fields-unconstrained-simulation-is-advisory) |
| A-03 | Agents/markets | The buy allowlist, decimals and NAV feed come from a live issuer API (on Base) | Medium | Fixed | The buy allowlist, decimals and feeds are pinned in `robinhood-tokens.json` (a checked copy of `docs/robinhood-assets.json`); the live Robinhood registry only adds compare-only rows and look-alikes are dropped. | [AGENTS-AND-MARKETS.md](audit/AGENTS-AND-MARKETS.md#a-03-the-buy-allowlist-decimals-and-nav-feed-come-from-the-live-coinbase-api) |
| A-04 | Agents/markets | MCP batches multiply rate limits by 20; documented limits do not match the code | Medium | Fixed | Every MCP message and every `prepare_*` call counts against one shared limit; batches of at most 5; caller-chosen sizes snap to a fixed ladder; published numbers corrected. | [AGENTS-AND-MARKETS.md](audit/AGENTS-AND-MARKETS.md#a-04-mcp-batches-multiply-rate-limits-by-20-documented-limits-do-not-match-the-code) |
| L-01 | Contracts | Earn fee can be skipped by withdrawing the yield-vault shares | Low | Fixed | `withdraw` refuses the yield-vault share token; `stopEarning` is the only way out. | [CONTRACTS.md](audit/CONTRACTS.md#l-01-earn-fee-can-be-skipped-by-withdrawing-the-yield-vault-shares) |
| L-02 | Contracts | Blacklisted fee recipient blocks repay, stopEarning and every recurring buy, permanently | Low | Fixed | Fee transfers never revert (`FeePush`); a failed fee is kept aside for `claimFees()`. | [CONTRACTS.md](audit/CONTRACTS.md#l-02-blacklisted-fee-recipient-blocks-repay-stopearning-and-every-recurring-buy-permanently) |
| L-03 | Contracts | Editing a recurring plan resets its slot, so a second buy can run at once | Low | Fixed | An edit keeps the next due time and is pushed at least one interval past the last buy; since D-C-11 this also applies after a cancel or an ended plan. | [CONTRACTS.md](audit/CONTRACTS.md#l-03-editing-a-recurring-plan-resets-its-slot-so-a-second-buy-can-run-at-once) |
| L-04 | Contracts | Missed schedule paydays pile up and can sweep the employer's next deposit | Low | Fixed | Policy: skip. A run pays one payday and moves to the next future slot. | [CONTRACTS.md](audit/CONTRACTS.md#l-04-missed-schedule-paydays-pile-up-and-can-sweep-the-employers-next-deposit) |
| L-05 | Contracts | Emergency rule reuses a minimum meant for another asset | Low | Fixed | The emergency leg computes its own minimum on chain (`PriceGuard.minOut`); multi-line claims need exactly one minimum per line. | [CONTRACTS.md](audit/CONTRACTS.md#l-05-emergency-rule-reuses-a-minimum-meant-for-another-asset) |
| L-06 | Contracts | One 26 h staleness limit for every asset, and no L2 sequencer check | Low | Partly fixed | PriceGuard has a per-asset age limit (26 h for all 22 assets) and GiftBox now uses it too (D-C-14), but the sequencer check is off because Robinhood Chain has no sequencer uptime feed (D-C-15). | [CONTRACTS.md](audit/CONTRACTS.md#l-06-one-26-h-staleness-limit-for-every-asset-and-no-l2-sequencer-check) |
| L-07 | Contracts | DeployMainnet does not verify oracle and pool provenance or bind invest-only feeds to their tokens | Low | Fixed | `DeployRobinhood.s.sol` checks every pool, feed and market on chain before deploying; since D-C-04 it also binds every token to Robinhood's registry and every feed to Chainlink. | [CONTRACTS.md](audit/CONTRACTS.md#l-07-deploymainnet-does-not-verify-oraclepool-provenance-or-bind-invest-only-feeds-to-their-tokens) |
| L-08 | Contracts | DeployGifts.s.sol has no chain guard and deploys an owned mock | Low | Fixed | The script was removed with every other Base script; the only deploy script imports no mock. | [CONTRACTS.md](audit/CONTRACTS.md#l-08-deploygiftsssol-has-no-chain-guard-and-deploys-an-owned-mock) |
| W-04 | Web/API | Public scores endpoint publishes the internal daily buy/sell calls | Low | Fixed | Only calls a reviewer graded, with their result in, are public. | [WEB.md](audit/WEB.md#w-04-public-scores-endpoint-publishes-the-internal-daily-buysell-calls) |
| W-05 | Web/API | Portfolio preview and research-pick route reveal paid weekly views | Low | Fixed | Views are left out unless readable without a credit; research-gift legs only go to the signed-in recipient. | [WEB.md](audit/WEB.md#w-05-portfolio-preview-and-research-pick-route-reveal-paid-weekly-views) |
| W-07 | Web/API | Opening a weekly report link spends a paid credit (state change on GET) | Low | Fixed | Reading never spends; unlocking is a signed-in, origin-checked POST. | [WEB.md](audit/WEB.md#w-07-opening-a-weekly-report-link-spends-a-paid-credit-state-change-on-get) |
| W-08 | Web/API | Session cookie: 7-day bearer token, no revocation, secret shared with the database | Low | Fixed | 24-hour sessions with a server-side version (sign-out ends every session), only `SESSION_SECRET` signs in production. | [WEB.md](audit/WEB.md#w-08-session-cookie-7-day-bearer-token-no-revocation-secret-shared-with-the-database) |
| W-09 | Web/API | People search allows enumeration of every profile; `_` acts as a wildcard | Low | Fixed | Partial search only among linked people; exact lookups stay global; wildcards escaped; per-address limits. | [WEB.md](audit/WEB.md#w-09-people-search-allows-enumeration-of-every-profile-_-acts-as-a-wildcard) |
| W-10 | Web/API | Unsolicited invitations and look-alike business names as a phishing channel | Low | Fixed | Look-alike brand and staff names refused; invitations show the inviter's ID and wallet. | [WEB.md](audit/WEB.md#w-10-unsolicited-invitations-and-look-alike-business-names-as-a-phishing-channel) |
| A-05 | Agents/markets | Third-party text reaches agents unmarked (prompt-injection channel); upstream errors are passed through | Low | Fixed | Fixed error strings, sanitised third-party names, and an `untrusted` label on results that carry outside data. | [AGENTS-AND-MARKETS.md](audit/AGENTS-AND-MARKETS.md#a-05-third-party-text-reaches-agents-unmarked-prompt-injection-channel-upstream-errors-are-passed-through) |
| A-06 | Agents/markets | Rate-limit identity: one shared bucket off Vercel, lockout by any wallet address, unbounded memory store | Low | Fixed | Trusted client IP only, buy limits keyed per address and sender, memory store pruned. Since D-W-06, production off Vercel without `TRUSTED_IP_HEADER` refuses transaction routes instead of sharing one bucket. | [AGENTS-AND-MARKETS.md](audit/AGENTS-AND-MARKETS.md#a-06-rate-limit-identity-one-shared-bucket-off-vercel-lockout-by-any-wallet-address-unbounded-memory-store) |
| A-07 | Agents/markets | Transactions are built from a cached token list, contrary to the cache rule | Low | Fixed | Buy candidates come from the pinned allowlist only, never the cached list. | [AGENTS-AND-MARKETS.md](audit/AGENTS-AND-MARKETS.md#a-07-transactions-are-built-from-a-cached-universe-contrary-to-the-cache-contract) |
| A-08 | Agents/markets | Markdown negotiation: HTML responses carry no `Vary: Accept` | Low | Partly fixed | Markdown answers are private and carry `Vary: Accept`; whether HTML pages carry it is unverified until a deployed build is checked. | [AGENTS-AND-MARKETS.md](audit/AGENTS-AND-MARKETS.md#a-08-markdown-negotiation-html-responses-carry-no-vary-accept) |
| A-09 | Agents/markets | Buy panel sends steps prepared for a previous wallet after an account switch | Low | Fixed | Steps are tied to the account and chain they were prepared for and re-prepared on a change. | [AGENTS-AND-MARKETS.md](audit/AGENTS-AND-MARKETS.md#a-09-buy-panel-sends-steps-prepared-for-a-previous-wallet-after-an-account-switch) |
| A-10 | Agents/markets | Prototype-key lookups crash handlers or return nonsense | Low | Fixed | Own-property lookups only; every handler and batch message has its own error handling. | [AGENTS-AND-MARKETS.md](audit/AGENTS-AND-MARKETS.md#a-10-prototype-key-lookups-crash-handlers-or-return-nonsense) |
| A-11 | Agents/markets | Reflected caller text in trusted-looking responses | Low | Fixed | Echoed text is cleaned to a short safe pattern or not echoed at all. | [AGENTS-AND-MARKETS.md](audit/AGENTS-AND-MARKETS.md#a-11-reflected-caller-text-in-trusted-looking-responses) |
| I-01 | Contracts | Borrow fee is optional in practice (repaying directly at Morpho skips it) | Informational | Accepted | Repaying at Morpho is the person's right; only fee revenue is lost. Raised again as D-C-09 and accepted again. | [CONTRACTS.md](audit/CONTRACTS.md#informational) |
| I-02 | Contracts | Fee accrual precision (fractions of a cent) | Informational | Accepted | Rounding favours the user. | [CONTRACTS.md](audit/CONTRACTS.md#informational) |
| I-03 | Contracts | Unbounded per-address arrays in Payroll (checklist item B) | Informational | Partly fixed | Payroll now has paged views (`runIdsCount`, `runIdsPage`, D-C-12); the app reads them in bounded windows (`web/lib/pay-runs.ts`); the load check of checklist item B is still to run. | [CONTRACTS.md](audit/CONTRACTS.md#informational) |
| I-04 | Contracts | Stray tokens in an adapter go to the next caller | Informational | Fixed | `repayAll` returns only the call's own leftover. | [CONTRACTS.md](audit/CONTRACTS.md#informational) |
| I-05 | Contracts | Research gift mix is not enforced on chain | Informational | Accepted | By design: the opener's mix comes from the app. | [CONTRACTS.md](audit/CONTRACTS.md#informational) |
| I-06 | Contracts | One fixed pool per asset, forever | Informational | Accepted | Pools are fixed on purpose; changing one needs a new deployment. The deploy script now requires pool depth (D-C-04). | [CONTRACTS.md](audit/CONTRACTS.md#informational) |
| I-07 | Contracts | USDC is priced at exactly 1 USD | Informational | Accepted | USDG is valued at 1 USD in PriceGuard; noted there. | [CONTRACTS.md](audit/CONTRACTS.md#informational) |
| I-08 | Contracts | Payroll assumes the swap adapter pulls the full amount | Informational | Accepted | Does not apply: the Uniswap v3 adapter reverts on a partial fill. | [CONTRACTS.md](audit/CONTRACTS.md#informational) |
| I-09 | Contracts | Short stock gifts can expire over a weekend | Informational | Accepted | Handled in the app: stock gifts default to 7 days. | [CONTRACTS.md](audit/CONTRACTS.md#informational) |
| I-10 | Contracts | Missing minimums default to zero in multi-leg claims | Informational | Fixed | See L-05. | [CONTRACTS.md](audit/CONTRACTS.md#informational) |
| W-11 | Web/API | Unicode direction overrides allowed in gift notes, names and roles | Informational | Fixed | Hidden and direction-control characters refused. | [WEB.md](audit/WEB.md#w-11-unicode-direction-overrides-allowed-in-gift-notes-names-and-roles-informational) |
| W-12 | Web/API | Malformed input turns into unhandled 500 errors | Informational | Partly fixed | Bad `days` and gift ids handled, chat and keeper register bodies capped; other routes still read the whole body first. | [WEB.md](audit/WEB.md#w-12-malformed-input-turns-into-unhandled-500-errors-informational) |
| W-13 | Web/API | Research text can carry links into chat answers | Informational | Fixed | Links, domains, emails and phone numbers removed from research text sent to the model. | [WEB.md](audit/WEB.md#w-13-research-text-can-carry-links-into-chat-answers-informational) |
| W-14 | Web/API | Markets buy sends server-provided calldata with no browser-side allowlist | Informational | Fixed | The browser refuses any step list that is not an exact USDG approval to a pinned router, then that router's pinned function, with no ETH; since D-W-03 it also checks the typed amount, the source token and the receiver. | [WEB.md](audit/WEB.md#w-14-markets-buy-sends-server-provided-calldata-with-no-browser-side-allowlist-informational) |
| W-15 | Web/API | "Until I stop" plans give the router an unlimited USDC approval | Informational | Fixed | There is no unlimited plan any more and the app never asks for an unlimited approval. | [WEB.md](audit/WEB.md#w-15-until-i-stop-plans-give-the-router-an-unlimited-usdc-approval-informational) |
| W-16 | Web/API | Rate limiting, sign-in domain and origin check depend on running on Vercel | Informational | Accepted | Stay on Vercel or set `TRUSTED_IP_HEADER` and `GEO_COUNTRY_HEADER` (transaction routes now refuse in production without them, D-W-06), and set `SITE_DOMAIN`. | [WEB.md](audit/WEB.md#w-16-rate-limiting-sign-in-domain-and-origin-check-depend-on-running-on-vercel-informational) |
| W-17 | Web/API | Dependency audit: 27 advisories, none in shipped or server code (checklist item D) | Informational | Open | Needs the wagmi 3 upgrade. | [WEB.md](audit/WEB.md#w-17-dependency-audit-27-advisories-none-in-shipped-or-server-code-informational) |
| W-18 | Web/API | Private-pay amounts and chat history stored in plain localStorage | Informational | Open | Opt-in storage and a "clear history" control remain; private pay is off on Robinhood Chain. | [WEB.md](audit/WEB.md#w-18-private-pay-amounts-and-chat-history-stored-in-plain-localstorage-informational) |
| W-19 | Web/API | No check that the RPC URL belongs to the configured network | Informational | Open | A startup or health check of `eth_chainId` is still to add. | [WEB.md](audit/WEB.md#w-19-no-check-that-the-rpc-url-belongs-to-the-configured-network-informational) |
| A-12 | Agents/markets | `X-Forwarded-Proto` is reflected into publicly cached discovery documents when `NEXT_PUBLIC_SITE_URL` is unset | Informational | Partly fixed | Production builds now refuse to build without `NEXT_PUBLIC_SITE_URL`; preview and local builds can still reflect it. | [AGENTS-AND-MARKETS.md](audit/AGENTS-AND-MARKETS.md#a-12-info-x-forwarded-proto-is-reflected-into-publicly-cached-discovery-documents-when-next_public_site_url-is-unset) |
| A-13 | Agents/markets | `get_portfolio` reads any wallet, CORS `*`, heavy on RPC | Informational | Open | Now under the per-message limit, but not cached per wallet. | [AGENTS-AND-MARKETS.md](audit/AGENTS-AND-MARKETS.md#a-13-info-get_portfolio-reads-any-wallet-cors--heavy-on-rpc) |
| A-14 | Agents/markets | Unbounded buffering of request and upstream bodies | Informational | Partly fixed | Every third-party answer is now read with a size cap and no redirects (D-W-08); agent request bodies are still read before the size check. | [AGENTS-AND-MARKETS.md](audit/AGENTS-AND-MARKETS.md#a-14-info-unbounded-buffering-of-request-and-upstream-bodies) |
| A-15 | Agents/markets | `approves.exact` means only "not MAX_UINT256" | Informational | Open | The label is unchanged. | [AGENTS-AND-MARKETS.md](audit/AGENTS-AND-MARKETS.md#a-15-info-approvesexact-means-only-not-max_uint256) |
| A-16 | Agents/markets | "DNS-rebinding protection" depends on `request.url` not following the `Host` header | Informational | Open | Unchanged. | [AGENTS-AND-MARKETS.md](audit/AGENTS-AND-MARKETS.md#a-16-info-dns-rebinding-protection-depends-on-requesturl-not-following-the-host-header) |

---

## Key findings explained, first round

All first-round High and Medium findings, in order of severity. Each one says what it was, how it could have been exploited, the impact, the fix and its status. Figures and conditions are from the area reports and were measured on the earlier Base setup unless stated.

### W-03. No overall spending ceiling on the chat model (High)

- **Status:** Fixed (in code; needs the `spend_add` function in the live database, and a spend limit in the Anthropic Console as a second line).
- **What it was.** The chat assistant had rate limits per IP address and per wallet, but nothing capped the total spent on AI model calls across all users. Wallets are free and sign-in costs nothing on chain.
- **How it could be exploited.** An attacker creates fresh wallets and keeps the assistant busy at the per-IP limit. More IP addresses multiply the effect.
- **Impact.** Real money on the company's model bill: up to about $19,000 a day per IP in the worst case, or about $700 a day at a more typical cost. No user funds at risk.
- **Fix made.** Before every model call the worst-case cost is reserved atomically against three daily budgets (whole site, default 20 USD; per wallet, 1 USD; per visitor address, 5 USD), then settled to the real cost. In production a counter error refuses the call. At most 3 model calls and 2,048 output tokens per message, over-long histories refused, and at most 40 sign-ins a day per address.
- **Evidence.** `web/lib/audit/chat-cost.test.ts` (8 tests) now asserts the budget.

### A-01. No price-sanity guard when the reference price is missing or stale, in the markets buy route (High)

- **Status:** Fixed. The buy route stays off (`NEXT_PUBLIC_MARKETS_BUY` unset) until the steps in [docs/LAUNCH.md](LAUNCH.md) are done.
- **What it was.** The "Buy at best price" route refused a buy more than 2% above a reference price only when a fresh reference existed. For most tokens there was none, so any price was accepted.
- **How it could be exploited.** An attacker pushes up the only pool for a thinly traded token, and a user buying "at best price" overpays by any amount.
- **Fix made.** On Robinhood Chain the reference is the token's own verified Chainlink feed, read on chain from the pinned list. A buy is refused with no reference, a reference older than 120 hours, a quote more than 2% above or 5% below it, or above 5,000 USDG while the market is closed or the price is not live. Since D-W-07 a price counts as live only if the market is open and the feed updated within 2 hours. Tokens without a verified feed (for example GLD) are compare only, so no page or agent offers a buy that would be refused.
- **Evidence.** `web/lib/audit/agents/router-checks.test.ts` and `aggregator-trust.test.ts` now expect refusals.

### M-01. Anyone who triggers a recurring buy can sandwich it in the same transaction (Medium)

- **Status:** Fixed, and re-proven on Robinhood Chain. The second round found the residual: a leaked keeper key (D-C-02), now bounded by the keeper slippage cap.
- **What it was.** Anyone could call `SipRouter.executePlan`. An attacker could push a pool's price up, trigger the victim's recurring buy and sell back, all in one transaction.
- **Impact measured on Base.** Not profitable at 20 to 1,000 per buy; at 10,000 per buy the attacker gained about 24.75 (AAPL) and 290.28 (MSTR).
- **Fix made.** Only the person, the keeper fixed at deployment (unless the person calls `setKeeperAllowed(false)`) or an executor the person approved with `setExecutor` can run a plan; anyone else gets `NotExecutor`. The minimum is computed on chain by `PriceGuard.minOut` from a fresh oracle price, the asset's pool fee and the slippage. When the keeper runs a buy, the slippage is at most `keeperMaxSlippageBps` (D-C-02). A pool price limit was not added on purpose (see CONTRACTS.md).
- **Evidence.** `test/audit/AuditFixes.t.sol` and `test/fork/SandwichFork.t.sol`: on the real Robinhood Chain pools for AAPL, MSTR, NVDA and SPY at 20 to 10,000 USDG per buy, every attacker trigger is refused at all 12 front-run sizes. The person's own trigger fills, and the keeper's trigger fills at or above its 1% floor or is refused on price (with weekend feeds given a fresh timestamp, keeper runs filled in 6 of 16 cases).

### W-01. "N buys, then it stops" was not enforced (Medium)

- **Status:** Fixed (on chain, in SipRouter v2).
- **What it was.** A plan had no count on chain; it ended only when the shared wallet approval ran out, so one "until I stop" plan made every later plan run forever.
- **Fix made.** Each plan has `buysLeft` (1 to 520; there is no unlimited plan), counted down by each run, and the plan deactivates itself at zero. The app sets the approval to exactly what the active plans still need and never asks for an unlimited approval.
- **Evidence.** `web/lib/audit/recurring-allowance.test.ts`, `test/SipRouterV2.t.sol`, and the end-to-end fork run (a 4-buy plan ended by itself after the keeper's fourth buy).

### W-02. Anyone can starve the trigger bot on every run (Medium)

- **Status:** Fixed. The separate throughput limit (one run sends at most 25 transactions) is checklist item A.
- **What it was.** The bot sent at most 25 transactions per run, oldest payroll schedules first, and failed simulations used up the budget. A few 1-micro-cent paydays or always-failing plans could take every slot.
- **Fix made.** Paydays, buys and gift refunds take turns with their own caps (15, 15, 10) and at most 3 per owner. Targets that ran before go first. Failed simulations have their own small budget and back off for whole runs; a plan failing 6 times in a row is dropped. Amounts under 1 USDG are skipped. Schedules and plans are read in pages of 300 with a stored cursor.
- **Evidence.** `web/lib/audit/keeper-starvation.test.ts` (runs the real `executeRun` and its helpers; the route itself is not unit tested).

### W-06. TradingView script ran with full page and wallet access on the Invest page (Medium)

- **Status:** Fixed.
- **What it was.** The chart script ran in SaveEZ's own page, so a compromised TradingView could have asked a connected wallet to approve a payment.
- **Fix made.** Charts are TradingView's hosted chart page in a sandboxed frame on TradingView's own origin, with no access to SaveEZ's page, wallet connection, cookies, storage or APIs. The security policy allows no TradingView script. `'unsafe-inline'` remains for scripts (needed by the framework's partial prerendering).
- **Evidence.** `web/lib/security-headers.test.ts`, `web/lib/charts.test.ts`.

### A-02. Router calldata checks left some fields unchecked; simulation was advisory (Medium)

- **Status:** Fixed, with a residual risk. The buy route stays off.
- **What it was.** Market buys are built by KyberSwap or Velora (ParaSwap). SaveEZ checked the main fields but not the executor, the parties receiving the input, permit data, flags or ParaSwap's fee fields, and a failed simulation did not stop the buy.
- **Fix made.** Every security-relevant field of a KyberSwap or Velora build is checked against values pinned from recorded Robinhood Chain builds (executor, input receivers summing exactly to the amount, no fees, empty permit, allowed flags, partner word, quoted amount, chain id). No steps are returned unless `eth_simulateV1` passes. Since D-W-05 Velora is asked for a zero partner fee and any fee-bearing partner word is refused, so delivery cannot fall below the minimum through a fee taken after Augustus's check. Since D-W-03 the browser checks the exact typed amount, the pinned spender and router function, the source token and the receiver before the wallet opens.
- **What remains.** The KyberSwap router's bytecode on Robinhood Chain differs from the Base version and its verified source could not be read (D-W-09, open). What the Velora word's bit 92 switches is not verified against Augustus source (its fee field is zero). The pins come from recorded builds, so a legitimate build with another executor is refused (fails closed).
- **Evidence.** `web/lib/audit/agents/router-checks.test.ts`, `web/lib/audit/delta/delta-web.test.ts`.

### A-03. The buy allowlist, decimals and price feed came from one live outside answer (Medium)

- **Status:** Fixed.
- **What it was.** A token was buyable if a live issuer API listed it, and the same answer supplied its decimals and price feed, so a wrong answer could route a buy into a look-alike token.
- **Fix made.** On Robinhood Chain the buy allowlist, decimals and feeds are pinned in `web/lib/server/aggregator/robinhood-tokens.json`, a copy of `docs/robinhood-assets.json` (read on chain) that a test keeps equal. The live Robinhood registry can only add compare-only rows; a live row that claims a pinned symbol at another address is dropped; its text is sanitised.
- **Evidence.** `web/lib/audit/agents/aggregator-trust.test.ts`.

### A-04. MCP batches multiplied rate limits by 20 (Medium)

- **Status:** Fixed.
- **What it was.** `/mcp` counted one rate-limit hit per HTTP request, but one request could carry 20 tool calls.
- **Fix made.** Every JSON-RPC message counts (batches of at most 5), and every `prepare_*` call counts against one shared limit on MCP, A2A and REST. Caller-chosen quote sizes snap to a fixed ladder, so they cannot bust the cache. Published numbers corrected.
- **Evidence.** `web/lib/audit/agents/agent-surface.test.ts`.

---

## Second round (delta) audit, November 30, 2026

### Why it was run

The first round reviewed code written for Base. SaveEZ then moved to Robinhood Chain, and a lot of the code that will actually ship was written or rewritten after that review: SipRouter v2, PriceGuard, the fee paths, the Uniswap v3 swap adapter, the Robinhood deploy script, the market aggregator and buy route, the jurisdiction controls and the keeper. The second round reviewed that code as it is now. Its reviewers formed their findings before opening the first-round reports, and compared afterwards, so the round would not just confirm the first one. It is still an internal review by the SaveEZ team with AI assistance, not an independent third-party audit.

### Second-round scope and method

| Area | What was reviewed |
|---|---|
| Contracts | Line by line: `src/SipRouter.sol` (v2), `src/PriceGuard.sol`, `src/libraries/FeePush.sol` and every fee path, `src/EmployeeVault.sol` (fee reserve, `UseStopEarning`, `claimFees`), `src/Payroll.sol` (`runSchedule`, emergency leg, minimums), `src/adapters/UniswapV3SwapAdapter.sol`, `script/DeployRobinhood.s.sol`. Secondary: VaultFactory, GiftBox, MorphoLendingAdapter, ERC4626YieldAdapter, ChainlinkPriceAdapter. |
| Web app, agents and markets | Code in `web/` written or rewritten since the first round: the market aggregator and buy route, the jurisdiction and attestation controls, the agent surface changes, the SipRouter v2 wiring, the keeper, the network and contract layer, `walletChain`, and the security policy. |

Method:

- Manual review, then proof-of-concept tests: 7 Foundry unit tests on the real Morpho Blue bytecode, 2 read-only fork tests against Robinhood Chain (one deploys with the real `DeployRobinhood.deploy()`), and 5 offline Node tests for the web app (12 after the fixes).
- Read-only calls to the public Robinhood Chain RPC: the custom oracle's bytecode, `oraclePaused()`, `uiMultiplier()`, the token beacon slot, the feed owners, QuoterV2 quotes, `tokenPaused()`, and probes that transient storage works on chain 4663.
- About 90 requests to a local production build, and a diff of the deploy script's 22 asset rows and infrastructure addresses against `docs/robinhood-assets.json` (all matched).
- Nothing was signed or sent, and no secrets file was read.

Counts by severity, per area:

| Area | Critical | High | Medium | Low | Informational | Total |
|---|---|---|---|---|---|---|
| Contracts (D-C-) | 0 | 0 | 2 | 7 | 6 | 15 |
| Web app, agents and markets (D-W-) | 0 | 0 | 1 | 6 | 5 | 12 |
| **Total** | **0** | **0** | **3** | **13** | **11** | **27** |

Status after the fixes: 20 fixed, 2 partly fixed, 3 accepted, 2 open.

**Headline.** No second-round finding lets anyone take money out of someone else's vault, and no admin path to vault funds was found. The money path of the new buy flow held: no way was found to send a transaction to an unallowlisted address, an unpinned router, a different recipient or token, or an unlimited server-built approval, or to get around the Chainlink reference band or the mandatory simulation. The two contract Mediums both concern buys that run without the person signing that exact buy (keeper-run plans and the payroll emergency leg). The web Medium is that the country check failed open by default.

### Second-round findings

| ID | Area | Title | Severity | Status | What changed |
|---|---|---|---|---|---|
| D-C-01 | Contracts | PriceGuard ignored the token's `oraclePaused()` corporate-action flag | Medium | Fixed | PriceGuard refuses a guarded price while the token reports `oraclePaused()`. For the 22 assets (all recorded at deployment) a raised flag, a failing call or a malformed answer all refuse (fail closed). Covers recurring buys, the payroll emergency leg and gift openings; `priceStatus` reports it so the app and keeper skip the run. |
| D-C-02 | Contracts | Keeper is an immutable hot key with default access to every plan | Medium | Partly fixed (bounded) | Keeper-run buys are capped at an immutable `keeperMaxSlippageBps` (`KEEPER_MAX_SLIPPAGE_BPS`, default 100 bps, script accepts 25 to 300), measured after the pool fee. The person and their own executors keep the plan's limit. The script refuses a keeper equal to the deployer or the fee recipient. The key still cannot be replaced without a redeploy. |
| D-C-03 | Contracts | A late run lets a second buy follow seconds later | Low | Fixed | A slot more than half an interval late is skipped, not caught up, so two buys of one plan are always at least half an interval apart. |
| D-C-04 | Contracts | Provenance checks for invest-only assets were string checks | Low | Fixed | The deploy script requires the exact Robinhood token proxy code, Robinhood's registry in the beacon slot and tokens in circulation; feeds must be Chainlink proxies with Chainlink's owner, updated within 4 days; pools need 10,000 USDG and in-range depth; no duplicates. |
| D-C-05 | Contracts | Partial `stopEarning` shrank the earn-fee base | Low | Fixed | Withdrawals come out of interest first. |
| D-C-06 | Contracts | Emergency rule with slippage below the pool fee was accepted and never fired | Low | Fixed | The rule needs at least 50 bps of slippage; switching it off clears it. |
| D-C-07 | Contracts | Recurring-buy floor ignored the pool fee (1% pools often failed) | Low | Fixed | The floor is measured after the asset's pool fee; the script checks PriceGuard and the swap adapter agree on every fee. |
| D-C-08 | Contracts | Deploy knobs a deployer could set badly | Low | Fixed | Price age at most 26 hours, keeper is its own wallet, keeper cap 25 to 300 bps, feed freshness 4 days, market oracle tolerance 0.5% (was 1%), pool depth. A pool-versus-feed price check was not adopted (it would have blocked deployment on weekend feeds). |
| D-C-09 | Contracts | Borrow fee skipped by repaying at Morpho directly | Low | Accepted | Same as I-01. Only fee revenue is lost. Documented in `docs/MAINNET.md`. |
| D-C-10 | Contracts | Custom Morpho oracle applies `uiMultiplier` twice | Informational | Accepted (decision) | The SPCX, GOOGL and AAPL markets value collateral 0.02% to 0.11% above SaveEZ's feed, growing with dividends. Third-party code. Decision: keep borrowing; deploy tolerance tightened to 0.5%; the app shows the health factor and liquidation limit divided by `uiMultiplier()` (done: `web/lib/health-margin.ts`, used by the portfolio, chat and agent loan readers, 0.5% margin when the multiplier cannot be read; checklist N, closed 30 November); re-check the gap before deploying and quarterly. |
| D-C-11 | Contracts | Cancel and re-create skipped the spacing rule | Informational | Fixed | The one-interval spacing also applies after a cancel or an ended plan. |
| D-C-12 | Contracts | Anyone can add entries to an employee's run list | Informational | Fixed | Paged views `runIdsCount` and `runIdsPage`, used by the app in bounded windows (`web/lib/pay-runs.ts`; checklist item B still needs its load check). |
| D-C-13 | Contracts | Fees owed to a blocklisted fee recipient are stuck | Informational | Accepted | Users are not affected. Use a Safe as the fee recipient. |
| D-C-14 | Contracts | GiftBox kept its own price check | Informational | Fixed | GiftBox uses PriceGuard (age, pause flag, pool fee; no underflow on a future timestamp). |
| D-C-15 | Contracts | No sequencer feed; 26-hour price window | Informational | Open | Unchanged gap (no feed exists). The keeper cap now limits the damage. Off chain, the keeper skips a run when the latest block is older than `KEEPER_MAX_BLOCK_AGE_SECONDS` (default 300 s) or cannot be read (`web/lib/server/keeper.ts`, 3 December 2026); it does not read the status page. |
| D-W-01 | Web | The server-side country check failed open by default, and the server never saw the attestation | Medium | Fixed | In production an unknown country (no header, Tor, CDN pseudo codes, reserved codes) is refused; only `GEO_ALLOW_UNKNOWN=1` lifts that. Off Vercel, production needs `GEO_COUNTRY_HEADER` and `TRUSTED_IP_HEADER` or every transaction route answers 503 `geo_not_configured`. Agent `prepare_*` and the buy body take `attested: true`, a statement the caller sends, not proof; without it agents still get steps, marked "not confirmed". |
| D-W-02 | Web | The browser read `transfersPaused()`, which real tokens lack, so an issuer pause was never seen | Low | Fixed | The browser reads `tokenPaused()` and the registry's global `paused()`; a failed read shows as unknown, not "not paused". |
| D-W-03 | Web | The browser step guard accepted an unlimited approval and any router calldata | Low | Fixed | It checks the exact typed amount, the pinned spender and router function, the source token, the amount spent and, for "My wallet", the receiver. |
| D-W-04 | Web | The client country gate relabelled an approval increase as an "exit" | Low | Fixed | An approval counts as an exit only when it is covered by vault repays, or does not raise the current allowance. |
| D-W-05 | Web | The pinned Velora partner word carried a 1 bps partner fee | Low | Fixed | Velora is asked for a zero partner fee (verified live on 4663) and any fee-bearing word is refused. What bit 92 switches is still unverified. |
| D-W-06 | Web | Off Vercel, every client shared one rate-limit bucket (residual of A-06) | Low | Fixed | Production off Vercel without `TRUSTED_IP_HEADER` refuses transaction routes with a configuration error. Read routes still share one bucket there (availability only). |
| D-W-07 | Web | A 26-hour-old reference counted as fresh during market hours; holiday table ends in 2027; no round checks | Low | Partly fixed | "Fresh" now means updated within 2 hours; years past the holiday table count as closed; stale rounds are rejected. No sequencer check (no feed) and the feeds' min and max answers are not read. The holiday table must be extended before 2028. |
| D-W-08 | Web | Third-party fetchers followed redirects, read unbounded bodies, and trusted Redis values | Informational | Fixed | No redirects, capped bodies, schema-checked cache values, namespaced keys. |
| D-W-09 | Web | KyberSwap's Robinhood Chain router and executor are trusted without verified source | Informational | Open | Not fixable in code. Before `NEXT_PUBLIC_MARKETS_BUY=1`: verified source or a bytecode match, and a fork test that a lower real output reverts on chain. |
| D-W-10 | Web | The test deployment record shipped in the client bundle | Informational | Fixed | App code no longer imports it; only the test runner loads it (`web/lib/test-env.ts`). |
| D-W-11 | Web | Revert reasons from third-party contracts were shown word for word | Informational | Fixed | Replaced by SaveEZ's own messages. |
| D-W-12 | Web | Small robustness gaps | Informational | Fixed | The buy route checks vault assets before quoting; keeper register hardened; feed decimals must match the pinned value. |

### Key second-round findings explained

**D-C-01. PriceGuard ignored the oracle-paused flag (Medium, fixed).** Robinhood stock tokens have an `oraclePaused()` flag that Robinhood raises around corporate actions such as splits, when the feed value may be wrong. The custom Morpho oracle next to SaveEZ already refused to price while it was on; PriceGuard only checked the price's age. A keeper-run buy or a payroll emergency buy in that window could fill far below fair value and still pass every check. Now PriceGuard refuses and reports the flag, and the deploy script requires all 22 tokens to answer it. Trade-off: because the check fails closed, a Robinhood upgrade that broke `oraclePaused()` would stop guarded buys of all 22 assets until a redeploy (one-time buys, withdrawals and loans keep working). Proof: the flipped unit PoC and `DeltaFixesFork`, which raises the flag on real SPCX and checks that the keeper buy and a gift opening are refused, then run once it drops.

**D-C-02. The keeper key (Medium, partly fixed).** The keeper is on by default for every plan, and its address is fixed forever. Before the fix, a leaked keeper key could push a pool and run every due plan at up to each plan's own slippage (up to 10%), every slot, until each person switched the keeper off or SaveEZ redeployed. Now a keeper-run buy fills at most `keeperMaxSlippageBps` (1% by default) below the oracle price after the pool fee, whatever the plan allows. What remains: per due buy, a leaked key can still cost up to the cap, plus the pool fee, plus any gap between the Chainlink price and the pool, for every person with the keeper on, until they opt out or SaveEZ redeploys. The playbook is in [docs/MAINNET.md](MAINNET.md) ("If the keeper key leaks"). Cost of the fix: on weekend feeds given a fresh timestamp, keeper runs filled 6 of 16 sandwich-matrix cases; on a trading day the feed tracks the pool within its 0.5% deviation threshold. If refusals stay high, the cap can be set up to 300 bps at deployment.

**D-W-01. The country check failed open (Medium, fixed).** The only server-side control on routes that prepare transactions allowed an unknown country by default, let Tor and CDN pseudo codes through, was off entirely on a host without `GEO_COUNTRY_HEADER`, and never saw the person's self-attestation. Now it fails closed in production, needs both edge headers off Vercel, and agents pass `attested: true`. Limits that remain: a VPN still gets past an IP check, `attested` is the caller's own statement, agents still get steps (marked "not confirmed") when they leave it out, and the contracts are permissionless. These controls need a legal review.

### End-to-end proof on a local fork

After the fixes, the team ran SaveEZ end to end on a local fork of Robinhood Chain mainnet. Nothing was sent to the real chain.

- The real deploy script (`script/DeployRobinhood.s.sol`) deployed SaveEZ on the fork, with every on-chain check.
- An agent built a recurring AAPL plan through SaveEZ's agent API, and it was signed on the fork.
- The keeper ran its 4 buys, and the plan then ended by itself.
- A stranger's attempt to run the plan was refused.
- The owner withdrew.
- The agent smoke test (`web/scripts/agent-smoke.sh`) passed 110 of 110 checks.

What was mocked: the AAPL feed's timestamp (the run was on a Sunday, when the feed holds Friday's price, so it was given a fresh timestamp) and the test wallet's USDG balance. Everything else used the real Robinhood Chain contracts on the fork. This shows the pieces work together; it does not replace a first small real transaction on mainnet, and it says nothing about behaviour under load.

### What the second round changed in the first round's conclusions

- **New, not seen in the first round:** D-C-01, D-C-03 to D-C-08, D-C-10, D-C-12 to D-C-14, D-W-01 to D-W-04, D-W-07, D-W-08 and D-W-10 to D-W-12.
- **Extended:** D-C-02 turns the first round's "the keeper key cannot be replaced" note from a loss of service into an attack capability. D-W-05 confirms the partner-fee gap A-02 had described and the A-02 fix had left open. D-W-06 shows the shared bucket of A-06 was still the default.
- **Restated:** D-C-09 is I-01. D-C-11 is a residual of L-03. D-C-15 is the sequencer half of L-06.
- **Re-checked and still closed in the new code:** M-01 (except as extended by D-C-02), L-01, L-02, L-04, L-05 and L-07.

---

## Moving to Robinhood Chain

On 29 November 2026 SaveEZ moved from Base to Robinhood Chain mainnet (chain id 4663, an Arbitrum Orbit L2). Every address comes from `docs/robinhood-assets.json`, which was read on chain. The move brings these risks. Most cannot be removed by SaveEZ's code; they need to be disclosed, monitored and accepted in writing before launch.

### The stock token issuer can freeze, pause or burn balances, including inside SaveEZ vaults

- All 205 Robinhood stock tokens are proxies of one upgrade beacon in a shared registry (`0xe10b...1b00`), which also holds a blocklist (`isBlocked`) and a global pause. Each token also has its own pause and `adminBurn(address, uint256)`.
- So the issuer (Robinhood Assets) can block a SaveEZ vault, the swap adapter or SipRouter; pause one token or every token (buys, withdrawals and collateral moves stop); burn tokens straight out of a vault or out of Morpho collateral; and change the logic of all 205 tokens in one upgrade.
- SaveEZ cannot see this coming or prevent it. Collateral at Morpho is withdrawn through the vault, so a blocked vault cannot get its collateral out.
- Since D-W-02 the app reads each token's `tokenPaused()` and the registry's global `paused()`, so it shows a paused token as "paused by the issuer" instead of offering actions that would fail.
- Checked on the fork: today no SaveEZ contract address is blocked, nothing is paused, and a vault can receive and send every one of the 22 tokens. That is not a promise about tomorrow.

### USDG is an admin-controlled Paxos token

- USDG is an upgradeable proxy with pause, freeze and supply roles. Paxos can freeze a user's or a vault's USDG, freeze the fee wallet, pause all transfers (every buy, repayment, payroll run and earn exit stops) or change the contract.
- A frozen fee wallet no longer blocks users (L-02: the fee is kept aside); fees owed to it stay stuck (D-C-13, accepted). PriceGuard values USDG at exactly 1 USD (I-07); a depeg is not detected.

### No Chainlink sequencer uptime feed

- Chainlink publishes no sequencer uptime feed for Robinhood Chain, so PriceGuard is deployed with its sequencer check switched off. This leaves the sequencer half of L-06 open (D-C-15): after an outage, a price can look fresh while the market has moved.
- A contract cannot detect a stalled chain by itself (inside a transaction the block time is always current). What still protects buys: the 26-hour age limit, the oracle-paused refusal, the on-chain minimum from the oracle price, the pool fee and the slippage (at most the keeper cap when the keeper runs it), and the rule that only the person, the keeper or an approved executor can run a plan.
- The keeper should skip runs when Robinhood's status page reports trouble or the latest block is more than about a minute old. That is an off-chain rule and is not built yet.
- The sequencer orders transactions first come, first served with no public mempool, and drops transactions linked to sanctioned addresses.

### Stock feeds pause on weekends, so buys wait

- The Chainlink stock feeds publish on trading days only and hold Friday's price over weekends and holidays (42 to 62 hours old on the Sunday we checked). Recurring buys, the emergency rule and gift boxes refuse prices older than 26 hours, so they wait for the next trading day's first update.
- A buy can run from its slot until half an interval later; after that the slot is skipped (D-C-03). For a daily plan, Sunday's slot is skipped rather than bought on Monday morning just before Monday's own slot.
- A payday claimed over a weekend pays the emergency share in USDG instead of buying. Gift boxes cannot be opened until the feed updates. One-time buys still work, protected by the minimum the person accepts.
- While a token's `oraclePaused()` flag is on (corporate actions), PriceGuard refuses its price (D-C-01), so guarded buys of that token wait. The 24/7 feed variants (TSLA, NVDA, GOOGL, SNDK) are not used: they were measured with gaps of up to a day.
- A price jump when markets reopen can move loans toward liquidation.

### Three Morpho markets use a custom, pinned oracle

- The SPCX, GOOGL and AAPL markets (three of the five with real liquidity) use a custom oracle that Morpho's oracle factory did not create. It was inspected on chain: a small contract with no owner, no storage writes and only read calls, identical across the three apart from the token and feed. The deploy script pins each one's exact code hash and checks it reads the token's own feed and USDG / USD, within 0.5% of SaveEZ's feed.
- It refuses to price when the token feed is older than 97 hours, when USDG / USD is older than 25 hours, or while the token's `oraclePaused()` is on. Then borrowing and liquidations in that market stop until the feeds update, and the deploy script stops (so deploy on a trading day).
- It multiplies by the token's `uiMultiplier()` although the feed already includes it (D-C-10), so these markets value collateral 0.02% to 0.11% above SaveEZ's price, and the gap grows with every reinvested dividend (roughly 0.4% a year for AAPL). Decision: keep borrowing; the vault's own borrow cap leaves far more headroom; the app shows these markets' health factor divided by `uiMultiplier()` (`web/lib/health-margin.ts`); re-check every quarter.
- The NVDA and SPY markets use Morpho's standard oracle from its factory, reading the token feed through its SVR proxy (same aggregator).

### Thin Morpho markets

- Only 5 of the 21 assets have a Morpho market with real money in it (at least 10,000 USDG supplied). They were 88 to 90% borrowed when read, so only about a tenth of their supply can be borrowed at a time, and lenders can withdraw at any time. A larger loan simply fails.
- The other 16 markets are dust and are not offered for borrowing. One market (`0x7350ef54...`) takes CRWV as collateral but prices it with the CRCL feed; the deploy script refuses it.
- Each asset is bought from one Uniswap v3 pool. A 10,000 USDG buy costs 0.2% to about 5% in price impact depending on the asset (COIN and PLTR were the worst, at 5.9% and 5.2%; COIN was dropped from the asset list on 3 Dec 2026 when its in-range depth fell to about 704 USDG, under the deploy script's 1,000 USDG minimum). The deploy script now requires at least 10,000 USDG in each pool and enough in-range depth that 1,000 USDG moves the price by at most about 2%.

### Router builds differ from the audited Base versions

- The KyberSwap router on Robinhood Chain sits at the same address as on Base, but its bytecode is different and its verified source could not be read (both explorers were behind a Cloudflare check). Its own minimum-output check is what protects a buy at execution time, so this stays open (D-W-09).
- Velora builds are now requested with a zero partner fee and any fee-bearing build is refused (D-W-05). What the remaining flag bit switches is not verified against Augustus source.
- Before switching on "buy at best price": record builds for each asset at a few sizes, verify the KyberSwap router source (or match its bytecode to a verified deployment), test on a fork that a lower real output reverts on chain, and add any new executor only after reading its source.

### Jurisdiction restrictions, the controls and their limits

- Robinhood stock tokens are Reg S debt securities issued by Robinhood Assets (Jersey). They may not be offered, sold or delivered to US persons; offers are restricted in Canada, the UK and Switzerland; and Robinhood lists Cuba, Belarus, Iran, North Korea, Russia, Syria, Ukraine, South Sudan, Sudan, Myanmar and Venezuela as prohibited (source: docs.robinhood.com/rhj/restricted-jurisdictions, checked 29 November 2026).
- **Controls in the app** (as of 30 November 2026):
  - **Self-attestation.** `/start` asks each wallet to confirm "I am not a US person ... and do not live in ..." the listed countries. A central gate in the browser refuses entries (buys, plans, borrowing, earning, gifts) from a wallet without it.
  - **IP country check** (`web/lib/server/geo.ts`). On Vercel it reads the country Vercel sets from the visitor's IP address; elsewhere only a header the operator names in `GEO_COUNTRY_HEADER`. Every app page shows a notice to visitors from a blocked country. The server refuses (HTTP 451) chat actions other than exits, the agent API's `prepare_*` tools over REST, MCP and A2A, the Markets buy route (also switched off), the research gift route and the research payment route.
  - **Fails closed in production** (D-W-01). An unknown country (no header, Tor, CDN pseudo codes such as `T1`, `EU` or `XX`, reserved codes) is refused unless the operator sets `GEO_ALLOW_UNKNOWN=1`. Off Vercel, production also needs `GEO_COUNTRY_HEADER` and `TRUSTED_IP_HEADER`; without them every transaction route answers 503 `geo_not_configured`. Under `next dev` an unknown country is allowed unless `GEO_BLOCK_UNKNOWN=1`.
  - **Agents.** An agent's request comes from the agent's own server, so the IP check sees that server, not the person. Agents pass `attested: true` once the person has confirmed; without it the answer is marked "not confirmed" and tells the agent not to let the person sign.
  - **Exits are never blocked.** Withdraw, repay and claiming salary in cash stay open to everyone.
- **Limits:**
  - A VPN or proxy gets past the IP check, and IP databases can be wrong.
  - The attestation is a self-declaration, stored in the person's own browser or stated by the agent, not proof.
  - The contracts are permissionless: anyone can call them directly, without the app, and nothing on chain checks where a person lives. The keeper runs plans without a country check, by design.
  - The lists are a product safeguard, not legal advice. A lawyer needs to review them, the terms, the attestation and the `GEO_ALLOW_UNKNOWN` decision before launch, and again whenever Robinhood changes its page.

### Other changes worth knowing

- **Idle cash vault.** The Steakhouse USDG vault is a Morpho Vault V2 with a curator. The gates on receiving assets and on sending or receiving shares can never be set, so a SaveEZ vault's exit cannot be gated; the gate on new deposits can be set after a 7-day timelock. Withdrawals can fail while its markets are fully borrowed.
- **The keeper address is fixed.** It is written into SipRouter at deployment. If its key is lost, people can still run their own buys or approve another executor. If it leaks, the thief can make keeper-run buys worse by up to the keeper slippage cap per due buy until people switch the keeper off or SaveEZ redeploys (D-C-02). It cannot move money anywhere else.
- **No hosted test network.** Robinhood's testnet has no Chainlink feeds, Uniswap v3 pools or official USDG. Everything is tested on a local fork of mainnet; the first real transactions are on mainnet.
- **Private pay is off.** Fairblock has no contract on Robinhood Chain.

---

## What was checked and found safe

These are the main things the reviews checked and found working as intended. Items marked "(Base)" were measured on the earlier setup; the rule they check is unchanged, but the figure was not re-measured.

### Ownership and control of funds

- No SaveEZ contract has an owner, admin, pause, upgrade or rescue function. Fees, the fee recipient, the asset list, adapters, pools, feeds, price age limits, the keeper and the keeper slippage cap are fixed at deployment.
- Every function that moves money out of a vault (`borrow`, `withdraw`, `removeCollateral`, `addCollateral`, `earn`, `stopEarning`) can only be called by the vault's owner. Functions that put money in only use the caller's own tokens. A vault cannot be initialised twice, and creating someone else's vault first has no effect.
- Batched calls (multicall) keep every owner and reentrancy check per inner call. The vault's Morpho authorisation covers only its own fixed adapters, which act only on the caller's own position.
- Payroll: only a run's employer can reclaim it (after 180 days) and only the employee can claim their salary. SipRouter pulls only the amount the user's own plan states, at most once per slot, at least half an interval apart and at most `buysLeft` times, into the user's own vault. GiftBox: only the recipient can open or decline, only the sender can revoke, and refunds go only to the sender.
- No path pulls tokens from anyone other than the caller, except the recurring plan pull the user opted into.

### Contract safety mechanics

- Every money path has a reentrancy guard (transient storage, confirmed to work on chain 4663). The Uniswap v3 swap callback pays only the pool of the swap in progress, at most the amount being swapped and only once; a partial fill reverts. Morpho calls trigger no callbacks.
- Every approval to an adapter or vault is for the exact amount and is cleared or used up in the same call. No standing approvals remain in SaveEZ contracts.
- The Morpho debt maths matches Morpho's own. Repaying "all" leaves no dust; a partial repay can never exceed the debt; liquidation charges no SaveEZ fee.
- The earn position is held by the user's own vault, and the earn fee can never reduce principal; partial withdrawals come out of interest first (D-C-05). (Base: the share inflation check was done on the earlier vault; the Steakhouse USDG vault holds about 573 million USDG.)
- All fees are capped at 20 bps in each constructor and cannot be changed. One-time buys and claims are free, salary paid out is never charged, and the borrow fee is never taken from vault money or collateral. Rounding favours the user. A deferred fee is never spent on a user's action and never lost.
- USDG (6 decimals) and the 22 stock tokens (18 decimals) are handled correctly, and every feed prices one token with its multiplier included (checked on the fork: buys of every asset filled within 5% of the feed).
- If a stock token blocks a transfer, a payroll buy falls back to paying USDG, a gift box can be declined or refunded, and a recurring buy simply fails without taking anything. No contract uses signatures or permits, so there is nothing to replay.
- The deploy script imports no mocks; enforces chain 4663, a confirmation phrase, a fee recipient, a keeper that is neither the deployer nor the fee recipient, a price age between 10 minutes and 26 hours, a keeper slippage cap of 25 to 300 bps and the fee caps; checks every token, pool, feed and market on chain (see D-C-04 and D-C-08); and leaves the deployer with no powers.

### Web app, sign-in and data

- Sign-in uses Sign-In with Ethereum with a single-use 128-bit nonce that is deleted atomically before the signature check, plus domain, chain and time checks. Replay and parallel reuse fail. Smart contract wallets are supported.
- The session cookie is signed with HMAC-SHA256, compared in constant time, `HttpOnly`, `SameSite=Lax` and `Secure` in production, lasts 24 hours and can be ended on the server (W-08).
- Every account route takes the wallet from the signed cookie, never from the request body. Gift notes are readable only by sender and recipient.
- The origin check refused cross-site and `null` origins, and cron routes refused calls without the secret, with constant-time comparison (Base build, curl; the cross-site refusal on the buy route was re-checked live in the second round).
- The database has row level security on every table with no public policies (checked from the schema), the service key is server-only, there is no raw SQL, and errors are generic.
- No cross-site scripting sinks, no open redirects, no `eval`, and a full set of security headers (re-checked live in the second round). No secrets in the browser bundle, and since D-W-10 no test deployment record either.

### Chat assistant guardrails

- The model never sees or produces addresses: intents are strict schemas with no address fields, and addresses are stripped from everything sent to it. A send or gift recipient must be typed by the person, and a raw-address send needs the last 6 characters typed before confirming. Cards expire after two minutes.
- Any turn that read research refuses actions. Calls are rebuilt in code and every target and address must be on an allowlist. Card caps are checked in USDG value. Chat buys use exact approvals, and every card with calls is simulated before the wallet opens. These held under every injection path tested.

### Agent API and aggregator

- The agent tools never returned a transaction to an address outside the allowlist, to another recipient, with an unlimited or wrong-spender approval, the wrong chain or any ETH value, under every input tried live (Base build). Callers cannot supply `to`, `data`, `value`, `recipient`, `spender`, `chainId`, slippage, gas, nonce or `from`.
- There are no keys, no signing and no broadcasting anywhere in the agent or aggregator code.
- The markets buy route is off unless the build flag is set, has a strict body, limits amounts to 1 to 50,000 USDG, sends tokens only to the sender or the sender's own vault, pins the router and an exact approval, and requires a passing simulation.
- All outbound hosts are fixed; caller input cannot choose a host or path; third-party fetches follow no redirects and read capped bodies. No per-user data is cached, and buys never read the cache. Spoofed IP headers are ignored. Body size, batch size and patterns are bounded.

---

## Residual and third-party risks

These remain after every finding is fixed, because they come from outside SaveEZ's code or from the design itself. The Robinhood Chain specific ones are explained in [Moving to Robinhood Chain](#moving-to-robinhood-chain).

- **Issuer controls** over the stock tokens (block, pause, burn, upgrade all 205 at once).
- **Paxos controls** over USDG (freeze, pause, upgrade), and USDG treated as exactly 1 USD.
- **Who may use it.** Reg S restrictions, and controls that a VPN, a false attestation or a direct contract call gets past.
- **Weekend and holiday price freezes**, a jump at market open, and no sequencer uptime feed.
- **Thin Morpho markets** and the custom oracle on three of them, which counts the dividend multiplier twice. Liquidations can use a frozen price while pools trade all the time.
- **Morpho Vault V2 curator** of the idle cash vault.
- **DEX and router trust.** Recurring buys use one fixed Uniswap v3 pool per asset; large buys move the price. Market buys trust KyberSwap's and Velora's APIs and routers: even with every check, a compromised router API could still capture up to the slippage band on a trade, and the KyberSwap router's source is unverified.
- **Chainlink and feed operators.** Price feeds are proxies whose operators can change the underlying aggregator. The feed is the only reference for each stock; a second, independent source would harden the checks.
- **Robinhood token logic.** PriceGuard relies on `oraclePaused()` answering; a Robinhood upgrade that broke it would stop guarded buys until a redeploy. The deploy script's look-alike check relies on only Robinhood being able to mint.
- **AI model behaviour.** The chat assistant, the research engine and outside agents can misread, hallucinate or follow injected text. SaveEZ's controls (no addresses for the model, calls rebuilt in code, allowlists, simulation, the person signs every transaction, human approval of the weekly report) limit what a model can cause, but cannot make its answers always right.
- **Hosting.** Rate limiting, the sign-in domain, the origin check, the IP country check and caching assume Vercel or explicitly configured edge headers (W-16, A-06, A-08, A-16, D-W-06). Moving hosts needs those reviewed.
- **Key loss and leaks.** Each vault has one owner key and no recovery. The keeper key cannot be replaced without a redeploy; a leak is bounded by the keeper slippage cap but not removed.

---

## Open items before real deposits

Each has an owner and a "done" test in [docs/SECURITY-CHECKLIST.md](SECURITY-CHECKLIST.md). The ones the brief for this report asked to keep visible:

| Open item | Finding | Owner |
|---|---|---|
| KyberSwap router source unverified on Robinhood Chain; "buy at best price" stays off | D-W-09 | Team (auditor to confirm) |
| No sequencer uptime feed; the keeper skips runs on a latest block older than 5 minutes (configurable), but does not read the status page | D-C-15, L-06 | Team |
| Keeper key is permanent; a leak is bounded by the cap, not removed | D-C-02 | Team |
| Issuer pause, blocklist and burn powers over the stock tokens | Robinhood Chain risk | Team discloses, lawyer reviews, user accepts |
| USDG admin powers (freeze, pause, upgrade) | Robinhood Chain risk | Team discloses, lawyer reviews, user accepts |
| Custom Morpho oracle counts the multiplier twice (app health margin done; re-check the gap before deploying and quarterly) | D-C-10 | Team |
| Legal review of the jurisdiction controls, the attestation and `GEO_ALLOW_UNKNOWN` | D-W-01 | Lawyer |
| Independent audit | All | Auditor |
| Public bug bounty | All | Team |

---

## Recommendations

### Before mainnet deployment

1. **Write down the decision on every open and partly fixed item** in this report, and on each Robinhood Chain risk above. Deployed contracts cannot be changed, so contract decisions (no sequencer feed, the fixed keeper and its slippage cap, the fail-closed oracle-paused check) must be final before deploying.
2. **Keep the markets buy route off** (`NEXT_PUBLIC_MARKETS_BUY` unset) until builds have been recorded for every vault asset at a few sizes, the KyberSwap router source has been verified, a fork test shows a lower real output reverts on chain, and one small real buy has been tested (see LAUNCH.md).
3. **Close the open checklist items** in [docs/SECURITY-CHECKLIST.md](SECURITY-CHECKLIST.md), including the app follow-ups (keeper uses `planView.due`, health factor margin for SPCX, GOOGL and AAPL, paged run reads).
4. **Fee recipient is a Safe** or a hardware wallet that can receive USDG, never an exchange deposit address. It is fixed forever.
5. **Keeper wallet.** Make it before deploying (its address is fixed in SipRouter), never reuse the deployer or fee wallet (the script refuses both), use it only for gas, keep its key only in the host's server-side settings, alert on low balance and on any run that hits a cap, have the bot skip runs when Robinhood's status page reports trouble or the latest block is old, and rehearse the leak playbook in MAINNET.md.
6. **Configuration.** Set `KEEPER_MAX_SLIPPAGE_BPS` deliberately at deployment (default 100). On the host set `SESSION_SECRET`, `SITE_DOMAIN`, `NEXT_PUBLIC_SITE_URL`, a provider RPC for `NEXT_PUBLIC_RPC_URL`, `KEEPER_RPC_URL` and `ROBINHOOD_RPC_URL`, and, off Vercel, `GEO_COUNTRY_HEADER` and `TRUSTED_IP_HEADER`. Leave `GEO_ALLOW_UNKNOWN` unset unless a lawyer advises otherwise (W-08, W-16, W-19, A-12, D-W-01).
7. **Re-test on a Robinhood Chain production build with a staging database**, so the database routes, rate limits, the live chat loop, the keeper, the geo checks and the agent smoke test run end to end against a build that contains every fix.
8. **Deploy on a trading day** and verify the source of every deployed contract on Blockscout (https://robinhoodchain.blockscout.com).

### Before accepting real deposits

1. **Independent audit.** Get a professional third-party audit of the contracts (Payroll, SipRouter, EmployeeVault, VaultFactory, GiftBox, PriceGuard and the adapters, including `UniswapV3SwapAdapter`), and ideally of the app's money paths and the markets buy route. These internal reviews do not replace it.
2. **Legal review** of who may use SaveEZ, the attestation wording, the terms and the privacy notice, and of what the geo controls can and cannot do.
3. **Bug bounty.** Run a public bug bounty with clear scope and rewards once the audit fixes are in.
4. **Monitoring.** Alert on: chat model spend against the daily budget, keeper runs hitting caps or failing, keeper-run fills far from the Chainlink price, the rate limiter failing open, stale or deviating price feeds, `oraclePaused()` on any of the 21 tokens, the stock-token registry's pause and blocklist events, USDG pauses and freezes involving SaveEZ addresses, unusual recurring-buy executions, large market buys and fee recipient activity.
5. **Limits.** Start invite-only with small amounts. The contracts have no owner, so they cannot enforce deposit caps or be paused: any limit lives in the app and does not stop someone calling the contracts directly. Be honest about that in user-facing text.
6. **Incident plan.** Write down who decides and who acts, and what can actually be done: switch off feature flags (markets buy, chat actions), stop the keeper, show a notice, tell people how to switch off the keeper, cancel plans and lower approvals, and publish what happened. A contract bug means a new deployment and helping users move.

---

## Appendix: how to run the regression tests

Each original proof-of-concept test was turned into a regression test that asserts the fixed behaviour, so it now **passes because the weakness is gone**. If one starts failing, a fix has regressed.

### Smart contracts

```powershell
cd C:\SaveEz
forge test --match-path "test/audit/*" -vv
forge test --match-path "test/audit/delta/*" -vv
```

Files: `test/audit/AuditFixes.t.sol` (first round, replaying M-01 and L-01 to L-05), `test/audit/delta/DeltaPoC.t.sol` (second-round PoCs, flipped) and `test/audit/delta/DeltaFixes.t.sol`.

Fork tests on a copy of Robinhood Chain mainnet (read-only, nothing sent):

```powershell
cd C:\SaveEz
$env:FOUNDRY_PROFILE="fork"; forge test --match-path test/fork/SandwichFork.t.sol -vv; $env:FOUNDRY_PROFILE=$null
$env:FOUNDRY_PROFILE="fork"; forge test --match-path test/fork/DeltaFixesFork.t.sol -vv; $env:FOUNDRY_PROFILE=$null
$env:FOUNDRY_PROFILE="fork"; forge test --match-path "test/audit/delta/*Fork*" -vv; $env:FOUNDRY_PROFILE=$null
```

### Web app

```powershell
cd C:\SaveEz\web
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./lib/test-env.ts --test lib/audit/recurring-allowance.test.ts lib/audit/keeper-starvation.test.ts lib/audit/chat-cost.test.ts lib/audit/research-exposure.test.ts lib/audit/misc.test.ts lib/audit/delta/delta-web.test.ts
```

| File | Findings |
|---|---|
| `lib/audit/recurring-allowance.test.ts` | W-01, W-15 |
| `lib/audit/keeper-starvation.test.ts` | W-02 |
| `lib/audit/chat-cost.test.ts` | W-03 |
| `lib/audit/research-exposure.test.ts` | W-04, W-05, W-07 |
| `lib/audit/misc.test.ts` | W-08 to W-13, reviewer gate |
| `lib/audit/delta/delta-web.test.ts` | D-W-01 to D-W-07 and others (12 tests) |

### Agent API and market aggregator

```powershell
cd C:\SaveEz\web
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./lib/test-env.ts --test lib/audit/agents/router-checks.test.ts lib/audit/agents/aggregator-trust.test.ts lib/audit/agents/agent-surface.test.ts
```

| File | Findings |
|---|---|
| `lib/audit/agents/router-checks.test.ts` | A-01, A-02 |
| `lib/audit/agents/aggregator-trust.test.ts` | A-01, A-03, A-05, A-07 |
| `lib/audit/agents/agent-surface.test.ts` | A-04, A-10, A-11 |

The web and agent tests make no network calls and need no keys.

### Full suites

```powershell
cd C:\SaveEz
forge test
$env:FOUNDRY_PROFILE="fork"; forge test; $env:FOUNDRY_PROFILE=$null
cd web; npm test
```

At the last run: `forge test` 191 passed, the fork profile 30 passed, `npm test` about 860 passed (the web count was still moving at the time of writing). The fork tests should be re-run after any contract or deploy-script change. If the public RPC fails with "historical state is not available", set `ROBINHOOD_RPC_URL` to a provider URL first.

When a finding changes status, update the findings tables, the counts in [Fix status](#fix-status), and the change log.
