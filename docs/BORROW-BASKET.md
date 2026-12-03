# Borrow against total collateral (the "basket")

Research note, December 2, 2026. Read-only round: nothing in the code was changed. Scope: the owner's report
that "a person with $20 of collateral in NVDA and AAPL could only borrow against AAPL; borrowing works one
stock at a time", and how SaveEZ should let a person borrow against their total collateral without building a
lending protocol (CLAUDE.md, Product rules).

## TL;DR

- **Can one Morpho Blue loan be backed by a basket? No.** Each Morpho Blue market pairs one collateral asset
  with one loan asset and is isolated. Health, LLTV, oracle and liquidation are per market and per position.
- **There is no Morpho multi-collateral product on Robinhood Chain.** Morpho's multi-collateral fixed-rate
  product (Midnight) is live only on Base. Robinhood Chain does have a few small third-party lenders
  (DefiLlama lists LayerBank, Ripe and Own, among others). None is in docs/robinhood-assets.json or has been
  vetted, and none fits SaveEZ. Details in section 1.
- **Most of the basket is already built.** `EmployeeVault` inherits OpenZeppelin `Multicall`, and
  `web/lib/basket.ts` `splitBorrow` plus `web/lib/batch.ts` `vaultBatch` already turn one amount into one
  signed transaction that borrows from several markets, each ending at the same share of its limit. The Borrow
  page shows one combined limit and the weakest health. `test/Multicall.t.sol` already covers "lock two
  assets and borrow against both in one transaction".
- **What is missing is in the edges, not the core.** The chat `borrow` tool and the auto-lock work on one
  asset only. The agent API has no borrow or repay tools. The basket ignores free (unlocked) stock. "Max"
  leaves no headroom, so a full leg drifts over its cap. Legs whose oracle refuses a price (oracle paused,
  or the custom oracle too old) are not excluded, and one such leg undoes the whole batch. The repay split
  ignores per-leg fees. There is no rebalance. The emergency rule protects one stock only.
- **Contracts: no change needed for the recommended design.** Everything runs through the existing vault
  `multicall` and per-asset `borrow` / `repay` / `addCollateral` / `removeCollateral`. One optional later
  change is described: a Payroll v3 "protect my weakest loan" emergency rule. It is not required, and on
  testnet only it needs a full testnet redeploy.
- **One product decision for the owner:** should the app refuse **new borrowing** (and rebalancing) on a leg
  whose price is older than 26 hours, as PriceGuard does for buys? The NVDA and SPY market oracles accept a stale
  price. The custom oracles (SPCX, GOOGL, AAPL) accept a token feed up to 97 hours old. Stock feeds are 42 to 48
  hours old on Sundays, so a 26-hour rule turns off new borrowing every weekend, just before the Monday gap.
  That is safer for the person, but it changes how the product feels. The page does not do this today. Repay and
  withdraw are never refused either way. See 2.1.

---

## 0. What the code and the chain show today (diagnosis)

### 0.1 The code already does a basket borrow

| Piece | Where | What it does |
|---|---|---|
| Batching | `src/EmployeeVault.sol` line 32: `contract EmployeeVault is ReentrancyGuardTransient, Multicall` | The owner can run several vault calls in one transaction. Each inner call keeps `onlyOwner`, `nonReentrant` and `_checkCap`, and the batch is all or nothing. `repay` pulls USDG from `msg.sender`, which stays the owner under `multicall` (delegatecall to self). |
| Per-market cap | `EmployeeVault._checkCap(adapter)` | After each borrow or unlock: `debt <= maxDebt * borrowCapBps / 10000` **for that one market**. There is no cross-market cap, by design. Morpho checks its own LLTV per market as well. |
| Split maths | `web/lib/basket.ts` (`Leg`, `roomOf`, `summarize`, `splitBorrow`, `splitRepay`) | `splitBorrow` gives every leg the same debt-to-cap ratio, capped by each leg's room and the market's cash. `splitRepay` pays the legs closest to their cap first. |
| One signature | `web/lib/batch.ts` `vaultBatch` | Folds every vault call into one `multicall`. Token approvals go first. |
| UI | `web/components/collateral-basket.tsx` | "Borrow / Repay / Add collateral" panel. Shows one "Available to borrow", a combined health with "Weakest: X" under it, and a "Split" row. |
| Tests | `test/Multicall.t.sol` | `test_lockTwoAssetsAndBorrowAgainstBoth_inOneTransaction`, `test_repayEveryLoanInOneTransaction`, `test_batchIsAllOrNothing`, `test_batchCannotSkipTheBorrowCapOrReenter`, `test_onlyTheOwnerCanBatch`. |

### 0.2 Where it is still one stock at a time

- **Chat assistant:** `web/lib/chat/tools.ts` (around line 121), `borrow`: "Prepare borrowing USDG against **one
  asset**". `web/lib/chat/buildCalls.ts` `borrow()` locks extra collateral of that one asset only and calls
  `borrowCalls(vault, [{ asset: a, usdc }], ...)`. `maxBorrowAt()` is per asset too. The chat `repay` already
  splits across loans (`splitRepay`).
- **Agent API:** `web/lib/server/agent/prepare.ts` has `prepare_buy`, `prepare_sip_plan`, `prepare_deposit`
  and the sell tools, but **no borrow, repay or lock tool**.
- **Borrow page, other cards:** "Take assets out" and "Emergency rule" (`web/app/(app)/borrow/page.tsx`) are per
  asset. Withdrawing is per asset by nature, which is fine. The emergency rule is per asset in the contract
  (`Payroll.EmergencyRule.stock`).
