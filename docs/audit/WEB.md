# SaveEZ web application security audit

Scope: the Next.js 16 app in `web/` (Base Sepolia build), excluding the agent surface and market aggregator (`lib/server/agent/**`, `lib/server/aggregator/**`, `app/mcp`, `app/a2a`, `app/api/agent/**`, `app/api/markets/**`, `app/well-known/**`, `app/md/**`, `app/llms*.txt`, `app/openapi.json`), which a second auditor covers. Smart contracts are covered in `docs/audit/CONTRACTS.md`; contract code was read here only where the web app relies on its behaviour.

Date: 2026-11-29. Method: full read of the in-scope routes and libraries, dynamic tests with curl against the production build at `http://localhost:3100`, proof-of-concept tests in `web/lib/audit/*.test.ts` (13 tests, all passing), and `npm audit --omit=dev`. No source file outside `web/lib/audit/` was changed.

**Limits of the dynamic testing.** The running build has no account database (`GET /api/session` returns `{"configured":false}`). Every database route therefore answers 503 and `proxy.ts` skips rate limiting, so curl could only exercise the security headers, the origin check, the cron secret check and the routes that work without a database. Each finding states whether its evidence is **curl**, a **PoC test**, or **code reading**.

## Summary

| Severity | Count | IDs |
|---|---|---|
| Critical | 0 | |
| High | 1 | W-03 (confirms known open item C and puts numbers on it) |
| Medium | 3 | W-01, W-02, W-06 |
| Low | 6 | W-04, W-05, W-07, W-08, W-09, W-10 |
| Informational | 9 | W-11 to W-19 |

No finding lets an attacker move another person's funds, sign in as another wallet, or read another wallet's private account data. The account routes are consistently scoped to the signed-in wallet, the sign-in flow is sound, and the chat assistant's transaction guardrails held under every injection path tested. The most important new issues are money the person did not mean to spend (W-01), automation that an attacker can jam (W-02) and third-party script on the signing page (W-06). W-03 is the already known missing daily cap on the model bill, rated High because nothing in code bounds it.

| ID | Title | Severity |
|---|---|---|
| W-01 | "N buys, then it stops" is not enforced: plans share one USDC allowance | Medium |
| W-02 | Anyone can starve the trigger bot (keeper) on every run | Medium |
| W-03 | No overall spending ceiling on the chat model (known item C) | High |
| W-04 | Public scores endpoint publishes the internal daily buy/sell calls | Low |
| W-05 | Portfolio preview and research-pick route reveal paid weekly views | Low |
| W-06 | TradingView script runs with full page and wallet access on the Invest page | Medium |
| W-07 | Opening a weekly report link spends a paid credit (state change on GET) | Low |
| W-08 | Session cookie: 7-day bearer token, no revocation, secret shared with the database | Low |
| W-09 | People search allows enumeration of every profile; `_` acts as a wildcard | Low |
| W-10 | Unsolicited invitations and look-alike business names as a phishing channel | Low |
| W-11 | Unicode direction overrides allowed in gift notes, names and roles | Informational |
| W-12 | Malformed input turns into unhandled 500 errors | Informational |
| W-13 | Research text can carry links into chat answers | Informational |
| W-14 | Markets buy sends server-provided calldata with no browser-side allowlist | Informational |
| W-15 | "Until I stop" plans give the router an unlimited USDC approval | Informational |
| W-16 | Rate limiting, sign-in domain and origin check depend on running on Vercel | Informational |
| W-17 | Dependency audit: 27 advisories, none in shipped or server code | Informational |
| W-18 | Private-pay amounts and chat history stored in plain localStorage | Informational |
| W-19 | No check that the RPC URL belongs to the configured network | Informational |

---

## Findings

### W-01. "N buys, then it stops" is not enforced: plans share one USDC allowance

