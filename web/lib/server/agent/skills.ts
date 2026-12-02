import { createHash } from "node:crypto";
import { SIP_FEE_BPS, feeLabel } from "../../contracts.ts";
import { xpGuide } from "../../game.ts";
import { CASH_SYMBOL, NETWORK_INFO, contractsDeployed, launchStatus } from "./env.ts";
import { ATTESTATION_RULE, JURISDICTION_RULE } from "./jurisdiction.ts";
import { ACCEPTED_TICKERS, AGENT_TOPICS, MAX_CASH } from "./normalize.ts";

/**
 * Agent Skills (discovery RFC v0.2.0) served at /.well-known/agent-skills/. Each SKILL.md is built
 * from the strings below and the index digest is the sha256 of exactly those UTF-8 bytes, so the
 * two can never drift (no file on disk, no line-ending surprises). Both take the same `deployed`
 * flag (default: the live deployment state), so the launch status in a skill and its digest agree.
 */

export const SKILLS_SCHEMA = "https://schemas.agentskills.io/discovery/0.2.0/schema.json";

type Skill = { name: string; description: string; body: (site: string, deployed: boolean) => string };

const network = () => `${NETWORK_INFO.name} (chain id ${NETWORK_INFO.chainId})`;

/** The XP rules for the market-data skill, from lib/game.ts (xpGuide), so the skill and the app agree. */
function xpSkillSection(SITE: string): string {
  const g = xpGuide();
  return [
    "## XP and levels",
    "",
    `${g.principle} XP, levels and badges come only from what is on chain for a wallet; nothing can be bought.`,
    "",
    `- XP: ${g.rules.map((r) => `${r.xp} for ${r.per}`).join(", ")}.`,
    `- Levels: ${g.levels.rule} Titles: ${g.titles.map((t) => `${t.title} (${t.fromLevel}${t.andAbove ? "+" : ""})`).join(", ")}.`,
    `- Streak: ${g.streak.rules[0]} It pauses while a due buy is more than ${g.streak.graceDays} days late.`,
    `- Badges: ${g.badges.map((b) => b.name).join(", ")} (${g.badges[0]?.xp ?? 0} XP each).`,
    `- People can read the rules at ${SITE}/xp.`,
  ].join("\n");
}

