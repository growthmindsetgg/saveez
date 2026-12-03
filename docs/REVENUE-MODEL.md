# SaveEZ revenue model: what the code charges today

Status: review of 2 December 2026 (commit `58f9b6e`). Read only: no code was changed, nothing was deployed. At the time SaveEZ was not deployed on mainnet, so every fee below was still a setting the owner chose at deployment. **Update 3 December 2026:** deployed with option A (SIP fee 15 bps, read on chain; borrow and earn fees 10 bps a year, from the deployment record). **Once deployed, fees can never change** (they are `immutable` in the contracts and there is no owner).

The owner's stated model: **"0.15% for confidential and 0.15% for recurring".**

Short answer:

- **Recurring 0.15%: matches.** The default SIP fee is 15 bps (0.15%) on recurring buys, and it is the same number for SipRouter plans and for the "every payday" share in Payroll.
- **Confidential 0.15%: does not exist in code.** There is no SaveEZ confidential payroll contract, and the private pay code (on for mainnet builds since 3 December 2026; Fairblock is live on Robinhood Chain mainnet, not on the testnet) charges no SaveEZ fee. Adding one needs an owner decision on *what* it is charged on (see section 4) and, for an on-chain fee, a contract change before mainnet.
- **The code also charges two fees the stated model does not mention:** a borrow fee (0.1% a year) and an earn fee (0.1% a year, only out of interest). Keeping, changing or zeroing them is an owner decision (section 3).

---

## 1. Every fee in the contracts

All fees go to one fixed `feeRecipient`. A fee transfer that fails never blocks the user: the fee is kept aside and only the fee recipient can collect it with `claimFees()` (`src/libraries/FeePush.sol`).

