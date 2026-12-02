# SaveEZ security, in plain words

The SaveEZ team checked SaveEZ for security problems twice, with help from an AI assistant: a first round on 29 November 2026, and a second round on 29 and 30 November 2026. This page explains what we found, what we fixed and what risks remain, in everyday language. It is written for founders, users and partners who do not read code.

These were our own checks. **They were not an independent audit by an outside security firm.** We still recommend one, and a reward program for people who report bugs, before SaveEZ takes real deposits (see "What we still recommend").

During the first round, SaveEZ moved from the Base network to **Robinhood Chain**, where it uses Robinhood's stock and ETF tokens and a digital dollar called USDG. That move brings new risks, explained in "Moving to Robinhood Chain". SaveEZ is not live yet.

The full technical report is [docs/SECURITY-AUDIT.md](SECURITY-AUDIT.md). The list of what is still open, and who has to do it, is [docs/SECURITY-CHECKLIST.md](SECURITY-CHECKLIST.md).

---

## Fix status

> **This section is updated by hand as fixes land.**

**Last updated:** 30 November 2026.

"Fixed" means the change is made in our code and a test now proves the problem is gone. It does **not** mean it is live: SaveEZ has not launched yet, and some fixes only work once the owner finishes a few setup steps.

Both rounds together (54 problems in the first round, 27 in the second, 81 in all):

| How serious | How many | Fixed | Partly fixed | Accepted (we chose not to change it) | Still open |
|---|---|---|---|---|---|
| Critical | 0 | 0 | 0 | 0 | 0 |
| High | 2 | 2 | 0 | 0 | 0 |
| Medium | 10 | 9 | 1 | 0 | 0 |
| Low | 34 | 30 | 3 | 1 | 0 |
| Informational (tips, no direct risk) | 35 | 13 | 4 | 10 | 8 |
| **Total** | **81** | **54** | **8** | **11** | **8** |

A few second-round problems are the same as, or follow on from, first-round ones, so there are slightly fewer than 81 different problems.

---

## The short version

- **Nobody can take money out of your vault except you.** We tried twice, and none of the problems we found changes that.
- **There are no secret admin keys.** SaveEZ cannot move your money, change the fees or freeze your vault.
- **We found 2 serious (High) problems and 10 medium ones over the two rounds.** All are fixed in our code except one medium problem that is now limited rather than removed: if the key of our helper robot leaked, a thief could make robot-run automatic buys a little worse, but now by at most 1% per buy.
- **We tested it for real, on a copy of the network.** From setting SaveEZ up, to an AI agent making a plan, to the robot doing four buys, to taking the money out. See "How we tested it for real".
- **Some risks are outside our control.** On Robinhood Chain, Robinhood can freeze or remove its stock tokens, even inside your SaveEZ vault, and Paxos can freeze USDG. Stock prices stop updating at weekends, so automatic buys wait.
- **Not everyone may use SaveEZ.** These stock tokens may not be offered to people in the United States and some other countries. Our checks help but can be got around.
- **These were our own reviews, not an outside audit.** Before real money goes in, we recommend a professional audit and a reward program for people who report bugs.

---

## What keeps your money safe

**One vault per person.** Your money sits in your own vault, a small program on the blockchain that belongs to you alone. Nobody's money is mixed with anyone else's. Think of it as your own safe deposit box, not a shared pot.

**Only you can move it.** Taking money out, borrowing, unlocking or earning interest all need your wallet's signature. We checked every function that moves money, and only the owner can call them.

**No admin keys over funds.** SaveEZ's contracts have no owner, no "pause" button, no "upgrade" switch and no rescue function. That means we cannot take your money, and neither can anyone who hacks us. The flip side is that we cannot freeze things in an emergency either.

**Fees are capped and fixed.** The fees are written into the contracts when they are set up and can never be changed. None can be more than 0.2%. One-time buys are free, salary paid out is never charged, and no fee is ever taken from your vault money or from what you have locked for a loan.

**Automatic buys stop when you said they would.** Each plan has a set number of buys (1 to 520) and ends by itself after the last one. Only you, the SaveEZ helper robot (you can switch it off) or a helper wallet you choose can run your plan.

