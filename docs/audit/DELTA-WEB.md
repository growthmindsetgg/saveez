# SaveEZ web app: delta security audit (DELTA-WEB)

- **Scope:** code in `web/` written or rewritten since the previous audits. That covers the market aggregator and buy route, the jurisdiction and attestation controls, the agent surface changes, the SipRouter v2 wiring, the keeper, the network and contract layer, `walletChain`, and CSP.
- **Snapshot:** working tree on 2026-11-29 at 23:16 IST.
  - The tree was **being edited while I audited it**. These files changed:
    - 23:04 to 23:07: `lib/tx-eligibility.ts`, `lib/useTxEligibility.ts`, `lib/useTx.ts`, `components/markets/use-send-steps.ts`, `components/app/eligibility.tsx`, `lib/attestation.ts`, and the invest, pay and gift-box pages;
    - 23:13 to 23:14: `tx-eligibility.ts`, `useTx.ts` and `use-send-steps.ts` again.
  - After the last change I re-ran every PoC and re-checked the gate's batch rule (`tx-eligibility.ts:232`, unchanged).
  - The invest and pay pages no longer call `elig.check()`. They now rely on the central gate in `useTx`.
  - The production build at `http://localhost:3100` is older than those edits, so dynamic results describe that build.
- **Method:** line-by-line reading of the files below, offline PoC tests, and a small amount of live probing (about 90 requests to `localhost:3100` and 5 read-only `eth_call`s to the public Robinhood Chain RPC). Nothing was signed or broadcast, and `.env` was not read.
  - **Read in full:**
    - all of `lib/server/aggregator/*.ts` (`robinhood-tokens.json` checked by schema and sample) and the three `app/api/markets` routes;
    - `step-guard.ts`, `use-send-steps.ts`, `buy-panel.tsx`, `api.ts`;
    - `geo.ts`, `jurisdiction.ts`, `attestation.ts`, `geo-notice.tsx`, `eligibility.tsx`, `/api/geo`, `chat/route.ts`;
    - agent `prepare.ts`, `steps.ts`, `jurisdiction.ts`, `chain.ts`, `limit.ts`;
    - `actions.ts`, `plan-runners.tsx`, `txError.ts`, both keeper routes;
    - `network.ts`, `contracts.ts`, `walletChain.ts`, `security-headers.ts`, `next.config.ts`, `proxy.ts`;
    - `tx-eligibility.ts`, `useTxEligibility.ts`, `useTx.ts` (lines 1-140).
  - **Read in part:**
    - `tools.ts` (lines 520-700, `runTool`) and `normalize.ts` (lines 1-80);
    - `buildCalls.ts` (lines 230-420: `checkCalls`, buy, plan, cancel);
    - the `/mcp` and `/a2a` routes and the wiring in `mcp.ts`;
    - the keeper decision helpers;
    - `usePortfolio.ts` (lines 100-180).
  - **Checked by grep only** (rendering sinks, gating and transaction calls): `stock-detail.tsx`, `market-table.tsx`, `bits.tsx`, `action-card.tsx`, and the invest, pay, themes, gifts and borrow pages and `collateral-basket.tsx`. Safe-list items that rest on these are marked "(grep)".
- **Independence:** I formed these findings before opening `docs/audit/*`. The comparison is in the last section.
- **PoC:** `web/lib/audit/delta/delta-web.test.ts`, 5 tests, all passing against the current tree. Each test asserts the current (vulnerable) behaviour, so it fails once the issue is fixed. Run it from `web/`:

  ```
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./lib/test-env.ts --test lib/audit/delta/delta-web.test.ts
  ```

## Summary

| Severity | Count | IDs |
|---|---|---|
| Critical | 0 | |
| High | 0 | |
| Medium | 1 | D-W-01 |
| Low | 6 | D-W-02, D-W-03, D-W-04, D-W-05, D-W-06, D-W-07 |
| Info | 5 | D-W-08 to D-W-12 |

The money path of the new buy flow is sound. I found no way to get a transaction to an unallowlisted address, an unpinned router, a different recipient or token, or an unlimited server-built approval. I also found no way around the Chainlink reference band or the mandatory simulation. The main weaknesses are:

- **Jurisdiction:** the server-side control fails open by default.
- **Pause detection:** a mock-ABI call in the browser means the app never sees an issuer pause on real tokens.
- **Defence-in-depth gaps:** the browser step guard and the client jurisdiction gate.
- **Unverified pinned trust:** in the Velora and KyberSwap builds.

Most findings are latent: `NEXT_PUBLIC_MARKETS_BUY` is off and the SaveEZ contracts are not deployed (`list_assets` gives `contractsDeployed:false`; `prepare_buy` gives `not_deployed`). Severity is rated as if the app had launched.

---

## Findings

### D-W-01 (Medium): The server-side jurisdiction check fails open by default, and the server never sees the attestation

- **Likelihood:** High. Bypasses need no skill: a VPN, Tor, or a self-hosted deploy.
- **Impact:** Medium. Regulatory: Robinhood stock tokens are Reg S securities, and SaveEZ would be preparing transactions for US persons or people in restricted countries.

**Location**
- `web/lib/server/geo.ts:63-71`
- `web/lib/jurisdiction.ts:52-57`
- `web/app/api/markets/[ticker]/buy/route.ts:43`
- `web/lib/server/agent/tools.ts:578`
- `web/app/api/chat/route.ts:64,136`
- `web/lib/attestation.ts` (storage in `localStorage` only)

**Description**

The only server-side control on the transaction-preparing routes is `geoCheck`. These routes are the markets buy route, `prepare_*` over REST, MCP and A2A, and the chat model's intents. `geoCheck` fails open in four ways:

1. **Unknown country is allowed** unless `GEO_BLOCK_UNKNOWN=1` (line 71). On Vercel, a request with no `x-vercel-ip-country` is allowed.
2. **Tor and other CDN pseudo-codes are allowed.**
   - Cloudflare's Tor code `T1` fails the `^[A-Z]{2}$` test, so it becomes `unknown` and is allowed. The comment on line 54 says it is handled.
   - `A1`/`A2` behave the same way.
   - Two-letter pseudo-codes such as `EU` and `AP` pass the regex and come out as **allowed**.