- **Only locked stock counts:** `legOf()` (`web/lib/actions.ts`) values `pos.collateral` only. Stock that is
  free in the vault or in the wallet adds nothing to "Available to borrow" until the person locks it on the
  "Add collateral" tab first. The vault already supports lock and borrow in one step
  (`borrow(stock, collateralToAdd, ...)`), but the page always passes `0n`.

### 0.3 On-chain evidence (testnet 46630, read only, December 2, 2026)

Read with `cast call` and `cast logs` against the public testnet RPC, from the deploy block
(159,491,944) onwards, on Morpho `0x1172CEF4...70f9`:

- Only **one vault** has ever used the lending markets: `0x0e92665b...153a`.
- It supplied **tNVDA** (block 160,059,050) and **tSPY** (160,060,103) as collateral. It borrowed **$40.60
  against tNVDA** (160,059,341) and **$10.00 against tSPY** (160,060,875). These were **two separate
  single-asset borrows**, not one basket borrow.
- **No tAAPL activity at all:** the tAAPL market still has exactly 1,000,000 tUSDG available.
- The vault's cap is 6500 bps (High). Its tNVDA leg is at debt 40.600024 against a limit of 40.600625, about
  $0.0006 under its cap. Interest will push it over soon. From then on, `borrow` on tNVDA and any unlock of
  tNVDA revert `BorrowCapExceeded` until the person repays or adds collateral. Its tSPY leg has about $3.34 of
  room. It also holds small free amounts of tAAPL, tSPCX and tNVDA that are not locked.

**What this means for the report.** The exact case ("$20 in NVDA and AAPL, only AAPL borrowable") does not
appear on testnet, so it was probably seen in the UI, in chat, or on a local fork. The cause is **not
confirmed**. The likely causes, each consistent with the code, are:

1. **Chat.** The chat `borrow` tool borrows against one named asset only.
2. **One asset not locked.** If the NVDA was free and not locked, the basket counts only AAPL, and the
   "Split" row shows only AAPL.
3. **One leg already at its cap.** As with the testnet vault's tNVDA leg, new borrowing can only go to the other
   legs. A full leg also shows no room for its own asset.
4. **Price or market missing for one leg.** `legOf` gives a leg a value of 0 when `pos.price` is missing.
   `roomOf` caps a leg at its market cash.

Before changing code, the next session should reproduce with the owner's wallet: read `collateralOf`, `idleOf`
and `debtOf` per asset, and ask whether they used chat or the page.

---

## 1. Question 1: one loan against a basket?

### 1.1 Morpho Blue: no

- Morpho's docs ("Market" concept page, docs.morpho.org/learn/concepts/market) say each market pairs "one
  collateral asset with one loan asset", is "isolated", and "Each market operates independently".
  A position is `(marketId, user)`. Health is `collateral x oraclePrice x LLTV / debt` **in that market**, and a
  liquidator can seize only that market's collateral to repay that market's debt.
- `src/adapters/MorphoLendingAdapter.sol` mirrors this. One adapter has one immutable `MarketParams` (one
  `collateralToken`), and `maxDebt` / `healthFactor` are per market.
- So a "basket" can only be several isolated loans **shown** as one. A person can never put up AAPL to save an
  NVDA loan from liquidation, unless they move value themselves: repay the NVDA leg, or lock more NVDA.

### 1.2 Morpho products with multi-collateral

- **Morpho Midnight** (the former "Markets V2", fixed rate): a market accepts a fixed set of several
  collaterals (docs.morpho.org/build/midnight/get-started). It is **live on Base only**, starting with
  cbBTC / USDC. It is not on Robinhood Chain, and it is fixed term rather than open-ended variable.
- **Morpho Vaults (V1 / V2)** are on the lender side and do not give borrowers cross-collateral.
- docs/ROBINHOOD-CHAIN.md and docs/robinhood-assets.json (`infra`) list **Morpho Blue** as the only lending
  venue checked on chain (plus the MetaMorpho factory and the Steakhouse USDG vault).

### 1.3 Other lenders on Robinhood Chain (DefiLlama, December 2, 2026, not verified on chain)

From `https://api.llama.fi/protocols` filtered on chain "Robinhood Chain", category lending:

