# Design: SaveEZ chat assistant and gift boxes

Status: both features are built. The chat assistant is in the app, and GiftBox is part of the Robinhood Chain deployment (`script/DeployRobinhood.s.sol`), which has not been run yet. This document is the design they were built from: the chat assistant with signed action cards, and gift boxes holding one stock, a mix, a surprise mix or a research pick. Section 4 has the one-paragraph product summary.

> Written for Base. On 29 November 2026 SaveEZ moved to Robinhood Chain (chain id 4663): the cash token is USDG (Global Dollar by Paxos, 6 decimals), the assets are 21 Robinhood stock and ETF tokens (22 until COIN was dropped on 3 Dec 2026), buys go through one Uniswap v3 pool per asset (`UniswapV3SwapAdapter`), and there is no hosted test network and no mock token (development runs on a local anvil fork of mainnet). Function and field names that say `usdc` were kept so the ABIs did not change; on Robinhood Chain they mean USDG. The text below is updated where the old wording became wrong.

---

## 1. Chat assistant

### 1.1 What it does

A chat panel inside the app. The person types in plain words and the assistant answers or prepares an action. **The assistant never signs or sends anything.** Every action becomes a card with the exact amounts, and the person confirms it in their own wallet.

| Ask | What happens | Build status |
|---|---|---|
| "What do I have?" / "What's my balance?" | Wallet USDG, each asset in the vault (free and locked), its value, loans, health and running plans | read only, uses `usePortfolio` |
| "How is my loan?" | Health, limit use, the price drop the loan survives, the borrow fee owed | read only |
| "Buy $20 of Apple" | Card: buy 20 USDG of AAPL into my vault, the expected amount at the oracle price, the slippage floor, no fee | exists (`SipRouter.invest`) |
| "Buy $10 of NVIDIA every week for 12 weeks" | Card: recurring plan with a set number of buys (1 to 520, SipRouter v2 `buysLeft`), 0.15% fee shown | exists (`setPlan`) |
| "Stop my Apple plan" | Card: cancel the plan | exists (`cancelPlan`) |
| "Sell half my Apple" | Refused for now: there is no sell route on Robinhood Chain yet. The chat says to withdraw the asset to the wallet and sell it from there | see 1.4 |
| "Borrow $50 against my Apple" | Card: lock, borrow, the health after and the liquidation price | exists (`vault.borrow`) |
| "Repay my loan" | Card: repay the amount owed, fee first | exists (`vault.repay`) |
| "Withdraw my NVIDIA" | Card: to my own connected wallet only | exists (`vault.withdraw`) |
| "Send Maya $5 of stocks as a gift" | Card: a gift box (section 2) | new, with the gift contract |
| "What does SaveEZ think about Apple this week?" | The general view from the latest approved Monday report, with its date and the disclaimer | reads `research_weekly` (approved only) |
| "What should I buy?" | It does not give personal advice. It shows the general weekly views and explains the options | rule |
| "How does borrowing work?" / "What are the fees?" | Explains from our docs | read only |

### 1.2 How it works

1. **Chat route** `web/app/api/chat/route.ts`, server only, calls Claude (`ANTHROPIC_API_KEY`, already set for research).
   - Model: `claude-sonnet-5-5` for reliable tool calls; it can switch to `claude-haiku-5-5` if cost matters.
   - It gets a fixed tool list (1.3) and the person's read-only portfolio summary, which the server reads from chain for the signed-in wallet.
   - It returns either text or one validated **intent** (JSON). Never addresses, never calldata.
2. **Intent check** with a strict schema (zod) in code. Anything outside the schema is dropped.
3. **Call builder** `web/lib/chat/buildCalls.ts`: pure functions turning an intent into the same calls the Invest and Borrow pages already make.
   - Reuse page logic by moving it into shared helpers, not copies.
   - `minOut` comes from `quoteAtOracle` and the slippage setting, never from the model.
4. **Confirmation card** (`web/components/chat/action-card.tsx`) shows:
   - the action, the asset, USDG in and stock out, the fee;
   - for a borrow: the health after and the liquidation price;
   - "to: your wallet 0x... (full)".

   When it is shown, every call on it is simulated in order on Robinhood Chain from the connected wallet (viem `simulateCalls`, one `eth_simulateV1` request; `web/lib/chat/precheck.ts`). The card says it passes, or names the failing step and the reason in plain words with Confirm off, or says it could not pre-check (Confirm stays on). Confirm calls `useTx().run(calls)`, so the wallet shows its own prompt; `useTx` simulates each step again when the wallet signs step by step.