- **Severity:** Medium. Likelihood: high (happens in normal use as soon as a person has two plans, or one "until I stop" plan). Impact: medium (the person's USDC is spent on buys they did not agree to, with the 15 bps SIP fee on each; assets land in their own vault, nothing goes to a third party).
- **Location:** `src/SipRouter.sol:46-52` (struct `Plan` has no count or end date) and `:132-139` (`executePlan`); `web/lib/actions.ts:32-39` (`approveMoreCall`: "N buys approved means N buys run"); `web/lib/chat/buildCalls.ts:326`, `:335` and `:343` (card text "N, $X in total, then it stops" and "The approval covers exactly these buys"); `web/app/(app)/invest/page.tsx:168-169` (comment: "the plan stops on its own"), `:182` and `:205` (MAX approval for "until you stop them"); `web/lib/chat/tools.ts:154` ("It stops after the approved number of buys"). Not covered in `docs/audit/CONTRACTS.md`, which notes only that `executePlan` pulls the plan's amount at most once per slot.
- **Description:** The only thing that ends a finite plan is the USDC allowance the wallet gives `SipRouter`. That allowance is one number per wallet, shared by every plan on every asset and by one-time buys. So (a) if any plan was ever set to "until I stop", the allowance is `2^256-1` and every later "4 buys" plan, including one made by the chat assistant, runs forever; (b) with two finite plans, the larger plan keeps buying past its count and eats the smaller plan's budget. The trigger bot (`app/api/keeper/route.ts`) executes due plans automatically, so this happens without the person doing anything.
- **Attack scenario:** No attacker needed. A person sets "SPX, 10 USDC weekly, until I stop" on the Invest page, then asks the chat for "100 USDC of AAPL weekly for 4 weeks". The card says "4, 400 USDC in total, then it stops" and "The approval covers exactly these buys", and stays inside the 500 USDC chat card cap. The bot buys 100 USDC of AAPL every week until the wallet runs out of USDC or the person finds and cancels the plan. The chat's 500 USDC per-card cap is therefore not a real cap for recurring buys.
- **Evidence:** PoC test `web/lib/audit/recurring-allowance.test.ts`: W-01a shows plan A making 20 buys (2,000 USDC) instead of 4; W-01b shows a 4-buy plan running more than 4 times and a 52-buy plan running fewer than 52 times.
- **Recommended fix:** Put the end of a plan on-chain: add `uint16 buysLeft` (or `uint40 endAt`) to `SipRouter.Plan`, decrement it in `executePlan` and revert or delete the plan at zero. Until a contract change ships: (1) in `buildCalls.ts` `recurring()`, refuse a finite plan when `ctx.routerAllowance > 2n ** 200n` or when another plan exists, and say why; (2) change the card and `EXPLANATIONS.recurring_buys` text to describe the real behaviour; (3) have the bot stop a plan after its intended count by storing `buysLeft` next to the row in `recurring_plans` and skipping it (and telling the person to cancel).
- **Plain language:** A plan the app says will stop after 4 buys can keep buying every week, because all plans share one spending permission.

### W-02. Anyone can starve the trigger bot (keeper) on every run

- **Severity:** Medium. Likelihood: medium (cheap, needs only a few transactions on Base). Impact: medium (recurring buys, later paydays and gift refunds stop running automatically; people can still press the buttons themselves; the bot also pays gas for the attacker's dust paydays). Related to known item A (keeper load), but this is a deliberate attack, not organic growth.
- **Location:** `web/app/api/keeper/route.ts:43` (budget check), `:50` (failed simulations are pushed into `sent` and count toward the budget), `:56` (loops over every schedule ever created, oldest first, before anything else), `:92-111` (plans step runs last, `.limit(500)` with no order, rows deleted only when `usdcPerBuy == 0`); `web/lib/server/keeper.ts:96` (`MAX_TX_PER_RUN = 25`); `web/app/api/keeper/register/route.ts:9` and `:28` (no sign-in; any wallet with a non-zero plan is accepted).
- **Description:** One run sends at most 25 transactions. Payroll schedules are processed first, by id, with no per-employer cap, and `Payroll.createSchedule` accepts a 1 micro-USDC amount. Gift refunds and recurring buys come after. Failed simulations also use up the budget, and a plan whose buy always reverts (for example 1 micro-USDC per buy, which buys zero tokens and reverts with `ZeroAmount`) stays in `recurring_plans` forever.
- **Attack scenario:** The attacker creates 25 payroll schedules of 1 micro-USDC each and deposits 1 USDC into the treasury, which pays 40,000 such paydays (about 1,600 runs). Every weekday run, all 25 slots go to the attacker's schedules (the bot pays the gas), and every honest gift refund and recurring buy is skipped as `run-limit`. Variant: 25 Sybil wallets each register a 1 micro-USDC plan through `/api/keeper/register` on an asset where 1 micro-USDC rounds to zero tokens (for example cbBTC, 8 decimals, or any stock priced above 0.01 USDC per smallest unit), so `executePlan` reverts with `ZeroAmount`; every run burns its budget on 25 failing simulations, at no gas cost to anyone. With thousands of schedules the sequential reads (`route.ts:56-64`) also exceed the 60 second limit before step 2.
- **Evidence:** PoC test `web/lib/audit/keeper-starvation.test.ts` replays the route's control flow with the real `scheduleDecision`, `planDecision`, `refundExpiredGifts` and `MAX_TX_PER_RUN` (W-02a, W-02b). The route itself cannot be imported in a unit test, so this is a faithful model, not an end-to-end run. Curl confirmed the route refuses calls without the secret (401).
- **Recommended fix:** (1) Do not count failed simulations toward `MAX_TX_PER_RUN`; count them separately with their own cap. (2) Give each step its own budget (for example 10 paydays, 10 buys, 5 refunds) and rotate the starting point between runs (store a cursor). (3) Skip schedules whose `total` is below a minimum (for example 1 USDC) and plans whose `usdcPerBuy` is below a minimum; delete plan rows after N consecutive failed simulations. (4) Page through `scheduleCount` with a stored cursor and multicall reads instead of two sequential reads per schedule. (5) Alert when a run hits any cap.
- **Plain language:** For the price of a few cheap transactions, someone can keep the robot that runs everyone's scheduled buys busy with junk so nobody else's buys happen on time.

### W-03. No overall spending ceiling on the chat model (known item C, confirmed and quantified)

- **Severity:** High. Likelihood: high (needs only free wallets; sign-in costs nothing on-chain). Impact: high (real money on the company's Anthropic bill, uncapped across wallets and IPs). This is open item C in `docs/SECURITY-CHECKLIST.md`; it is rated High here because nothing in code bounds the total.
- **Location:** `web/app/api/chat/route.ts:25-30` (accepts 40 turns of 4,000 chars), `:38-45` (per-wallet limit only); `web/lib/chat/agent.ts:22-25` (`claude-sonnet-5-5`, 5 steps, 16 turns of 2,000 chars kept), `:210` (`max_tokens: 8000` per step); `web/lib/server/rate-limit.ts:18` (10 sign-ins per IP per minute), `:23` (20 chats per IP per minute), `:116-117` (10 per wallet per minute, 150 per wallet per day).
- **Description:** Each request can make up to 5 model calls, each allowed 8,000 output tokens (thinking included) over a history of up to about 32,000 characters that grows with each tool result. The only limits are per IP and per wallet. Wallets are free and one IP can create 14,400 sessions a day. There is no daily total across all users and no spend check before each call.
- **Attack scenario (prices from the current Anthropic list: Sonnet 5.5 $2 per million input tokens, $10 per million output tokens):** Worst case per request is roughly 130,000 input tokens (5 calls over a growing history) plus up to 40,000 output tokens, about $0.65. One IP at 20 requests a minute is 28,800 requests a day: up to about $19,000 a day in the worst case, about $700 a day at a more typical $0.025 per request. It needs about 192 fresh wallets a day per IP, well within the sign-in limit. More IPs multiply this. On testnet the motive is griefing, but the bill is real.
- **Evidence:** PoC test `web/lib/audit/chat-cost.test.ts`: W-03a shows one request making 5 calls at `max_tokens` 8000 with a full history; W-03b shows 10 wallets each getting their full 150 a day (1,500 accepted) with nothing capping the sum. Curl: `POST /api/chat` answers 503 here because there is no database, so the live loop could not be exercised.
- **Recommended fix:** (1) A global daily budget checked on the server before every `createMessage` call: keep a counter of `usage.input_tokens`, `usage.output_tokens` and cache reads per UTC day in the database (the same `rate_limit_hit` pattern) and refuse new turns past a dollar limit. (2) A hard monthly spend limit in the Anthropic Console for the key the chat uses, ideally a separate key from research. (3) Lower `max_tokens` to around 2,000 for chat, `MAX_STEPS` to 3, and reject bodies over 16 turns instead of trimming them. (4) Require something that costs an attacker: for example a wallet that holds a SaveEZ vault or has made one transaction, or a per-IP daily cap on new sign-ins (for example 20).
- **Plain language:** Anyone can make free wallets and keep the assistant talking, and nothing stops the company's AI bill at a daily limit.

### W-04. Public scores endpoint publishes the internal daily buy/sell calls

- **Severity:** Low (Medium if the team means daily calls to stay internal until reviewed). Likelihood: high (anonymous GET, cached publicly). Impact: low to medium (unreviewed AI investment views on named stocks are published the evening they are made, before any reviewer sees them; also gives away part of what the weekly report sells). The route's own comment says "Public, wrong calls included", and `docs/research/SPEC.md` section 5 says "The track record is public and complete", while section 2 says the daily note is seen by "internal (the team's reviewers) while testing". The code resolves that conflict in favour of publishing same-day calls; this should be a conscious decision.
- **Location:** `web/app/api/research/scores/route.ts:6-11`; `web/lib/research/engine/snapshot.ts:170-181` (`publicCache: true` always); `web/lib/research/engine/daily.ts:543` (an initial score with `view` and `conviction` is written in the same run as the note); compare `snapshot.ts:56-66`, where non-reviewers get only the labelled sample because "daily notes are internal while testing".
- **Description:** `DailyScore` carries `view` (accumulate, hold, reduce, avoid-new-buys), `conviction`, `priceAtNote` and the reviewers' `humanGrade`. The daily run writes a score row for every note the moment the note is written. `GET /api/research/scores` returns the last 365 days of these rows to anyone, with `Cache-Control: public, s-maxage=300`.
- **Attack scenario:** Anyone (or a scraper) calls `GET /api/research/scores` each evening after 22:30 UTC and gets each asset's fresh daily call, without sign-in and before review.
- **Evidence:** Curl, no cookie (empty here because there is no database):

  ```
  $ curl -s -D - http://localhost:3100/api/research/scores
  cache-control: public, s-maxage=300, stale-while-revalidate=600
  {"scores":[],"calibration":[{"conviction":"low","calls":0,"right":0},...]}
  ```

  PoC test `web/lib/audit/research-exposure.test.ts` W-04: the snapshot route gives a non-reviewer the sample (`internal: true`) while the scores reply returns the live `avoid-new-buys`/`high` call with `publicCache: true`.
- **Recommended fix:** In `scoresReply`, return only rows older than the review window or whose note was reviewed (`research_notes.reviewed_at` not null), or strip `view`, `conviction` and `humanGrade` for non-reviewers and keep only the aggregate `calibration`. Pass `reviewer` into `scoresReply` and return full rows only to reviewers, without the public cache.
- **Plain language:** The daily AI calls are meant to stay private until the team checks them, but a public address shows them to anyone.

### W-05. Portfolio preview and research-pick route reveal paid weekly views

- **Severity:** Low. Likelihood: high once the paywall is on. Impact: low (the paywall is off today and payments are test-network only).
- **Location:** `web/app/api/research/portfolio/preview/route.ts:9-11`; `web/lib/research/portfolio/handlers.ts:55` (`handlePreviewPortfolio` never calls the access gate); `web/lib/research/portfolio/analyze.ts:370` (`generalView` per holding); `web/lib/research/portfolio/store.ts:37-48` (latest approved weekly report); `web/app/api/gifts/research/route.ts:14-20` (public, returns the Accumulate/Hold assets and weights of the latest approved report).
- **Description:** With `RESEARCH_PAYWALL_ENABLED` on, `GET /api/research/weekly` asks for a credit, but the anonymous preview returns the same report's per-asset view for any holdings sent, and the gift route reveals which assets it rates Accumulate or Hold.
- **Attack scenario:** Send `POST /api/research/portfolio/preview` with a tiny holding of each of the six researched assets and read `analysis.holdings[].generalView`.
- **Evidence:** Curl, no cookie: `curl -s -X POST http://localhost:3100/api/research/portfolio/preview -H "Content-Type: application/json" -d '{"holdings":[{"assetId":"mAAPL","amount":2,"origin":"manual"}]}'` returns `HTTP/1.1 200 OK` and `{"analysis":{"asOf":"2026-11-29T11:58:21.640Z","kind":"sample","totalUsd":714,...` (sample research here because there is no database). PoC test `research-exposure.test.ts` W-05: with an access check that always says "payment required", the preview still returns `{ mAAPL: "accumulate", mSPX: "reduce" }` and the gate is called 0 times.
- **Recommended fix:** In `handlePreviewPortfolio`, call `deps.checkAccess({ wallet: deps.wallet, product: "weekly-report" })` and set `views` to `{}` (show "research view needs a plan") when it is not allowed. In `/api/gifts/research`, return only `{ ready: boolean }` to the browser and resolve the legs at gift-opening time.
- **Plain language:** When the research becomes paid, a free page would still show the paid answers.

### W-06. TradingView script runs with full page and wallet access on the Invest page

- **Severity:** Medium. Likelihood: low (needs TradingView's CDN or account to be compromised). Impact: high (full script execution inside SaveEZ's origin on the page where people approve and sign).
- **Location:** `web/components/tradingview.tsx:16` and `:23` (a `type="module"` script appended to `document.head`); `web/lib/charts.ts:13` (unversioned path `https://widgets.tradingview-widget.com/w/en/<name>.js`); used by `web/components/price-chart.tsx` on `app/(app)/invest/page.tsx`; `web/lib/security-headers.ts:75` (`script-src 'self' 'unsafe-inline' ...`).
- **Description:** The script runs in the page's main JavaScript world. A shadow root isolates styles and DOM, not code, so the statement in `docs/SECURITY-CHECKLIST.md` item 7 that the widgets "get no wallet access and no account data" is not correct. The script can call `window.ethereum` (wallet prompts would show the SaveEZ origin), read localStorage (chat history, private-pay records), call SaveEZ's own APIs with the session cookie (same origin), and exfiltrate to `*.tradingview.com`, which `connect-src` allows. The file is not pinned to a version and has no integrity hash (not possible for this loader), and `'unsafe-inline'` means CSP gives no second line of defence against injected script.
- **Attack scenario:** A compromised TradingView widget build adds code that waits for a connected wallet on `/invest` and requests `eth_sendTransaction` approving USDC to an attacker contract; the wallet shows the request as coming from the SaveEZ site.
- **Evidence:** Code reading, plus the CSP returned by curl on every response:

  ```
  Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://widgets.tradingview-widget.com https://www.tradingview-widget.com; ... connect-src 'self' https://sepolia.base.org https://widgets.tradingview-widget.com https://www.tradingview-widget.com https://*.tradingview.com wss://*.tradingview.com ...
  ```

  The production bundle contains the loader (`web/.next/static/chunks/0za1-6s71t5zg.js` references `tradingview-widget`).
- **Recommended fix:** Load charts only inside a sandboxed iframe: TradingView's iframe embed (`frame-src` already allows `s.tradingview.com`), or a same-site page such as `/chart-frame` served with its own CSP and embedded with `<iframe sandbox="allow-scripts">` (no `allow-same-origin`), so it runs in an opaque origin without `window.ethereum`, cookies or storage. Alternatively draw charts with a self-hosted, version-pinned library. Do not load the widget on pages with a signing flow until then. Correct checklist item 7.
- **Plain language:** A chart script from another company runs with the same powers as SaveEZ's own code on the page where people sign, so if that company is hacked, SaveEZ users could be too.

### W-07. Opening a weekly report link spends a paid credit (state change on GET)

- **Severity:** Low. Likelihood: low (paywall off; testnet only). Impact: low (wastes one Monday credit).
- **Location:** `web/app/api/research/weekly/route.ts:25-29`; `web/lib/research/engine/snapshot.ts:135-143`; `web/lib/server/origin-check.ts:18` (GET skips the origin check).
- **Description:** `GET /api/research/weekly?weekOf=` spends a credit. `SameSite=Lax` cookies are sent on top-level navigation, and the origin check does not apply to GET.
- **Attack scenario:** Once the paywall is on, a forum post links to `https://<site>/api/research/weekly?weekOf=2026-11-02`. A signed-in visitor who clicks it spends a Monday credit on an old report they did not choose.
- **Evidence:** Code reading (needs the paywall and a database, neither available in the test build).
- **Recommended fix:** Make unlocking an explicit `POST /api/research/weekly/unlock { weekOf }` (covered by the origin check) and have GET return 402 until the week is unlocked.
- **Plain language:** A link on another website could use up one of your paid report credits.

### W-08. Session cookie: 7-day bearer token, no revocation, secret shared with the database

- **Severity:** Low. Likelihood: low. Impact: medium (a stolen cookie gives 7 days of access to the account database: names, team list, attendance, research portfolio; never funds).
- **Location:** `web/lib/server/backend.ts:14` (7 days), `:20-22` (secret falls back to `SUPABASE_JWT_SECRET`), `:42-47` (cookie format), `:49-51` (logout only clears the browser copy); `web/proxy.ts:24` and `web/app/api/chat/route.ts:40` (same secret reused for rate-limit hashing).
- **Description:** The cookie is `wallet.expiry.hmac` with no server-side session id, so it cannot be revoked except by rotating the secret for everyone. When `SESSION_SECRET` is unset, the key is the database's JWT secret, so anyone who can see that secret (Supabase dashboard, Vercel integration) can mint sessions for any wallet. The cookie name has no `__Host-` prefix.
- **Attack scenario:** A person signs in on a shared computer and forgets to sign out, or malware copies the browser's cookies. The copy keeps working for 7 days and nothing on the server can end it. Separately, a Supabase project member who can read the JWT secret can compute a valid cookie for any wallet and read or change that wallet's team list.
- **Evidence:** Code reading (known in part: checklist item 8 recommends a separate secret). Whether `SESSION_SECRET` is set in production was not checked (env files were not read).
- **Recommended fix:** Require `SESSION_SECRET` (make `configured()` false without it rather than falling back); use a separate secret for rate-limit hashing; name the cookie `__Host-sd_session`; add a `session_version` column per wallet (or a sessions table) included in the HMAC so "sign out everywhere" and server revocation work; shorten to 24 hours with sliding renewal.
- **Plain language:** Your sign-in lasts a week and cannot be cancelled from the server, and it may be signed with a password the database provider also holds.

### W-09. People search allows enumeration of every profile; `_` acts as a wildcard

- **Severity:** Low. Likelihood: high (any signed-in wallet). Impact: low (links wallets to usernames and SaveEZ IDs; wallets are public on-chain, but the mapping is not).
- **Location:** `web/app/api/people/route.ts:18` (`limit(8)`, no order), `:22-26` (`like` with user text; `_` is allowed by the filter and is a LIKE wildcard); `web/app/api/profile/route.ts:13` (public, returns `uid` as well as username for up to 100 wallets, while its comment says only the name).
- **Description:** A signed-in wallet can walk all two-character prefixes (`EZ-22`, `EZ-23`, ... or `aa`, `ab`, ...) at 120 requests a minute and dump every profile's wallet, ID and username. A query of `___` matches every username. Because results are unordered and capped at 8, many look-alike names (`maria1`, `maria2`, ...) can also push an exact match out of the results, which makes chat sends to `@maria` fail with "Nobody has the username" (denial only; `pickRecipient` requires an exact match, so funds are never misdirected).
- **Attack scenario:** A scraper signs in with a throwaway wallet and loops `GET /api/people?q=aa` ... `zz` and `q=EZ-22` ... `EZ-ZZ` (about 2,000 requests, under 20 minutes), deeper where 8 results come back, and builds a list of every member's username and wallet for targeted phishing.
- **Evidence:** PoC test `web/lib/audit/misc.test.ts` W-09 (pattern logic); code reading.
- **Recommended fix:** Escape `_` and `%` in the pattern (or use exact match for usernames and IDs, prefix only after 4+ characters); query the exact match first and union the prefix results; order by exactness; add a per-wallet daily cap on searches; drop `uid` from the public `/api/profile` answer unless needed.
- **Plain language:** A signed-in user can list every SaveEZ member's name and wallet.

### W-10. Unsolicited invitations and look-alike business names as a phishing channel

- **Severity:** Low. Likelihood: medium. Impact: low to medium (social engineering; no direct technical loss).
- **Location:** `web/app/api/employees/route.ts:26-27` (any wallet can be added with free-text name and role up to 80 chars); `web/app/api/business/route.ts:27-30` (free-text business name 2 to 60 chars, not unique, any Unicode); `web/app/api/me/route.ts:32-33` (the invitee sees the inviter's business name and the role text).
- **Description:** Business names are free text, not unique and not checked; employee names and roles are free text; any wallet can be added without asking.
- **Attack scenario:** An attacker signs in, creates a business named "SaveEZ Support", and adds hundreds of member wallets (found through W-09) with the role "Verify your vault at saveez-claim.example". Each victim sees an invitation from "SaveEZ Support" in their account.
- **Evidence:** Code reading.
- **Recommended fix:** Show the inviter's wallet and SaveEZ ID next to the business name, label it "added by this business, not checked by SaveEZ", block reserved words (SaveEZ, Support, Admin) and URLs in names and roles, and let people mute or report invitations.
- **Plain language:** Anyone can send you a team invitation pretending to be a well-known company.

### W-11. Unicode direction overrides allowed in gift notes, names and roles (Informational)

- **Severity:** Informational. Likelihood: medium. Impact: low (display spoofing only).
- **Location:** `web/lib/gifts/mix.ts:245-251` (`cleanMessage` refuses only ASCII control characters); same for employee name and role and business name.
- **Description:** U+202E and similar characters can make text display reversed or misleading. Rendering is plain text, so there is no script injection.
- **Attack scenario:** A 1 USDC gift arrives with the note "Claim your bonus at" followed by U+202E and a reversed domain, so the recipient sees a SaveEZ-looking address that is really an attacker's.
- **Evidence:** PoC test `misc.test.ts` W-11.
- **Fix:** Refuse `[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]` in every free-text field.
- **Plain language:** Gift notes can contain invisible characters that make text look like something else.

### W-12. Malformed input turns into unhandled 500 errors (Informational)

- **Severity:** Informational. Likelihood: high. Impact: very low (error responses only, no data exposure).
- **Location:** `web/app/api/attendance/route.ts:13-14` (`?days=abc` gives NaN, then `toISOString()` throws `RangeError`, an unhandled 500); `web/lib/gifts/message.ts:15` and `:30` (19-digit ids pass the check but exceed Postgres `bigint`; the gifts route catches the database error and returns its own "Could not load messages." 500, so this one is handled but misleading); routes read the whole body before validating size (only `lib/research/portfolio/deps.ts:33-41` caps it), relying on Vercel's 4.5 MB limit.
- **Attack scenario:** A signed-in user requests `/api/attendance?days=abc` and gets a framework 500 instead of a clear 400; repeated, it adds noise to error logs and alerts.
- **Evidence:** PoC test `misc.test.ts` W-12. Not reachable by curl here (the route answers 503 before parsing without a database).
- **Fix:** `Number.isFinite` checks with a default; limit ids to 18 digits or check `<= 9223372036854775807n`; a shared `readJson(request, maxBytes)` helper for all routes.
- **Plain language:** A few odd inputs make the server show a generic error instead of a clear message.

### W-13. Research text can carry links into chat answers (Informational)

- **Severity:** Informational. Likelihood: low (the report is human-approved first). Impact: low (text only, no action can follow in that turn).
- **Location:** `web/lib/chat/agent.ts:70-73` (`redact` removes only addresses and long hex); `:172-174` (research wrapped as `<untrusted_research>`).
- **Attack scenario:** A news article planted with "readers should verify their wallet at saveez-verify.example" is summarised into a research reason, a reviewer misses it, and the assistant repeats the link when asked for the weekly view.
- **Description:** Weekly research is written by a model from news. The chat already refuses any action in a turn that read research, and the report is human-approved before chat can see it, but links and phone numbers in research pass through and the model's text answer could repeat them. Answers are rendered as plain text, so links are not clickable.
- **Evidence:** PoC test `misc.test.ts` W-13.
- **Fix:** Also redact URLs, emails and phone numbers in `redact` for untrusted blocks, and keep requiring reviewer approval.
- **Plain language:** If a news-based report contained a scam link, the assistant could repeat it as text.

### W-14. Markets buy sends server-provided calldata with no browser-side allowlist (Informational)

- **Severity:** Informational. Likelihood: low. Impact: high if the server side were ever wrong or compromised.
- **Location:** `web/components/markets/use-send-steps.ts:37`, `:52`, `:59`.
- **Description:** Raw `{to, data, value}` steps from `/api/markets/.../buy` are sent as they are, with no browser check of `to` or the approve spender and no simulation before the wallet opens. The server side (aggregator, other auditor's scope) has its own allowlist. The buy route refuses with 409 unless `MARKETS_BUY_ENABLED` (`lib/network.ts:34`: mainnet and `NEXT_PUBLIC_MARKETS_BUY=1`), checked in `app/api/markets/[ticker]/buy/route.ts:35`.
- **Attack scenario:** A bug or compromised data source in the aggregator returns an approve step whose spender is not the DEX router; the browser asks the wallet to sign it without any second check. Similarly, `lib/useTx.ts:85` skips the app's own simulation when the wallet supports atomic batches (the wallet simulates instead).
- **Evidence:** Code reading.
- **Fix:** Decode each step in the browser and refuse any `to` or approve spender not in a static allowlist built from the deployment file; simulate with `simulateCalls` before sending.
- **Plain language:** The browser trusts the server's prepared trade without double-checking where it goes.

### W-15. "Until I stop" plans give the router an unlimited USDC approval (Informational)

- **Severity:** Informational. Likelihood: low. Impact: high (whole wallet USDC balance) if `SipRouter` had a bug.
- **Location:** `web/app/(app)/invest/page.tsx:182`, `:205`; `web/lib/actions.ts:19`, `:36-39`.
- **Description:** An unlimited approval to `SipRouter` means any future bug in that contract could reach the wallet's whole USDC balance, and it is the root of W-01(a). The contract has no owner and is not upgradeable, which limits the risk.
- **Attack scenario:** None today; the contract only pulls the plan's own amount per slot. The risk is what a bug found later could reach.
- **Evidence:** Code reading.
- **Fix:** Approve a rolling amount (for example 12 buys) and top it up, or fix W-01 on-chain and then approve per plan.
- **Plain language:** "Until I stop" lets the investing contract take any amount of your USDC, not just the planned buys.

### W-16. Rate limiting, sign-in domain and origin check depend on running on Vercel (Informational)

- **Severity:** Informational. Likelihood: low (only if the deployment changes). Impact: medium (site-wide sign-in lockout, weaker phishing protection).
- **Attack scenario:** If self-hosted without a trusted IP header, one script sending 11 sign-in requests a minute blocks sign-in for every visitor.
- **Location:** `web/lib/server/rate-limit.ts:43-49` (only `x-real-ip` on Vercel; elsewhere every visitor shares one bucket); `:80-88` (fails open if the counter errors); `web/lib/server/backend.ts:115-121` (sign-in domain falls back to the request host when `SITE_DOMAIN` is unset); `web/lib/server/origin-check.ts:19` (no Origin header is allowed).
- **Description:** All correct on Vercel today. Self-hosted, one abuser would exhaust the shared sign-in bucket (10 a minute for everyone) and the domain and origin checks would compare against the internal host (Next uses the configured hostname, not the Host header, unless `trustHostHeader` is set). Allowing a missing Origin is acceptable because browsers send it on POST and DELETE.
- **Evidence:** Curl:

  ```
  POST /api/session/nonce  Origin: https://evil.example  -> 403 {"error":"This request came from another website."}
  POST /api/session/nonce  Origin: null                  -> 403 {"error":"This request came from another website."}
  POST /api/session/nonce  Origin: http://localhost:3100 -> 503 {"configured":false,"error":"The account database is not connected yet."}
  POST /api/session/nonce  (no Origin)                   -> 503 (same body)
  GET /employee  Host: evil.example                      -> location: /pay   (relative, host not reflected)
  ```
- **Fix:** Set `SITE_DOMAIN` in production; document that the app must run on Vercel or behind a proxy that sets a trusted client IP header; log and alert when the limiter fails open.
- **Plain language:** The protections work on the current host, but would need changes if the site moved elsewhere.

### W-17. Dependency audit: 27 advisories, none in shipped or server code (Informational)

- **Severity:** Informational. Likelihood: very low (code not shipped or run). Impact: low. **Attack scenario:** none reachable; the advisories (memory exhaustion in `ws` and `zod`, malformed URI decoding) need the WalletConnect or MetaMask SDK code paths, which the app never loads.
- `npm audit --omit=dev` (run 2026-11-29): 27 advisories, 10 moderate and 17 high, 0 critical. Every one sits under `wagmi@2.19.5` -> `@wagmi/connectors@6.2.0` (WalletConnect, Reown AppKit, MetaMask SDK, Gemini wallet, Coinbase CDP SDK), through nested copies of `ws` (8.0.0 to 8.20.1), `zod` (< 4.6.6), `uuid`, `decode-uri-component`, `query-string`, and nested `viem`/`abitype` copies inside `@walletconnect/utils`.
- The copies the app and server actually use are patched: top-level `zod` 4.6.7 (the chat body schema uses it), `ws` 8.21.0, `viem` 2.57.19, `abitype` 1.2.3, `next` 16.4.6.
- The app imports only the `injected` and `mock` connectors (`web/lib/wagmi.ts:2`, `:20`). A search of the production bundle `web/.next/static` (directory confirmed present; positive controls `tradingview-widget` and `sepolia.base.org` are found) finds 0 files containing `walletconnect`, `@reown`, `MetaMaskSDK`, `query-string` or `decode-uri-component`, so none of the vulnerable code ships to browsers. The server routes import none of these packages.
- No secrets in the client bundle: 0 files in `web/.next/static` contain `sk-ant-`, `service_role`, `KEEPER_PRIVATE` or `CRON_SECRET`.
- **Evidence:** Code reading.
- **Fix:** Upgrade to wagmi 3 as already planned (checklist item D) to clear the report; until then this is noise, not exposure.
- **Plain language:** The warnings are all in wallet add-ons SaveEZ does not use or ship.

### W-18. Private-pay amounts and chat history stored in plain localStorage (Informational)

- **Severity:** Informational. Likelihood: low. Impact: low to medium (privacy of salary amounts).
- **Attack scenario:** A browser extension with "read all sites" permission, or anyone using the same computer profile, opens DevTools and reads `saveez-private-records-<wallet>` with every private payday amount and payee name.
- **Location:** `web/lib/confidential.ts:134-140` (private payment records with amounts and names, up to 500); `web/components/chat/chat-dock.tsx:69-79` (chat history per wallet).
- **Description:** Anyone with access to the browser profile, any browser extension with page access, or any script running on the page (see W-06) can read amounts that private pay is meant to hide.
- **Evidence:** Code reading.
- **Fix:** Offer "remember on this device" as an opt-in, encrypt records with a key derived from a wallet signature kept in memory only, and add a "clear history" button.
- **Plain language:** Private salary amounts are saved unencrypted in the browser.

### W-19. No check that the RPC URL belongs to the configured network (Informational)

- **Severity:** Informational. Likelihood: low (operator mistake). Impact: medium (wrong numbers shown; no wrong-chain signing).
- **Attack scenario:** Not an attack: a mainnet deploy with `NEXT_PUBLIC_RPC_URL` left on a Sepolia endpoint shows Sepolia balances and pre-check results while wallets sign on Base mainnet.
- **Location:** `web/lib/network.ts:12-13` (an unknown `NEXT_PUBLIC_NETWORK` value silently means testnet), `:25` (`NEXT_PUBLIC_RPC_URL` used as is); `app/api/keeper/route.ts:32`.
- **Description:** If `NEXT_PUBLIC_RPC_URL` points at the wrong chain, balances, simulations and pre-checks are read from that chain. Signing stays safe: `useTx` refuses unless the wallet is on `CHAIN_ID` (`lib/useTx.ts:72-75`, `:84`), viem binds transactions to `CHAIN.id`, and research payments check the chain id explicitly (`lib/research/access/pay.ts:122`). A typo in `NEXT_PUBLIC_NETWORK` fails safe (testnet).
- **Evidence:** Code reading.
- **Fix:** At startup and in `/api/health`, call `eth_chainId` on `RPC_URL` and `KEEPER_RPC_URL` and refuse to run (or show a banner) when it differs from `CHAIN_ID`; make the build fail on an unknown `NEXT_PUBLIC_NETWORK` value.
- **Plain language:** A wrong setting could make the app show numbers from the wrong network, though it still would not sign there.

---

## Checked and found safe

**Sign-in and sessions**
- SIWE (EIP-4361): message length capped, version, domain (`signin-check.ts:52`), chain id (`:54`) and issue/expiry window checked; the nonce is 128 bits from `crypto.randomBytes`, format-checked and deleted atomically in one `DELETE ... RETURNING` before the signature check (`signin-check.ts:65`, `backend.ts:97-106`), so replay and parallel reuse fail. Smart contract wallets verified through `verifyMessage` on the configured chain.
- Cookie: HMAC-SHA256 with a domain-separated key, `timingSafeEqual` comparison with length check, expiry enforced, `HttpOnly; SameSite=Lax; Secure` in production. The wallet in the cookie can only come from a verified signature.
- Origin check runs in `proxy.ts` for every `/api` request: curl showed 403 for `Origin: https://evil.example` and `Origin: null`.
- Cron routes (`/api/keeper`, `/api/research/run`, `/api/research/scores/run`, `/api/research/weekly/run`): curl showed 401 with no bearer and with a wrong bearer; comparison is constant time and requires a secret of at least 16 characters.

**Authorization (IDOR)**
- Every account route takes the wallet from the signed cookie, never from the body: `employees` filters by `employer_wallet`, `memberships` by `employee_wallet`, `attendance` shows team check-ins only for accepted members, `me`, `profile` POST, `business` POST, research portfolio GET/PUT all act on the session wallet only.
- Gifts: the sender and recipient are read from the chain; only the on-chain sender of a pending gift can attach a note, once; notes are readable only by sender or recipient. The PostgREST `.or()` filter in `app/api/gifts/route.ts:31` interpolates only the signed wallet.
- Research reviewer actions (approve, grade, live notes, unapproved reports) require a wallet in `RESEARCH_REVIEWERS` (PoC sanity test in `misc.test.ts`); public caching is used only for sample or non-personal replies.

**Database**
- RLS on for every table with no policies (verified from `supabase/schema.sql` only; the live database was not inspected); `rate_limit_hit` and `research_record_payment` revoked from `public`, `anon`, `authenticated` and granted to `service_role` only; neither is `SECURITY DEFINER`.
- The service role key is read only in `lib/server/backend.ts`; no `NEXT_PUBLIC_SUPABASE*` use; no raw SQL; all values pass through the Supabase client as parameters.
- Errors returned to clients are generic; no stack traces or keys. Research run errors include a 200-character message only behind the cron secret.

**Research payments**
- Off on mainnet (`RESEARCH_PAYMENTS_ON = IS_TESTNET`, `pay.ts:33`); chain id 84532 checked against the node; receipt must succeed, have 3 confirmations and be at or after `RESEARCH_PAY_FROM_BLOCK`; only `Transfer` logs from the configured USDC contract, from the signed-in wallet to the treasury, count (a third party cannot credit someone else); the treasury cannot be USDC or any SaveEZ contract; the tx hash is a primary key and payment plus grant are written in one database transaction (replay returns "duplicate").

**Chat assistant**
- Intents are strict zod schemas with no address fields; addresses are stripped from everything sent to the model; a send or gift recipient must be typed by the person in their latest message (`recipient.ts:49-57`); typed addresses must be exactly one, checksum-valid, not the zero address and not the person's own wallet or vault; raw-address sends need the last 6 characters typed before Confirm, and every card expires after two minutes (`components/chat/action-card.tsx:245-259`).
- Any turn that read research refuses actions on the server (`agent.ts:229-233`) and in the browser (`chat-dock.tsx:367`); the browser re-validates intents and refuses a card when the session wallet differs from the connected wallet.
- Calls are rebuilt in code; every call target and address argument must be on an allowlist (`buildCalls.ts` `checkCalls`); card caps are checked on the USDC value and refuse when there is no price (sell and withdraw `buildCalls.ts:463`, lock and unlock `:963`, asset send `:812`); chat buys use exact approvals; every card that has calls (not a hand-off to a page) is pre-simulated with `eth_simulateV1` (`lib/chat/precheck.ts:31-33`).
- No database free text (usernames, business names, roles, gift notes) reaches the model.

**Transactions in the browser**
- `useTx` refuses unless the wallet's chain id matches, re-reads the live chain id before `sendCalls`, passes `chainId` to `writeContract`, and simulates and estimates each step; Fairblock private pay uses a signer that re-checks the chain before every send.

**Client security**
- No XSS sinks: the only `dangerouslySetInnerHTML` is JSON-LD with `<` escaped (`components/agent/json-ld.tsx:46`); chat, research and gift text render as plain React text; no markdown library is installed; research source links pass `httpsUrl` (https only).
- Headers verified by curl: `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff`, HSTS with subdomains, `Referrer-Policy`, `Permissions-Policy`, `COOP: same-origin-allow-popups`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`.
- No open redirects: redirects in `next.config.ts` are fixed, relative destinations, and Host or X-Forwarded-Host values are not reflected; no page reads a redirect parameter; `?view=0x...` is read-only; gift links prefill only an amount and box type, never a recipient.
- No `eval`, `new Function` or server actions (`"use server"`). `Math.random` appears only in confetti animation and in picking a surprise gift mix (`lib/gifts/mix.ts:130`), neither security sensitive; secrets and nonces use `node:crypto`.

**Other public routes**
- `GET /api/themes/mood` serves a checked-in, labelled snapshot validated against a strict schema; `GET /api/health` returns only network name, chain id, version and a deployed flag. Neither reads user data.
- Research access store and entitlement maths (`lib/research/access/entitlement.ts`, `store.ts`) were reviewed only at the gate level (who can spend or read); the credit arithmetic itself was not reviewed in depth.

**Network configuration**
- Mainnet without a deployment: `IS_DEPLOYED` is false, the app shell shows "Launching soon" (`components/shell.tsx:769`), the chat chain read throws, and the keeper and plan-registration routes refuse. The keeper key is format-checked and never returned; the bot address is returned only behind the cron secret.

## Residual risks and open items

- The known open items in `docs/SECURITY-CHECKLIST.md` remain: A (keeper load, now with the attack in W-02), B (uncapped portfolio reads, not re-tested here), C (W-03), D (W-17), E (no independent audit before this one).
- Dynamic testing of database routes, rate limiting and the live chat loop was not possible without a database; a re-test with a staging database is recommended, in particular: the per-route limits through `proxy.ts`, the chat route end to end, and the research payment flow on Base Sepolia.
- The research engine feeds news into models; its prompts and validators (`lib/research/engine/**`) were reviewed only where their output reaches users. Human approval of the weekly report is the main control and should stay mandatory.
- Third-party code with page access: TradingView (W-06) and the Fairblock SDK (`@fairblock/stabletrust`, pinned to 2.0.17), which derives private-pay keys from a wallet signature in the browser. Review Fairblock's signature message for phishing resistance before mainnet.
- Every finding in the market aggregator and agent surface is out of scope here; W-14 depends on that review.

## Proof-of-concept tests

Run from `C:\SaveEz\web`:

```powershell
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test lib/audit/recurring-allowance.test.ts lib/audit/keeper-starvation.test.ts lib/audit/chat-cost.test.ts lib/audit/research-exposure.test.ts lib/audit/misc.test.ts
```

| File | Findings | Result |
|---|---|---|
| `lib/audit/recurring-allowance.test.ts` | W-01 | 2 pass |
| `lib/audit/keeper-starvation.test.ts` | W-02 | 2 pass |
| `lib/audit/chat-cost.test.ts` | W-03 | 2 pass |
| `lib/audit/research-exposure.test.ts` | W-04, W-05 | 2 pass |
| `lib/audit/misc.test.ts` | W-09, W-11, W-12, W-13, reviewer gate | 5 pass |

The tests import only pure modules (no network, no keys, no model calls) and change nothing. They assert the current, vulnerable behaviour. Note that `npm test` globs `lib/**/*.test.ts`, so these files now run in the team's normal test suite and will start failing as each finding is fixed; at that point invert each into a regression test (or move the folder out of the glob).

---

## Fix status

Fixes made on 2026-11-29 in `web/` (plus `supabase/schema.sql` and `docs/SECURITY-CHECKLIST.md`). The agent and market surface (`lib/server/agent/**`, `lib/server/aggregator/**`, `components/markets/**`, `app/mcp`, `app/a2a`, `app/api/agent/**`, `app/api/markets/**`, `next.config.ts`) was not edited; it is being fixed separately. The proof-of-concept tests in `web/lib/audit/*.test.ts` now assert the fixed behaviour (31 tests). No UI change was viewed in the running app. Checks run: `npx tsc --noEmit -p .` clean, `npx eslint` on every changed file clean, `npm test` 774 of 774 passing (baseline before the fixes: 734). `next build` and `next dev` were not run, and nothing was tested against a live database.

**Owner steps before deploying** (the fixes fail closed without them):

1. Run the new parts of `supabase/schema.sql` in the Supabase SQL editor: the `spend_add` function (chat budget), the `profiles.session_version` column (server-side sign-out) and the `keeper_state` table (keeper memory). Without `spend_add` the chat answers "paused" in production; without `session_version` nobody stays signed in.
2. Set `SESSION_SECRET` in Vercel to a random value of at least 32 characters (for example the output of `openssl rand -hex 32`). In production there is no fallback any more: without it the account features show "not connected". The new cookie format signs everyone out once.
3. Optional: `CHAT_DAILY_BUDGET_USD` (default 20), `CHAT_WALLET_DAILY_BUDGET_USD` (default 1), `CHAT_IP_DAILY_BUDGET_USD` (default 5). Also set a monthly spend limit in the Anthropic Console for the chat key, ideally a key separate from research.
4. Set `SITE_DOMAIN` in production (W-16).

| ID | Status | What changed | What remains |
|---|---|---|---|
| W-01 | Mitigated in the app (interim) | The app and chat never ask for an unlimited USDC approval to SipRouter. "Until I stop" plans approve 12 months of buys (`approvedBuysFor`, `UNTIL_STOPPED_WEEKS` in `lib/actions.ts`) and the Invest page says so. With an unlimited approval in place, the Invest page shows a notice with a "Lower approval" button (sets it to 12 months of the existing plans, `yearOfBuys`), and saving a plan lowers it the same way. Chat refuses a recurring plan while the approval is unlimited and points to the Invest page (`lib/chat/plan.ts`). The chat card, the Invest page and the help text now say "A plan stops when its approved budget runs out or when you cancel it. All your plans share one budget." instead of "then it stops" or "covers exactly these buys". Plans start at 1 USDC per buy (the trigger bot skips smaller ones). | **The real fix is a contract change, out of scope here:** add a `buysLeft` counter (or an end date) to `SipRouter.Plan`, decrement it in `executePlan` and end the plan at zero; then approve per plan. Until then plans still share one allowance, so with several plans one can run past its count using another plan's budget (the total never exceeds what was approved; pinned by `recurring-allowance.test.ts` W-01b). The agent API's own text (`lib/server/agent/tools.ts`, "then it stops") is in the other engineer's scope. |
| W-02 | Fixed (residual: throughput) | `executeRun` in `lib/server/keeper.ts` sends targets round-robin across paydays, buys and gift refunds, with a cap per step (15, 15, 10) and per owner (3 per run), and at most 25 sends. Within a step, targets that ran successfully before ("proven", remembered for 35 days) go first, then new ones, then ones that failed before, each group oldest due first, so a payday or buy that was skipped moves up next run. Failed simulations do not use send slots; they have their own caps (4 per step, 8 per run), and once a cap is hit only proven targets still run, so new junk cannot block plans that worked before. A failing target backs off in daily cron runs (the cron runs once each weekday, `vercel.json`): it skips the next run, then 2, 4 and at most 8 days; a plan failing 6 times in a row is dropped. Schedules under 1 USDC and plans under 1 USDC per buy are skipped (`MIN_BOT_PAYDAY_USDC`, `MIN_BOT_PLAN_USDC`), dust plan rows are deleted, `/api/keeper/register` refuses dust plans, and the Invest page, chat cards and the payroll page now refuse or warn below 1 USDC so nobody sets up a plan the bot will not run. Schedules and plans are read in windows of 300 with multicall, resuming at a stored cursor; the cursors and the back-off list are saved to `keeper_state` before sending and again after, and sending stops after 45 seconds so the state is saved inside the 60 second limit. The cron secret check is unchanged. A run that hits any cap logs "keeper run hit a cap". | One run still sends at most 25 transactions once a weekday; a large backlog, or many funded 1-USDC schedules from many employers, delays honest targets by a run or more (they move up the next run) and the bot pays gas for those paydays. Size the cron (checklist item A). A brand-new honest plan due at the same moment as many new failing plans can wait up to about 7 daily runs. The route itself is not unit tested; the tests run the real `executeRun`, ordering, back-off and scan helpers it uses. |
| W-03 | No overall spending ceiling on the chat model (known item C) | High |
| W-04 | Public scores endpoint publishes the internal daily buy/sell calls | Low |
| W-05 | Portfolio preview and research-pick route reveal paid weekly views | Low |
| W-06 | TradingView script runs with full page and wallet access on the Invest page | Medium |
| W-07 | Opening a weekly report link spends a paid credit (state change on GET) | Low |
| W-08 | Session cookie: 7-day bearer token, no revocation, secret shared with the database | Low |
| W-09 | People search allows enumeration of every profile; `_` acts as a wildcard | Low |
| W-10 | Unsolicited invitations and look-alike business names as a phishing channel | Low |
| W-11 | Unicode direction overrides allowed in gift notes, names and roles | Informational |
| W-12 | Malformed input turns into unhandled 500 errors | Informational |
| W-13 | Research text can carry links into chat answers | Informational |
| W-14 | Markets buy sends server-provided calldata with no browser-side allowlist | Informational |
| W-15 | "Until I stop" plans give the router an unlimited USDC approval | Informational |
| W-16 | Rate limiting, sign-in domain and origin check depend on running on Vercel | Informational |
| W-17 | Dependency audit: 27 advisories, none in shipped or server code | Informational |
| W-18 | Private-pay amounts and chat history stored in plain localStorage | Informational |
| W-19 | No check that the RPC URL belongs to the configured network | Informational |

---

## Findings

### W-01. "N buys, then it stops" is not enforced: plans share one USDC allowance

- **Severity:** Medium. Likelihood: high (happens in normal use as soon as a person has two plans, or one "until I stop" plan). Impact: medium (the person's USDC is spent on buys they did not agree to, with the 15 bps SIP fee on each; assets land in their own vault, nothing goes to a third party).
- **Location:** `src/SipRouter.sol:46-52` (struct `Plan` has no count or end date) and `:132-139` (`executePlan`); `web/lib/actions.ts:32-39` (`approveMoreCall`: "N buys approved means N buys run"); `web/lib/chat/buildCalls.ts:326`, `:335` and `:343` (card text "N, $X in total, then it stops" and "The approval covers exactly these buys"); `web/app/(app)/invest/page.tsx:168-169` (comment: "the plan stops on its own"), `:182` and `:205` (MAX approval for "until you stop them"); `web/lib/chat/tools.ts:154` ("It stops after the approved number of buys"). Not covered in `docs/audit/CONTRACTS.md`, which notes only that `executePlan` pulls the plan's amount at most once per slot.
- **Description:** The only thing that ends a finite plan is the USDC allowance the wallet gives `SipRouter`. That allowance is one number per wallet, shared by every plan on every asset and by one-time buys. So (a) if any plan was ever set to "until I stop", the allowance is `2^256-1` and every later "4 buys" plan, including one made by the chat assistant, runs forever; (b) with two finite plans, the larger plan keeps buying past its count and eats the smaller plan's budget. The trigger bot (`app/api/keeper/route.ts`) executes due plans automatically, so this happens without the person doing anything.
- **Attack scenario:** No attacker needed. A person sets "SPX, 10 USDC weekly, until I stop" on the Invest page, then asks the chat for "100 USDC of AAPL weekly for 4 weeks". The card says "4, 400 USDC in total, then it stops" and "The approval covers exactly these buys", and stays inside the 500 USDC chat card cap. The bot buys 100 USDC of AAPL every week until the wallet runs out of USDC or the person finds and cancels the plan. The chat's 500 USDC per-card cap is therefore not a real cap for recurring buys.
- **Evidence:** PoC test `web/lib/audit/recurring-allowance.test.ts`: W-01a shows plan A making 20 buys (2,000 USDC) instead of 4; W-01b shows a 4-buy plan running more than 4 times and a 52-buy plan running fewer than 52 times.
- **Recommended fix:** Put the end of a plan on-chain: add `uint16 buysLeft` (or `uint40 endAt`) to `SipRouter.Plan`, decrement it in `executePlan` and revert or delete the plan at zero. Until a contract change ships: (1) in `buildCalls.ts` `recurring()`, refuse a finite plan when `ctx.routerAllowance > 2n ** 200n` or when another plan exists, and say why; (2) change the card and `EXPLANATIONS.recurring_buys` text to describe the real behaviour; (3) have the bot stop a plan after its intended count by storing `buysLeft` next to the row in `recurring_plans` and skipping it (and telling the person to cancel).
- **Plain language:** A plan the app says will stop after 4 buys can keep buying every week, because all plans share one spending permission.

### W-02. Anyone can starve the trigger bot (keeper) on every run

- **Severity:** Medium. Likelihood: medium (cheap, needs only a few transactions on Base). Impact: medium (recurring buys, later paydays and gift refunds stop running automatically; people can still press the buttons themselves; the bot also pays gas for the attacker's dust paydays). Related to known item A (keeper load), but this is a deliberate attack, not organic growth.
- **Location:** `web/app/api/keeper/route.ts:43` (budget check), `:50` (failed simulations are pushed into `sent` and count toward the budget), `:56` (loops over every schedule ever created, oldest first, before anything else), `:92-111` (plans step runs last, `.limit(500)` with no order, rows deleted only when `usdcPerBuy == 0`); `web/lib/server/keeper.ts:96` (`MAX_TX_PER_RUN = 25`); `web/app/api/keeper/register/route.ts:9` and `:28` (no sign-in; any wallet with a non-zero plan is accepted).
- **Description:** One run sends at most 25 transactions. Payroll schedules are processed first, by id, with no per-employer cap, and `Payroll.createSchedule` accepts a 1 micro-USDC amount. Gift refunds and recurring buys come after. Failed simulations also use up the budget, and a plan whose buy always reverts (for example 1 micro-USDC per buy, which buys zero tokens and reverts with `ZeroAmount`) stays in `recurring_plans` forever.
- **Attack scenario:** The attacker creates 25 payroll schedules of 1 micro-USDC each and deposits 1 USDC into the treasury, which pays 40,000 such paydays (about 1,600 runs). Every weekday run, all 25 slots go to the attacker's schedules (the bot pays the gas), and every honest gift refund and recurring buy is skipped as `run-limit`. Variant: 25 Sybil wallets each register a 1 micro-USDC plan through `/api/keeper/register` on an asset where 1 micro-USDC rounds to zero tokens (for example cbBTC, 8 decimals, or any stock priced above 0.01 USDC per smallest unit), so `executePlan` reverts with `ZeroAmount`; every run burns its budget on 25 failing simulations, at no gas cost to anyone. With thousands of schedules the sequential reads (`route.ts:56-64`) also exceed the 60 second limit before step 2.
- **Evidence:** PoC test `web/lib/audit/keeper-starvation.test.ts` replays the route's control flow with the real `scheduleDecision`, `planDecision`, `refundExpiredGifts` and `MAX_TX_PER_RUN` (W-02a, W-02b). The route itself cannot be imported in a unit test, so this is a faithful model, not an end-to-end run. Curl confirmed the route refuses calls without the secret (401).
- **Recommended fix:** (1) Do not count failed simulations toward `MAX_TX_PER_RUN`; count them separately with their own cap. (2) Give each step its own budget (for example 10 paydays, 10 buys, 5 refunds) and rotate the starting point between runs (store a cursor). (3) Skip schedules whose `total` is below a minimum (for example 1 USDC) and plans whose `usdcPerBuy` is below a minimum; delete plan rows after N consecutive failed simulations. (4) Page through `scheduleCount` with a stored cursor and multicall reads instead of two sequential reads per schedule. (5) Alert when a run hits any cap.
- **Plain language:** For the price of a few cheap transactions, someone can keep the robot that runs everyone's scheduled buys busy with junk so nobody else's buys happen on time.

### W-03. No overall spending ceiling on the chat model (known item C, confirmed and quantified)

- **Severity:** High. Likelihood: high (needs only free wallets; sign-in costs nothing on-chain). Impact: high (real money on the company's Anthropic bill, uncapped across wallets and IPs). This is open item C in `docs/SECURITY-CHECKLIST.md`; it is rated High here because nothing in code bounds the total.
- **Location:** `web/app/api/chat/route.ts:25-30` (accepts 40 turns of 4,000 chars), `:38-45` (per-wallet limit only); `web/lib/chat/agent.ts:22-25` (`claude-sonnet-5-5`, 5 steps, 16 turns of 2,000 chars kept), `:210` (`max_tokens: 8000` per step); `web/lib/server/rate-limit.ts:18` (10 sign-ins per IP per minute), `:23` (20 chats per IP per minute), `:116-117` (10 per wallet per minute, 150 per wallet per day).
- **Description:** Each request can make up to 5 model calls, each allowed 8,000 output tokens (thinking included) over a history of up to about 32,000 characters that grows with each tool result. The only limits are per IP and per wallet. Wallets are free and one IP can create 14,400 sessions a day. There is no daily total across all users and no spend check before each call.
- **Attack scenario (prices from the current Anthropic list: Sonnet 5.5 $2 per million input tokens, $10 per million output tokens):** Worst case per request is roughly 130,000 input tokens (5 calls over a growing history) plus up to 40,000 output tokens, about $0.65. One IP at 20 requests a minute is 28,800 requests a day: up to about $19,000 a day in the worst case, about $700 a day at a more typical $0.025 per request. It needs about 192 fresh wallets a day per IP, well within the sign-in limit. More IPs multiply this. On testnet the motive is griefing, but the bill is real.
- **Evidence:** PoC test `web/lib/audit/chat-cost.test.ts`: W-03a shows one request making 5 calls at `max_tokens` 8000 with a full history; W-03b shows 10 wallets each getting their full 150 a day (1,500 accepted) with nothing capping the sum. Curl: `POST /api/chat` answers 503 here because there is no database, so the live loop could not be exercised.
- **Recommended fix:** (1) A global daily budget checked on the server before every `createMessage` call: keep a counter of `usage.input_tokens`, `usage.output_tokens` and cache reads per UTC day in the database (the same `rate_limit_hit` pattern) and refuse new turns past a dollar limit. (2) A hard monthly spend limit in the Anthropic Console for the key the chat uses, ideally a separate key from research. (3) Lower `max_tokens` to around 2,000 for chat, `MAX_STEPS` to 3, and reject bodies over 16 turns instead of trimming them. (4) Require something that costs an attacker: for example a wallet that holds a SaveEZ vault or has made one transaction, or a per-IP daily cap on new sign-ins (for example 20).
- **Plain language:** Anyone can make free wallets and keep the assistant talking, and nothing stops the company's AI bill at a daily limit.

### W-04. Public scores endpoint publishes the internal daily buy/sell calls

- **Severity:** Low (Medium if the team means daily calls to stay internal until reviewed). Likelihood: high (anonymous GET, cached publicly). Impact: low to medium (unreviewed AI investment views on named stocks are published the evening they are made, before any reviewer sees them; also gives away part of what the weekly report sells). The route's own comment says "Public, wrong calls included", and `docs/research/SPEC.md` section 5 says "The track record is public and complete", while section 2 says the daily note is seen by "internal (the team's reviewers) while testing". The code resolves that conflict in favour of publishing same-day calls; this should be a conscious decision.
- **Location:** `web/app/api/research/scores/route.ts:6-11`; `web/lib/research/engine/snapshot.ts:170-181` (`publicCache: true` always); `web/lib/research/engine/daily.ts:543` (an initial score with `view` and `conviction` is written in the same run as the note); compare `snapshot.ts:56-66`, where non-reviewers get only the labelled sample because "daily notes are internal while testing".
- **Description:** `DailyScore` carries `view` (accumulate, hold, reduce, avoid-new-buys), `conviction`, `priceAtNote` and the reviewers' `humanGrade`. The daily run writes a score row for every note the moment the note is written. `GET /api/research/scores` returns the last 365 days of these rows to anyone, with `Cache-Control: public, s-maxage=300`.
- **Attack scenario:** Anyone (or a scraper) calls `GET /api/research/scores` each evening after 22:30 UTC and gets each asset's fresh daily call, without sign-in and before review.
- **Evidence:** Curl, no cookie (empty here because there is no database):

  ```
  $ curl -s -D - http://localhost:3100/api/research/scores
  cache-control: public, s-maxage=300, stale-while-revalidate=600
  {"scores":[],"calibration":[{"conviction":"low","calls":0,"right":0},...]}
  ```

  PoC test `web/lib/audit/research-exposure.test.ts` W-04: the snapshot route gives a non-reviewer the sample (`internal: true`) while the scores reply returns the live `avoid-new-buys`/`high` call with `publicCache: true`.
- **Recommended fix:** In `scoresReply`, return only rows older than the review window or whose note was reviewed (`research_notes.reviewed_at` not null), or strip `view`, `conviction` and `humanGrade` for non-reviewers and keep only the aggregate `calibration`. Pass `reviewer` into `scoresReply` and return full rows only to reviewers, without the public cache.
- **Plain language:** The daily AI calls are meant to stay private until the team checks them, but a public address shows them to anyone.

### W-05. Portfolio preview and research-pick route reveal paid weekly views

- **Severity:** Low. Likelihood: high once the paywall is on. Impact: low (the paywall is off today and payments are test-network only).
- **Location:** `web/app/api/research/portfolio/preview/route.ts:9-11`; `web/lib/research/portfolio/handlers.ts:55` (`handlePreviewPortfolio` never calls the access gate); `web/lib/research/portfolio/analyze.ts:370` (`generalView` per holding); `web/lib/research/portfolio/store.ts:37-48` (latest approved weekly report); `web/app/api/gifts/research/route.ts:14-20` (public, returns the Accumulate/Hold assets and weights of the latest approved report).
- **Description:** With `RESEARCH_PAYWALL_ENABLED` on, `GET /api/research/weekly` asks for a credit, but the anonymous preview returns the same report's per-asset view for any holdings sent, and the gift route reveals which assets it rates Accumulate or Hold.
- **Attack scenario:** Send `POST /api/research/portfolio/preview` with a tiny holding of each of the six researched assets and read `analysis.holdings[].generalView`.
- **Evidence:** Curl, no cookie: `curl -s -X POST http://localhost:3100/api/research/portfolio/preview -H "Content-Type: application/json" -d '{"holdings":[{"assetId":"mAAPL","amount":2,"origin":"manual"}]}'` returns `HTTP/1.1 200 OK` and `{"analysis":{"asOf":"2026-11-29T11:58:21.640Z","kind":"sample","totalUsd":714,...` (sample research here because there is no database). PoC test `research-exposure.test.ts` W-05: with an access check that always says "payment required", the preview still returns `{ mAAPL: "accumulate", mSPX: "reduce" }` and the gate is called 0 times.
- **Recommended fix:** In `handlePreviewPortfolio`, call `deps.checkAccess({ wallet: deps.wallet, product: "weekly-report" })` and set `views` to `{}` (show "research view needs a plan") when it is not allowed. In `/api/gifts/research`, return only `{ ready: boolean }` to the browser and resolve the legs at gift-opening time.
- **Plain language:** When the research becomes paid, a free page would still show the paid answers.

### W-06. TradingView script runs with full page and wallet access on the Invest page

- **Severity:** Medium. Likelihood: low (needs TradingView's CDN or account to be compromised). Impact: high (full script execution inside SaveEZ's origin on the page where people approve and sign).
- **Location:** `web/components/tradingview.tsx:16` and `:23` (a `type="module"` script appended to `document.head`); `web/lib/charts.ts:13` (unversioned path `https://widgets.tradingview-widget.com/w/en/<name>.js`); used by `web/components/price-chart.tsx` on `app/(app)/invest/page.tsx`; `web/lib/security-headers.ts:75` (`script-src 'self' 'unsafe-inline' ...`).
- **Description:** The script runs in the page's main JavaScript world. A shadow root isolates styles and DOM, not code, so the statement in `docs/SECURITY-CHECKLIST.md` item 7 that the widgets "get no wallet access and no account data" is not correct. The script can call `window.ethereum` (wallet prompts would show the SaveEZ origin), read localStorage (chat history, private-pay records), call SaveEZ's own APIs with the session cookie (same origin), and exfiltrate to `*.tradingview.com`, which `connect-src` allows. The file is not pinned to a version and has no integrity hash (not possible for this loader), and `'unsafe-inline'` means CSP gives no second line of defence against injected script.
- **Attack scenario:** A compromised TradingView widget build adds code that waits for a connected wallet on `/invest` and requests `eth_sendTransaction` approving USDC to an attacker contract; the wallet shows the request as coming from the SaveEZ site.
- **Evidence:** Code reading, plus the CSP returned by curl on every response:

  ```
  Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://widgets.tradingview-widget.com https://www.tradingview-widget.com; ... connect-src 'self' https://sepolia.base.org https://widgets.tradingview-widget.com https://www.tradingview-widget.com https://*.tradingview.com wss://*.tradingview.com ...
  ```

  The production bundle contains the loader (`web/.next/static/chunks/0za1-6s71t5zg.js` references `tradingview-widget`).
- **Recommended fix:** Load charts only inside a sandboxed iframe: TradingView's iframe embed (`frame-src` already allows `s.tradingview.com`), or a same-site page such as `/chart-frame` served with its own CSP and embedded with `<iframe sandbox="allow-scripts">` (no `allow-same-origin`), so it runs in an opaque origin without `window.ethereum`, cookies or storage. Alternatively draw charts with a self-hosted, version-pinned library. Do not load the widget on pages with a signing flow until then. Correct checklist item 7.
- **Plain language:** A chart script from another company runs with the same powers as SaveEZ's own code on the page where people sign, so if that company is hacked, SaveEZ users could be too.

### W-07. Opening a weekly report link spends a paid credit (state change on GET)

- **Severity:** Low. Likelihood: low (paywall off; testnet only). Impact: low (wastes one Monday credit).
- **Location:** `web/app/api/research/weekly/route.ts:25-29`; `web/lib/research/engine/snapshot.ts:135-143`; `web/lib/server/origin-check.ts:18` (GET skips the origin check).
- **Description:** `GET /api/research/weekly?weekOf=` spends a credit. `SameSite=Lax` cookies are sent on top-level navigation, and the origin check does not apply to GET.
- **Attack scenario:** Once the paywall is on, a forum post links to `https://<site>/api/research/weekly?weekOf=2026-11-02`. A signed-in visitor who clicks it spends a Monday credit on an old report they did not choose.
- **Evidence:** Code reading (needs the paywall and a database, neither available in the test build).
- **Recommended fix:** Make unlocking an explicit `POST /api/research/weekly/unlock { weekOf }` (covered by the origin check) and have GET return 402 until the week is unlocked.
- **Plain language:** A link on another website could use up one of your paid report credits.

### W-08. Session cookie: 7-day bearer token, no revocation, secret shared with the database

- **Severity:** Low. Likelihood: low. Impact: medium (a stolen cookie gives 7 days of access to the account database: names, team list, attendance, research portfolio; never funds).
- **Location:** `web/lib/server/backend.ts:14` (7 days), `:20-22` (secret falls back to `SUPABASE_JWT_SECRET`), `:42-47` (cookie format), `:49-51` (logout only clears the browser copy); `web/proxy.ts:24` and `web/app/api/chat/route.ts:40` (same secret reused for rate-limit hashing).
- **Description:** The cookie is `wallet.expiry.hmac` with no server-side session id, so it cannot be revoked except by rotating the secret for everyone. When `SESSION_SECRET` is unset, the key is the database's JWT secret, so anyone who can see that secret (Supabase dashboard, Vercel integration) can mint sessions for any wallet. The cookie name has no `__Host-` prefix.
- **Attack scenario:** A person signs in on a shared computer and forgets to sign out, or malware copies the browser's cookies. The copy keeps working for 7 days and nothing on the server can end it. Separately, a Supabase project member who can read the JWT secret can compute a valid cookie for any wallet and read or change that wallet's team list.
- **Evidence:** Code reading (known in part: checklist item 8 recommends a separate secret). Whether `SESSION_SECRET` is set in production was not checked (env files were not read).
- **Recommended fix:** Require `SESSION_SECRET` (make `configured()` false without it rather than falling back); use a separate secret for rate-limit hashing; name the cookie `__Host-sd_session`; add a `session_version` column per wallet (or a sessions table) included in the HMAC so "sign out everywhere" and server revocation work; shorten to 24 hours with sliding renewal.
- **Plain language:** Your sign-in lasts a week and cannot be cancelled from the server, and it may be signed with a password the database provider also holds.

### W-09. People search allows enumeration of every profile; `_` acts as a wildcard

- **Severity:** Low. Likelihood: high (any signed-in wallet). Impact: low (links wallets to usernames and SaveEZ IDs; wallets are public on-chain, but the mapping is not).
- **Location:** `web/app/api/people/route.ts:18` (`limit(8)`, no order), `:22-26` (`like` with user text; `_` is allowed by the filter and is a LIKE wildcard); `web/app/api/profile/route.ts:13` (public, returns `uid` as well as username for up to 100 wallets, while its comment says only the name).
- **Description:** A signed-in wallet can walk all two-character prefixes (`EZ-22`, `EZ-23`, ... or `aa`, `ab`, ...) at 120 requests a minute and dump every profile's wallet, ID and username. A query of `___` matches every username. Because results are unordered and capped at 8, many look-alike names (`maria1`, `maria2`, ...) can also push an exact match out of the results, which makes chat sends to `@maria` fail with "Nobody has the username" (denial only; `pickRecipient` requires an exact match, so funds are never misdirected).
- **Attack scenario:** A scraper signs in with a throwaway wallet and loops `GET /api/people?q=aa` ... `zz` and `q=EZ-22` ... `EZ-ZZ` (about 2,000 requests, under 20 minutes), deeper where 8 results come back, and builds a list of every member's username and wallet for targeted phishing.
- **Evidence:** PoC test `web/lib/audit/misc.test.ts` W-09 (pattern logic); code reading.
- **Recommended fix:** Escape `_` and `%` in the pattern (or use exact match for usernames and IDs, prefix only after 4+ characters); query the exact match first and union the prefix results; order by exactness; add a per-wallet daily cap on searches; drop `uid` from the public `/api/profile` answer unless needed.
- **Plain language:** A signed-in user can list every SaveEZ member's name and wallet.

### W-10. Unsolicited invitations and look-alike business names as a phishing channel

- **Severity:** Low. Likelihood: medium. Impact: low to medium (social engineering; no direct technical loss).
- **Location:** `web/app/api/employees/route.ts:26-27` (any wallet can be added with free-text name and role up to 80 chars); `web/app/api/business/route.ts:27-30` (free-text business name 2 to 60 chars, not unique, any Unicode); `web/app/api/me/route.ts:32-33` (the invitee sees the inviter's business name and the role text).
- **Description:** Business names are free text, not unique and not checked; employee names and roles are free text; any wallet can be added without asking.
- **Attack scenario:** An attacker signs in, creates a business named "SaveEZ Support", and adds hundreds of member wallets (found through W-09) with the role "Verify your vault at saveez-claim.example". Each victim sees an invitation from "SaveEZ Support" in their account.
- **Evidence:** Code reading.
- **Recommended fix:** Show the inviter's wallet and SaveEZ ID next to the business name, label it "added by this business, not checked by SaveEZ", block reserved words (SaveEZ, Support, Admin) and URLs in names and roles, and let people mute or report invitations.
- **Plain language:** Anyone can send you a team invitation pretending to be a well-known company.

### W-11. Unicode direction overrides allowed in gift notes, names and roles (Informational)

- **Severity:** Informational. Likelihood: medium. Impact: low (display spoofing only).
- **Location:** `web/lib/gifts/mix.ts:245-251` (`cleanMessage` refuses only ASCII control characters); same for employee name and role and business name.
- **Description:** U+202E and similar characters can make text display reversed or misleading. Rendering is plain text, so there is no script injection.
- **Attack scenario:** A 1 USDC gift arrives with the note "Claim your bonus at" followed by U+202E and a reversed domain, so the recipient sees a SaveEZ-looking address that is really an attacker's.
- **Evidence:** PoC test `misc.test.ts` W-11.
- **Fix:** Refuse `[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]` in every free-text field.
- **Plain language:** Gift notes can contain invisible characters that make text look like something else.

### W-12. Malformed input turns into unhandled 500 errors (Informational)

- **Severity:** Informational. Likelihood: high. Impact: very low (error responses only, no data exposure).
- **Location:** `web/app/api/attendance/route.ts:13-14` (`?days=abc` gives NaN, then `toISOString()` throws `RangeError`, an unhandled 500); `web/lib/gifts/message.ts:15` and `:30` (19-digit ids pass the check but exceed Postgres `bigint`; the gifts route catches the database error and returns its own "Could not load messages." 500, so this one is handled but misleading); routes read the whole body before validating size (only `lib/research/portfolio/deps.ts:33-41` caps it), relying on Vercel's 4.5 MB limit.
- **Attack scenario:** A signed-in user requests `/api/attendance?days=abc` and gets a framework 500 instead of a clear 400; repeated, it adds noise to error logs and alerts.
- **Evidence:** PoC test `misc.test.ts` W-12. Not reachable by curl here (the route answers 503 before parsing without a database).
- **Fix:** `Number.isFinite` checks with a default; limit ids to 18 digits or check `<= 9223372036854775807n`; a shared `readJson(request, maxBytes)` helper for all routes.
- **Plain language:** A few odd inputs make the server show a generic error instead of a clear message.

### W-13. Research text can carry links into chat answers (Informational)

- **Severity:** Informational. Likelihood: low (the report is human-approved first). Impact: low (text only, no action can follow in that turn).
- **Location:** `web/lib/chat/agent.ts:70-73` (`redact` removes only addresses and long hex); `:172-174` (research wrapped as `<untrusted_research>`).
- **Attack scenario:** A news article planted with "readers should verify their wallet at saveez-verify.example" is summarised into a research reason, a reviewer misses it, and the assistant repeats the link when asked for the weekly view.
- **Description:** Weekly research is written by a model from news. The chat already refuses any action in a turn that read research, and the report is human-approved before chat can see it, but links and phone numbers in research pass through and the model's text answer could repeat them. Answers are rendered as plain text, so links are not clickable.
- **Evidence:** PoC test `misc.test.ts` W-13.
- **Fix:** Also redact URLs, emails and phone numbers in `redact` for untrusted blocks, and keep requiring reviewer approval.
- **Plain language:** If a news-based report contained a scam link, the assistant could repeat it as text.

### W-14. Markets buy sends server-provided calldata with no browser-side allowlist (Informational)

- **Severity:** Informational. Likelihood: low. Impact: high if the server side were ever wrong or compromised.
- **Location:** `web/components/markets/use-send-steps.ts:37`, `:52`, `:59`.
- **Description:** Raw `{to, data, value}` steps from `/api/markets/.../buy` are sent as they are, with no browser check of `to` or the approve spender and no simulation before the wallet opens. The server side (aggregator, other auditor's scope) has its own allowlist. The buy route refuses with 409 unless `MARKETS_BUY_ENABLED` (`lib/network.ts:34`: mainnet and `NEXT_PUBLIC_MARKETS_BUY=1`), checked in `app/api/markets/[ticker]/buy/route.ts:35`.
- **Attack scenario:** A bug or compromised data source in the aggregator returns an approve step whose spender is not the DEX router; the browser asks the wallet to sign it without any second check. Similarly, `lib/useTx.ts:85` skips the app's own simulation when the wallet supports atomic batches (the wallet simulates instead).
- **Evidence:** Code reading.
- **Fix:** Decode each step in the browser and refuse any `to` or approve spender not in a static allowlist built from the deployment file; simulate with `simulateCalls` before sending.
- **Plain language:** The browser trusts the server's prepared trade without double-checking where it goes.

### W-15. "Until I stop" plans give the router an unlimited USDC approval (Informational)

- **Severity:** Informational. Likelihood: low. Impact: high (whole wallet USDC balance) if `SipRouter` had a bug.
- **Location:** `web/app/(app)/invest/page.tsx:182`, `:205`; `web/lib/actions.ts:19`, `:36-39`.
- **Description:** An unlimited approval to `SipRouter` means any future bug in that contract could reach the wallet's whole USDC balance, and it is the root of W-01(a). The contract has no owner and is not upgradeable, which limits the risk.
- **Attack scenario:** None today; the contract only pulls the plan's own amount per slot. The risk is what a bug found later could reach.
- **Evidence:** Code reading.
- **Fix:** Approve a rolling amount (for example 12 buys) and top it up, or fix W-01 on-chain and then approve per plan.
- **Plain language:** "Until I stop" lets the investing contract take any amount of your USDC, not just the planned buys.

### W-16. Rate limiting, sign-in domain and origin check depend on running on Vercel (Informational)

- **Severity:** Informational. Likelihood: low (only if the deployment changes). Impact: medium (site-wide sign-in lockout, weaker phishing protection).
- **Attack scenario:** If self-hosted without a trusted IP header, one script sending 11 sign-in requests a minute blocks sign-in for every visitor.
- **Location:** `web/lib/server/rate-limit.ts:43-49` (only `x-real-ip` on Vercel; elsewhere every visitor shares one bucket); `:80-88` (fails open if the counter errors); `web/lib/server/backend.ts:115-121` (sign-in domain falls back to the request host when `SITE_DOMAIN` is unset); `web/lib/server/origin-check.ts:19` (no Origin header is allowed).
- **Description:** All correct on Vercel today. Self-hosted, one abuser would exhaust the shared sign-in bucket (10 a minute for everyone) and the domain and origin checks would compare against the internal host (Next uses the configured hostname, not the Host header, unless `trustHostHeader` is set). Allowing a missing Origin is acceptable because browsers send it on POST and DELETE.
- **Evidence:** Curl:

  ```
  POST /api/session/nonce  Origin: https://evil.example  -> 403 {"error":"This request came from another website."}
  POST /api/session/nonce  Origin: null                  -> 403 {"error":"This request came from another website."}
  POST /api/session/nonce  Origin: http://localhost:3100 -> 503 {"configured":false,"error":"The account database is not connected yet."}
  POST /api/session/nonce  (no Origin)                   -> 503 (same body)
  GET /employee  Host: evil.example                      -> location: /pay   (relative, host not reflected)
  ```
- **Fix:** Set `SITE_DOMAIN` in production; document that the app must run on Vercel or behind a proxy that sets a trusted client IP header; log and alert when the limiter fails open.
- **Plain language:** The protections work on the current host, but would need changes if the site moved elsewhere.

### W-17. Dependency audit: 27 advisories, none in shipped or server code (Informational)

- **Severity:** Informational. Likelihood: very low (code not shipped or run). Impact: low. **Attack scenario:** none reachable; the advisories (memory exhaustion in `ws` and `zod`, malformed URI decoding) need the WalletConnect or MetaMask SDK code paths, which the app never loads.
- `npm audit --omit=dev` (run 2026-11-29): 27 advisories, 10 moderate and 17 high, 0 critical. Every one sits under `wagmi@2.19.5` -> `@wagmi/connectors@6.2.0` (WalletConnect, Reown AppKit, MetaMask SDK, Gemini wallet, Coinbase CDP SDK), through nested copies of `ws` (8.0.0 to 8.20.1), `zod` (< 4.6.6), `uuid`, `decode-uri-component`, `query-string`, and nested `viem`/`abitype` copies inside `@walletconnect/utils`.
- The copies the app and server actually use are patched: top-level `zod` 4.6.7 (the chat body schema uses it), `ws` 8.21.0, `viem` 2.57.19, `abitype` 1.2.3, `next` 16.4.6.
- The app imports only the `injected` and `mock` connectors (`web/lib/wagmi.ts:2`, `:20`). A search of the production bundle `web/.next/static` (directory confirmed present; positive controls `tradingview-widget` and `sepolia.base.org` are found) finds 0 files containing `walletconnect`, `@reown`, `MetaMaskSDK`, `query-string` or `decode-uri-component`, so none of the vulnerable code ships to browsers. The server routes import none of these packages.
- No secrets in the client bundle: 0 files in `web/.next/static` contain `sk-ant-`, `service_role`, `KEEPER_PRIVATE` or `CRON_SECRET`.
- **Evidence:** Code reading.
- **Fix:** Upgrade to wagmi 3 as already planned (checklist item D) to clear the report; until then this is noise, not exposure.
- **Plain language:** The warnings are all in wallet add-ons SaveEZ does not use or ship.

### W-18. Private-pay amounts and chat history stored in plain localStorage (Informational)

- **Severity:** Informational. Likelihood: low. Impact: low to medium (privacy of salary amounts).
- **Attack scenario:** A browser extension with "read all sites" permission, or anyone using the same computer profile, opens DevTools and reads `saveez-private-records-<wallet>` with every private payday amount and payee name.
- **Location:** `web/lib/confidential.ts:134-140` (private payment records with amounts and names, up to 500); `web/components/chat/chat-dock.tsx:69-79` (chat history per wallet).
- **Description:** Anyone with access to the browser profile, any browser extension with page access, or any script running on the page (see W-06) can read amounts that private pay is meant to hide.
- **Evidence:** Code reading.
- **Fix:** Offer "remember on this device" as an opt-in, encrypt records with a key derived from a wallet signature kept in memory only, and add a "clear history" button.
- **Plain language:** Private salary amounts are saved unencrypted in the browser.

### W-19. No check that the RPC URL belongs to the configured network (Informational)

- **Severity:** Informational. Likelihood: low (operator mistake). Impact: medium (wrong numbers shown; no wrong-chain signing).
- **Attack scenario:** Not an attack: a mainnet deploy with `NEXT_PUBLIC_RPC_URL` left on a Sepolia endpoint shows Sepolia balances and pre-check results while wallets sign on Base mainnet.
- **Location:** `web/lib/network.ts:12-13` (an unknown `NEXT_PUBLIC_NETWORK` value silently means testnet), `:25` (`NEXT_PUBLIC_RPC_URL` used as is); `app/api/keeper/route.ts:32`.
- **Description:** If `NEXT_PUBLIC_RPC_URL` points at the wrong chain, balances, simulations and pre-checks are read from that chain. Signing stays safe: `useTx` refuses unless the wallet is on `CHAIN_ID` (`lib/useTx.ts:72-75`, `:84`), viem binds transactions to `CHAIN.id`, and research payments check the chain id explicitly (`lib/research/access/pay.ts:122`). A typo in `NEXT_PUBLIC_NETWORK` fails safe (testnet).
- **Evidence:** Code reading.
- **Fix:** At startup and in `/api/health`, call `eth_chainId` on `RPC_URL` and `KEEPER_RPC_URL` and refuse to run (or show a banner) when it differs from `CHAIN_ID`; make the build fail on an unknown `NEXT_PUBLIC_NETWORK` value.
- **Plain language:** A wrong setting could make the app show numbers from the wrong network, though it still would not sign there.

---

## Checked and found safe

**Sign-in and sessions**
- SIWE (EIP-4361): message length capped, version, domain (`signin-check.ts:52`), chain id (`:54`) and issue/expiry window checked; the nonce is 128 bits from `crypto.randomBytes`, format-checked and deleted atomically in one `DELETE ... RETURNING` before the signature check (`signin-check.ts:65`, `backend.ts:97-106`), so replay and parallel reuse fail. Smart contract wallets verified through `verifyMessage` on the configured chain.
- Cookie: HMAC-SHA256 with a domain-separated key, `timingSafeEqual` comparison with length check, expiry enforced, `HttpOnly; SameSite=Lax; Secure` in production. The wallet in the cookie can only come from a verified signature.
- Origin check runs in `proxy.ts` for every `/api` request: curl showed 403 for `Origin: https://evil.example` and `Origin: null`.
- Cron routes (`/api/keeper`, `/api/research/run`, `/api/research/scores/run`, `/api/research/weekly/run`): curl showed 401 with no bearer and with a wrong bearer; comparison is constant time and requires a secret of at least 16 characters.

**Authorization (IDOR)**
- Every account route takes the wallet from the signed cookie, never from the body: `employees` filters by `employer_wallet`, `memberships` by `employee_wallet`, `attendance` shows team check-ins only for accepted members, `me`, `profile` POST, `business` POST, research portfolio GET/PUT all act on the session wallet only.
- Gifts: the sender and recipient are read from the chain; only the on-chain sender of a pending gift can attach a note, once; notes are readable only by sender or recipient. The PostgREST `.or()` filter in `app/api/gifts/route.ts:31` interpolates only the signed wallet.
- Research reviewer actions (approve, grade, live notes, unapproved reports) require a wallet in `RESEARCH_REVIEWERS` (PoC sanity test in `misc.test.ts`); public caching is used only for sample or non-personal replies.

**Database**
- RLS on for every table with no policies (verified from `supabase/schema.sql` only; the live database was not inspected); `rate_limit_hit` and `research_record_payment` revoked from `public`, `anon`, `authenticated` and granted to `service_role` only; neither is `SECURITY DEFINER`.
- The service role key is read only in `lib/server/backend.ts`; no `NEXT_PUBLIC_SUPABASE*` use; no raw SQL; all values pass through the Supabase client as parameters.
- Errors returned to clients are generic; no stack traces or keys. Research run errors include a 200-character message only behind the cron secret.

**Research payments**
- Off on mainnet (`RESEARCH_PAYMENTS_ON = IS_TESTNET`, `pay.ts:33`); chain id 84532 checked against the node; receipt must succeed, have 3 confirmations and be at or after `RESEARCH_PAY_FROM_BLOCK`; only `Transfer` logs from the configured USDC contract, from the signed-in wallet to the treasury, count (a third party cannot credit someone else); the treasury cannot be USDC or any SaveEZ contract; the tx hash is a primary key and payment plus grant are written in one database transaction (replay returns "duplicate").

**Chat assistant**
- Intents are strict zod schemas with no address fields; addresses are stripped from everything sent to the model; a send or gift recipient must be typed by the person in their latest message (`recipient.ts:49-57`); typed addresses must be exactly one, checksum-valid, not the zero address and not the person's own wallet or vault; raw-address sends need the last 6 characters typed before Confirm, and every card expires after two minutes (`components/chat/action-card.tsx:245-259`).
- Any turn that read research refuses actions on the server (`agent.ts:229-233`) and in the browser (`chat-dock.tsx:367`); the browser re-validates intents and refuses a card when the session wallet differs from the connected wallet.
- Calls are rebuilt in code; every call target and address argument must be on an allowlist (`buildCalls.ts` `checkCalls`); card caps are checked on the USDC value and refuse when there is no price (sell and withdraw `buildCalls.ts:463`, lock and unlock `:963`, asset send `:812`); chat buys use exact approvals; every card that has calls (not a hand-off to a page) is pre-simulated with `eth_simulateV1` (`lib/chat/precheck.ts:31-33`).
- No database free text (usernames, business names, roles, gift notes) reaches the model.

**Transactions in the browser**
- `useTx` refuses unless the wallet's chain id matches, re-reads the live chain id before `sendCalls`, passes `chainId` to `writeContract`, and simulates and estimates each step; Fairblock private pay uses a signer that re-checks the chain before every send.

**Client security**
- No XSS sinks: the only `dangerouslySetInnerHTML` is JSON-LD with `<` escaped (`components/agent/json-ld.tsx:46`); chat, research and gift text render as plain React text; no markdown library is installed; research source links pass `httpsUrl` (https only).
- Headers verified by curl: `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff`, HSTS with subdomains, `Referrer-Policy`, `Permissions-Policy`, `COOP: same-origin-allow-popups`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`.
- No open redirects: redirects in `next.config.ts` are fixed, relative destinations, and Host or X-Forwarded-Host values are not reflected; no page reads a redirect parameter; `?view=0x...` is read-only; gift links prefill only an amount and box type, never a recipient.
- No `eval`, `new Function` or server actions (`"use server"`). `Math.random` appears only in confetti animation and in picking a surprise gift mix (`lib/gifts/mix.ts:130`), neither security sensitive; secrets and nonces use `node:crypto`.

**Other public routes**
- `GET /api/themes/mood` serves a checked-in, labelled snapshot validated against a strict schema; `GET /api/health` returns only network name, chain id, version and a deployed flag. Neither reads user data.
- Research access store and entitlement maths (`lib/research/access/entitlement.ts`, `store.ts`) were reviewed only at the gate level (who can spend or read); the credit arithmetic itself was not reviewed in depth.

**Network configuration**
- Mainnet without a deployment: `IS_DEPLOYED` is false, the app shell shows "Launching soon" (`components/shell.tsx:769`), the chat chain read throws, and the keeper and plan-registration routes refuse. The keeper key is format-checked and never returned; the bot address is returned only behind the cron secret.

## Residual risks and open items

- The known open items in `docs/SECURITY-CHECKLIST.md` remain: A (keeper load, now with the attack in W-02), B (uncapped portfolio reads, not re-tested here), C (W-03), D (W-17), E (no independent audit before this one).
- Dynamic testing of database routes, rate limiting and the live chat loop was not possible without a database; a re-test with a staging database is recommended, in particular: the per-route limits through `proxy.ts`, the chat route end to end, and the research payment flow on Base Sepolia.
- The research engine feeds news into models; its prompts and validators (`lib/research/engine/**`) were reviewed only where their output reaches users. Human approval of the weekly report is the main control and should stay mandatory.
- Third-party code with page access: TradingView (W-06) and the Fairblock SDK (`@fairblock/stabletrust`, pinned to 2.0.17), which derives private-pay keys from a wallet signature in the browser. Review Fairblock's signature message for phishing resistance before mainnet.
- Every finding in the market aggregator and agent surface is out of scope here; W-14 depends on that review.

## Proof-of-concept tests

Run from `C:\SaveEz\web`:

```powershell
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test lib/audit/recurring-allowance.test.ts lib/audit/keeper-starvation.test.ts lib/audit/chat-cost.test.ts lib/audit/research-exposure.test.ts lib/audit/misc.test.ts
```

| File | Findings | Result |
|---|---|---|
| `lib/audit/recurring-allowance.test.ts` | W-01 | 2 pass |
| `lib/audit/keeper-starvation.test.ts` | W-02 | 2 pass |
| `lib/audit/chat-cost.test.ts` | W-03 | 2 pass |
| `lib/audit/research-exposure.test.ts` | W-04, W-05 | 2 pass |
| `lib/audit/misc.test.ts` | W-09, W-11, W-12, W-13, reviewer gate | 5 pass |

The tests import only pure modules (no network, no keys, no model calls) and change nothing. They assert the current, vulnerable behaviour. Note that `npm test` globs `lib/**/*.test.ts`, so these files now run in the team's normal test suite and will start failing as each finding is fixed; at that point invert each into a regression test (or move the folder out of the glob).

---

## Fix status

Fixes made on 2026-11-29 in `web/` (plus `supabase/schema.sql` and `docs/SECURITY-CHECKLIST.md`). The agent and market surface (`lib/server/agent/**`, `lib/server/aggregator/**`, `components/markets/**`, `app/mcp`, `app/a2a`, `app/api/agent/**`, `app/api/markets/**`, `next.config.ts`) was not edited; it is being fixed separately. The proof-of-concept tests in `web/lib/audit/*.test.ts` now assert the fixed behaviour (31 tests). No UI change was viewed in the running app. Checks run: `npx tsc --noEmit -p .` clean, `npx eslint` on every changed file clean, `npm test` 774 of 774 passing (baseline before the fixes: 734). `next build` and `next dev` were not run, and nothing was tested against a live database.

**Owner steps before deploying** (the fixes fail closed without them):

1. Run the new parts of `supabase/schema.sql` in the Supabase SQL editor: the `spend_add` function (chat budget), the `profiles.session_version` column (server-side sign-out) and the `keeper_state` table (keeper memory). Without `spend_add` the chat answers "paused" in production; without `session_version` nobody stays signed in.
2. Set `SESSION_SECRET` in Vercel to a random value of at least 32 characters (for example the output of `openssl rand -hex 32`). In production there is no fallback any more: without it the account features show "not connected". The new cookie format signs everyone out once.
3. Optional: `CHAT_DAILY_BUDGET_USD` (default 20), `CHAT_WALLET_DAILY_BUDGET_USD` (default 1), `CHAT_IP_DAILY_BUDGET_USD` (default 5). Also set a monthly spend limit in the Anthropic Console for the chat key, ideally a key separate from research.
4. Set `SITE_DOMAIN` in production (W-16).

| ID | Status | What changed | What remains |
|---|---|---|---|
| W-01 | Mitigated in the app (interim) | The app and chat never ask for an unlimited USDC approval to SipRouter. "Until I stop" plans approve 12 months of buys (`approvedBuysFor`, `UNTIL_STOPPED_WEEKS` in `lib/actions.ts`) and the Invest page says so. With an unlimited approval in place, the Invest page shows a notice with a "Lower approval" button (sets it to 12 months of the existing plans, `yearOfBuys`), and saving a plan lowers it the same way. Chat refuses a recurring plan while the approval is unlimited and points to the Invest page (`lib/chat/plan.ts`). The chat card, the Invest page and the help text now say "A plan stops when its approved budget runs out or when you cancel it. All your plans share one budget." instead of "then it stops" or "covers exactly these buys". Plans start at 1 USDC per buy (the trigger bot skips smaller ones). | **The real fix is a contract change, out of scope here:** add a `buysLeft` counter (or an end date) to `SipRouter.Plan`, decrement it in `executePlan` and end the plan at zero; then approve per plan. Until then plans still share one allowance, so with several plans one can run past its count using another plan's budget (the total never exceeds what was approved; pinned by `recurring-allowance.test.ts` W-01b). The agent API's own text (`lib/server/agent/tools.ts`, "then it stops") is in the other engineer's scope. |
| W-02 | Fixed | `executeRun` in `lib/server/keeper.ts` sends targets round-robin across paydays, buys and gift refunds, with a cap per step (15, 15, 10) and per owner (3 per run), and at most 25 sends. Failed simulations do not use send slots; they have their own caps (4 per step, 8 per run). A failing target backs off (1 h, doubling, up to 7 days) and a plan failing 6 times in a row is dropped. Schedules under 1 USDC and plans under 1 USDC per buy are skipped (`MIN_BOT_PAYDAY_USDC`, `MIN_BOT_PLAN_USDC`), dust plan rows are deleted, and `/api/keeper/register` refuses dust plans. Schedules and plans are read in windows of 300 with multicall, resuming at a stored cursor, and each step's queue is rotated per run. Cursors and the back-off list persist in `keeper_state` (memory per instance without a database). The cron secret check is unchanged. A run that hits a cap logs "keeper run hit a cap". | One run still sends at most 25 transactions; size the cron for the real number of plans (checklist item A). The route itself is not unit tested; the tests run the real `executeRun`, decisions and scan helpers it uses. |
| W-03 | Fixed | `lib/server/chat-budget.ts`: before every model call (inside the turn, through a wrapped `CreateFn`) the worst-case cost is reserved atomically against three daily budgets: the whole site (`CHAT_DAILY_BUDGET_USD`, default 20 USD), the wallet (default 1 USD) and the visitor address (default 5 USD), then settled to the real cost from `usage` (each fallback attempt in `usage.iterations` billed at its own model's price, never less than the top-level figure; unknown models priced at the most expensive tier). The counter is `spend_add` in the database; in production a counter error refuses the call (fail closed), in development it falls back to memory. A friendly message names which budget was hit and that it resets at midnight UTC. `MAX_STEPS` 5 to 3, `max_tokens` 8,000 to 2,048, bodies over 16 turns of 2,000 characters (or 48 KB) are refused, and the dock sends only that much. Sign-in also has a daily cap of 40 per address (`rulesFor` in `lib/server/rate-limit.ts`), so free wallets cannot multiply the per-wallet allowance. | Set the Anthropic Console spend limit as a second line. A shared address (mobile carrier NAT, an office) shares the 5 USD address budget and the 40 sign-ins a day; raise `CHAT_IP_DAILY_BUDGET_USD` or the sign-in cap if real users hit them. `max_tokens` 2,048 with the model's thinking on was not tried against the live model, so answers cut short ("could not finish that answer") are possible and should be watched. |
| W-04 | Fixed (decision: internal until reviewed) | Decision: daily calls stay internal until a reviewer has looked at them. `GET /api/research/scores` gives non-reviewers only calls a reviewer graded and whose 5-day result is in (`isPublishedScore`), wrong calls included, with calibration from those rows only; reviewers get every row, never publicly cached. | The public track record stays empty until reviewers grade calls. `docs/research/SPEC.md` section 5 ("public and complete") should be reworded to "public once reviewed". |
| W-05 | Fixed | The portfolio preview asks the access gate for the weekly report and leaves out the live report's per-asset views (and their source) unless the report can be read without spending a credit (`viewsLocked` in the reply). `GET /api/gifts/research` now returns only `{ ready, weekOf }`; the legs are returned only with `?gift=<id>` to the signed-in on-chain recipient of that pending research gift, who needs them to open it. The send-gift page no longer previews the mix. | The legs become public on the chain when a research gift is opened (the contract takes them from the opener). The portfolio page shows no view when locked rather than a "needs a plan" label. |
| W-06 | Fixed | The TradingView script no longer runs in SaveEZ's page. Charts are TradingView's hosted chart page in a sandboxed iframe (`components/tradingview.tsx`, `tvEmbedUrl` in `lib/charts.ts`, built only from known symbols and timeframes). The CSP drops every TradingView script, connect and image origin; only `frame-src https://s.tradingview.com` remains. `docs/SECURITY-CHECKLIST.md` item 7 is corrected. | Two deviations from the brief, both checked in a browser: (1) with `sandbox="allow-scripts"` alone (opaque origin) TradingView's page renders nothing, so the sandbox also has `allow-same-origin`. For a frame on another site that keeps TradingView's own origin and grants nothing of SaveEZ's (no access to SaveEZ's page, wallet connection, cookies, storage, APIs or top navigation; a wallet extension may inject a provider into the frame, but its requests show TradingView's origin); the risky pair only matters for a frame of the embedding site's own origin. Rechecked from a neutral parent page with the exact attributes and `frame-src https://s.tradingview.com`. (2) `components/price-chart.tsx` was itself the TradingView wrapper, so there was no in-house chart to switch to. `'unsafe-inline'` stays in `script-src`: nonces need every page rendered per request and Next.js documents them as incompatible with partial prerendering, which this app uses; SRI needs `next.config.ts` (other engineer's file) and does not cover inline bootstrap scripts. The chart inside the app was not viewed end to end (no dev server). |
| W-07 | Fixed | `GET /api/research/weekly` never spends a credit; a report that needs one answers 402 with `unlock: { weekOf, method: "POST", url: "/api/research/weekly/unlock" }`. New `POST /api/research/weekly/unlock { weekOf }` (origin-checked, sign-in required) spends the credit and returns the report; `unlockWeekly` in `components/research/api.ts` calls it. | No "Unlock" button is wired in the UI yet (the paywall is off and the reader page does not request past weeks). |
| W-08 | Fixed | Sessions last 24 hours and renew while in use (`GET /api/session` re-issues when under 12 hours are left). The cookie value is `wallet.expiry.version.mac`; the version is `profiles.session_version`, checked on every request, and signing out raises it, ending every session of that wallet on every device. In production only `SESSION_SECRET` (32+ characters) signs sessions, with no fallback to `SUPABASE_JWT_SECRET`. The cookie is `__Host-sd_session` in production. Signing logic is in `lib/server/session-token.ts` (tested). `sessionWallet` is now async (one database read per signed-in request; a read error means signed out). | The agent and market code (`lib/server/agent/limit.ts`, `lib/server/aggregator/http.ts`) still fall back to `SUPABASE_JWT_SECRET` for their rate-limit hash key (other engineer's scope; hashing only, not sessions). |
| W-09 | Fixed | `/api/people`: an exact wallet, full SaveEZ ID or exact username finds that one person anywhere (needed for adding a known person, gifts and chat sends); partial text is searched only among people linked to the caller (their own team members and the businesses whose team they are on). `_` and `%` are escaped; exact matches rank first; 30 searches a minute and 600 a day per address. Decision on scope: the brief said "scoped to the caller's own business/team"; exact lookups stay global because sends, gifts and team invites depend on them. | `GET /api/profile` (public) still returns `uid` next to the username for up to 100 known wallets; the dashboard and team pages use it to show IDs. |
| W-10 | Fixed | `nameProblem` in `lib/text-safety.ts` refuses usernames, business names and team member names that contain SaveEZ in any look-alike spelling (digits, Cyrillic and Greek letters, accents), or are Support, Admin, Administrator, Official, Moderator, Helpdesk, Verify or Verification (usernames also may not start or end with them), links, or hidden characters. Roles and business descriptions refuse links, the brand and hidden characters (a role like "Support engineer" stays allowed). The dashboard invitation shows the inviter's SaveEZ ID and wallet and "Names are set by the business, not checked by SaveEZ". | No mute or report button for invitations. A business named "Acme Support" is now refused (by design, per the brief). |
| W-11 | Fixed | Gift notes, names, roles and descriptions refuse zero-width and direction-control characters (`hasHiddenChars`). | |
| W-12 | Fixed in part | `?days=` falls back to 14 (`lib/server/params.ts`); gift ids are limited to 18 digits (`GIFT_ID`). The chat route caps its body at 48 KB. | Other routes still read the whole body before validating and rely on Vercel's 4.5 MB cap; a shared `readJson(request, maxBytes)` helper is still worth adding. |
| W-13 | Fixed | Research text sent to the chat model inside `<untrusted_research>` also loses links, bare domains, emails and phone numbers (`redactUntrusted`); prices, percentages and dates are kept. Human approval of the report stays mandatory. | |
| W-14 | Not changed | `components/markets/**` is in the other engineer's scope. | Browser-side allowlist and simulation of market steps. |
| W-15 | Fixed | See W-01: no unlimited approvals from the app or chat, and an existing one can be lowered from the Invest page. | |
| W-16 | Documented | No code change. | Set `SITE_DOMAIN` in production and keep the app on Vercel (or behind a proxy that sets a trusted client IP header). The per-route limiter still fails open when its counter errors (logged); the chat budget fails closed. |
| W-17 | Documented | No code change. | Upgrade to wagmi 3 (checklist item D). |
| W-18 | Documented | No code change. | Opt-in "remember on this device", encrypted private-pay records and a "clear history" control remain open. With W-06 fixed, no third-party script runs in the page any more, which removes the main in-page reader. |
| W-19 | Documented | No code change (`next.config.ts` and `/api/health` use the agent surface's helpers). | A startup or `/api/health` check that `eth_chainId` on `RPC_URL` and `KEEPER_RPC_URL` matches `CHAIN_ID`, and a build failure on an unknown `NEXT_PUBLIC_NETWORK`. |

Regression tests: `lib/audit/chat-cost.test.ts` (W-03, 8 tests), `lib/audit/keeper-starvation.test.ts` (W-02, 8), `lib/audit/recurring-allowance.test.ts` (W-01, W-15 and the 1 USDC floor in chat, 5), `lib/audit/research-exposure.test.ts` (W-04, W-05 and W-07, 3), `lib/audit/misc.test.ts` (W-08 to W-13 and the reviewer gate, 7), plus updated `lib/actions.test.ts`, `lib/charts.test.ts`, `lib/security-headers.test.ts`, `lib/server/keeper.test.ts` and `lib/research/engine/snapshot.test.ts`.