| Protocol | Robinhood Chain TVL | Model (from DefiLlama's description) | Fit for SaveEZ |
|---|---|---|---|
| Morpho Blue | ~$651M | Isolated markets | The venue we use |
| Lista Lending | ~$4.2M | Vault-allocated lending markets | Not vetted |
| Longbow | ~$1.5M | Curated **isolated** markets on Morpho Blue | Same isolation as Morpho |
| LayerBank | ~$1.3M | "Universal" pooled bank. It **may** allow cross-collateral (Compound-style pools usually do); not confirmed | Not vetted. Stock token listings, oracles and USDG support unknown |
| Native Credit Pool | ~$0.3M | Credit for market makers | No |
| Own | ~$0.1M | CDP minting **eUSD** against tokenized stocks, ETH, LPs. It **may** pool collateral per position; not confirmed | Mints eUSD, not USDG |
| Ripe Protocol | ~$19k | "your entire portfolio ... can back a single loan", lends **GREEN** | Portfolio collateral, but a tiny deployment and lends GREEN, not USDG |
| Borro | ~$45k | Curated **isolated** Morpho Blue markets | Same isolation |
| Others (Zona, Flock Credit, TermMax, Kaskad and more) | < $0.4M each | Various | No |

**Conclusion.** Only Ripe's description states portfolio collateral; LayerBank and Own may support it. All are small, none lends USDG against Robinhood stock tokens at depth that we could confirm, and
none is in the source-of-truth JSON or has passed SaveEZ's provenance checks. Adopting one would mean a new
lending adapter, new deploy-script provenance checks, a risk and legal review, and moving every existing loan.
Not recommended now. CLAUDE.md forbids building our own lending protocol, and a SaveEZ "meta-loan" contract
that pooled positions or lent across markets would be exactly that. So the answer is **isolated markets,
presented as one basket**.

---

## 2. Recommended design: one basket over isolated markets

### 2.1 Model (per person, per vault)

For each borrowable asset `i` with a lending adapter (mainnet: NVDA, SPY, SPCX, GOOGL, AAPL; testnet: the
same five test tokens):

- `value_i` = locked collateral x price (Chainlink feed, as today in `legOf`)
- `maxDebt_i` = `value_i x LLTV_i` (the liquidation line)
- `cap_i` = `maxDebt_i x borrowCapBps / 10000` (the vault's own safety cap, which `_checkCap` enforces per market)
- `safe_i` = `cap_i x (1 - HEADROOM)`, with **HEADROOM = 1%** (new; see 2.3)
- `room_i` = `min(safe_i - debt_i, marketCash_i x (1 - CASH_BUFFER))` if the leg is **usable**, else 0
- **Combined borrow limit** = sum of `safe_i`. **Available** = sum of `room_i`.
- **Health per leg** `h_i` = `maxDebt_i / debt_i` (WAD).
- **Headline health = the weakest leg, `min h_i`**. The aggregate `sum maxDebt / sum debt` is shown only as a
  secondary "average", with a tip.

**Why the weakest leg is the headline.** Liquidation is per market. With NVDA at 0.98 (liquidatable) and AAPL at
3.0, the aggregate reads about 1.5 and looks safe, but NVDA collateral is being seized. Today the page shows the
aggregate as the big number and the weakest as a hint (`collateral-basket.tsx` "Health" Stat). **Swap them.**

**A leg is usable for borrowing** when all of these hold (new `usable` flag and `reason` on `Leg`):

1. It has a lending adapter, and the person has locked collateral in it (or will lock some in the same batch;
   see 2.2).
2. **The price is accepted.** The token's `oraclePaused()` is false, and the feed is no older than the PriceGuard
   limit (26 hours, `maxPriceAgeOf`). The custom-oracle markets (SPCX, GOOGL, AAPL) **revert** while
   `oraclePaused()` is on, when the token feed is older than 349,200 s (97 h) or when USDG/USD is older than
   90,000 s (test/fork/RobinhoodProvenanceFork.t.sol, `test_fork_customOracle_ageLimits_andOraclePause`). The
   NVDA and SPY markets (MorphoChainlinkOracleV2) do **not** refuse a stale or paused price.
   - **Always (recommended, no product trade-off):** exclude a leg whose on-chain oracle would revert
     (`oraclePaused()` true; custom oracle past its limits). Otherwise one such leg undoes the whole batch.
     Also exclude NVDA and SPY while `oraclePaused()` is on, because a corporate action (for example a split)
     makes the old price meaningless.
   - **Owner's choice:** also refuse new borrowing when the feed is older than 26 hours (PriceGuard's limit).
     This switches borrowing off every weekend (feeds are 42 to 48 hours old on Sundays). Alternative: allow it
     with a weekend warning ("This price is from Friday's close. Prices can jump on Monday."). The recommended
     default is the warning plus the Low or Mid level only at weekends. The owner decides.
3. Token transfers are not paused (only matters when the batch also locks stock).
4. The market has cash: `availableLiquidity >= the leg's share + CASH_BUFFER` (CASH_BUFFER = 2%; mainnet markets
   are 85 to 90% utilised, and cash moves between quote and send).

A leg that is not usable still **counts in the health figures** (its debt is real), but gets no new borrow. The UI
says why ("Price paused by the issuer", "Price is older than 26 hours", "Market has only $X to lend").

### 2.2 Borrow: one amount, one signature

1. The person types one amount (or picks Low / Mid / High, as today).
2. `splitBorrow` (existing) splits it across **usable** legs so each ends at the same `debt / safe` ratio.
   This is "in proportion to borrow capacity" with equalised risk: it fills the emptiest legs first, then
   spreads.
3. **Dust rule (new).** Drop any leg whose share is under **$1.00 or under 2% of the amount**, and give its share
   to the others. This saves the gas of a near-empty Morpho call and avoids $0.00 legs. If no split satisfies
   the rule, borrow from the single leg with the most room.
4. **Lock and borrow (new, optional).** When `amount > Available` but the person has free stock (vault idle
   or wallet) in borrowable assets, the panel offers "Lock $X more and borrow". It builds
   `[approve (wallet part)] + multicall([depositStock?, addCollateral(i, ..)..., borrow(i, 0, part_i, me)...])`.
   It locks only what is needed, using the same "fill the emptiest" order. **New buys are never locked
   automatically:** this is the person's explicit choice, shown in the review list ("Lock 0.03 NVDA from your
   vault"). The vault already has `borrow(stock, collateralToAdd, usdc, receiver)`. Using separate
   `addCollateral` calls keeps the review list clear and equally atomic.
5. **One transaction.** `vaultBatch()` folds it into one `multicall` (plus at most one approval per asset for the
   wallet part). The USDG goes only to the connected wallet (`borrowCalls(..., to = me)`), never to an address
   the person types.
6. **High risk:** the existing `raiseCapCall` (setBorrowCapBps 6500) goes first in the same batch, as today.

**N sequential transactions are not needed.** `Multicall` is all or nothing, so there is no half-done borrow.
Keep sequential sending only as a fallback for wallets that refuse `multicall` (none known), and then send the
**safest leg first**.

### 2.3 Headroom and rounding

- Morpho rounds borrow shares **up** (`toSharesUp`), and the adapter's `debtOf` rounds assets **up**
  (`_toAssetsUp`). So after `borrow(x)` the measured debt can be `x + 1` wei. Interest also accrues between the
  quote and the block. A leg filled to exactly `cap_i` therefore reverts `BorrowCapExceeded` (and undoes the
  whole batch), or drifts over its cap within minutes. The testnet tNVDA leg is $0.0006 under its cap now.
- Evidence (morpho-org/morpho-blue `src/Morpho.sol`, `borrow`): "if (assets > 0) shares =
  assets.toSharesUp(...)".
- **Fix (web only):** compute room against `safe_i = cap_i x 0.99`, minus 1 cent. Apply the same rule to "Max",
  the risk levels and the chat `maxBorrowAt` (which already uses 1/101). Show the person "Available" from
  `safe_i`, so what they see is what will go through.
- **Display rounding:** sum the legs in 6-decimal units and floor each leg, so the parts always add up exactly to
  the typed amount (`distribute()` already hands out the rounding dust).

### 2.4 Repay across markets

- **Default split: pay the riskiest first.** This is a waterfall on `debt_i / safe_i`: pay down the leg furthest
  over its target until it matches the next, then the two together, and so on. `splitRepay` already does this
  with the cap, not health. Keep it, but **make it fee-aware (fix).** `EmployeeVault.repay` pays that leg's
  SaveEZ fee (`borrowFeeOwed[stock]`) **first**, so a $5 part on a leg with $0.02 owed in fees lowers the loan by
  only $4.98. Split over `debt_i + fee_i`, and compute "health after" from `toLoan = part - fee_i`. Pro rata is a
  worse default, because it leaves the weakest leg weakest. Offer it only through chat on request.
- **Repay all:** keep `repay(stock, MAX_UINT)` per leg, with the approval at total + 1% + $0.001
  (`repayApprovalAmount`). The vault pulls only `debt + fee` and resets the approval to the adapter.
- **Repay is an exit and is never gated.** Not by attestation, country, `oraclePaused`, a stale price, or
  "usable". `EmployeeVault.repay` never reads the oracle (it calls `accrue`, `debtOf` and Morpho `repay`, and
  none of these price collateral), so a repay batch works even while the AAPL oracle reverts. A test must
  prove it (section 4.1).

### 2.5 Rebalance (new, no contract change)

Today a person cannot save a weak leg with spare room on another leg, except by bringing their own USDG.
Rebalancing moves debt from the weakest leg to legs with room in **one** batch:

```
[ approve(USDG, vault, x) ]                 // only if the allowance is too small
multicall([
  borrow(strong_j, 0, part_j, me) ...,       // USDG to the person's own wallet
  repay(weak_i, x)                           // the vault pulls x from the person's wallet (msg.sender)
])
```

- The borrows run first and send USDG to the person's wallet, then `repay` pulls the same amount back. The
  wallet ends exactly where it started, and a **zero starting balance works**. Only the USDG allowance to the
  person's own vault must be in place (an approval step before the batch when it is too small).
- Total debt rises by the fee built up on the weak leg, because `repay` pays that fee first out of `x`. So the
  weak leg's loan falls by `x - fee` while the strong legs rise by `x` in total. The UI states it.
- It is all or nothing. The `_checkCap` on each borrowing leg still applies.
- It is offered only when every borrowing leg is usable, and it is never automatic (no forced action).
- **Gating:** it contains a borrow, so it follows borrow's rules (attestation, country check, usable legs). It
  is **not** an exit. Plain repay stays ungated.
- Copy: "Move $X of your NVDA loan to your SPY and AAPL loans. Your weakest health goes from 1.18 to 1.62. You
  pay the $0.01 fee built up on the NVDA loan."

### 2.6 Adding and taking out collateral

- **Add:** the existing multi-asset "Add collateral" tab (one batch: deposit from wallet if needed, then
  `addCollateral` per asset). Add a "Make my weakest loan safer" quick fill that targets the lowest-health leg.
- **Take out / unlock:** stays per asset (the person chooses which stock), but shows per asset "You can unlock up
  to X now" = `collateral_i - debt_i / (LLTV_i x borrowCapBps) / price` (rounded down, with the 1% headroom). It
  explains when the loan blocks it ("Your NVDA loan needs this collateral. Repay $Y first, or unlock less.").
- **Paused or old price:** with debt open, Morpho itself refuses `withdrawCollateral` on a custom-oracle market
  whose `price()` reverts. `withdrawCollateral` ends with `require(_isHealthy(marketParams, id, onBehalf), ...)`,
  which reads the oracle when borrow shares are not zero, and `_checkCap` reads `maxDebt` as well. SaveEZ cannot
  unblock this and must not pretend it can. Free (unlocked) stock is never affected: `withdraw` takes idle first
  and touches the market only for the remainder.
- **The way out on a paused leg is to repay that loan in full, then unlock.** Morpho's `_isHealthy` starts with
  "if (position[id][borrower].borrowShares == 0) return true;" before it reads the oracle
  (morpho-org/morpho-blue `src/Morpho.sol`), and `_checkCap` returns early when `debt == 0`. So once that leg's
  loan is repaid (repay never reads the oracle), all of its collateral comes out even while the price is paused.
  Copy: "The price for AAPL is paused by the issuer, so locked AAPL can only come out once the AAPL loan is
  repaid. Repay it in full to take everything, or wait for the price to return. Free AAPL can be withdrawn now."

### 2.7 Emergency rule and keeper

- **Today:** `Payroll.EmergencyRule { stock, sipBps, healthThreshold, maxSlippageBps }`. At claim, if
  `vault.healthFactor(rule.stock) <= threshold`, the whole SIP share buys `rule.stock` and locks it as collateral
  (`depositStockAsCollateral`). `emergencyActive` uses try/catch, so an oracle revert makes the rule silently not
  fire.
- **v1 (no contract change), recommended now:**
  - The rule card defaults "Protect the loan on" to the **weakest leg**, and shows a warning when the protected
    stock is no longer the weakest: "Your rule protects SPY, but NVDA is now your weakest loan (1.21). Switch the
    rule to NVDA?" One click re-signs `setEmergencyRule` with the same share, threshold and slippage.
  - It shows each leg's health next to the threshold, so the person sees which loan would trigger it.
  - It says plainly that the rule cannot fire while that asset's price is paused or too old (the share is then
    paid in USDG, which is already the contract behaviour).
