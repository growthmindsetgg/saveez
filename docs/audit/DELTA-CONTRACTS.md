# SaveEZ delta audit: contracts (29 November 2026)

This is an independent review of the contracts as they are now. It focuses on code written or rewritten after the
first contracts audit. The findings were formed before reading `docs/audit/*`; the comparison is at the end.

## Scope and method

**Primary scope, reviewed line by line:**
- `src/SipRouter.sol` (v2)
- `src/PriceGuard.sol`
- `src/libraries/FeePush.sol` and every fee path that uses it
- `src/EmployeeVault.sol` (fee reserve, `UseStopEarning`, `claimFees`)
- `src/Payroll.sol` (`runSchedule`, emergency leg, `minOuts`)
- `src/adapters/UniswapV3SwapAdapter.sol`
- `script/DeployRobinhood.s.sol`

**Secondary scope:** `VaultFactory`, `GiftBox`, `MorphoLendingAdapter`, `ERC4626YieldAdapter`,
`ChainlinkPriceAdapter`.

**Method.**
- Manual review.
- Unit PoCs on the real Morpho Blue bytecode the test suite already uses.
- Two read-only fork PoCs against Robinhood Chain. One deploys with the real `DeployRobinhood.deploy()` on a local
  fork; nothing is sent.
- Read-only `cast` calls against the public RPC:
  - the custom oracle's bytecode;
  - `oraclePaused()`, `uiMultiplier()` and the EIP-1967 beacon slot of the tokens;
  - the feed owners;
  - QuoterV2 quotes;
  - `eth_call` probes for TSTORE/TLOAD, PUSH0 and MCOPY, all supported on chain 4663.
- A diff of the script's 22 asset rows and infrastructure addresses against `docs/robinhood-assets.json`. All match.

No source file was modified.

**PoCs.**
- `test/audit/delta/DeltaPoC.t.sol`: 7 unit tests.
- `test/audit/delta/DeltaOraclePausedFork.t.sol` and `test/audit/delta/DeltaProvenanceFork.t.sol`: fork tests. They
  are skipped unless `FOUNDRY_PROFILE=fork`, so a plain `forge test` stays offline.

```powershell
forge test --match-path "test/audit/delta/*"
$env:FOUNDRY_PROFILE="fork"; forge test --match-path "test/audit/delta/*Fork*"; $env:FOUNDRY_PROFILE=$null
```

**Results on 29 Nov 2026:** with the default profile, 7 passed and 2 skipped (the fork tests). Under the fork profile,
both fork tests passed.

## Summary

| Severity | Count | IDs |
|---|---|---|
| Critical | 0 | |
| High | 0 | |
| Medium | 2 | D-C-01, D-C-02 |
| Low | 7 | D-C-03 to D-C-09 |
| Info | 6 | D-C-10 to D-C-15 |

**No way out of someone else's vault.** No finding lets anyone take money out of someone else's vault, and no admin
path to vault funds was found.

**What the two Mediums have in common.** Both concern guarded buys that run without the user signing that exact buy:
- recurring plans run by the keeper or an executor;
- the Payroll emergency leg.

These buys can fill well below fair value in conditions the guard does not recognise.

| ID | Severity | Title |
|---|---|---|
| D-C-01 | Medium | PriceGuard ignores the token's `oraclePaused()` corporate-action flag |
| D-C-02 | Medium | Keeper is an immutable hot key with default access to every plan |
| D-C-03 | Low | A late run lets a second buy follow seconds later |
| D-C-04 | Low | Provenance checks for invest-only assets are string checks |
| D-C-05 | Low | Partial `stopEarning` shrinks the earn-fee base |
| D-C-06 | Low | Emergency rule with slippage below the pool fee is accepted and never fires |
| D-C-07 | Low | Recurring-buy floor ignores the pool fee (1% tier assets often fail) |
| D-C-08 | Low | Deploy knobs a deployer can set badly |
| D-C-09 | Low | Borrow fee skipped by repaying at Morpho directly |
| D-C-10 | Info | Custom Morpho oracle applies `uiMultiplier` twice |
| D-C-11 | Info | Cancel and re-create skips the spacing rule |
| D-C-12 | Info | Anyone can add entries to an employee's run list |
| D-C-13 | Info | Fees owed to a blocklisted fee recipient are stuck |
| D-C-14 | Info | GiftBox keeps its own price check |
| D-C-15 | Info | No sequencer feed; 26-hour price window |

---

## D-C-01 (Medium): PriceGuard ignores the token's `oraclePaused()` corporate-action flag

**Severity.** Medium.
- Likelihood: low. It needs a corporate-action window with a wrong feed value, plus a pool that fills badly in that
  window: a thin or stale pool, or a trigger that moves the pool itself.
- Impact: high. The user's `maxSlippageBps` no longer bounds the loss, because it is measured from a wrong price.

**Where.**
- `src/PriceGuard.sol:72-79` (`checkedPrice`), `:83-86` (`minOut`) and `:109-123` (`priceStatus`).
- Consumers: `src/SipRouter.sol:277` and `src/Payroll.sol:560-562`.
- The same gap is in `src/GiftBox.sol:279-284` and in the display quotes (`PriceGuard.quote`, `SipRouter.quoteAtOracle`,
  `GiftBox.quoteAtOracle`).
- Off chain, nothing in `web/` reads `oraclePaused` either (grep), so the keeper does not skip these runs.

**Description.**
- Robinhood stock tokens expose `oraclePaused()`. Robinhood raises it around corporate actions such as splits and
  multiplier updates, when the feed value may not be right (`docs/ROBINHOOD-CHAIN.md:192-194`).
- The custom oracle behind the SPCX, GOOGL and AAPL Morpho markets reads this flag (selector `0x7706ba52` is in its
  bytecode) and refuses to price while it is on.
- `PriceGuard` checks only the age of the price. During such a window it returns a floor computed from whatever the
  feed says, as long as the timestamp is fresh.
- `docs/SECURITY-AUDIT.md:297` calls the flag "advisory". The point here is that the market oracle next to it treats it
  as binding, and honouring it costs one `staticcall`.

**Failure scenario.** The numbers are illustrative: the PoC proves that the guard ignores the flag, not the size of any
particular feed error.
1. During a reverse split or multiplier update, the feed briefly reports twice the real value of one token, with a fresh
   timestamp, and the token sets `oraclePaused() = true`.
