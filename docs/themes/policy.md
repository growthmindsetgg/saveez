# Themes portfolio policy (proposal)

These are the rules the deterministic engine would follow. They come from the research default policy, adapted to SaveEZ's words and contracts. All numbers are working values that can still change. The AI model never sets or overrides any of them. Where this page and `web/lib/themes/policy.ts` differ, the code wins.

> Written for Base. On 29 November 2026 SaveEZ moved to Robinhood Chain (chain id 4663). Themes now works only with Robinhood stock and ETF tokens: the 21 SaveEZ SIP assets plus two preview-only tokens (SNDK and GLD), listed in `web/lib/themes/catalog.ts`. There is no crypto, so the crypto sleeve became a cap on crypto-linked stocks (Circle (CRCL), Strategy (MSTR); Coinbase (COIN) left the asset list on 3 Dec 2026), and the cash cushion is kept in USDG. The numbers below are updated to match the code.

The caps are enforced in code on every suggested split, and checked again right before a transaction is built. They are **targets for new buys, not limits on holdings**: the contracts cannot sell, and a 2018 to 2026 backtest of new-money-only rebalancing (run on the Base-era asset list) saw a crypto slice drift to about 41 percent and one stock to about 31 percent (research-agent.md). The app shows a drift notice when a holding is above its target. Holding them as hard limits would need a sell path, which is a contract change (proposed in its own issue).

## Why the rules look like this

- The usable universe is small. Robinhood lists 205 stock and ETF tokens on Robinhood Chain, but only 21 have both a verified Chainlink feed and a Uniswap v3 USDG pool with at least $50k and enough in-range depth (tier `sip` or `borrow` in `docs/robinhood-assets.json`). These are the SaveEZ assets: 16 stocks and 5 ETFs (SPY, QQQ, SGOV, SLV, USO).
- Most of the stocks are large US tech companies and move together. "Diversified" here means a few groups (large tech, broad ETFs, real assets, cash), not hundreds of names. The app should say so plainly.
- Circle (CRCL) and Strategy (MSTR) move with crypto prices, so they share one crypto-linked cap.
- NVDA, AMD, MU, INTC, MSFT, DELL, PLTR and SNDK form an AI and chips cluster (`aiChips` in the catalog; GOOGL, META and AMZN partly too).

## Sleeves

| Sleeve | What it holds |
|---|---|
| Stocks (core) | The person's themes, mapped onto the tokenized stocks that exist. At least 5 names where the asset list allows it |
| Crypto-linked stocks | No crypto itself. CRCL and MSTR sit in the stock sleeve but share one cap |
| Risk bucket | A small slice for high-volatility names (`riskOnly` in the catalog: SPCX, MSTR, USO, and SNDK as a preview). Balanced and Bold only |
| Cash cushion (USDG) | Spare USDG, kept as cash. A buffer for price gaps and for new buys. In the vault it can earn interest through the existing yield adapter |

## Risk levels

The person picks one with a 3-question quiz (time horizon, reaction to a 20 percent drop in a month, comfort with volatile names). Values from `RISK_LEVELS` in `web/lib/themes/policy.ts`. Robinhood Chain has no crypto assets in SaveEZ, so the old crypto slice went to stocks and funds.

| Sleeve target | Steady | Balanced (default) | Bold |
|---|---|---|---|
| Stocks and funds | 70% | 85% | 88% |
| Risk bucket | 0% | 5% | 7% |
| Cash cushion (USDG) | 30% | 10% | 5% |
| Cash floor | 20% | 5% | 5% |
| Crypto-linked stocks cap | 5% | 10% | 15% |
| Volatility target (yearly, proposal, not in code) | 10% | 18% | 24% |

Note: the earlier concept draft gave risk buckets of 5, 10 and 20 percent. This table uses the more cautious policy numbers.

## Caps (targets for new buys)

| Cap | Limit |
|---|---|
| Single stock | 15% of the portfolio (20% of the stock sleeve) |
| Single theme | 40% of the portfolio |
| Crypto-linked stocks (CRCL, MSTR together) | 5% Steady, 10% Balanced, 15% Bold |
| Cash cushion | at least 5% (Steady: at least 20%) |
| AI and chips cluster (NVDA, AMD, MU, INTC, MSFT, DELL, PLTR, SNDK) | 35% of the portfolio |
| Any group with 90-day pairwise correlation above 0.85 | treated as one cluster, 35% |
| Single risk-bucket asset | 2.5% |
| New holding with correlation above 0.9 to an existing one in the same sleeve | not added, unless it replaces that holding |

Excess over a cap is spread pro rata to the other holdings. No leverage: total exposure never goes above 1x.

## Weights inside a sleeve

- Start from equal weights per theme and per holding (see concept.md), or inverse volatility (1 divided by 60-day volatility) once price history is wired in.
- Theme preference can move a holding by up to 30 percent of its base weight, still inside the caps.
- If forecast volatility is above the target, scale the stock and risk sleeves down (to no less than 0.6x). The difference stays in cash (USDG).

## Value tilt

A slow, bounded tilt toward holdings that are further below their 52-week high than usual. It is not a claim to buy low: the backtest could not show that it adds return (research-agent.md). The weekly plan logs it against plain weekly buying and turns it off if it does not help.

