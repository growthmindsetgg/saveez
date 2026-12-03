# SaveEZ: review pack for legal counsel

Prepared from the SaveEZ code repository (working tree as of 2 December 2026, base commit 7eedf4a). Other engineers are editing the code at the same time, so citations name the file and the constant, function or component that holds a text rather than a line number.

This pack states facts and asks questions. It draws no legal conclusions. Where the code itself makes a claim (for example "test tokens are not securities" or "selling is an exit"), the claim is attributed to the code and turned into a question for you.

How to read the quotes:

- Text in a quote block is copied exactly from the code.
- Where the code builds a sentence from variables, the sentence is quoted as written, with placeholders such as `${BRAND.name}`. The values of the common variables are in the table below.
- Short labels in a page (button text, headings) are quoted inline.

## Contents

1. What SaveEZ is
2. Every user-facing legal and risk text (verbatim)
3. The country lists
4. How the country check and the attestation work
5. What is and is not custodial, and what data is stored
6. Fees
7. Points, XP, streaks and badges
8. Facts to note, and questions for counsel
9. Appendix: files quoted

## Values of the common variables

| Placeholder in code | Value on testnet (the current default build) | Value on mainnet | Defined in |
|---|---|---|---|
| `BRAND.name` | SaveEZ | SaveEZ | web/lib/brand.ts |
| `BRAND.tagline` | Robinhood stock SIPs, made ez | same | web/lib/brand.ts |
| `BRAND.description` | Set a recurring buy of Robinhood stock and ETF tokens on Robinhood Chain. Recurring buys are checked against the Chainlink price and land in your own vault, which no admin function can empty. | same | web/lib/brand.ts |
| `BRAND.disclaimer` | SaveEZ is independent and is not affiliated with, endorsed by or sponsored by Robinhood. | same | web/lib/brand.ts |
| `NETWORK_NAME` | Robinhood Chain Testnet | Robinhood Chain | web/lib/network-config.ts |
| `MONEY_WORDS` | test money with no real value | real money | web/lib/network.ts |
| `TESTNET_LABEL` | Test network · test money, no real value | (not shown) | web/lib/network.ts |
| `CASH.symbol` / `CASH.name` | tUSDG / SaveEZ Test USDG | USDG / Global Dollar | web/lib/network.ts |
| `IS_TESTNET` | true | false | web/lib/network.ts |
| `JURISDICTION_ENFORCED` | false | true | web/lib/network.ts (`!IS_TESTNET`) |
| `feeLabel(SIP_FEE_BPS)` | 0.15% | set at mainnet deployment (planned 0.15%) | web/lib/contracts.ts, deployment record `sipFeeBps` |
| `feeLabel(BORROW_FEE_BPS)` | 0.1% | set at deployment (planned 0.1%) | deployment record `borrowFeeBps` |
| `feeLabel(EARN_FEE_BPS)` | 0.1% | set at deployment (planned 0.1%) | deployment record `earnFeeBps` |
| `list(PROHIBITED_COUNTRIES.map(countryName))` | Cuba, Belarus, Iran, North Korea, Russia, Syria, Ukraine, South Sudan, Sudan, Myanmar and Venezuela | same | web/components/site-notices.tsx, web/lib/jurisdiction.ts |

The testnet fee values come from web/lib/deployments/robinhood-testnet.json (`sipFeeBps: 15`, `borrowFeeBps: 10`, `earnFeeBps: 10`, `keeperMaxSlippageBps: 100`). No mainnet SaveEZ contract addresses exist yet (deployments/ holds only robinhood-testnet.json and a template).

---

## 1. What SaveEZ is