2. The keeper runs Alice's due plan: 1,000 USDG at 1% slippage. The floor `minOut` is 4.95 tokens, half of the fair
   9.9.
3. In that window the pool is also off: either the party running the trigger pushes it, or nobody has arbitraged thin
   weekend liquidity yet.
4. The buy fills at 5 tokens and passes every check.

The Payroll emergency leg and gift openings behave the same way.

**Proof.**
- Unit test `DeltaGuardPoC.test_D_C_01_oraclePausedIgnored_guardedBuyAtHalfValue`. The guard reports `ok`, the floor
  is 4.95e18, and the keeper's buy fills 5e18 for 1,000 USDC at a fair price of 100.
- Fork test `DeltaOraclePausedFork.test_D_C_01_fork_morphoOracleHonoursPause_priceGuardDoesNot`. On the real deployment
  with `SPCX.oraclePaused()` mocked to true:
  - the SPCX market oracle reverts;
  - `PriceGuard.minOut` still returns a value;
  - `SipRouter.executePlan` buys on the real Uniswap v3 pool.

**Fix.** Refuse guarded prices while the token says its oracle is paused. A low-level call keeps assets without the
function working:

```solidity
// PriceGuard.checkedPrice, after checkSequencer():
(bool ok, bytes memory ret) = asset.staticcall(abi.encodeWithSignature("oraclePaused()"));
if (ok && ret.length >= 32 && abi.decode(ret, (uint256)) != 0) revert OraclePaused(asset);
// priceStatus: report the same flag (ok = false) so the app and the keeper skip the run.
```

Apply the same check in `GiftBox._buyInto`, or route GiftBox through `PriceGuard` (D-C-14).

**Plain language:** when Robinhood flags a stock's price feed as unreliable, SaveEZ keeps using it for automatic buys,
so a buy can go through at a bad price.

## D-C-02 (Medium): The keeper is an immutable hot key with default access to every plan and no rotation

**Severity.** Medium.
- Likelihood: low to medium. The keeper key sits on a server and signs around the clock.
- Impact: medium. It reaches every due plan of every user who did not opt out. Per buy, the loss is up to that plan's
  `maxSlippageBps` (app default 1%, contract cap 10%) plus any gap between oracle and pool, on every slot, until each
  user acts.

**Where.**
- `src/SipRouter.sol:49` (`keeper` is immutable), `:165`, and `:298-300` (`canExecute`, with the opt-out model in
  `keeperBlocked`).
- `script/DeployRobinhood.s.sol:238`, `:250`, `:292` and `:341`: any non-zero address is accepted as keeper.

**Description.**
- The first audit's M-01 was closed by letting only the user, the keeper or an approved executor trigger a buy.
- The keeper is on by default for everyone and fixed forever.
- The trigger chooses the exact moment of the buy: any time after `nextBuyAt`, and slots are public. D-C-03 makes this
  worse, because a late run lets a second buy follow at once. A trigger can also act on both sides of the trade.
- A leaked key therefore reopens the M-01 sandwich for the whole user base: push the pool, run every due plan, sell
  back.
  - On a first-come-first-served sequencer, the three steps are sent back to back.
  - If the chain supports EIP-7702 delegation, the keeper EOA could run them atomically in one transaction.
- Nothing on chain can retire the key. Each user has to call `setKeeperAllowed(false)` themselves.

**Failure scenario.** The keeper server is compromised. For each slot, the attacker moves the pool to just above the
plan's floor and calls `executePlan` for every due user. This takes about 1% (the default) to 10% of each buy, every
week. It stops only after a redeploy and a migration of every user.

**Proof.** `DeltaGuardPoC.test_D_C_02_compromisedKeeper_extractsSlippageFromEveryDuePlan`:
- three users at 10% slippage each lose about 0.99 of 10 tokens on one slot;
- the next slot can be hit the same way;
- `keeper()` cannot change.

**Fix.** Ordered from least to most change to the product rules.
1. **Fits the current rules.** Give the keeper a tighter fixed slippage than the user's own, for example:
   `uint16 slip = msg.sender == keeper ? uint16(Math.min(p.maxSlippageBps, KEEPER_MAX_SLIPPAGE_BPS)) : p.maxSlippageBps;`
   with a constant such as 150 bps. This bounds what a leaked key can take per buy.
2. **Fits the current rules.** Have `DeployRobinhood` refuse a keeper equal to the deployer or the fee recipient, and
   document that the keeper must be a dedicated key.
3. **Needs a rule change** (the rule today is "keeper on unless the person switches it off"). Make keeper access opt-in,
   so a compromise only reaches users who chose the bot.
4. **Needs a rule change** (it adds an operator role, although that role cannot move funds). Deploy the keeper as a
   minimal forwarder contract that can only call `executePlan`. A timelocked multisig could then rotate or switch off
   its operator.

**Plain language:** if the automatic-buy bot's key ever leaks, the thief can make everyone's automatic buys a bit worse
every week, and that cannot be switched off without a new deployment.

## D-C-03 (Low): A late run moves the plan only to the very next slot, so a second buy can follow seconds later

**Severity.** Low.
- Likelihood: high for daily plans. Sunday's slot cannot run on the frozen weekend price, so it runs when Monday's
  first update arrives, and Monday's own slot follows a few hours later.
- Impact: low to medium. No more than the plan's total is ever spent. But a missed slot is caught up instead of
  skipped, which goes against the product rule, and the window a trigger can exploit doubles (D-C-02).

**Where.** `src/SipRouter.sol:261-262` (`missed`/`next`). The comments at `:18-19` ("at most once per interval") and
`:258-260` are contradicted.

**Description.** `next = nextBuyAt + (missed + 1) * interval` is the first slot after now. A run at
`nextBuyAt + interval - 1` gives `missed = 0` and `next = nextBuyAt + interval`, which is due one second later. Two buys
of the same plan then land one second apart.

**Proof.** `DeltaGuardPoC.test_D_C_03_lateRunThenNextSlot_twoBuysOneSecondApart`: a daily plan, a run one second before
the next slot, then a second run one second later. `runsDone` is 2 and `lastBuyAt` is one second after the first buy.

**Fix.** Treat a slot that is more than half an interval old as missed (skipped), so two buys are always at least half
an interval apart:

```solidity
uint256 missed = (block.timestamp - p.nextBuyAt) / p.interval;
uint256 slot = p.nextBuyAt + missed * p.interval;            // latest slot reached
if (block.timestamp - slot > p.interval / 2) revert NotDueYet(slot + p.interval); // too late: skipped
uint40 next = uint40(slot + p.interval);
```

**Plain language:** if a buy runs late, the next one can run straight after it, so a plan can buy twice within
seconds.

## D-C-04 (Low): Deploy provenance for invest-only assets is a set of string checks a look-alike passes

**Severity.** Low.
- Likelihood: very low. It needs a wrong address in the script: a typo, a bad merge or a tampered file. Today all 22
  rows and the infrastructure addresses match `docs/robinhood-assets.json` exactly (diffed for this audit).
- Impact: critical and permanent. Vaults would buy a fake token, priced by a fake feed, from a fake pool, and the asset
  list can never change.

**Where.**
- `script/DeployRobinhood.s.sol:377-390` (`checkFeedBinding`: description, decimals, answer, symbol, decimals).
- `:393-407` (`checkPool`: canonical factory plus liquidity).
- `:111` (`STOCK_TOKEN_REGISTRY` is declared but never checked).

**Description.**
- For the 5 borrowable assets, the hard-coded Morpho market binds the token, because the market's collateral must equal
  it.
- For the 17 invest-only assets nothing does. Anyone can:
  - deploy a token named "DELL" with 18 decimals;
  - deploy a feed whose `description()` is "Robinhood DELL-USD";
  - create the canonical-factory pool for (fake, USDG, 1%) and add a little liquidity.
- Every check then passes.

**Proof.** `DeltaProvenanceFork.test_D_C_04_fork_lookAlikeInvestOnlyAssetPassesProvenance` builds all three on a fork
of mainnet:
- `checkFeedBinding` and `checkPool` pass for the look-alike row;
- the real DELL token's EIP-1967 beacon slot holds the Robinhood registry, and the look-alike's is empty.

**Fix.** Bind tokens and feeds to their issuers:

```solidity
bytes32 constant BEACON_SLOT = 0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50;
require(address(uint160(uint256(vm.load(a.token, BEACON_SLOT)))) == STOCK_TOKEN_REGISTRY, "token not a Robinhood token");
// The feed proxies checked (NVDA, DELL, USDG / USD) share one owner, 0xeE27...9C52 (Chainlink); verify for all 22:
require(IOwned(a.feed).owner() == IOwned(USDG_USD_FEED).owner(), "feed not operated by Chainlink");
```

Optionally, also pin each feed's `aggregator()` to the JSON's `feed.aggregator`.

**Plain language:** the deploy script would accept a convincing fake stock if its address were ever mistyped, because
it checks names, not who issued the token.

## D-C-05 (Low): A partial `stopEarning` shrinks the earn-fee base even when only interest is withdrawn

**Severity.** Low.
- Likelihood: high. It happens on any partial withdrawal.
- Impact: low. It only under-collects the fee; it never takes user money.

**Where.** `src/EmployeeVault.sol:248-252`.

**Description.** `earnPrincipal = amount >= earnPrincipal ? 0 : earnPrincipal - amount;` treats every withdrawn unit as
principal. Someone who takes out their interest every year keeps all the principal earning, but the yearly fee is
measured on a base that drops by the interest each time. After ten yearly 5% withdrawals the base is about 40% lower.

**Proof.** `DeltaVaultFeePoC.test_D_C_05_partialStopEarningShrinksFeeBase`: 10,000 USDC earning, 10% interest, 980
withdrawn. The earning balance is still at least 10,000, but `earnPrincipal` is 9,020.

**Fix.** Take withdrawals out of interest first:

```solidity
uint256 valueLeft = bal - fee;                                   // still in the yield vault
uint256 interestLeft = valueLeft > earnPrincipal ? valueLeft - earnPrincipal : 0;
uint256 fromPrincipal = amount > interestLeft ? amount - interestLeft : 0;
earnPrincipal = fromPrincipal >= earnPrincipal ? 0 : earnPrincipal - fromPrincipal;
```

**Plain language:** people who take out only their interest end up paying less of the earn fee than intended.

## D-C-06 (Low): An emergency rule whose slippage is below the pool fee is accepted and never fires

**Severity.** Low.
- Likelihood: low. The app default is 100 bps, so this needs a manual or agent-built call.
- Impact: medium. The safety net the person set up silently does nothing on the payday it exists for.

**Where.** `src/Payroll.sol`:
- `:298-309`: accepts `maxSlippageBps = 0`;
- `:560-562`: computes the emergency floor;
- `:523-529`: catches the failure and pays the share in USDC.

**Description.**
- The emergency floor is the oracle quote minus `maxSlippageBps`.
- A Uniswap v3 buy always pays the pool fee (0.05% for the five borrowable assets) plus some price impact, and the feed
  may sit up to its 0.5% deviation threshold away from the pool.
- With a slippage of 0, or a few bps, the leg reverts and `SipSkipped` is emitted. The whole salary is paid in USDC and
  no collateral is added.

**Proof.** `DeltaEmergencyPoC.test_D_C_06_emergencyRuleWithZeroSlippageNeverFills`: the rule is active, the claim pays
all 1,000 USDC to the bank, and the collateral is unchanged.

**Fix.**
- Add `if (sipBps > 0 && maxSlippageBps < MIN_EMERGENCY_SLIPPAGE_BPS) revert BadSlippage();` with a constant such as 50
  bps.
- Emit a dedicated `EmergencySkipped(employee, reason)` so the app can tell the person.

**Plain language:** an emergency rule saved with a price limit that is too tight looks switched on but never protects
the loan.

## D-C-07 (Low): The recurring-buy floor ignores the pool fee, so buys of 1% fee-tier assets often fail at the default slippage

**Severity.** Low.
- Likelihood: high for MSTR, GME and DELL (1% pools).
- Impact: low. Buys are skipped; nothing is lost.

**Where.**
- `src/PriceGuard.sol:83-86` and `src/SipRouter.sol:275-278`.
- `script/DeployRobinhood.s.sol:201`, `:218` and `:221` (fee 10000).
- App default `PLAN_SLIPPAGE_BPS = 100` (`web/lib/actions.ts:22`).

**Description.** On a 1% pool, the output is at most 99% of the pool-price quote, before any price impact. With a 1%
plan floor, a buy fills only while the pool trades below the oracle.