3. **Off Vercel, geo is switched off entirely** unless an operator sets `GEO_COUNTRY_HEADER`. Nothing stops a production build or start without it.
4. **The server never sees the attestation.** The `/start` attestation lives only in the browser (`localStorage`) and is enforced only by the client gate (`lib/tx-eligibility.ts`). The buy API, the agent `prepare_*` tools and the chat route never see it.

   For agents, the IP checked is the agent host's (often a US or EU cloud region), not the person's. The attestation is just text handed to the agent (`jurisdictionBlock()`).

**Scenario**

A US person on a VPN or Tor, or anyone using a self-hosted deploy without `GEO_COUNTRY_HEADER`, calls `POST /api/markets/AAPL/buy` or `prepare_buy` directly. They get signable steps. An agent in an allowed region prepares a SIP for a US person who never attested.

**Evidence**
- PoC `D-W-06 geoCheck ...` shows these cases allowed:
  - `cf-ipcountry: T1` with `GEO_COUNTRY_HEADER=cf-ipcountry`;
  - `EU` (status `allowed`);
  - no header on Vercel;
  - `cf-ipcountry: US` with no `GEO_COUNTRY_HEADER` set.
- Live: `curl localhost:3100/api/geo -H 'x-vercel-ip-country: US' -H 'cf-ipcountry: US'` returned `{"country":null,"status":"unknown","blocked":false}`.

**Fix**

```ts
// geo.ts
const PSEUDO = new Set(["T1", "A1", "A2", "XX", "EU", "AP", "O1"]);
const raw = (headers.get(h) ?? "").trim().toUpperCase();
if (PSEUDO.has(raw)) return { country: null, status: "unknown", blocked: true, source, message: TOR_MSG };
// fail closed in production unless explicitly opted out
const failClosed = env.NODE_ENV === "production" && env.GEO_ALLOW_UNKNOWN !== "1";
const blocked = isBlockedStatus(status) || (status === "unknown" && (env.GEO_BLOCK_UNKNOWN === "1" || failClosed));
```

Also:
- **Startup guard:** in production, if neither `VERCEL` nor `GEO_COUNTRY_HEADER` is set, refuse to start, or block every transaction route.
- **Server-side attestation:**
  - For the buy route: require a SIWE-signed attestation message (wallet, `ATTESTATION_VERSION`, timestamp), verified server-side.
  - For agent `prepare_*`: require an explicit `attested: true` input field and echo it in the answer.

**In plain words:** anyone on a VPN or Tor, or on a host that never set the country header, is treated as allowed. The "I am not a US person" promise is only checked in the browser.

---

### D-W-02 (Low): The browser reads `transfersPaused()`, which real Robinhood tokens do not have, so an issuer pause is never seen in the UI or chat cards

- **Likelihood:** High. It happens on every page load on mainnet.
- **Impact:** Low. Paused transfers revert on-chain, so funds are safe. But users are offered lock, withdraw, borrow, sell and gift actions that will revert. Collateral maths counts paused tokens as movable, and the risk page cannot warn.

**Location**
- `web/lib/usePortfolio.ts:121,176` (`mockStockAbi` `transfersPaused`)
- Consumers that never see the flag:
  - `web/lib/chat/buildCalls.ts:442,509,568,815`
  - `web/components/collateral-basket.tsx:102,141,690`
  - `web/app/(app)/themes/page.tsx:171`
  - `web/app/(app)/pay/page.tsx:281`
  - `web/app/(app)/risk/page.tsx:263`
- The agent path is correct: `web/lib/server/agent/chain.ts:5,79,126` (`tokenPaused`).

**Description**

The agent reader was moved to the real getter, `tokenPaused()`. The browser portfolio hook still calls the mock ABI's `transfersPaused()`. On a real Robinhood token that call reverts, so in the browser `transfersPaused` is always `undefined`, which counts as falsy, so the token is treated as not paused.

Neither path reads the registry's global pause, `paused()` on `0xe10b...1b00`. `feedFrozen()` also reverts on real Chainlink feeds; that one is harmless.

**Scenario:** the issuer pauses TSLA (`pause()`, so `tokenPaused()` returns true). The Borrow page and chat still offer "lock TSLA", "withdraw TSLA" and "borrow against TSLA", and the collateral basket counts the wallet's TSLA as movable. Each signature costs gas and reverts with `TransfersPaused`. The risk page shows "…" instead of "Paused".

**Evidence** (`eth_call` on AAPL token `0xaF3D...93f9`, 2026-11-29)

| Call | Selector | Result |
|---|---|---|
| `tokenPaused()` | `0x86c75e74` | `0x00…00` (works) |
| `transfersPaused()` | `0x4563f30a` | `execution reverted` |
| `paused()` | | `0x00…00` |
| `frozen()` on the AAPL feed | | `execution reverted` |
| registry `paused()` | | `0x00…00` |

**Fix**

In `usePortfolio.ts`:

```ts
const TOKEN_PAUSE_ABI = [{ type: "function", name: "tokenPaused", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] }] as const;
// replace the transfersPaused read
{ address: a.token, abi: TOKEN_PAUSE_ABI, functionName: "tokenPaused" },
// plus one read of the registry's global pause
{ address: STOCK_TOKEN_REGISTRY, abi: pausableAbi, functionName: "paused" },
// transfersPaused: tokenPaused || registryPaused; treat a failed read as "unknown", not "not paused"
```

Apply the same registry read in `agent/chain.ts`. In the browser, show "unknown" and disable entries when the read fails.

**In plain words:** if Robinhood freezes a stock token, the app will not notice and will keep offering actions that then fail.

---

### D-W-03 (Low): The browser step guard accepts an unlimited approval and any calldata to the router

- **Likelihood:** Low. It needs a compromised or buggy server answer, or a tampered response.
- **Impact:** Medium if it happens: an unlimited USDG allowance to a third-party aggregator router, plus calldata nobody checked.

**Location:** `web/components/markets/step-guard.ts:23-39`. It is called from `use-send-steps.ts`.

**Description**

The last check in the browser before the wallet opens (audit A-02 defence in depth) checks only these things:
- there are two steps;
- `value` is 0;
- step 1 is `USDG.approve(spender)` with the spender a pinned router;
- step 2 goes to that spender.

It does not check:
- that the approval amount equals `tx.quote.usdgIn`, which the header comment claims ("exact USDG approval");
- the swap selector (`swap` or `swapExactAmountIn`);
- the swap's recipient, token or amount.

**Scenario:** a server bug, or a compromised build or deploy pipeline, returns steps with `approve(KyberRouter, 2^256-1)`. The second step is router calldata whose `dstReceiver` is someone else. In that scenario the server's own checks have been skipped or are not running. The browser guard, the documented last line of defence (A-02), passes it. The wallet shows an unlimited approval to a familiar router.

