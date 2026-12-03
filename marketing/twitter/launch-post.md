# SaveEZ launch post and thread

> **Status, 3 December 2026.** The SaveEZ contracts are live on Robinhood Chain mainnet and https://saveez.app now serves the mainnet build (real money). The testnet build moved to https://testnet.saveez.app. The testnet launch post below now links there, but its thread post 6/6 says "Not on mainnet yet", which is no longer true: do not post that thread as written. The mainnet version at the end still waits for the legal review (docs/LEGAL-REVIEW-PACK.md).

Every post below is under 280 characters (X counts any link as 23). Character counts are in brackets. Post the launch post first, then each thread post as a reply to the one before it.

## Required notice line

Use this exact line on any post that pitches SaveEZ:

> Not investment advice. Not for US persons or restricted countries.

When a post uses the Robinhood name to describe SaveEZ, also add (or keep it in the same thread):

> SaveEZ is independent and is not affiliated with Robinhood.

---

## Launch post

Attach: `promo-card-1200x675.png` (or `promo-video-1280x720.mp4`).

```
SaveEZ is live on testnet.

Stock SIPs, made ez: pick a stock token, set a recurring buy, and it lands in your own vault.

Test money only, no real value. Try it: https://testnet.saveez.app

Not investment advice. Not for US persons or restricted countries.
```

[254 characters]

**Alt text for the promo card:**

> SaveEZ promo card on a dark background. Headline: Stock SIPs, made ez. Below it: Invest a fixed amount on a schedule. Hold it in a vault only you control. On the right, a sample plan card marked Sample data: SPY plan, 50 dollars every Friday, 52 buys, shown as 52 dots with 12 filled, and the text 12 of 52 buys, next Friday 9:00. Footer: Live on testnet, test money, no real value. Not investment advice. Not for US persons or restricted countries.

**Alt text for the video** (if you attach the video instead):

> A 20 second promo for SaveEZ with calm instrumental music. It shows the logo and Stock SIPs, made ez. Then: pick a stock token (NVDA, SPY, AAPL, GOOGL, SPCX), choose 50 dollars every Friday for 52 buys. A sample plan card fills one dot per buy up to 12 of 52. It lands in your own vault: no admin can take your money, buys you switch on run on schedule within your limits. There is more: borrow against stock on Morpho, payroll that can invest a share of pay, an agent API that never holds keys. Ends on: live on testnet, test money, no real value. Not investment advice. Not for US persons or restricted countries.

---

## Thread (6 posts, replies under the launch post)

### 1/6: what it is

```
What is SaveEZ?

A SIP for stocks: invest a fixed amount on a schedule, for a set number of buys (1 to 520). Plans end by themselves.

On mainnet that will mean Robinhood stock and ETF tokens on Robinhood Chain, paid in USDG. Today, on testnet, it is test tokens and test USDG.
```

[277 characters]

### 2/6: your own vault

```
Every buy lands in your own vault contract, one per person, never mixed with anyone else's.

No admin can take your money. Recurring buys you switch on run on schedule, only within the limits you set, and are checked against the Chainlink price.
```

[245 characters]

### 3/6: borrow without selling

```
Need cash without selling?

5 stock tokens (NVDA, SPY, SPCX, GOOGL, AAPL) can back a USDG loan on Morpho. SaveEZ does not run a lending pool (testnet uses a test copy of Morpho).

No repayment date, but a loan can be liquidated if the stock falls far enough.
```

[258 characters]

### 4/6: payroll

```
For businesses: fund a USDG treasury and pay your team once or on a schedule.

Each employee can choose to send a share of every payday into their own vault before they claim the rest. It is optional.
```

[200 characters]

### 5/6: agent API

```
For builders: an agent API (REST, MCP and A2A) for AI agents.

It only returns unsigned transactions. It never holds keys, never signs and never broadcasts. The person reviews and signs every step in their own wallet.
```

[217 characters]

### 6/6: where it stands

```
Where it stands: live on Robinhood Chain testnet with test money. Not on mainnet yet. The contracts are not independently audited yet.

SaveEZ is independent and is not affiliated with Robinhood.

Not investment advice. Not for US persons or restricted countries.
```

[263 characters]

---

## Claims checked against the code

Each claim above matches the corrected wording in docs/LEGAL-REVIEW-PACK.md section 8.0 and CLAUDE.md:

- "Recurring buys ... are checked against the Chainlink price": recurring buys only, not one-time buys (8.0 item 1).
- "No repayment date, but a loan can be liquidated": not "never forced to repay" (8.0 item 2).
- "Your own vault ... never mixed with anyone else's": said of the vault only. Payroll and gift boxes hold several people's money in one contract, so the thread does not say "never pooled" in general (8.0 item 3).
- "No admin can take your money" plus the keeper exception "buys you switch on run on schedule, only within the limits you set" (8.0 item 4).
- "Not independently audited yet": no "audited" or "open source" claim (8.0 item 7).
- Borrowing: only the 5 tokens with a usable Morpho market. SaveEZ does not run a lending pool.
- Plans: 1 to 520 buys, end by themselves (SipRouter `buysLeft`).
- Payroll share: optional, per employee (Payroll SIP plans).
- Agent API: unsigned transactions only (CLAUDE.md, agent endpoints rule).
- Testnet: SaveEZ's own test tokens and test USDG with no value, at https://testnet.saveez.app. (Since 3 December 2026 the contracts are also live on mainnet at https://saveez.app.)
- No return figures, growth rates, price predictions or "guaranteed".

## Before posting

- The testnet post links to https://testnet.saveez.app; the mainnet version links to https://saveez.app.
- At mainnet, use the "Mainnet version" below instead, and only after the legal review.

---

# Mainnet version (launch day only)

Post this **only once the SaveEZ contracts are live on Robinhood Chain mainnet and the legal review is done**. Before that it would be a false claim. Replace the link with the final site address if it changes.

## Mainnet launch post

Attach: `promo-card-mainnet-1200x675.png` (or `promo-video-mainnet-1280x720.mp4`).

```
SaveEZ is now live on mainnet.

Stock SIPs, made ez: pick a stock token, set a recurring buy, and it lands in your own vault.

Real money: prices can fall and you can lose money. Try it: https://saveez.app

Not investment advice. Not for US persons or restricted countries.
```

[278 characters]

**Alt text for the mainnet promo card:**

> SaveEZ promo card on a dark background. Headline: Stock SIPs, made ez. Below it: Invest a fixed amount on a schedule. Hold it in a vault only you control. On the right, a sample plan card marked Sample data: SPY plan, 50 dollars every Friday, 52 buys, shown as 52 dots with 12 filled, and the text 12 of 52 buys, next Friday 9:00. Footer: Now live on mainnet. Not investment advice. Not for US persons or restricted countries.

**Alt text for the mainnet video:** use the video alt text above, but end it with: Ends on: now live on mainnet. Not investment advice. Not for US persons or restricted countries.

## Mainnet thread

Posts 2/6 (vault), 4/6 (payroll) and 5/6 (agent API) stay exactly as above. Use these for 1/6, 3/6 and 6/6:

### 1/6: what it is

```
What is SaveEZ?

A SIP for stocks: invest a fixed amount on a schedule, for a set number of buys (1 to 520). Plans end by themselves.

You pick from Robinhood stock and ETF tokens on Robinhood Chain and pay in USDG, a dollar stablecoin.
```

[236 characters]

### 3/6: borrow without selling

```
Need cash without selling?

5 stock tokens (NVDA, SPY, SPCX, GOOGL, AAPL) can back a USDG loan on existing Morpho markets. SaveEZ does not run a lending pool.

No repayment date, but a loan can be liquidated if the stock falls far enough.
```

[238 characters]

### 6/6: fees and notices

```
Fees: 0.15% on recurring buys. One-time buys are free. The contracts are not independently audited yet.

SaveEZ is independent and is not affiliated with Robinhood.

Not investment advice. Prices can fall. Not for US persons or restricted countries.
```

[249 characters]

## Check on launch day before posting

- **Fee:** "0.15% on recurring buys, one-time buys free" is the planned fee (owner decision, 3 December 2026). Fees are fixed when the contracts are deployed, so check the deployed `sipFeeBps` is 15 (0.15%). If it differs, change the number.
- **Audit:** if an independent audit has been done by then, replace "The contracts are not independently audited yet." with the real status. Never write "audited" unless it is true.
- **Borrowing:** check the same 5 tokens still have a usable Morpho market (docs/robinhood-assets.json, `morphoMarket.usable`).
- **Link:** the final site address.