- **v2 (optional, Payroll v3, testnet first):** "protect my weakest loan". See section 4.2. It adds complexity to
  the claim path, so only do it if v1 nudges prove insufficient.
- **Keeper:** the keeper has no loan powers (`web/lib/server/keeper.ts` handles SIP buys and sell orders only)
  and must not get any. It must never repay, rebalance or lock for the person (no forced repayment, nothing locked
  automatically). It may send **off-chain notices** (health below 1.25 on any leg) if notifications exist later.

### 2.8 Fees

- The borrow fee is per leg (`borrowFeeOwed[stock]`, 10 bps a year on that leg's debt, immutable, paid on repay
  before the loan). Splitting a loan across N legs costs **exactly the same** in total as one loan of the same
  size: `sum(debt_i x 10 bps x t) = total x 10 bps x t`, up to 1 wei of flooring per leg per accrual.
- Show one combined fee: `sum borrowFeeOf(i)` (`p.totalBorrowFees` already does this). No new fee and no fee on
  rebalancing, except the fee already built up on the leg being repaid.
- Morpho interest differs per market (each has its own utilisation). Show the debt-weighted average rate (as
  today), plus each leg's rate in the per-leg table.

### 2.9 Markets with too little cash

- `roomOf` already caps at `availableLiquidity`. Add the 2% CASH_BUFFER and refresh liquidity right before sending
  (wagmi refetch).