Read-only QuoterV2 quotes for 100 USDG on 29 Nov 2026 (a weekend, so the feeds were frozen and this is indicative only):

| Asset | Below the oracle quote | With a 1% floor |
|---|---|---|
| GME | 1.45% | would revert |
| DELL | 1.92% | would revert |
| MSTR | 0.82% | would fill |

**Proof.** `DeltaFeeTierPoC.test_D_C_07_onePercentPoolNeverFillsDefaultPlan`: with a 1% fee and 0.01% impact, the
default plan reverts.

**Fix.** Either of:
- measure slippage after the pool fee. `UniswapV3SwapAdapter.feeOf(stock)` is public:
  `minOut = quote * (1e6 - fee) / 1e6 * (10_000 - slip) / 10_000`;
- have the app set the default per asset, as `max(100, poolFeeBps + 100)`, and show it.

**Plain language:** automatic buys of GME, DELL and sometimes MSTR will often be skipped with the default settings.

## D-C-08 (Low): Deploy-time knobs a deployer can set badly

**Severity.** Low.
- Likelihood: low. The user runs the deploy.
- Impact: medium and permanent, since everything is immutable.

**Where.** `script/DeployRobinhood.s.sol`:
- `:126-128`, `:239` and `:550-553`: `MAX_PRICE_AGE` may be anything from 10 minutes to 3 days;
- `:243-251` and `:291-292`: the keeper and the fee recipient only need to be non-zero;
- `:393-407`: `checkPool`;
- `:451-456`: the 1% oracle tolerance.

**Description.**
- **Price age.** Up to 3 days lets Friday's closing price guard buys all weekend while the pools keep trading. That
  widens the gap a trigger can use (D-C-02).
- **Keeper and fee recipient.** The keeper may equal the deployer or the fee recipient (hot-key reuse).
- **Pool depth and price.** `checkPool` requires only `liquidity() > 0`. The listing rule asks for a v3 pool of at
  least $50k, and the pool is fixed forever. For example, SPY is at $55.8k, and COIN and PLTR have most of their
  liquidity out of range (`docs/ROBINHOOD-CHAIN.md:123-124`).
- **Feed freshness.** It is not checked at deploy; only `answer > 0` is.
- **Oracle tolerance.** The market-oracle check allows 1%, which hides the multiplier gap in D-C-10.

**Fix.**
- Bound `MAX_PRICE_AGE` to 24 to 28 hours.
- Add `require(c.keeper != deployer && c.keeper != c.feeRecipient)`.
- In `checkPool`, read `slot0().sqrtPriceX96` and require the pool price to be within 3% of the feed, and require a
  minimum USDG balance in the pool.
- Require the feed's `updatedAt` to be within 4 days.
- Tighten the oracle tolerance to about 0.3%.

**Plain language:** a few deploy settings can be filled in badly, and they cannot be fixed afterwards.

## D-C-09 (Low): The borrow fee is skipped by repaying at Morpho directly

**Severity.** Low.
- Likelihood: high for anyone who reads the code.
- Impact: low. Only fee revenue is lost (10 bps a year); users are never harmed.
- First reported as I-01 in `docs/audit/CONTRACTS.md` and accepted there as intended. Rated here on its merits.

**Where.** `src/EmployeeVault.sol:370-380`. When the debt is 0, `_accrueBorrowFee` zeroes `borrowFeeOwed`.

**Description.** Calling `morpho.repay(params, 0, shares, vault, "")` directly ends the loan. The next vault call
forgets the whole fee, and the collateral can be withdrawn freely.

**Proof.** `DeltaVaultFeePoC.test_D_C_09_borrowFeeEvadedByRepayingAtMorpho`: after a year at 20 bps, the fee recipient
gets 0 and the stock is fully withdrawn.

**Fix.** When the debt is found at 0 and a fee is owed, keep the fee recorded, and let the next `borrow` or `repay`
collect it from the payer, never from collateral. Alternatively, accept and document it.

**Plain language:** a savvy borrower can skip the small borrow fee.

---

## Info

### D-C-10 (Info): The SPCX/GOOGL/AAPL market oracle applies `uiMultiplier` on top of a feed that already includes it

**Severity.** Info.
- Likelihood: certain. It is happening today.
- Impact: very low now (0.02% to 0.11%), and it grows with every reinvested dividend.

**Evidence (read on chain).**
- AAPL oracle `3.58769e26` against feed `358.385` and USDG/USD `1.00002`: a ratio of 1.00109, equal to
  `AAPL.uiMultiplier()`.
- GOOGL matches its multiplier of 1.000194 in the same way.
- `docs/ROBINHOOD-CHAIN.md:12-15` shows the feeds are already multiplier-adjusted: SGOV feed/underlying is 1.00929
  against a multiplier of 1.00947.

**Effect.** The markets value collateral about (multiplier - 1) above SaveEZ's feed. This mostly affects lenders, but
the health factor the app shows is optimistic by that much. The gap sits inside the script's 1% tolerance
(`script/DeployRobinhood.s.sol:451-456`).

**Fix.**
- Tighten the tolerance (D-C-08).
- Show the health factor with a margin for the gap.
- Ask the oracle's author which reading is intended.

**Plain language:** the loan markets value three stocks slightly higher than SaveEZ does, and the gap grows over time.

### D-C-11 (Info): Cancelling and re-creating a plan skips the "one interval after the last buy" rule

**Severity.** Info.
- Likelihood: low. Only the user can do it.
- Impact: low. It is the user's own money and their own choice.

**Where.** `src/SipRouter.sol:209-216`.

**Description.** The spacing check runs only when an active plan is edited. After `cancelPlan`, or after a plan ends,
`setPlan(..., firstBuyAt = 0, ...)` is due at once, even if `lastBuyAt` was a moment ago. This contradicts the comment
at `:189`. It is a residual of the first audit's L-03.

**Fix.** Apply the `lastBuyAt + interval` floor in both branches.

**Plain language:** a person can buy twice in a row by stopping and restarting their plan.

### D-C-12 (Info): Anyone can add entries to an employee's run list

**Severity.** Info.
- Likelihood: medium. It is cheap: 1 wei per entry plus gas.
- Impact: low. Views slow down or fail; no funds are at risk.

**Where.** `src/Payroll.sol:435-457`, in particular `:448`.