**Evidence:** PoC `D-W-03`. `approve(router, 2^256-1)` followed by `0xdeadbeef` to the router returns `null` (accepted).

**Fix:** pass the reviewed `BuyTx` into the guard and decode both steps. The router ABIs and viem are already browser-safe.

```ts
export function buyStepsProblem(steps, expect: { usdgIn: bigint; token: string; recipient: string; minOut: bigint }) {
  // ...existing checks...
  if (d.args[1] !== expect.usdgIn) return "The approval is not for the exact amount.";
  const k = tryDecode(KYBER_ABI, swap.data) ?? tryDecode(PARASWAP_ABI, swap.data);
  if (!k) return "The swap is not a known router call.";
  // Kyber: desc.srcToken==USDG, dstToken==token, amount==usdgIn, dstReceiver==recipient, minReturn>=minOut
  // Velora: srcToken, destToken, fromAmount, beneficiary, toAmount>=minOut
}
```

**In plain words:** the last safety check in the browser would let an "approve everything" step through if the server ever sent one.

---

### D-W-04 (Low): The client jurisdiction gate's batch rule relabels an approval increase as an "exit"

- **Likelihood:** Low. It needs a crafted batch. Today no app builder emits approve-then-cancel, because `cancelPlanCalls` cancels first.
- **Impact:** Low. The gate runs in the person's own browser and is not a hard boundary. But the rule contradicts the stated policy ("an approval is an exit only if it lowers what is approved").

**Location:** `web/lib/tx-eligibility.ts:226-235` (batch rule, line 232).

**Description**

`classifyCalls` turns an entry `approve` into an exit whenever every later call to the same spender is an exit. It never compares the amount with the current allowance. So `[USDG.approve(SipRouter, huge), SipRouter.cancelPlan(X)]` classifies as `[exit, exit]`, and `checkTxEligibility` returns `null` even for a geo-blocked, unattested wallet.

A raised allowance cannot add buys beyond each plan's on-chain `buysLeft`. Its only effect is to restart a plan that was stuck for lack of approval: the keeper skips such plans as `no-approval`, and once restarted it runs them without any geo check.

**Scenario:** a geo-blocked user crafts that batch, for example in the console, to restart an under-approved plan.

**Evidence:** PoC `D-W-04`: `classifyCalls` gives `["exit","exit"]` and `checkTxEligibility` gives `null` with `attested:false` and `geo.blocked:true`.

**Fix:** apply the batch rule only when the spender is the person's own vault and every later call is `repay(...)`. Otherwise, require `approval.amount <= currentAllowance` (read the allowance) before calling an approval an exit.

```ts
const repayOnly = uses.every((x) => x.v.kind === "exit" && x.v.why === "repays a loan");
if (uses.length > 0 && repayOnly) return { ...c, kind: "exit", ... };
```

**In plain words:** the in-browser country gate can be tricked into approving more spending by pairing the approval with a "cancel" action.

---

### D-W-05 (Low): The pinned Velora partner word carries a 1 bps partner fee and an unverified flag. Whether the minimum is checked before or after the fee is not verified

- **Likelihood:** Medium. The word is in every live Velora build.
- **Impact:** Low. On-chain delivery might fall 1 bps under SaveEZ's `minOut`, and positive slippage may go to Velora or the partner. The fee is disclosed in the fee note.

**Location:** `web/lib/server/aggregator/routers.ts:316-323,348-351`.

**Description**

The only accepted non-zero `partnerAndFee` is:

```
0x45a6e007c874ffc6321d6fb90eac272dd6864bfa100000000000000000000001
```

Decoded:
- partner `0x45a6…4bfa`;
- fee field (low 14 bits) = **1**, which is 1 bps;
- **bit 92** set.

The comment says SaveEZ "sends no partner", and the refusal text reads "carries a partner fee", yet a 1 bps fee is accepted. The live `/api/markets/AAPL` answer itself reports "Router partner fee 0.01% is in the price."

The build sets `toAmount == minOut` exactly. If Augustus v6.2 deducts the partner fee after its `receivedAmount >= toAmount` check, the beneficiary gets up to 1 bps less than SaveEZ's minimum. The pre-sign simulation catches this only at build time, not at execution. What bit 92 means for surplus handling is not established in the code.

**Scenario:** the market moves between signing and inclusion until the swap fills at exactly `toAmount`. Augustus passes its check, takes the 1 bps partner fee, and pays the vault `minOut × 0.9999`, which is below the minimum SaveEZ showed as "Minimum received". Separately, when the fill beats `quotedAmount`, part of the positive slippage goes to Velora and a partner SaveEZ did not choose.

**Evidence:** PoC `D-W-05` decodes the word (fee=1, bit 92=1). `checkParaswapBuild` accepts the recorded build with `minReturn == destAmount`.

**Fix:** prefer a build with no partner fee, using Velora's `partner`/`partnerFeeBps=0` and `isSurplusToUser=true` parameters if they are supported on 4663. Otherwise make the minimum net of the fee, and verify against the verified Augustus v6.2 source:

```ts
const feeBps = BigInt(partnerAndFee & 0x3fffn);
const netMin = (b.minOut * 10_000n + (10_000n - feeBps) - 1n) / (10_000n - feeBps);
// send destAmount: netMin in the build, and check s.toAmount >= netMin
```

Fix the comment and the error text to match.

**In plain words:** the fallback router keeps a tiny 0.01% cut. Depending on how its contract counts, the person might get very slightly less than the minimum SaveEZ promised.

---

### D-W-06 (Low, residual of A-06): Off Vercel, every client shares one rate-limit bucket

- **Likelihood:** Medium on any self-hosted deploy.
- **Impact:** Low (availability). One client can use up the market read limit (60 per minute) and the buy limit (10 per minute, 120 per hour) for every user.

**Location:**
- `web/lib/server/agent/limit.ts:35-44` (returns `"local"`);
- `web/lib/server/aggregator/http.ts:28-47`.

**Description:** without `VERCEL` or `TRUSTED_IP_HEADER`, `agentClientIp` returns `"local"` for everyone. The same is true of the agent routes. Nothing stops a production start with this configuration. It is the same deployment mistake that switches geo off (D-W-01, point 3).

