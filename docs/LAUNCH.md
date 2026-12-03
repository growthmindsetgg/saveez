# SaveEZ launch runbook: Robinhood Chain and Vercel

> **Deployed and live.** The SaveEZ contracts went live on Robinhood Chain mainnet (chain id 4663) on 3 December 2026, and https://saveez.app serves the mainnet build (Vercel project `saveez`, Supabase database `saveez-mainnet`). The testnet build moved to https://testnet.saveez.app (Vercel project `saveez-testnet`).
>
> | Contract | Address |
> |---|---|
> | SipRouter | `0x2587d4972e13566bd52046DB9a7A32011fB9b9dC` |
> | SellRouter | `0xa85167Cd26A38c8b3F7503D15Ae5Cd0837a1a754` |
> | Payroll | `0xdE841fAF83E64Fb1043947FDa75859b44ebC459D` |
> | VaultFactory | `0xF99016f6AC5C1DAFFfAB20BDB1FcE35757C8a276` |
> | GiftBox | `0x639dbC4557BEF3B0526c83284E5082A3f5a0de40` |
> | Everything else (vault implementation, PriceGuard, adapters, the five lending adapters) | `deployments/robinhood.json`, and the table at the top of `docs/MAINNET.md` |
>
> Still open after launch: the owner's real-money smoke test (section 8), monitoring and alerts (9.1), and the items in `docs/MAINNET-READINESS.md`. This runbook stays as the how-to for checks, a future redeploy or a move to a new host.

This runbook takes SaveEZ from this Windows PC to a live site on your own domain, with the contracts on Robinhood Chain mainnet (chain id 4663, an Arbitrum Orbit L2). Follow it in order. It is written for PowerShell on Windows. Copy each command exactly, one block at a time.

Ground rules:

- Only you run anything that costs real money. An assistant never deploys to mainnet, never funds a wallet and never holds a key.
- This runbook is for Robinhood Chain mainnet, where every transaction is real money. Practice first on the SaveEZ testnet build ("Testnet mode" below) or on a local fork (README.md, "Quick start"). A mainnet build must set `NEXT_PUBLIC_NETWORK=robinhood`: with it unset the site builds for the testnet.
- Never paste a private key, seed phrase, database key or API key into a chat, an issue, a commit or a screenshot. They go into a password manager, an encrypted keystore, or the Vercel "Secret" field, and nowhere else.
- Wherever you see `yourdomain.com`, use your real domain. Most blocks start with `$domain = "yourdomain.com"` so you type it once per PowerShell window.
- `.sh` scripts run in **Git Bash**, not WSL. This runbook calls it by its full path, `& "C:\Program Files\Git\bin\bash.exe"`, because plain `bash` on Windows can open WSL instead.

## What cannot be undone

Read this first. These things are permanent the moment they happen:

| Action | Why it is permanent |
|---|---|
| Deploying the contracts | They have no owner, no pause and no upgrade. The code, the asset list, the adapters, the fees, the fee recipient and the keeper address are fixed forever. Fixing anything means a new deployment and asking every user to move by hand. |
| `FEE_RECIPIENT` | Fees go to this address forever. If you lose its keys, fees are lost forever. If someone steals its keys, they collect the fees forever. |
| `KEEPER_ADDRESS` | The trigger bot's address is written into SipRouter forever. If its key is lost, the default bot cannot be replaced (people can still run their own buys or approve another executor). If it leaks, see 9.3. |
| Any mainnet transaction (deploy, funding a wallet, a test buy) | Blockchain transactions cannot be reversed. |
| Pushing a secret to GitHub | Deleting it later does not un-leak it. Treat it as stolen and replace it. |
| Turning on DNSSEC with a wrong DS record | Not permanent, but the domain stops resolving for many visitors until fixed, and the fix can take a day or more to spread. |

## Testnet mode (the default build)

The team runs SaveEZ on Robinhood Chain **testnet** first and moves to mainnet later. The website has two modes, chosen by `NEXT_PUBLIC_NETWORK` at build time (web/lib/network-config.ts):

| `NEXT_PUBLIC_NETWORK` | Network | Money |
|---|---|---|
| unset (default) or `robinhood-testnet` | Robinhood Chain Testnet, chain id 46630, RPC `https://rpc.testnet.chain.robinhood.com`, explorer `https://explorer.testnet.chain.robinhood.com` | SaveEZ test tokens (tAAPL, tNVDA, tSPY, tQQQ, tTSLA, tGOOGL, tMSFT, tAMZN, tMETA, tSPCX) and test USDG (tUSDG). No real value. |
| `robinhood` | Robinhood Chain mainnet, chain id 4663 | Real Robinhood stock tokens and USDG. Real money. |

Any other value stops the build. To move the default to mainnet later, change `DEFAULT_NETWORK` in web/lib/network-config.ts.

What the testnet build does:

- Every page shows a calm "Test network · test money, no real value" strip and a "Test network" chip in the header. Cash shows as tUSDG.
- Home and Invest show a "Get test funds" panel: free test ETH for gas from Robinhood's faucet (`https://faucet.testnet.chain.robinhood.com`), and a button that calls the test USDG contract's public `faucet()` (1,000 tUSDG per wallet, once a day; the panel shows when the wallet can ask again).
- Markets still shows live **mainnet** prices for comparison, says so, and "buy at best price" is always off on testnet.
- Agents (REST, MCP, A2A, llms.txt) report chain 46630, tUSDG and the test tokens, and say the money has no real value.
- **Jurisdiction:** the test tokens are SaveEZ's own tokens with no value, not Robinhood's Reg S securities, so on testnet the self-attestation, the IP country check and the send-time gate stay in the code but block nothing (web/lib/network.ts `JURISDICTION_ENFORCED`, derived from the network only, with no separate switch). Exits work as always. On a mainnet build every safeguard is on exactly as before. A legal review is still needed before the mainnet launch.

Putting the testnet deployment into the website:

1. The contracts engineer runs `script/DeployRobinhoodTestnet.s.sol` (testnet only; steps in docs/TESTNET.md). It writes `deployments/robinhood-testnet.json` with every key of the mainnet record plus `"testnet": true`, `"chainId": 46630`, the faucet keys (`faucet`, `faucetAmount`, `faucetCooldown`, `faucetFunction`, `ethFaucetUrl`) and the test tokens (`tNVDA`, `tSPY`, ... with `RealTicker`, `Name` and `StartPrice` per token).
2. Copy it over the placeholder by hand (gen-abis.py only copies the mainnet record):

```powershell
cd C:\SaveEz
Copy-Item deployments\robinhood-testnet.json web\lib\deployments\robinhood-testnet.json
```

3. A record with another chain id, or without `"testnet": true`, is ignored and the site shows "Launching soon" (fail closed).

Vercel: previews (branches) leave `NEXT_PUBLIC_NETWORK` unset, so they now build for the testnet. Set `NEXT_PUBLIC_NETWORK=robinhood` on Production only when you go to mainnet. A local anvil fork of mainnet keeps chain id 4663, so it also needs `NEXT_PUBLIC_NETWORK=robinhood` in `web\.env.local`.

## 1. Before you start

### 1.1 Decide these first