**Description.** Any employer can create runs naming any address, paid from its own balance. `_runIdsOf[victim]` grows
without bound, so `totalClaimable` and the app's run listing get slower and can exceed RPC `eth_call` gas limits.

**Fix.**
- Paginate the views, for example `runIdsOf(employee, start, count)`.
- Have the app index `SalaryAssigned` events.

**Plain language:** strangers can clutter someone's payroll list with tiny payments.

### D-C-13 (Info): Fees owed to a blocklisted fee recipient are stuck forever

**Severity.** Info.
- Likelihood: low. It needs Paxos to blocklist SaveEZ's fee wallet.
- Impact: affects SaveEZ's revenue only.

**Where.** `SipRouter.claimFees` (`:286-293`), `Payroll.claimFees` (`:576-583`) and `EmployeeVault.claimFees`
(`:260-268`).

**Description.**
- All three pay only the immutable `feeRecipient`.
- Users are not affected: the reserve is excluded from `idleOf`.
- A USDG admin burn below the reserve makes `idleOf` return 0 rather than underflow.

**Fix.** Use a multisig as the recipient, or accept the risk.

**Plain language:** if Paxos freezes SaveEZ's fee wallet, SaveEZ loses those fees; users keep everything.

### D-C-14 (Info): GiftBox keeps its own price check

**Severity.** Info.
- Likelihood: low.
- Impact: low. The recipient signs the opening and picks the slippage, at most 3%.

**Where.** `src/GiftBox.sol:279-284`.

**Description.**
- It does not use `PriceGuard`, so it has no `oraclePaused` check (D-C-01).
- `block.timestamp - updatedAt` underflows (reverts) for a feed timestamp in the future, which `PriceGuard` accepts.

**Fix.** Call `priceGuard.minOut(asset, usdcIn, maxSlippageBps)`.

**Plain language:** gift boxes use a slightly different price check from everything else.

### D-C-15 (Info): Without a sequencer feed, guarded buys rely on a 26-hour price window alone

**Severity.** Info. This is a documented gap, confirmed here.
- Likelihood: low. It needs a sequencer outage.
- Impact: medium for any guarded buy in that window.

**Where.** `script/DeployRobinhood.s.sol:109` (`sequencerUptimeFeed = address(0)`).

**Description.**
- After a sequencer outage, a price up to 26 hours old is still accepted while the pools reprice.
- Guarded paths fail safe on weekends: the price is too old, so the emergency leg is paid in USDC and recurring buys
  wait.
- The custom Morpho oracle keeps pricing with a weekend-stale feed. It returned a price on a Sunday with a 46-hour-old
  feed, so borrowing and liquidation keep working.

**Fix.**
- Have the keeper skip runs when the latest block is more than about 60 s old, or Robinhood's status page reports
  trouble.
- On chain, the D-C-02 keeper slippage cap limits the damage.
- Switch to a sequencer feed if Chainlink ever publishes one. That needs a redeploy.

**Plain language:** if the chain stalls and restarts, automatic buys may briefly trust an old price.

---

## What was checked and found safe

### SipRouter v2
- **Who may trigger.** Only the user, an approved executor, or the keeper unless the user opted out (`canExecute`).
  A zero keeper never matches.
- **Countdown.** `buysLeft` is between 1 and 520 on every `setPlan`, so `buysLeft - 1` cannot underflow for an active
  plan. The plan ends exactly at 0 (`_deactivate`), and `runsDone` and `lastBuyAt` are kept. A reverted buy (stale
  price, slippage, allowance) undoes the countdown with it.
- **Slot arithmetic.** The next slot is always in the future. Slots missed by more than one interval are skipped, never
  bought together. `uint40` and `uint32` arithmetic cannot overflow for realistic times. The exception is a run less
  than one interval late, which lets a second buy follow at once (D-C-03).
- **Editing an active plan.** It keeps the slot (`firstBuyAt = 0`) and never lands sooner than `lastBuyAt + interval`.
- **Fee.**
  - `net` in `executePlan` equals the amount `_buy` swaps (same rounding).
  - `investedOf` adds the amount and the fee.
  - The router's USDG balance only ever holds `unpaidFees`, because the swap adapter pulls exactly `usdcIn` and reverts
    on a partial fill.
  - `claimFees` pays only `feeRecipient`.
- **Views.** `planView` and `planViews` only read. `usdcStillToSpend` cannot overflow (`uint96 * uint16`).
- **Reentrancy.** `invest`, `executePlan` and `claimFees` are `nonReentrant`. Transient storage works on chain 4663
  (probed with `eth_call`).

### PriceGuard
- **Age check.** It accepts future timestamps and rejects `updatedAt = 0` unless the age is `type(uint32).max`. An
  unconfigured asset reverts. `ChainlinkPriceAdapter` rejects `answer <= 0`.
- **`minOut` decimals.** `mulDiv(usdc, 10^18 * 10^8, price * 10^6)` is correct for 18-decimal tokens and 8-decimal
  feeds. Every caller caps slippage at 1000 bps.
- **`priceStatus`.** It never reverts.
- **USDG at 1 USD.** If USDG trades at a discount, buys revert, which is the safe direction.

### FeePush and fee paths
- **`tryTransfer`.** It handles a revert, a `false` return, an empty return (accepted only for an address with code)
  and a malformed return, without reverting.
- **Gas griefing.** Forcing the fee call to run out of gas, so the fee is deferred, is not practical: the remaining
  1/64 of the gas cannot finish the swap. A deferred fee is never lost.
- **EmployeeVault reserve.**
  - `idleOf` excludes `unpaidFees` in both `withdraw` and `earn`.
  - `repay` pulls from the payer, and the adapter's approval is exactly the debt or the rest. A deferred fee cannot be
    spent on the loan.
  - `repayAll` refunds only its own leftover.
  - `stopEarning` takes the fee out of interest only and routes it through the vault.
- **`UseStopEarning`.** The share token cannot leave through `withdraw`, there is no other generic transfer, and
  Multicall only delegates to the vault's own guarded functions.
- **`claimFees`** (vault, router, Payroll). Only the recipient may call it, it pays the recipient, it zeroes the amount
  before the transfer, and it is `nonReentrant`.

### Payroll
- **`runSchedule`.** If the treasury is empty the whole call reverts, so `nextPayAt` does not move. A successful call
  pays exactly one payday and jumps to the next future slot. Resuming never back-pays.