**Evidence:** 66 requests to `GET /api/markets` on `localhost:3100`, each with a different `x-real-ip` and `x-forwarded-for`. Results: 60 × 200, then 6 × 429. A further request from yet another `x-real-ip` got 429 with `retry-after: 23`.

**Fix:** when `NODE_ENV=production`, fail at startup (or log loudly and refuse the transaction routes) unless `VERCEL` or `TRUSTED_IP_HEADER` is set. Use a single shared helper, `assertProductionEdgeConfig()`, that checks both the IP header and the geo header.

**In plain words:** on a self-hosted server, one person sending a burst of requests can lock everyone out of the markets page and buying for a minute.

---

### D-W-07 (Low): A reference up to 26 hours old counts as "fresh" during market hours; the holiday table ends in 2027; no sequencer or round sanity checks

- **Likelihood:** Low.
- **Impact:** Low. During a feed outage or a mis-classified holiday, the tight "reference-band" path and the uncapped size (up to 50,000 USDG) are used against an old price. The 2% premium and 5% discount guards still apply.

**Location:**
- `web/lib/server/aggregator/prices.ts:15,23-27,57-70`;
- `web/lib/server/aggregator/routers.ts:580-591`.

**Description:**
- `fresh` means "market open and age ≤ 26 hours". So on an open-market day a feed that stopped 25 hours ago is "fresh". The buy then uses the 0.5% band around that old price and skips the 5,000 USDG closed-market cap.
- `HOLIDAYS` and `EARLY_CLOSE` stop at 2027. From 2028, holidays count as open market (for example, 4 July 2028).
- `readFeedsOnchain` ignores `answeredInRound` and the feed's min and max answer.
- The aggregator path does not check the L2 sequencer uptime feed. The deployment record already has `sequencerUptimeFeed`.

**Evidence:** PoC `D-W-07`. A 25-hour-old reference on Tuesday 10:30 New York time gives `basis: "reference-band"` for a 20,000 USDG buy. `isMarketOpen(2028-07-04T15:00Z)` is `true`.

**Fix:**
- Lower the market-hours freshness to the feed heartbeat plus a margin (for example ≤ 2 hours). Treat anything older as "not live", so the cap applies.
- Fail closed (not live) for dates after the last year in the holiday table.
- Read the sequencer uptime feed in the same multicall and refuse buys while it is down or within its grace period.
- Reject rounds where `answeredInRound < roundId`.

**In plain words:** if the price feed quietly stops during a trading day, the app still treats yesterday's price as "live" for up to 26 hours, and its holiday calendar runs out in 2028.

---

### D-W-08 (Info): Third-party fetchers follow redirects, most response bodies are unbounded, and Redis cache values are trusted on read

- **Likelihood:** Low. It needs a compromised upstream, or Redis shared across deploys.
- **Impact:** Low. Display data and memory only; never a buy.

**Location:**
- `routers.ts:122-133` (`getJson`);
- `issuers.ts:210-214` (registry `res.json()`);
- `hoodscan.ts:385-389`;
- `cache.ts:471-486`.

**Description:**
- Only the HoodScan fetch is size-capped. The registry, KyberSwap, Velora, OpenOcean and LI.FI answers are read whole.
- All fetches use the default `redirect: "follow"`. A compromised upstream could bounce the server to an internal URL. It would be blind SSRF, since only parsed numbers are used.
- Redis values (`saveez:agg:*`) are parsed and returned without validation. If one Upstash database is shared between preview and production deploys, any deploy can poison what another deploy displays, including token names and notes that reach agents.
- Buys never read the cache. I checked this.

**Scenario:**
- api.robinhood.com, or a CDN in front of it, answers with a 302 to `http://169.254.169.254/...`, or with a multi-hundred-MB JSON body. The server follows the redirect, or buffers the whole body, on the hourly registry refresh.
- A preview deploy sharing the production Upstash database writes `saveez:agg:markets` with altered names and notes, which production then serves to users and agents for up to 60 seconds.

**Evidence:** source review.
- `getJson` and `fetchRegistry` pass no `redirect` option and call `res.json()` with no cap.
- `redisGet` returns `JSON.parse(body.result)` directly.

**Fix:**
- Pass `redirect: "error"` on every third-party fetch.
- Reuse `readCapped` for all of them.
- Prefix cache keys with `VERCEL_ENV` and the build id.
- Re-run `parseRegistry`, `parseHoodscan` or the relevant schema on values read from Redis.

**In plain words:** the outside data feeds are trusted a little more than they need to be. They cannot reach a buy, but they could put bad display data on screen.

---

### D-W-09 (Info): KyberSwap's Robinhood Chain router and executor are trusted without verified source

- **Likelihood:** Low.
- **Impact:** Medium if the router does not enforce `minReturnAmount` as the Base version does.

**Location:** `routers.ts:21-27,187-195,212-237`.

**Scenario:** the 4663 router differs from Base in how it measures the output (for example, it measures the executor's balance, not `dstReceiver`'s). A route that simulated fine at build time is then sandwiched at execution, and the on-chain minimum does not protect the person.

**Evidence:** the code's own comment at `routers.ts:24-25` says the bytecode differs from Base and the source "was not readable". The pins come from three recorded builds (see `fixtures/kyber-build-*`).

**Description:** the file itself records that the source of the KyberSwap router on 4663 could not be read, and that its bytecode differs from the Base deployment. The router's own `minReturnAmount` check, which is what protects at execution time (the simulation only covers the moment of the build), is therefore unverified. So are:
- the meaning of flag `0x200`;
- the executor's handling of unrestricted `targetData`.

The pins (executor, flags, no approve target, receivers) are sound as an allowlist, but they are not proof of behaviour.

**Fix:** before switching on `NEXT_PUBLIC_MARKETS_BUY`:
- obtain the verified source, or compare runtime bytecode with a verified deployment elsewhere;
- record the analysis next to the pins;
- on a fork, test that a build with a lower real output reverts on-chain.

**In plain words:** the main router is trusted on the strength of recorded examples, not a read of its code.

---

### D-W-10 (Info): The test-deployment switch cannot activate in production, but the placeholder record ships in the client bundle

- **Likelihood:** Very low.
- **Impact:** High if it ever activated: users would be pointed at placeholder contract addresses.

**Location:** `web/lib/contracts.ts:2,23-24`.