const SKILL_LIST: Skill[] = [
  {
    name: "saveez-invest",
    description: `Prepare unsigned SaveEZ transactions (one-time buy, recurring stock SIP, ${CASH_SYMBOL} deposit to earn, sell now, limit sell order, cancel orders) for a wallet owner to review and sign. Use when a person wants to invest in, or sell, Robinhood stock or ETF tokens on Robinhood Chain.`,
    body: (SITE, deployed) => `---
name: saveez-invest
description: Prepare unsigned SaveEZ transactions (one-time buy, recurring stock SIP, ${CASH_SYMBOL} deposit to earn, sell now, limit sell order, cancel orders) for a wallet owner to review and sign.
---

# SaveEZ: prepare an investment

SaveEZ lets people buy Robinhood stock and ETF tokens on ${NETWORK_INFO.name}, once or on a schedule (a SIP), paying in ${CASH_SYMBOL}, into a vault only they control. This skill prepares the transactions. It never signs, never holds keys and never broadcasts.

Network: ${network()}. Cash token: ${CASH_SYMBOL}. Gas: ETH.

${launchStatus(deployed)}

## Who may buy

${JURISDICTION_RULE}

${ATTESTATION_RULE}

## Endpoints

- MCP (streamable HTTP, JSON-RPC 2.0): POST ${SITE}/mcp
- REST mirror: POST ${SITE}/api/agent/<tool> with a JSON body
- OpenAPI: ${SITE}/openapi.json

## Steps

1. Find the asset: \`list_assets\` (every ticker SaveEZ can buy and the limits) or \`search_markets\` { query }. Tickers are plain Robinhood symbols (${ACCEPTED_TICKERS.slice(0, 6).join(", ")}, ...) in any case; "$AAPL" or the company name also work. Crypto is not offered.
2. Optional: \`get_quote\` { ticker, usdg } for a price, \`get_portfolio\` { wallet } for ${CASH_SYMBOL} and existing plans.
3. Confirm the person may buy (see "Who may buy"). If not, stop. If they confirm, add \`attested: true\` to the prepare_buy, prepare_sip_plan, prepare_deposit, prepare_borrow, prepare_lock or prepare_rebalance call (selling and repaying are exits and need none) (without it the answer carries \`jurisdiction.attestationRequired\` and must not be signed).
4. Prepare:
   - \`prepare_buy\` { wallet, ticker, usdg } for a one-time buy (no SaveEZ fee).
   - \`prepare_sip_plan\` { wallet, ticker, usdg, every, buys } for a recurring buy. \`every\` is weekly, every_2_weeks or every_4_weeks; \`buys\` is how many buys it runs, 1 to 520 (ask the person; it is never defaulted), then the plan ends by itself. The approval is exactly what the wallet's plans still need. The SaveEZ keeper runs due buys; the person can switch it off on the Invest page. Fee: ${feeLabel(SIP_FEE_BPS)} per recurring buy.
   - \`prepare_deposit\` { wallet, usdg } to put ${CASH_SYMBOL} to work earning interest in the vault.
   - \`prepare_sell\` { wallet, ticker, amount | percent, source?, proceedsTo?, slippageBps? } to sell now (no SaveEZ fee). \`source\` is "vault" (default) or "wallet"; the ${CASH_SYMBOL} goes to the vault or the wallet (default: where the tokens were), never anywhere else. The first sale from a vault adds a step that switches selling on for it (a standing permission for the deployed SaveEZ SellRouter only; the person can switch it off on the Sell page). Selling pauses while the market is closed.
   - \`prepare_limit_sell\` { wallet, ticker, amount | percent, limitPrice, expiresInDays? } for a limit sell order: all or nothing, filled only when the price reaches \`limitPrice\` ${CASH_SYMBOL} per token. The tokens stay where they are until it fills, and SaveEZ holds the amount for the order: until it fills or is cancelled it is not available to sell, withdraw, lock or send (get_portfolio shows \`inOpenOrders\` and \`available\` per asset).
   - \`prepare_cancel_order\` { wallet, orderIds | all: true } to cancel open orders (ids from \`get_orders\` { wallet }). Cancelling is an exit: it needs no attestation and is never blocked.
   - Selling is an exit too: \`prepare_sell\`, \`prepare_limit_sell\` and \`prepare_cancel_order\` need no attestation and are never blocked by the country check.
   - Loans (each stock is its own isolated Morpho loan): \`prepare_borrow\` { wallet, ticker?, usdg, risk?, lockFreeStock? } borrows ${CASH_SYMBOL} to the wallet itself, split across every locked stock when \`ticker\` is left out, so each loan has the same safety. Set \`lockFreeStock: true\` only when the person asked to lock free stock as needed. \`prepare_lock\` { wallet, locks: [{ ticker, amount | percent }] } locks free vault stock ("weakest" means the stock behind the weakest loan). \`prepare_rebalance\` { wallet, usdg? } moves part of the weakest loan to the others in one transaction. These need \`attested: true\` like a buy. \`prepare_repay\` { wallet, ticker?, usdg | all } repays (riskiest loan first, each loan's fee first); repaying is an exit and is never blocked.
   - Amounts go in \`usdg\`: 25, "25" or "$25". At most ${MAX_CASH} ${CASH_SYMBOL} per request (the whole plan for a SIP). The old field name \`usdc\` still works.
   - On an error, read \`issues\` and retry with \`example\`, which keeps every value that was valid. Code \`not_deployed\` means SaveEZ has not launched yet; \`restricted_jurisdiction\` means the person may not buy: do not retry another way.
5. Show the person \`summary\`, \`fees\`, \`risks\` and every step: its \`toName\`, \`description\` and, for approvals, \`approves\` (spender and exact amount).
6. The person signs \`steps\` in order in their own wallet before \`expiresAt\`, or sends \`walletSendCalls\` (EIP-5792) in one request. No wallet in your agent? Give them \`review.url\` and \`review.howTo\`.
7. For a SIP, after the plan confirms, send the \`followUp\` request so the buys run on time. Then \`get_portfolio\` to confirm, and \`get_progress\` { wallet } if the person asks about their XP: a running plan earns XP and the Autopilot badge, each buy that runs adds more. XP only comes from what happens on chain; never promise XP for anything else.

## Rules

- Never ask for a private key or seed phrase.
- Never change \`to\`, \`data\`, \`value\` or \`chainId\` of a prepared transaction. Prepare again instead.
- Check the wallet is on chain id ${NETWORK_INFO.chainId} before signing.
- Prices move, and Robinhood stock prices hold still while the market is closed. If a step fails or expires, prepare again.
`,
  },
  {
    name: "saveez-market-data",
    description: "Read-only market data for the Robinhood stock and ETF tokens on Robinhood Chain: search markets, best price across venues by trade size with the Chainlink reference, a wallet's public SaveEZ holdings, and its XP, level, streak and badges.",
    body: (SITE, deployed) => `---
name: saveez-market-data
description: Read-only market data for the Robinhood stock and ETF tokens on Robinhood Chain, plus a wallet's public SaveEZ holdings and its XP, level, streak and badges.
---

# SaveEZ: market data

Read-only tools. Nothing here changes anything or needs a sign-in. Network: ${network()}. Amounts are in ${CASH_SYMBOL}.

${deployed ? "Every tool below works." : "The market tools below work now; get_portfolio and get_progress open when the SaveEZ contracts are deployed (until then they answer not_deployed)."}

## Tools

- \`list_assets\` {}: the Robinhood stock and ETF tokens SaveEZ can buy, accepted spellings, limits and launch status.
- \`search_markets\` { query? }: all 205 Robinhood stock and ETF tokens. \`saveezAssets\` are buyable through SaveEZ; \`markets\` has prices, liquidity and tiers.
- \`get_quote\` { ticker, usdg? }: short answer: the best price across venues with the Chainlink reference, plus the SaveEZ buy estimate once live (\`answer\` is one sentence to show).
- \`get_stock_aggregate\` { ticker, sizesUsd? }: full detail for one token: every venue's price for each trade size, liquidity, price impact and the best route, with a compact \`summary\` first.
- \`get_portfolio\` { wallet }: ${CASH_SYMBOL}, assets in the vault, loans and recurring plans of one wallet.
- \`get_orders\` { wallet }: the wallet's open limit sell orders, each with its id, limit price, the least ${CASH_SYMBOL} it gets, expiry and why it has not filled yet (\`fillCheck\`).
- \`get_points\` { address }: the wallet's weekly SaveEZ points (this week, last week, all-time, rank). Read only; points have no cash value.
- \`get_progress\` { wallet }: the wallet's level and title, XP, XP to the next level, streak and badges earned or locked, with an XP breakdown and \`notRead\` (what the agent API cannot see).
- \`explain\` { topic }: ${AGENT_TOPICS.join(", ")}. \`xp\` returns the XP rules as text and as data.

${xpSkillSection(SITE)}

## How to call

- MCP: POST ${SITE}/mcp, method \`tools/call\`.
- REST: GET ${SITE}/api/agent/list_assets, GET ${SITE}/api/agent/get_quote?ticker=AAPL&usdg=25, GET ${SITE}/api/agent/get_stock_aggregate?ticker=NVDA, GET ${SITE}/api/agent/get_portfolio?wallet=0x..., GET ${SITE}/api/agent/get_progress?wallet=0x..., GET ${SITE}/api/agent/explain?topic=xp
- Markdown search: GET ${SITE}/.well-known/search?q=nvda

Every response says which network it is for. Stock prices hold still while the US market is closed. Prices are recent, not a guarantee, and nothing here is investment advice.
`,
  },
];

export const SKILL_NAMES = SKILL_LIST.map((s) => s.name);

/** The exact text served for a skill, or undefined. */
export function skillMarkdown(name: string, site: string, deployed = contractsDeployed().ok): string | undefined {
  return SKILL_LIST.find((s) => s.name === name)?.body(site, deployed);
}

export const sha256Hex = (text: string) => createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");

export const skillPath = (name: string) => `/.well-known/agent-skills/${name}/SKILL.md`;

/** The index. `site` and `deployed` must be the values skillMarkdown gets, so each digest matches the bytes served. */
export function skillsIndex(site: string, deployed = contractsDeployed().ok) {
  return {
    $schema: SKILLS_SCHEMA,
    skills: SKILL_LIST.map((s) => ({
      name: s.name,
      type: "skill-md",
      description: s.description,
      url: skillPath(s.name),
      digest: `sha256:${sha256Hex(s.body(site, deployed))}`,
    })),
  };
}