| What | Fee today | Charged on | Where in code |
|---|---|---|---|
| Recurring buy (SipRouter plan) | `sipFeeBps` (default 15 = 0.15%) | The USDG each recurring buy puts into stock, taken out of the buy (not added on top) | `src/SipRouter.sol:51` (immutable), `:39` cap `MAX_SIP_FEE_BPS = 20`, `:165` constructor refuses more, `:285` net amount for the price floor, `:288` `executePlan` calls `_buy(..., true)`, `:370` fee maths |
| One-time buy (SipRouter `invest`) | **Free** | Nothing | `src/SipRouter.sol:190` calls `_buy(..., false)`; NatSpec at `:183` "No SIP fee" |
| Payroll "every payday" share | Same `sipFeeBps` (0.15%) | **Only the invested share** of the salary, when the employee uses their standing every-payday plan (`claim`, `claimMany`). Includes the emergency leg when it fires on such a claim | `src/Payroll.sol:42` (immutable), `:29` cap, `:164` constructor refuses more, `:329` and `:335` pass `recurring = true`, `:548` passes it on as `chargeFee`, `:573` fee maths |
| Payroll one-time share at claim | **Free** | Nothing | `src/Payroll.sol:352` and `:363` (`claimWithSip`, `claimWithSipMany`) pass `recurring = false` |
| Salary paid out (Payroll) | **Never charged** | Nothing | `src/Payroll.sol:557` to `:558`: `usdcPaid = amount - sipTotal` goes to the employee in full. NatSpec `:19` to `:21` |
| Payroll employer side (funding, runs, schedules) | **Free** | Nothing | No fee path in `src/Payroll.sol` except `executeSip` |
| Borrow (EmployeeVault, through Morpho) | `borrowFeeBps` (default 10 = 0.1% **a year**) | The amount owed, built up by the second, paid on repayment before the loan. Dropped if the loan is liquidated. Skippable by repaying at Morpho directly (audit I-01 / D-C-09, accepted) | `src/VaultFactory.sol:23` (immutable), `:20` cap `MAX_FEE_BPS = 20`, `:52` constructor check; `src/EmployeeVault.sol:408` to `:417` accrual, `:145` to `:156` paid in `repay` |
| Earn (idle USDG in the Steakhouse vault) | `earnFeeBps` (default 10 = 0.1% **a year**) | The amount earning, but **taken only out of the interest**, never principal; anything the interest cannot cover is forgiven | `src/VaultFactory.sol:26`, `:52`; `src/EmployeeVault.sol:368` to `:373` accrual, `:245` to `:258` capped at interest in `stopEarning` |
| Sell (SellRouter, market and limit) | **Free** | Nothing | `src/SellRouter.sol:16` "no fee", `:201` "Free (no SaveEZ fee)" |
| Gifts (GiftBox) | **Free** | Nothing | `src/GiftBox.sol:31` "no fee" |
| Markets "buy at best price" (aggregator, off by default) | **Free**, and SaveEZ refuses any router partner fee | Nothing | `web/lib/server/aggregator/routers.ts:238` (KyberSwap fee receivers refused), `:325` and `:379` (Velora partner fee must be 0) |
| Private pay (Fairblock) | **No SaveEZ fee** (Fairblock's own fees apply, in ETH; on for mainnet builds only) | Nothing | `web/lib/private-pay.ts` `PRIVATE_PAY_AVAILABLE`; `docs/FAIRBLOCK-PRIVATE-PAYROLL.md` sections 0a and 7 point 4 |

Note: the brief said "payroll no fee". That is true for the employer and for salary paid out, but **Payroll does charge the 0.15% SIP fee on the invested share when the employee uses the every-payday plan**. This is the same rule as recurring buys and matches CLAUDE.md ("never charge salary paid out").

## 2. Fees in the deploy scripts

| Setting | Mainnet `script/DeployRobinhood.s.sol` | Testnet `script/DeployRobinhoodTestnet.s.sol` |
|---|---|---|
| SIP fee | `SIP_FEE_BPS`, default 15 (`:275`) | `TESTNET_SIP_FEE_BPS`, default 15 (`:164`) |
| Borrow fee | `BORROW_FEE_BPS`, default 10 (`:276`) | `TESTNET_BORROW_FEE_BPS`, default 10 (`:165`) |
| Earn fee | `EARN_FEE_BPS`, default 10 (`:277`) | `TESTNET_EARN_FEE_BPS`, default 10 (`:166`) |
| Cap | `MAX_FEE_BPS = 20` (`:148`), checked in `_bps` (`:688` to `:691`) and again in `deploy()` (`:354` to `:357`). The contracts check it a third time. | `MAX_FEE_BPS = 20` (`:57`) |
| Fee recipient | `FEE_RECIPIENT`, required (`:284`, `:299`); must not be the keeper (`:301`, `:307`) | `TESTNET_FEE_RECIPIENT` (defaults to the operator, `:161`) |

**One SIP fee feeds two contracts.** The same `c.fees.sipFeeBps` goes into Payroll (`:415`) and SipRouter (`:417`). There is no separate rate for payroll and for individual plans, and none for anything confidential.

`.env.example` (lines 32 to 35) shows `SIP_FEE_BPS=15`, `BORROW_FEE_BPS=10`, `EARN_FEE_BPS=10`. `docs/MAINNET.md` step 2 uses the same values. The deployed testnet record (`web/lib/deployments/robinhood-testnet.json`) holds 15 / 10 / 10.

## 3. Where the app shows fees

The app reads the three fees from the deployment JSON, not from the chain: `web/lib/contracts.ts:83` to `:89` (`SIP_FEE_BPS`, `BORROW_FEE_BPS`, `EARN_FEE_BPS`, `feeLabel`). The deploy script writes them into that JSON (`script/DeployRobinhood.s.sol:627` onward), so they match what was deployed. Places that show them:

- Home page fee text: `web/app/page.tsx:13`.
- Invest page, per buy and total: `web/app/(app)/invest/page.tsx:299`, `:485` to `:486`.
- Payday claim (employee): `web/app/(app)/pay/page.tsx:260`, `:278` ("of the invested part, on every payday plan").
- Borrow page (emergency share): `web/app/(app)/borrow/page.tsx:216` to `:217`.
- Risk page: `web/app/(app)/risk/page.tsx:253`.
- Themes: `web/app/(app)/themes/page.tsx:663`, `:682`.
- Onboarding tour, all fees: `web/components/onboarding/tour.tsx:203`, `:257`.
- Stock detail: `web/components/markets/stock-detail.tsx:121`.
- Chat assistant "fees" explanation: `web/lib/chat/tools.ts:204` to `:210`; plan card `web/lib/chat/buildCalls.ts:453`.
- Agent API: `web/lib/server/agent/discovery.ts:615`, `prepare.ts:285`, `tools.ts:971`, `:1148`, `skills.ts:73`, `markdown.ts:119`; JSON-LD `web/components/agent/json-ld.tsx:41`.

Hard-coded copies (they will be wrong if the owner deploys other fees):

- `web/public/guide/index.html` writes "0.15%" and "0.1% a year" as plain text (for example lines 366, 405, 654, 1427, 1435 to 1437, 2517).
- `docs-site`: `docs-site/build.mjs:126` prints the SIP fee from `web/lib/deployments/robinhood.json`, but the page text is hard-coded too, for example `docs-site/src/pages/04-invest.html:24` and `:63` ("0.15%") and `docs-site/src/pages/06-vault.html:68` ("0.1% a year").

Stale comments found (not fixed, read-only review):

- `src/Payroll.sol:41` says "(25 = 0.25%)". The real default is 15 and the cap is 20.
- `src/Payroll.sol:17` says employees may buy "BTC or ETH tokens". SaveEZ has no crypto assets.

## 4. Comparison with the stated model

| Stated | Code today | Verdict |
|---|---|---|
| 0.15% on recurring | 15 bps on every recurring SipRouter buy and on every every-payday Payroll share | **Matches** (if the owner keeps `SIP_FEE_BPS=15`) |
| 0.15% on confidential | Nothing. Private pay (mainnet builds only) has no SaveEZ contract in its money path, and SaveEZ adds no fee | **Not built, by decision** (option A, below) |
| (not mentioned) | Borrow 0.1% a year, earn 0.1% a year from interest | **Extra.** Owner should confirm or set them to 0 |
| (not mentioned) | One-time buys, selling, gifts, Markets, salary paid out: free | Consistent with CLAUDE.md |

### The conflict with "Never charge salary paid out"

CLAUDE.md says: "Never charge salary paid out, never take from vault money or collateral, never add a way to change a fee." A fee of 0.15% **on confidential payroll amounts** would be a fee on salary paid out. That is not allowed under the current rules. Before anything is built, the owner has to say what the 0.15% is charged on and who pays it.

Also, because of how private pay works (see `docs/FAIRBLOCK-PRIVATE-PAYROLL.md`):

- The money moves through **Fairblock's** contract, not a SaveEZ contract. SaveEZ code never touches it, so there is nowhere on chain for SaveEZ to take a fee today.
- When a team member collects and invests a share, that is a **one-time** buy, which is free. So today a private payday earns SaveEZ nothing at all.
- Update 3 December 2026: Fairblock is live on Robinhood Chain mainnet (found in their app, not yet in their docs) and not on the testnet. Private pay is on for mainnet builds only, free of any SaveEZ fee.

## 5. Options for the owner

**Owner decision, 3 December 2026: option A.** Keep the code as it is: 0.15% on recurring buys (and the every-payday share), private payroll free, no confidential fee. Borrow and earn stay 0.1% a year (the `.env` defaults) unless set to 0 before deploying.

Fees are fixed at deployment, so any on-chain fee change must be decided and built **before** the mainnet deployment. Changing it afterwards means a new deployment and asking every person to move.

### Option A. Keep the code as it is: 0.15% recurring only, confidential free

- What changes: nothing in code. Update the owner's model to "0.15% recurring; private pay free; borrow and earn 0.1% a year".
- Pros: no contract change, no new audit scope, fully consistent with "never charge salary paid out". Ready for mainnet today.
- Cons: no revenue from confidential payroll. (Fairblock is now live on Robinhood Chain mainnet, so private pay can launch there, free.)

### Option B. Charge 0.15% on the invested share of a confidential payday only

- What it means: when a team member collects private pay and sends a share into their vault, that buy is treated like a recurring buy (0.15% of the invested share), not a free one-time buy.
- How: one idea (not designed or tested) is app-side: route the "invest a share" step of a private collect through a recurring-style path. A clean on-chain form needs a new entry point (for example a SipRouter or Payroll function that charges `sipFeeBps` on a buy marked as a payday share). That is a contract change.
- Pros: same rule as the existing every-payday share, never touches salary paid out, fee comes from money going into stock.
- Cons: a person can avoid it by collecting to the wallet and making a normal one-time buy (one-time buys are free). Contract change and audit scope before mainnet. Revenue depends on how much people invest.

### Option C. A confidential processing fee paid by the employer, on top of salaries

- What it means: the employer pays 0.15% of the private payday total as a service fee, separate from and in addition to the salaries. Employees receive their salaries in full.
- How, on chain: a new SaveEZ contract in the private payday flow that takes the employer's fee in USDG before the Fairblock transfers. But the Fairblock transfers themselves are made from the employer's browser with their own key, so SaveEZ cannot force the fee to be paid alongside them. In practice this means architecture B in the Fairblock doc (a SaveEZ contract that owns a Fairblock account), which Fairblock has not confirmed is supported.
- Pros: does not touch salary paid out (if the fee is clearly on top, not deducted). Predictable revenue per payday.
- Cons: most complex. Needs a new contract, Fairblock's confirmation that contract accounts work, an audit, and a careful legal reading of whether a fee "on payroll" counts as charging salary. Needs an explicit change to the CLAUDE.md rule wording.

### Option D. Bill employers off chain (subscription or invoice)

- What it means: confidential payroll is a paid plan. The employer pays SaveEZ monthly or per payday by invoice or card, outside the contracts.
- Pros: no contract change at all, no change to immutable fees, salaries untouched, fee level can be adjusted later (the "never add a way to change a fee" rule is about contract fees).
- Cons: needs billing, invoicing and collections outside the product; not "on chain"; a business process to run. Needs its own legal and tax check.

### Option E. Raise the general SIP fee or charge it on every payday share

- What it means: a higher `SIP_FEE_BPS` (up to the 20 bps cap) or charging the fee on one-time payday shares too, to make up for no confidential fee.
- Pros: no new feature needed; one simple rule.
- Cons: the cap in CLAUDE.md and the contracts is 20 bps (0.2%); charging one-time shares needs a contract change and changes a promise already in the app copy ("A one-time share at claim is free"); it charges every user, not only confidential payroll.

### Also decide

- **Borrow and earn fees.** Keep 10 / 10 bps a year, change them (0 to 20), or set both to 0 so the public model is "0.15% recurring only". This is only an `.env` change (`BORROW_FEE_BPS`, `EARN_FEE_BPS`) before the deployment, no code change.
- **Fee wallet.** `FEE_RECIPIENT` is fixed forever. A Safe is recommended (`docs/MAINNET.md` step 1; audit D-C-13).

## 6. What to do next (owner)

1. Pick one option for confidential (A, B, C or D) and decide the borrow and earn fees.
2. If B or C: ask the team for the contract change, the tests and an update of CLAUDE.md and the audit scope, all **before** running the mainnet deployment.
3. If A or D: no contract work. Set `SIP_FEE_BPS`, `BORROW_FEE_BPS` and `EARN_FEE_BPS` in `.env` on purpose at deployment and fix the hard-coded numbers in `web/public/guide/index.html` if they differ.
4. Record the decision in `docs/MAINNET-READINESS.md` (item "Fee decision").
