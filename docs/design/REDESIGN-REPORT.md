# Redesign report (2 December 2026)

Live (testnet): https://testnet.saveez.app (was https://saveez-sand.vercel.app). Mainnet: https://saveez.app since 3 December 2026.

## Update: bug-fix build (red audit rounds 1 and 2), later on 2 December

Owner-reported bugs and two red-team audits (docs/audit/RED-AUDIT-2026-12.md, 57 findings;
docs/audit/RED-AUDIT-2026-12-R2.md, 50 more) fixed by four agents, then checked by me.

- Wallets: EIP-6963 picker (every installed wallet by name, OKX no longer hijacks), switch wallet,
  disconnect and reconnect, "Stop waiting", picker reopens after Escape (bug found in my own check, fixed).
- Sell (since replaced by the exchange model, December 2026): each asset shows Total, In open orders and
  Available; a sale, a withdrawal, a lock or a send never takes what open orders hold, and cancelling is its
  own one-tap action. Orders that can no longer fill show "Can't fill" with Cancel; the keeper skips them.
- Borrow against total collateral (docs/BORROW-BASKET.md): one amount split across the per-stock Morpho
  loans in one transaction, optional "lock just enough", weakest-loan health headline, withdraw Max within
  the loan limit, no dust left after a lock (found in my own check, fixed).
- Weekly points (docs/POINTS-PROGRAM.md): /points, Portfolio row, cron, agent endpoint; tables applied on
  the production database; testnet week 0 starts Monday 30 November.
- Footer: one line plus a Full notices dialog; build id shown.
- My own check, with two fake EIP-6963 wallets (an OKX-like one owning window.ethereum and a MetaMask-like
  one) sending real transactions to a fresh local fork: no-wallet state, picker, MetaMask chosen over OKX,
  switch to OKX, disconnect and reconnect, faucet, two-step buy, limit order then sell all ("Can't fill",
  Cancel), buy NVDA and AAPL, lock-and-borrow $80 split $46.36 + $33.63 in one transaction (both loans
  health 2.02). Checks: tsc clean, 1265/1265 tests, 258 contract tests, eslint 0 errors, build ok.
- Not covered: a real browser extension (fake wallets only), reconnect-on-reload with a real wallet,
  wallets that batch several steps, the chat assistant, mainnet location blocking.

Rollback to the previous live build (PowerShell, from C:\SaveEz\web):

    npx vercel promote https://saveez-q90e6tw2b-growthmindsets-projects.vercel.app --scope growthmindsets-projects

## Update: v3 professional redesign and finish layer (later on 2 December)

The owner found the first pass still "kidish" and "simple 2D". A second pass replaced the look:
docs/design/DIRECTION-V3.md (dark sidebar shell, Hanken Grotesk, ink primary buttons, hairlines and soft
shadows, cobalt data, chartreuse only on ink, dot-grid signature) and docs/design/FINISH-LAYER.md
(one light source, satin cards, lacquered buttons and rail, a satin-metal vault card with a hover sweep,
landing tilt with floor reflection, grain). Both were researched and written by subagents and the
implementation by a design-engineer subagent; I reviewed each step.

- Checked: tsc clean, eslint 0 errors, npm test 1016/1016, build ok; jurisdiction, geo, attestation,
  tx-eligibility and contracts unchanged; no em dashes in UI copy. Screens viewed at 1440 and 375, light
  and dark (landing, Portfolio, account menu, Invest, Sell, Payday, Borrow, Markets, Research), on a local
  testnet copy and on the preview and live deployments. Price chart loads on the live site.
- Not seen moving: the landing tilt and the vault hover sweep. This machine has Windows animation effects
  off (prefers-reduced-motion), so both are correctly off here; the tilt code was read, not watched.
- Account database: Supabase "saveez-db" (free plan) connected to Production and Preview, schema applied,
  row level security on for every table. The owner's "fairpay" Supabase project was paused (data kept,
  resumable for a year) to free the free-plan slot. Upstash was skipped: it only shares a market-data
  cache and makes admin analytics exact; nothing needs it.

Previous live version (first redesign pass, with the database), for a one-step rollback (PowerShell, from C:\SaveEz\web):

    npx vercel promote https://saveez-2jiy4plfi-growthmindsets-projects.vercel.app --scope growthmindsets-projects

Nothing is committed to git since the merge of the first pass.

## First pass (earlier on 2 December)

## What changed