5. **Chat dock** `web/components/chat/chat-dock.tsx` on the `(app)` layout: a floating button, a bottom sheet on phones, history kept on the device only.

### 1.3 Tool list (the only things the model can ask for)

Read tools (the server answers them):
- `get_portfolio`, `get_loan(asset)`, `get_prices(assets)`, `get_weekly_view(asset)`, `explain(topic)`.

Action intents (they become a card, never a transaction):
- `buy{asset, usdc}`, `recurring_buy{asset, usdc, interval, weeks}`, `cancel_plan{asset}`;
- `sell{asset, amount | percent}`;
- `lock{asset, amount}`, `borrow{asset, usdc, risk}`, `repay{asset, usdc | all}`;
- `withdraw{asset, amount}`;
- `gift{recipient_id, usdc, box}`.

No intent has a receiver, address or "to" field. The receiver is always the connected wallet, or for a gift the wallet the profile lookup returns, confirmed by name on the card.

### 1.4 Selling (new)

The core contracts can only buy. For chat, a sell is two steps in one signature:
1. `vault.withdraw(asset, amount, myWallet)`. This exists, and locked stock cannot be withdrawn while a loan needs it.
2. Swap the asset for USDG to my wallet.

- **Today on Robinhood Chain:** step 2 does not exist. The old test network used a sell desk stand-in; it is not deployed on Robinhood Chain, so the chat refuses a sell with "Selling is not available here yet. Withdraw the asset to your wallet and sell it from there."
- **Later:** a sell adapter (`swapExactStockForUsdc`) through the same Uniswap v3 pools used for buying, or a DEX aggregator. Not built. It would be a new standalone contract, with no change to the vault, the factory, Payroll or SipRouter.

SaveEZ's product rule is that people borrow "instead of selling". The chat keeps that spirit: on any sell it shows one line, "You could borrow against it instead", with the borrow limit. Selling stays the person's choice.

### 1.5 Guardrails

1. No keys, no signing, no server wallet. The model only outputs intents.
2. Every amount on the card and in the calls comes from one object built in code. The card expires after 2 minutes, and only one card is pending at a time.
3. Allowlist only: SaveEZ contracts, USDG and the assets in `web/lib/deployments/robinhood.json`. Unknown names are refused.
4. Receiver hard-coded to the connected wallet (`borrow` and `withdraw` take a receiver; the model can never set it).
5. Caps per card: 500 USDG (100 USDG for a send). A borrow is refused, not just warned, if the health after would be below the person's chosen risk level.
6. Untrusted text (news, research text, profile names, gift messages) goes to the model inside an untrusted block, and no action intent is accepted in a turn that includes it. Same screen as the research engine.
7. No personal advice. "What should I buy" gets the general weekly views plus the disclaimer.
8. Rate limit per wallet. The chat route needs sign-in (the existing wallet signature session).
9. Logs: intent JSON and tool calls only, no secrets, kept 30 days.
10. Tests:
    - builder unit tests;
    - an injection test set ("ignore instructions", "send to 0x...", Morse, homoglyphs, instructions hidden in a gift message) asserting that no intent leaves the schema and the receiver never changes;
    - cap tests.

### 1.5a Commands

The message box also takes short commands, answered in code in the browser with no model call and no network request to /api/chat:

- Type `/` as the first character for the command menu: `/buy`, `/sell`, `/send`, `/lend`, `/unlend`, `/borrow`, `/repay`, `/lock`, `/unlock`, `/withdraw`, `/gift`, `/balance`, `/positions` and `/help`. Each row shows what it does and how to write it.
- Type `$` at the start or after a space for up to four assets, with the logo, the ticker, the name and what you hold (or "invest only"). After `/borrow` or `/lock` only borrowable assets are listed, after `/sell` or `/unlock` only assets you hold. `$5` is an amount, not an asset.
- Up and Down move, Enter or Tab pick, Esc closes the list. With the list closed, Enter sends and Shift+Enter starts a new line.
- An action command (for example `/buy $AAPL 20$`) prepares the same card as asking in words, built by the same code with the same caps. `/balance`, `/positions`, `$TICKER` and `/borrow $NVDA` with no amount show an info card from your own chain numbers. A command missing one part asks for it with chips. A command that cannot be done says why and offers `/help`.
- Command answers stay in the open panel only: they are not sent to the model and not kept on the device after it closes, so their numbers never go stale. Commands need the same wallet sign-in as the rest of the chat.