SaveEZ is a website and a set of smart contracts that let a person buy Robinhood stock and ETF tokens on Robinhood Chain as a SIP (systematic investment plan): a fixed amount of USDG (a dollar stablecoin issued by Paxos) is spent on a token on a fixed schedule for a fixed number of buys (1 to 520), or once. Each person's tokens are held in their own vault contract that has no admin or owner function able to move funds out of it; only the person's wallet controls it. Businesses can fund a USDG payroll treasury held by the Payroll contract and pay their team once or on a schedule; each employee can choose to send a share of each payday into their vault before claiming the rest. Holders of five of the tokens (NVDA, SPY, SPCX, GOOGL, AAPL) can borrow USDG against them through existing third-party Morpho Blue lending markets; SaveEZ does not operate a lending pool. Other features: gift boxes (USDG that buys a mix of tokens into the recipient's vault when opened), "earn" (idle USDG in a vault lent to a third-party ERC-4626 vault for interest), selling at market or by limit order, a weekly AI-written research report and a Themes allocation tool, weekly points and XP, an AI chat assistant, and an agent API (REST, MCP, A2A) for AI agents. The chat assistant and the agent API only prepare unsigned transactions that the person reviews and signs in their own wallet; they never hold keys, sign or broadcast. SaveEZ runs today on Robinhood Chain testnet (chain id 46630) with SaveEZ's own test tokens and test USDG that have no value. It is not deployed on Robinhood Chain mainnet (chain id 4663, real money) yet.

Who builds the transactions and who sends them, in one place:

| Actor | What it does | Holds keys? | Sends transactions? |
|---|---|---|---|
| The person's own wallet | Signs and sends every buy, plan, sale, loan, claim and gift | The person does | Yes |
| SaveEZ website, chat assistant, agent API | Build unsigned transaction data | No | No |
| SaveEZ "keeper" bot (web/lib/server/keeper.ts, web/app/api/keeper/route.ts) | Runs due recurring buys, fills limit sell orders, pays due payroll schedules, refunds expired gift boxes, closes expired orders, every 15 minutes on weekdays (UTC; web/vercel.json) | Yes, one hot key held by SaveEZ | Yes, from its own key (gas only, no user funds) |

---

## 2. Every user-facing legal and risk text (verbatim)

Coverage and limits of this section. The texts below were found by reading the files named in each subsection and by keyword searches (risk, advice, US person, Reg S, jurisdiction, liquidation, cash value, guarantee, custody, notice, disclaimer, attest and similar) across web/app, web/components, web/lib, docs-site/src/pages and docs. Every quote of 25 characters or more was then checked mechanically against the source. Operational messages (loading, network errors, form validation) are left out unless they carry a legal or risk statement. The guide (/docs) was searched for claims and risk text, and the main claims are quoted in 2.22, but not every guide page is reproduced. Agent tool descriptions in web/lib/server/agent/tools.ts are summarised, not reproduced in full.

### 2.1 Footer line and "Full notices" dialog (every page)

File: web/components/site-notices.tsx, component `SiteNotices` (rendered in the footer of every marketing page through web/components/marketing-shell.tsx, on /start, and in the app shell).

Footer line, always visible:

> Not investment advice. Not for US persons or restricted countries.

followed by a button labelled "Full notices" that opens a dialog titled "Notices". The dialog text is in the page HTML even while closed (component `FullNotices`). Each paragraph starts with a bold heading.

> **Not investment advice.** Nothing on {BRAND.name} is investment, legal or tax advice. You decide what to buy, sell or borrow.

> **Independent.** {BRAND.disclaimer}

> **Who may buy.** Robinhood stock and ETF tokens are not offered to US persons or in the United States and its territories. They are restricted in Canada, the United Kingdom and Switzerland, and prohibited in {list(PROHIBITED_COUNTRIES.map(countryName))}.

> **No voting rights.** Robinhood stock and ETF tokens carry no voting rights and are not shares of the company.

> **The issuer can act on the tokens.** Robinhood, the issuer of the stock tokens, can block an address, pause one token or all of them, and burn tokens, including tokens inside a {BRAND.name} vault. Paxos can freeze USDG. {BRAND.name} cannot stop either.

> **Risk.** Prices can fall and you can lose money. Loans can be liquidated if the stock behind them falls far enough.

Shown only on testnet (`IS_TESTNET`):

> **Test network.** This site runs on {NETWORK_NAME} with {MONEY_WORDS}. Nothing here can be swapped for real money or real stock. {BRAND.name} is not deployed on Robinhood Chain mainnet yet.

Last line: "The same notices in the guide:" with a link "Notices" to /docs#notices.

The footer also shows "Build {BUILD_ID}" (a build identifier).

### 2.2 The guide's "Notices" page

File: docs-site/src/pages/15b-notices.html (served under /docs#notices). HTML tags removed; text otherwise exact.

> Notices
> The full notices behind the one line at the bottom of every SaveEZ page. The app's "Full notices" button shows the same text.
> Not investment advice
> Nothing on SaveEZ is investment, legal or tax advice. You decide what to buy, sell or borrow. Research reports, themes and the chat assistant give information only.
> Independent from Robinhood
> SaveEZ is independent and is not affiliated with, endorsed by or sponsored by Robinhood.
> Who may buy
> Robinhood stock and ETF tokens are not offered to US persons or in the United States and its territories (Puerto Rico, Guam, the US Virgin Islands, American Samoa, the Northern Mariana Islands and the US Minor Outlying Islands). They are restricted in Canada, the United Kingdom and Switzerland, and prohibited in Cuba, Belarus, Iran, North Korea, Russia, Syria, Ukraine, South Sudan, Sudan, Myanmar and Venezuela. SaveEZ asks you to confirm where you live and checks your country before a buy. These are safeguards, not proof. Selling, repaying and withdrawing what you already hold are never blocked by them.
> No voting rights
> Robinhood stock and ETF tokens carry no voting rights and are not shares of the company.
> The issuer can act on the tokens
> Robinhood, the issuer of the stock tokens, can block an address, pause one token or all of them, and burn tokens, including tokens inside a SaveEZ vault. Paxos, the issuer of USDG, can freeze USDG. SaveEZ cannot stop either. See Security, risks and limits.
> Prices can fall
> Prices can fall and you can lose money. Loans can be liquidated if the stock behind them falls far enough.
> Test network
> A test version of SaveEZ runs on Robinhood Chain testnet (chain id 46630) with test money that has no value: test USDG from a faucet, 10 test stock tokens and test prices. Nothing there can be swapped for real money or real stock. The real-money version runs on Robinhood Chain mainnet at saveez.app. See Mainnet and networks. (Docs site text updated 3 December 2026, after the mainnet deployment.)

Note: this page says the app dialog "shows the same text", but the two differ: the guide adds the sentence about research, themes and chat, lists the US territories, and adds the "safeguards, not proof" and "never blocked" sentences. The app dialog has neither.

### 2.3 Error page

File: web/app/global-error.tsx (shown when the whole site fails to render):

> Not investment advice. Not for US persons or restricted countries.

### 2.4 Jurisdiction texts (country refusal and attestation)

File: web/lib/jurisdiction.ts.

Function `blockedMessage(country)`, shown to a visitor from a blocked country (by `GeoNotice` at the top of /start, the app shell, Borrow, Gifts and Themes, and returned in every 451 refusal). `${where}` is the country's plain name (for example "the United States") or "your country":

> SaveEZ cannot offer tokenized stocks in ${where}. Robinhood stock tokens may not be offered to US persons, are restricted in Canada, the UK and Switzerland, and are prohibited in some other countries. You can still view the site, and sell, withdraw or repay anything you already hold.

Constant `ATTESTATION_TEXT`, the self-attestation on /start (also repeated to agents):

> I am not a US person, and I do not live in, and am not a resident or citizen of, the United States, Canada, the United Kingdom, Switzerland, Cuba, Belarus, Iran, North Korea, Russia, Syria, Ukraine, South Sudan, Sudan, Myanmar or Venezuela.

Constant `ATTESTATION_VERSION`: "2026-11-29". A new version asks every wallet again.

The header comment of the file (not shown to users) says: "Robinhood stock tokens are Reg S debt securities issued by Robinhood Assets (Jersey) Limited", cites https://docs.robinhood.com/rhj/restricted-jurisdictions "(checked 2026-11-29)", and says "This is a product safeguard, not legal advice; the list needs a legal review before launch and whenever Robinhood updates its page."

### 2.5 Server refusal messages

File: web/lib/server/geo.ts, constant `UNKNOWN_COUNTRY_MESSAGE` (production, when no country can be read):

> SaveEZ could not tell which country you are in, so it cannot offer tokenized stocks right now. If you use a VPN, proxy or Tor, the check cannot see your country. You can still view the site, and sell, withdraw or repay anything you already hold.

File: web/lib/server/edge-config.ts, constant `EDGE_CONFIG_MESSAGE` (production off Vercel without the required proxy headers):

> This SaveEZ site is not set up to check visitors' country and address, so it cannot prepare transactions right now. Read-only pages, withdrawals and repayments still work.

These are returned as JSON (`error` field) with HTTP 451 and code `restricted_jurisdiction`, or HTTP 503 and code `geo_not_configured` (function `geoBlockedResponse`). The browser shows the same message through `GeoNotice` (web/components/geo-notice.tsx), which renders nothing on testnet (`if (!JURISDICTION_ENFORCED || !geo.data?.blocked) return null;`).

### 2.6 Send-time messages (the browser gate before any wallet prompt)

File: web/lib/tx-eligibility.ts, constant `ELIGIBILITY_MESSAGES`. Shown when a person presses a button that would send an "entry" transaction (section 4.3) and is not eligible.

> attestation: Before you buy, start a plan, borrow, earn or send a gift, confirm you are not a US person and not in a restricted country. It takes a few seconds on the start page. Nothing was sent. Selling, withdrawing and repaying never need it.

> country: Buying, new plans, borrowing, earning and gifts are off in your country. Nothing was sent. You can still sell, withdraw, repay, unlock, stop earning, cancel plans and orders, and claim salary as cash.

> country-unknown: We could not check your country just now, so nothing was sent. Try again in a moment. Selling, withdrawing, repaying and cancelling plans still work.

> country-undetermined: SaveEZ could not tell which country you are in (a VPN, proxy or Tor hides it), so buying, new plans, borrowing, earning and gifts are off for now. Nothing was sent. You can still sell, withdraw, repay, unlock, stop earning, cancel plans and orders, and claim salary as cash.

> site-config: This SaveEZ site is not set up to check visitors' country yet, so buying, new plans, borrowing, earning and gifts are off. Nothing was sent. Selling, withdrawing, repaying and cancelling plans still work.

> approval-unknown: We could not read your current approval to confirm this only lowers it, so nothing was sent. Try again in a moment.

File: web/components/app/eligibility.tsx, component `EligibilityNotice` (shown on buy pages, mainnet only). Blocked country:

> Buying and new plans are off in your country. You can still sell, cancel plans, take cash back and claim salary as cash.

Not yet attested (with a link "Confirm where you live" to /start):

> Before your first buy, confirm you are not a US person and not in a restricted country.

### 2.7 The /start page (account set-up and attestation)

File: web/app/start/page.tsx.

Page heading "Set up your account", lead: `{nextLine} Nothing here costs anything or moves any money.` where `nextLine` is "A few short steps.", "Next up: your first plan.", "Next up: set up payroll." or "Next up: share your ID or wallet address with your employer."

Step "Connect your wallet", with a tooltip label "Your wallet is your account." whose tip reads:

> What you buy sits in a vault only your wallet controls.

Step "Sign in with your wallet" (only where the account database is connected):

> Sign one message to create your profile and your {BRAND.name} ID. It is free and it is not a transaction.

Step "Where you live" (the attestation). Intro:

> Robinhood stock tokens have rules about who may buy them. Confirm this once for this wallet.

Checkbox label: `{ATTESTATION_TEXT}` followed by "(required)". Under it, a tooltip labelled "Why we ask." with this tip:

> The tokenized stocks and ETFs on SaveEZ are issued by Robinhood under rules that do not allow offering them to US persons, restrict them in Canada, the UK and Switzerland, and prohibit them in some other countries. Your answer is saved for this wallet on this device.

When the country check blocks the visitor (the checkbox is disabled):

> ${BRAND.name} is not available in your country. The notice at the top of the page explains why.

Otherwise, until ticked: "Tick the box above to continue." If the browser cannot store the answer:

> This browser could not save your answer. Allow site data for ${BRAND.name} and try again.

Step "What is your role?". Personal card: title "Personal", text "Invest for yourself. No employer needed.", and three bullet points (constant `MODES`; the page adds a full stop after each):

- "Buy tokenized stocks and ETFs on a schedule"
- "Everything sits in a vault only you control"
- "Borrow against it instead of selling"

Business card: "Payroll in ${CASH.symbol} dollars, for the people who run it and the people it pays." with bullets "Pay a team once or on a schedule", "Each person can send a share of their pay into stocks", "Pay is claimed to any wallet". Business sub-roles: "I run the business" ("Fund a treasury, add your team and choose a payday rhythm.") and "I work for a business" ("Claim your pay and, if you like, send a share of it into stocks. Your employer adds you with your ${BRAND.name} ID or wallet address."). The Continue button stays disabled until the attestation is ticked ("Confirm where you live first.").

Step "Your business" (owners):

> Payroll is run from this wallet (${shortAddr(address)}). Funds sit in the payroll contract and only this wallet can withdraw them. No documents needed.

(In code the bracket is conditional: `{address ? ` (${shortAddr(address)})` : ""}`, the shortened wallet address, for example 0x12ab...89cd.)

Step "Add your team" (owners) ends with: "Nothing is paid until you fund the treasury and run a payday yourself."

Box shown to any connected wallet (labelled "Ways out"); "sell", "repay or withdraw" and "claim pay as cash" are links to /sell, /borrow?tab=repay and /pay:

> Already hold something here? You can always sell, repay or withdraw and claim pay as cash, even before you finish setting up.

### 2.8 Onboarding tour (shown once per wallet after /start)

File: web/components/onboarding/tour.tsx. Bullets as written (`{BRAND.name}` is SaveEZ):

Card "Small buys, on repeat":

> You never have to guess the right day. Regular small buys build a habit.
> When the price is low, the same amount buys more. When it is high, it buys less. Over time that evens out what you pay.
> It is a habit, not a promise: prices go down as well as up.

Card "How plans run":

> The {BRAND.name} keeper runs each buy when it is due. It can only buy what your plan says, into your vault. You can switch it off and run buys yourself.
> Stock prices hold still on weekends and market holidays, so a due buy waits for a fresh price and runs when the market reopens.
> A buy that cannot run within half an interval of its slot is skipped, never doubled up later.
> Your wallet approves exactly what your plans still need. Nothing more.

Card "How payroll works" (owners):

> Add each person with their {BRAND.name} ID or wallet address and a salary per payday.
> Pay once now, or start a schedule, for example weekly or monthly.
> A payday you run now is a transaction you sign. A schedule runs by itself on its due day: anyone can trigger it, and the {BRAND.name} keeper does. It only pays what you set up, from your treasury.

Card "Your treasury" (owners):

> You can take unused money back at any time.
> Salary you assign belongs to that person, and only they can claim it. If it stays unclaimed for 180 days, you can take it back.
> The payroll contract has no owner and no admin. Nobody else can move your treasury.

Card "How your team gets paid" (owners):

> Before claiming, they can send a share of their pay into stocks and ETFs, held in a vault only they control.
> That share is their choice: off until they turn it on, once or every payday.
> You never hold their investments, and neither does {BRAND.name}.

Card "Fees" (owners), lead "Fees are fixed in the contracts at deployment and can never change.":

> Running payroll is free. No fee is taken from the pay a person keeps.
> When a team member sends a share of every payday into stocks, that buy pays {feeLabel(SIP_FEE_BPS)}, taken from their share. A one-time share at claim is free.
> Network gas is paid in ETH.

Card "Your payday" (employees):

> Each payday, you claim your pay to any wallet you choose.
> If you like, send a share of it into stocks and ETFs first, once or every payday. It is off until you turn it on.
> Taking your pay as cash is always open.

Card "Your vault, your keys":

> No admin can move money out of a vault. Not even {BRAND.name}.
> One vault per person. Your vault is never mixed with anyone else's.
> New buys land free, never locked. Borrowing against them is always your own choice.
> You can withdraw to your wallet at any time.

Card "Safety basics":

> You sign everything in your own wallet. {BRAND.name} never asks for your seed phrase and no admin can take money from your vault. The one exception to signing each time: if you leave the keeper on, it runs your due buys and limit sell orders without a new signature, only within the limits you set. You can switch it off.
> Fees are fixed in the contracts and can never change: one-time buys are free, recurring buys {feeLabel(SIP_FEE_BPS)} each, earning {feeLabel(EARN_FEE_BPS)} a year taken only from interest, borrowing {feeLabel(BORROW_FEE_BPS)} a year. Network gas is paid in ETH.
> This is not investment advice. You choose what to buy, and you can lose money.

(The fees bullet is not shown to business owners, who see the "Fees" card instead.)

### 2.9 Landing page (marketing claims)

Files: web/app/page.tsx, web/components/landing/hero.tsx, web/components/landing/sections.tsx, web/components/landing/sip-playground.tsx, web/components/landing/product-mock.tsx. Site metadata (title and description used by search engines and link previews) in web/app/layout.tsx: title `${BRAND.name} | ${BRAND.tagline}`, description `${BRAND.name}. ${BRAND.tagline}. ${BRAND.description}`.

The landing page is shown to every visitor, including visitors from blocked countries; it has no country check of its own. The restriction is mentioned in the hero small print, the vault section, the FAQ and the footer line.

**Hero** (hero.tsx). Badge: "Robinhood stock tokens on Robinhood Chain". Headline and sub-headline:

> Stock SIPs, made ez.
> Invest a fixed amount on a schedule. Hold it in a vault only you control.

> Pick NVDA, SPY or AAPL tokens, choose an amount and how often. Recurring buys are checked against the Chainlink price.

Buttons "Start investing" (to /start) and "See how it works". Small print:

> One-time buys are free. Your wallet is your login. Not available to US persons or in restricted countries.

On testnet it adds: ` Right now this runs on ${NETWORK_NAME} with ${MONEY_WORDS}.`

**Four facts under the hero** (sections.tsx, `PROOF`, section labelled "How SaveEZ keeps buys safe"):

> Recurring buys checked against Chainlink
> One deep Uniswap pool per asset
> Your own vault contract
> Borrow on Morpho, no repayment date

**How it works** (`STEPS`), lead "Three steps, then it takes care of itself.":

> Pick what to buy: Robinhood stock and ETF tokens like NVDA, SPY or AAPL. One, or a mix.
> Set a schedule: Choose an amount, how often and how many buys. The plan ends by itself.
> It runs on its own: Each buy lands in your vault. Change or stop the plan whenever you like.

**Calculator** (page.tsx and sip-playground.tsx). Section title "Play with the numbers", lead:

> Move the sliders to see how small, regular buys can add up. Pick your own growth rate, including 0%.

The person picks an "Assumed yearly growth" of 0%, 6%, 8% or 10% (constant `RATES = [0, 6, 8, 10]`). Under the rates:

> You choose the rate. It is the same for every asset and is not a forecast for {asset?.name ?? "any asset"}. 0% shows just what you put in.

Result line: `After {usd(fees, true)} in fees ({feeText} on each recurring buy, {buys} buys). Prices can also fall.` The result is labelled "Illustrated value at {rate}%". Notice under the chart:

> Illustration, not a promise. Past returns do not predict future returns. Not investment advice.

The calculator's asset chips are SPY, QQQ, NVDA, AAPL, TSLA and GOOGL.

**Fair prices** (`FairPrices`). Title "Fair prices, checked on recurring buys", lead:

> Recurring buys, sales and gift openings are checked against the Chainlink price before they go through. A bad fill is refused, not filled. A one-time buy uses the minimum price shown in the app, set from the quote.

Testnet line: `On ${NETWORK_NAME} the prices come from test feeds and a test exchange, with ${MONEY_WORDS}. The checks are the same.` Facts:

> Recurring buys: Go through one deep Uniswap pool for each asset, chosen when SaveEZ was deployed. A buy is refused if its price is off from the Chainlink price, or if that price is stale or paused.

> One-time buys on Markets: Will compare venues on Robinhood Chain for the best checked route. Buying on Markets is not switched on yet; for now Markets shows prices only.

(When Markets buying is switched on, the second fact reads: "Compare venues on Robinhood Chain and take the best checked route. You see the quote before you confirm.")

> Your limit: Every plan has a max price drop. If the price you would get is worse than that, the buy does not happen and your money stays put.

A sample review card labelled "Sample data" shows "You pay $50.00", "Chainlink price $512.40 per SPY", "You get at least 0.0966 SPY", "Fee $0.08, {recurringFee} of each recurring buy" and the note "The minimum is worked out on chain from the oracle price, the pool fee and your limit."

**Vault section** (`VaultSection`). Title and lead:

> No admin function can move your money
> Your vault, only you control. Built so that SaveEZ can't move your money. Here is how.

A diagram labelled "Your wallet controls your vault. SaveEZ contracts can only send buys into it." Under it:

> Not investment advice. Prices can fall and you can lose money.
> SaveEZ is independent and is not affiliated with, endorsed by or sponsored by Robinhood.
> Not available to US persons or in restricted countries.

Facts (`recurringFee` is `feeLabel(SIP_FEE_BPS)`; `BORROW_SYMBOLS` resolves to "NVDA, SPY, SPCX, GOOGL and AAPL" on mainnet, to the test tickers on testnet):

> One vault per person: Your stock and cash in your vault are never mixed with anyone else's. Each person gets their own vault.

> No admin can take your money: No admin or owner function can take money out of your vault. Not even ours. Buys and sales you switch on can run on schedule without a new signature, and only within the limits you set.

> Small fees, fixed for good: Recurring buys cost ${recurringFee}. One-time buys are free. Fees are set when the contracts are deployed, capped at 0.2% in the code and can never be raised. The fee on a payday plan comes out of the share you choose to invest, never from the rest of your pay.

> Borrow instead of selling: Optional. ${BORROW_SYMBOLS} can back a ${CASH.symbol} loan on an existing Morpho market, not a pool of ours. Repay when you like. If prices fall far, part of the collateral can be sold to repay the loan.

> Check it yourself: The contract addresses are public, so anyone can look them up on the block explorer. They have not been independently audited yet.

**Business section** (`BusinessSection`). Title "Pay your team. Let them invest a share of every payday." Lead:

> Run a business? Fund a ${CASH.symbol} treasury and pay your team once or on a schedule. Each person can send a share of every payday into their own vault before they claim the rest.

Bullets: "Add people by their SaveEZ ID", "Each person picks their own share, from 0%", "No fee on the cash they keep". A sample payroll card ("Sample data") ends with "Once, or every payday. Off until the person turns it on, and they can change it at any time."

**FAQ** (`Faq`), questions and answers as written:

> What is a SIP? A systematic investment plan: you buy a fixed amount on a fixed schedule, rain or shine. Your fixed amount buys more when prices are low and less when they are high.

> Do I need a lot of money to start? No. Pick an amount you are comfortable with. Small and steady is the whole idea.

> Who holds my money? You do. Each person gets their own vault, and no one can withdraw from it but you. Buys and sales you switch on can run on schedule within your limits.

> What does it cost? One-time buys are free. Recurring buys cost ${recurringFee} each. Every fee is fixed in the contracts and capped at 0.2%.

> Is this real money? (testnet) Not yet. SaveEZ runs on ${NETWORK_NAME} for now, with ${MONEY_WORDS}. You can get test ${CASH.symbol} from a faucet and try everything. (mainnet) Yes. SaveEZ runs on ${NETWORK_NAME} and every buy uses real money.

> What is a tokenized stock? A token on Robinhood Chain that tracks the price of a real share or ETF, issued by Robinhood Assets (Jersey) Limited. It is not available to US persons or in restricted countries, and carries no voting rights.

> What do I pay with? ${CASH.symbol} (${CASH.name}), a dollar stablecoin on Robinhood Chain. Your wallet also needs a little ETH there for network fees.

> Can I stop or change a plan? Yes, at any time. What you already bought stays in your vault. You can also sell whenever you like.

> What else is in the app? Gift boxes of stocks for friends, interest on idle ${CASH.symbol} in your vault, a weekly research report, and streaks and badges that mostly reward regular habits.

> Can an AI agent use it? Yes. An agent can check prices and prepare a buy, but it only ever gets an unsigned transaction back. It never holds keys or signs. You approve every step in your own wallet.

**Closing call to action** (`ClosingCta`):

> Set it once. It runs on its own.
> Connect a wallet, pick an amount and a schedule. Your first buy could be this week.

Buttons "Start investing" and "Browse markets".

**Product picture** (product-mock.tsx), labelled "Picture of the SaveEZ portfolio with sample data": "Net worth $12,480.32", "Put in $11,900.00", a "4.9%" gain, "Plans running 3", "Cash earning interest $420.00", with a visible "Sample data" badge.

**Footer links** (web/components/marketing-shell.tsx, `FOOTER_LINKS`): Home, Get started, Markets, Docs, Questions, For AI agents, How XP works, llms.txt. There is no Terms or Privacy link.

### 2.10 Borrowing and loan risk

The line that the code says must be visible wherever someone can borrow: web/components/ui.tsx, component `RiskNote`. Full form (with a link "How borrowing works" to /docs#borrowing):

> **Liquidation risk:** if prices fall far enough, part of your collateral can be sold to repay your loan. Not investment advice.

Compact form:

> If prices fall far, part of your collateral can be sold to repay your loan. Not investment advice.

Borrow page (web/app/(app)/borrow/page.tsx): heading "Borrow", lead `Borrow ${CASH.symbol} against your stocks instead of selling them.`, a "Variable rate" badge and a link "See the risks" to /risk.

Borrow panel (web/components/collateral-basket.tsx):

- Function `liquidationLine`: `If a loan is liquidated, you lose part of the collateral taken: ${parts.join("; ")}.` where each part is a stock and its liquidation cost.
- Weekend notice: "Prices are from the last market close, so they can jump when the market opens. Until then new borrowing is capped at Mid risk and High is off. Repaying and taking assets out always work."
- High risk warning: "Stocks and ETFs don't trade at weekends, so prices can jump on Monday." followed by the liquidation line.
- Tooltips: "Each stock is its own loan at Morpho. If one stock falls a lot, only that loan can be liquidated." and "Morpho markets are isolated: a stock's collateral backs only that stock's loan, and each loan is liquidated on its own."
- Interest tooltip: `${rateNow.toFixed(2)}% Morpho interest, compounding, paid to lenders, plus a ${feeLabel(BORROW_FEE_BPS)} yearly ${BRAND.name} fee paid when you repay. Each market has its own rate; this is the average.`
- Healthy loan line (start): `{weakName} {fmtHealth(now.weakest)}: healthy. It survives a price fall of about {dropOf(now.weakest)}%. There is no repayment date: repay any` (continues with how to repay).
- Repayment review note: "No penalty and no repayment date. Repay any amount, any time."
- "Consider the emergency rule" tooltip: "Optional. Sends part of a payday to your weakest loan's collateral when it gets close to liquidation."
- Risk levels offered: "Low risk", "Mid risk", "High risk" (web/lib/actions.ts `LEVELS`: borrow up to 30%, 50% or 65% of the liquidation limit), each shown with "Liquidation after a {100 - pct}% drop".

Risk page (web/app/(app)/risk/page.tsx), heading "Risk":

> This loan survives a price fall of up to {dropToLiquidation}%. To make it safer, repay any amount or lock more collateral on Borrow. There is no repayment date.

> At the liquidation price, part of your collateral can be sold to repay the loan, without notice. Repaying some or locking more before then keeps it safe.

> Repay any amount on Borrow, at any time. No penalty and no repayment date.

Tooltip "Liquidation penalty": "Extra collateral a liquidator takes when your loan is liquidated." Stress test "price gap" tooltip: "Stock markets close at night and at weekends, and the token's price feed pauses with them. Prices can reopen much lower in one step." Stress test "paused transfers" tooltip: "The issuer can pause token transfers, for example during a corporate action." It lists what still works during an issuer pause (repaying; for employees, claiming salary with that asset's share paid in cash; borrowing more against collateral already locked) and what does not (adding collateral, withdrawing the asset, buying it). Then:

> **Worst case:** a pause during a price fall. Liquidation can follow the moment transfers resume. Repaying {CASH.symbol} still works.

Health labels used across the app (web/components/ui.tsx, web/app/(app)/risk/page.tsx): "Healthy", "Close to liquidation" (below 1.25), "Can be liquidated" (below 1.00).

### 2.11 Selling

File: web/lib/sell.ts.

Constant `SELL_PERMISSION_NOTE` (tooltip on the Sell page banner, also used by the chat and agent API):

> Selling is switched on for your vault. This lets the SaveEZ sell contract take free stock out of your vault only to sell it, when you sell or when one of your orders fills. The cash always goes to your own vault or wallet, nowhere else. Stock locked for a loan is never touched. Switch it off any time: your open vault orders then stop filling.

Constant `SELL_SWITCH_ON_NOTE` (before the first sale from a vault):

> Your first sale from your vault has one extra step: switching selling on for your vault. It stays on until you switch it off on this page.

Sell page banner (web/app/(app)/sell/page.tsx), shown whenever the standing permission is on, with a "Switch off" button: "Selling is switched on for your vault", then "Only for your own sales and orders. The cash always goes to you."

### 2.12 Invest page: recurring plans, the keeper and earn

Who runs buys (web/components/app/plan-runners.tsx, card "Who can run my buys"), tooltip:

> A due buy only happens when someone presses its button. Whoever presses it can only buy what your plan says, into your own vault, within your price limit. The SaveEZ keeper also stops at its own fixed limit (by default 1% below the reference price, after the exchange fee). Nobody can ever move your money anywhere else.

Keeper status lines:

> On. Our bot runs each buy when it is due, so you do not have to. Switch it off to run buys yourself or with an executor you approve.

> Off. Your buys only run when you, or an executor you approve, press the button.

Executors: "For example your own automation. They can run your due buys, nothing else."

Unlimited approval warning (web/app/(app)/invest/page.tsx):

> Your wallet lets {BRAND.name}'s plan contract take an unlimited amount of your {CASH.symbol}.

Earn (web/app/(app)/invest/page.tsx), folded section "Earn interest on idle {CASH.symbol}", summary line "Variable, not guaranteed." and body:

> Lends idle vault {CASH.symbol} to the Steakhouse {CASH.symbol} vault, a Morpho vault on {NETWORK_NAME} run by an outside curator. Variable, not guaranteed. {BRAND.name} fee {feeLabel(EARN_FEE_BPS)} a year, taken only from the interest.

Note: on testnet the earn vault is SaveEZ's own `TestnetYieldVault` (src/mocks/TestnetMocks.sol; testnet record `yieldVaultAprBps: 400`), not the Steakhouse vault. The sentence above is not switched for testnet.

### 2.13 Markets

File: web/components/markets/market-table.tsx (under the table of all 205 tokens):

> Market data, not investment advice. Robinhood stock tokens may not be offered to US persons or in some other countries.

File: web/components/markets/buy-panel.tsx:

> Router fees only. SaveEZ charges nothing on one-time buys. Not investment advice.

File: web/components/markets/stock-detail.tsx: `SIP fee ${feeLabel(SIP_FEE_BPS)} of each recurring buy. You choose {asset.symbol} on the Invest page. Not investment advice.` and, after the slippage figures, "Not investment advice."

File: web/components/markets/format.ts:

> MARKET_CLOSED_NOTE: Stock price feeds pause on weekends and US holidays, so this is the last close. Nothing is broken.

> MARKET_DATA_NOTE (testnet): Mainnet prices, shown for comparison. On the test network you invest in test tokens (like tAAPL) with test money that has no value.

> BUY_OFF_NOTE (testnet): Buying at best price is off on the test network. To try investing, use Invest: it buys test tokens with test money. (mainnet): Buying at best price opens soon. Until then, buy from Invest.

File: web/app/api/markets/[ticker]/buy/route.ts, constant `ATTESTATION_REQUIRED` (returned when the request does not carry `attested: true`):

> Not confirmed: this request did not say the person confirmed they are not a US person and not in a restricted country. Ask them to confirm (the SaveEZ start page) before they sign.

### 2.14 Research report and Themes

File: web/lib/research/types.ts, constant `RESEARCH_DISCLAIMER` (component `Disclaimer` in web/components/research/bits.tsx, on every research page; the first sentence is highlighted):

> Research only, not financial advice. This is general research for every reader, not a recommendation for you. AI-written analysis is marked as such and every number shows its source and time. Past calls can be wrong and are all shown in the scorecard, nothing here is a promise of returns, and tokenized assets can lose value. Robinhood stock tokens are not offered to US persons or in restricted countries.

Constant `BETA_LABEL`:

> Beta: free preview while we prove the quality. Not yet a paid product.

Each researched asset gets a weekly "view" (constant `VIEW_LABEL`): "Accumulate", "Hold", "Reduce", "Avoid new buys", with a "conviction". Tooltips (web/components/research/bits.tsx, `VIEW_TIP`):

> accumulate: The research sees this as a place where regular buying fits this week. General research for every reader, not an instruction.
> hold: No change in the research view this week.
> reduce: The research leans against adding and sees more downside than upside this week. It is not an instruction to sell.
> avoid-new-buys: The research sees no case for new money this week. It never says to sell what anyone holds.

The weekly report has sections titled "Market conditions", "The assets", "This week's ideas", "What could we be wrong about?" and "Last week's scorecard" (web/components/research/weekly-report.tsx).

"Portfolio check" page (web/components/research/portfolio-page.tsx), lead:

> Facts about your holdings: allocation, overlap, concentration and loan health, with a link to the general view for each asset.

"Plans" page (web/components/research/plans-page.tsx), lead "The Monday report is a free beta preview for now. These plans are a proposal for later." Proposed plan features include "Investment ideas and last week's scorecard"; amounts are marked "Proposed amount, for the team to decide. Not charged." Payment is switched off in code (web/lib/research/access/pay.ts `RESEARCH_PAYMENTS_ON = false`; web/lib/research/access/prices.ts says the paywall "stays off until the quality bar ... has held and a legal check is done").

Themes page (web/app/(app)/themes/page.tsx), lead "Pick themes and a risk level. Get a split for your next buys." Risk level blurbs (web/lib/themes/policy.ts): "Most of the split stays as cash; less goes into stocks and funds.", "Mostly stocks and funds, a small slice for volatile names, and some cash.", "More in stocks and a bigger slice for volatile names. Expect bigger swings." Rules tooltip: `No stock or fund above 15%. No theme above 40%. Crypto-linked stocks at most ${...}. Cash cushion at least ${...}.` A "Rebalance with new money" card ("New money tops up what is below target. Nothing is sold.") can buy the underweight holdings or save the split as the person's every-payday plan. Note at the bottom:

> **Information, not investment advice.** Prices can fall. Robinhood stock and ETF tokens are not offered to US persons or in restricted countries, and carry no voting rights.

### 2.15 Gift boxes

File: web/components/gifts/gift-box.tsx, component `GiftNotices` ("The three notices every gift screen carries"):

> On {NETWORK_NAME}
> Only for people in eligible places outside the US
> Gifts may have tax rules where you live

Gifts page (web/app/(app)/gifts/page.tsx), lead `Send someone a box of stocks worth an amount of ${CASH.symbol}. They open it into their own vault.` Tooltips:

> Received: Gifts sent to this wallet. Opening buys the mix straight into your own vault, as free stock you can sell or withdraw.

> Sent: Until a gift is opened you can take it back. Unopened gifts come back to you on their own after they expire (the keeper refunds them daily on weekdays).

Send form (web/components/gifts/send-gift.tsx), tooltip `Your ${CASH.symbol} waits in the gift box contract until they open it. Then it buys the mix straight into their own vault. Until then you can take it back.` Box types: one stock, "my mix", "surprise" ("A random mix of 2 to 4 assets with random shares, picked now in your browser.") and "research":

> The mix is picked from the newest approved {BRAND.name} weekly research at the moment they open it, from the researched assets. They see the mix when they open it.
> Research ready (week of {weekOf}). General research, not advice.

Review rows: "Fee: Free. No {BRAND.name} fee. Network gas is paid in ETH." and "If not opened: Back to you after {days} days. You can take it back any time before then". Optional message: "Only you and the recipient can read it."

### 2.16 Payroll and business

Employer page (web/app/(app)/employer/page.tsx), lead:

> Fund a treasury only you control, add your team, and pay them in one step or on a schedule.

Treasury tooltip: "Pay, once or on a schedule, is paid only from here. Only this wallet can withdraw unused money, any time." Business profile: "A name, country and short description. Your team sees the name instead of a wallet address. No documents needed." Schedule notes: "Weekends: Skipped. The keeper pays on weekdays. A weekend payday is not paid later." (daily schedules), "Paid automatically within about 15 minutes of each payday, Monday to Friday (UTC). A payday that falls on a weekend is skipped, not paid later." (daily) and "... A payday that falls on a weekend is paid early on Monday." (weekly and longer). Missed paydays: `One payday paid out of your treasury. ${missed} earlier ${missed === 1 ? "payday was" : "paydays were"} skipped; pay any back pay as a one-off run.` History tooltip:

> Pay nobody claimed for 180 days can be taken back by this wallet from the Payroll contract. A button for it is not in the app yet.

Business form (web/components/business/business-form.tsx), when the business's country of registration is the US or a restricted country:

> People in {countryName(draft.country)} cannot invest a share of their pay on SaveEZ. You can still pay them in {CASH.symbol}.

Registration refusal (web/lib/business.ts, `countryProblem`), for Robinhood's prohibited countries:

> ${BRAND_NAME} is not available to businesses registered in ${countryLabel(c) ?? c}.

The code comment there says "The US and the restricted countries (Canada, UK, Switzerland) may register: payroll pays cash, and each team member's own attestation still decides whether they may invest a share."

Payday page for employees (web/app/(app)/pay/page.tsx), lead "Claim your pay. Investing part of it is optional." Tooltips: "The share of each payday your payday plan buys into your vault. Optional; you can turn it off at any time." and "Moves a due payday into Claim. If paydays were missed, one payday is paid and the schedule moves on to its next date; ask your employer about any back pay." Emergency-rule line: "Bought for your loan's collateral. Your other choices are skipped this time." Fee row (borrow page payday split): "Only when you claim with your every-payday plan, the same as its other buys. None on a one-time choice at claim."

### 2.17 Points and XP

File: web/lib/points/copy.ts:

> POINTS_NOTE: Points are a record of what you did on SaveEZ. No cash value, not a token and not a promise of one.

> POINTS_DISCLAIMER: Points are a record of what you did on SaveEZ. They have no cash value, are not a token and are not a promise of one. They can change or end at any time. They are not a reason to invest.

> TESTNET_POINTS_NOTE: This network uses test money, so these are test points. They do not carry over to mainnet.

> NEEDS_DATABASE: Points are worked out from the chain and kept in the SaveEZ account database, which is not connected here, so there is nothing to show yet.

Points page metadata (web/app/(app)/points/page.tsx): `Your weekly points on ${BRAND.name}: a record of what you did. No cash value, not a token and not a promise of one.` The page (web/components/points/points-view.tsx) shows `POINTS_DISCLAIMER` in a notice at the top, lead "A record of what you did on SaveEZ, week by week.", a "How points work" table and these bullets, quoted exactly as written in the code (the `{...}` parts are filled in when the page renders):

> Only actions that moved real money count, and only from {Number(MIN_USDG) / 1e6} {CASH.symbol} of money actually moved. Setting up or changing a plan, and moving stock around without any cash, earn nothing.
> Each kind of action counts up to {MAX_ACTIONS_PER_CATEGORY} times a week. The same asset counts once a day. The amount parts add at most {DOLLAR_CAP_PER_WEEK} a week.
> Bonus: {CONSISTENCY_PER_DAY} points for each UTC day with a counted action (up to {CONSISTENCY_MAX_DAYS} days), and {STREAK_PER_EPOCH} points for each week in a row with a recurring buy (up to {STREAK_PER_EPOCH * STREAK_MAX_EPOCHS}). The most one wallet can have in a week is {num(WEEKLY_CAP)}.
> Selling is a normal action and is never held back. It does not count when you sold the same asset within {BUY_THEN_SELL_WINDOW / 3600} hours of buying it. Loops net out: a loan repaid the same week counts once, a repayment of a loan taken in the last {BORROW_THEN_REPAY_WINDOW / 3600} hours counts for nothing, and cash taken back out of earning the same week does not count. A gift counts only once it is opened.
> Moves that only shuffle your own money do not count: gifts to yourself or that were taken back, paying yourself, withdrawals, collateral moves, plan changes and cancelled orders.
> Weeks run from Monday 00:00 UTC to the next Monday 00:00 UTC. Points are worked out from SaveEZ contract events on the chain, so anyone can check them.

Values of those constants in web/lib/points/rules.ts at the time of writing (the points code was still being changed when this pack was written, so check them again before review): MIN_USDG = 5 USDG, MAX_ACTIONS_PER_CATEGORY = 5, DOLLAR_CAP_PER_WEEK = 300, CONSISTENCY_PER_DAY = 10, CONSISTENCY_MAX_DAYS = 7, STREAK_PER_EPOCH = 10 with a maximum of 50, WEEKLY_CAP = 1,000, BUY_THEN_SELL_WINDOW and BORROW_THEN_REPAY_WINDOW = 24 hours. CASH.symbol is "USDG" on mainnet ("tUSDG" on testnet).

Leaderboard note:

> Public data: shortened wallet addresses only. A wallet is listed from {LEADERBOARD_MIN_POINTS} points a week. The track shows how a wallet used SaveEZ (an agent prepared at least {Math.round(AGENT_TRACK_SHARE * 100)}% of its actions, or not). It never changes points.

(At the time of writing LEADERBOARD_MIN_POINTS = 20 and the agent share is 50%.)

XP page /xp (web/app/xp/page.tsx, text from web/lib/game.ts `xpGuide`):

> XP rewards habits more than amounts: a $5 weekly plan earns the same streak XP as a $5,000 one. Only two badges depend on how much your vault is worth.

> XP, levels, streaks and badges are worked out from what is on the blockchain for your wallet, nothing else. Nothing is stored elsewhere, nothing can be bought, and the onboarding tour gives no XP.

Box headed "XP comes from real actions only":

> Nothing here can be bought, and reading this page gives no XP. Start a recurring plan and the XP for the plan{planBadge ? ` and the ${planBadge} badge` : ""} shows up once it is on chain.

(`planBadge` is "Autopilot".)

The /xp page has buttons "Start your first plan" and "Get started". It has no "no cash value" sentence. Badges (web/lib/game.ts `BADGES`): First stack (hold your first asset), Autopilot (start a recurring buy), On a roll (4 SIP buys in a row), Unstoppable (12 in a row), Mixed bag (hold 3 assets), Triple digits ("Vault worth $100"), Four figures ("Vault worth $1,000"), Generous (send or open a gift box), Lazy money ("Put idle USDG to work").

Guide page docs-site/src/pages/09-gamification.html (still calls XP "points"):

> Points reward the habit, not the size of your wallet. A $5 weekly plan earns the same as a $5,000 one. The points have no cash value and are never a reason to buy something.

### 2.18 Chat assistant

Opening text (web/components/chat/empty-state.tsx):

> Ask about your balances and loans, or let me prepare an action. You check and sign every one in your own wallet. General information, not financial advice.

Borrow risk card (web/components/chat/info-cards.tsx):

> Higher risk borrows more but sits closer to liquidation. Not financial advice.

Label under a research answer (web/lib/chat/summary.ts): `Approved SaveEZ weekly report, week of ${report.weekOf}. General research for every reader, not advice for this person.`

System prompt rules given to the AI model (web/lib/chat/agent.ts, constant `SYSTEM`; not shown to users, but they govern what the assistant says). Testnet addition:

> This is the test network: the assets are SaveEZ test tokens (tAAPL and others) and the cash is ${C}, all with no real value. Never call them real money or securities.

Selected rules, verbatim:

> 1. Never give personal financial advice. If asked what to buy, sell or do, call get_weekly_view with "all", share the general views, say it is general research and not advice for them, and explain the options. Never say what they personally should do.

> Never pick a price for them. Borrowing against an asset instead of selling is an option you may mention, not advice.

> 6. Keys, seed phrases and passwords: never ask for them; say SaveEZ never needs them.

> 8. For borrow, use the risk level the person chose (low, mid or high); if they did not choose, use mid and say so.

The prompt also describes the assistant's tools: it can "Prepare ONE action at a time" (buy, recurring_buy, cancel_plan, sell, limit_sell, cancel_order, withdraw, borrow, repay, lock, unlock, earn, stop_earning, gift, send) and says "An action tool only prepares a card; the person checks the exact amounts and signs in their own wallet. You never sign or send anything, and you cannot." The system prompt has no jurisdiction rule of its own; the country check is applied by the chat route (section 4.1). The model is Anthropic's, called from the server (web/lib/chat/model.ts); wallet addresses are replaced before text is sent to the model (web/lib/chat/agent.ts header).

### 2.19 Agent API (REST, MCP, A2A) and agent documents

File: web/lib/server/agent/jurisdiction.ts. `PROHIBITED` is the prohibited list with "the" removed; `TESTNET_RULE_NOTE` is empty on mainnet and on testnet reads: "This is the SaveEZ test network: its test tokens are not securities and have no real value, so the country check and the confirmation block nothing here. On mainnet: ".

> JURISDICTION_RULE: ${TESTNET_RULE_NOTE}Robinhood stock and ETF tokens may not be offered to US persons, are restricted in Canada, the UK and Switzerland, and are prohibited in ${PROHIBITED}. The buying and borrowing tools (prepare_buy, prepare_sip_plan, prepare_deposit, prepare_borrow, prepare_lock, prepare_rebalance) refuse requests from those countries (code "restricted_jurisdiction", HTTP 451 over REST). Exits are never refused for the country or the attestation: repaying (prepare_repay) and selling (prepare_sell, prepare_limit_sell, prepare_cancel_order). Read-only tools stay available.

> ATTESTATION_RULE: Before preparing or signing anything, the person must confirm in their own words that this is true for them: "${ATTESTATION_TEXT}" Then send `attested: true` with prepare_* to say they did. If they cannot confirm it, or say they are in a restricted country, stop: do not prepare transactions for them and never suggest a VPN or another way around the check.

> AGENT_IP_NOTE: SaveEZ's country check reads the address a request comes from, which for an agent is the agent's own server, not the person, so the person's own confirmation is the control that matters.

> ATTESTATION_REQUIRED: NOT CONFIRMED: this request did not include attested: true. Before the person signs anything, ask them to confirm in their own words: "${ATTESTATION_TEXT}" If they confirm, prepare again with attested: true. If they cannot, stop and tell them not to sign. ${AGENT_IP_NOTE}

Risk lines added to prepared answers: web/lib/server/agent/prepare.ts:

> Robinhood stock tokens carry issuer controls: the issuer can pause a token, block an address or burn tokens from any address, including tokens held in a SaveEZ vault.

web/lib/server/agent/sell.ts: "Robinhood stock tokens carry issuer controls: the issuer can pause a token, block an address or burn tokens from any address." and "Nothing here is investment advice."

Testnet note in every agent description (web/lib/server/agent/env.ts, `TESTNET_NOTE`):

> TEST NETWORK: ${NET_LABEL} runs SaveEZ test tokens (tAAPL, tNVDA and others) and ${CASH.symbol} (${CASH.name}). They have no real value and are not real money or securities. Free ${CASH.symbol} comes from its public faucet() and test ETH from Robinhood's testnet faucet. Market data tools still describe live ${MARKET_NET_LABEL} prices.

/llms.txt (generated by web/lib/server/agent/discovery.ts; web/app/llms.txt/route.ts serves it). Opening line:

> ${BRAND.tagline}. Recurring (SIP) and one-time buys of Robinhood stock and ETF tokens on ${NETWORK_INFO.name}, paid in ${CASH_SYMBOL}, into a vault only the user controls. The agent API returns UNSIGNED transactions; the user signs in their own wallet. ${BRAND.name} never signs, holds keys or broadcasts. ${BRAND.disclaimer}

Then a "Who may buy" section with `JURISDICTION_RULE` and `ATTESTATION_RULE`, and:

> Send `attested: true` with prepare_buy, prepare_sip_plan and prepare_deposit once the person has confirmed. Without it the steps are still built, but the answer carries `jurisdiction.attestationRequired`: do not let the person sign until they confirm. `attested: false` prepares nothing. Never set it on the person's behalf.

> The server checks the country of each transaction request too (an unknown country, Tor or a proxy code is refused), but that check can be wrong (VPNs, proxies) and, for an agent, it sees the agent's own server rather than the person, so the person's own confirmation is the control that matters. Exits are never blocked: withdraw, repay and selling (prepare_repay, prepare_sell, prepare_limit_sell and prepare_cancel_order need no attested flag).

Its "Safety rules" section includes: "Confirm the person may buy (see "Who may buy") before preparing anything. Never help a person in a restricted country, and never suggest a VPN.", "Show the person `summary`, `fees`, `risks` and every step, and get a clear yes before anything is signed.", "Never ask for a private key or seed phrase." and "Nothing here is investment advice." It also says: `Borrowing goes through existing Morpho markets and is limited to ${...}. The loan tools are prepare_borrow, prepare_repay, prepare_lock and prepare_rebalance; selling is prepare_sell, prepare_limit_sell and prepare_cancel_order.` and "Unsigned only. Prepared steps call only ${BRAND.name} contracts: the ${CASH_SYMBOL} token (exact-amount approvals), the SipRouter, the VaultFactory, the wallet's own vault (loans and locking go through it), the SellRouter and the stock token being sold." (section 8.0, item 12, fixed).

Agents page /agents (web/app/agents/page.tsx), lead and notice:

> Let Claude, Cursor, ChatGPT or your own agent check prices and prepare stock SIPs for you. It only gets unsigned transactions back. You read every step and sign in your own wallet.

> {BRAND.name} runs on {NETWORK_NAME} (chain id {NETWORK_INFO.chainId}) and every amount is in {CASH.symbol}. Robinhood stock tokens are not offered to US persons or in restricted countries. Before buying, you confirm: "{ATTESTATION_TEXT}" Agents must not help anyone who cannot confirm it.

Safety items: "Unsigned only: ${BRAND.name} never signs, holds keys or sends anything. Your agent gets transactions back, nothing more.", "Fixed targets: Steps only ever call SaveEZ contracts, the ${CASH.symbol} token and your own vault. An agent cannot add a recipient, a contract or calldata.", "Capped and exact: At most ${MAX_CASH} ${CASH.symbol} per request. Approvals are for the exact amount, never unlimited." The page also says "No sign-up and no API key."

docs/AGENTS-API.md, section "Who may buy (jurisdiction guard)", repeats the rules above and states: "Robinhood stock tokens are Reg S debt securities: they may not be offered to US persons (including US territories), offers are restricted in Canada, the UK and Switzerland, and Robinhood prohibits Cuba, Belarus, Iran, North Korea, Russia, Syria, Ukraine, South Sudan, Sudan, Myanmar and Venezuela". It describes `attested: true`, `attested: false` (nothing prepared, code `refused`) and the omitted case (steps built, marked "NOT CONFIRMED").

### 2.20 Network and launch banners

File: web/components/shell.tsx. On testnet every page shows `Test network. {sentence(MONEY_WORDS)}. You are on {NETWORK_NAME}.` and a chip with `TESTNET_LABEL`. Before the contracts are live on the selected network (component `LaunchBanner`):

> {BRAND.name} on {NETWORK_NAME} is launching soon. Look around; buying opens when the contracts go live.

### 2.21 Other risk lines in chat cards, the chat "explain" topics and agent answers

Chat borrow card (web/lib/chat/buildCalls.ts): "Each stock is its own loan at Morpho. If one stock falls a lot, only that loan can be liquidated." and:

> If prices fall far enough, part of the collateral can be sold to repay the loan (about ${cost.join(" or ")} of the collateral taken). Not investment advice.

Chat earn card note: "Interest comes from an outside lending vault, so it is variable and not guaranteed. You can take it back any time."

Chat `explain` topics (web/lib/chat/tools.ts), selected lines:

> 2. Borrowing: ${fee(BORROW_FEE_BPS)} a year on the amount you owe, built up by the second and paid when you repay, before the loan. You receive the full amount you borrow. If a loan is liquidated, the unpaid fee is dropped.

> Risk levels: low borrows up to 30% of the liquidation limit (survives about a 70% price fall), mid up to 50%, high up to 65%. Your vault's own safety cap is 50% unless you raise it.

> Sell now sells at the market price, with a guaranteed minimum: the reference price minus the pool fee minus a 1% price limit. The ${C} goes to your own vault or wallet, nothing else.

> Interest is variable and not guaranteed. ${fee(EARN_FEE_BPS)} a year SaveEZ fee, taken only out of the interest, never from what you put in.

Agent answers (web/lib/server/agent/prepare.ts), deposit (earn): "Interest is variable and not guaranteed." and, on mainnet, `${CASH_SYMBOL} is issued by Paxos; its token contract has admin, pause and supply controls.` Borrow:

> If a loan is liquidated, part of that stock's collateral is sold to repay it, at a loss of roughly 7% to 11% of the collateral taken, depending on the market.

Agent market-data pages (web/lib/server/agent/markdown.ts) and skills text (web/lib/server/agent/skills.ts): "Stock prices hold still while the US market is closed. Prices are recent, not a guarantee. Nothing here is investment advice."

Instruction to the research AI model (web/lib/research/engine/prompts.ts; not shown to users, it governs the report's wording):

> 6. Never write "will reach", "will rise", "will likely rise", "likely to rise", "guaranteed", "can't lose", "you should", "buy now", "we recommend" or anything that promises an outcome or tells a person what to do.

Dashboard loan tile (web/app/(app)/dashboard/page.tsx), tooltip: "How safe your loan is. Healthy above 1.25. At 1.00, part of your collateral can be sold to repay the loan." (with several loans: "Each loan is backed only by its own stock, so the riskiest loan is shown. Healthy above 1.25. At 1.00, part of that stock can be sold to repay that loan.")

Link preview image (web/app/opengraph-image.tsx): "Recurring buys of Robinhood stock tokens, in a vault only you control."

### 2.22 The guide (/docs) pages: selected claims

The guide is built from docs-site/src/pages and linked from the landing page and the app. HTML tags removed; text otherwise exact.

docs-site/src/pages/15-security.html:

> Who controls what, how the contracts and the app protect you, and what can still go wrong on Robinhood Chain. On mainnet nothing in SaveEZ is mocked: every token, feed, pool and market it uses is real. The test network uses SaveEZ's own test tokens, feeds, exchange and earn vault instead, with money that has no value. Read this before you put money in.

> The contracts are live on Robinhood Chain mainnet (since 3 December 2026) and have not been independently audited. A test version runs on Robinhood Chain testnet with test money. The checks so far are the team's own review and tests. Only put in money you can afford to lose.

> SaveEZ cannot move your money, but the token issuers can act on it. Robinhood and Paxos powers apply to every holder of their tokens, SaveEZ vaults included. SaveEZ can neither see them coming nor stop them.

docs-site/src/pages/14-fees.html:

> Three small fees, 0.2% at most, each fixed in the contracts when they were deployed. Nobody can change them later, and none is ever taken from the salary you keep, from the cash or stock sitting in your vault, or from your collateral. The recurring buy fee is taken from the part of a payday you chose to invest.

docs-site/src/pages/07-payday.html:

> Just this time (free) or as a plan for every payday (the recurring fee of 0.15% applies to the invested part only; salary paid out is never charged).

> Unclaimed pay. An employer can take back a salary that was never claimed, but only 180 days after that payday. It returns to the treasury.

> Nothing is locked in advance. Future paydays are not guaranteed. If the treasury is short, a due payday waits.

docs-site/src/pages/08-borrow.html:

> Think of a pawn shop that never sells your things while you keep up. You hand over some stock as a guarantee, you get cash, and the stock is still yours. When you pay the cash back, you take the stock home.

> SaveEZ does not lend money itself and runs no lending pool. Your vault borrows directly from a Morpho market.

docs-site/src/pages/06-vault.html:

> Every person gets their own vault contract. Anyone can put value in; only you decide what leaves it. There is no admin, no mixing with anyone else's money and no upgrade switch. If you switch on selling or leave the keeper on, those can act for you, only within the limits you set.

docs-site/src/pages/22-faq.html:

> No contract has an admin or owner function that can move money out of your vault. Only your wallet can withdraw, borrow or unlock. The servers hold no key that can move user funds. The contracts have not been independently audited yet, so this is the team's own claim, backed by tests.

> Will I be forced to repay? No. There is no repayment schedule. The only risk is liquidation if your loan's health falls below 1.00, which the Borrow and Risk pages show before you sign.

> Is the research investment advice? No. It is general research for every reader, with sources for every number and a scorecard that keeps wrong calls. It does not give advice for one person: each asset gets a general view (Accumulate, Hold, Reduce or Avoid new buys) and the report has example ideas, but nothing is tailored to you. See Research.

Note: the testnet uses SaveEZ's own test tokens, feeds, exchange and earn vault (src/mocks/TestnetMocks.sol), while the security page now says nothing is mocked on mainnet and describes the test network (item 18, fixed). The guide's statement that the contracts are not independently audited does not appear in the app or on the landing page.

---

## 3. The country lists

Exactly as in web/lib/jurisdiction.ts. Names are the strings in the code's `NAMES` table.

**United States and its territories** (`US_COUNTRIES`, status "us"; code comment: "Reg S 'United States'"):

| Code | Name in code |
|---|---|
| US | the United States |
| PR | Puerto Rico |
| GU | Guam |
| VI | the US Virgin Islands |
| AS | American Samoa |
| MP | the Northern Mariana Islands |
| UM | the US Minor Outlying Islands |

**Restricted** (`RESTRICTED_COUNTRIES`, status "restricted"; code comment: "Offers restricted by the issuer's prospectus"):

| Code | Name in code |
|---|---|
| CA | Canada |
| GB | the United Kingdom |
| CH | Switzerland |

**Prohibited** (`PROHIBITED_COUNTRIES`, status "prohibited"; code comment: "Robinhood's Prohibited Investor jurisdictions"):

| Code | Name in code |
|---|---|
| CU | Cuba |
| BY | Belarus |
| IR | Iran |
| KP | North Korea |
| RU | Russia |
| SY | Syria |
| UA | Ukraine |
| SS | South Sudan |
| SD | Sudan |
| MM | Myanmar |
| VE | Venezuela |

All three groups are treated the same way by SaveEZ: no new buys, plans, loans, earning or gifts (function `isBlockedStatus`). The only place the groups differ is business registration: a business registered in a prohibited country cannot register; a business in the US or a restricted country can register and pay cash (web/lib/business.ts, `countryProblem`).

**Treated as "unknown country"** (`PSEUDO_COUNTRY_CODES`): T1 (Cloudflare's Tor exit code), XX, A1, A2, O1, EU, AP, AA, ZZ, QM to QZ, and XA to XZ except XK (Kosovo). In production an unknown country is refused unless the operator sets `GEO_ALLOW_UNKNOWN=1`.

Source cited in the code: docs/ROBINHOOD-CHAIN.md and https://docs.robinhood.com/rhj/restricted-jurisdictions, "checked 2026-11-29". Ukraine is listed as a whole country; the code has no notion of regions.

---

## 4. How the country check and the attestation work

### 4.1 The IP country check (server)

Files: web/lib/server/geo.ts (`geoCheck`, `geoGuard`, `geoBlockedResponse`), web/lib/server/edge-config.ts (`edgeConfigProblem`), web/lib/jurisdiction.ts.

Where the country comes from:

- On Vercel (`VERCEL=1`): the `x-vercel-ip-country` header, set by Vercel's edge from the visitor's IP address.
- Anywhere else: only the header named in `GEO_COUNTRY_HEADER` (for example `cf-ipcountry` behind Cloudflare). The code comment says it must be a header the proxy overwrites, because "Without a trusted proxy a visitor can send the header themselves, so it is not read by default."
- Under `next dev` only: `GEO_TEST_COUNTRY` pretends the visitor is in a given country.

Decision, in order (function `geoCheck`):

1. On testnet (`JURISDICTION_ENFORCED` false) nothing is blocked; the country is still read for information.
2. Production off Vercel without both `GEO_COUNTRY_HEADER` and `TRUSTED_IP_HEADER`: every transaction-preparing route refuses with HTTP 503, code `geo_not_configured` (`EDGE_CONFIG_MESSAGE`). `GEO_ALLOW_UNKNOWN` does not lift this.
3. Country on any of the three lists: refused, HTTP 451, code `restricted_jurisdiction`, message `blockedMessage(country)`.
4. Country unknown (no header, Tor, pseudo or reserved code): in production refused (HTTP 451, `UNKNOWN_COUNTRY_MESSAGE`) unless `GEO_ALLOW_UNKNOWN=1`; in development allowed unless `GEO_BLOCK_UNKNOWN=1`.
5. Otherwise allowed.

Routes that call the check:

| Route | What it guards |
|---|---|
| web/app/api/markets/[ticker]/buy/route.ts | Markets "buy at best price" (switched off until `NEXT_PUBLIC_MARKETS_BUY=1`) |
| web/app/api/agent/[tool]/route.ts | Every non-read-only agent tool over REST, except the exit tools |
| web/app/mcp/route.ts, web/app/a2a/route.ts | The same agent tools over MCP and A2A |
| web/app/api/chat/route.ts | Chat turns that would return a transaction card, except exit actions; read-only questions are answered for everyone |
| web/app/api/gifts/research/route.ts | The research mix used to open a "research" gift box |
| web/app/api/research/access/pay/route.ts | Research payments (switched off in code) |
| web/app/api/geo/route.ts | Answers the browser's question "is this visitor blocked?" (used by the notice and the send-time gate below) |

Agent exit tools that the check never refuses (web/lib/server/agent/tools.ts, `EXIT_TOOLS`): `prepare_sell`, `prepare_limit_sell`, `prepare_cancel_order`, `prepare_repay`. Chat exit actions (web/lib/chat/intent.ts, `EXIT_ACTIONS`): withdraw, repay, unlock, stop_earning, cancel_plan, sell, limit_sell, cancel_order.

Limits stated in the code (web/lib/server/geo.ts header): "this is an IP check. A VPN, proxy or Tor exit in another country gets past it, and an IP database can be wrong. For agents the address is the agent's own server, not the person, so for them the self-attestation ... is the control that matters. It is one safeguard next to the self-attestation on /start and the terms, not proof of where a person lives. It never blocks exits: withdraw, repay and sell routes must not call it." (The "terms" referred to do not exist yet; see section 8.12.)

Other facts relevant to coverage:

- Ordinary in-app buys, plans, loans and gifts do not go through a SaveEZ server route at all: the browser builds the transaction and the person's wallet sends it straight to the blockchain. For these, the control is the browser gate in 4.3, which asks /api/geo.
- The smart contracts are permissionless: anyone can call them directly, without the website, and the contracts do not check country or attestation.
- The marketing pages, Markets (prices of all 205 Robinhood tokens), research and docs are shown to every visitor, including blocked countries. There is no site-wide block (web/proxy.ts does not read the country).
- Chat slash commands (for example /buy) build their card in the browser without calling the chat route (web/app/api/chat/route.ts header); they rely on the browser gate.
- The keeper keeps running recurring buys of plans that were set up while the person was eligible; neither the keeper nor web/app/api/keeper/register/route.ts checks country or attestation.

### 4.2 The self-attestation (browser, per wallet)

Files: web/app/start/page.tsx, web/lib/attestation.ts, web/lib/jurisdiction.ts.

- What the person confirms: the checkbox on /start step "Where you live", with the exact `ATTESTATION_TEXT` (section 2.4). It covers US person status, residence, and residence or citizenship of every listed country.
- Required for every account type (Personal, business owner, team member) on every network, including testnet; the role step cannot be saved without it (web/app/start/page.tsx header comment and `canChoose`).
- Where it is stored: only in the person's browser (`localStorage`), under a key per wallet address (`saveez:jurisdiction-attest:<address>`), as `{ v: ATTESTATION_VERSION, at: <time> }`. A new wording version asks again. Another browser or device asks again. No storage available means "not attested" (fails closed). Nothing is stored on the server; the account database has no attestation column.
- What it is, in the code's words: "It is a self-declaration kept on the person's device, not proof" (web/lib/attestation.ts).

### 4.3 The send-time gate (browser)

File: web/lib/tx-eligibility.ts (`checkTxEligibility`, `EXIT_RULES`), used by web/lib/useTx.ts and the Markets steps through web/lib/useTxEligibility.ts, "right before the wallet opens".

Each transaction is classified by its function, not by the page it came from:

- **Exit** (never blocked by the attestation or the country): withdraw to the person's own wallet, stop earning to own wallet, repay, unlock collateral, cancel a plan, switch the keeper or an executor off, sell now, place a limit sell order, fill one, cancel or expire orders, switch selling on (deployed SellRouter only) or off for the vault, lower or remove an approval, claim salary with no investment lines, turn off the every-payday plan or the emergency rule, pause a payroll schedule, take back unallocated treasury cash, reclaim unclaimed pay, decline, revoke or refund a gift.
- **Neutral** (never blocked): paying out fees already owed, releasing an already funded payroll schedule (`runSchedule`), the testnet faucet.
- **Entry** (needs the attestation for the connected wallet and a non-blocked /api/geo answer): buys, plans, approvals for them, deposits, earning, locking collateral, borrowing, gifts sent or opened, sends to someone else, employer funding, creating paydays and schedules, claiming salary with investment lines. Anything unknown counts as an entry.

Failure behaviour: if /api/geo cannot be reached, an entry is refused ("country-unknown"); exits go through. The on-page notice (`GeoNotice`) shows nothing while the country answer is loading or failed; the gate still refuses entries.

### 4.4 Exits are never blocked by these checks

Citations:

- web/lib/server/geo.ts header: "It never blocks exits: withdraw, repay and sell routes must not call it." and `geoGuard` doc: "Do NOT use on exits (withdraw, repay, sell) or on read-only public pages."
- web/lib/tx-eligibility.ts header: exits are "Never blocked, whatever the attestation or the country says (CLAUDE.md, Safety rules: 'never block exits')."
- web/lib/server/agent/tools.ts `EXIT_TOOLS` and web/lib/server/agent/jurisdiction.ts `JURISDICTION_RULE`: "Exits are never refused for the country or the attestation: repaying (prepare_repay) and selling (prepare_sell, prepare_limit_sell, prepare_cancel_order)."
- web/lib/chat/intent.ts `EXIT_ACTIONS` and `geoBlocksAction`.
- web/app/start/page.tsx: the "Ways out" box links to sell, repay or withdraw and claim pay as cash "even before you finish setting up."

Qualifications (facts, not jurisdiction rules): sales stop while a token's price feed is stale (over 26 hours, for example around long weekends) or flagged `oraclePaused()` by Robinhood (src/SellRouter.sol header); withdrawing a token stops while the issuer has paused transfers (web/app/(app)/risk/page.tsx); collateral cannot be withdrawn while a loan against it is open; and some actions that look like exits count as entries (a withdrawal to someone else's address, a salary claim that uses a saved investment plan). Selling being an "exit" is a team decision recorded in the code ("Selling (decision by the lead)", web/lib/tx-eligibility.ts), see question 8.1.

### 4.5 Enforcement only on mainnet builds

web/lib/network.ts: `export const JURISDICTION_ENFORCED = !IS_TESTNET;` with the comment: "On testnet the tokens are SaveEZ's own test tokens with no value, not securities, so the code stays in place but blocks nothing. Derived from the network only: there is no separate switch, and it is true unless the build is positively the testnet." The same flag switches off `geoCheck` (web/lib/server/geo.ts), `checkTxEligibility` (web/lib/tx-eligibility.ts), `GeoNotice` and `EligibilityNotice`, and the agent `attestationRequired` flag (web/lib/server/agent/jurisdiction.ts `jurisdictionBlock`). On testnet the /start attestation is still asked.

### 4.6 The agent `attested` flag

Files: web/lib/server/agent/jurisdiction.ts, docs/AGENTS-API.md.

- `attested: true`: the calling agent states that the person confirmed `ATTESTATION_TEXT` in their own words. The answer's `jurisdiction` block says `attested: true`.
- Omitted: the transaction steps are still built, but the answer carries `jurisdiction.attestationRequired` ("NOT CONFIRMED ...") and tells the agent not to let the person sign.
- `attested: false`: nothing is prepared (code `refused`).
- It is the caller's statement, not proof. SaveEZ cannot verify it; the agent API has no sign-up or API key.
- The Markets buy route takes the same optional `attested: true`; the SaveEZ app sends it only after `hasAttested()` for the connected wallet (docs/AGENTS-API.md).

### 4.7 Safeguards, not proof

The code and docs describe both controls as safeguards. docs/SECURITY-CHECKLIST.md item F: "Limits: a VPN gets past the IP check, `attested` is the caller's own statement and agents still get steps marked 'not confirmed' without it, the attestation lives in the browser, the contracts are permissionless." docs/LAUNCH.md: "The app's self-attestation and IP country check are safeguards, not proof: a VPN gets past them and anyone can call the contracts directly." A search of the web app found no identity check (KYC) anywhere in the product.

---

## 5. What is and is not custodial, and what data is stored

### 5.1 The personal vault (src/EmployeeVault.sol, src/VaultFactory.sol)

- One vault contract per wallet, created by `VaultFactory.createVault`. The factory "has no owner and nothing can be changed afterwards"; the list of supported assets and lending markets is fixed at deployment.
- The vault's `owner` is the person's wallet, set once by the factory. Contract header: "Only the employee (owner) can borrow, withdraw collateral or take anything out. There is no admin, no upgrade path and no pooled money. Anyone may put value IN (deposit stock, repay debt), nobody but the owner can take value OUT, with one owner-controlled exception for selling".
- Owner-only functions: `withdraw` (to any address the owner names), `addCollateral`, `borrow`, `removeCollateral`, `earn`, `stopEarning`, `setSellRouter`, `setBorrowCapBps`.
- Anyone: `depositStock`, `depositStockAsCollateral` (adds the caller's own tokens), repaying debt.
- Selling exception: `releaseForSale` can be called only by a sell router the owner switched on with `setSellRouter(router, true)`. It releases only free stock (never loan collateral, never USDG, never the earning position). The app only ever passes the deployed SellRouter (web/lib/sell.ts). This is a standing permission until switched off (section 2.11).
- Fee recipient: `claimFees(token)` lets only the fixed fee recipient collect fees that could not be sent at the time and were kept aside in the vault; it cannot touch the owner's balance (`idleOf` excludes them).
- Third parties who can affect what is in a vault: a liquidator on Morpho (when a loan becomes unhealthy, collateral is seized under Morpho's rules); Robinhood as token issuer (can block an address, pause tokens, burn tokens from any address, and upgrade the tokens: docs/SECURITY-CHECKLIST.md item L); Paxos as USDG issuer (can freeze, pause, change the contract: item M).

### 5.2 Recurring buys and the keeper (src/SipRouter.sol)

- A recurring plan pulls a fixed USDG amount from the person's wallet (not the vault) under a token approval the person gave, buys the token through one fixed Uniswap v3 pool, and deposits it into the person's vault. The app asks for an approval equal to what the plans still need.
- Who can run a due buy: the person, the SaveEZ keeper fixed at deployment (on by default; the person can switch it off with `setKeeperAllowed(false)`), or an executor the person approved. A trigger can only do what the plan says (that amount, that token, into that person's vault, within the price limit checked against a fresh Chainlink price by PriceGuard).
- When the keeper runs a buy, the allowed distance from the oracle price is also capped by `keeperMaxSlippageBps` (testnet value 100 bps, set at deployment; CLAUDE.md gives the allowed deploy setting as 25 to 300, default 100). A leaked keeper key could cost each person with the keeper on up to that cap plus the pool fee per due buy (docs/SECURITY-CHECKLIST.md item H).
- The keeper key is held by SaveEZ (server environment), pays gas only and holds no user funds (web/lib/server/keeper.ts).
- The keeper also: fills limit sell orders (same cap), pays due payroll schedules (`runSchedule`, open to anyone), refunds expired gift boxes (`refundExpired`, open to anyone), closes expired orders.
- Plans end by themselves after their number of buys. Missed buys are skipped, not caught up.

### 5.3 Selling (src/SellRouter.sol)

"No owner, no settings, no fee, no upgrade. It never holds anyone's tokens or USDC between transactions." Proceeds go only to the person's vault or wallet; there is no address parameter. Each sale needs a fresh, not paused oracle price and gets at least the larger of the person's limit and the oracle value minus pool fee minus slippage (at most 10%). Limit orders: all or nothing, up to 365 days, at most 50 open.

### 5.4 Payroll (src/Payroll.sol)

- One contract holds the USDG of every employer that uses it, with a balance recorded per employer (`employerBalance`). Contract header: "No owner and no admin."
- Employer: `deposit` funds their balance; `withdrawUnallocated` takes back any amount not yet assigned to a payday, any time; `createRun` / `depositAndCreateRun` assigns salaries; `createSchedule` sets up recurring paydays (anyone may then call `runSchedule` to pay a due payday from that employer's balance; missed paydays are skipped, "Back pay, if owed, is a separate one-off run"); `setScheduleActive` pauses or resumes; `reclaim(runId, employee)` takes back a salary that stayed unclaimed for 180 days (`RECLAIM_DELAY = 180 days`).
- Employee: salary assigned to an employee "can only be claimed by that employee". The employee claims to any wallet (`recipient`). Before claiming, the employee may send a share into tokens in their own vault: with a saved every-payday plan (`setSipPlan`, `setSipPlanMany`, SIP fee charged on that share) or a one-time choice at claim (`claimWithSip`, free). Salary sits in the Payroll contract until the employee claims it.
- Emergency rule (opt-in, `setEmergencyRule`): when a loan's health falls below the person's threshold, a share of the next salary buys collateral for that loan.
- The /start page tells owners: "Funds sit in the payroll contract and only this wallet can withdraw them." The employer page says "Fund a treasury only you control".

### 5.5 Gift boxes (src/GiftBox.sol)

"No owner, no admin, no pause, no upgrade, no fee and no rescue. Refunds only ever go to the sender." The box holds the sender's USDG (one contract for all boxes) until the recipient opens it; opening buys the mix into the recipient's vault. The sender can revoke before opening; the recipient can decline; after expiry anyone (in practice the keeper) can refund it to the sender. "Research" boxes take their mix from SaveEZ's latest approved research at opening; the contract "cannot check the research itself."

### 5.6 Third-party components

| Component | Who runs it | Role |
|---|---|---|
| USDG (`0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168`) | Paxos ("Global Dollar") | Cash token. Upgradeable, with pause, freeze and supply roles (web/lib/network.ts `MAINNET_CASH`). PriceGuard values it at exactly 1 USD. |
| Stock and ETF tokens | Robinhood Assets (Jersey) Limited, per the code's description: "Reg S debt securities" | The assets bought. Issuer can block, pause, burn and upgrade. Only Authorised Participants can mint or redeem (docs/ROBINHOOD-CHAIN.md). |
| Morpho Blue markets | Morpho (third party) | Lending markets for the 5 borrowable tokens. SaveEZ connects through `MorphoLendingAdapter`; liquidation is under Morpho's rules. |
| Steakhouse USDG vault (ERC-4626) | Outside curator, on Morpho | Earn. On testnet a SaveEZ test vault is used instead. |
| Uniswap v3 pools | Uniswap (third party) | One fixed pool per token for recurring and payroll buys and sales. |
| Chainlink price feeds | Chainlink | Reference prices for every guarded buy and sale. No sequencer uptime feed exists on Robinhood Chain. |
| KyberSwap, Velora | Third parties | Routes for Markets one-time buys (switched off). |
| HoodScan | Third party | Market data for the Markets page. |
| Anthropic | Third party | AI model for the chat assistant and the research report. |
| Vercel, Supabase, Upstash Redis | Third parties | Hosting (and the IP country header), account database, analytics counters and rate limits. |
| TradingView | Third party | Price chart widget (web/components/tradingview.tsx, used by web/components/price-chart.tsx). |

### 5.7 Data stored by SaveEZ

Account database (supabase/schema.sql; row level security on, no public policies, only the server reads or writes; the file header says "No money and no keys"):

| Table | Personal data held |
|---|---|
| profiles | wallet address, optional username, SaveEZ ID ("EZ-" plus 8 characters), account type (individual or business), created time |
| sign_in_nonces | single-use sign-in codes (no personal data) |
| employees | employer wallet, employee wallet, the name and role the employer typed, salary per payday, invitation status |
| attendance | employee wallet, day and check-in time (the employer sees check-ins only after the employee accepts the invitation) |
| businesses | owner wallet, business name, description, website, industry, team size, pay rhythm, country of registration |
| rate_limits | keyed hash of the visitor's IP address per route and time window ("the address itself is never stored") |
| keeper_state, recurring_plans | wallet and token address of plans the keeper should run |
| research_portfolios | holdings a person typed in by hand, per wallet |
| research_entitlements, research_payments | research plan and payment records per wallet (payments switched off) |
| research_runs, research_notes, research_weekly, research_scores and related | the research engine's output (no personal data) |
| gifts | gift id, sender and recipient wallets, and the optional message (up to 140 characters) |
| points_epochs, points_scores | per wallet and week: points, person or agent track, breakdown, a "flagged" marker that hides a wallet's week from leaderboards (the schema comment says it is set by a human; uncommitted work in the tree adds automatic cluster detection that sets it, see section 7) |
| agent_prepares | wallet, surface (mcp, rest, a2a, chat), tool name, target contract and a hash of the transaction data; pruned after 30 days |

Not stored on the server: the attestation, an individual's country, email, legal name (other than names an employer types for team members), identity documents, private keys.

Elsewhere:

- Analytics (web/lib/server/analytics, docs/ADMIN.md) in Upstash Redis: visitors as a keyed hash of IP and user agent that changes every day, wallets as a keyed hash; "no IP address, no wallet address, no human user agent" in the clear.
- In the person's browser: the attestation, chat history (per wallet, web/components/chat/chat-dock.tsx), and, without the database, business and team details.
- Chat messages are sent to Anthropic for each turn, with wallet addresses replaced (web/lib/chat/agent.ts); a daily spending budget is kept per wallet and visitor as keyed hashes (web/app/api/chat/route.ts).
- On the public blockchain: every transaction, amount and wallet address, permanently. The points leaderboard shows shortened wallet addresses publicly.

There is no privacy policy (section 8.12).

---

## 6. Fees

| Fee | Rate (testnet deployment) | Charged on | Cap in code | Can it change? | Source |
|---|---|---|---|---|---|
| SIP fee, recurring buys | 15 bps (0.15%) of each recurring buy | The USDG a recurring plan puts into a token | `MAX_SIP_FEE_BPS = 20` | No: `immutable sipFeeBps`, set in the constructor | src/SipRouter.sol (`_buy` with `chargeFee` true only from `executePlan`) |
| One-time buys | Free | (none) | | | src/SipRouter.sol `invest` calls `_buy(..., false)` |
| SIP fee, payroll every-payday plan | 15 bps of the share invested | The share of salary the saved every-payday plan invests | `MAX_SIP_FEE_BPS = 20` | No: `immutable` | src/Payroll.sol `executeSip` (`chargeFee`) |
| One-time share at claim | Free | (none) | | | src/Payroll.sol `claimWithSip` |
| Borrow fee | 10 bps a year | The outstanding loan, built up over time, paid on repayment | `MAX_FEE_BPS = 20` | No: `immutable borrowFeeBps` | src/VaultFactory.sol, src/EmployeeVault.sol `_accrueBorrowFee`, `borrowFeeOf` |
| Earn fee | 10 bps a year | Accrued on the amount earning, but taken only out of interest ("never more than the balance above what was put in"; any part the interest cannot cover is forgiven) | `MAX_FEE_BPS = 20` | No: `immutable earnFeeBps` | src/VaultFactory.sol, src/EmployeeVault.sol `_accrueEarnFee`, `stopEarning` |
| Salary paid out | None | | | | src/Payroll.sol header: "never on salary paid out and never on vault funds" |
| Selling | None | | | | src/SellRouter.sol header: "no fee" |
| Gift boxes | None | | | | src/GiftBox.sol header: "no fee" |
| Payroll runs | None | | | | src/Payroll.sol |
| Markets one-time buys | No SaveEZ fee; router fees of the third-party route | | | | web/components/markets/buy-panel.tsx |

Other money flows: Morpho interest on loans goes to Morpho lenders; earn interest comes from the third-party vault; network gas is paid in ETH by whoever sends a transaction. A fee transfer that fails never blocks the user's action; the fee is kept aside for the fixed fee recipient to collect (src/libraries/FeePush.sol). The fee recipient wallet "has no power over any vault" (src/VaultFactory.sol). The mainnet deploy settings take `SIP_FEE_BPS`, `BORROW_FEE_BPS` and `EARN_FEE_BPS` from the deployer's settings (CLAUDE.md, "Commands").

A separate, switched-off revenue line exists: paid research plans (weekly report or monthly plan, paid in USDG to a research treasury). `RESEARCH_PAYMENTS_ON = false` in web/lib/research/access/pay.ts; amounts are placeholders (web/lib/research/access/prices.ts).

---

## 7. Points, XP, streaks and badges

Two separate systems.

**Weekly points** (docs/POINTS-PROGRAM.md, web/lib/points, web/lib/server/points, /points page; status per the document's header at the time of writing: "built (rules version 3) and live on testnet"; not running on mainnet, `POINTS_GENESIS.robinhood = null`):

- What earns points (web/lib/points/rules.ts `CATEGORY_RULES`), base points per action and whether an amount-based part is added:

| Action | Base | Amount part |
|---|---|---|
| Recurring buy ran | 20 | full |
| One-time buy (in the app, not Markets) | 10 | full |
| Sold at market | 8 | half |
| Limit order filled | 8 | half |
| Payday share invested | 15 | full |
| Payroll run (business paid its team) | 15 | half |
| Borrowed (once a week, not if repaid the same week) | 10 | none |
| Repaid (loan open at least a day, once a week) | 10 | none |
| Started earning (once a week) | 5 | none |
| Gift sent and opened by someone else | 10 | none |
| Gift opened | 5 | none |

- Amount part: `floor(12 * log2(1 + usd / 10))`, capped at 300 points a week. Minimum 5 USDG moved per action. Each category counts at most 5 times a week; same token same day counts once. Bonuses: 10 per active day (up to 7), 10 per consecutive week with a recurring buy (up to 50). Hard cap 1,000 points a week. Leaderboard floor 20.
- Redeemable? No. No claim step, no transfer, no token. Copy: "No cash value, not a token and not a promise of one." and "They can change or end at any time. They are not a reason to invest." (web/lib/points/copy.ts).
- Leaderboards: public, top wallets by week and all-time, "People" and "Agents" tabs, shortened addresses only; a flagged wallet is left off. At the time of writing, uncommitted work in the tree (web/lib/points/rules.ts `RULES_VERSION = 3`, web/lib/points/cluster.ts) adds automatic detection of suspected wallet clusters that sets the flag for human review; the page then says: "Some of your weeks are under review. This is a routine check and not a finding." and "Some wallets are left off this list while they are checked."
- Agent track: a wallet is on the agent track when at least half its counted actions were prepared by the agent API (matched by comparing a hash of the transaction's calldata with an agent API prepare for the same wallet in the previous 24 hours). It "never changes points".
- Testnet points "do not carry over to mainnet".
- The points design document itself notes (section 2.10): "A weekly program that rewards trading activity in securities tokens can read as an inducement in some places. Keep the copy habit-based, keep the dollar part capped, do not advertise points on marketing pages that are shown to restricted countries, and ask the legal reviewer ... to approve the copy and the 'no promise of a token' line." Points are in the app's main navigation ("Points" under Explore, web/components/shell.tsx) and one row on the Portfolio page; the landing page does not mention points, but its FAQ mentions "streaks and badges".

**XP, levels, streaks and badges** (web/lib/game.ts, /xp page, progress card on the Portfolio page, docs-site/src/pages/09-gamification.html):

- Worked out only from one wallet's current on-chain state; no database. XP per asset held, per active plan, per recurring buy run, per buy in the current streak, and per badge (`XP_RULES`). Levels start at `50 x n x (n - 1)` XP with titles from Starter to Legend; no top level.
- Streak: the number of buys of the person's best plan while it stays on schedule.
- Badges: listed in section 2.17. Two badges ("Triple digits", vault worth $100; "Four figures", vault worth $1,000) depend on the vault's value.
- Confetti only on milestones (CLAUDE.md design rule).
- Not redeemable. The /xp page says "nothing can be bought"; it has no cash-value sentence. The guide page says "The points have no cash value".
- The agent API exposes `get_progress` (XP) and `get_points` (read-only).

---

## 8. Facts to note, and questions for counsel

### 8.0 Facts that look inconsistent (found while preparing this pack)

These are factual observations about the copy against the code. Counsel may want some of them fixed before reviewing wording.

1. "Every buy is checked against the Chainlink price" (landing hero, "Fair prices" lead, `BRAND.description` "priced by Chainlink"). On chain, the Chainlink check (PriceGuard) applies to recurring buys, keeper and executor fills, sales, gift openings and the payroll emergency rule. A one-time buy (`SipRouter.invest`) and a payday share claimed without the emergency rule (`Payroll.executeSip`) use only the minimum the app computes and passes in; the contract does not check the oracle for those.
   Status: **Fixed (copy).** Hero: "Recurring buys are checked against the Chainlink price." Proof strip: "Recurring buys checked against Chainlink". Fair prices title "Fair prices, checked on recurring buys", lead "Recurring buys, sales and gift openings are checked against the Chainlink price before they go through. A bad fill is refused, not filled. A one-time buy uses the minimum price shown in the app, set from the quote." `BRAND.description` rewritten (web/lib/brand.ts, a small edit outside the stated file list). Files: web/components/landing/hero.tsx, sections.tsx. Option (not done): make `SipRouter.invest` and `Payroll.executeSip` call `PriceGuard.minOut`.
2. "Borrow on Morpho, never forced to repay" (landing). There is no repayment date, but a loan can be liquidated "without notice" (Risk page) if the stock falls.
   Status: **Fixed (copy).** Proof strip now "Borrow on Morpho, no repayment date" (web/components/landing/sections.tsx). The liquidation risk stays in the borrow text and the Risk page. Counsel: see question 26.
3. "Your money is never pooled with anyone else's" and "Money is never pooled" (landing, tour). True for vaults. The Payroll contract holds all employers' treasuries and unclaimed salaries in one contract with per-employer balances, and GiftBox holds all unopened gifts in one contract.
   Status: **Fixed (copy).** Landing: "Your stock and cash in your vault are never mixed with anyone else's." Tour: "Your vault is never mixed with anyone else's." Guide intro and vault page now say that Payroll and gift boxes hold several people's money in one contract with separate balances (docs-site/src/pages/01-intro.html, 06-vault.html). Employer page: see item 13.
4. "Only you can move funds" / "only your wallet can move funds out of it" (landing, FAQ) and "SaveEZ never moves money without your signature" (tour). The keeper (a SaveEZ key) runs recurring buys and fills orders without a new signature, within limits the person set; liquidators can take collateral; the issuers can burn or freeze; the SellRouter, once switched on, can release free stock for the person's own sales.
   Status: **Fixed (copy).** Landing: "No admin can take your money ... Buys and sales you switch on can run on schedule without a new signature, and only within the limits you set." FAQ: "no one can withdraw from it but you. Buys and sales you switch on can run on schedule within your limits." Tour: never asks for a seed phrase, no admin can take money from a vault, keeper exception stated. Guide vault page and FAQ say the same. Liquidators and issuer powers stay in the Risk and security pages. Files: sections.tsx, tour.tsx, 06-vault.html, 22-faq.html.
5. "Every payday is a transaction you sign in your own wallet" (tour, owners) and "Nothing is paid until you ... run a payday yourself" (/start). Recurring schedules are paid by the keeper, "Paid automatically within about 15 minutes of each payday, Monday to Friday (UTC)" (employer page).
   Status: **Fixed in the tour, open on /start.** Tour: "A payday you run now is a transaction you sign. A schedule runs by itself on its due day: anyone can trigger it, and the SaveEZ keeper does. It only pays what you set up, from your treasury." (web/components/onboarding/tour.tsx). `Payroll.runSchedule` is callable by anyone (verified in src/Payroll.sol). The /start sentence is outside this pass and needs the same change (web/app/start/page.tsx).
6. "No fee is ever taken from salary" / "Never taken from salary" (landing). The SIP fee is taken from the share of salary that a saved every-payday plan invests (the tour and the borrow page say this correctly).
   Status: **Fixed (copy).** Landing fee text ends "The fee on a payday plan comes out of the share you choose to invest, never from the rest of your pay."; payday bullet "No fee on the cash they keep". Tour fees card: "No fee is taken from the pay a person keeps." Guide fees page says the recurring fee is taken from the invested part of a payday (14-fees.html). The pay page copy already said this.
7. "The smart contracts are open source" (landing). docs/LAUNCH.md plans a private GitHub repository. Whether the contract source will be published or verified on the explorer is not stated in the code.
   Status: **Fixed (copy), plus a question for counsel.** The "Open source" claim is removed. Replaced with "Check it yourself: The contract addresses are public, so anyone can look them up on the block explorer. They have not been independently audited yet." (sections.tsx). Counsel: the "not independently audited" sentence now also appears on the landing page (item 19); confirm you want it there. If the team later publishes or verifies the source, "open source" can return.
8. "streaks and badges that reward regular buys, never amounts" (landing FAQ) and "XP rewards habits, not amounts" (/xp). Two badges depend on vault value ($100, $1,000), and weekly points have an amount-based part.
   Status: **Fixed (copy).** Landing FAQ: "streaks and badges that mostly reward regular habits." /xp and the agent XP text come from `xpGuide().principle` (web/lib/game.ts, outside the stated file list, small edit): "XP rewards habits more than amounts: a $5 weekly plan earns the same streak XP as a $5,000 one. Only two badges depend on how much your vault is worth." /xp metadata updated. Guide gamification page and FAQ updated. For the other agent: the `get_progress` note in web/lib/server/agent/tools.ts still says "XP rewards habits, not amounts".
9. The guide page on gamification (09-gamification.html) still calls XP "points", says there is "no extra database and no server-side score", and says "Only Robinhood Chain mainnet counts"; weekly points use a database and run on testnet.
   Status: **Fixed (guide).** 09-gamification.html now says "XP" (not "points"), says XP has no extra database while weekly points are a separate program worked out by the server and stored in its database, and replaces "Only Robinhood Chain mainnet counts" with "On the test network it comes from test money."
10. The app's "Full notices" dialog and the guide's Notices page are described as the same text but differ (section 2.2).
   Status: **Left for counsel.** Notice and attestation texts were not touched.
11. Earn copy names the Steakhouse vault and "an outside curator" on testnet, where a SaveEZ test vault is used (section 2.12).
   Status: **Fixed in the guide, open in the app.** The guide vault page now says that on the test network a SaveEZ test vault with test USDG stands in for the Steakhouse vault. The app earn copy (section 2.12) is outside this pass and still names Steakhouse and an outside curator on testnet.
12. /llms.txt says "the agent API does not prepare loans" and that steps call only the SipRouter, VaultFactory and vault; the agent tool list includes `prepare_borrow`, `prepare_repay`, `prepare_lock`, `prepare_rebalance` and the selling tools. `JURISDICTION_RULE` says six buying and borrowing tools are refused from blocked countries (prepare_buy, prepare_sip_plan, prepare_deposit, prepare_borrow, prepare_lock, prepare_rebalance), while /llms.txt and docs/AGENTS-API.md tell agents to send `attested: true` on three of them (prepare_buy, prepare_sip_plan, prepare_deposit); docs/AGENTS-API.md's tool table lists `attested?` on the borrowing tools too.
   Status: **Fixed (copy).** /llms.txt Limits line: "Borrowing goes through existing Morpho markets and is limited to NVDA, SPY, SPCX, GOOGL, AAPL. The loan tools are prepare_borrow, prepare_repay, prepare_lock and prepare_rebalance; selling is prepare_sell, prepare_limit_sell and prepare_cancel_order." Safety rules: steps call the USDG token, SipRouter, VaultFactory, the wallet's own vault (loans and locking go through it), the SellRouter and the stock token being sold. `attested: true` is now listed for prepare_buy, prepare_sip_plan, prepare_deposit, prepare_borrow, prepare_lock and prepare_rebalance, matching `JURISDICTION_RULE` and the tool schemas (llms.txt, skills.ts, docs/AGENTS-API.md). The per-asset "borrowing planned" line in llms-full is now "can back a loan". Files: web/lib/server/agent/discovery.ts, skills.ts, docs/AGENTS-API.md. For the other agent: check the `WHO` string in web/lib/server/agent/tools.ts.
13. "Fund a treasury only you control" (employer page). The treasury is a balance inside the shared Payroll contract; only the employer can withdraw the unallocated part, and assigned salary belongs to the employee.
   Status: **Left for the employer page owner.** web/app/(app)/employer/page.tsx lead should read, for example: "Fund a treasury, add your team, and pay them in one step or on a schedule. You can take back what is not yet assigned." (outside this pass).
14. A US or restricted-country business may register and pay cash (web/lib/business.ts), but every account type, including a business owner, must tick the attestation on /start ("I am not a US person, and I do not live in ... the United States ..."), and funding the treasury is an "entry" that needs it. A US-based employer cannot use payroll without making that statement.
   Status: **Left for counsel.** Business attestation copy untouched. Option: let a non-attesting business use cash payroll (a code change).
15. Contract comments (not user-facing) in src/Payroll.sol mention "BTC or ETH tokens" and give "25 = 0.25%" as a fee example although the cap is 20 bps; CLAUDE.md says no crypto assets are offered.
   Status: **Not copy.** Contract comments only; no change made.
16. The weekend borrow notice says "Repaying and taking assets out always work", while the borrow page also says locked stock "can only come out once the ... loan is repaid" when its price is paused, and the Risk page says withdrawing does not work during an issuer pause.
   Status: **Left for the other agent (borrow page).** The weekend borrow notice (web/app/(app)/borrow/page.tsx) should say, for example, "Repaying always works. Taking locked stock out waits while its price is paused or the issuer has paused the token." The Risk page is in the app and was not part of this pass.
17. web/lib/server/geo.ts refers to "the terms" as a safeguard; no terms exist.
   Status: **Not copy.** Code comment in web/lib/server/geo.ts; no change made. Counsel: no terms of service exist yet (section 8.12).
18. The guide's security page says "Nothing in SaveEZ is mocked: every token, feed, pool and market it uses is real", while the live testnet site uses SaveEZ's own test tokens, feeds, exchange and earn vault.
   Status: **Fixed (guide).** Security page lead now reads "On mainnet nothing in SaveEZ is mocked: every token, feed, pool and market it uses is real. The test network uses SaveEZ's own test tokens, feeds, exchange and earn vault instead, with money that has no value." (15-security.html).
19. The guide says "The contracts have not been independently audited" and "Only put in money you can afford to lose"; neither statement appears in the app or on the landing page.
   Status: **Left for counsel** (see item 7 for the one place it was added to the landing page). Option: a short "not independently audited" line on /start too.
20. The guide's FAQ says the research "never tells a person what to buy or sell"; the report labels each asset "Accumulate", "Hold", "Reduce" or "Avoid new buys" and has a section "This week's ideas".
   Status: **Fixed (guide).** FAQ now reads "It does not give advice for one person: each asset gets a general view (Accumulate, Hold, Reduce or Avoid new buys) and the report has example ideas, but nothing is tailored to you." (22-faq.html). Counsel: whether labelled views and "ideas" are acceptable (section 8.7).

No em dashes were found in user-facing copy (they appear only in test files and a research fixture).

### 8.1 Offering Reg S stock tokens through a public website

1. Is a public website that markets "Stock SIPs, made ez" and links "Start investing" to anyone, combined with a self-attestation checkbox and an IP country check, an adequate set of measures for an offering of Reg S securities to non-US persons? What else would be expected (for example identity checks, stronger geo-blocking of marketing pages, wallet screening)?
2. Could the landing page, Markets page (all 205 tokens), research report, calculator, agent discovery documents (/llms.txt, /agents, MCP and A2A cards) or social previews count as "directed selling efforts" in the United States, given that they are visible to US visitors?
3. Is SaveEZ itself "offering" or "selling" securities, or only providing software that the person uses to buy on the secondary market from a Uniswap pool? Does the answer change because SaveEZ charges a fee on recurring buys?
4. Given that SaveEZ builds transactions, chooses the trading venue (one fixed pool per asset), runs a keeper that executes due buys and fills limit sell orders with its own key, and charges a fee, does SaveEZ (or its operator) need registration or a licence as a broker-dealer, investment firm, investment adviser, crypto-asset service provider or similar in any jurisdiction where it will be available? Which jurisdictions should be checked first?
5. The code treats selling, repaying, withdrawing and cancelling as "exits" that are never blocked by the country check or the attestation, including for a person now in a blocked country. Is it permissible, and is it required, to let such a person sell or withdraw what they already hold?
6. The keeper keeps executing recurring buys of a plan set up while the person was eligible, without re-checking country or attestation. Should a plan's later buys be re-checked?
7. The attestation is a single checkbox stored only in the browser, with no server record. Is that adequate evidence? Should it be recorded server-side, signed by the wallet, or re-confirmed periodically?
8. The attestation text says "not a resident or citizen of" every listed country. Is including citizenship correct for each group (US persons, restricted countries, prohibited countries)? Is "I am not a US person" understandable without a definition?
9. Ukraine is blocked as a whole country, following Robinhood's list. Is that the intended scope?
10. The production setting `GEO_ALLOW_UNKNOWN=1` would let visitors whose country cannot be determined (VPN, Tor) through. Should it ever be set?
11. The code asserts that the testnet test tokens "are not securities" and switches off all blocking on testnet, while still showing the attestation. Is that position sound, given that test tokens carry the names and tickers of real stocks and the testnet uses mainnet prices for comparison?

### 8.2 Canada, the United Kingdom and Switzerland

12. What may be shown to visitors in Canada, the UK and Switzerland (marketing pages, prices, research, the calculator, points leaderboards)? What may they do (hold, sell, receive a gift, be paid by payroll in USDG)?
13. Is treating these three exactly like the United States (no new buys at all) required, or more than required?

### 8.3 Points, XP and gamification

14. Do weekly points (which add points for buys, recurring buys, sales, borrowing and payday investing, with an amount-based part and public leaderboards) amount to an inducement to trade or invest under rules such as the FCA's, or SEC and FINRA concerns about gamification and digital engagement practices, in the places where SaveEZ will be available?
15. Are streaks, levels, badges (including badges for a vault worth $100 and $1,000) and confetti on milestones acceptable?
16. Is the wording "No cash value, not a token and not a promise of one ... They can change or end at any time. They are not a reason to invest." adequate? Should the /xp page carry it too?
17. Are public leaderboards of shortened wallet addresses acceptable from a data protection view?

### 8.4 Payroll paid in a stablecoin

18. Can an employer lawfully pay wages in USDG? Which wage payment laws (payment in legal tender, timing, payslips, deductions) apply, and does it matter that the employee must actively claim?
19. The employer can take back salary that stayed unclaimed for 180 days, and missed scheduled paydays are skipped rather than paid later ("Back pay, if owed, is a separate one-off run"). Does that fit wage law?
20. What employer obligations (tax withholding, social security, reporting) does SaveEZ need to tell employers about? Should the product say that payroll does not handle them?
21. Is offering employees a way to send a share of each payday into stock tokens an employee share or investment plan that needs its own documentation or approval? Does the employer's involvement change the securities analysis?
22. What is USDG's legal status in the target jurisdictions (e-money, stablecoin regimes such as MiCA), and does using it as the payroll and cash token create obligations for SaveEZ?
23. US and restricted-country businesses may register (section 8.0 item 14). Is paying employees in those countries in USDG acceptable, and how should the attestation work for an employer who is a US business?
24. The attendance (check-in) feature lets an employer see an employee's daily check-ins after the employee accepts. Any employment or data protection concerns?

### 8.5 Borrowing

25. Borrowing goes through third-party Morpho Blue markets; SaveEZ builds the transactions, shows risk levels ("Low", "Mid", "High"), defaults the chat assistant to "mid", and charges a 0.1% a year fee. Does SaveEZ need a consumer credit, lending or credit brokerage licence anywhere? What disclosures (interest, liquidation, penalty) are required?
26. Is "Borrow on Morpho, no repayment date" acceptable marketing given liquidation risk?
27. The opt-in "emergency rule" sends part of a person's salary into loan collateral when a loan gets close to liquidation. Any issue with a wage-linked collateral feature?

### 8.6 AI chat assistant and agent API

28. The chat assistant answers questions about the person's holdings, shares SaveEZ's general research view when asked what to buy, and prepares transactions (including borrow, sell and gift) that the person signs. Is this advice, arranging or execution under the relevant rules, and is a suitability or appropriateness assessment needed?
29. The agent API lets any third-party AI agent prepare transactions for any wallet, with no sign-up. SaveEZ relies on the agent's `attested: true` statement. Is that adequate? Who is responsible if an agent sets it falsely?
30. Are the disclaimers in chat ("General information, not financial advice") and in agent answers ("Nothing here is investment advice") sufficient?

### 8.7 Research, Themes and the gift research mix

31. The weekly AI-written report gives each asset a view ("Accumulate", "Hold", "Reduce", "Avoid new buys") with a conviction and a section titled "This week's ideas"; the Portfolio check comments on a person's own holdings; Themes turns a chosen risk level into a target split and can buy the underweight holdings or save the split as the payday plan; a "research" gift box buys a mix picked from the research. Is any of this investment advice, a personal recommendation or investment research under the relevant rules? Does the "general research for every reader" framing hold, given features that act on the person's own portfolio?
32. Paid research plans are built but switched off. What would be needed before charging for the report?

### 8.8 Marketing claims

33. Please review every claim in section 2.9, in particular: "Stock SIPs, made ez", "Hold it in a vault only you control", "Recurring buys are checked against the Chainlink price", "No admin function can move your money", "No admin can take your money", "Your stock and cash in your vault are never mixed with anyone else's", "Small fees, fixed for good", "The fee on a payday plan comes out of the share you choose to invest", "Borrow on Morpho, never forced to repay", "The contract addresses are public ... not independently audited yet", "Your first buy could be this week", and the calculator's growth rates of 6%, 8% and 10%. Section 8.0 lists where the code does not fully match.
34. Is the use of Robinhood's name, ticker symbols and "Robinhood stock tokens on Robinhood Chain" with the independence disclaimer acceptable from a trademark and endorsement view?
35. Do the product's sample figures (for example "Net worth $12,480.32" with a 4.9% gain, labelled "Sample data") need further labelling?

### 8.9 Earn

36. "Earn interest on idle USDG" lends USDG to a third-party ERC-4626 vault, labelled "Variable, not guaranteed", with a 0.1% a year fee taken from interest. Is this a deposit-like or yield product that needs a licence or specific disclosures? Is the word "interest" acceptable?

### 8.10 Gift boxes

37. Is sending someone a box of USDG that buys securities tokens into their vault when they open it a gift of securities, an offer of securities to the recipient, or neither? Does the recipient need to be eligible (the gift screen says "Only for people in eligible places outside the US"; opening a gift is an "entry" that needs the recipient's own attestation)?
38. The "surprise" box picks a random mix of 2 to 4 assets. Any concern with random selection of securities?
39. Should the tax note ("Gifts may have tax rules where you live") say more?

### 8.11 Data protection

40. What data protection regimes apply (for example GDPR, UK GDPR), and what lawful basis covers each item in section 5.7, including employee names and salaries typed by employers, attendance, hashed IP addresses, chat text sent to Anthropic, agent prepare logs and public leaderboards?
41. Wallet addresses and all transactions are public and permanent on the blockchain. How should that be explained?

### 8.12 Terms of service and privacy policy

42. A search of the repository (file names and page text under web/app, web/components, web/lib, docs-site and docs) found no terms of service, privacy policy, cookie notice or risk disclosure document, and no route such as /terms or /privacy. The footer has no such links. docs/LAUNCH.md lists "Do the legal check (terms, privacy, which countries)" as a launch task, and docs/SECURITY-CHECKLIST.md item F expects "the terms and privacy notice" to be reviewed. Please advise on what documents are needed before mainnet and whether acceptance should be recorded.
43. Which party should be named as the operator of SaveEZ in those documents, and in which jurisdiction?
44. docs/SECURITY-CHECKLIST.md lists open items that may bear on disclosure: no independent audit yet (item E), issuer powers over the tokens (item L), USDG admin powers (item M), the permanent keeper key (item H) and the missing sequencer feed (item G). How should these be disclosed?

### 8.13 Other

45. The product calls the plans "SIPs", a term used for regulated mutual fund plans in some countries (for example India). Is the term safe to use?
46. Robinhood Chain mainnet is the only real-money network. The site currently runs on testnet with test money. Is anything in the testnet site (public, with real stock names and mainnet prices for comparison) a concern before launch?

---

## 9. Appendix: files quoted or cited

Product and network:

- CLAUDE.md
- web/lib/brand.ts
- web/lib/network.ts
- web/lib/network-config.ts
- web/lib/contracts.ts
- web/lib/deployments/robinhood-testnet.json
- web/lib/deployments/robinhood.json

Notices, jurisdiction and attestation:

- web/components/site-notices.tsx
- web/components/marketing-shell.tsx
- web/app/global-error.tsx
- docs-site/src/pages/15b-notices.html
- docs-site/src/pages/06-vault.html
- docs-site/src/pages/07-payday.html
- docs-site/src/pages/08-borrow.html
- docs-site/src/pages/14-fees.html
- docs-site/src/pages/15-security.html
- docs-site/src/pages/22-faq.html
- web/lib/jurisdiction.ts
- web/lib/attestation.ts
- web/lib/server/geo.ts
- web/lib/server/edge-config.ts
- web/components/geo-notice.tsx
- web/lib/tx-eligibility.ts
- web/lib/useTxEligibility.ts
- web/components/app/eligibility.tsx
- web/app/start/page.tsx
- web/components/onboarding/tour.tsx
- web/components/shell.tsx
- web/proxy.ts
- web/app/api/geo/route.ts
- web/app/api/markets/[ticker]/buy/route.ts
- web/app/api/gifts/research/route.ts
- web/app/api/research/access/pay/route.ts
- web/app/api/keeper/register/route.ts

Landing page:

- web/app/page.tsx
- web/app/layout.tsx
- web/components/landing/hero.tsx
- web/components/landing/sections.tsx
- web/components/landing/sip-playground.tsx
- web/components/landing/product-mock.tsx
- web/app/opengraph-image.tsx
- web/app/(app)/dashboard/page.tsx

Borrow, sell, invest, markets:

- web/components/ui.tsx
- web/app/(app)/borrow/page.tsx
- web/components/collateral-basket.tsx
- web/lib/actions.ts
- web/app/(app)/risk/page.tsx
- web/app/(app)/sell/page.tsx
- web/lib/sell.ts
- web/app/(app)/invest/page.tsx
- web/components/app/plan-runners.tsx
- web/components/markets/market-table.tsx
- web/components/markets/buy-panel.tsx
- web/components/markets/stock-detail.tsx
- web/components/markets/format.ts

Research and Themes:

- web/lib/research/types.ts
- web/components/research/bits.tsx
- web/components/research/weekly-report.tsx
- web/components/research/portfolio-page.tsx
- web/components/research/plans-page.tsx
- web/lib/research/access/pay.ts
- web/lib/research/access/prices.ts
- web/app/(app)/themes/page.tsx
- web/lib/themes/policy.ts

Gifts, payroll and business:

- web/components/gifts/gift-box.tsx
- web/components/gifts/send-gift.tsx
- web/app/(app)/gifts/page.tsx
- web/app/(app)/employer/page.tsx
- web/app/(app)/pay/page.tsx
- web/components/business/business-form.tsx
- web/lib/business.ts

Points and XP:

- web/lib/points/copy.ts
- web/lib/points/rules.ts
- web/app/(app)/points/page.tsx
- web/components/points/points-view.tsx
- web/app/xp/page.tsx
- web/lib/game.ts
- docs-site/src/pages/09-gamification.html
- docs/POINTS-PROGRAM.md

Chat and agents:

- web/components/chat/empty-state.tsx
- web/components/chat/info-cards.tsx
- web/components/chat/chat-dock.tsx
- web/lib/chat/agent.ts
- web/lib/chat/model.ts
- web/lib/chat/summary.ts
- web/lib/chat/intent.ts
- web/lib/chat/tools.ts
- web/lib/chat/buildCalls.ts
- web/lib/research/engine/prompts.ts
- web/lib/server/agent/markdown.ts
- web/lib/server/agent/skills.ts
- web/app/api/chat/route.ts
- web/lib/server/agent/jurisdiction.ts
- web/lib/server/agent/tools.ts
- web/lib/server/agent/prepare.ts
- web/lib/server/agent/sell.ts
- web/lib/server/agent/env.ts
- web/lib/server/agent/discovery.ts
- web/app/llms.txt/route.ts
- web/app/api/agent/[tool]/route.ts
- web/app/mcp/route.ts
- web/app/a2a/route.ts
- web/app/agents/page.tsx
- docs/AGENTS-API.md

Keeper, data and analytics:

- web/lib/server/keeper.ts
- web/app/api/keeper/route.ts
- web/vercel.json
- supabase/schema.sql
- web/lib/server/analytics/track.ts
- web/lib/server/analytics/hash.ts
- docs/ADMIN.md
- web/components/tradingview.tsx
- web/lib/confidential.ts

Contracts:

- src/EmployeeVault.sol
- src/VaultFactory.sol
- src/SipRouter.sol
- src/SellRouter.sol
- src/Payroll.sol
- src/GiftBox.sol
- src/PriceGuard.sol
- src/libraries/FeePush.sol
- src/mocks/TestnetMocks.sol

Other documents:

- docs/ROBINHOOD-CHAIN.md
- docs/SECURITY-CHECKLIST.md
- docs/LAUNCH.md
- docs/FAIRBLOCK-PRIVATE-PAYROLL.md

A note on private payroll (updated 3 December 2026): a client-side integration with Fairblock confidential transfers (web/lib/confidential.ts) is now switched on for Robinhood Chain mainnet builds, because Fairblock is live there (found in Fairblock's app, not yet in their docs). It is off on the testnet and not yet tried with a real payment. Salary amounts are encrypted on chain, the money sits in Fairblock's contract (owned by a single key on Robinhood Chain), SaveEZ charges no fee, and depositing or paying privately needs the same attestation and country check as funding the payroll treasury. Please include encrypted salaries and payroll reporting duties in the review (docs/FAIRBLOCK-PRIVATE-PAYROLL.md, sections 0a, 7 and 8).
