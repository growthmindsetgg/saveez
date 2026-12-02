# SaveEZ smart contract security review

Date: 29 November 2026. Reviewer: an AI security reviewer (Claude), working read-only on the source. This is not an independent third-party audit and does not replace one (see "Residual risks").

## Scope

| File | Notes |
|---|---|
| src/Payroll.sol | employer treasury, runs, schedules, claims, multi-asset SIP, emergency rule |
| src/EmployeeVault.sol | per-person vault, Morpho borrowing, earn (ERC-4626), fees |
| src/VaultFactory.sol | deterministic clones, fixed asset list, immutable fees |
| src/SipRouter.sol | one-time and recurring buys for individuals |
| src/GiftBox.sol | USDC gift boxes that buy a mix when opened |
| src/adapters/MorphoLendingAdapter.sol | one Morpho Blue market |
| src/adapters/SlipstreamSwapAdapter.sol | Aerodrome Slipstream pool buys |
| src/adapters/ERC4626YieldAdapter.sol | Steakhouse USDC vault |
| src/adapters/ChainlinkPriceAdapter.sol (ChainlinkPriceAdapter, FeedOracle) | price reads |
| src/interfaces/* | IAdapters, IMorpho |
| script/DeployMainnet.s.sol | mainnet deployment correctness |
| src/mocks/Mocks.sol, script/Deploy*.s.sol | only checked for a path to mainnet |

Method: every external/public function was mapped (caller, funds moved, invariants), then checked against the product rules in CLAUDE.md and the hunt list (access control, reentrancy, oracles, MEV, rounding, fees, Morpho, ERC-4626, GiftBox, Payroll, DoS, token transfer policies, approvals, front-running, replay). The live Base mainnet configuration the deploy script points at (Morpho market oracles, feeds, pools) was read with `cast call` against the public Base RPC, read only.

Proof-of-concept tests: `test/audit/AuditPoC.t.sol`. Run them with:

```powershell
cd C:\SaveEz
forge test --match-path "test/audit/*" -vv
```

All 7 pass (each passes *because* the weakness is present). They run on the real Morpho Blue and AdaptiveCurveIrm bytecode used by the existing suite. Important: these files sit under `test/` and run with a plain `forge test`, so **they will turn red when a finding is fixed**. That is expected: delete or invert the matching test as part of each fix.

A second, read-only simulation on a local copy of Base mainnet (real deployment logic, real Slipstream pools with their real fees) measures M-01 in practice. It is skipped unless `AUDIT_FORK=1`:

```powershell
$env:FOUNDRY_PROFILE="fork"; $env:AUDIT_FORK="1"; forge test --match-path "test/audit/fork/*" -vv
$env:FOUNDRY_PROFILE=$null; Remove-Item Env:AUDIT_FORK
```

Chain reads in this report were taken at Base block timestamp 1795951084 (29 Nov 2026, about 15:18 UTC).

## Summary

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 0 |
| Medium | 1 |
| Low | 8 |
| Informational | 10 |

No finding lets anyone take money out of someone else's vault, change a fee, or lock collateral without the owner. The core ownership and "no admin" rules hold. The one Medium is about price protection on recurring buys: anyone who triggers a buy can also sandwich it. Measured on real Base pools, this only pays for large buys (thousands of USDC each) in stock pools, and most when the stock price feed is stale.

| ID | Title | Severity | PoC |
|---|---|---|---|
| M-01 | Anyone who triggers a recurring buy can sandwich it in the same transaction, up to the user's slippage plus any oracle lag (profitable today only for large stock buys) | Medium | test_M01, test_M01b, fork matrix |
| L-01 | Earn fee can be skipped by withdrawing the yield-vault shares with `withdraw()` | Low | test_L01 |
| L-02 | Immutable fee recipient: if USDC blacklists it, vault repay, stopEarning and all recurring buys revert forever | Low | test_L02 |
| L-03 | Editing a recurring plan resets its slot, so a second buy can run immediately | Low | test_L03 |
| L-04 | Missed schedule paydays pile up and can sweep the employer's next deposit | Low | test_L04 |
| L-05 | Emergency rule reuses a minimum meant for another asset; the rule can silently fail, or a leg runs with no minimum | Low | test_L05 |
| L-06 | One 26 h staleness limit for every asset, and no L2 sequencer check | Low | reasoning |
| L-07 | DeployMainnet does not verify oracle/pool provenance or bind invest-only feeds to their tokens | Low | live chain check |
| L-08 | DeployGifts.s.sol has no chain guard and deploys an owned mock | Low | reasoning |
| I-01..I-10 | Informational | Info | |

---

## Medium

### M-01. Anyone who triggers a recurring buy can sandwich it in the same transaction

- **Severity:** Medium. Likelihood: low for typical buys, medium for large buys or thin stock pools. The attack is permissionless, atomic and needs no mempool, but the attacker pays the pool fee on a front-run that scales with pool depth, so small buys are not worth attacking (measured below). Impact per attacked buy: up to the user's `maxSlippageBps` (app default 1%, contract allows up to 10%) plus any gap between the frozen oracle and the pool price, on every recurring buy large enough to be worth it.
- **Location:** `src/SipRouter.sol:132-149` (`executePlan`, minimum at line 146), `src/adapters/SlipstreamSwapAdapter.sol:59-61` (no price limit), stale window `script/DeployMainnet.s.sol:49`.

**Description.** `executePlan(user, stock)` may be called by anyone. Its only price protection is `minOut = quoteAtOracle(net) * (1 - maxSlippageBps)`. A contract can, in one transaction: (1) buy the stock in the same Slipstream pool to push the price up, (2) call `executePlan` for a victim, whose buy now fills near the floor, (3) sell the stock back. Base has no public mempool, but none is needed: the attacker is the trigger. The keeper does not have to be compromised; any bot can watch `nextBuyAt` and get there first.

The oracle makes it worse. The Coinbase NAV feeds update a few times per trading day and not at all on weekends or holidays, and the deployment accepts prices up to 26 hours old. When the pool has already moved below the oracle (news after close), an honest trigger would deliver *more* than the oracle quote; the attacker takes that difference too, on top of the slippage.

**Proof.**
- `test_M01_recurringBuy_atomicSandwichByTrigger` (mock pool, **no swap fee**): pool priced at the oracle, 1,000 USDC plan, 1% slippage, 15 bps fee. The victim fills at its floor and gets 0.71% less stock than an honest trigger; the attacker keeps 7.19 USDC. This shows the mechanism, not real-world profitability.
- `test_M01b_sandwich_plusOracleLag_extractsMoreThanSlippage` (same mock): the feed is 25 h old (allowed) and the pool trades 3% below it. With the same 1% setting the victim loses 3.7% and the attacker keeps 37.07 USDC per 1,000 USDC buy.
- `test/audit/fork/SandwichFork.t.sol` (**real** Base pools with their real fees and concentrated liquidity, the real deployment logic, 1% plan slippage, 15 bps SIP fee; the stock feed's timestamp was made "fresh" with its real price so stock buys could run on a Sunday; front-run sizes tried from 100 to 1,000,000 USDC). Best attacker result per case:

| Asset | 20 USDC buy | 100 USDC | 1,000 USDC | 10,000 USDC |
|---|---|---|---|---|
| AAPLc | loss | loss | loss | **+24.75 USDC**, victim gets 0.56% less |
| MSTRc (thin pool) | loss | loss | loss | **+290.28 USDC**, victim gets 3.17% less |
| cbBTC | loss | loss | loss | loss |
| WETH | loss | loss | loss | loss |

"Loss" means every front-run size tried cost the attacker more in pool fees than it gained (about 0.03 to 0.10 USDC lost at the smallest size). The MSTRc result is larger than the 1% setting because the pool price already sat below the weekend NAV, the oracle-lag effect from `test_M01b`. The search grid is coarse, so the break-even buy size is only bracketed: somewhere between 1,000 and 10,000 USDC per buy for the stock pools, and above 10,000 USDC for cbBTC and WETH. It moves with pool depth, pool fee and the oracle gap at the time.

So today the exposure is concentrated on large recurring buys (thousands of USDC each) in stock pools, especially thin ones and especially when the NAV is stale. Typical retail SIP amounts are not profitable to attack in these pools as they are today. That can change if liquidity drops or users pick a higher slippage.
**Recommended fix (pick one or combine):**
1. Let only the user, or an executor the user names, trigger their plan. Base keeper transactions are not public before inclusion, so this alone removes the atomic sandwich:
   ```solidity
   struct Plan { ...; address executor; } // set in setPlan; zero = anyone (opt-in)
   if (msg.sender != user && msg.sender != plan.executor) revert NotExecutor();
   ```
2. Check the pool's *pre-trade* price against the oracle, as well as the fill. This bounds how far an attacker can push the pool before your swap:
   ```solidity
   (uint160 sqrtP,,,,,) = ICLPool(pool).slot0();
   // convert to a price and require |poolPrice - oraclePrice| <= maxSlippageBps / 2
   ```
   Also pass a real `sqrtPriceLimitX96` derived from the oracle and slippage, not `MIN/MAX_SQRT_RATIO`.
3. Use a per-asset staleness limit (see L-06) so stock buys only run within a few hours of a NAV update, and keep the default plan slippage low (0.5% or less on deep pools).

**In plain words:** for large automatic buys (thousands of dollars each) a stranger can make the buy cost the customer up to their whole slippage allowance, and more over weekends, and keep the difference; small buys are not worth attacking in today's pools.

---

## Low

### L-01. Earn fee can be skipped by withdrawing the yield-vault shares

- **Severity:** Low (fee revenue only; the user is never harmed). Likelihood medium (one call, visible to anyone reading the code).
- **Location:** `src/EmployeeVault.sol:181-191` (`withdraw`), fee logic only in `stopEarning` `:211-239`.

**Description.** `withdraw(token, amount, to)` sends any token. The earn position is held by the vault as ERC-4626 shares of the Steakhouse vault, so the owner can call `withdraw(YIELD_VAULT, shares, me)` and then `redeem` the shares themselves. No earn fee is paid and `earnPrincipal` stays stale (later `earn` calls accrue fee on principal that is no longer there, which `stopEarning` caps at the interest, so no user money is taken).

**Proof.** `test_L01_earnFee_bypassedByWithdrawingShares`: 10,000 USDC earns 400 USDC for a year; the owner withdraws the shares and keeps 10,400 USDC; the treasury gets 0 (the honest path pays about 10 USDC).

**Fix.** Block the position token in `withdraw`, or route it through the fee logic:
```solidity
address y = factory.yieldAdapter();
if (y != address(0) && token == IYieldAdapter(y).positionToken()) revert UseStopEarning();
```
Note: this also removes the user's escape hatch in L-02, so fix L-02 at the same time.

**In plain words:** a user can take their savings interest out a side door that skips the 0.1% fee.

### L-02. Blacklisted fee recipient blocks repay, stopEarning and every recurring buy, permanently

- **Severity:** Low. Likelihood low (Circle would have to blacklist the fee wallet, or it is set to an address that cannot receive USDC). Impact high for liveness: `feeRecipient` is immutable in VaultFactory, Payroll and SipRouter.
- **Location:** `src/EmployeeVault.sol:350-355` (`_payBorrowFee`), `:222-225` (`stopEarning`), `src/SipRouter.sol:168-169`, `src/Payroll.sol:509-510`, `src/VaultFactory.sol:28`.

**Description.** Every fee is pushed to `feeRecipient` inside the user's transaction. If that USDC transfer reverts, `EmployeeVault.repay` reverts whenever a borrow fee is owed, `stopEarning` reverts whenever interest exists, and `SipRouter.executePlan` always reverts. Payroll survives (the SIP line is caught and paid as USDC, so every recurring payroll SIP silently stops). Users can still repay by calling Morpho directly and can pull shares out via L-01, but the app does neither.

**Proof.** `test_L02_blacklistedFeeRecipient_blocksRepayEarnAndRecurringBuys` (blacklistable USDC mock): repay, stopEarning and executePlan all revert with "blacklisted"; a direct `morpho.repay` on behalf of the vault still works.

**Fix.** Never let a fee transfer block the user's action. Either accrue fees in the contract and let the recipient pull them (`claimFees()`), or wrap the push:
```solidity
(bool ok, bytes memory ret) = address(usdc).call(abi.encodeCall(IERC20.transfer, (feeRecipient, fee)));
if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) { unpaidFees += fee; /* or forgive */ }
```
Operationally: use a Safe as fee recipient, never an exchange deposit address.

**In plain words:** if the fee wallet ever gets frozen by Circle, customers could not repay loans or take out their interest through the app, and automatic buys would stop, with no way to change the wallet.

### L-03. Editing a recurring plan resets its slot, so a second buy can run at once

- **Severity:** Low. Likelihood medium (any edit with `firstBuyAt = 0`, e.g. changing slippage). Impact: an unexpected extra buy of the user's own money into the user's own vault.
- **Location:** `src/SipRouter.sol:111-122` (line 119-120).

**Description.** `setPlan` always writes `nextBuyAt = first`, which is "now" when `firstBuyAt` is 0 or past. A plan that just bought can be bought again immediately by anyone after an edit, breaking "at most once per interval".

**Proof.** `test_L03_setPlan_resetsSlot_secondBuyImmediately`: two "monthly" 100 USDC buys one hour apart.

**Fix.** When a plan for that asset already exists and `firstBuyAt == 0`, keep the existing `nextBuyAt`:
```solidity
Plan storage old = planOf[msg.sender][stock];
uint40 first = (firstBuyAt == 0 && old.usdcPerBuy != 0) ? old.nextBuyAt
             : (firstBuyAt < block.timestamp ? uint40(block.timestamp) : firstBuyAt);
