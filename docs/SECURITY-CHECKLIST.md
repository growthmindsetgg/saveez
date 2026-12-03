# SaveEZ security checklist

This file lists the security items that are **still open** before SaveEZ takes real deposits on Robinhood Chain (chain id 4663). Every item has an owner and a test for "done". Closed findings, with their fix status, are in [docs/SECURITY-AUDIT.md](SECURITY-AUDIT.md) (both audit rounds); the plain-language version is [docs/SECURITY-IN-PLAIN-WORDS.md](SECURITY-IN-PLAIN-WORDS.md).

This is a self-assessment by the builders, made by reading the code and running tests, with AI assistance. It is not a penetration test and nobody independent has reviewed it. SaveEZ has been deployed on Robinhood Chain mainnet since 3 December 2026 (commit `aa695e1`), so the open items below now apply to a live product.

**Last updated:** 30 November 2026, after the second round (delta) audit and its fixes.

Owners:

- **Team**: the SaveEZ builders (code, configuration, monitoring, disclosures).
- **User**: the project owner, who runs the deployment and holds the keys and accounts.
- **Lawyer**: outside legal counsel.
- **Auditor**: an independent security firm.

Each item should be closed, or consciously accepted and written down here, before real money goes in. Items about the contracts must be decided before deploying, because deployed contracts cannot be changed. Letters are kept stable because other documents refer to them; letters that were closed (C) are not reused.

## Open items