**The helper robot has a tighter price limit than you.** When the robot runs your automatic buy, the buy may fill at most 1% below the official price (after the trading pool's own small fee), even if your plan allows more. That is the **keeper slippage cap**. Think of telling a friend who shops for you "never pay more than 1% over the shelf price": even if someone took over the friend's errands, they could not make you overpay by more than that 1% on each trip. You, and helper wallets you choose yourself, keep your plan's own limit.

**Automatic buys wait when Robinhood says a price may be wrong.** Around events like stock splits, Robinhood raises a flag on a stock token that says "our price feed may not be right just now". That is the **oracle paused** flag (an oracle is a price feed). While it is up, SaveEZ refuses to make automatic buys, payday emergency buys and gift openings of that stock. It is like a shop that stops self-checkout while the price labels are being changed. Your buys simply wait until the flag comes down. One-time buys you make yourself, withdrawals and loans keep working.

**Late buys are skipped, not doubled up.** If an automatic buy cannot run on time (for example over a weekend), it can still run until half way to the next one. After that it is skipped. So two buys of the same plan are never squeezed close together.

**AI and agents can only prepare, never sign.** The chat assistant and outside AI agents can only prepare a transaction for you to look at. Your wallet signs everything. The assistant never sees wallet addresses. The app rebuilds every transaction in its own code, checks it against a list of allowed contracts, and test-runs it before your wallet asks you to confirm.

**Sign-in cannot be replayed.** Signing in uses a one-time code tied to the SaveEZ site, so a captured sign-in cannot be reused. Sessions last a day and signing out ends them everywhere.

**Your account data stays yours.** The database only answers for the wallet that is signed in. No user can change another user's account, or read their team lists or attendance.

---

## What we found in the first round

### The two High problems (both fixed)

**1. Nothing stopped the chat assistant's AI bill at a daily limit (W-03).** Wallets are free, so someone could create many of them and keep the assistant talking all day, running up thousands of dollars a day on SaveEZ's bill. No user money was at risk. *Fixed:* the server now checks a total daily budget, a budget per wallet and a budget per internet address before every AI call, and refuses when one is used up. Answers are also shorter and there are fewer AI calls per question. The owner still needs to switch on one database function and set a spending limit with the AI provider.

**2. The "buy at best price" feature could not check the price for most stocks (A-01).** For most tokens SaveEZ had no trusted "real price" to compare a quote against, so a pushed-up market price would have been accepted. It is like a price comparison site that only compares shops against each other, with no idea what the item is really worth. *Fixed:* SaveEZ now only builds a buy when it can compare against the token's own official price feed, and refuses a price more than 2% above (or 5% below) it. This feature stays switched off until we have tested it with a small real purchase.

### The seven Medium problems (all fixed)

**3. Big automatic buys could be squeezed by whoever triggered them (M-01).** Anyone could press the "run" button on someone's automatic buy, so a trader could push the price up just before. Picture someone who knows you buy bread every Monday and briefly raises the price just as you reach the till. *Fixed:* only you, the SaveEZ helper robot or a helper wallet you choose can run your plan. We re-ran the attack on a copy of Robinhood Chain and it was refused every time.

**4. A plan that said "4 buys, then it stops" might not stop (W-01).** All plans shared one spending permission, so one "until I stop" plan made every other plan keep going. *Fixed:* the number of buys is now recorded in the contract itself and the plan ends after the last one. The app only asks permission for exactly what your plans still need.

**5. The robot that runs scheduled buys could be kept busy with junk (W-02).** For the price of a few tiny fake paydays, someone could fill every slot the robot has in each run. *Fixed:* paydays, buys and gift refunds now take turns, each owner gets a fair share, tiny amounts are skipped, and failed attempts no longer use up the robot's slots. The robot still sends at most 25 transactions a run, so with many users some buys may run a day late (we track that separately).

**6. A chart from another company ran on the page where you sign (W-06).** The price chart from TradingView ran with the same powers as SaveEZ's own code. *Fixed:* the chart now sits in a sealed box (a sandboxed frame) that cannot reach your wallet, your data or SaveEZ's pages.

**7. We did not check every line of the trade the price services built for us (A-02).** For "buy at best price", outside services (KyberSwap and Velora) write the trade. A few fields went unchecked, where a hacked service could hide a fee. It is like checking the total and the recipient on an invoice but not the small print. *Fixed:* every field is now checked against known safe values, the trade must pass a test run, and your browser checks the exact amount and the exact kind of trade before your wallet opens. One caveat: we could not read the published source code of KyberSwap's router on Robinhood Chain, so the feature stays off.

**8. The list of tokens you could buy came straight from one outside website (A-03).** If that answer were wrong, SaveEZ could offer a fake look-alike token. *Fixed:* SaveEZ keeps its own fixed list of Robinhood tokens, with their addresses and price feeds read directly from the blockchain. The live list from Robinhood can only add tokens for comparison, never for buying.

**9. The "20 a minute" limit for AI agents could be dodged (A-04).** One request could carry 20 questions, and we only counted the envelope. *Fixed:* every question now counts, envelopes carry at most 5, and the published limits are correct.

### The Low and Informational items

We also found 21 Low problems, and 19 are fixed. In short: a savvy user could skip the small interest fee (fixed); a frozen fee wallet could have blocked repayments and automatic buys (fixed: the fee is kept aside instead); editing a plan could make it buy twice (fixed); missed paydays piled up (fixed: they are skipped); the loan safety rule could quietly do nothing (fixed); the deploy script trusted some addresses too much (fixed); some paid research could be seen for free (fixed); sign-ins lasted a week and could not be cancelled (fixed); anyone signed in could list every member (fixed); fake "SaveEZ Support" team invitations were possible (fixed); and several small problems in the AI agent service (fixed). Two are **partly fixed**: the "was the network just down" check is off because Robinhood Chain does not provide the signal it needs, and one web caching setting can only be confirmed once the site is live.

The 24 Informational items are tips with no direct risk today: 6 fixed, 4 partly fixed, 8 accepted on purpose (for example, someone who repays a loan directly at the lending market skips SaveEZ's small loan fee, which only costs SaveEZ money) and 6 still open, such as upgrading an outdated wallet library, adding a check that the site talks to the right network, and storing chat history more privately on your device.

---

## What we found in the second round

### Why we looked again

The first round looked at code written for the Base network. Much of what will actually run on Robinhood Chain was written or rewritten after that. So we reviewed it again, this time without reading the first round's results first, so we would not just repeat them. We found 27 more problems: 3 Medium, 13 Low and 11 Informational. None let anyone into someone else's vault. 20 are fixed, 2 partly fixed, 3 accepted and 2 still open.

### The three Medium problems

**10. Automatic buys ignored Robinhood's "price may be wrong" flag (D-C-01). Fixed.** Around stock splits, Robinhood flags that its price feed may be off for a while. SaveEZ kept using the price anyway, so an automatic buy could go through at a bad price. Now automatic buys, payday emergency buys and gift openings of that stock wait while the flag is up (see "oracle paused" above). One trade-off we accepted: if Robinhood ever changed its tokens so the flag could no longer be read, SaveEZ would keep refusing automatic buys of those stocks until it is set up again. Your money would stay safe and you could still withdraw.

**11. The helper robot's key was a single point of weakness (D-C-02). Limited, not removed.** The robot is switched on for everyone by default, and its address is fixed forever. If its key leaked, a thief could push a market price and then run everyone's due buys at the worst price each plan allowed (up to 10%), every week. Now the robot's buys are held to the keeper slippage cap (1% by default), and the setup script refuses to use the same wallet for the robot as for setting SaveEZ up or receiving fees. What remains: a leaked key could still cost up to that cap on each due buy until people switch the robot off for their plans or SaveEZ is set up again. We wrote a step-by-step plan for that case.

**12. The country check let unknown visitors through (D-W-01). Fixed.** If the site could not tell which country a visitor came from (for example over Tor, or on a host that was not set up for it), it let them through. Now, on the live site, an unknown country is refused unless the operator deliberately allows it, and a host that is not set up properly refuses to prepare any purchase. AI agents now also have to say that the person confirmed they may use SaveEZ.

### The rest, in short

Among the Low and Informational items: a late buy could be followed by a second buy seconds later (fixed: late buys are skipped after half an interval); the setup script could have accepted a convincing fake stock if an address were ever mistyped (fixed: it now checks the token really was issued by Robinhood and the price feed really is run by Chainlink); automatic buys of stocks with a 1% trading fee often failed (fixed: the fee is now allowed for); the app did not notice when Robinhood paused a token (fixed); the "buy at best price" router took a tiny 0.01% cut (fixed: now none); and the browser's last safety check before your wallet opens was too loose (fixed). We accepted three: the borrow fee can be skipped by repaying at the lending market directly, fees to a frozen fee wallet stay stuck (users are not affected), and the lending markets for SpaceX, Alphabet and Apple value collateral very slightly higher than SaveEZ does. Two are still open: there is no "is the network up" signal on Robinhood Chain, and we could not read the source code of KyberSwap's router there.

---

## How we tested it for real

After the fixes, we ran SaveEZ from start to finish on a private copy of Robinhood Chain. A copy like this (a "fork") holds the real contracts and real prices, but nothing done on it touches real money.

1. We set SaveEZ up with the real setup script, the same one that will be used on launch day, with all its checks.
2. An AI agent made an automatic Apple plan through SaveEZ's agent service, and it was signed.
3. The helper robot ran the plan's four buys. After the fourth, the plan ended by itself, as promised.
4. A stranger tried to run the plan and was refused.
5. The owner took the money out.
6. Our automatic check of the agent service passed all 110 of its 110 tests.

Two things were set by hand: the test was run on a Sunday, when the Apple price feed still shows Friday's price, so we gave that price a fresh timestamp; and we gave the test wallet its USDG. Everything else was the real thing. This shows the pieces work together. It does not replace a first small real transaction on launch day.

---

## Moving to Robinhood Chain

SaveEZ now runs on Robinhood Chain, a blockchain built for Robinhood's tokenized stocks. These risks come with it. Most of them are outside our code; we can explain them and watch for them, but not remove them.

- **Robinhood controls the stock tokens, even inside your vault.** The company that issues them can block any address (including a SaveEZ vault), pause one stock or all of them, take tokens away from any address, and change how all 205 tokens work in one update. If it blocked your vault, you could not move that stock; if it took tokens, they would leave your vault. SaveEZ cannot stop this. The app now notices when a token is paused and says so. Today nothing is blocked or paused.
- **USDG can be frozen.** USDG, the digital dollar SaveEZ counts everything in, is issued by Paxos. Paxos can freeze any address, pause all USDG transfers or change the contract. A pause would stop buys, repayments and paydays until it ends.
- **No "is the network up" signal.** On many networks a price service tells contracts when the network was just down, so they can wait before trusting prices. Robinhood Chain does not have one yet. Our other protections still apply (prices must be recent, buys have a minimum, the robot's price limit is tighter, only you or your chosen helpers can run your plan), and the helper robot should skip runs when Robinhood's status page reports trouble. That last part is still to be built.
- **Stock prices pause at weekends, so buys wait.** The official price feeds do not update on weekends and holidays. SaveEZ refuses prices older than 26 hours for automatic buys, the loan safety rule and gift boxes, so these wait until the next trading day, or are skipped if they get too late. Prices can jump when markets reopen, which matters if you have a loan.
- **Three lending markets use a special price program.** Borrowing against SpaceX, Alphabet and Apple goes through lending markets whose price program was written by someone else. We checked that it has no owner and cannot be changed, and our setup script refuses to run if it ever changes. It counts a dividend adjustment twice, so it values your collateral very slightly higher than SaveEZ does (about 0.1% today, growing slowly). Your own borrowing limit in SaveEZ leaves far more room than that, and we will check the gap every quarter.
- **The lending markets are small.** Only 5 of the 22 stocks can be borrowed against, and those markets were about 90% lent out. A loan bigger than what is left simply fails, and lenders can take their money out at any time.
- **One trading router's code is unchecked.** "Buy at best price" uses outside routers (KyberSwap and Velora). We could not read the published source code of KyberSwap's router on Robinhood Chain, because the block explorers blocked automated access. That feature stays off until we can.
- **Not everyone may use SaveEZ.** Robinhood's stock tokens may not be offered to people in the United States, are restricted in Canada, the UK and Switzerland, and are not allowed in Cuba, Belarus, Iran, North Korea, Russia, Syria, Ukraine, South Sudan, Sudan, Myanmar and Venezuela. What SaveEZ does about it:
  - when you start, you confirm you are not a US person and do not live in one of those countries, and the app asks for that confirmation before you buy, borrow or send a gift;
  - the site checks which country your internet connection comes from, shows a notice, and refuses to prepare buys from the chat assistant, AI agents or "buy at best price" for those countries, or when it cannot tell where you are;
  - AI agents must say that you confirmed;
  - taking money out, repaying and claiming salary in cash are never blocked.

  What it cannot do: a VPN gets past the country check, the confirmation is your own word (or the agent's), and anyone can use the contracts directly without our website. A lawyer still needs to review all of this before launch.
- **There is no test network.** Robinhood's test network lacks the price feeds and markets SaveEZ needs, so we test on a private copy of the real network. The first real transactions will be real money.
- **The helper robot's address is fixed.** If its key were lost, you could still run your own buys or choose another helper. If it leaked, the damage is limited by the keeper slippage cap, and you can switch the robot off for your plans. Replacing the robot would mean setting up SaveEZ again.

---

## Selling, in plain words

- **Only you sell your own stock.** Nobody else can start a sale of your tokens. The cash always goes to your own vault or your own wallet; there is no way to send it anywhere else. SaveEZ takes no fee on sales.
- **Switching selling on for your vault is a standing permission.** Your first sale from your vault switches the SaveEZ sell contract on for that vault. While it is on, that contract may take free stock out of your vault, but only to sell it right away, when you sell or when one of your own orders fills. Stock locked for a loan, your cash and your earning money are never touched. The app only ever switches on the one SaveEZ sell contract, never an address someone types or sends you. The Sell page shows when it is on, with a one-click Switch off. Never switch on a different address because a message or site asks you to.
- **Limit orders hold their amount.** "Sell when the price reaches mine" leaves your tokens where they are until it fills, and the app holds that amount for the order: it shows as "In open orders" and is not available to sell, withdraw, lock or send until the order fills or you cancel it. Cancelling is one tap and always works. The hold is the app's rule, not a lock on chain, so tokens moved outside the app make the order show "Can't fill". A fill sells the whole amount or nothing, never below your price, and never far below the official price (at most the price limit you chose, and at most the SaveEZ robot's fixed limit, 1% by default, after the exchange fee). The robot can fill your orders unless you switch it off; this setting is separate from the one for recurring buys.
- **Selling always works.** Selling is a way out, like withdrawing and repaying. Selling now, placing or filling a limit order, cancelling orders, cleaning up expired ones and switching selling on or off are never blocked by the country check or the confirmation on the start page, wherever you are. Buying, new plans, borrowing, earning and gifts still need them.
- **Not audited by an outside firm.** The sell contract was reviewed and tested by us (including attacks by a leaked robot key and tricky tokens), like the rest of SaveEZ, not yet by an independent firm.

---

## Other risks that remain

- **These were not outside audits.** Our own reviews can miss things. An independent firm may find problems we did not.
- **The interest vault has a manager.** Idle dollars earn interest in an outside vault run by a manager (a "curator") who chooses where the money is lent. It cannot block you from leaving, but withdrawals can fail for a while if all its money is lent out.
- **Big buys move the price.** Each stock is bought from one trading pool. A large buy can cost a few percent more than the quoted price; your plan stops at the limit you chose.
- **Selling needs a fresh price.** You can sell on the Sell page, now or at a price you set. Sales stop while the market is closed (weekends and holidays) or while Robinhood pauses a stock's price, and wait until the price is fresh again. Taking your tokens out to your own wallet always works.
- **AI can be wrong.** The chat assistant and research can make mistakes or repeat something misleading. That is why you always see and sign every transaction yourself, and why a person approves each weekly report.
- **Losing your wallet key means losing access.** There is no recovery. Keep your key safe.
- **Prices can fall.** Stocks and funds can lose a lot of value. SaveEZ gives information, not investment advice.

---

## What we still recommend

- **An independent audit before real deposits.** A professional security firm should review the contracts and the most important parts of the app.
- **A legal review** of who may use SaveEZ, the confirmation wording, the country check and the terms.
- **A bug bounty.** Pay people who find and report problems, so they report them instead of using them.
- **Start small.** Invite only, with small amounts, until the audit is done. Our contracts have no pause button, so limits live in the app. They would not stop someone who uses the contracts directly.
- **Watch it closely.** Set up alerts for AI spending, the helper robot and how its buys compare with the official price, stale prices, Robinhood pausing or blocking tokens or raising the "price may be wrong" flag, Paxos freezing USDG, and unusual buys.
- **Protect the key wallets.** Send fees to a shared wallet that needs several people to approve (a "Safe"), and give the helper robot its own wallet with only a little money for network fees.
- **Have an incident plan.** Decide in advance who acts and what they can do: switch features off, stop the robot, tell people how to switch the robot off for their plans, and explain what happened.
- **Keep "buy at best price" switched off** until KyberSwap's router code has been checked and a small real purchase has been tested.

---

## Glossary

- **Vault**: your own small program on the blockchain that holds your investments. Only your wallet controls it.
- **Wallet**: the app (like a browser extension or phone app) that holds your key and signs for you.
- **Smart contract**: a program on the blockchain that runs exactly as written. Nobody can change it after it is set up.
- **Robinhood Chain**: the blockchain SaveEZ runs on, built for Robinhood's tokenized stocks. Network fees are paid in ETH.
- **Stock token**: a token on the blockchain that follows the price of a share or fund, issued by Robinhood Assets.
- **USDG**: a digital dollar issued by Paxos. One USDG aims to be worth one US dollar.
- **Issuer**: the company that creates a token and keeps special powers over it.
- **Approval (or allowance)**: permission you give a contract to spend up to a set amount of your USDG.
- **Oracle (price feed)**: a service that reports a price to the blockchain, for example the current price of one Apple token.
- **Oracle paused**: a flag Robinhood raises on a stock token when its price feed may be wrong for a while, for example during a stock split. SaveEZ's automatic buys of that stock wait while it is up.
- **Sequencer**: the computer that puts transactions in order on Robinhood Chain. If it stops, nobody can transact until it restarts.
- **Slippage**: how much worse than the expected price you are willing to accept. A 1% slippage on $100 means you accept as little as $99 worth.
- **Keeper slippage cap**: the tighter price limit for buys the helper robot runs: at most 1% below the official price by default, whatever your plan allows.
- **Sandwich attack**: a trader pushes a price up just before your trade and sells just after, keeping the difference.
- **Keeper (helper robot)**: a small robot that presses "run" on scheduled buys, paydays and gift refunds. It cannot move your money anywhere else.
- **Executor**: a helper wallet you allow to run your automatic buys.
- **Collateral**: assets you lock to back a loan.
- **Liquidation**: when a loan becomes too risky, the lending market sells some of your collateral to repay it.
- **Morpho**: the outside lending market SaveEZ uses for loans.
- **Curator**: the manager of an outside interest vault, who decides where its money is lent.
- **Reg S**: a US rule under which these stock tokens are sold only outside the United States and not to US persons.
- **VPN**: a service that makes your internet connection look like it comes from another country.
- **Rate limit**: a cap on how many requests one person can send in a minute.
- **AI agent**: an AI program that can act on someone's behalf, for example by asking SaveEZ to prepare a transaction.
- **MCP**: "Model Context Protocol", a standard way for AI agents to talk to services like SaveEZ.
- **Prompt injection**: hidden instructions slipped into text an AI reads, trying to make it do something it should not.
- **Basis point (bps)**: one hundredth of a percent. 20 bps is 0.2%.
- **Safe (multisig)**: a shared wallet that needs approval from several people before money moves.
- **Fork**: a private copy of the real blockchain, used for testing with real data and no real money.
- **Independent audit**: a review by an outside security firm with no stake in the project.
- **Bug bounty**: a reward paid to people who responsibly report security problems.