- **Minimums.** Every SIP line needs its own minimum, and `claim` refuses multi-line plans. The emergency leg never
  reads `minOuts`. Its floor is computed on chain from the net amount after the fee.
- **Failed SIP lines.** A failed line is fully undone, including the fee and `unpaidFees`, and paid in USDC. USDG is
  conserved. `executeSip` can only be called by Payroll itself.
- **`reclaim`.** Only after 180 days, and only by the run's employer.

### UniswapV3SwapAdapter
- **Pools.** Only from the canonical factory's `getPool`, with the pair and fee re-checked, and fixed forever. The
  script cross-checks every adapter pool against its reviewed list.
- **Callback.** Only the pool of the swap in progress may call it, and it is paid at most `usdcIn`, once. Calls outside
  a swap revert. Token ordering and the price limits are correct.
- **Partial fills and reentrancy.** A partial fill reverts (`paid != usdcIn`). A nested swap is refused. The
  `int256(usdcIn)` cast cannot wrap.
- **Public access.** Anyone may swap through it, but it holds nothing between calls.

### EmployeeVault, VaultFactory and adapters (secondary)
- **Owner only.** Only the owner can take value out. `initialize` can be called once, by the factory only. The
  implementation is never initialised and holds nothing.
- **Morpho adapter.** `MorphoLendingAdapter` acts only on the position of `msg.sender`.
- **Yield adapter.** `ERC4626YieldAdapter` withdraws for the owner `msg.sender` only. The share approval is granted only
  inside `stopEarning` and reset to 0 afterwards.
- **Fee cap.** 20 bps, enforced in the constructors and again in the script (`_bps`, before narrowing).

### DeployRobinhood
- **Run guards.** The chain id, the confirmation phrase, a keystore-only signer, and the dry-run versus broadcast output
  path.
- **Feed checks.** Description, decimals, answer, symbol and decimals. These are string-level only (D-C-04).
- **Market checks.**
  - Loan token, collateral, LLTV, IRM, the exact oracle address and the minimum supply.
  - A MorphoChainlinkOracleV2 must come from Morpho's factory, with the plain shape and the scale recomputed.
  - The custom oracle is pinned by code hash, immutables included, with its token, feeds and scale checked. On chain
    it is 2,563 bytes with no SSTORE, SLOAD or DELEGATECALL.
- **Feed equivalence.** `sameFeed` requires the same non-zero aggregator, description and decimals.
- **Yield vault.** Its `asset()` is USDG.
- **Front-running.** There is no initialiser to front-run: every parameter is set in a constructor.
- **Addresses.** All 22 asset rows and all infrastructure addresses equal `docs/robinhood-assets.json`.

## Comparison with the earlier reports

This section was written after the findings above.

- **D-C-09** is the earlier I-01, which was accepted as intended. It is reproduced here and rated Low on its merits.
- **D-C-02** extends a residual note in `CONTRACTS.md`: "the keeper address is immutable... cannot be replaced without
  a redeploy". That note treats a leak as a loss of service. This report treats it as an attack capability, because a
  leak reopens M-01 for every opted-in user.
- **D-C-01** is new. `CONTRACTS.md` measured that the custom Morpho oracle honours `oraclePaused()`, and
  `SECURITY-AUDIT.md` calls the flag advisory. No earlier report noted that `PriceGuard` ignores it. `DELTA-WEB.md`
  D-W-02 (the browser reading `transfersPaused()`) is a different gap.
- **D-C-11** is a residual of the earlier L-03. **D-C-15** restates the documented sequencer gap (L-06).
- **New in this report:** D-C-03, D-C-04, D-C-05, D-C-06, D-C-07, D-C-08, D-C-10, D-C-12, D-C-13 and D-C-14.
- **Re-checked and closed in the new code:** M-01 (except as extended by D-C-02), L-01, L-02, L-04, L-05 and L-07.
  L-07 is closed for borrowable assets; for invest-only assets see D-C-04.

---

## Fix status (30 November 2026)

Every finding is fixed, accepted or documented as below. The PoCs in `test/audit/delta/` were flipped: each now
asserts the fixed behaviour (D-C-09, accepted, still documents the accepted behaviour). New tests:
`test/audit/delta/DeltaFixes.t.sol` (unit) and `test/fork/DeltaFixesFork.t.sol` (fork). Nothing is deployed yet,
so every change ships with the first deployment.

| ID | Status | What changed |
|---|---|---|
| D-C-01 | Fixed | `PriceGuard` refuses a guarded price while the token reports `oraclePaused()` |
| D-C-02 | Fixed (bounded) | Keeper-triggered buys are capped at an immutable `keeperMaxSlippageBps` (100 bps) |
| D-C-03 | Fixed | A slot more than half an interval late is skipped; buys are always at least half an interval apart |
| D-C-04 | Fixed | The deploy script binds tokens to Robinhood, feeds to Chainlink, and requires pool depth |
| D-C-05 | Fixed | A partial `stopEarning` comes out of interest first |
| D-C-06 | Fixed | The emergency rule needs at least 50 bps of slippage; switching it off clears it |
| D-C-07 | Fixed | The floor is measured after the asset's pool fee |
| D-C-08 | Fixed | Price age at most 26 h, keeper is its own wallet, pool depth, feed freshness, 0.5% oracle tolerance |
| D-C-09 | Accepted | Documented in `docs/MAINNET.md` ("Honest limits") |
| D-C-10 | Documented, decision taken | No on-chain limit; deploy tolerance tightened; app margin recommended |
| D-C-11 | Fixed | The one-interval spacing also applies after a cancel or an ended plan |
| D-C-12 | Fixed | Paged views `runIdsCount` and `runIdsPage` |
| D-C-13 | Accepted | Documented; use a Safe as the fee recipient |
| D-C-14 | Fixed | GiftBox uses `PriceGuard` (age, pause, pool fee; no underflow on a future timestamp) |
| D-C-15 | Documented | Unchanged gap; the D-C-02 cap now limits the damage |

### D-C-01: oracle pause (fixed)

- **Check.** `PriceGuard.checkedPrice` reverts with `OraclePaused(asset)` while the token reports `oraclePaused()`.
  It costs one `staticcall`.
  - `minOut` inherits the check, so it covers SipRouter, the Payroll emergency leg and GiftBox.
  - `priceStatus` returns `ok = false`, so `planView.priceOk` tells the app and the keeper to skip the run.
