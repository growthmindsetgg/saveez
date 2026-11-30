# Themes: research and plan

Status: Themes v1 is built as the "My themes" tab inside Research (partly built, beta). The numbers in this folder are the working values; where the code and this folder differ, the code and CLAUDE.md win.

SaveEZ moved from Base to Robinhood Chain (chain id 4663) on 29 November 2026. Themes now uses Robinhood stock and ETF tokens only (`web/lib/themes/catalog.ts`), with cash in USDG and no crypto. Files written before the move carry a dated note at the top saying what changed.

## What this folder is

Background for the Themes layer: "A Themes layer reads market news and sentiment, suggests tokenized stocks by the themes a person cares about, and proposes rebalances from time to time."

It summarises the research behind Themes so that everyone working on SaveEZ, and their AI assistants, share the same context: the outside rules that shape Themes, the portfolio rules, and the product concept.

## Themes v1 in one paragraph

The person picks the themes they care about (for example AI and chips, or big tech) and a risk level (Steady, Balanced or Bold). A deterministic engine in plain TypeScript, not an AI model, turns that into a split for new buys with set targets: no single stock above 15 percent, no theme above 40 percent, a limit on crypto-linked stocks (Coinbase (COIN), Circle (CRCL), Strategy (MSTR)) and a cash cushion in USDG. The targets shape new buys only; without a sell path a holding can drift above them, and the app says so. Each holding can show a Value score (how far below its 52-week high it is, compared with its own history) and a Mood score (a summary of recent news, weighted by how material it is). Neither predicts prices. (Smart DCA was dropped after a backtest, see research-agent.md.) Rebalancing uses new money only: the next payday or recurring buy goes to the underweight holdings, through the existing calls `Payroll.setSipPlanMany` (employees) or `SipRouter.setPlan` and `SipRouter.invest` (individuals). Approve mode only: the person confirms every plan change and every buy. No contract change is needed for v1. Every suggestion comes with a short "why" card and an entry in a decision log.

## What v1 does not do

- No selling. The contracts only buy, so there is no sell-side rebalancing.
- No automatic mode. Nothing runs without the person's confirmation.
- No pooled money, no fund token, no change to the vault, the fee or the lending path.
- No new assets. Themes works with the 22 assets the deployment has, plus two Robinhood tokens shown as a preview only (SNDK, GLD).

## Files

| File | What is in it |
|---|---|
| [weekly-plan.md](weekly-plan.md) | The weekly research and rebalance plan: news sources, the weekly job and its protection, model scoring and cost, storage, what the person sees each week, honesty, build steps and open questions |
| [research-agent.md](research-agent.md) | Research summary: how news agents work, the evidence (no credible edge for a weekly signal on mega-caps), what we must not claim, history highlights, and an illustrative backtest with its caveats (Smart DCA dropped, caps become targets for new buys) |
| [for-the-docs-page.md](for-the-docs-page.md) | Short, user-facing text for the guide's Themes section: targets for new buys, cushion, market mood, rebalancing with new money |
| [rules-summary.md](rules-summary.md) | Outside rules and constraints that shape Themes: Robinhood's jurisdiction rules, issuer controls and price feed handling |
| [policy.md](policy.md) | Portfolio rules: sleeves, risk levels, caps as targets for new buys, value tilt, drift bands, drawdown ladder, price checks, and the limits of today's SaveEZ contracts |
| [concept.md](concept.md) | Product concept: theme catalogue, basket steps, Value and Mood scores, the AI model's narrow role, safety against prompt injection and hype, "why" cards, screens, and the "information, not advice" framing |

## How to use it

- Treat numbers here as working values that can still change.
- Facts marked "(reported)" come from press or other secondary sources. Check them before relying on them.
- Where this folder and CLAUDE.md disagree, CLAUDE.md wins.