**Description:** `useTestDeployment` requires `SAVEEZ_TEST_DEPLOYMENT=1` and `NODE_ENV !== "production"`.
- **Build:** in the production build the minifier folded the condition away.
  - **Browser:** the client chunk `.next/static/chunks/2lf3yr8d5xw1y.js` reads `o=(void 0!==t.default&&t.default.env?.SAVEEZ_TEST_DEPLOYMENT,r)`. The comma expression always yields `r`, and `r=JSON.parse('{...}')` in the same chunk has `"payroll":""`, `"sipRouter":""`, `"vaultFactory":""` and empty lending adapters. That is the real `robinhood.json`, not the test record with `"payroll":"0xe9a9…5867"`.
  - **Server:** the chunk reads `c=("u">typeof process&&process.env?.SAVEEZ_TEST_DEPLOYMENT,a)`, which binds the real record the same way.
- **Runtime:** `GET /api/agent/list_assets` gives `contractsDeployed:false`, and `prepare_buy` gives `not_deployed`.
- **Residual:** the whole `robinhood.test.json`, with its placeholder SaveEZ addresses and a `deployer`, still ships to browsers in the same chunk. A `next dev` deploy with the variable set would point users at those placeholders.

**Scenario:** someone hosts a preview with `next dev` (where `NODE_ENV` is `development`) and copies a test `.env` that contains `SAVEEZ_TEST_DEPLOYMENT=1`. Every page and agent `prepare_*` then targets the placeholder SipRouter, VaultFactory and GiftBox addresses.

**Evidence:** the bundle excerpts and runtime answers above.

**Fix:** move the test record behind `lib/test-env.ts`. For example, set a `globalThis.__SAVEEZ_TEST_DEPLOYMENT__` object there and read it in `contracts.ts`, so the JSON is never imported by app code. Add a startup assertion that `DEPLOYMENT` is not the test record unless `NODE_ENV === "test"`.

**In plain words:** the test addresses can never be used by the real site, but they are still sent to every visitor's browser.

---

### D-W-11 (Info): Revert reasons from third-party contracts are shown word for word

**Location:** `web/lib/txError.ts:125`, used by `use-send-steps.ts` and `useTx.ts`.

- **Likelihood:** Low.
- **Impact:** Low: a phishing-text channel, not code execution.

**Description:** `The contract refused: ${revert.reason}` shows any revert string. On the markets path that includes strings from KyberSwap or Velora executors and pools, which are third-party text, and possibly phishing text ("visit … to claim"). React escapes it, so there is no XSS.

**Scenario:** a hostile pool or token on a route reverts with `require(false, "Swap failed: re-verify your wallet at <phishing link>")`. The Markets buy panel then shows "The contract refused: Swap failed: re-verify your wallet at …".

**Evidence:** source review of `txError.ts:118-127`. `use-send-steps.ts` passes failures through `explainTxError`.

**Fix:** show `KNOWN[name]`, or a generic "The router refused this swap", for calls whose `to` is not a SaveEZ contract.

**In plain words:** an error message written by someone else's contract can appear in the app as-is.

---

### D-W-12 (Info): Small robustness gaps

- **Likelihood:** Medium.
- **Impact:** Low. Wasted work and generic errors; no money at risk.
- **Evidence:** source review of the lines cited in each item below.
- **In plain words:** a few places do expensive work before a cheap check, or answer with a bare server error.
- **Scenario:** a script repeatedly asks the buy route for a buy-once token that has a verified feed but is not one of the 22 vault assets, with `recipient: "vault"`. Each request, within the limit, spends venue quotes, builds and an RPC simulation before the cheap refusal.

1. **Buy route order of work.** `buy/route.ts:84-95` checks `not-a-vault-asset` only after quoting, building and simulating. Each refused request still costs 2 venue quotes, up to 2 builds and an RPC simulation. Move the `ASSETS` check before `buildBestBuyTx`, using `pinnedBySymbol(ticker)`.
2. **Keeper register.** `app/api/keeper/register/route.ts` has:
   - no body size cap (`request.json()`);
   - no route-level limit when the database is not configured (it then answers "not configured" anyway);
   - unhandled `readContract` failures, which become a generic 500.

   Wrap the reads in try/catch and use `readBody`.
3. **Chainlink decimals.** `readFeedsOnchain` trusts `decimals()` per call. Pinning `feed.decimals` from the record and comparing would catch a swapped proxy.

---

## Jurisdiction coverage (which paths check what)