- **Which tokens are checked.** The constructor probes every asset once and records the ones that answer in
  `hasOraclePauseFlag`.
  - For a recorded asset, a raised flag, a reverting call or a malformed answer all refuse the price (fail closed).
  - Only an asset that did not answer at deployment, such as a local mock, is treated as "no flag".
  - The deploy script requires all 22 tokens to be recorded.
- **Display.** `quote` stays unchecked on purpose: it is used for display.
- **New permanent failure mode.** Because the check fails closed, a Robinhood beacon upgrade that removed or broke
  `oraclePaused()` would stop guarded buys of all 22 assets until a redeploy. One-time buys, withdrawals and loans keep
  working. This is documented in `docs/MAINNET.md`.
- **Tests.**
  - Unit: the flipped PoC, `test_D_C_01_flagCallReverts_failsClosed`, the guard tests (no flag; paused; reverting;
    malformed), the Payroll emergency leg (skipped, with `SipSkipped(... OraclePaused)`) and GiftBox.
  - Fork: the flipped `DeltaOraclePausedFork`, plus `DeltaFixesFork.test_fork_D_C_01_*`, which covers the router
    and GiftBox on real SPCX with the flag mocked on, then off.

### D-C-02: keeper hot key (fixed, residual risk documented)

- **Cap.** `SipRouter` takes a new immutable `keeperMaxSlippageBps`, set from `KEEPER_MAX_SLIPPAGE_BPS`.
  - Default 100 bps. The script accepts 25 to 300; the contract accepts 1 to 1000.
  - When the caller is the keeper (and not the user), the slippage is `min(plan.maxSlippageBps, cap)`, measured after
    the pool fee.
  - The user and the executors they approved keep the plan's own limit.
  - New view `slippageFor(user, stock, caller)`.
- **Script.** It refuses a keeper equal to the deployer or the fee recipient.
- **Cost to the keeper's fill rate.** In `SandwichFork` on 30 Nov 2026, the feeds were Friday's prices given a fresh
  timestamp, and the pools sat 0.2% to 0.9% away from them. Keeper runs filled 6 of 16 cases: AAPL and SPY at 20 to
  1,000 USDG. They were refused on price for MSTR and NVDA at every size and for 10,000 USDG of AAPL and SPY. On a
  trading day the feed tracks the pool within its 0.5% deviation threshold. If refusals stay high in production,
  raise `KEEPER_MAX_SLIPPAGE_BPS` (up to 300) at deployment.
- **Residual risk.** A leaked key can still take up to the cap, plus the pool fee, plus the oracle/pool gap, per due
  buy of every user with the keeper on, until users opt out or a redeploy. The playbook is in `docs/MAINNET.md`
  ("If the keeper key leaks").
- **Tests.** The flipped PoC: a pool pushed 11.1% is refused for the keeper, and at most 1% is taken per buy, while
  the user and their bot keep 10%. Also `test_D_C_02_keeperCap_boundsAtDeployment` and fork
  `test_fork_D_C_02_keeperCap_onRealPool`: the real AAPL pool is pushed 3%, the keeper is refused and the user fills.

### D-C-03: late runs (fixed)

- **Rule.** `executePlan` takes the latest slot reached.
  - If that slot is more than `interval / 2` old, the run reverts with `NotDueYet(nextSlot)`: the slot is skipped,
    not caught up.
  - After a buy, `nextBuyAt` is the first slot strictly after now. Two buys of one plan are therefore always at least
    half an interval apart.
  - `planView.due` applies the same rule (no change to the struct).
  - Under the keeper cap, a plan whose own slippage is above 1% gains nothing when the keeper runs it. If the pool is
    further away the keeper's run is refused, and the slot is skipped once it is half an interval old.
- **Why not take the literal wording.** "First slot strictly after `block.timestamp`" alone was already the old
  behaviour. A minimum spacing was needed, and a full interval would turn a weekly plan run five seconds late into a
  fortnightly one.
- **Tests.** The flipped PoC, plus `DeltaWeekendSlots`:
  - a daily plan: Sunday's slot is stale, then skipped on Monday morning, so there is no double buy on Monday;
  - a daily plan run within half a day;
  - a weekly Sunday-slot plan that runs on Monday two weeks in a row, and a slot four days late that is skipped.

### D-C-04: deploy provenance (fixed, residual documented)

**New `DeployRobinhood.checkToken`.** All three conditions were verified on a fork for all 22 assets:
- the token's runtime code hash equals `ROBINHOOD_TOKEN_CODEHASH` (`0x6c1fdd40…`), a 283-byte beacon proxy with
  the registry embedded;
- its EIP-1967 beacon slot `0xa3f0ad74…` holds `STOCK_TOKEN_REGISTRY` (`0xe10b…1b00`);
- `totalSupply() > 0`.

**Why the supply check matters.** On a fork, a fresh proxy on Robinhood's beacon can be initialised by anyone. But
both mint entry points (`0x40c10f19` and `0x06dd0419`) revert for a stranger, with `AccessControlUnauthorizedAccount`
from Robinhood's registry role. So a byte-for-byte clone keeps zero supply, and it cannot seed in-range pool liquidity
either. The regression test asserts this. It relies on Robinhood's current token logic, which Robinhood can upgrade.

**`checkFeedBinding` additions.**
- The feed's code hash equals the Chainlink EACAggregatorProxy hash, and `owner()` is Chainlink's
  `0xeE27…9C52`. Both are the same for all 22 feeds and USDG / USD.
- A copied proxy has no owner, because ownership transfer is two-step.
- The feed must have been updated within 4 days.

**`checkPool` additions.**
- The pool holds at least 10,000 USDG.
- `poolDepthUsdg`: the in-range liquidity must absorb 1,000 USDG within about 2% of the price. On 29 Nov the
  thinnest pools were PLTR at about 2,400 USDG and COIN at about 2,900.

**Other checks.** No token or feed may be listed twice.

**Tests.** `assetList()` is now `view virtual`, so `test/fork/FakeRowDeploy.sol` can swap one row. The PoC fake-DELL
fork test is kept as a regression test:
- each check refuses its part;
- `deploy()` itself reverts with `DELL: token is not a Robinhood stock token`;
- the proxy clone fails on supply and the copied feed fails.