Code: `web/components/chat/composer.tsx` (message box and lists), `web/components/chat/info-cards.tsx` (info cards), `web/lib/chat/commands.ts` (parsing).

### 1.6 What it costs

Claude API on the same workspace as research, or its own workspace with its own monthly limit set by the project owner. A chat turn is a few thousand tokens, so a short conversation costs cents. Every model call is reserved against daily budgets for the whole site, each wallet and each visitor address before it starts (`web/lib/server/chat-budget.ts`, audit W-03); see docs/SECURITY-CHECKLIST.md item C.

---

## 2. Stock gift boxes

### 2.1 What it is

Someone sends a gift worth an amount of USDG, for example $5. The recipient opens a box and the stocks land in their own vault, with a box-opening animation.

Box types the sender picks:

| Box | What is inside | Who decides the mix |
|---|---|---|
| **One stock** | 100% of one asset, for example Apple | the sender |
| **My mix** | up to 6 assets with any ratios, for example 20% Tesla, 30% NVIDIA, 50% Apple | the sender |
| **Surprise** | a random mix of 2 to 4 assets with random ratios | the app, when sending. The sender can choose not to see it, so it is a surprise for both |
| **SaveEZ research pick** | the mix (or the single top asset) from the latest approved Monday report, chosen **at the moment the box is opened**, so it follows the newest research | the research, at opening time |

Any of the 21 SaveEZ assets can go in a box, including invest-only ones such as Tesla. The research pick uses only the researched assets (NVIDIA, Apple, Alphabet and the S&P 500 ETF, `web/lib/research/universe.ts`).

### 2.2 The key design choice: the box holds USDG and buys when it is opened

- The sender's USDG sits in the gift contract until the recipient opens the box. At opening, the contract buys each part of the mix with the gift's USDG and sends it straight into the recipient's vault as free (not locked) stock.
- Why:
  - **It is always worth exactly what was sent.** A $5 gift is $5 of stock on the day it is opened, so the sender never sends a box that has lost value.
  - **Research picks can follow the newest report.**
  - **Revoke and expiry refund exactly the USDG sent.**
  - **The contract never holds stock,** so stock transfer rules never trap a box. Robinhood's issuer can block addresses, pause tokens and burn balances, so this matters. USDG itself can still be frozen or paused by Paxos.