1. **Quality gate.** Only stocks with positive free cash flow, a positive operating margin and net debt below 3x EBITDA can be tilted up. SPCX (no public figures) and MSTR (a bitcoin proxy) are risk bucket only.
2. **Value score** = half of (forward P/E against its own 5-year median, inverted) plus half of (drawdown from the 52-week high), each as a z-score, clipped to -2 and +2. ETFs use the drawdown half only.
3. **Trend filter.** If the price is below its 200-day average and its 3-month return is in the bottom quarter, no upward tilt. This avoids buying a falling knife.
4. **Tilt** = base weight x (1 + 0.125 x score). That keeps every tilt within plus or minus 25 percent of the base weight. Caps are applied again afterwards.

## Smart DCA (removed)

An earlier draft scaled each buy between 0.5x and 1.5x from value and mood. It was removed on November 16, 2026: in the backtest it lost to plain weekly buying in 24 of 24 rolling 3-year windows (median 1.4 points of return a year), because with a fixed weekly paycheck it can only spend money it parked earlier (research-agent.md). Every week now buys the full planned amount.

## Drift bands and rebalancing

- Check every day. A sleeve or holding is out of band when it is more than 5 percentage points or more than 25 percent of its target away (the "5/25" rule).
- Rebalance halfway back to target, to keep turnover and fees low.
- Skip any trade below $5 or 0.25 percent of the portfolio.
- A weekly proposal is shown to the person even if nothing is out of band.
- In SaveEZ v1 a rebalance is a new split for the next buys, not a sale (see the last section).

## Drawdown ladder

Measured on the portfolio value against its peak.

| Fall from peak | Action |
|---|---|
| 10% | Risk bucket to 0. No value tilt on names that fail the trend filter |
| 20% | Stock targets x 0.75. The difference stays in cash (USDG) |
| 30% | Stock targets x 0.5. Tell the person, and propose nothing further without their review |
| Recovery | Step back up one level after 20 trading days, or after half the fall is recovered, whichever comes first |

- No per-stock stop-loss in the core. At 30 percent below its 52-week high and below its 200-day average, a stock gets no new buys and is flagged for review.
- In v1 the ladder can only slow or pause buying, because there is no selling.

## Price checks before any stock buy

A stock buy is only proposed when all of these hold:

- The token's Chainlink feed on Robinhood Chain answers above zero and is no older than the contracts allow (PriceGuard: 26 hours for every asset). The feeds publish 24/5 and hold Friday's last price over weekends and holidays, so weekend buys wait for Monday's first update.
- The token's `oraclePaused()` (corporate actions) is off and the token is not paused by the issuer. Robinhood says the staleness check is the main guard and `oraclePaused()` is advisory.
- There is no Chainlink L2 sequencer uptime feed for Robinhood Chain, so no on-chain sequencer check is possible. The keeper should skip runs when Robinhood's status page reports trouble or the latest block is more than about a minute old (off-chain, not enforced).
- The feed already prices one token with the dividend multiplier applied, so it is compared with the pool price directly. The pool price is within 1 percent of the feed. (The concept draft used 1.5 percent. Pick one.)
- Slippage against the oracle: at most 50 bps for stocks and ETFs, 100 bps for the risk bucket. Minimum output is set from the oracle, never from an exchange quote. Size buys with the measured price impact, not pool TVL (`quote10kUsdg` in `docs/robinhood-assets.json`).

## SaveEZ constraints

What today's contracts allow, and what that means for the policy.

| Constraint | Effect on Themes v1 |
|---|---|
| 21 Robinhood stock and ETF tokens on Robinhood Chain; no hosted test network (development runs on a local anvil fork of mainnet) | The stock sleeve can be met with real assets. SNDK and GLD (tier `buy-once`, no SaveEZ route) show as preview only and are never bought |
| Payroll plans hold at most 6 assets (`MAX_ALLOCATIONS = 6`) | A theme basket must fit in 6 holdings per payday. The engine picks the 6 that close the most drift |
| SipRouter has one recurring plan per asset (`setPlan`, `cancelPlan`), each with 1 to 520 buys (`buysLeft`), and only the person, the SaveEZ keeper or an executor the person approved can run it | An individual's basket is several plans, one per asset, plus one-time `invest` calls |
| Contracts can only buy (no sell path in `UniswapV3SwapAdapter`) | Rebalancing is new money only: the next payday share or recurring buy goes to underweight holdings. Real selling needs a contract change, an agreed issue and a redeploy |
| Asset list fixed at deployment (`VaultFactory`) | Themes cannot add assets. Locked theme cards say "unlocks when tokenized and supported" |
| Price age is fixed at deployment in `PriceGuard` (26 hours for every asset on Robinhood Chain) | Recurring buys and the payroll emergency rule refuse older prices on chain. The app shows "market closed" instead of proposing a buy that would be refused |
| `claimMany` / `claimWithSipMany` require exactly one minimum per leg, and `claim()` refuses a plan with more than one leg (audit L-05) | Themes uses `claimMany` or `claimWithSipMany` with a per-leg minimum, as the site already does |
| Borrowing and the emergency rule are core | The emergency rule always beats theme weights. Themes never proposes a split that would push loan health below the person's threshold |
| Approve mode only | Every plan change is a transaction the person signs |
| Issuer controls | Robinhood's issuer can block an address, pause one or all tokens, burn tokens from any address and upgrade all tokens at once. A paused token gets no new buys |
| Jurisdiction | Robinhood stock tokens may not be offered to US persons and are restricted in Canada, the UK, Switzerland and Robinhood's prohibited countries. The Themes page shows the server-side country notice and disables buying when it blocks |