| # | Item | Why it matters | Owner | Done looks like |
|---|------|----------------|-------|-----------------|
| A | Keeper throughput | **Partly done (3 December 2026).** Done in code: the cron runs every 15 minutes on weekdays plus Saturday 00:00 UTC (`web/vercel.json` `*/15 * * * 1-5` and `0 0 * * 6`, Vercel Pro); a daily payroll schedule is not pressed for a weekend slot, so it still pays five times a week; one call works in pages of at most 25 sends until every list has been read once, re-reading a window whose step hit its cap; caps of 100 sends and 20 pages per call, `KEEPER_MAX_TX_PER_DAY` (default 500) per UTC day, a 240 s time budget (`maxDuration` 300); a lock row in `keeper_state` so two calls never send together (`web/lib/server/keeper.ts` `runPages`, `withLock`, `advanceScan`; tests in `web/lib/server/keeper-run.test.ts`). The longest weekday gap (15 minutes) is far under half the shortest interval (12 hours). Still open: an alert on the "keeper run hit a cap" and "keeper run skipped" logs, a load test with the expected plan count on a staging database, and choosing `KEEPER_MAX_TX_PER_DAY`. | Team | The cron is sized for the expected number of plans (more runs a day or several calls per run), a "keeper run hit a cap" log raises an alert, and a load test with the expected plan count finishes every due buy inside its window. |
| B | Uncapped portfolio reads (audit I-03, D-C-12) | **Partly done.** `web/lib/usePortfolio.ts` reads runs through `web/lib/pay-runs.ts`: `runIdsCount` and `runIdsPage` in pages of 500, oldest first, up to `MAX_RUN_SCAN` (20,000); past that the oldest and the newest halves are read, so spam in the middle cannot push real pay out. The headline total is `Payroll.totalClaimable`. One-call `runIdsOf` is only a fallback for a Payroll without paged views. Unit tested in `web/lib/pay-runs.test.ts`. This bounded window replaces the "newest first with load more" design below. Still open: the load check (a wallet with thousands of runs on a fork or staging). | Team | The app reads runs in bounded pages through the paged views (done), and a wallet with thousands of runs loads its dashboard normally (not yet run). |
| D | Dependency audit (audit W-17) | 27 advisories, all in optional wallet connectors bundled with wagmi 2 that SaveEZ does not import. Only the wagmi 3 upgrade clears them. | Team | wagmi 3 is in, `npm audit --omit=dev` (in `web/`) is clean or every remaining advisory is written down with why it does not apply. |
| E | No independent audit | Both audit rounds are internal reviews by the builders with AI assistance. | Auditor (hired by user) | A professional firm has audited the contracts (Payroll, SipRouter, SellRouter, EmployeeVault, VaultFactory, GiftBox, PriceGuard and every adapter, including `UniswapV3SwapAdapter`) and the app's transaction builders, its findings are fixed or accepted in writing, and the report is published. |
| F | Legal review of who may use SaveEZ (jurisdiction) | Robinhood stock tokens are Reg S securities: not for US persons, restricted in Canada, the UK and Switzerland, prohibited in Robinhood's listed countries. Since D-W-01 the server country check fails closed in production (unknown countries, Tor and proxy codes refused unless `GEO_ALLOW_UNKNOWN=1`), agents pass `attested: true`, and a central browser gate needs the self-attestation. Limits: a VPN gets past the IP check, `attested` is the caller's own statement and agents still get steps marked "not confirmed" without it, the attestation lives in the browser, the contracts are permissionless. | Lawyer (team supplies the facts) | A lawyer has reviewed the country lists, the attestation text, the terms and privacy notice, the agent attestation flow and the `GEO_ALLOW_UNKNOWN` decision, in writing. Robinhood's restricted-jurisdictions page is re-checked in launch week. |
| G | No sequencer uptime feed (audit L-06, D-C-15) | Chainlink publishes none for Robinhood Chain, so PriceGuard's sequencer check is off and the keeper's `sequencerOk` check always passes. After an outage a price up to 26 hours old can look fresh. The keeper slippage cap limits the damage on keeper-run buys. **Partly done (3 December 2026):** before the first page and before every later one the keeper reads the latest block and sends nothing if it is older than `KEEPER_MAX_BLOCK_AGE_SECONDS` (default 300 s, settable from 60 to 1,800) or cannot be read; cursors and the failure book are left untouched (`web/lib/server/keeper.ts` `chainHealth`, `readChainHealth`, `runPages`; tests in `web/lib/server/keeper-run.test.ts`). Not done: the threshold is 5 minutes by default, not "about 60 seconds" (set `KEEPER_MAX_BLOCK_AGE_SECONDS=60` to match), and the bot does not read Robinhood's status page (watched by a person). | Team | The keeper skips runs when the latest block is more than about 60 seconds old or Robinhood's status page (http://status.robinhoodchain.offchain.io/) reports trouble, with a unit test. If Chainlink ever publishes a feed, a redeploy with it is planned. |
| H | Keeper key is permanent (audit D-C-02) | The keeper address is fixed in SipRouter forever. If the key leaks, the thief can run due buys of everyone who left the keeper on, at a moment they choose, costing up to `keeperMaxSlippageBps` (default 1%) plus the pool fee plus the oracle-to-pool gap per due buy, until people switch the keeper off or SaveEZ redeploys. If it is lost, automatic buys stop until people approve another executor. | Team and user | The keeper wallet is new, never the deployer or fee wallet (the script refuses both), holds only gas, and its key lives only in the host's secret store. `KEEPER_MAX_SLIPPAGE_BPS` is chosen on purpose at deployment. Alerts fire on low balance and on keeper-run fills far from the Chainlink price. The leak playbook in `docs/MAINNET.md` has an owner and a ready-to-send notice. |
| I | Markets "buy at best price" prerequisites (audit D-W-09, A-02) | The KyberSwap router's bytecode on Robinhood Chain differs from Base and its verified source could not be read; its own minimum-output check is what protects a buy at execution. What the Velora word's bit 92 switches is unverified (its fee field is zero). | Team (auditor to confirm) | Verified KyberSwap source, or a byte match to a verified deployment, is recorded next to the pins; a fork test shows a build with a lower real output reverts on chain; builds are recorded for every vault asset at a few sizes; one small real buy works. Only then is `NEXT_PUBLIC_MARKETS_BUY=1` set. |
| J | Re-test on a Robinhood Chain production build | The web fixes from both rounds are in source and pass `npm test`, but the production build used for the live checks predates them and nothing was run against a live database. | Team | A production build that contains every fix runs against a staging database: sign-in, rate limits, the chat loop with its budget, the keeper, `/api/geo` (including a 451 for a blocked country and a 503 `geo_not_configured` off Vercel without the edge headers), and `web/scripts/agent-smoke.sh`. A grep of `.next` finds no test deployment address. |
| K | Smaller open audit items | W-12 (shared body size limit), W-18 (chat history in plain browser storage), W-19 (no check that the RPC matches chain 4663), A-08 (confirm `Vary: Accept` on HTML after deploying), A-12 to A-16. | Team | Each is fixed or accepted in writing in the findings table of `docs/SECURITY-AUDIT.md`. |
| L | Issuer powers over the stock tokens | Robinhood Assets can block any address (including a SaveEZ vault), pause one or all tokens, burn tokens from any address (`adminBurn`) and upgrade all 205 tokens at once. PriceGuard also relies on `oraclePaused()` answering: an upgrade that broke it would stop guarded buys until a redeploy. SaveEZ cannot prevent any of this. | Team discloses, lawyer reviews, user accepts | The app and the terms say this plainly; the lawyer has reviewed the wording; alerts fire on the registry's pause and blocklist events, on `oraclePaused()` for any of the 21 tokens, and on burns from SaveEZ addresses; the user has accepted the risk in writing. |
| M | USDG admin powers | USDG is an upgradeable Paxos contract with pause, freeze and supply roles. Paxos can freeze a vault's or a user's USDG, freeze the fee wallet (fees then stay stuck, D-C-13), pause all transfers or change the contract. PriceGuard values USDG at exactly 1 USD. | Team discloses, lawyer reviews, user accepts | Disclosed in the app and terms; alerts on USDG pauses and freezes involving SaveEZ addresses; the fee recipient is a Safe; the user has accepted the risk in writing. |
| O | Bug bounty | Outside researchers need a safe, paid way to report problems. | Team (budget from user) | A public bounty on a known platform with a clear scope (deployed addresses and the website), payouts sized to the money at risk, and a published security contact, live once the audit fixes are in. |
| Q | Market holiday table ends in 2027 (audit D-W-07) | Years past the table now count as "market closed", which is safe but makes every 2028 buy on Markets use the closed-market rules. | Team | The 2028 US market holidays and early closes are added from the exchange's published calendar before 1 January 2028, with a test. |

## Owner steps before deploying

These are configuration steps, not code. Several fixes fail closed until they are done.

| Step | Owner | Done looks like |
|---|---|---|
| Run the new parts of `supabase/schema.sql` (`spend_add`, `profiles.session_version`, `keeper_state`) | User | The SQL has run in the production database; the chat answers, sign-in persists and the keeper remembers its cursor on the staging re-test (item J). |
| Set `SESSION_SECRET` (32+ characters) and `SITE_DOMAIN` | User | Set in the host's dashboard, never in chat or a committed file. |
| Set a monthly spend limit in the Anthropic Console for the chat key | User | The limit is set (second line behind the in-app budget, audit W-03). |
| Edge headers off Vercel | User | On Vercel nothing is needed. Elsewhere `GEO_COUNTRY_HEADER` and `TRUSTED_IP_HEADER` name headers the proxy overwrites on every request; without them every transaction route refuses with `geo_not_configured`. `GEO_ALLOW_UNKNOWN` stays unset unless the lawyer advises otherwise (item F). |
| Deploy settings | User | `FEE_RECIPIENT` is a Safe or hardware wallet, `KEEPER_ADDRESS` is a new gas-only wallet, `KEEPER_MAX_SLIPPAGE_BPS` and `MAX_PRICE_AGE` are chosen on purpose, the dry run in `docs/MAINNET.md` passes on a trading day. |

## Standing rules

- Agent endpoints (`/api/agent`, `/mcp`, `/a2a`) only ever return unsigned transactions. They hold no keys, never sign and never broadcast. Any change that breaks that rule is a release blocker.
- The country check, the self-attestation and the notices are never removed or bypassed, and never block exits (withdraw, repay, claim in cash, cancel a plan, lower an approval, switch the keeper off).
- Mainnet deployment is run by the user only, from their own machine, after a dry run. Every transaction on Robinhood Chain is real money.
- Never paste a key, private key or seed phrase in chat. Secrets live in the host's dashboard or in `.env` (git-ignored).

## Closed earlier

For reference only, because code comments cite these numbers. All are done; details are in `docs/SECURITY-AUDIT.md` and `docs/audit/WEB.md`.

1. Sign-in message with site domain, chain id and a single-use server nonce (Sign-In with Ethereum).
2. Rate limiting on all API routes using the host's trusted client IP (`web/proxy.ts`, `web/lib/server/rate-limit.ts`).
3. Security headers (frame-ancestors, Content-Security-Policy, nosniff).
4. Dependency audit reviewed; the remaining fix is open item D.
5. Origin check on POST and DELETE requests (`web/lib/server/origin-check.ts`).
6. Attendance shown only for team members who accepted.
7. TradingView charts in a sandboxed cross-site frame (audit W-06).
8. Daily spending cap on the chat assistant (former item C, audit W-03).

An earlier version of this file also walked through 20 common web attacks (rapid reset, request smuggling, JWT confusion, prototype pollution and others). At the last check each was covered or did not apply, with no gap, so the walkthrough was removed to keep this file to open items.

## Closed in the final pass (November 30, 2026)

- **N.** Done: health and the liquidation limit for SPCX, GOOGL and AAPL are divided by the token's `uiMultiplier()` (0.5% margin if it cannot be read) in `web/lib/health-margin.ts`, used by the portfolio, chat and agent loan readers, with tests. Still re-check the gap before deploying and every quarter.
- **P.** Done: the keeper runs a plan only when `planView.due` is true; a slot more than half an interval late, a paused or stale feed and a keeper-slippage-cap refusal are skips, never failures (`web/lib/server/keeper.ts`, with tests).