1. **Vercel plan: Pro, not Hobby.** Vercel's Hobby plan is for non-commercial personal use only, and SaveEZ charges fees. Hobby also limits cron jobs to once a day with timing anywhere inside the hour. Use a Pro team. ([Vercel fair use](https://vercel.com/docs/limits/fair-use-guidelines), [cron limits](https://vercel.com/docs/cron-jobs/usage-and-pricing))
2. **DNS host: one that supports SVCB records and DNSSEC.** Agent discovery (DNS-AID, section 5) needs an SVCB record. Vercel DNS lists `HTTPS` but not `SVCB` among its record types ([Vercel DNS records](https://vercel.com/docs/domains/managing-dns-records)), and Vercel community answers say DNSSEC is not supported on Vercel nameservers (community posts, not official docs: [thread](https://community.vercel.com/t/how-to-enable-dnssec-for-your-domain-when-using-vercel-name-server/17968)). Cloudflare DNS supports SVCB and HTTPS records and DNSSEC ([Cloudflare record types](https://developers.cloudflare.com/dns/manage-dns-records/reference/dns-record-types/)). This runbook assumes Cloudflare DNS with the proxy **off** (grey cloud, "DNS only") for the records that point at Vercel. Any other DNS host with SVCB and DNSSEC works the same way.
3. **Who may use SaveEZ.** Robinhood stock tokens are Reg S securities: they may not be offered to US persons, are restricted in Canada, the UK and Switzerland, and are prohibited in the countries Robinhood lists (docs.robinhood.com/rhj/restricted-jurisdictions). The app has a self-attestation and an IP country check, but both can be got around. Have a lawyer review the country lists, the attestation wording and your terms before launch.
4. **The account database (Supabase) is required on mainnet.** The site does load without it. But without it the trigger bot skips every recurring buy (it finds plans through the `recurring_plans` table), the chat assistant refuses to answer (its daily spending cap lives in the database and fails closed), and sign-in, names and team lists are off.

### 1.2 Accounts

| Account | What for | Notes |
|---|---|---|
| GitHub | Private repository for the code | Turn on two-factor sign-in. |
| Vercel (Pro team) | Hosts the website, the API and the cron jobs | Sign in with GitHub. Turn on two-factor sign-in. |
| Domain registrar | Owns the domain | Turn on registrar lock and two-factor sign-in. Losing the domain lets someone else serve a fake SaveEZ. |
| DNS host (for example Cloudflare, free plan) | DNS records, SVCB, DNSSEC | Can be the same company as the registrar. |
| Supabase | Account database | A paid plan is better for production (backups, no pausing of idle projects). Check the current plan terms. |
| RPC provider for Robinhood Chain (Alchemy is Robinhood's recommendation; Chainstack, QuickNode, Blockdaemon, dRPC and Validation Cloud also serve it) | Reliable chain access | Make **two** keys: one for the browser, restricted to your domain, and one server-only key for the bot, market data and the deployment. Pick an endpoint that supports `eth_simulateV1` (the chat pre-check and the Markets buy need it) and keeps historical state (the fork tests and a long deployment need it). The official `https://rpc.mainnet.chain.robinhood.com` is rate limited and not for production. |
| Blockscout | Contract source verification | No account or key needed (MAINNET.md step 5). Explorer: https://robinhoodchain.blockscout.com |
| Anthropic (Claude Console) | Key for the chat assistant | Optional. Create the key in the Console and set a monthly spend limit at `platform.claude.com/settings/spend-limits` ([Anthropic spend limits](https://platform.claude.com/docs/en/api/rate-limits#setting-your-own-spend-limit)). Check the exact menu path for API keys in the Console. |
| Upstash | Shared cache for market data | Optional. Without it each server instance caches on its own. |

### 1.3 Wallets (three different ones, never reused)

| Wallet | Kind | Holds | Power over SaveEZ |
|---|---|---|---|
| Fee recipient (`FEE_RECIPIENT`) | Hardware wallet or a Safe multisig | Fees in USDG | None. It cannot touch any vault. But it is fixed forever (see top). |
| Deployer | Fresh wallet, key in an encrypted Foundry keystore (MAINNET.md step 1) | About 0.01 ETH for gas | None after the deployment. Empty it afterwards. |
| Keeper (trigger bot) | Fresh hot wallet, made **before** deploying (MAINNET.md step 1); its key lives only in Vercel | A small amount of ETH for gas | None over funds. It can only run buys, paydays and gift refunds that are already due, and fill limit sell orders whose price is reached (never below the person's limit, cash only to the person). Its address is fixed in SipRouter and SellRouter forever. |

Plus your own personal wallet for the smoke test in section 8, with about 20 USDG and a little ETH on Robinhood Chain.

**Adding Robinhood Chain to a wallet:** network name Robinhood Chain, chain id 4663, currency ETH, RPC `https://rpc.mainnet.chain.robinhood.com` (or your own provider URL), explorer `https://robinhoodchain.blockscout.com`.

**Getting ETH and USDG there.** Gas is paid in ETH. Bring ETH from Ethereum through the Arbitrum bridge linked from Robinhood's docs (https://docs.robinhood.com/chain/connecting); deposits take several minutes. For USDG, swap a little ETH for USDG on Robinhood Chain (for example on Uniswap) and check that the token address is exactly `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168`: look-alike tokens exist.

### 1.4 Tools on this PC

```powershell
git --version
node --version
forge --version
cast --version
python --version
Test-Path "C:\Program Files\Git\bin\bash.exe"
```

You need Git for Windows (it includes Git Bash), Node 22.18 or later (Node 24 matches the CI), Foundry 1.8.4 or later (it includes `anvil` for the local fork) and Python. The last line must print `True`.

### 1.5 Costs to expect

| Item | What to expect |
|---|---|
| Contract deployment | About 32.6 million gas, about 0.0013 ETH at the 0.02 gwei measured on November 29, 2026 (MAINNET.md). Fund the deployer with 0.01 ETH for headroom. |
| Keeper gas | Paid in ETH on Robinhood Chain; small per transaction at the gas prices measured so far. Start with about 0.003 ETH and watch the balance. |
| Vercel Pro | A monthly fee per team member plus usage. Check vercel.com/pricing. |
| Domain | Yearly fee at the registrar. |
| Supabase | Free tier or a monthly paid plan. |
| RPC provider | Free tier may be enough at first; paid plans have higher limits. |
| Chat assistant (if on) | Capped by `CHAT_DAILY_BUDGET_USD`. The code default is 20 USD a day, which could reach about 600 USD a month. Set a lower value and a spend limit in the Claude Console. |
| Research engine (if on) | Capped at 6 USD a day by default. This runbook leaves it off at launch. |
| Independent audit | Usually the largest cost. Get quotes from several firms. |
| Bug bounty | Payouts only when someone finds a real bug, plus any platform fee. |

## 2. Push the code to a new private GitHub repository

The folder `C:\SaveEz` is already a git repository with a few commits on `main` and **no remote**. Several engineers are editing it now, so this is "agree on a snapshot, check it is clean, then push", not "start a new repository".

### 2.1 Agree on a snapshot

Ask the engineers to finish or park their changes and say when the tree is ready. One person commits. Then look at what is changed:

```powershell
cd C:\SaveEz
git status --short
```

### 2.2 Make sure no .env file can be committed

Both `.gitignore` files already ignore `.env` files. Confirm the real ones are not tracked (each command must print nothing):

```powershell
cd C:\SaveEz
git ls-files .env web/.env.local web/.env.production
git ls-files | Select-String -Pattern "\.env$|\.env\.local|\.pem$|keystore"
```

One problem to fix: `web/.gitignore` ends with a second `.env*` line **after** its `!.env.example` line, so the last rule wins and `web/.env.example` (and the new `web/.env.production.example`) are ignored and never reach GitHub. Add the exceptions at the end of the file:

```powershell
cd C:\SaveEz
Add-Content -Path web\.gitignore -Value "!.env.example"
Add-Content -Path web\.gitignore -Value "!.env.production.example"
git check-ignore web/.env.example web/.env.production.example
git check-ignore web/.env.local
```

After this, the first `git check-ignore` prints nothing (the two templates are no longer ignored) and the second still prints `web/.env.local` (the real file stays ignored). Open both templates and confirm they hold no real values before committing them.

### 2.3 STOP: check `pid.txt` before pushing anything

`pid.txt` was tracked since the very first commit. It held a single 64-character hexadecimal value, which is exactly the shape of an Ethereum private key (it could also be a harmless hash). It is no longer in the folder, but a file removed in a later commit stays readable in the old commits. Do not push until the engineers say what it was.

- **If it was a key, or nobody knows:** treat it as stolen. Move anything from the wallet it controls. Then push a fresh history with no old commits (2.4, option B).
- **If it is confirmed harmless:** use option A.

Either way, keep it out of future commits:

```powershell
cd C:\SaveEz
Add-Content -Path .gitignore -Value "pid.txt"
```

Then a last check for obvious key patterns in the files about to be pushed:

```powershell
cd C:\SaveEz
git grep -nE "sb_secret_|eyJhbGciOi|PRIVATE_KEY=0x[0-9a-fA-F]|sk-ant-api" -- . ":!*.md"
```

Expected: only `web/lib/research/engine/budget-errors.test.ts` (a made-up example key in a test, not a real one). Anything else: stop and ask.

### 2.4 Commit

Option A, keep the history (only when `pid.txt` is confirmed harmless):

```powershell
cd C:\SaveEz
git add -A
git status --short
git commit -m "Launch snapshot"
```

Option B, a fresh history with one commit (when `pid.txt` might be a secret). The first line keeps the old history in a local branch called `old-history` on this PC only; never push that branch. The new `main` has only one commit:

```powershell
cd C:\SaveEz
git branch old-history main
git checkout --orphan launch
git add -A
git status --short
git commit -m "SaveEZ launch snapshot"
git branch -D main
git branch -m main
git log --oneline
```

`git log --oneline` must show exactly one commit. Read the `git status --short` list before committing either way: every file in it gets uploaded.

### 2.5 Create the private repository and push

On github.com: **New repository**, name `saveez`, visibility **Private**, and do **not** add a README, .gitignore or license (the repository must be empty). Then:

```powershell
cd C:\SaveEz
git remote add origin https://github.com/YOUR-GITHUB-NAME/saveez.git
git push -u origin main
```

Push only `main`. Never use `git push --all` or `--mirror` (they would upload the old history in option B).

If GitHub refuses the push because it found a secret, read which file and line. Never click "allow" for a real secret; remove it, replace the secret at its provider, and commit again.

After the push, in the repository **Settings**:

- **Code security:** turn on Dependabot alerts and any secret scanning and push protection your plan offers.
- **Branches:** protect `main` (require a pull request and the "checks" workflow from `.github/workflows/ci.yml`). Once Vercel is connected, **every push to `main` goes live in production**, so engineers should work on branches (which become preview deployments; there is no test network, so previews also read Robinhood Chain mainnet) and merge by pull request.

The two Foundry libraries (`lib/forge-std`, `lib/openzeppelin-contracts`) are git submodules pointing at their public repositories; nothing to do.

## 3. Deploy the contracts to Robinhood Chain

The contracts may still change. Deploy only from the final, tested commit, and follow **[docs/MAINNET.md](MAINNET.md)** for every deploy command (steps 1 to 6). This section does not repeat them, so it never goes out of date. MAINNET.md step 1 also makes the keeper wallet: its address goes into `.env` as `KEEPER_ADDRESS` before deploying, because SipRouter fixes it forever.

Before MAINNET.md step 1:

```powershell
cd C:\SaveEz
git pull
git status --short
forge build
forge test
```

`git status --short` must print nothing (you deploy exactly what is in GitHub) and every test must pass. MAINNET.md step 3 also runs the fork tests and a dry run. Run the dry run and the deployment on a trading day (Monday to Friday): after a long holiday weekend the custom oracles of the SPCX, GOOGL and AAPL markets refuse to price and the script stops. Also do the MAINNET.md "Pre-launch checklist" honestly; anything left open should be written down and accepted, not forgotten.

Then run MAINNET.md steps 1 to 6. When step 6 is done, finish here:

### 3.1 Put the addresses into the website and commit them

MAINNET.md step 6 already copies the file and regenerates the ABIs: `python web/scripts/gen-abis.py` writes `web/lib/abis.ts` and copies `deployments/robinhood.json` to `web/lib/deployments/robinhood.json`, refusing a file for another chain or one that changes a token, feed or pool address. Check the result and run a production build on this PC:

```powershell
cd C:\SaveEz
python web/scripts/gen-abis.py
cd web
npm install
npm test
$env:NEXT_PUBLIC_NETWORK = "robinhood"
$env:NEXT_PUBLIC_SITE_URL = "https://yourdomain.com"
npm run build
Remove-Item Env:NEXT_PUBLIC_NETWORK
Remove-Item Env:NEXT_PUBLIC_SITE_URL
```

Open `web\lib\deployments\robinhood.json` and confirm `payroll`, `sipRouter`, `vaultFactory`, `giftBox`, `swapAdapter`, `priceGuard`, `keeper` and the five `...LendingAdapter` entries (NVDA, SPY, SPCX, GOOGL, AAPL) hold addresses, not `""`. Then commit and tag:

```powershell
cd C:\SaveEz
git checkout -b mainnet-addresses
git add deployments/robinhood.json web/lib/deployments/robinhood.json web/lib/abis.ts broadcast
git status --short
git commit -m "Robinhood Chain deployment addresses"
git tag mainnet-v1
git push -u origin mainnet-addresses
git push origin mainnet-v1
```

Merge the `mainnet-addresses` pull request on GitHub once the checks pass. (The `broadcast` folder holds the deploy transaction records; it contains no keys, and `--resume` uses it.)

### 3.2 Clean up the deployer

The deployer has no power over SaveEZ after the deployment. Send its leftover ETH to the fee wallet from your own wallet software, and keep the keystore password in your password manager. This transfer cannot be undone, so check the address twice.

## 4. Vercel project setup

### 4.1 Import the repository

1. On vercel.com, in your **Pro team**: **Add New**, **Project**, **Import Git Repository**. When Vercel asks for GitHub access, give it access to **only** the `saveez` repository.
2. **Root Directory:** `web`. This matters: the app, `package.json` and `vercel.json` (with the cron jobs) all live in `web/`.
3. **Framework Preset:** Next.js (detected). Leave **Build Command** (`npm run build`), **Install Command** and **Output Directory** on their defaults.
4. Open **Environment Variables** on this screen and add two, for Production: `NEXT_PUBLIC_NETWORK` = `robinhood` and `NEXT_PUBLIC_SITE_URL` = `https://yourdomain.com` (no slash at the end). A production build on Vercel stops with an error without `NEXT_PUBLIC_SITE_URL`. Click **Deploy**. Until the contracts are deployed and `robinhood.json` holds their addresses, the site shows "Launching soon" on every page except Markets.
5. After the first deploy: **Settings**, **Build and Deployment**, **Node.js Version**: `24.x` (matches the CI; the code needs 22.18 or later).

### 4.2 Generate the secrets

Run this once per secret. It makes 32 random bytes as 64 hexadecimal characters and puts them straight on the clipboard without showing them:

```powershell
$bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
(($bytes | ForEach-Object { $_.ToString("x2") }) -join "") | Set-Clipboard
Remove-Variable bytes
```

Make one value for `SESSION_SECRET` (the code refuses anything shorter than 32 characters in production) and a **different** one for `CRON_SECRET` (at least 16 characters, letters and numbers only because Vercel sends it in a header). Paste each into your password manager first, then into Vercel. Vercel will not show a Secret value again after you save it.

### 4.3 Set the environment variables

**Settings**, **Environment Variables**. For each variable choose the environments (Production, Preview) and the type: **Secret** for anything marked secret below, **Config** for public values. Changes only apply to **new** deployments, and every `NEXT_PUBLIC_` value is baked into the browser code at build time, so redeploy after any change. ([Vercel environment variables](https://vercel.com/docs/environment-variables))

**Production (Robinhood Chain):**

| Name | Value | Type |
|---|---|---|
| `NEXT_PUBLIC_NETWORK` | `robinhood` | Config. **Production only** (on Preview it would make the build demand `NEXT_PUBLIC_SITE_URL`). |
| `NEXT_PUBLIC_SITE_URL` | `https://yourdomain.com` (no slash at the end) | Config. Required: a production build stops with an error without it. |
| `NEXT_PUBLIC_RPC_URL` | Your **browser** Robinhood Chain RPC URL, restricted to your domain at the provider | Config (every visitor can see it) |
| `ROBINHOOD_RPC_URL` | Your **server** Robinhood Chain RPC URL (must support `eth_simulateV1`); market data and the Markets buy simulation | Secret |
| `KEEPER_RPC_URL` | Your server RPC URL (can be the same as above) | Secret |
| `SUPABASE_URL` | Project URL from Supabase (section 6) | Config |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase secret key (section 6) | Secret |
| `SESSION_SECRET` | 64 hex characters from 4.2 | Secret |
| `SITE_DOMAIN` | `yourdomain.com` | Config |
| `CRON_SECRET` | 64 hex characters from 4.2 (different from `SESSION_SECRET`) | Secret. Production only. |
| `KEEPER_PRIVATE_KEY` | The keeper wallet key from MAINNET.md step 1, starting with `0x` | Secret. **Production only.** |
| `ANTHROPIC_API_KEY` | Your Claude API key (only if you turn the chat on) | Secret |
| `CHAT_DAILY_BUDGET_USD` | `10` to start (whole site, per day) | Config |
| `CHAT_WALLET_DAILY_BUDGET_USD` | `1` | Config |
| `CHAT_IP_DAILY_BUDGET_USD` | `2` | Config |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | From Upstash (optional) | Config / Secret |

On Vercel the visitor's country comes from Vercel's own `x-vercel-ip-country` header; nothing else is needed. In production the country check fails closed (audit D-W-01): a visitor whose country is unknown (no country header, Tor, or a proxy or region code such as `EU`, `XX`, `A1`) cannot buy, start plans, borrow, earn or send gifts. Reading the site, withdrawing and repaying always work. `GEO_ALLOW_UNKNOWN=1` lets an unknown country (Tor and the proxy codes included) through; leave it unset unless your lawyer says otherwise.

**Off Vercel** (any other host), production needs BOTH of these, set to headers your proxy overwrites on every request, or every transaction route (Markets buy, agent `prepare_*`, chat cards) refuses with a "site not set up" error (HTTP 503, code `geo_not_configured`) (audit D-W-01, D-W-06):
- `GEO_COUNTRY_HEADER`: the visitor's country (for example `cf-ipcountry` behind Cloudflare).
- `TRUSTED_IP_HEADER`: the visitor's address for rate limits (for example `cf-connecting-ip`). Without it every visitor would share one rate-limit bucket.

**Agents** call from their own servers, so the country check sees the agent's server, not the person. For agents the control is the person's own confirmation, which the agent sends as `attested: true` (docs/AGENTS-API.md, "Who may buy").

**Careful with the browser RPC key.** Several server routes also read the chain through `NEXT_PUBLIC_RPC_URL`, not only the browser: sign-in signature checks (`app/api/session`), the agent API (`lib/server/agent/chain.ts`), the chat assistant (`lib/chat/chain.ts`) and gifts. Server requests carry no browser `Origin` header, so some providers reject them when the key is restricted to your domain. After you restrict the key, run the sign-in test (6.5) and the agent smoke test (section 8). If they fail with RPC errors, loosen the restriction at the provider (for example keep a rate or spend cap instead), and ask the engineers to add a server-only RPC setting for those routes.

**Leave these unset in Production at launch:**

| Name | Why |
|---|---|
| `NEXT_PUBLIC_MARKETS_BUY` | Off until the steps in 9.4 are done. |
| `RESEARCH_ENGINE_ENABLED`, `RESEARCH_PAYWALL_ENABLED` | Leave the research engine off until the engineers say it is ready. Research payments only ever ran on the old test network and stay off. |
| `NEXT_PUBLIC_DEV_ACCOUNT`, `GEO_TEST_COUNTRY` | Local testing only. Never on Vercel. |
| `TRUSTED_IP_HEADER`, `GEO_COUNTRY_HEADER` | Only for hosts other than Vercel, where production needs both (see above). |
| `GEO_ALLOW_UNKNOWN` | Leave unset: an unknown country is then refused for buys, plans, borrowing, earning and gifts. Set `1` only on legal advice. |
| `SUPABASE_JWT_SECRET` | Ignored in production. |

Private pay has no switch: it is on for mainnet builds only, pinned in code to Fairblock's contract on chain 4663, and off on the testnet (Fairblock has no contract there). Run the smoke test in docs/FAIRBLOCK-PRIVATE-PAYROLL.md section 0b before telling anyone it works.

**Preview (every non-`main` branch).** With `NEXT_PUBLIC_NETWORK` unset a preview builds for Robinhood Chain testnet (test money, see "Testnet mode"). If you ever set `NEXT_PUBLIC_NETWORK=robinhood` on Preview, it reads mainnet like production and anyone who signs a transaction there spends real money. Keep previews behind Vercel's Standard Protection (4.5) and give them no keeper and no production database:

| Name | Preview value |
|---|---|
| `NEXT_PUBLIC_NETWORK` | Unset, which means testnet (set `robinhood` for Production only) |
| `NEXT_PUBLIC_RPC_URL` | A separate restricted key, or unset for the public RPC |
| `NEXT_PUBLIC_SITE_URL` | Unset (discovery links then use the preview's own address) |
| `ROBINHOOD_RPC_URL` | Your server RPC (market data reads mainnet on previews too) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET` | A **separate** Supabase project for testing, with its own secret, or unset. Never point previews at the production database. |
| `CRON_SECRET`, `KEEPER_PRIVATE_KEY`, `KEEPER_RPC_URL` | Unset. Cron jobs only run on production anyway. |
| `ANTHROPIC_API_KEY` and `CHAT_*` | Unset, or the same key with a small budget. |

The full list of every variable the code reads is in the appendix (section 10). A template for Production is in `web/.env.production.example`.

### 4.4 Redeploy and check

**Deployments**, the latest production deployment, the three dots menu, **Redeploy**. When it finishes:

```powershell
$domain = "yourdomain.com"
curl.exe -s "https://YOUR-PROJECT.vercel.app/api/health"
```

Until the domain is connected (section 5), use the project's `vercel.app` production address. The answer must name Robinhood Chain (chain id 4663). `contractsDeployed` is `false` until the addresses from section 3.1 are in a deployed build, and `true` after.

### 4.5 Keep production public

- **Settings**, **Deployment Protection**: keep **Standard Protection** (it protects previews and leaves the production domain public). Never choose **All Deployments**: the scanner, AI agents and every visitor would get a login page. ([Vercel Deployment Protection](https://vercel.com/docs/deployment-protection))
- **Firewall**: if you turn on Bot Protection or Attack Challenge Mode, exclude `/robots.txt`, `/sitemap.xml`, `/llms.txt`, `/.well-known/*`, `/mcp`, `/a2a`, `/api/agent/*` and `/api/keeper` (docs/AGENTS-API.md, "Raising the isitagentready score").

## 5. Domain and DNS

### 5.1 Connect the domain to Vercel

1. If the DNS is not on Cloudflare yet: add the domain in Cloudflare (free plan), copy the two Cloudflare nameservers into your registrar, and wait until Cloudflare says the domain is active. Copy any existing records (email MX and TXT) first so email keeps working.
2. In Vercel: **Settings**, **Domains**, **Add Existing**, type `yourdomain.com`. Accept adding `www.yourdomain.com` and choose to **redirect `www` to `yourdomain.com`** (the apex is what `NEXT_PUBLIC_SITE_URL` names).
3. Vercel shows the records to add. Use the exact values it shows for this project ([Vercel add a domain](https://vercel.com/docs/domains/working-with-domains/add-a-domain)):
   - apex `yourdomain.com`: an **A** record with the IP address shown,
   - `www`: a **CNAME** record with the project-specific target shown.
4. In Cloudflare, add both with the proxy **off** (grey cloud, "DNS only"). A proxied record stops Vercel from issuing the certificate.
5. If the domain has any **CAA** records, add `0 issue "letsencrypt.org"` too, or Vercel cannot issue the certificate.
6. Wait until Vercel shows **Valid Configuration**. Vercel then issues the HTTPS certificate on its own. Check:

```powershell
$domain = "yourdomain.com"
curl.exe -sI "https://$domain/"
curl.exe -sI "https://www.$domain/"
```

The first answers `HTTP/1.1 200` or `HTTP/2 200`; the second redirects (`308`) to the apex.

7. If `NEXT_PUBLIC_SITE_URL` was not already set to this domain, set it now and redeploy.

You do not need an `HTTPS` DNS record for the website itself. Do not add one at the apex unless you know what it does.

### 5.2 DNS-AID records for agent discovery

This is the one part of agent discovery that cannot live in code (docs/AGENTS-API.md, item 4). The scanner's guide gives one record shape, for A2A ([DNS-AID guide](https://isitagentready.com/.well-known/agent-skills/dns-aid/SKILL.md)). In zone file form, for SaveEZ:

```
_a2a._agents.yourdomain.com. 3600 IN SVCB 1 yourdomain.com. alpn="a2a" port=443 mandatory=alpn,port
```

In Cloudflare: **DNS**, **Records**, **Add record**, type **SVCB**, name `_a2a._agents`, priority `1`, target `yourdomain.com.`, value `alpn="a2a" port=443 mandatory=alpn,port`, TTL 1 hour. The A2A agent card it points to is served at `https://yourdomain.com/.well-known/agent-card.json`.

The guide names an `_index._agents` record but gives no shape for it, and gives none for MCP. Do not invent them; check the guide again later and add them when it describes them.

The scanner reads DNS over HTTPS from Cloudflare's resolver (then Google's), so check it the same way:

```powershell
$domain = "yourdomain.com"
curl.exe -s -H "accept: application/dns-json" "https://cloudflare-dns.com/dns-query?name=_a2a._agents.$domain&type=SVCB"
```

The answer must contain `"Status":0` and an `"Answer"` with `"type":64` and your record.

### 5.3 DNSSEC

DNS-AID records are only trusted when the zone is signed. In Cloudflare: **DNS**, **Settings**, **Enable DNSSEC**. Cloudflare shows a **DS record**; copy it into your registrar's DNSSEC page exactly. Check after an hour or so:

```powershell
$domain = "yourdomain.com"
curl.exe -s -H "accept: application/dns-json" "https://cloudflare-dns.com/dns-query?name=$domain&type=A&do=1"
```

Look for `"AD":true` (signed and validated).

Be careful here: a wrong DS record at the registrar makes the domain stop resolving for every resolver that checks DNSSEC. If you ever move to another DNS host, **remove the DS record at the registrar first**, wait a day, and only then switch nameservers.

## 6. Database (Supabase)

### 6.1 Create the project

1. supabase.com, **New project**. Pick a region close to your Vercel functions (Vercel's default function region is Washington, D.C., `iad1`; check **Settings**, **Functions** in Vercel), for example East US.
2. Set a strong database password and save it in your password manager. Use only letters and digits (make it long instead): symbols such as `@`, `#` or `/` break the connection string used in 6.3.

### 6.2 Copy the keys into Vercel

In Supabase, **Project Settings**, **API Keys**:

- **Project URL** goes into `SUPABASE_URL`.
- A **secret key** goes into `SUPABASE_SERVICE_ROLE_KEY`. Create a new secret key (`sb_secret_...`) just for Vercel production, so you can revoke it alone. Supabase says secret keys work with `supabase-js` on a server in place of the legacy `service_role` key, and that the legacy keys are planned for deprecation in early 2027 ([Supabase API keys](https://supabase.com/docs/guides/api/api-keys)). The legacy `service_role` key also works. Verify after the redeploy with the check in 6.5.

Never use the publishable or anon key anywhere; the app does not need it. The secret key bypasses row level security: it is a password to the whole database.

### 6.3 Apply the schema

`supabase/schema.sql` is also being changed right now. Apply the version from the commit you deploy, and run it again after any later schema change (it is safe to run twice).

**Option A, simplest:** Supabase, **SQL Editor**, **New query**, paste the whole of `C:\SaveEz\supabase\schema.sql`, **Run**.

**Option B, with a built-in safety check:** the script applies the file and then refuses if any table has row level security off. Get the connection string from Supabase's **Connect** button, **Session pooler** (works on home internet without IPv6), and put your database password into it.

```powershell
cd C:\SaveEz\web
npm install
$env:POSTGRES_URL_NON_POOLING = Read-Host "Paste the Supabase session pooler connection string"
Clear-Host
node scripts/apply-schema.mjs
Remove-Item Env:POSTGRES_URL_NON_POOLING
```

Expected: one line per table ending in `row level security ON`, then `Schema applied.`

### 6.4 Verify row level security

In the SQL Editor:

```sql
select c.relname as table_name, c.relrowsecurity as rls_on
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' order by 1;

select tablename, policyname from pg_policies where schemaname = 'public';

select proname from pg_proc where proname in ('rate_limit_hit', 'spend_add', 'research_record_payment');
```

Expected: every `rls_on` is `true`; the second query returns **no rows** (there are no public policies by design, so the browser can never read the tables directly); the third returns all three function names (`spend_add` is what lets the chat assistant run at all). Also open **Advisors**, **Security Advisor** in Supabase and fix anything it reports.

### 6.5 Test it end to end

After the production deploy with the database variables set, first a quick check:

```powershell
$domain = "yourdomain.com"
curl.exe -s "https://$domain/api/session"
```

It must show `"configured":true`. Then the full account test. It creates two throwaway wallets on the spot, signs in with them, writes a test name, a team member and a check-in, and removes the team member. It never touches the blockchain. It needs Git Bash, `cast`, Python and Node.

The script builds the sign-in text with the site's own code (`lib/signin.ts`), which always uses Robinhood Chain's chain id (4663):

```powershell
cd C:\SaveEz\web
$domain = "yourdomain.com"
& "C:\Program Files\Git\bin\bash.exe" scripts/test-account-api.sh "https://$domain"
```

Expected last lines: `TEST_WALLETS 0x... 0x...` and `N passed, 0 failed`. Then remove the remaining test rows with the two addresses it printed:

```powershell
cd C:\SaveEz\web
$env:POSTGRES_URL_NON_POOLING = Read-Host "Paste the Supabase session pooler connection string"
Clear-Host
node scripts/cleanup-test-rows.mjs 0xFIRST_TEST_WALLET 0xSECOND_TEST_WALLET
Remove-Item Env:POSTGRES_URL_NON_POOLING
```

## 7. Keeper bot (recurring buys, paydays, gift refunds, limit sell orders)

### 7.1 How it runs, honestly

- **Who may run a buy:** only the person, the keeper fixed in SipRouter at deployment (unless the person switches it off on the Invest page, "Who can run my buys"), or an executor the person approved. Anyone else is refused. So if the bot stops, automatic buys stop for everyone who relies on it; people can still run their own due buys from the Invest page.
- **Trigger:** a Vercel cron job in `web/vercel.json` calls `GET /api/keeper` **every 15 minutes, Monday to Friday (UTC)** (`*/15 * * * 1-5`), plus once on Saturday at 00:00 UTC (`0 0 * * 6`, for Friday's last quarter hour). Vercel Pro allows cron jobs as often as once a minute. Vercel sends `Authorization: Bearer <CRON_SECRET>`; the route refuses anything else. Cron jobs only run on the production deployment. ([Vercel managing cron jobs](https://vercel.com/docs/cron-jobs/manage-cron-jobs))
- **Each run works in pages:** it reads a window of payroll schedules and registered recurring plans (300 each, resuming where the last run stopped), sell orders and gift boxes, simulates each due item first, then sends at most **25 transactions** on that page, taking turns between paydays, buys, gift refunds and order fills. Then it reads the next window, until every list has been read once. A window whose step hit its cap is read again, so the rest get their turn in the same run. Limits per run: **100 transactions**, 20 pages, 3 per owner, and no new send after 240 seconds (the route may run 300 seconds). Limit per UTC day: `KEEPER_MAX_TX_PER_DAY` (default 500, kept within 25 to 5,000), so a flood of tiny plans cannot drain the keeper's gas. Plans and paydays under 1 USDG are skipped. A failing item backs off for 1, 2, 4, then 8 days; a plan that fails 6 times in a row is dropped (the owner can register it again). A buy the pool refuses at the keeper's price limit is tried again after 2 hours.
- **One run at a time:** a lock row in the `keeper_state` table. A call that arrives while a run is still working sends nothing and answers `skippedRun` with `another-run-in-progress`. A lock left by a run that died expires after 6 minutes. If the database is connected but the lock cannot be written, the run sends nothing (`lock-unavailable`).
- **Vercel does not retry** a failed cron run, and may occasionally deliver the same run twice or skip one. A duplicate finds the lock taken; even without it the contracts refuse a buy that is not due.
- **Weekends:** there are no runs from Saturday 00:00 to Monday 00:00 UTC. Stock prices are frozen on weekends and holidays, and prices older than 26 hours are refused. A slot can run up to half an interval late (12 hours for a daily plan, the shortest), so a daily plan's weekend slots are skipped, while a weekly or longer plan's weekend slot runs early on Monday. Missed buys and paydays are skipped, not caught up. A daily payroll schedule pays on weekdays only (the bot does not press it for a weekend slot, so it pays five times a week); a weekly or longer schedule's weekend payday is paid early on Monday.
- **Chain-stall guard (no sequencer feed):** Robinhood Chain has no Chainlink sequencer uptime feed, so nothing on chain stops a run right after a chain outage. The bot reads the latest block before every page and sends nothing if it is older than `KEEPER_MAX_BLOCK_AGE_SECONDS` (default 300, kept within 60 to 1,800) or cannot be read (`skippedRun` with `chain-stalled` or `chain-unreadable`). It does not read Robinhood's status page (http://status.robinhoodchain.offchain.io/): check it before a manual run, and disable the cron (9.3) during an outage.
- **Changing the schedule** is a change to the `schedule` in `web/vercel.json`, a code change for the engineers. An outside scheduler (GitHub Actions on a schedule, Upstash QStash, or a cron service) can also call `https://yourdomain.com/api/keeper` with the header `Authorization: Bearer <CRON_SECRET>`, keeping the secret in that service's secret store; the lock keeps it from overlapping the Vercel cron.
- **Registration:** the bot only knows about a recurring plan after `POST /api/keeper/register` (the app calls it after a plan is saved; agents are told to call it). That needs the database.
- **Limit sell orders (SellRouter):** the same run, the same key (`KEEPER_PRIVATE_KEY`, which must also be `SellRouter.keeper()`; the deploy script makes it the same address as SipRouter's) and the same limits (25 transactions per page, 100 per run). No registration and no database: the bot reads SellRouter's open-order list directly, up to 1,000 orders per page in reads of 100, all at one pinned block (the count, the pages and every `canFill` check read the same block). For each order `canFill(id)` says is fillable by the keeper right now (not expired, keeper not switched off by the person, fresh price, limit reached, tokens and approval in place), it simulates `fillOrder(id)` and sends it only if the simulation passes. Orders under 1 USDG are skipped (the person can fill them on the Sell page), fills take at most 10 of a page's 25 slots and 3 per person per run, and a fill the pool refuses or a pause found at send time is a skip, not a failure (checked again next run). Orders past their expiry are closed with `expireOrders` (anyone may; it moves nothing), up to 2 transactions of 100 ids per run. Because the cron runs every 15 minutes on weekdays, an order whose price is reached in between fills at the next run, if the price is still there; the person can always fill their own order on the Sell page at any time.

### 7.2 Put the keeper key in Vercel and fund the wallet

You made the keeper wallet in MAINNET.md step 1, before deploying, and its address is now fixed in SipRouter. Check that the deployed SipRouter names it:

```powershell
cast call 0xSIPROUTER_ADDRESS "keeper()(address)" --rpc-url https://rpc.mainnet.chain.robinhood.com
```

Copy the keeper's private key (with its `0x`) into Vercel as `KEEPER_PRIVATE_KEY` (type Secret, **Production only**). Do not save the key in a file. This wallet is a hot wallet on purpose: it holds no user money and can only run what is already due. It cannot be swapped for another key without a new deployment, so keep a copy in your password manager.

Send about **0.003 ETH on Robinhood Chain** to the keeper address from your own wallet (only ETH, for gas). Check the balance:

```powershell
cast balance 0xKEEPER_ADDRESS --ether --rpc-url https://rpc.mainnet.chain.robinhood.com
```

### 7.3 Secrets and first run

1. Make sure `CRON_SECRET`, `KEEPER_PRIVATE_KEY` and `KEEPER_RPC_URL` are set for Production, then **redeploy** (a deployment keeps the values it was built with).
2. Vercel, project, **Schedules**, **Cron Jobs**: `/api/keeper` must be listed.
3. Optional manual run. This sends real transactions if anything is due, which costs a little gas:

```powershell
$domain = "yourdomain.com"
$secret = Read-Host "Paste CRON_SECRET"
Clear-Host
curl.exe -s -H "Authorization: Bearer $secret" "https://$domain/api/keeper"
Remove-Variable secret
```

(`curl.exe` is used here because PowerShell's own `Invoke-RestMethod` hides the error message when the answer is 401 or 503.)

Expected: `bot` (the keeper address), `sent` (a list, often empty) and `skipped` (reasons). Problems:

| Answer | Meaning |
|---|---|
| `Not allowed.` (401) | `CRON_SECRET` does not match, or the deployment predates your change. Redeploy. |
| `The trigger bot is not set up.` (503) | `KEEPER_PRIVATE_KEY` missing or not `0x` plus 64 hex characters. |
| `SaveEZ is not deployed on this network yet.` | `web/lib/deployments/robinhood.json` was not updated with the deployed addresses, or the deployment predates the change. |
| `skipped` contains `buys-no-database` | The database variables are missing. Recurring buys will not run. |
| `skipped` contains `orders-not-deployed` | SellRouter has no address in `web/lib/deployments/robinhood.json`. Limit sell orders are not filled. |
| `skipped` contains `order-bot-key-is-not-the-sell-keeper` | `KEEPER_PRIVATE_KEY` is not `SellRouter.keeper()`. Fills are skipped; expired orders are still closed. |
| `skippedRun.reason` is `chain-stalled` or `chain-unreadable` | The latest block is older than `KEEPER_MAX_BLOCK_AGE_SECONDS`, or the RPC did not answer. Nothing was sent. Check Robinhood's status page and `KEEPER_RPC_URL`. |
| `skippedRun.reason` is `another-run-in-progress` | A run was still working. Normal now and then; often means runs take long. |
| `skippedRun.reason` is `lock-unavailable` | The database is connected but the `keeper_state` table cannot be written (schema not applied?). Nothing was sent. |
| `skippedRun.reason` is `daily-limit` | `KEEPER_MAX_TX_PER_DAY` sends were already made today (UTC). |

The answer also has `run` (pages worked, why it stopped, transactions sent, the daily cap and what is left of it, and the latest block's age) and `orders`: how many open orders were checked, how many were fillable, filled or failed, how many expired orders were closed, and the order skip reasons (for example `order-limit-not-reached`, `order-price-unavailable` at weekends, `order-not-allowed` when a person switched the keeper off).

### 7.4 Monitoring the bot

- **Schedules**, **Cron Jobs**, **View Logs** next to `/api/keeper`. Look at the status (200), at `skipped` and at `skippedRun`.
- A log line `keeper run hit a cap` means there was more work than one run could do (it says which: `tx-cap`, `time-budget`, `page-cap` or a step's cap). Several in a row are the signal to raise `KEEPER_MAX_TX_PER_DAY` or the per-run limits. A log line `keeper run skipped` names a chain stall, the lock or the daily cap.
- Check the keeper ETH balance every week (command in 7.2). When it runs out, automatic buys and paydays stop for everyone who relies on the bot.
- The research cron jobs in `vercel.json` also fire. With the research engine off they answer 503 "research engine is off". That is expected noise, not a fault.

## 8. Go-live checklist

Do every line. Use your own small wallet (about 20 USDG and 0.001 ETH on Robinhood Chain). Do the money path on a trading day (Monday to Friday, during or soon after US market hours): over weekends stock prices are frozen and recurring buys wait.

**Setup checks**

- [ ] MAINNET.md pre-launch checklist done or accepted in writing, including the legal review of who may use SaveEZ.
- [ ] Contracts verified on Blockscout; `robinhood.json` committed and deployed.
- [ ] Domain shows Valid Configuration; HTTPS works; `www` redirects.
- [ ] `https://yourdomain.com/api/health` names Robinhood Chain (chain id 4663) and `contractsDeployed: true`.
- [ ] `https://yourdomain.com/api/session` shows `"configured":true`.
- [ ] `https://yourdomain.com/api/geo` answers with your country and `"blocked":false` (from an allowed country).
- [ ] Keeper listed under Cron Jobs; wallet funded; `keeper()` on SipRouter is your keeper address.
- [ ] Preview deployments are behind Vercel's Standard Protection and have no `KEEPER_PRIVATE_KEY`.

```powershell
$domain = "yourdomain.com"
curl.exe -s "https://$domain/api/health"
curl.exe -s "https://$domain/api/session"
curl.exe -s "https://$domain/api/geo"
```

**Money path smoke test (real money, tiny amounts)**

1. Open `https://yourdomain.com`. No "Launching soon", real prices, network Robinhood Chain.
2. Connect your wallet. On `/start`, read the eligibility statement and confirm it only if it is true for you. Choose **Individual**.
3. One-time buy of 2 USDG of one asset (one-time buys are free). Read every number before signing.
4. Set a recurring plan: 2 USDG weekly, 4 buys (the bot only runs plans of at least 1 USDG per buy). Approve the exact amount shown.
5. Check the plan shows on the dashboard with "4 buys left". Either wait for the keeper (it checks every 15 minutes on weekdays) and confirm the buy in the cron log and on Blockscout, or run it yourself from the Invest page when due.
6. **Cancel** the plan. Confirm it is gone. Then check the remaining USDG allowance to the SipRouter in your wallet and set it to 0 if any is left.
7. **Sell** a little of what you bought on the Sell page (selling has no SaveEZ fee): sell about 1 USDG worth now from your vault, then place a small limit sell order and cancel it. Then **withdraw** the rest of the tokens from your vault to your wallet and confirm they arrive.
8. Optional: deposit 1 USDG to earn, then stop earning.
9. Sign in, set a name. If the chat is on, ask it one question.

**Agent surface**

```powershell
cd C:\SaveEz\web
$domain = "yourdomain.com"
& "C:\Program Files\Git\bin\bash.exe" scripts/agent-smoke.sh "https://$domain"
```

Expected: every line `ok`, exit code 0. It only asks for unsigned transactions; it never signs or sends.

**isitagentready scan (production domain only)**

Production must be public (4.5). Scan on the website `https://isitagentready.com`, or:

```powershell
$domain = "yourdomain.com"
$body = @{ url = "https://$domain" } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "https://isitagentready.com/api/scan" -ContentType "application/json" -Body $body | ConvertTo-Json -Depth 8
```

Look at each `checks.*.status`. Web Bot Auth, commerce (x402 and others) and OAuth checks are intentionally absent (docs/AGENTS-API.md items 6 to 8).

**Vary and markdown**

```powershell
$domain = "yourdomain.com"
curl.exe -sI "https://$domain/" | Select-String -Pattern "^vary|^link|^content-type"
curl.exe -sI -H "Accept: text/markdown" "https://$domain/" | Select-String -Pattern "^vary|^content-type|^x-markdown-tokens"
curl.exe -s -H "Accept: text/markdown" "https://$domain/" | Select-Object -First 10
```

Expected: the normal page has `Vary` including `Accept` and a `Link` header with `api-catalog`; the markdown request answers `Content-Type: text/markdown`, `Vary: Accept` and `x-markdown-tokens`, and the body is markdown.

**Robots, sitemap and discovery files**

```powershell
$domain = "yourdomain.com"
curl.exe -s "https://$domain/robots.txt"
curl.exe -s "https://$domain/sitemap.xml" | Select-Object -First 15
curl.exe -s "https://$domain/llms.txt" | Select-Object -First 15
curl.exe -s "https://$domain/.well-known/agent-card.json"
```

Expected: `robots.txt` has `Content-Signal` lines and `Sitemap: https://yourdomain.com/sitemap.xml`; every link in these files uses **your domain**, never the placeholder `saveez.app`. If you see `saveez.app`, `NEXT_PUBLIC_SITE_URL` is wrong or the deployment is older than the change.

**Security headers**

```powershell
$domain = "yourdomain.com"
curl.exe -sI "https://$domain/" | Select-String -Pattern "content-security-policy|strict-transport-security"
```

Then open the site **invite only, small amounts**, until the audit (9.5).

## 9. After launch

### 9.1 Monitoring and alerts

| What | Where | How often |
|---|---|---|
| Server errors | Vercel, **Logs**, filter by level error | Daily at first |
| Keeper runs and caps | **Schedules**, **Cron Jobs**, **View Logs**; search `keeper run hit a cap` | Every weekday |
| Keeper ETH | `cast balance` (7.2) | Weekly |
| Chat spending | Claude Console usage page, plus a monthly spend limit at `platform.claude.com/settings/spend-limits`; users seeing "paused" means a daily cap was hit | Weekly |
| Site up | Any uptime monitor checking `https://yourdomain.com/api/health` every few minutes, alerting you by email or phone | Always |
| On-chain activity | An on-chain monitoring service (or Blockscout, where it offers watch lists) on Payroll, SipRouter, VaultFactory, GiftBox, the fee wallet, the Robinhood stock-token registry `0xe10b6f6B275de231345c20D14Ab812db62151b00` (pause and blocklist events) and USDG (pauses, freezes of SaveEZ addresses) | Always |
| Chain health | Robinhood's status page http://status.robinhoodchain.offchain.io/ | Before manual runs; subscribe if it offers alerts |
| RPC usage | Your RPC provider's dashboard; set quota alerts | Weekly |
| Database | Supabase usage and Security Advisor | Monthly |
| Dependencies | GitHub Dependabot alerts; `cd C:\SaveEz\web; npm audit --omit=dev` | Monthly |
| Research (if turned on later) | `RESEARCH_ALERT_WEBHOOK_URL` posts to Slack or Discord when a spend cap stops a run | When it fires |

### 9.2 Key rotation

Every change in Vercel needs a **redeploy** before it takes effect.

| Secret | How to rotate | Side effects |
|---|---|---|
| `SESSION_SECRET` | New value (4.2), save, redeploy | Everyone is signed out once. |
| `CRON_SECRET` | New value, save, redeploy, then check the first cron run in the logs returns 200 ([Vercel: rotating CRON_SECRET](https://vercel.com/docs/cron-jobs/manage-cron-jobs#rotating-cron_secret)) | An Instant Rollback brings back the old deployment's copy, which is fine. |
| `KEEPER_PRIVATE_KEY` | **Cannot be rotated.** The keeper address is fixed in SipRouter. If it leaks, see 9.3. | Only a new deployment changes it. |
| `SUPABASE_SERVICE_ROLE_KEY` | Create a new secret key in Supabase, replace, redeploy, then delete the old key in Supabase | None. |
| `ANTHROPIC_API_KEY` | New key in the Console, replace, redeploy, delete the old one | None. |
| RPC keys, Upstash token | New key at the provider, replace, redeploy, revoke the old one | None. |
| `FEE_RECIPIENT` | **Cannot be rotated.** It is fixed in the contracts. Protect it. | Only a new deployment changes it. |
| Deployer | Nothing to rotate; it has no power after deploying. Keep it empty. | None. |

Rotate at once if a secret might have leaked (pasted somewhere, a laptop lost, a former team member).

### 9.3 Incident response

If someone reports a bug or you see something strange:

1. **Write down what you know** (time, wallet, transaction hash, screenshot). Do not delete logs.
2. **Pause the bot** if the bug could involve automatic buys or paydays: Vercel, **Schedules**, **Cron Jobs**, **Disable Cron Jobs**. It takes effect immediately, stays off across deploys and rollbacks until you turn it back on, and also stops the research cron jobs. (Removing `KEEPER_PRIVATE_KEY` also works, but only after a redeploy.)
3. **Understand what pausing does and does not stop.** Only the person, the keeper or an executor the person approved can run a recurring buy, so pausing the bot stops automatic buys for everyone who relies on it. People (and their own approved executors) can still run their own due buys. People stop their own buys by cancelling the plan or setting their USDG allowance to the SipRouter to 0. Gift box refunds can be run by anyone. Employers can pause their own payroll schedules.
4. **What cannot be paused, by design:** the SaveEZ contracts have no owner, no pause and no upgrade. Nobody, including you, can freeze them, change a fee, change an asset, or move funds out of a vault. Outside pieces keep running too: Morpho can liquidate loans; Robinhood can pause, block or burn stock tokens (also inside vaults); Paxos can freeze or pause USDG; price feeds freeze when markets close. See the "Honest limits" in [docs/MAINNET.md](MAINNET.md). The only fix for a contract bug is a **new deployment**, after which each user moves their own funds (withdraw from the old vault, set up again on the new one).
5. **Warn users** on your own channels with exact, safe steps (for example "cancel your plan and set your allowance to 0", "withdraw to your wallet"). The app has no maintenance banner switch today, so a banner needs a code change. Do **not** take the website down if people need it to cancel, repay or withdraw; the contract pages on Blockscout (https://robinhoodchain.blockscout.com, "Write contract" once the source is verified) are the fallback.
6. **Frontend bug:** Vercel **Instant Rollback** to the last good deployment (Deployments, pick it, Instant Rollback). Only roll back to a deployment built **after** the production variables and the deployed `robinhood.json` were in place: an older build shows "Launching soon" or misses settings. A rollback also restores that deployment's cron jobs and its copy of `CRON_SECRET`.
7. **Leaked secret:** rotate it (9.2). **Leaked keeper key:** it cannot be rotated. Whoever holds it can run due buys and fill open limit sell orders at a moment they choose, against a pool they pushed first. Since delta audit D-C-02 each such buy or fill is capped at `keeperMaxSlippageBps` (1% by default, after the pool fee) below the Chainlink price, whatever the plan or order allows, so the loss per buy is bounded by that cap plus the pool fee and any gap between the oracle and the pool. It can also drain its gas money (at most `KEEPER_MAX_TX_PER_DAY` sends a day). Disable the cron, remove `KEEPER_PRIVATE_KEY` from Vercel, empty the wallet's ETH, and tell users to switch the keeper off on the Invest page ("Who can run my buys") and run their buys themselves or approve another executor. A lasting fix is a new deployment with a new keeper.
8. Afterwards, write a short public post-mortem.

### 9.4 When to switch on `NEXT_PUBLIC_MARKETS_BUY`

The Markets page "buy at best price" sends USDG through an outside DEX router (KyberSwap, or Velora as fallback). It stays off until all of these are true:

1. `ROBINHOOD_RPC_URL` is set to an RPC that supports `eth_simulateV1` (without it every buy is refused, on purpose).
2. The engineers have recorded router builds for each asset at a few sizes, read the routers' verified source on Robinhood Chain (it could not be read by script in November 2026), and confirmed the checks still accept real builds (open item I in docs/SECURITY-CHECKLIST.md).
3. You did one small real buy (1 to 2 USDG) with the flag on, on your own PC, against mainnet: put `NEXT_PUBLIC_NETWORK=robinhood`, `NEXT_PUBLIC_MARKETS_BUY=1`, `NEXT_PUBLIC_SITE_URL=https://yourdomain.com`, `NEXT_PUBLIC_RPC_URL` and `ROBINHOOD_RPC_URL` in `web\.env.local` (for `NEXT_PUBLIC_RPC_URL` use the server key here, because the domain-restricted browser key does not work from `localhost`), run `cd C:\SaveEz\web; npm run dev`, buy from `http://localhost:3000/markets`, and confirm on Blockscout that the tokens arrived where the app said and at least the minimum amount it showed. Then delete `web\.env.local`.
4. Set `NEXT_PUBLIC_MARKETS_BUY` = `1` in Vercel, **Production only**, redeploy, and repeat one tiny buy on the live site.

To switch it off: delete the variable and redeploy (it is baked in at build time).

### 9.5 Audit and bug bounty before growing deposits

- There is **no on-chain deposit cap**. Keeping amounts small is your job: invite only, and say clearly in the app that the code is not audited yet.
- Get an **independent audit** of Payroll, SipRouter, EmployeeVault, VaultFactory, GiftBox, PriceGuard and every adapter (including `UniswapV3SwapAdapter`), plus the transaction builders in the web app (`web/lib/chat/buildCalls.ts`, the agent tools and the Markets buy), since they decide what users sign. A contract fix means a new deployment.
- Close the other open items in docs/SECURITY-CHECKLIST.md: keeper throughput (A), uncapped portfolio reads (B), the wagmi 3 dependency upgrade (D), jurisdiction (F), the keeper's chain-health check (G) and the re-test on a Robinhood Chain build (J).
- After the audit, start a **bug bounty** on a known platform with a clear scope (the deployed addresses and the website) and payouts sized to the money at risk. Publish a security contact.
- Do the legal check (terms, privacy, which countries). Robinhood stock tokens are Reg S securities: not for US persons, restricted in Canada, the UK and Switzerland, prohibited in Robinhood's listed countries. The app's self-attestation and IP country check are safeguards, not proof: a VPN gets past them and anyone can call the contracts directly.

## 10. Appendix: every environment variable

Found by searching `web/` for `process.env.*` and for variables read through an `env` object. "Secret" means: Vercel type Secret, never in git, never in chat. "Public" means visitors can see it (all `NEXT_PUBLIC_` values end up in the browser code).

### 10.1 Website (Vercel)

| Name | Required | Where used | Example | Secret or public | Prod | Preview |
|---|---|---|---|---|---|---|
| `NEXT_PUBLIC_NETWORK` | Recommended in Production (`robinhood` or unset; any other value stops the build) | `lib/network.ts`, `next.config.ts` | `robinhood` | Public | `robinhood` | Unset |
| `NEXT_PUBLIC_SITE_URL` | Yes in Production (build fails without it) | `lib/brand.ts`, `next.config.ts`, discovery files, sign-in | `https://yourdomain.com` | Public | Set | Unset |
| `NEXT_PUBLIC_RPC_URL` | Strongly recommended (defaults to the rate-limited public RPC) | `lib/network.ts`, `lib/security-headers.ts` (CSP), keeper fallback | `https://robinhood-mainnet.g.alchemy.com/v2/KEY` | Public (restrict key to your domain) | Browser key | Separate key or unset |
| `NEXT_PUBLIC_MARKETS_BUY` | No (off) | `lib/network.ts` | `1` | Public | Unset at launch | Unset |
| `NEXT_PUBLIC_DEV_ACCOUNT` | Never on Vercel | `lib/wagmi.ts` (act as an address on a local anvil fork) | `0x...` | Public | Never | Never |
| `ROBINHOOD_RPC_URL` | Recommended; needed for the Markets buy | `lib/server/aggregator/onchain.ts` | `https://robinhood-mainnet.g.alchemy.com/v2/KEY` | Secret | Set | Set |
| `GEO_COUNTRY_HEADER` | Required off Vercel in production (with `TRUSTED_IP_HEADER`, or transaction routes refuse with `geo_not_configured`) | `lib/server/geo.ts`, `lib/server/edge-config.ts` (header your proxy overwrites with the visitor's country) | `cf-ipcountry` | Config | Unset | Unset |
| `GEO_ALLOW_UNKNOWN` | No (production refuses an unknown country, Tor and proxy codes included, unless this is `1`) | `lib/server/geo.ts` | `1` | Config | Unset (decide with your lawyer) | Unset |
| `GEO_BLOCK_UNKNOWN` | No (development only: also refuse an unknown country under `next dev`; production already does) | `lib/server/geo.ts` | `1` | Config | Unset | Unset |
| `GEO_TEST_COUNTRY` | Never on Vercel (works only in `next dev`) | `lib/server/geo.ts` (pretend to be in a country) | `US` | Config | Never | Never |
| `SUPABASE_URL` | Yes on mainnet | `lib/server/backend.ts` | `https://abcd.supabase.co` | Config | Prod project | Test project or unset |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes on mainnet | `lib/server/backend.ts` | `sb_secret_...` | Secret | Prod key | Test key or unset |
| `SESSION_SECRET` | Yes on mainnet (32+ characters) | `lib/server/session-token.ts`, `backend.ts`, rate-limit keys | 64 hex characters | Secret | Set | Different value |
| `SUPABASE_JWT_SECRET` | No (development fallback only, ignored in production) | `lib/server/session-token.ts` | | Secret | Unset | Unset |
| `SITE_DOMAIN` | Recommended | `lib/server/backend.ts` (sign-in domain check) | `yourdomain.com` | Config | Set | Unset |
| `CRON_SECRET` | Yes for the bot and research crons (16+ characters) | `app/api/keeper`, `app/api/research/*/run`, `lib/server/keeper.ts` | 64 hex characters | Secret | Set | Unset |
| `KEEPER_PRIVATE_KEY` | Yes for the bot | `app/api/keeper/route.ts` | `0x` + 64 hex | Secret | Set | **Never** |
| `KEEPER_RPC_URL` | Recommended | `app/api/keeper/route.ts`, `app/api/keeper/register/route.ts` | `https://...` | Secret | Set | Unset |
| `KEEPER_MAX_BLOCK_AGE_SECONDS` | No (default 300, kept within 60 to 1,800) | `app/api/keeper/route.ts`, `lib/server/keeper.ts` (chain-stall guard) | `300` | Config | Unset or set | Unset |
| `KEEPER_MAX_TX_PER_DAY` | No (default 500, kept within 25 to 5,000) | `app/api/keeper/route.ts`, `lib/server/keeper.ts` (daily send cap) | `500` | Config | Size it for the number of plans | Unset |
| `ANTHROPIC_API_KEY` | Only for chat and research | `app/api/chat`, `lib/chat/model.ts`, `lib/research/*` | `sk-ant-...` | Secret | If chat on | Optional |
| `CHAT_DAILY_BUDGET_USD` | No (default 20) | `lib/server/chat-budget.ts` | `10` | Config | `10` | Small |
| `CHAT_WALLET_DAILY_BUDGET_USD` | No (default 1) | `lib/server/chat-budget.ts` | `1` | Config | `1` | Small |
| `CHAT_IP_DAILY_BUDGET_USD` | No (default 5) | `lib/server/chat-budget.ts` | `2` | Config | `2` | Small |
| `UPSTASH_REDIS_REST_URL` | No | `lib/server/aggregator/cache.ts` | `https://xxx.upstash.io` | Config | Optional | Optional |
| `UPSTASH_REDIS_REST_TOKEN` | No | `lib/server/aggregator/cache.ts` | | Secret | Optional | Optional |
| `KYBERSWAP_CLIENT_ID` | No (defaults to `saveez`) | `lib/server/aggregator/routers.ts` | `saveez` | Config | Optional | Optional |
| `LIFI_API_KEY` | No (compare only) | `lib/server/aggregator/routers.ts` | | Secret | Optional | Optional |
| `ZEROX_API_KEY` | No (compare only) | `lib/server/aggregator/routers.ts` | | Secret | Optional | Optional |
| `ONEINCH_API_KEY` | No (compare only) | `lib/server/aggregator/routers.ts` | | Secret | Optional | Optional |
| `TRUSTED_IP_HEADER` | Required off Vercel in production (with `GEO_COUNTRY_HEADER`, or transaction routes refuse with `geo_not_configured`) | `lib/server/agent/limit.ts`, `lib/server/aggregator/http.ts`, `lib/server/edge-config.ts` | `cf-connecting-ip` | Config | Unset | Unset |
| `RESEARCH_ENGINE_ENABLED` | No (off) | `lib/research/flags.ts` | `1` | Config | Unset at launch | Optional |
| `RESEARCH_PAYWALL_ENABLED` | No (off) | `lib/research/flags.ts`, `lib/research/access/*` | `1` | Config | Unset | Unset |
| `RESEARCH_MAX_RUN_COST_USD` | No (default 2) | `lib/research/flags.ts` | `2` | Config | Default | Default |
| `RESEARCH_MAX_WEEKLY_RUN_COST_USD` | No (default 4) | `lib/research/flags.ts` | `4` | Config | Default | Default |
| `RESEARCH_MAX_DAY_COST_USD` | No (default 6) | `lib/research/flags.ts` | `6` | Config | Default | Default |
| `RESEARCH_REVIEWERS` | Only with research | `lib/research/engine/reviewers.ts` | `0xabc...,0xdef...` (lowercase) | Config | If research on | Optional |
| `RESEARCH_ALERT_WEBHOOK_URL` | No | `lib/research/engine/alert.ts` | `https://hooks.slack.com/...` | Secret | Optional | Optional |
| `RESEARCH_TREASURY_ADDRESS` | No (research payments are off; they only ran on the old test network) | `lib/research/access/pay.ts` | `0x...` | Config | Unset | Unset |
| `RESEARCH_PAY_FROM_BLOCK` | No (as above) | `lib/research/access/pay.ts` | `12345678` | Config | Unset | Unset |
| `RESEARCH_RPC_URL` | No (defaults to the public Robinhood Chain RPC) | `lib/research/data/onchain.ts` (research on-chain prices) | `https://...` | Secret | Optional | Optional |
| `FRED_API_KEY` | No | `lib/research/data/macro.ts` | | Secret | Optional | Optional |
| `SEC_USER_AGENT` | No (SEC filings skipped without it) | `lib/research/data/news.ts` | `SaveEZ research <contact email>` | Config | Optional | Optional |
| `RESEARCH_SHOW_SP_VIX` | No (off) | `lib/research/data/macro.ts` | `1` | Config | Unset | Unset |
| `VERCEL`, `VERCEL_ENV`, `NODE_ENV` | Set by the platform | rate limits, chat, headers, the country check, the production build check | | n/a | Do not set | Do not set |
| `SAVEEZ_TEST_DEPLOYMENT` | Never set by hand | `lib/test-env.ts` sets it for `npm test` so `lib/contracts.ts` reads `lib/deployments/robinhood.test.json`; ignored in production | | n/a | Never | Never |

### 10.2 Scripts run on this PC (never on Vercel)

| Name | Used by | Notes |
|---|---|---|
| `POSTGRES_URL_NON_POOLING` or `POSTGRES_URL` | `web/scripts/apply-schema.mjs`, `web/scripts/cleanup-test-rows.mjs` | Supabase connection string with the database password. Secret. Set only in the PowerShell window (section 6). |
| `PRIVATE_KEY` | (none now) | The old test network scripts for private pay are gone. `web/scripts/fairblock-check.mjs` is read only and needs no key. Not used for launch. |

### 10.3 Contract deployment (`C:\SaveEz\.env`, this PC only)

The template is the root `.env.example`.

| Name | Notes |
|---|---|
| `ROBINHOOD_RPC_URL` | Provider RPC for Foundry (`--rpc-url robinhood`) and the fork tests. Secret if it contains a key. |
| `FEE_RECIPIENT` | Fixed forever at deployment. |
| `KEEPER_ADDRESS` | The keeper bot wallet's address. Fixed forever in SipRouter. |
| `SIP_FEE_BPS`, `BORROW_FEE_BPS`, `EARN_FEE_BPS` | Fixed forever; capped at 20. |
| `MAX_PRICE_AGE` | Optional, default 93600 (26 hours); 600 to 259200 allowed. |
| `CONFIRM_MAINNET` | Set only in the PowerShell window, never in the file (MAINNET.md step 2). |

The deployer key is never in `.env`: it lives in the encrypted Foundry keystore (`--account saveez-robinhood`). Contract verification on Blockscout needs no key.

## Sources

- Vercel: [environment variables](https://vercel.com/docs/environment-variables), [cron jobs usage and limits](https://vercel.com/docs/cron-jobs/usage-and-pricing), [managing cron jobs and CRON_SECRET](https://vercel.com/docs/cron-jobs/manage-cron-jobs), [adding a domain](https://vercel.com/docs/domains/working-with-domains/add-a-domain), [DNS records](https://vercel.com/docs/domains/managing-dns-records), [Deployment Protection](https://vercel.com/docs/deployment-protection), [fair use guidelines](https://vercel.com/docs/limits/fair-use-guidelines), [DNSSEC community thread](https://community.vercel.com/t/how-to-enable-dnssec-for-your-domain-when-using-vercel-name-server/17968)
- Cloudflare: [DNS record types (SVCB and HTTPS)](https://developers.cloudflare.com/dns/manage-dns-records/reference/dns-record-types/)
- isitagentready: [DNS-AID guide](https://isitagentready.com/.well-known/agent-skills/dns-aid/SKILL.md)
- Supabase: [API keys](https://supabase.com/docs/guides/api/api-keys)
- Anthropic: [spend and rate limits](https://platform.claude.com/docs/en/api/rate-limits)
- Robinhood: [connecting to Robinhood Chain](https://docs.robinhood.com/chain/connecting), [restricted jurisdictions](https://docs.robinhood.com/rhj/restricted-jurisdictions), [status page](http://status.robinhoodchain.offchain.io/), explorer https://robinhoodchain.blockscout.com
- Upstash: [Vercel integration](https://upstash.com/docs/redis/howto/vercelintegration) (if you create Redis through Vercel's marketplace, check which variable names it adds; the app reads only `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`)
