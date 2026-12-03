# Owner feedback log (UI and UX)

Every UI or UX point the owner raised in the build session (29 Nov to 3 Dec 2026), from the owner's
own messages and screenshots, with where it lives in the app and its status today (3 Dec 2026).
Non-UI requests (contracts, deployment, database, keys, GitHub, Vercel, X profile) are left out.
Messages that contained secrets are paraphrased.

Status words:

- **Fixed and verified**: checked this session on the live site (https://saveez.app, mainnet) or, for
  data-filled views, on a local build of the current code with a read-only testnet address.
- **Fixed now**: changed in this round in `web/`, checked on a local build; live after the next deploy.
- **Needs owner wallet check**: built and visible, but the last step needs a real wallet, which an
  assistant cannot use.
- **Needs owner decision** / **Not fixable here**: with the reason.

Note: https://testnet.saveez.app still runs an older build (its card actions are the old small violet
links, while saveez.app has the new buttons). It needs a redeploy to show this round and the last one.

## From the owner's messages and screenshots

| # | Date | Owner's words (short) | Where | Status |
|---|---|---|---|---|
| 1 | 29 Nov | Neon green, Robinhood friendly, more motion, gamified | Whole site | Superseded by the owner's own call on 1 to 2 Dec ("kidish", "not vibe coded"). Now the calm fintech look of DIRECTION-V3 with quiet gamification. Fixed and verified. |
| 2 | 30 Nov | XP explanation and a tutorial at the start | /start, /points | Fixed and verified: /xp opens Rewards at "How XP works". The first-time steps on /start need a fresh wallet to walk through (owner wallet check). |
| 3 | 30 Nov | Admin portal reached by a small dot at the bottom | Footer | Fixed and verified: the dot is in the footer on every page. |
| 4 | 30 Nov | Sell holdings, with limit orders | /sell | Fixed and verified (page and order list). Placing and filling orders: needs owner wallet check. |
| 5 | 1 Dec | UI is "average", "good but kidish", should look real, not vibe coded | Whole site | Fixed and verified: DIRECTION-V3 (ink and paper, dark rail, Hanken Grotesk, hairlines, ink buttons). |
| 6 | 1 Dec | Business sign-up has no description, employee or registration step | /start | Built: step 4 "What is your role?" offers Personal or Business, then "I run the business" or "I get paid by a business", each with a description (in code; the steps list is visible on saveez.app/start). The role step opens only after a wallet signs in: needs owner wallet check. |
| 7 | 2 Dec | "What have you done, I see no changes" (account menu with heavy black outline) | Account menu | Rebuilt to DIRECTION-V3 6.12 (soft menu, hairlines, Personal and Business switch, theme switch). The menu opens only with a connected wallet: needs owner wallet check. |
| 8 | 2 Dec | MindBridge as the reference: professional, a bit funky, no AI slop | Whole site | Fixed and verified (dark sidebar shell, KPI tiles, dot grid). |
| 9 | 2 Dec | Not shiny or posh enough, add some reflection and shine | Landing, cards | Fixed and verified: finish layer (satin stage, lit dot row, soft reflection). |
| 10 | 2 Dec | Remove the long footer notice; keep one small "Not investment advice" plus a button for the full notice | Footer | Fixed and verified: one line, "Not investment advice. Not for US persons or restricted countries. Full notices". |
| 11 | 2 Dec | Points vanished; weekly points for every user and agent by activity | /points (Rewards) | Page, quests and rules are back and verified on saveez.app. **Needs owner decision:** on mainnet the card says "Points do not run on this network yet", because no start Monday is set for mainnet (lib/points/rules.ts `POINTS_GENESIS.robinhood` is null on purpose). Pick the first Monday (for example 7 Dec 2026) and set `POINTS_EPOCH0` in Vercel, or ask for the constant to be set. |
| 12 | 2 Dec | With a limit order open you can still sell the full amount, and the order stays (glitch) | /sell | Fixed and verified on screen: a Total / In open orders / Available table, and the amount hint says how much is held by open orders. A real sale: needs owner wallet check. |
| 13 | 2 Dec | Borrow against total collateral, not one stock at a time (screenshots 3 and 4: only Apple counted) | /borrow | Done as far as Morpho allows: "Available to borrow" adds up all locked stock and the basket spreads a loan across markets. Each Morpho market is still its own loan (Morpho markets are isolated), which the page says. Needs owner wallet check. (Checked on screen with a wallet that has no loan.) |
| 14 | 2 Dec | When disconnected, "No wallet found. Install a browser wallet." squeezed under the header button | Header, wallet picker | Fixed and verified: a proper wallet picker dialog. **New this round:** its "No wallet found" text was right-aligned (it inherited the header's alignment). Fixed now. |
| 15 | 2 Dec | Gets stuck on OKX when switching wallets | Wallet picker | In code (each wallet discovered separately, last used first). Needs owner wallet check with real OKX and MetaMask extensions. |
| 16 | 2 Dec | Some labels are forced onto two lines, which breaks the design (many cases) | Whole site | Swept this round at 375, 1024, 1440 and 1920 px: no short label, button or chip wraps (at 375 px only the long table header "Impact vs DEX price" on a Markets token page takes two lines, inside its scrolling table). Fixed now: the landing lead broke into three lines at 1440 px; it is now one sentence per line. |
| 17 | 2 Dec | Points look different from XP and are unclear; should feel gamified, show badges owned, to claim and what to do | /points | Fixed and verified: one Rewards hub with level, XP bar, badges owned and to claim, and how to earn. |
| 18 | 2 Dec | "The assistant is not switched on for this site yet" | Chat (Ask) | The owner added the key. The assistant needs a signed-in wallet before it answers, so: needs owner wallet check. |
| 19 | 2 Dec | Clean up the small logos for all stocks, not just a few | Invest, Markets, everywhere | Fixed and verified on saveez.app: all 21 vault assets load a logo; 39 of the top 40 Markets rows have one (TSM and listed-only long-tail tokens use a clean letter mark). **New this round:** logos in the asset picker flashed empty while loading. Fixed now (preloaded). |
| 20 | 2 Dec | Make the site a bit more polished and luxurious, less plain | Whole site | Fixed and verified (finish layer, item 9). |
| 21 | 2 Dec | Front page box shows "half the platform" | Landing hero | Fixed and verified: the hero shows one complete product window with "Sample data". |
| 22 | 2 Dec | Glowing on the buttons is glitchy (sidebar "Sell" glow) | Sidebar focus | Fixed and verified on saveez.app: after clicking "Sell" and pressing Shift, the link has no outline; the ring returns only for keyboard use. |
| 23 | 2 Dec | Sell like Binance: only what you can sell instantly; the alert is bad | /sell | Fixed and verified: exchange-style Total / In open orders / Available, percentage chips, one calm hint. |
| 24 | 2 Dec | Add light and dark mode | Header, account menu | Fixed and verified: theme button in the header (light and dark both checked). The System / Light / Dark switch in the account menu needs a connected wallet to open: owner wallet check. |
| 25 | 3 Dec | Violet "Set a plan", "Borrow" and similar actions everywhere: fix them, bigger, user friendly | Card headers on Portfolio, Payday, Rewards | Fixed and verified on saveez.app: one shared small button (36 px, 44 px on phones). Dark link colour is the clear blue #78a0ff. testnet.saveez.app still shows the old links until it is redeployed. |
| 26 | 3 Dec | Why does it say "Week of 16th November"? Make it clean and simple | /research | Fixed and verified: the sample report shows no date. **New this round:** Themes showed "Market mood, 2026-11-15" in its title. Fixed now: "Market mood" with "Snapshot of 15 Nov 2026, not live". |
| 27 | 3 Dec | Make research mobile friendly | /research | Checked at 375 px. **New this round:** the section tabs scrolled sideways with a scroll bar and cut off "Plans". Fixed now: two by two on phones. |
| 28 | 3 Dec | Research text should use the full width and not break lines early; remove the clutter below | /research | Fixed and verified: text uses the card width, one short disclaimer, run trivia removed. |
| 29 | 3 Dec | Sell: percentages for how much to sell, take profit and stop loss | /sell | Percentage chips and take-profit chips (+1% to +20%) fixed and verified. A price below the market warns that it is not a stop loss. **Stop loss: needs owner decision** (it needs a new contract order type; not built). |
| 30 | 3 Dec | Zoomed out, things go outside the box; zoomed in it is fine (Holdings table) | Portfolio Holdings | Fixed and verified: the table sizes by its card; no overflow at 1024, 1440 or 1920 px. Checked with a one-holding wallet; no testnet address with many holdings and a loan was available, so a full table is unchecked. |
| 31 | 3 Dec | saveez.app still shows testnet | Whole site | Fixed and verified: saveez.app is the mainnet build with no testnet banner. |

## Found in this round's sweep (same kind of gap)

| # | Where | Gap | Status |
|---|---|---|---|
| N1 | /research asset cards (testnet) | Every asset opened "Not covered": the testnet record stores markets as `tNVDAMarketId`, the check read `NVDAMarketId`. | Fixed now: the check finds the record's own key (`tNVDA`, via `tNVDARealTicker`); a test covers the testnet file. Mainnet was already fine (verified). The Portfolio check had the same problem (every testnet asset said "not covered"); it now maps tNVDA to NVDA, checked locally. Side effect: the research engine can now pick these four assets on testnet too, but it still runs only where the team set RESEARCH_ENGINE_ENABLED=true, the AI key, the database and the data source (with its cost caps). |
| N2 | /research footer | No way for reviewers to reach the review page. | Fixed now: a small muted "Reviewers" link beside the disclaimer. |
| N3 | Landing hero | Lead broke into three uneven lines at 1440 px; the paragraphs below wrapped early. | Fixed now: wider text column, one sentence per line, paragraphs use the column. |
| N4 | Invest, Sell, Borrow asset picker | The picker was capped at 384 px while every field under it is full width. | Fixed now: full width, lined up with the fields. |
| N5 | Sell (desktop) | The form ran the full page width, so values sat far from their labels. | Fixed now: same layout as Invest, the form with the price chart beside it ("Show chart" on phones). |
| N6 | Portfolio | Cards side by side had different heights (Holdings and Allocation; Payday plan and Loan, visible in the owner's screenshot). | Fixed now: cards in a row share one height. Checked with a one-holding wallet and an empty wallet. |
| N7 | Portfolio footer | "Your vault on the explorer" link was set in monospace. | Fixed now: normal text; monospace only for a raw address. |
| N8 | Wallet picker | "No wallet found" lines right-aligned. | Fixed now (item 14). |
| N9 | Themes | Raw ISO date in a title. | Fixed now (item 26). |
| N10 | Network (mainnet) | On saveez.app the browser console showed reads to the public Robinhood Chain RPC blocked by CORS (the header came back doubled as `*,*`). Four manual calls a moment later all worked, so it is intermittent. | Not fixable in UI code: set `NEXT_PUBLIC_RPC_URL` in Vercel to a provider RPC (owner), or ask Robinhood to fix the header. |
| N11 | testnet.saveez.app | Runs an older build than saveez.app. | Owner: redeploy the testnet project. |
| N12 | Full notices (testnet builds) | Said "SaveEZ is not deployed on Robinhood Chain mainnet yet", untrue since 3 Dec. | Fixed now: the testnet notice says the real-money SaveEZ runs on Robinhood Chain mainnet at saveez.app. Mainnet builds never showed the testnet paragraph (checked: it is behind `IS_TESTNET`). Every legal point is unchanged. |
| N13 | Payroll and Payday (private pay off) | "Private payroll comes with the mainnet launch", untrue now that mainnet is live. | Fixed now: "Private payroll runs on Robinhood Chain mainnet only, where Fairblock is live. On this network everyone is paid the normal way." Shown only where private pay is off (testnet, local forks). |
| N14 | Other "not deployed" / "launching soon" / "at launch" text | Swept web/app, components and lib. | Checked: the rest is already conditional on the deployment (launch banner, agents page, agent tools, API errors) and does not show on saveez.app, where everything is deployed. No change needed. |
| N15 | Rewards rules table, Research sample banner | The rules table scrolled sideways on phones; the "Sample data" label was an invisible badge that only indented the words. | Fixed now: the table fits 375 px; the label is plain bold text. |

## Checked and fine

No horizontal page scroll and no content past a card edge on any app page at 375, 1024, 1440 and
1920 px (scripted probe: light at 375, 1440 and 1920, dark at 1024; screenshots in dark at 375 and 1440);
no broken images; no app errors in the local console (only the dev server's reload socket); the only "overflow" hits are the deliberate wider tap areas
of the (i) buttons, the icon rail's hover labels and tables that scroll inside their card.