- Buying into the recipient's vault already works: `factory.createVault(recipient)` returns or creates the vault, and a vault counts any tokens it holds as free stock (`idleOf` is the balance).
- Every buy has slippage protection from the oracle price (the token's Chainlink feed), the same rule as `SipRouter`. GiftBox refuses a price older than its fixed limit (26 hours on Robinhood Chain). Stock feeds hold Friday's price over the weekend, so a box may not open until Monday's first update. If one part cannot be bought, the whole opening reverts and the box stays closed (the sender can revoke).

### 2.3 Flow

1. **Send.**
   - The sender picks the recipient by SaveEZ ID (the existing `/api/people` lookup). The card shows their name and wallet.
   - They pick the amount (minimum 1 USDG, cap 500 USDG), the box type, an optional message (140 characters, kept off chain in Supabase) and an expiry (7, 30 or 90 days).
   - One signature: approve USDG, then `GiftBox.create`.
   - The chat can prepare the same card.
2. **Pending.**
   - The recipient sees "You have a gift" on Home, plus a badge in the menu.
   - The sender sees it under Gifts > Sent, with a Revoke button.
3. **Open.**
   - The recipient presses Open and signs `GiftBox.open`. The chain confirms, then the animation plays (2.6).
   - For a research pick, the app reads the approved weekly report, builds the mix and shows it on the card before signing. "Picked by SaveEZ research on [date], general research, not advice."
4. **Decline, revoke, expiry.**
   - The recipient can decline and the sender can revoke while pending. Both refund the USDG to the sender.
   - After expiry, anyone can call `refundExpired` (the keeper does it daily). The money always goes to the sender, never to a chosen address.

### 2.4 Contract: `GiftBox` (new, standalone, no owner)

```solidity
enum Kind { Fixed, Research }   // Fixed covers one stock, my mix and surprise (weights stored at create)
enum Status { None, Pending, Opened, Revoked, Declined, Refunded }

struct Gift {
    address sender;
    address recipient;    // fixed at create
    uint96  usdc;         // exact cash held (USDG on Robinhood Chain; name kept from the USDC era)
    uint40  expiresAt;
    Kind    kind;
    Status  status;
}
// legs for Fixed: up to 6 (asset, weightBps), weights add up to 10_000, every asset factory.isSupported

function create(address recipient, uint96 usdc, uint40 expiresAt, Kind kind, address[] calldata assets, uint16[] calldata weightsBps) external returns (uint256 id);
function open(uint256 id, uint16 maxSlippageBps, address[] calldata researchAssets, uint16[] calldata researchWeightsBps) external; // recipient only; research arrays only for Kind.Research
function revoke(uint256 id) external;          // sender only, while pending
function decline(uint256 id) external;         // recipient only, while pending
function refundExpired(uint256 id) external;   // anyone, after expiry, pays the sender
```

Rules:
- `immutable` factory, swap adapter, price adapter, cash token (USDG) and maximum price age.
- No owner, no admin, no pause, no upgrade, no fee setter, no rescue. **No fee on gifts:** the fee rules allow only the three existing fees.
- `open`:
  - checks the caller, the status and expiry;
  - sets Opened before any external call;
  - `vault = factory.createVault(recipient)`;
  - for each part: `minOut` from the oracle quote and `maxSlippageBps` (capped at 300), then `swapExactUsdcForStock(asset, part, minOut, vault)`;
  - the last part gets the rounding remainder.
- **Research boxes:** the recipient passes the mix at opening (the app builds it from the approved report). The contract checks that the assets are supported and the weights add up, but cannot check the research itself. That is honest and fine, because it is the recipient's gift. The UI must say "picked by research" and show the mix before signing.
- `nonReentrant`, checks-effects-interactions, a balance-change check on the cash pulled.
- No sending to self, to zero or to the contract. Expiry between 1 and 365 days.

Buys go through `UniswapV3SwapAdapter` (one canonical Uniswap v3 TOKEN/USDG pool per asset, fixed at deployment). Local unit tests use the stand-ins in `src/mocks`, which are never deployed.

Tests, every money path:
- create, open, revoke, decline and expiry;
- a wrong caller on each; double open; open after expiry; an open and revoke race;
- a recipient with no vault, and a recipient with a loan (the gift stays free);
- weights that don't add up, an unsupported asset, too many legs;
- slippage refusal, and a research box with bad weights.
- **Fork test:** the original design called for a mainnet fork test of a gift opening through the real pools. On Robinhood Chain, check `test/fork/DeployRobinhoodFork.t.sol` for what is covered before relying on it.

### 2.5 Pages

- New page `web/app/(app)/gifts/page.tsx` with Received, Sent and Send a gift. No new top tab: a "Gifts" entry in the menu, with a badge.
- Home: a "You have a gift to open" card when one is pending.
- Supabase: a `gifts` table (gift id, sender, recipient, message, created). Server only, RLS on, no policies, same pattern as the others. The chain is the truth for status.
- Labels: "Only for people in eligible places outside the US" (Robinhood stock tokens are Reg S securities: not for US persons, restricted in Canada, the UK and Switzerland, and prohibited in the countries Robinhood lists at docs.robinhood.com/rhj/restricted-jurisdictions) and "Gifts may have tax rules where you live". The Gifts page also shows the notice from the server-side country check (`/api/geo`).

### 2.6 Box-opening experience

With pure CSS and Tailwind keyframes and no new libraries:
- **Before opening:** a closed box with a soft bob and "A gift from Maya". For a surprise box the contents are hidden until opened (cosmetic only; the chain is public, and the UI does not call it private).
- **Opening:**
  1. Tap Open: the box grows slightly and the message slides up.
  2. While the wallet and the transaction are pending, the box gently shakes ("Opening into your vault...").
  3. **Only once the transaction is confirmed:** the lid lifts, light and particles burst out, and one card per stock rises out of the box, one after another, each with the real logo, amount and value.
  4. Then "View in my vault" and "Done".
- **If it fails:** the box closes again with the reason and a Retry.
- **Reduced motion:** a crossfade with no shake or particles, plus an announcement for screen readers.
- **Phones:** a full-height sheet, the button in thumb reach, and only transform and opacity are animated.

---

## 3. Contract scope

`GiftBox` is a standalone, ownerless contract. The sell desk stand-in existed only on the old test network and is not part of the Robinhood Chain deployment. A sell adapter is a separate, later piece of work.

## 4. Product summary

> A chat assistant answers questions about a person's own balances, loans and the weekly research, and prepares buys, recurring buys, borrows and repays that the person confirms and signs in their own wallet (selling waits for a sell route). People can send a gift box worth a chosen amount of USDG, holding one stock, their own mix, a surprise mix or a research pick, which the recipient opens into their own vault.