- If the typed amount is more than the total available because of cash, say so ("The lending markets can lend
  only $X right now"). Never route around it to other venues.
- If the cash drops between quote and send, the batch reverts with no partial borrow. `txError.ts` should map
  Morpho's `insufficient liquidity` revert to: "A lending market ran short of cash just now. Nothing was
  borrowed. Try a smaller amount."

### 2.10 UI copy (plain, short, no em dashes)

- Panel title: "Borrow against all your collateral"
- Under the amount: "We split it across your locked stocks so each loan has the same safety."
- Split row tip: "Each stock is its own loan at Morpho. If one stock falls a lot, only that loan can be
  liquidated."
- Health stat: label "Weakest loan", value "1.42 (NVDA)", hint "Average 1.80". Tip: "Each stock is a separate
  loan. The weakest one is liquidated first, so watch it."
- Excluded leg: "AAPL is left out of this borrow: its price is paused by the issuer. You can still repay."
- Lock and borrow: "You need $4.10 more collateral. Lock 0.02 NVDA from your vault and borrow in one step?"
- Rebalance: "Move part of your NVDA loan to your other loans" (detail as in 2.5).
- Liquidation cost, **per market, not one number (fix).** Morpho's liquidation incentive factor is
  `min(1.15, 1 / (1 - 0.3 x (1 - LLTV)))` (`MAX_LIQUIDATION_INCENTIVE_FACTOR = 1.15e18`,
  `LIQUIDATION_CURSOR = 0.3e18` in morpho-org/morpho-blue `src/libraries/ConstantsLib.sol`; formula in
  `Morpho.liquidate`). The liquidator seizes collateral worth the repaid debt times that factor. At LLTV 0.625
  (NVDA, SPCX, GOOGL, AAPL) the factor is 1.127: about **12.7% of the debt repaid**, which is about **11.3% of the
  collateral taken**. At LLTV 0.77 (SPY) it is 1.074: about 7.4% of the debt, or 6.9% of the collateral taken.
  The page currently says "A liquidation costs about 12.7% of the collateral taken" for every asset. Suggested
  copy: "If this loan is liquidated, you lose about 11% of the collateral taken (about 7% for SPY)."
- Always: "No repayment date. Repay any amount, any time."

---

## 3. Risks and edge cases

| Case | What happens | Handling |
|---|---|---|
| One leg liquidatable, others fine | Morpho liquidates only that leg's collateral (up to the whole leg; Morpho Blue has no close factor). Other legs are untouched. | Headline = weakest leg. Danger notice names the leg. Offer "Repay this loan", "Lock more X" and "Rebalance" (2.5). Never claim the basket protects a leg. |
| Correlated drop (all stocks gap down on Monday) | Equal-ratio splitting means all legs approach the line together, so several can be liquidated at once. | Show "survives about a Y% fall of every stock" (the weakest leg's drop). Keep the 50% default cap, and High at 65% only on request. The weekend gap warning stays. Diversification only helps for uncorrelated moves; SPY and NVDA are highly correlated. |
| One leg's oracle reverts (custom oracle: oraclePaused, token feed > 97 h, USDG/USD > 25 h) | Any batch touching that leg's borrow or unlock reverts entirely. `healthFactor` reverts, so the UI loses that leg's health, and `emergencyActive` returns false. Liquidations on that market also stop. | Exclude the leg from borrow, rebalance and unlock batches. Show "price paused". Read `oraclePaused()` and feed age client-side and fall back to the last known health with a "stale" badge. Repay is unaffected. |
| NVDA / SPY markets on a stale weekend price | MorphoChainlinkOracleV2 does not refuse, so borrowing at Friday's price is possible. | App-side refusal on feed age > 26 h or `oraclePaused`, as PriceGuard does for buys. Repay and withdraw are never refused. |
| Partial failure | Not possible inside one `multicall` (all or nothing, `test_batchIsAllOrNothing`). Approvals are separate transactions before it. | If the approval lands but the batch fails, nothing moved. The allowance is to the person's own vault only. The UI retries the batch. |
| A leg at or over its own cap (interest, rounding or any price fall) | A normal state, not an error: the cap is SaveEZ's own safety line, well inside Morpho's liquidation line. Further borrow or unlock on that leg reverts. Borrowing on other legs still works. | `roomOf` gives 0 for that leg (already). The 1% headroom covers rounding and a few days of interest only; a 1% price fall also takes a full leg over its cap. Show "Full" on that leg, with "Repay or lock more to unlock". |
| Market cash shrinks between quote and send | The batch reverts. | 2% cash buffer, refetch before send, clear error copy. |
| Dust legs | Tiny borrows cost gas, and $0.00 legs look broken. | $1 or 2% minimum per leg (2.2). |
| Transfers paused or account blocked by the issuer | Locking from the wallet or vault fails. Morpho positions themselves keep working. | Exclude from lock and borrow (lock-and-borrow); repay unaffected. |
| Liquidation leaves fee state | `_accrueBorrowFee` zeroes the fee when debt is 0, so a fully liquidated leg's unpaid fee is dropped (existing behaviour). | Nothing new. |
| Gas | Each extra leg adds one Morpho `borrow` (plus a one-time `setAuthorization` for a new adapter) inside the same transaction. On an L2 the cost per leg is small, but it is not zero. | Dust rule. Measure with `forge test --gas-report` on the multi-leg test, and show the network row as today. With 5 legs at most, the batch stays far below block limits. |
| Wallet without multicall-friendly UX | Some wallets show `multicall` as opaque calldata. | The ReviewPanel lists every inner step (already labelled per call). Agent API steps carry the same labels. |

---

## 4. Implementation plan

### 4.1 Contracts: no change required

Everything in section 2 uses existing functions: `multicall`, `borrow`, `repay`, `addCollateral`,
`depositStock`, `removeCollateral`, `withdraw`, `setBorrowCapBps`, `healthFactor`, `borrowLimit`,
`borrowFeeOf`. No new owner or admin power, no pooled funds, fees unchanged.

**New Foundry tests (add even without a contract change; they pin the behaviour the web relies on):**

`test/Multicall.t.sol` (local, mocks):

- `test_borrowAcrossThreeMarkets_equalShareOfCap`: lock three assets, run one `multicall` with three borrows sized
  by the TS `splitBorrow` maths, and assert each leg's `debt / borrowLimit` agrees within 1 wei-ish tolerance.
- `test_borrowOverCap_revertsWholeBatch` and `test_borrowWithOnePercentHeadroom_passesAfterInterest`:
  `_checkCap` reverts only when debt is **above** the limit, so a borrow at exactly the limit may pass on mocks.
  Fill one leg to the limit, `vm.warp(+1 hours)` so interest accrues, then run a batch that borrows 1 unit more on
  that leg plus a valid borrow on another leg. Assert `BorrowCapExceeded` and that the other leg's borrow was
  undone too. With 1% headroom, warp and assert the leg is still under its cap.
- `test_batchWithRevertingOracleLeg_revertsAll` and `test_batchWithoutThatLeg_succeeds`: a mock oracle whose
  `price()` reverts.
- `test_repayAllLegs_whileOneOracleReverts`: **exit check**. Repay of every leg succeeds with a reverting
  oracle on one leg.
- `test_withdrawIdle_whileOracleReverts`: free stock comes out. Locked stock on that leg with open debt does not
  (documented, Morpho's own check).
- `test_repayInFull_thenUnlockAll_whileOracleReverts`: the way out on a paused leg. Repay the leg with
  `MAX_UINT`, then `removeCollateral` and `withdraw` everything with the oracle still reverting. This needs the
  real Morpho bytecode (`test/fixtures/morpho.hex`), not a mock market, so `_isHealthy` is exercised.
- `test_rebalance_borrowStrongRepayWeak_oneBatch`: owner wallet starts with 0 USDG and an allowance in place.
  Borrow to the owner, then repay the weak leg. Assert weak-leg health up, strong-leg debt up by `x`, weak-leg
  debt down by `x - fee`, and the wallet back to exactly 0.
- `test_repaySplit_feeIsPaidFirstPerLeg`: two legs with fees owed. Assert `debt reduction = part - fee` per leg.
- `test_lockAndBorrow_inOneBatch_neverLocksUnchosenStock`: idle stock of a third asset stays idle.

`test/fork/BasketFork.t.sol` (new, `FOUNDRY_PROFILE=fork`, mainnet fork via the real deploy script as in
`DeployRobinhoodFork`):

- Deploy SaveEZ on the fork, buy NVDA and AAPL into a vault (or `deal`), lock both, and run one `multicall`
  borrow across the real NVDA (MorphoChainlinkOracleV2) and AAPL (custom oracle) markets.
- `vm.warp` so the AAPL token feed is 98 h old (reuse `_staleFeed` from `RobinhoodProvenanceFork`). Assert a batch
  including AAPL reverts, a batch with NVDA only succeeds, and repay of both legs succeeds.
- Mock `oraclePaused()` true on AAPL and assert the same three outcomes.
- Rebalance on real markets with real interest accrual over `vm.warp(7 days)`.

### 4.2 Optional contract change (later, only if v1 nudges are not enough): Payroll v3 weakest-loan rule

- **Change:** allow `setEmergencyRule(address(0), sipBps, threshold, slippage)` to mean "the weakest loan".
  Add a view `function weakestLoan(address employee) public view returns (address stock, uint256 health)` that
  iterates `factory.allStocks()`, keeps only those with `lendingAdapterOf != 0` and non-zero
  `EmployeeVault.debtOf`, reads `healthFactor` in `try/catch` (skipping legs whose oracle reverts) and returns the
  minimum. `emergencyActive` and `claim` use `weakestLoan` when `rule.stock == address(0)`. `_requireBorrowable`
  stays for explicit stocks.
- **Bounds:** at most 21 stocks to scan, 5 with adapters. Solidity has no immutable arrays, so keep the
  borrowable stocks in a storage array written once in the constructor (no setter). Then the claim path does not
  loop over invest-only assets.
- **Safety:** no new power. It still only buys with the employee's own salary share and locks it in their own vault
  via `depositStockAsCollateral`, and the emergency leg still uses `priceGuard.minOut`.
- **Tests:** the weakest is chosen correctly, a reverting-oracle leg is skipped, no loans means the rule is
  inactive, a tie goes to the larger debt, and the existing Payroll emergency tests pass unchanged for explicit
  stocks. Fork: two legs, one pushed under the threshold by a price mock.
- **Cost:** Payroll is not upgradeable, so this means a new Payroll deployment. On testnet that is a full
  `script/DeployRobinhoodTestnet.s.sol` run (new addresses; then `forge build` and
  `python web/scripts/gen-abis.py`). Mainnet only through the user's own deployment (CLAUDE.md), after audit.

### 4.3 Web changes, file by file

| File | Change |
|---|---|
| `web/lib/basket.ts` | Add `HEADROOM_BPS = 100`, `CASH_BUFFER_BPS = 200` and `MIN_LEG_UNITS = 1_000_000n`. Add `usable?: boolean` and `fee?: bigint` to `Leg`. `roomOf` uses `safe` and the cash buffer and returns 0 when not usable. `summarize` returns `weakest` and `weakestIndex`. `splitBorrow` applies the dust rule. `splitRepay` is fee-aware. New `splitRebalance(legs, capBps)` returns `{ from: i, x, to: bigint[] }`. New `lockNeeded(amount, legs, free)` for lock and borrow. Unit tests in `basket.test.ts` for each rule, including "parts sum exactly to the amount". |
| `web/lib/actions.ts` | `legOf` fills `usable` and `reason` from price age, `oraclePaused`, liquidity and transfers. New `rebalanceCalls(vault, parts, from, x, me)` and `lockAndBorrowCalls(...)`. Liquidation incentive helper `liquidationBonusPct(lltv)`. `LEVELS` and `maxBorrowAt` use the shared headroom. |
| `web/lib/usePortfolio.ts` | Read `oraclePaused()` per token (already done for PriceGuard elsewhere; add it to the asset calls) and expose `priceAge`. Mark a leg's `health` stale when `healthFactor` reverts (keep the last value, plus a flag). |
| `web/components/collateral-basket.tsx` | Headline "Weakest loan" plus the average. Per-leg table (asset, locked, loan, health, room, rate, status). Excluded-leg notices. "Lock and borrow" option. "Rebalance" action (in the Repay tab, "Make my weakest loan safer"). Per-market liquidation cost copy. Max uses `safe`. |
| `web/app/(app)/borrow/page.tsx` | Emergency rule defaults to the weakest leg, with a "switch" nudge and each leg's health. "Take assets out" shows "You can unlock up to X now" and the paused-price copy. |
| `web/lib/txError.ts` | Map `BorrowCapExceeded`, Morpho insufficient liquidity and oracle reverts to the copy in 2.9 and 2.6. |
| `web/app/(app)/risk/page.tsx` | Per-leg liquidation price and drop, and the per-LLTV liquidation cost. |
| `web/lib/chat/tools.ts` | `borrow` gets `asset` = a symbol **or** `"all_collateral"` (default when the person does not name a stock). Description: "split across every locked asset so each has the same safety". New `rebalance` tool (no parameters except an optional amount). `lock` accepts several assets (array) or `"weakest"`. |
| `web/lib/chat/buildCalls.ts` | Basket branch of `borrow()` reusing `splitBorrow`, `lockNeeded` and `borrowCalls`, refusing below the chosen risk level using the **weakest** leg's health after. `rebalance()` builder. Fee-aware `repay()` split. `maxBorrowAt` for the basket. Tests in `buildCalls.test.ts`, including the oracle-paused exclusion and "never locks an unchosen asset". |
| `web/lib/server/agent/prepare.ts`, `tools.ts`, `a2a.ts`, MCP route, `docs/AGENTS-API.md`, `web/app/llms.txt` | New `prepare_borrow` (`asset` symbol or `"all_collateral"`, `usdg`, `risk`, optional `attested`), `prepare_repay` (`asset` or `"every_loan"`, `usdg` or `all`), `prepare_lock`, `prepare_rebalance`. **Unsigned transactions only**: same `steps` / `walletSendCalls` shape, no keys, no signing, no broadcasting. `prepare_repay` (and an unlock or withdraw tool, if one is added) goes into `EXIT_TOOLS` so neither attestation nor the country check ever blocks it. `prepare_rebalance` contains a borrow, so it is **not** an exit and is gated like `prepare_borrow`. Borrow, lock and rebalance follow the `attested` convention of `prepare_buy` (built but marked not confirmed without it; `attested: false` prepares nothing). Receivers are always the caller's own wallet; no input takes a receiver address. Rate limits as other `prepare_*`. Tests in `surface.test.ts` and a new `prepare-borrow.test.ts`. |
| `web/lib/server/geo.ts` (no change) | Confirm the transaction routes for borrow and lock use `geoGuard`, and repay does not. |

### 4.4 Testnet-only rollout

1. **Web-only phase (no redeploy):** ship 4.3 against the current testnet deployment
   (`deployments/robinhood-testnet.json`, the 5 markets with 1,000,000 tUSDG each). Click-test:
   - Lock tNVDA and tAAPL, borrow one amount, and check one transaction with two Morpho `Borrow` events of equal
     ratio.
   - Max borrow, then wait an hour and borrow again: no `BorrowCapExceeded`.
   - Rebalance from a full leg, using a vault like `0x0e92...153a`, whose tNVDA leg is at its cap.
   - Repay across legs, including fees.
   - The operator raises `setOraclePaused(true)` on a test token (TestnetStockToken has this setter). The app must
     exclude that leg from borrow and still allow repay. Note: testnet `FeedOracle` ignores the pause, so the
     on-chain revert is only reproduced in the fork test.
2. **Foundry:** `forge test` (local multi-leg tests) and
   `$env:FOUNDRY_PROFILE="fork"; forge test; $env:FOUNDRY_PROFILE=$null` (BasketFork).
3. **Optional Payroll v3 phase:** only if chosen. Full testnet redeploy with
   `script/DeployRobinhoodTestnet.s.sol` (it refuses any chain but 46630), then `forge build` and
   `python web/scripts/gen-abis.py`. Old testnet vaults and loans stay on the old contracts, so tell testers.
4. **Mainnet:** never deployed by an assistant. The web phase needs no mainnet contract change. Payroll v3 would
   be part of the user's own mainnet deployment after audit (docs/MAINNET.md, docs/SECURITY-CHECKLIST.md entry
   with an owner).

---

## Sources

- Code: `src/EmployeeVault.sol`, `src/adapters/MorphoLendingAdapter.sol`, `src/interfaces/IAdapters.sol`,
  `src/Payroll.sol` (EmergencyRule, `emergencyActive`, `claim`, `executeSip`), `src/adapters/ChainlinkPriceAdapter.sol`
  (`FeedOracle`), `src/mocks/TestnetMocks.sol`, `script/DeployRobinhoodTestnet.s.sol` (`_deployMarkets`),
  `test/Multicall.t.sol`, `test/fork/RobinhoodProvenanceFork.t.sol`, `web/lib/basket.ts`, `web/lib/batch.ts`,
  `web/lib/actions.ts`, `web/lib/usePortfolio.ts`, `web/lib/health-margin.ts`, `web/components/collateral-basket.tsx`,
  `web/app/(app)/borrow/page.tsx`, `web/lib/chat/tools.ts`, `web/lib/chat/buildCalls.ts`, `web/lib/server/agent/prepare.ts`.
- Data: docs/robinhood-assets.json (`infra`, `morphoMarket` of NVDA, SPY, SPCX, GOOGL, AAPL), docs/ROBINHOOD-CHAIN.md,
  deployments/robinhood-testnet.json, testnet RPC reads (December 2, 2026).
- Morpho market concept: https://docs.morpho.org/learn/concepts/market/
- Morpho Blue source: https://github.com/morpho-org/morpho-blue/blob/main/src/Morpho.sol (`_isHealthy` returns true
  at zero borrow shares before reading the oracle; `borrow` uses `toSharesUp`; `withdrawCollateral` requires
  `_isHealthy`; `liquidate` incentive formula) and
  https://github.com/morpho-org/morpho-blue/blob/main/src/libraries/ConstantsLib.sol (`MAX_LIQUIDATION_INCENTIVE_FACTOR
  = 1.15e18`, `LIQUIDATION_CURSOR = 0.3e18`)
- Morpho Midnight (multi-collateral, fixed rate, Base): https://docs.morpho.org/build/midnight/get-started/ and
  https://cointelegraph.com/news/morpho-midnight-fixed-rate-lending-base
- Morpho V2 announcement (multi-collateral intent): https://morpho.org/blog/morpho-v2-liberating-the-potential-of-onchain-loans/
- DefiLlama protocol list (Robinhood Chain lenders): https://api.llama.fi/protocols (the HTML page
  https://defillama.com/protocols/lending/robinhood-chain refused automated access)
- Longbow (isolated Morpho markets on Robinhood Chain): https://defillama.com/protocol/longbow