```

**In plain words:** changing a setting on a monthly buy can make it buy again straight away.

### L-04. Missed schedule paydays pile up and can sweep the employer's next deposit

- **Severity:** Low (documented behaviour, but a trap). Likelihood medium for small employers who let the treasury run dry.
- **Location:** `src/Payroll.sol:240-247` (`runSchedule`), shared treasury `employerBalance`.

**Description.** When the treasury is empty, `runSchedule` reverts but the payday stays due. Every missed payday stays payable. As soon as the employer deposits for any reason (for example a one-off bonus using separate `deposit` + `createRun` transactions), anyone can call `runSchedule` once per missed payday and move the whole deposit into back pay first. There is no way to reserve treasury funds for a specific purpose, and with several schedules the first caller decides which schedule is paid.

**Proof.** `test_L04_scheduleBacklog_sweepsNextDeposit`: a daily 100 USDC schedule misses 10 days; the employer deposits 1,000 USDC; an employee runs 10 paydays; the employer's 500 USDC bonus run then reverts with `InsufficientBalance`.

**Fix.** Choose a policy explicitly: skip paydays that could not be paid (`nextPayAt` jumps to the next future slot, like SipRouter does), or cap catch-up to N paydays, or require the employer to call a `settleBacklog` themselves. In the app, always use `depositAndCreateRun` for one-off runs and warn when a schedule is behind.

**In plain words:** if an employer forgets to top up, all the missed paydays are still owed, and they get paid out of the very next deposit, whatever it was meant for.

### L-05. Emergency rule reuses a minimum meant for another asset

- **Severity:** Low. Likelihood low to medium (health crossing the threshold between page load and inclusion, or any client using `claim()`). Impact: the emergency rule silently does nothing, or a SIP leg trades with no minimum.
- **Location:** `src/Payroll.sol:465-474` (legs replaced), `:480` (missing minimums default to 0), `:282-286` (`claim` sets only the first minimum).

**Description.** When the emergency rule fires, all legs are replaced with one leg in the rule's asset, but `minOuts[0]` (computed by the user for their first planned asset) is still applied. If that asset has more decimals or a lower price (e.g. WETH, 18 decimals, vs a stock, 8 decimals) the minimum is impossible, the buy is skipped and the whole salary is paid in USDC: the rule meant to save the loan does nothing. If it is the other way around, the emergency buy runs with practically no minimum. Separately, `claim()` passes one minimum, so lines 2..6 of a standing plan run with `minOut = 0`. The web app handles the emergency case when it sees it at page load (`web/app/(app)/pay/page.tsx:98`), but the race remains, and the agent API and chat can build calls too.

**Proof.** `test_L05_emergencyRule_minOutForOtherAsset_skipsCollateral`: the rule is active, the claim uses a WETH minimum, the stock buy is skipped, collateral is unchanged, and all 5,000 USDC go to the wallet.

**Fix.** Give the emergency leg its own minimum computed on chain from the oracle (same formula and staleness check as SipRouter), or add an explicit `emergencyMinOut` parameter. Require `minOuts.length == legs.length` in `claimMany`/`claimWithSipMany` and drop `claim()` for multi-leg plans (or revert when the plan has more than one leg).

**In plain words:** in the exact moment the safety rule should protect a loan, a small mismatch in the claim can make it quietly do nothing.

### L-06. One 26 h staleness limit for every asset, and no L2 sequencer check

- **Severity:** Low. Likelihood low. Impact: weaker price floor for SipRouter and GiftBox (amplifies M-01).
- **Location:** `src/SipRouter.sol:141-144`, `src/GiftBox.sol:280-283`, `src/adapters/ChainlinkPriceAdapter.sol:32-39`, `script/DeployMainnet.s.sol:49`.

**Description.** `maxPriceAge` is one number per contract. 26 h is needed for stock NAV feeds, but the BTC/USD and ETH/USD feeds were about 21 minutes old when read (the AAPL NAV feed was about 44 h old, on a Sunday); accepting a 26 h old ETH price means a broken or deprecated feed keeps "working" for a day. The adapter also does not check the Chainlink L2 sequencer uptime feed for Base: after a sequencer outage, a price can look fresh while the market has moved. The adapter does not check `answeredInRound` (deprecated, acceptable).

**Fix.** Store a per-feed max age in `ChainlinkPriceAdapter` (immutable arrays set at deployment, e.g. 26 h for NAV feeds, 1 h for crypto feeds) and have it revert itself when stale; add an optional sequencer-uptime check with a grace period.

**In plain words:** the "price is recent enough" rule is set for stocks and is far too loose for Bitcoin and Ether.

### L-07. DeployMainnet does not verify oracle/pool provenance or bind invest-only feeds to their tokens

- **Severity:** Low (configuration verified correct on chain today; the risk is a future edit of the list or a reused script).
- **Location:** `script/DeployMainnet.s.sol:206-231`, `_baseFeed` `:299-302`.

**Description.** The script checks a lot (chain, confirmation, fee caps, market loan/collateral/LLTV/IRM, `BASE_FEED_1`, pool token pair, feed answers). It does not check:
1. that each Morpho market oracle was created by the official `MorphoChainlinkOracleV2Factory`, and that `BASE_VAULT`, `BASE_FEED_2`, `QUOTE_VAULT`, `QUOTE_FEED_*` and `SCALE_FACTOR` are what you expect. Morpho markets are permissionless; a look-alike oracle with the right `BASE_FEED_1` but a different `price()` would pass. Read on chain: all 7 oracles have no base/quote vault and no second base feed; `SCALE_FACTOR` is 1e26 (stocks, cbBTC) and 1e24 with `QUOTE_FEED_1` USDC/USD (WETH). All 7 return `isMorphoChainlinkOracleV2 = true` at `0x2DC205F24BCb6B311E5cdf0745B0741648Aebd3d`. **I did not tie that address to Morpho's published address list** (it is not in this repo); confirm it in Morpho's docs before using it in the fix below.
2. that each pool was created by the expected Slipstream factory, and has meaningful liquidity. Read on chain: all 15 pools report `factory()` = `0x9CB220581b91b0C83223012FE69688b92aD07a76`, and for the 5 pools checked (AAPLc, MSTRc, CRCLc, cbBTC, WETH) the round trip `factory.getPool(token0, token1, tickSpacing) == pool` holds. USDC balances range from about 110k to 890k USDC. `pool.factory()` is self-reported, and **this review did not tie `0x9CB2…` to Aerodrome's published address list**. The repo records the same factory (`web/lib/research/data/onchain.ts`), and the existing fork tests prove real swaps fill near the feed price.
3. that the feed belongs to the token for the 8 invest-only assets. For borrowable assets the market check ties feed to token; for invest-only ones nothing does. A swapped feed (AMZN feed on MSFT) would deploy. Read on chain: all 15 pairs match today (token `symbol()` vs feed `description()`; all stock tokens and cbBTC have 8 decimals, WETH 18; all feeds 8 decimals). The fork test's "fill within 5%" check would catch most future mistakes, but only if it is run.
4. that the yield vault is the intended kind of vault. The script only checks `asset() == USDC`. Read on chain: `0xbeef…8100` is named "Steakhouse High Yield USDC", has 18 decimals and `virtualShares` 1e12, a `liquidityAdapter`, one adapter, a 5% performance fee and four gate slots (all currently zero). That shape is a **Morpho Vault V2**, not a MetaMorpho v1 vault (`isMetaMorpho` is false at both known MetaMorpho factories). V2 gates let the vault's curator/owner block deposits or withdrawals for chosen addresses (see Residual risks).

**Fix.** Add to `deploy()`:
```solidity
require(IOracleFactory(MORPHO_ORACLE_FACTORY).isMorphoChainlinkOracleV2(p.oracle), "oracle not from Morpho factory");
require(IOracleV2(p.oracle).BASE_VAULT() == address(0) && IOracleV2(p.oracle).BASE_FEED_2() == address(0), "unexpected oracle shape");
// do not trust pool.factory() alone: ask the (confirmed) factory for the pool
require(ICLFactory(SLIPSTREAM_FACTORY).getPool(t0, t1, ICLPool(cfg[i].pool).tickSpacing()) == cfg[i].pool, "pool not from Slipstream");
// feed/token binding: compare feed price to pool spot within e.g. 5%, or check description() contains the symbol
require(IVaultV2Factory(VAULT_V2_FACTORY).isVaultV2(address(YIELD_VAULT)), "unexpected yield vault");
```

**In plain words:** the deploy script trusts a few addresses more than it needs to; today they are all correct, but a typo in a future edit would not be caught by the script itself.

### L-08. DeployGifts.s.sol has no chain guard and deploys an owned mock

- **Severity:** Low (deployment hygiene; this is the only way a mock with an owner could reach mainnet).
- **Location:** `script/DeployGifts.s.sol:24-38`.

**Description.** Unlike `Deploy.s.sol` and `E2E.s.sol`, this script does not require chain 84532. Run against `--rpc-url base` it would deploy a GiftBox with `maxPriceAge = 0` (no staleness check) and a `MockSellDesk` owned by the deployer, then write their addresses into whichever deployments file is configured. In practice it would most likely revert first (the mainnet file has no `mockSwapAdapter`), but nothing guarantees that.

**Fix.** Add `require(block.chainid == 84532, "DeployGifts: Base Sepolia only");` at the top of `run()`.

**In plain words:** one testnet helper script would run on mainnet if pointed there by mistake; one line stops it.

---

## Informational

Each item: location, what it is, suggested fix, and a plain-language line.

- **I-01. Borrow fee is optional in practice.** `src/EmployeeVault.sol:338-348`. A repayment made directly at Morpho on behalf of the vault ends the loan and `_accrueBorrowFee` then forgives the fee. Intended (test `test_borrowFee_droppedWhenTheLoanEndsElsewhere`), and it matches "never take from collateral", but the 10 bps borrow fee is voluntary for anyone who reads the code. Liquidation correctly charges nothing. *Fix:* accept and document it, or record the fee owed when the debt is found at zero, without charging collateral. *Plain:* a savvy borrower can skip the small borrow fee by repaying Morpho directly.
- **I-02. Fee accrual precision.** `src/EmployeeVault.sol:298-304, 338-348`. Borrow and earn fees accrue on the *current* debt or principal for the whole elapsed period: a slight overcharge as interest grows, and an undercharge after a partial liquidation. The division also truncates on every update, and anyone can force an update with `repay(stock, 1)`. Both effects are far below 1 USDC unit per call and never touch principal. *Fix:* none needed; optionally keep a remainder accumulator. *Plain:* fee rounding is off by fractions of a cent.
- **I-03. Unbounded per-address arrays.** `src/Payroll.sol:219, 412`. Anyone can create runs or schedules naming any employee, which grows `_runIdsOf` and `_schedulesOfEmployee`. Nothing on chain loops over them except views (`totalClaimable`), so this only slows reads. Already tracked as SECURITY-CHECKLIST item B. Spam gift boxes are harmless (they refund to their sender). *Fix:* paginated views, and filter by employer acceptance in the app. *Plain:* strangers can clutter someone's payroll list but cannot take anything.
- **I-04. Stray tokens in adapters go to the next caller.** `src/adapters/MorphoLendingAdapter.sol:90-91`. `repayAll` returns the adapter's whole USDC balance to the caller. The adapter never holds funds between calls, so only tokens sent there by mistake are affected. *Fix:* return only `balanceAfter - balanceBefore`. *Plain:* money sent to the adapter by mistake goes to whoever repays next.
- **I-05. Research gift mix is not enforced on chain.** `src/GiftBox.sol:183-187`. The recipient may pass any valid mix of supported assets. This is documented, and the gift lands in the recipient's vault either way. *Fix:* none, unless the research mix is signed and checked on chain. *Plain:* the person opening a "research" gift can pick any listed assets.
- **I-06. One fixed pool per asset, forever.** `src/adapters/SlipstreamSwapAdapter.sol:37-47`. If liquidity moves to another Slipstream pool or tick spacing, buys get worse prices or revert until a redeployment. Accepted design (no owner). *Fix:* plan for a redeploy path, or a multi-pool router chosen at deployment. *Plain:* if traders move to a different pool, SaveEZ keeps using the old one.
- **I-07. USDC is priced at exactly 1 USD.** `src/SipRouter.sol:152-157`, `src/GiftBox.sol:243-248`. A USDC premium loosens the price floor; a discount makes buys revert, which is safe. *Fix:* optionally read the USDC/USD feed. *Plain:* the price check assumes a dollar coin is always worth a dollar.
- **I-08. Payroll assumes the swap adapter pulls the full amount.** `src/Payroll.sol:515-518`. If an adapter pulled less than approved, the rest would stay in Payroll without being credited to anyone. The Slipstream adapter reverts on partial fills, so this does not apply to mainnet. *Fix:* measure the USDC actually spent and pay the rest to the employee. *Plain:* not an issue with today's exchange connection.
- **I-09. Short gifts can expire over a weekend.** `src/GiftBox.sol:143, 280-283`. A 1-day stock gift created on a Friday cannot be opened before it expires (the price is stale), so it refunds automatically. *Fix:* in the app, default to at least 7 days for stock gifts. *Plain:* a one-day stock gift sent on a Friday bounces back.
- **I-10. Missing minimums default to zero.** `src/Payroll.sol:480`. In `claimMany` and `claimWithSipMany`, any leg without a matching entry in `minOuts` runs with `minOut = 0`. *Fix:* require `minOuts.length == legs.length` (see L-05). *Plain:* a claim can quietly buy without price protection on some lines.

---
## Checked and found safe

**Access control and ownership**
- No contract in scope has an owner, admin, pause, upgrade or rescue function. Fees, fee recipient, asset list, adapters, pools, feeds and staleness limits are immutable or constructor-only. Confirmed by reading every state-changing function.
- EmployeeVault: every value-out function (`borrow`, `withdraw`, `removeCollateral`, `addCollateral`, `earn`, `stopEarning`, `setBorrowCapBps`) is `onlyOwner`. Value-in functions (`depositStock`, `depositStockAsCollateral`, `repay`) can only add the caller's own tokens. `initialize` is factory-only and one-time; the implementation contract cannot be initialized by anyone else.
- Multicall uses `delegatecall` to self, so `msg.sender` and every `onlyOwner` / `nonReentrant` check is preserved per inner call.
- Morpho authorization: the vault authorizes only its fixed adapters; every adapter function acts on `msg.sender`'s own position, so the authorization cannot be used against another vault.
- Payroll: only the run's employer can `reclaim` (after 180 days); only the employee can claim their salary; `executeSip` is self-only. Treasury accounting (`employerBalance`) is debited on run creation and credited only by `deposit`/`reclaim`.
- SipRouter: `invest` pulls only from `msg.sender`; `executePlan` pulls only the amount the user's own plan states, at most once per slot, into the user's own vault.
- GiftBox: only the recipient can open or decline, only the sender can revoke, refunds go only to the sender; status is set before external calls.
- No path pulls tokens from an address other than `msg.sender`, except SipRouter's plan pull (user opted in).

**Reentrancy and callbacks**
- All money paths use `ReentrancyGuardTransient`; Payroll's `try this.executeSip` runs inside the outer guard.
- `uniswapV3SwapCallback` accepts only the pool currently being swapped (transient `_activePool`, cleared after); outside a swap it is uncallable.
- Morpho calls pass empty `data`, so no Morpho callbacks are triggered. USDC and the stock tokens have no transfer hooks.
- Approvals: every `forceApprove` to an adapter or vault is for the exact amount and reset to 0 (or fully consumed) in the same call; no standing approvals remain in Payroll, SipRouter, GiftBox or the vault.

**Vault creation**
- `createVault` uses salt = owner address via the factory only; anyone may create it but it always belongs to the named owner. Front-running vault creation has no effect.

**Morpho integration**
- `debtOf` reproduces Morpho's Taylor-compounded accrual and round-up share conversion exactly (virtual shares 1e6, virtual assets 1); `maxDebt` matches Morpho's health check (`mulDivDown` price, then LLTV).
- `repay(type(uint256).max)`: accrual happens before `debtOf`, and `repayAll` repays by shares, so the approved amount equals the pulled amount; no dust debt is left. Partial repay can never exceed the debt.
- Borrow cap is checked after every borrow and collateral removal; Morpho enforces the real liquidation line independently.
- Liquidation: no fee is charged; a liquidated loan's owed fee is cleared on the next accrual.
- The deployment checks loan token, collateral, LLTV and IRM per market. Live oracles verified (see L-07).

**ERC-4626 earn**
- Shares are held by the user's vault, never by the adapter. The Steakhouse vault is a Morpho Vault V2 with `virtualShares` 1e12 and about 14.3M USDC in assets (read on chain), so first-depositor share inflation does not apply. Withdraw approval to the adapter is set and cleared within `stopEarning`. The earn fee is capped by interest and can never reduce principal.

**Fees**
- All fees are capped at 20 bps in each constructor (and in the deploy script before narrowing to `uint16`). Fees cannot be changed. One-time buys and one-time claim choices are free. Salary paid out is never charged. The borrow fee is paid from the repayment amount, never from vault USDC or collateral (existing test `test_borrowFee_neverTouchesVaultMoney`).

**Rounding and decimals**
- Stock token `multiplier`: the real Coinbase tokens expose one (AAPLc about 1.0005, SNDKc 8.0). The NAV feeds price **one token**, not one underlying share: SNDK feed 680.40 USD vs pool spot about 684 USD per token (read on chain), and AAPL feed 358.33 vs pool about 358.8. So `quoteAtOracle` is in the right unit. If the issuer ever switches a feed to per-share pricing, every floor for that asset would be off by the multiplier: confirm this with Coinbase and re-run the fork "fill within 5%" test after any multiplier change.
- `quoteAtOracle` handles 6 (USDC), 8 (stocks, cbBTC, feeds) and 18 (WETH) decimals with `mulDiv`; no overflow for any realistic amount. Fee and split rounding always round down in the user's favour; GiftBox's last leg takes the remainder; Payroll pays rounding remainders as USDC.

**Token transfer policies (Coinbase stocks)**
- Payroll: a failed buy or vault deposit (blocked address, paused token) is caught and paid as USDC; the salary is never stuck.
- GiftBox holds only USDC until opened; a blocked asset makes `open` revert, and the recipient can decline or the box refunds after expiry.
- SipRouter: a blocked transfer makes that buy revert; nothing is taken. A vault whose own address is blocked by the issuer cannot move that stock (issuer risk, see below).

**Oracle**
- `ChainlinkPriceAdapter` rejects non-positive answers and reads decimals from each feed. The deSPXA reader-restricted feed cannot be listed by mistake: the deploy script's price read reverts. Live feeds: 8 decimals, Chainlink-style proxies.

**Signatures and replay**
- No contract uses signatures, permits or nonces, so there is nothing to replay.

**Mocks**
- `DeployMainnet.s.sol` imports no mocks; `Deploy.s.sol` and `E2E.s.sol` refuse any chain but 84532. Only `DeployGifts.s.sol` lacks a guard (L-08).

**Deploy script**
- Correct Base addresses for Morpho Blue, AdaptiveCurveIrm, Circle USDC and the Steakhouse vault (`asset()` checked). Chain id, confirmation phrase and fee recipient enforced; fees capped before narrowing; deployer gets no powers; no ownership is left behind; the dry run writes to a separate file.

---

## Residual risks (not code bugs)

- **No independent audit.** This review is AI-assisted and read-only. Get a professional audit before accepting meaningful deposits; until then keep the invite-only, small-amounts policy.
- **Issuer risk (Coinbase tokenized stocks).** The issuer can block addresses, pause transfers or change token behaviour. A blocked vault cannot move that stock; a blocked SaveEZ contract stops buys of that stock. These tokens are not offered to US persons.
- **Chainlink / Coinbase NAV feeds.** Feeds are proxies controlled by their operators (owner `0xf0Db…5B1b` on the 6 feeds whose owner was read), who can change the aggregator. Stock NAV prices are frozen off-hours (AAPL feed was about 44 h old when read on Sunday 29 Nov 2026). Morpho market oracles have no staleness check of their own, so liquidations can use a frozen price while the pool trades 24/7.
- **Morpho Blue dependency.** Morpho and the IRM are immutable, but the stock markets are thin (hundreds to a few thousand USDC to borrow). Borrowers can be blocked by lack of liquidity; a large price gap at market open can cause liquidations or bad debt; lenders can withdraw liquidity at any time.
- **Steakhouse High Yield vault (Morpho Vault V2).** Curator and allocation risk (a "high yield" strategy); withdrawals can fail when its markets are fully borrowed; and its owner/curator can set send/receive gates that block chosen addresses (all four gates are zero today). A gate on SaveEZ vaults would freeze their earn balances.
- **Blocked vault and Morpho collateral.** `withdraw` always routes collateral through the vault (`withdrawCollateral(amount, address(this))`). If the issuer blocks the vault's own address, collateral at Morpho cannot be rescued, even though Morpho could send it straight to the owner. A `withdrawCollateralTo(stock, amount, to)` owner function would keep that escape route.
- **Pool depth.** One Slipstream pool per asset with about 110k to 890k USDC; large buys move the price, and M-01 extraction scales with buy size, each user's slippage setting and the oracle gap.
- **USDC.** Circle can freeze addresses (see L-02) and USDC can depeg.
- **Keeper and front end.** Keeper load (SECURITY-CHECKLIST item A) and the minimums the app computes are outside the contracts but directly affect what users get.

---

## Fix status

Fixes made on 29 November 2026, before the first Base mainnet deployment. The proof-of-concept file `test/audit/AuditPoC.t.sol` was replaced by `test/audit/AuditFixes.t.sol`: each original PoC is replayed and now asserts the fixed behaviour. `test/audit/fork/SandwichFork.t.sol` now asserts that every attacker trigger is refused (`NotExecutor`) while the keeper's trigger of the same plan, in the same state, fills.

New contracts: `src/PriceGuard.sol` (per-asset price age, sequencer uptime check, on-chain minimum; no owner, fixed at deployment) and `src/libraries/FeePush.sol` (fee transfer that never reverts the caller). No proxy, no owner, no new power over user funds; fees, fee caps and fee recipients are unchanged and still immutable.

| ID | Status | What changed |
|---|---|---|
| M-01 | Fixed | `SipRouter.executePlan` may be called only by the user, the immutable `keeper` set at deployment (unless the user calls `setKeeperAllowed(false)`), or an executor the user approved with `setExecutor(addr, true)`; anyone else reverts `NotExecutor` (`src/SipRouter.sol` `canExecute`, `executePlan`). The atomic trigger-and-sandwich is gone. The floor is computed on chain by `PriceGuard.minOut` from a fresh oracle price and the plan's slippage (cap 10% unchanged). Not added: a pre-trade pool-price check or a `sqrtPriceLimitX96` (see "Left open"). |
| L-01 | Fixed | `EmployeeVault.withdraw` reverts `UseStopEarning` for the yield vault's position token; `stopEarning` (earn fee from interest only) is the way out. |
| L-02 | Fixed | Every fee push (SipRouter recurring fee, Payroll SIP fee, vault borrow fee, vault earn fee) uses `FeePush.tryTransfer` (low-level call, tolerates no return data, never reverts). On failure the fee is added to `unpaidFees` and the immutable fee recipient collects it with `claimFees()` (vault: `claimFees(token)`), only to itself. The earn fee is now withdrawn to the vault first, then pushed. In the vault, `unpaidFees` USDC is reserved: `withdraw`, `earn` and `idleOf` exclude it, so neither side can spend the other's money. Users can always repay, stop earning and run plans even if the recipient is blacklisted. |
| L-03 | Fixed | `setPlan` on an active plan with `firstBuyAt == 0` keeps `nextBuyAt`; any edit is also pushed to at least one interval after `lastBuyAt`. |
| L-04 | Fixed (policy: skip) | `Payroll.runSchedule` pays exactly one payday and moves `nextPayAt` to the next future slot, skipping unpaid past slots (same as SipRouter). Back pay, if owed, is a separate one-off run. |
| L-05 | Fixed | The emergency leg ignores the claim's minimums; `executeSip` computes its minimum on chain with `PriceGuard.minOut` and the rule's new `maxSlippageBps` (cap 10%), so a stale price or a pool too far from the oracle skips the leg and pays USDC. `claimMany` / `claimWithSipMany` / `claimWithSip` require exactly one minimum per line (`LengthMismatch`), and `claim()` reverts `UseClaimMany` for a plan with more than one line. |
| L-06 | Fixed for recurring buys and the emergency rule; GiftBox unchanged | `PriceGuard` holds one max price age per asset, set once at deployment (mainnet defaults: 26 h for the 13 Coinbase NAV feeds, 2 h for BTC/USD and ETH/USD, both overridable by env within 10 min to 3 days) and reads the Chainlink L2 sequencer uptime feed (`0xBCF85224fc0756B9Fa45aA7892530B47e10b6433`, verified on chain: description "L2 Sequencer Uptime Status Feed", 0 decimals, answer 0) with a 1 hour grace period after a restart. Testnet and local deploys pass address(0). GiftBox keeps its single 26 h limit (only the recipient can open a gift, with their own slippage, so there is no third-party trigger); moving it to PriceGuard is a follow-up. |
| L-07 | Fixed, one address needs your confirmation | `DeployMainnet.deploy` now checks, before deploying: every market oracle `isMorphoChainlinkOracleV2` at Morpho's factory `0x2DC205F24BCb6B311E5cdf0745B0741648Aebd3d` (listed in Morpho's docs) with the plain shape (no vaults, no second feeds, BASE_FEED_1 = the asset's feed, QUOTE_FEED_1 = none or USDC/USD, SCALE_FACTOR recomputed from decimals); every pool is returned by `SLIPSTREAM_FACTORY.getPool(token0, token1, tickSpacing)`; every feed's `description()` equals the expected string (for example "Coinbase AAPL", "BTC / USD"), feed decimals 8, token symbol and decimals as listed. **Finding while fixing:** all 15 pools come from `0x9CB220581b91b0C83223012FE69688b92aD07a76`, which is NOT approved in Aerodrome's FactoryRegistry (`0x5C3F18F0...`, via Voter `0x16613524...`) and not in the Slipstream README (which lists `0x5e7BB104...`, `0xaDe65c38...`, `0xf8f2eB49...`). It has its own voter and registry; its owner is a Safe with exactly the same 7 signers and threshold 3 as the Safe that owns Aerodrome's FactoryRegistry. The script therefore requires `SLIPSTREAM_FACTORY` via env (no default) and accepts it only if it is registry-approved or owned by a Safe with the Aerodrome registry owner's signer set. Confirm with Aerodrome before setting it. Not added: a yield vault type check (item 4). |
| L-08 | Fixed | `DeployGifts.s.sol` refuses any chain but 84532. `Deploy.s.sol` and `E2E.s.sol` stay Base Sepolia only. |
| W-01 | Fixed on chain | Each plan has `buysLeft` (1 to 520, 0 is refused, there is no unlimited plan), counted down by each run; at 0 the plan deactivates itself (`PlanEnded`). `runsDone` (lifetime count per user and asset) and `lastBuyAt` are kept after the plan ends or is cancelled, for streaks. `planView` / `planViews` return everything the app needs. |
| I-04 | Fixed | `MorphoLendingAdapter.repayAll` returns only this call's own leftover. |
| I-10 | Fixed | See L-05. |
| I-01, I-02, I-03, I-05, I-06, I-07, I-08, I-09 | Documented, unchanged | I-01 (borrow fee skippable by repaying at Morpho) accepted; I-02 rounding accepted; I-03 needs paginated reads in the app; I-05 by design; I-06 needs a redeploy to change pools; I-07 noted in `PriceGuard`; I-08 does not apply to the Slipstream adapter (partial fills revert); I-09 is an app default (7 days for stock gifts). |

### Left open

- No pre-trade pool-price check and no `sqrtPriceLimitX96` in the swap adapter (M-01 option 2). With the trigger restricted, a sandwich needs the keeper's transaction to be visible before inclusion, which Base does not expose publicly today. Worth adding if that changes.
- GiftBox staleness (L-06) still uses one limit for all assets.
- The keeper address is immutable. If its key is lost or leaked, users still run their own plans or approve another executor in the app, but the default bot cannot be replaced without a redeploy.
- Residual risks above are unchanged.

### Test results

- `forge build`: compiler run successful.
- `forge test`: 21 suites, 160 tests passed, 0 failed (new suites: `AuditFixes` 7, `SipRouterV2` 11, `PriceGuard` 7, `FeeAccrual` 6, `PayrollV2` 9).- Base mainnet fork (public RPC, block 63840781, Sunday 29 Nov 2026; stock feeds about 41 to 46 h old, so the stock recurring-buy test mocks a fresh timestamp with the real price): `$env:FOUNDRY_PROFILE="fork"; forge test --match-path test/fork/DeployMainnetFork.t.sol` gives `Ran 2 test suites in 206.07s (241.88s CPU time): 19 tests passed, 0 failed, 0 skipped (19 total tests)` (12 deploy/use tests plus 7 provenance tests).
- M-01 on the fork: `$env:FOUNDRY_PROFILE="fork"; $env:AUDIT_FORK="1"; forge test --match-path "test/audit/fork/*" -vv` gives `[PASS] test_fork_sandwich_matrix_M01_closed()`. For AAPLc, MSTRc, cbBTC and WETH at 20, 100, 1,000 and 10,000 USDC, every one of the 12 front-run sizes (100 to 1,000,000 USDC) reverts with exactly `NotExecutor`, for example `MSTRc buy 10000 USDC | attacker trigger refused (NotExecutor) at 12/12 front-run sizes | keeper fill 12311513615`, and the keeper's trigger of the same plan, in the same state, fills.
---

## Robinhood Chain migration (29 November 2026)

SaveEZ moved from Base to Robinhood Chain mainnet (chain id 4663, Arbitrum Orbit). Contract logic (Payroll, SipRouter, EmployeeVault, VaultFactory, GiftBox, PriceGuard, MorphoLendingAdapter, ERC4626YieldAdapter, ChainlinkPriceAdapter) is unchanged; only comments were updated. Every Base-only artifact was removed: `SlipstreamSwapAdapter`, `script/DeployMainnet.s.sol`, the Base Sepolia scripts (`Deploy.s.sol`, `DeployGifts.s.sol`, `E2E.s.sol`, `e2e-sequence.sh`, which removes the L-08 surface) and the Base fork tests. `src/mocks` stays for local unit tests only; `script/DeployRobinhood.s.sol` imports no mock. Function names that say `usdc` (for example `usdc()`) were kept so the app's ABIs do not change; on Robinhood Chain they mean USDG.

What changed, security-wise:

- **New swap adapter, `src/adapters/UniswapV3SwapAdapter.sol`** (replaces the Slipstream adapter). Every pool is taken from the canonical Uniswap v3 factory `0x1f7d...2EfA` with `getPool(stock, USDG, fee)` in the constructor, checked to be exactly that pair at that fee, and fixed forever. `uniswapV3SwapCallback` pays only the pool of the swap in progress (transient slot set just before `pool.swap`, cleared after), at most the amount being swapped and only once; a second entry into `swapExactUsdcForStock` during a swap reverts `Reentrancy`; a partial fill reverts; the minimum is still the caller's (`PriceGuard.minOut` for recurring buys). The deploy script also asserts the adapter's derived pool equals the listed one. Unit tests: `test/UniswapV3SwapAdapter.t.sol` (both token orders, overcharge, double charge, re-entry, partial fill, strangers and idle pools calling the callback). **`sqrtPriceLimitX96` (M-01 option 2) was not added:** with partial fills reverting, a marginal-price limit is strictly tighter than the average-price minimum, so it would only add reverts on honest large buys; it adds no bound the oracle-derived minimum does not already give. The M-01 fix (only the user, the keeper or an approved executor may trigger) is unchanged and re-proven on the real Robinhood pools (`test/fork/SandwichFork.t.sol`). Robinhood's sequencer orders first come, first served with no public mempool, so the keeper's transaction is not visible before inclusion.
- **No L2 sequencer uptime feed.** Chainlink publishes none for Robinhood Chain, so `PriceGuard` is deployed with `sequencerUptimeFeed = address(0)` and its sequencer check is skipped. This reopens the L-06 sequencer half: after an outage a price can look fresh while the market moved. No on-chain substitute was added: inside a transaction `block.timestamp` is always current, so "the latest block is old" cannot be detected by a contract. Remaining protection: the 26 h age limit, the oracle-derived minimum and the restricted trigger. The keeper should skip runs when Robinhood's status page reports trouble or the latest block is more than about a minute old (off-chain, not enforced).
- **Price ages.** One limit, 26 h, for every asset (all are stock or ETF tokens; no crypto). The feeds have a 24 h heartbeat and freeze over weekends, so weekend recurring buys wait for Monday. The 24/7 feed variants were read on chain with gaps of 689 to 1,440 minutes between updates, so a 2 h limit on them would refuse most off-hours buys; SaveEZ uses the standard feeds (the ones the Morpho oracles read) everywhere.
- **Provenance (L-07) on Robinhood.** Pools: `factory.getPool` plus pair, fee and in-range liquidity. Feeds: exact description, 8 decimals, positive answer, token symbol and 18 decimals. Markets: USDG loan, collateral, LLTV, IRM, the exact oracle address, at least 10,000 USDG supplied, and the oracle price within 1% of SaveEZ's feed. NVDA and SPY oracles are MorphoChainlinkOracleV2 from Morpho's factory `0xB7c1...cdF2` (plain shape, scale recomputed); they read the SVR proxy of the token feed, accepted because it reads the same aggregator with the same description. **Deviation:** the SPCX, GOOGL and AAPL markets (three of the five with real liquidity) use a custom oracle that Morpho's factory did not create (`isMorphoChainlinkOracleV2` is false). Inspected on chain: about 2.5 KB, no SSTORE, DELEGATECALL, CALL or SELFDESTRUCT (only STATICCALL), byte-identical across the three except the token and feed immutables, so it has no owner and cannot change. The script pins each one's exact code hash and checks `token()`, `baseFeed()` (same feed), `quoteFeed()` (USDG / USD) and `SCALE_FACTOR`. Measured on the fork: it refuses to price when the token feed is older than 349,200 s (97 h; getter `0xe4955b3d`), when USDG / USD is older than `MAX_QUOTE_AGE` = 90,000 s, or while the token's `oraclePaused()` is on; it still prices with a normal weekend-stale token feed. A refusal stops borrowing and liquidations in those markets until the feeds update (and makes the deploy script stop, since it reads `price()`). The mispriced CRWV market (CRWV collateral, CRCL feed) is refused by the feed check (fork test).
- **Issuer powers over vault balances.** Every Robinhood stock token is a BeaconProxy of one beacon in the shared registry `0xe10b...1b00`, which also holds a blocklist (`isBlocked`) and a global pause; each token has its own pause and `adminBurn(address, uint256)`. So the issuer can freeze a SaveEZ vault, the swap adapter or the router, pause one or all tokens (buys, withdrawals, collateral moves stop), burn tokens straight out of a vault or out of Morpho collateral, and upgrade all 205 tokens at once. None of this is visible to or preventable by SaveEZ. Today none of the deployed contracts is blocked and nothing is paused (fork test). The residual risk "Blocked vault and Morpho collateral" above still applies.
- **USDG admin powers.** USDG is an upgradeable Paxos proxy with pause, freeze (asset protection) and supply roles. Paxos can freeze a vault's or a user's USDG, freeze the fee recipient (handled: L-02 `FeePush` keeps the fee aside), pause all transfers (stops every buy, repayment, payroll run and earn exit), or upgrade the logic. PriceGuard values USDG at exactly 1 USD (I-07); the Morpho oracles of NVDA and the custom oracles divide by USDG / USD, SPY's does not.
- **Idle cash vault.** Steakhouse USDG `0xBeEf...09dd` is a Morpho Vault V2 (ERC-4626, `asset()` USDG, about 573M USDG). Read on chain: the receive-assets, send-shares and receive-shares gates are abdicated (can never be set), so a SaveEZ vault's exit cannot be gated; the send-assets gate (new deposits) can be set after a 7 day timelock; new adapters and cap increases wait 7 days; allocators and the curator's fee settings act immediately (bounded by Vault V2's fee caps). Vault V2 returns 0 from `maxDeposit`, so the script does not check it. Withdrawals can fail while the vault's markets are fully borrowed.

Test results after the migration:


- `forge build`: compiler run successful. `forge test`: `Ran 21 test suites ... 167 tests passed, 0 failed, 0 skipped (167 total tests)` (includes the new `UniswapV3SwapAdapter` suite and `AuditFixes` ported to the new adapter).
- Robinhood Chain mainnet fork (public RPC, Sunday 29 Nov 2026, stock feeds 43 to 62 h old, so recurring-buy tests give the feed a fresh timestamp with its real price): `$env:FOUNDRY_PROFILE="fork"; forge test` gives `Ran 3 test suites in 218.09s (386.12s CPU time): 23 tests passed, 0 failed, 0 skipped (23 total tests)` (DeployRobinhoodFork 10, RobinhoodProvenanceFork 9, SandwichFork 4).
- M-01 on the Robinhood pools (`test/fork/SandwichFork.t.sol`): for AAPL, MSTR, NVDA and SPY at 20, 100, 1,000 and 10,000 USDG per buy, every one of the 12 front-run sizes (100 to 1,000,000 USDG) reverts with exactly `NotExecutor`, for example `MSTR buy 10000 USDG | attacker trigger refused (NotExecutor) at 12/12 front-run sizes | keeper fill 120767699818869958776`, and the keeper's trigger of the same plan, in the same state, fills (plan slippage 10% so the control fills against a weekend-frozen feed).
- A dry run of `script/DeployRobinhood.s.sol` (no broadcast, throwaway sender) passed every check and estimated 32,611,318 gas; its JSON had exactly the keys and asset data of `deployments/robinhood.template.json`.

---

## Sell and limit orders (30 November 2026)

New: `src/SellRouter.sol`, the sell direction of `src/adapters/UniswapV3SwapAdapter.sol` (`swapExactStockForUsdc`), `PriceGuard.minUsdcOut` / `quoteUsdc`, and two functions on `EmployeeVault` (`setSellRouter`, `releaseForSale`). VaultFactory, SipRouter, Payroll, GiftBox and every existing constructor are unchanged. Not yet independently audited.

**What a person can do.** Sell stock or ETF tokens for USDG now (`sell`, owner only), or place a limit order (`placeOrder`): "sell all of `amount` if I get at least `limitPrice` USDG per whole token", optionally until `expiresAt` (at most 365 days; 0 = until cancelled). Tokens come from the vault or the wallet (`source`); USDG goes to the vault or the wallet (`proceedsTo`). Both are enums resolved at fill time to `factory.vaultOf(owner)` or `owner`: there is no address parameter, so proceeds can never go anywhere else. Selling is free (no fee, no fee recipient in SellRouter).

**Design and security decisions.**

- **How a fill reaches vault tokens.** `EmployeeVault.withdraw` stays owner only. The owner switches a sell router on in their own vault (`setSellRouter(router, true)`, off by default, revocable). An approved router may call `releaseForSale(stock, amount)`, which sends only to `msg.sender`, only listed assets (`factory.isSupported`: never USDG, never the earning position), only up to `idleOf` (stock locked as Morpho collateral is never released, and unpaid fees are never touched). This is the one change to "nobody but the owner takes value out": a router the owner chose. A VaultFactory-level immutable was not used because SellRouter needs the factory and the factory would need SellRouter (a construction cycle), and changing the VaultFactory constructor would break every existing deploy script and test. The approval is a standing permission: a router the owner approved (for example a malicious one, after phishing) can take all free stock now and everything that arrives later (every SIP buy, every deposit) until the owner revokes it, which is wider than a single phished `withdraw`. The app must only ever offer the deployed SellRouter address, show the switch and its state, and let the person turn it off in one tap. Collateral, USDC and the earning position stay out of reach either way.
- **No escrow, no reservation.** Tokens stay in the vault or wallet until the fill; the router holds them only inside `_execute` and checks it ends with exactly the stock it started with (`BadTransfer` otherwise). An order is an authorization, not a reservation: open orders may add up to more than the balance; a fill that finds too little free balance or allowance reverts and the order stays open (`canFill` reports `InsufficientBalance` / `InsufficientAllowance`). Wallet orders pull exactly the order amount at fill time with the owner's allowance.
- **Fill minimum.** `max(ceil(amount * limitPrice / 10**decimals), PriceGuard.minUsdcOut(stock, amount, slippage))`, passed to the adapter as its `minUsdcOut` and re-checked by the router on the receiver's USDG balance (`BelowMinimum`). `minUsdcOut` is the Chainlink value minus the asset's pool fee (D-C-07) minus `slippage`, and reverts on a price older than the asset's limit (26 h) or while `oraclePaused()` is on (D-C-01). `slippage` is the order's `maxSlippageBps` (at most 10%), capped at `keeperMaxSlippageBps` when the keeper fills (D-C-02); the owner and their own executors use the order's value, mirroring SipRouter plans. **A limit far below the oracle** therefore behaves as "sell at market, no worse than oracle minus pool fee minus slippage"; a fill is never below the limit, and a leaked keeper key cannot fill below the oracle minus the pool fee minus its cap whatever the limit says.
- **Market sell** is owner only (`msg.sender` is the seller; nobody can sell for someone else). Minimum: the larger of the owner's own `minUsdcOut` and the oracle floor with the owner's slippage (at most 10%). A floor that rounds to zero is refused.
- **Who may fill.** The owner, an executor the owner approved in SellRouter (`setExecutor`), or the keeper fixed at deployment unless the owner switched it off (`setKeeperAllowed(false)`). These settings are separate from SipRouter's (a buy executor is not a sell executor). A stranger gets `NotExecutor` (proved on the pool against front-run sizes, `test/SellRouterPool.t.sol`).
- **All or nothing.** No partial fills: the adapter reverts unless the pool takes the whole amount, and an order is either Filled once or stays Open. Simplest safe choice; documented for the app.
- **Order lifecycle.** Only the owner places and cancels (`cancelOrder` / `cancelOrders` are storage only, no external call, so nothing can block a cancel). Anyone may close an expired order (`expireOrder` / `expireOrders`), which moves nothing. Fills set `Filled` and unlist the order before any external call (checks-effects-interactions), and every state-changing function is `nonReentrant`. At most 50 open orders per person; open lists use swap-and-pop, so cancels and fills are O(1).
- **Adapter sell direction.** Same contract and the same canonical-factory pools as buys. The callback now pays only in the token the swap in progress sells (transient `_payToken`), only the amount the pool reports on that token's side (a pool claiming payment on the other side gets `BadCallback`), once, and at most the swap amount. A swap in either direction cannot start inside another (`Reentrancy`); a partial fill reverts.
- **No admin, no upgrade.** SellRouter has no owner and no setter; every address is immutable.

**Known limits.** PriceGuard values USDG at exactly 1 USD (I-07), so for sales a USDG discount loosens the oracle floor slightly and a premium only makes sales revert. Every sale (market or limit, owner included) waits while the feed is older than 26 h (weekends, holidays) or the token is oracle-paused; withdraw and cancel always work. `canFill` judges the limit at the oracle price after the pool fee (`LimitNotReached`), so a pool trading above the oracle can still fill an order `canFill` calls unreached; the keeper should simulate `fillOrder` for those too. The sandwich bound for keeper fills is the same as for keeper buys: up to the cap plus the pool fee plus any oracle/pool gap. Issuer powers (block, pause, `adminBurn`) apply to tokens in the vault and to the router as to any address.

**Tests.** `test/SellRouter.t.sol` (market sell from vault and wallet, oracle and pool-fee floors, slippage cap, own minimum, collateral never sold, loan and repay unchanged, stale and paused prices, broken exchanges, order placement rules and cap, keeper / executor / owner / stranger fills, keeper cap with a near-zero limit, expiry, cancel and fill races, router switched off, wallet allowance, overlapping orders, paging, `canFill` reasons, limit rounding), `test/SellRouterPool.t.sol` (the real UniswapV3SwapAdapter over a constant-product pool: market sell, keeper fill, a leaked keeper key sandwiching at seven push sizes either reverts or leaves the victim at least the capped floor, a stranger is refused at every size, weekend feed), `test/SellRouterReentrancy.t.sol` (a transfer-hook token and a re-entering exchange try to fill, sell or take stock mid-sale; all refused), sell cases in `test/UniswapV3SwapAdapter.t.sol` (both token orders, minimum, overcharge, double charge, cross-direction re-entry, wrong-side claim, partial fill), and the fork test `test/fork/SellFork.t.sol` on the real Robinhood pools.

**Results (30 November 2026).** `forge build`: compiler run successful. `forge test`: `Ran 33 test suites ... 258 tests passed, 0 failed, 2 skipped (260 total tests)` (191 before; the rest are this work plus the concurrent testnet suites). New suites: `SellRouter` 42 passed, `SellRouterPool` 5 passed, `SellRouterReentrancy` 3 passed; `UniswapV3SwapAdapter` 11 passed (3 new sell tests). Fork (public RPC): `$env:FOUNDRY_PROFILE="fork"; forge test --match-path "test/fork/*Sell*"` gives `Ran 1 test suite in 147.64s: 4 tests passed, 0 failed, 0 skipped (4 total tests)`, for example `NVDA limit fill by keeper: 999000305 USDG units (floor 989119159)` and `AAPL market sell: 1389139279364701865 tokens -> 499736612 USDG units (floor 494051263)`; `DeployRobinhoodFork` `test_fork_deploy_wiring` and `test_fork_json_hasEveryKey_andMatchesTheTemplate` passed with the new `sellRouter` key. The rest of the fork suite was not re-run for this change.