**Residual.**
- The token-to-feed binding of an invest-only asset is still the feed's description string. Both sides are now proven
  genuine, so only a swap between two genuine Robinhood/Chainlink pairs could slip through, and the description check
  catches that.
- Aggregators are not pinned, to stay robust to Chainlink rotations.

### D-C-05: earn-fee base (fixed)

`stopEarning(amount)` takes the withdrawal from the interest left after the fee first:

```
fromPrincipal = max(0, amount - (bal - fee - earnPrincipal))
```

Only that part lowers `earnPrincipal`.

Tests:
- the flipped PoC: the principal stays 10,000;
- a withdrawal beyond the interest lowers the principal only by the excess;
- `SmallFees.test_earnFee_partialWithdrawals` updated to the new base.

### D-C-06: emergency rule values (fixed)

`setEmergencyRule` now checks its values:
- slippage below `MIN_EMERGENCY_SLIPPAGE_BPS` (50) reverts with the new error `EmergencySlippageTooLow(50)`;
- slippage above 1000 reverts with `BadSlippage`;
- the stock must be borrowable and the threshold must be in (1, 10];
- `sipBps = 0` clears the whole rule, whatever else is passed.

A dedicated `EmergencySkipped` event was not added: `SipSkipped` already carries the revert reason.

Tests:
- the flipped PoC: 0 and 49 are refused, and 50 fills on a 0.05% pool;
- `test_D_C_06_emergencyRule_values`.

### D-C-07: pool fee in the floor (fixed)

**Formula.** `PriceGuard` stores each asset's pool fee (`poolFeeOf`, at most 1%; the constructor takes a new
`uint24[] poolFees_`). `minOut` is now:

```
quote × (1e6 − poolFee) / 1e6 × (10_000 − slippage) / 10_000
```

**Deploy check.** The script asserts that `poolFeeOf` equals `swapAdapter.feeOf` for every asset.

**Effect by pool.**
- On a 0.05% pool the floor moves by 5 bps only: 98.95% of the oracle quote at 1% slippage.
- On a 1% pool the default plan fills when the pool trades at the oracle.

**Tests.**
- Unit, per fee tier (100, 500, 3000, 10000): the floor formula; a default plan fills at fee + 0.5% and is refused
  at fee + 1.01%; a GiftBox opens on a 1% pool.
- Fork: MSTR, GME and DELL fill a keeper-run default plan.

### D-C-08: deploy knobs (fixed)

- **Price age.** `MAX_PRICE_AGE` is 26 h (it was 3 days).
- **Keeper and fee recipient.**
  - The keeper must differ from the fee recipient: `checkRunConfig` and `deploy()`.
  - The keeper must differ from the deployer: the new `checkRoles` function, called in `run()`.
- **Keeper cap.** It must be 25 to 300 bps.
- **Feed freshness.** A feed must have been updated within 4 days (see D-C-04).
- **Pool depth and USDG floor.** See D-C-04.
- **Market oracle tolerance.** Tightened from 1% to 0.5% (`MAX_ORACLE_GAP_BPS`).
- **Not adopted: a pool-versus-feed price check.** MU's pool was 3.3% off the weekend feed on 29 Nov, so a 3% check
  would block deployment. The task did not require it.

### D-C-09: borrow fee skipped via Morpho (accepted)

Unchanged and accepted as in the first audit. Only fee revenue is lost. It is documented in `docs/MAINNET.md`.

### D-C-10: the custom oracle counts the multiplier twice (decision)

The SPCX, GOOGL and AAPL markets value collateral 0.02% to 0.11% above SaveEZ's feed. The gap grows with dividends,
about 0.4% a year for AAPL. The oracle is third-party code SaveEZ cannot change.

**Decision.**
- Keep borrowing on all three. No on-chain limit is added.
- The vault's own borrow cap (50% of the liquidation limit by default, 85% at most) leaves far more headroom than
  the gap.
- The deploy tolerance is now 0.5%, so a grown gap stops the deployment for review.
- The app should show these three markets' health factor divided by `uiMultiplier()`. That is a website change for
  the web engineer; it was not made here.
- Re-check the gap quarterly.

### Other Info items

- **D-C-11 (fixed).** `setPlan` applies `lastBuyAt + interval` to new plans too. A re-created plan's first buy can
  therefore land later than the `firstBuyAt` it asked for.
  `SipRouterV2.test_runsDone_keptAcrossEditsCancelAndNewPlan` was updated, and `test_D_C_11_*` added.
- **D-C-12 (fixed).** New paged views `runIdsCount(employee)` and `runIdsPage(employee, start, count)`. The full
  `runIdsOf` is kept.
- **D-C-13 (accepted).** Documented: use a Safe as the fee recipient.
- **D-C-14 (fixed).** The GiftBox constructor now takes the `PriceGuard` instead of `(IPriceAdapter, uint32
  maxPriceAge)`.
  - `maxPriceAge()` and GiftBox's own `StalePrice` error are removed; PriceGuard's `StalePrice` is used.
  - `priceAdapter()` and `quoteAtOracle` are kept.
- **D-C-15 (documented).** No change.

### Test harness note

With `vm.expectRevert(...)` followed by `new Contract(...)`, this forge build runs the deployment through a
`deployCode` cheatcode. Its revert ends the test early, and the test is still reported as passed, so the statements
after it never ran. This affected existing tests in `Fee`, `PriceGuard`, `InvestOnly`, `SmallFees`, `GiftBox` and
`UniswapV3SwapAdapter`. They were rewritten as `try new … catch` with an exact revert-data check. They all pass with
every statement now running.

### Follow-ups outside the contract files

These were not changed as part of this fix:

- **Keeper bot.** It should treat a plan as due only when `planView.due` is true, not when `now >= nextBuyAt`.
  Otherwise it retries slots that are too late until the next slot.
- **Keeper bot and app.** They should read `priceOk` (now false while `oraclePaused()` is on).
- **Emergency-rule form.** It needs a minimum of 0.5% slippage.
- **Gift UI.** It must not read `GiftBox.maxPriceAge()`, which was removed. It can use
  `priceGuard().maxPriceAgeOf(asset)` instead.
- **D-C-10 health margin.** The app should divide the health factor of SPCX, GOOGL and AAPL by `uiMultiplier()`.
- **Root `.env.example`.** It should list `KEEPER_MAX_SLIPPAGE_BPS`; `docs/MAINNET.md` step 2 documents it.