| Transaction origin | Server geo | Client gate (attestation + geo, `tx-eligibility`) | Notes |
|---|---|---|---|
| Markets "Buy at best price" (`useSendSteps`) | Yes (`buy` route, 451) | Yes (added 23:05; unknown selector counts as entry) | No server attestation (D-W-01) |
| Invest buy, plan, run now, earn (`useTx`) | n/a (contract calls from the browser) | Yes | Page also disables buttons (`useBuyEligibility`) |
| Pay salary claim with SIP lines | n/a | Yes; an all-cash claim is an exit | |
| Themes buy and plans (grep) | n/a | Yes (via `useTx`) | Buttons are disabled on geo only |
| Gifts send / open (grep) | `api/gifts/research` only | Yes (`create` and `open` are entries in `RULES`) | Recipient's own gate runs on open |
| Borrow, lock, raise cap (`collateral-basket`) (grep) | n/a | Yes (`addCollateral`, `borrow`, `setBorrowCapBps` are entries) | Page shows `GeoNotice` only, but the gate binds |
| Chat model cards | Yes (non-exit intents, 451) | Yes (cards run through `useTx`) | |
| Chat slash-command cards | **No** (built in the browser) | Yes (via `useTx`) | Documented in `chat/route.ts:38-40` |
| Agent `prepare_*` (REST, MCP, A2A) | Yes (geo from the agent host's IP) | n/a | Attestation is text to the agent only (D-W-01) |
| Keeper `executePlan` (server) | No (by design: plan set while eligible) | n/a | |
| Exits: withdraw to self, repay, unlock, stop earning, cancel plan, decline/revoke gift, lower approval, keeper off | Never blocked | Never blocked (checked `RULES`) | The batch rule over-extends "exit" (D-W-04) |

## Checked and found safe

**Aggregator and buy route**
- **Router pins:**
  - KyberSwap `0x6131…37b5` and Velora `0x6A00…1068` are the same in `routers.ts` and `step-guard.ts`.
  - The router address is checked in both the quote and the build answers.
  - Velora's `chainId` must be 4663.
  - ETH value must be 0.
- **`checkKyberBuild`:**
  - function `swap`; `srcToken` USDG; `dstToken` the requested token;
  - `amount` exact; `dstReceiver` the recipient;
  - no fee receivers; `approveTarget` zero; executor allowlisted;
  - every `srcReceiver` is the executor, and the `srcAmounts` sum to exactly `amount`;
  - empty permit; flags inside `0x200`; `clientData` ≤ 2 KB; `minReturn` ≥ SaveEZ minimum.
- **`checkParaswapBuild`:**
  - function `swapExactAmountIn`; tokens and `fromAmount` exact;
  - beneficiary is the recipient (zero only when sender = recipient);
  - executor allowlisted; `partnerAndFee` pinned; empty permit;
  - `toAmount` ≥ minimum; `quotedAmount` ≥ `toAmount` and within 50 bps of the venue quote.
- **Reference band (`planMinOut`):**
  - needs a verified Chainlink feed no older than 120 hours;
  - refuses prices more than 2% over or 5% under the reference;
  - fresh reference: the 50 bps band, taking the stricter of band and quote slippage;
  - closed market: 5,000 USDG cap, with a floor at reference + 2%;
  - user slippage is clamped to 0–100 bps;
  - a feed timestamp in the future is rejected.
- **Simulation is mandatory:**
  - no simulator, a thrown error or `ok:null` all give 503;
  - the recipient's balance change must reach `minOut`;
  - RPC error text is never passed on.
- **Approvals and recipients:**
  - the approval is for exactly `usdgIn`, only to the chosen router's spender;
  - the recipient is only the sender or `vaultOf(sender)` (zero vault refused);
  - the request body is a strict schema (no `to`, `data` or recipient address accepted) and capped at 2,000 bytes.
- **Token source:** the buy token comes only from the pinned allowlist, never from the cache or live registry. Ticker and token mismatches are refused. The live registry can only add compare-only rows; look-alike symbols are dropped and `cleanText` strips markup, bidi and control characters.
- **HoodScan:** numbers only, joined by address with `Object.hasOwn`, 4 MB cap, staleness check on `ts`, never used for a buy.
- **Cache keys:**
  - sizes snap to a 13-step ladder (at most 4 per request), so key cardinality is bounded;
  - a failed load is never cached;
  - buys never touch the cache.
- **Error handling:**
  - venue error text is never echoed (fixed strings only);
  - unknown errors give a generic 503;
  - live probes with `__proto__`, `constructor`, `%2e%2e`, bad sizes and `q=<script>` returned clean 400, 404 or 200 answers with no leaks.
- **Cross-site POSTs:** refused (live: an `origin: https://evil.example` POST to the buy route gave 403).

**Network and wallet**
- **`addChainParams`:** constants only (`0x1237`, the official public RPC, the official explorer, ETH with 18 decimals). It never includes `NEXT_PUBLIC_RPC_URL`. Its only caller is `shell.tsx:573`.
- **Wrong-network checks:** `assertWalletChain` and the per-send chain checks in `useTx` and `useSendSteps` re-read the wallet's chain before signing.

**CSP**
- Confirmed live: no third-party script origins; `frame-ancestors 'none'`; `object-src 'none'`; `base-uri` and `form-action` set to `'self'`; `connect-src` limited to self, the RPC and Blockscout; TradingView frame only; HSTS; `X-Frame-Options: DENY`; `nosniff`.
- `'unsafe-inline'` for scripts is the accepted W-06 risk.

**Agent surface**
- Geo is checked before the body is read on REST.
- `prepare` re-checks the deployment and wallet checksum, checks every `to` against `{USDG, SipRouter, VaultFactory, own or predicted vault}`, refuses non-exact approvals, and only ever sends value 0.
- Unknown input fields are refused. This rests on the `normalize.ts` header and existing tests; I did not trace it line by line.
- `own()` and `Map` stop `__proto__` lookups.
- MCP batches are capped at 5, with per-message and shared `prepare` limits.
- `/mcp` and `/a2a` have an origin check.
- Third-party text is marked `untrusted` (`tools.ts`) and run through `cleanText`. The `cleanText` part rests on grep: `agent/markets.ts:71` `txt()`.
- `tokenPaused` is read correctly in `agent/chain.ts`.

**SipRouter v2 wiring**
- **`planSetupCalls`:** the approval is exactly the other plans' remaining need plus the new total; an unlimited allowance is lowered; buy counts must be 1–520.
- **`cancelPlanCalls`:** only lowers the approval.
- **`oneTimeBuyApproval`:** plan need plus the buy.
- **Executors:** `setExecutorCall` rejects zero and malformed addresses; the executor list is re-verified with `isExecutor`.
- **Errors:** `txError` decodes SaveEZ errors.

**Keeper**
- Constant-time `CRON_SECRET` comparison (secret at least 16 characters).
- Simulate before send.
- `canExecute` checked per row.
- Rows are dropped as "not-allowed" only when the bot really is `SipRouter.keeper()`.
- Register verifies the plan and `keeperAllowed` on-chain.

**Client gate (`tx-eligibility`)**
- Classifies by selector; unknown or undecodable calls are entries.
- Any call with value above 0 is an entry.
- A failed geo fetch fails closed for entries.
- Exits are never blocked.

---

## Comparison with earlier reports (opened only after the findings above were written)

- **D-W-05** overlaps **A-02** (AGENTS-AND-MARKETS.md:55-66). That report reached the **same** concern independently:
  - It says Augustus "checks `receivedAmount >= toAmount` and only then takes the partner fee and the surplus share", so a build with a fee can pay less than `minOut`.
  - It notes Velora's documented 50/50 surplus split with the partner.
  - It recommended pinning the observed word, with a fee field of at most 1.

  The fix pinned the word but left `toAmount == minOut`. As a result, the gap that A-02 described (up to 1 bps under the minimum, plus half of any surplus going to a partner SaveEZ did not choose) is still live. Neither report verified the ordering against Augustus source. This strengthens D-W-05; consider raising it to Medium if the ordering is confirmed.
- **D-W-06** is the residual of **A-06**, recorded there as "Fixed" because `TRUSTED_IP_HEADER` was added. The shared bucket is still the default, and I demonstrated it live.
- **New in this delta:** D-W-01 (geo fail-open defaults, `T1`, no server attestation), D-W-02 (`transfersPaused` mock-ABI read on real tokens), D-W-03, D-W-04 (the new client gate, added during this audit), D-W-07 (freshness window and holiday table), D-W-08 (redirects, size caps, Redis), D-W-10 (test-switch analysis), D-W-11 and D-W-12.

---

## Fix status (2026-11-29)

The PoCs in `web/lib/audit/delta/delta-web.test.ts` are flipped: each now asserts the fixed behaviour (12 tests, all passing; the D-W-01 geo PoC that was mislabelled "D-W-06" is now D-W-01, and D-W-06 has its own test). `npm test`, `npx tsc --noEmit -p .` and eslint on the changed files pass. The production build at `localhost:3100` predates these changes and was not rebuilt.

| ID | Status | What changed |
|---|---|---|
| D-W-01 | Fixed | Fails closed in production on every transaction-preparing route. Agents and the buy body take `attested: true`. |
| D-W-02 | Fixed | The browser reads `tokenPaused()` plus the registry's global `paused()`. Paused tokens get a calm "paused by the issuer" state. |
| D-W-03 | Fixed | The browser guard checks the exact typed amount, the pinned spender and the pinned router function before the wallet opens. |
| D-W-04 | Fixed | The batch rule is now "a repay covers it". Anything else counts as an exit only if it does not raise the on-chain allowance. Regression tests added. |
| D-W-05 | Fixed | Velora is asked for a zero partner fee, and any fee-bearing partner word is refused. Verified live on 4663 and recorded as fixtures. |
| D-W-06 | Fixed | Production off Vercel without `TRUSTED_IP_HEADER` (or `GEO_COUNTRY_HEADER`) refuses transaction routes with a configuration error. |
| D-W-07 | Fixed (partly) | "Fresh" now means updated within 2 hours. Years past the holiday table count as closed. `answeredInRound < roundId` is rejected. No sequencer check (no feed exists). |
| D-W-08 | Fixed | No redirects and capped bodies on every third-party fetch. Redis values are schema-checked and keys are namespaced. |
| D-W-09 | Open | KyberSwap's 4663 router source is still unverified. Not fixable in code; do it before `NEXT_PUBLIC_MARKETS_BUY=1`. |
| D-W-10 | Fixed | `contracts.ts` no longer imports the test record, so no bundle can contain it. |
| D-W-11 | Fixed | Third-party revert text is replaced by SaveEZ's own messages. |
| D-W-12 | Fixed | The buy route checks vault assets before quoting. Keeper register is hardened. Feed `decimals()` must match the pinned value. |

### D-W-01

**Server check fails closed** (`web/lib/server/geo.ts`, `web/lib/jurisdiction.ts`, new `web/lib/server/edge-config.ts`):
- `normalizeCountry` treats these as unknown, never as a country:
  - CDN pseudo codes: `T1`, `XX`, `A1`, `A2`, `O1`, `EU`, `AP`;
  - ISO reserved codes: `AA`, `QM` to `QZ`, `XA` to `XZ` (except Kosovo's `XK`), `ZZ`.
- In production an unknown country, including Tor and the pseudo codes, is blocked (`reason: "unknown"`, HTTP 451, `restricted_jurisdiction`). Only an explicit `GEO_ALLOW_UNKNOWN=1` lifts this; a listed country is never lifted.
- Off Vercel in production, `GEO_COUNTRY_HEADER` and `TRUSTED_IP_HEADER` are both required.
  - Without them, `geoCheck` returns `reason: "config"`, `geoGuard` answers 503 with `code: "geo_not_configured"`, and the error is logged.
  - `GEO_ALLOW_UNKNOWN` does not lift this.
- Development (`next dev`) keeps working. There, unknown is allowed unless `GEO_BLOCK_UNKNOWN=1`.

**Where it applies:** the markets buy route, agent `prepare_*` over REST (451 or 503), MCP and A2A (new code `geo_not_configured`, also in OpenAPI), and chat card-building turns (non-exit intents only).
- `/api/geo` stays a read-only 200 and now returns `reason`.
- The browser gate shows calm, separate messages for an undetermined country and for a site that is not set up.
- Exits are never blocked.

**Attestation visible to the server:**
- `prepare_buy`, `prepare_sip_plan` and `prepare_deposit` take an optional `attested` boolean.
  - Without it, the steps are still built. The answer carries `jurisdiction.attested: false` and a prominent `jurisdiction.attestationRequired` note, and `nextActions[0]` (still starting "Check who is buying first") says not to let the person sign yet.
  - `attested: false` prepares nothing.
  - Examples and corrected calls never set it.
- The markets buy body takes `attested: true`, and the answer carries `jurisdiction: { attested, attestationRequired? }`. The buy panel sends it only after `hasAttested(address)`.
- The tool descriptions, llms.txt, skills, OpenAPI, `docs/AGENTS-API.md` and `docs/LAUNCH.md` say that the IP an agent request comes from is the agent's own server, so for agents the attestation is the control.

**Note for the local smoke run:** a local production build now needs `GEO_COUNTRY_HEADER`, `TRUSTED_IP_HEADER` and `GEO_ALLOW_UNKNOWN=1` in `web/.env.local` before `scripts/agent-smoke.sh` gets past the guard (documented). The response contract the script checks is unchanged.

### D-W-02

- `web/lib/usePortfolio.ts` reads `tokenPaused()` (ABI in the new `web/lib/token-pause.ts`).
- When the deployment record names it, it also reads the registry's `paused()` (`STOCK_TOKEN_REGISTRY` from `stockTokenRegistry`, `0xe10b…1b00`). That read is appended last to the base reads, so no offset moves.
- `pauseState` combines the two:
  - paused if either read says so;
  - not paused only if both reads worked;
  - otherwise unknown (shown as "…").
- The agent reader (`agent/chain.ts`) also reads the registry pause.
- Copy is calm and says "paused by the issuer" in all of these: the collateral basket, the risk page, the pay page notice, chat card refusals and the `TransfersPaused` revert text.

### D-W-03

`components/markets/step-guard.ts` `buyStepsProblem(steps, { usdgIn, recipient? })` checks that:
- the approval amount equals the amount the person typed. The buy panel stores the typed amount with the prepared buy and also requires it to equal `tx.quote.usdgIn`;
- the spender is a pinned router and the swap goes to that router;
- the swap selector is that router's pinned function (KyberSwap `swap` `0xe21fd0e9`, Velora `swapExactAmountIn` `0xe3ead59e`). A test pins these against the server ABIs.

It also decodes the swap and checks:
- the source token is USDG;
- the amount spent is the typed amount;
- for "My wallet", the receiver is the connected wallet.

### D-W-04

`web/lib/tx-eligibility.ts`: an approval followed by calls to its spender is an exit only when:
- the spender is not a known non-vault contract (USDG, SipRouter, Payroll, VaultFactory, GiftBox, Morpho, the swap adapter, asset tokens, lending adapters or feeds), so a vault `repay` selector sent to, say, the router covers nothing;
- every one of those calls is a vault repay (`repay(address,uint256)`, also inside a vault `multicall`); and
- the approved amount is at most the sum of those repay amounts.

The old "spender only used by exits later" rule is gone. Anything else, such as approve then cancel, is an exit only if the gate's allowance read shows the approval does not raise the current allowance. The PoC is a regression test in both `delta-web.test.ts` and `tx-eligibility.test.ts`, together with partial, multi-loan, over-approval and "repay selector to a non-vault contract" cases.

### D-W-05

- Live read-only check on Robinhood Chain (network 4663) on 2026-11-29:
  - `/prices?…&partner=saveez&partnerFeeBps=0` answers `partnerFee: 0`.
  - `/transactions/4663` with `partner: "saveez", partnerFeeBps: "0"` encodes `partnerAndFee = 1 << 92` (no partner address, fee field 0).
  - Recorded as `fixtures/paraswap-price-aapl-100usdg-nofee.json` and `fixtures/paraswap-build-aapl-100usdg-nofee.json`.
- `routers.ts` sends these parameters on every Velora quote and build. `checkParaswapBuild` refuses:
  - any word whose fee field (low 14 bits) is non-zero ("carries a partner fee");
  - any word other than `0` or `1 << 92`.
- With no fee taken after Augustus checks `toAmount`, `toAmount == minOut` holds as delivered.
- What bit 92 switches is still not verified against Augustus source. Its fee field is zero.
- Positive surplus above `quotedAmount` still follows Velora's default handling; it never lowers delivery below the minimum.
- The three older recordings (default 1 bps word) are now refusal cases in the tests.

### D-W-06

- The edge-config check in `geoCheck` refuses every transaction route in production off Vercel when `TRUSTED_IP_HEADER` is missing (503 `geo_not_configured`), instead of sharing one global bucket.
- Read routes still share the "local" bucket in that configuration (availability only). This is documented in `docs/AGENTS-API.md` and `docs/LAUNCH.md`.

### D-W-07

**Live window** (`prices.ts`):
- `LIVE_MAX_AGE_HOURS = 2`: a reference counts as fresh (tight band, no cap) only when the market is open and the feed updated in the last 2 hours.
- `planMinOut` re-checks the age itself. A 25-hour-old price during market hours gets the closed-market rules: a 5,000 USDG cap and quote slippage with a floor at reference + 2%.
- The label reads "Not updated for N h".
- The buy panel copy and the `closed-market-cap` message say "not live" instead of only "market closed".
- Because the feeds update on a 0.5% deviation, a quiet stock may fall back to the closed rules during market hours. That is the safe side.

**Holiday table:** `isMarketOpen` treats any year outside `MARKET_YEARS_COVERED` as closed. The set is derived from the holiday table, currently 2026 and 2027. No 2028 dates were added from memory.

**Rounds:** `readFeedsOnchain` rejects rounds where `answeredInRound < roundId`.

**Not done:** the sequencer check, because Robinhood Chain has no Chainlink sequencer uptime feed (docs/ROBINHOOD-CHAIN.md, key finding 2). The feeds' min and max answer are not read either.

### D-W-08

- Every venue, registry and HoodScan fetch passes `redirect: "error"`.
- Bodies are read with a cap (shared `readCapped` in the new `aggregator/body.ts`): 1 MB for venues, 2 MB for the registry, 4 MB for HoodScan.
- `cached()` takes a validator (a test round-trips real aggregate, list, quote, registry and HoodScan values through JSON and the schemas unchanged):
  - Values read back from Redis are re-checked with zod schemas (new `aggregator/cache-schemas.ts`; the registry rows are re-parsed with its own schema). Text with control or bidi characters is refused, and anything that fails is loaded fresh.
  - Without a validator, a key never reads Redis.
- Keys are namespaced `saveez:agg:<VERCEL_ENV>:<deployment or commit id>:`.

### D-W-10

- `web/lib/contracts.ts` no longer imports `robinhood.test.json`. `web/lib/test-env.ts`, which only the Node test runner loads via `--import`, puts the record on `globalThis`.
- `contracts.ts` uses that record only when all of these hold:
  - `window` is undefined;
  - `NODE_TEST_CONTEXT` is set (by `node --test`);
  - `SAVEEZ_TEST_DEPLOYMENT=1`;
  - `NODE_ENV` is not `production`.
- No app module imports the test JSON (only `network.test.ts` and `test-env.ts` do). The JSON is therefore not in the module graph of any Next.js entry, so neither the client nor the server bundle can contain the placeholder addresses. This holds whatever the minifier does with the condition.
- A test checks the source and spawns a child with `--import test-env` but without `NODE_TEST_CONTEXT`; the child gets the real (empty) record.
- To confirm after a rebuild, grep `.next` for `0x9b6296489089469aeab70238ad0fe62b79861e35` (the test SipRouter); it should not appear.

### D-W-11

- `txError.ts` shows a revert string only through a small map of known Morpho, Uniswap and ERC-20 messages, in SaveEZ's words. Anything else becomes "The contract refused this transaction. Nothing changed."
- viem's own "Execution reverted with reason: …" messages are never passed on.
- `useSendSteps` shows only fixed messages for router failures, wallet rejection and on-chain failure.

### D-W-12

- The buy route refuses `not-a-vault-asset` from the pinned allowlist before any quote, build or simulation. The post-build check stays.
- `keeper/register`:
  - the body is capped at 1 KB via `readBody`;
  - chain reads are wrapped and answer 503;
  - without the database it answers "not configured" before any work.
- `referenceFor` refuses a feed whose `decimals()` differs from the pinned record.

**Also affected:** `/api/gifts/research` and `/api/research/access/pay` use `geoGuard`, so they fail closed in production too.

**Stale elsewhere (out of scope here, not edited):**
- `README.md`, `docs-site/` and `web/public/guide/` still say an unknown country is allowed unless `GEO_BLOCK_UNKNOWN=1`.
- `docs/SECURITY-AUDIT.md`, `docs/SECURITY-CHECKLIST.md` and the A-06 rows in `docs/audit/AGENTS-AND-MARKETS.md` still describe the old defaults (unknown allowed, shared bucket off Vercel).