- **One calmer design system.** It keeps the same chartreuse, cobalt and black rim, used sparingly. There are three loudness levels: Poster for the landing hero, gift opening and 404; Block for the main button and one hero card; Flat for everything else. Money screens are Flat. The rules are in docs/DESIGN.md, docs/design/DIRECTION-V2.md and docs/design/DECISIONS.md.
- **Type.** Archivo for headings, Public Sans for text, money figures with even-width digits. Dela Gothic One stays for the logo and the hero line. Switching headings back to Dela is one line (`--font-display` in web/app/globals.css).
- **Sign-up (/start).** The steps are: wallet, sign in (only when the database is on), where you live, role. Business owners then get "Your business" (name, country, description, website, industry, team size, pay rhythm) and an optional "Add your team" step. Team members get "Share your SaveEZ ID" and land on /pay. The attestation and country check are as strict as before.
- **Payroll and Payday.** The payday share now starts at None, with no pre-selected percent. /employer has a business profile header, a checklist that sets the section order, and team add, edit and remove. Private payroll shows "coming to mainnet with Fairblock".
- **Money actions.** Invest, Sell, Borrow, Repay, Withdraw, Themes and Gifts follow one pattern: an always-visible summary directly above one button. The summary shows what you pay, what you get, "you get at least" and fees in dollars. The button says why it is off when it is off. A one-time buy now waits for a loaded price instead of sending with no minimum.
- **Honesty fixes.**
  - The landing page no longer claims every buy takes the best route. Recurring buys use one fixed deep pool per asset, checked against Chainlink.
  - Testnet shows "Test deployment" and never "Real ...".
  - Markets labels its data "Mainnet prices, shown for comparison" on testnet.
- **Navigation.** Sell is in every menu next to Invest, and Borrow is no longer pushed ahead of Sell. The chat button is smaller and hides while you type on a phone.
- **Portfolio.** The main button is "Start a SIP". Repay and loan figures only show with a loan. There is one empty state before a wallet is connected. XP is one compact row below Holdings.
- **Gamification.** Level names are now Starter, Regular, Steady, Committed, Long term, Veteran and Legend, with the same XP thresholds. There are no endless animations, and confetti only comes for a new badge.
- **Themes.** "Real assets" is renamed "Commodities". GLD stays a labelled preview that can never be bought.

## Checked

- **Code checks.** `tsc` is clean, eslint has 0 errors, `npm test` passes 1016 of 1016, and `npm run build` succeeds.
- **Clicked through with a wallet.** I used a local copy of the testnet with a pretend test wallet: no real network and no real money.
  - Business sign-up: wallet, where you live, Business, "I run the business", then "Your business" (name, country, description, industry, team size, pay rhythm). It was saved on the device, then "Add your team", then the tour, then /employer. /employer showed the business profile and the setup checklist.
  - Added a team member on /employer.
  - Claimed 1,000 test USDG from the faucet. Bought $25 of test NVDA once; the summary showed you pay, you get about, you get at least and a fee of $0.00.
  - Portfolio showed the holding.
  - Sold half from the vault. The "Selling is switched on for your vault" row with Switch off appeared afterwards.
  - `/invest?asset=NVDA&mode=once` opens on NVIDIA in Buy once mode.
  - Payroll, end to end: funded the treasury with 300 test USDG, paid the team once (100 to Test Baker), then, as the team member's wallet, signed up as "I work for a business" and claimed with 10% into NVIDIA. Checked on chain: 90.00 tUSDG in the member's wallet, 0.0661 tNVDA in their own vault (minimum shown was 0.0655), 200 left in the treasury.
- **Phone layout.** No sideways scroll at 375px on: landing, /start, Portfolio, Invest, Sell, Borrow, Markets, a market detail page, Payroll, Payday, Research, Themes, Gifts, Risk, Agents, XP and 404. One research heading overflowed and is fixed. Not checked: research sub-pages, gift sub-routes, admin.
- **Light and dark.**
  - Light at 1440px: landing, Invest, Markets.
  - Dark at 1440px: Payroll, Sell.
  - Dark at 375px: Invest, /start, earlier in the work.
  - The nav bar at 1024px no longer cuts off items.
- **Safety, read in the code.**
  - The attestation is still needed before the role can be saved, and a late country block reopens that step.
  - A cash-only claim on /pay is never blocked, and the payday share starts at None.
  - Sell, cancel, repay and withdraw are not gated; lib/tx-eligibility.ts is unchanged.
  - Testnet never shows "Real ..." badges.
- **Console.** The only error was a 503 that most likely comes from the account database, which is not connected; the pages handle that answer.
- **Live site.** The main routes answer 200, and isitagentready.com still rates it Level 5, "Agent-Native".

## Not done or not verified

- **Database (Supabase, Upstash).** Not connected. Adding them through Vercel needs your sign-in in a browser. Until then, business details and team lists are saved on the device, and admin analytics count per server instance.
  - When connected, run supabase/schema.sql again (it is safe to rerun). It adds the business `country` column.
  - Then run: `cd web; npx vercel env pull .env.local; node --env-file=.env.local scripts/apply-schema.mjs`, and delete .env.local afterwards.
- **Not tested on the real testnet.** The clicks above used a local copy of the testnet and a pretend wallet. Nothing was sent on the public testnet or on mainnet. A scheduled (recurring) payday was not clicked; the one-off payday was.
- **Fairblock private payroll.** Not possible on Robinhood Chain today. Fairblock has to deploy there first (docs/FAIRBLOCK-PRIVATE-PAYROLL.md).

## Design skills

- One outside skill was added: refactoring-ui, in .claude/skills/. It is text only, and every file was read before use.
- Two candidates were rejected because they ship programs and install scripts too large to audit.
- Details are in docs/design/SKILLS-VETTING.md.
