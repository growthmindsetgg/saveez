import { createHash } from "node:crypto";
import { SIP_FEE_BPS, feeLabel } from "../../contracts.ts";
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

const SKILL_LIST: Skill[] = [
  {
    name: "saveez-invest",
    description: `Prepare unsigned SaveEZ transactions (one-time buy, recurring stock SIP, ${CASH_SYMBOL} deposit to earn) for a wallet owner to review and sign. Use when a person wants to invest in Robinhood stock or ETF tokens on Robinhood Chain.`,
    body: (SITE, deployed) => `---
name: saveez-invest
description: Prepare unsigned SaveEZ transactions (one-time buy, recurring stock SIP, ${CASH_SYMBOL} deposit to earn) for a wallet owner to review and sign.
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
3. Confirm the person may buy (see "Who may buy"). If not, stop. If they confirm, add \`attested: true\` to the prepare_* call (without it the answer carries \`jurisdiction.attestationRequired\` and must not be signed).
4. Prepare:
   - \`prepare_buy\` { wallet, ticker, usdg } for a one-time buy (no SaveEZ fee).
   - \`prepare_sip_plan\` { wallet, ticker, usdg, every, buys } for a recurring buy. \`every\` is weekly, every_2_weeks or every_4_weeks; \`buys\` is how many buys it runs, 1 to 520 (ask the person; it is never defaulted), then the plan ends by itself. The approval is exactly what the wallet's plans still need. The SaveEZ keeper runs due buys; the person can switch it off on the Invest page. Fee: ${feeLabel(SIP_FEE_BPS)} per recurring buy.
   - \`prepare_deposit\` { wallet, usdg } to put ${CASH_SYMBOL} to work earning interest in the vault.
   - Amounts go in \`usdg\`: 25, "25" or "$25". At most ${MAX_CASH} ${CASH_SYMBOL} per request (the whole plan for a SIP). The old field name \`usdc\` still works.
   - On an error, read \`issues\` and retry with \`example\`, which keeps every value that was valid. Code \`not_deployed\` means SaveEZ has not launched yet; \`restricted_jurisdiction\` means the person may not buy: do not retry another way.
5. Show the person \`summary\`, \`fees\`, \`risks\` and every step: its \`toName\`, \`description\` and, for approvals, \`approves\` (spender and exact amount).
6. The person signs \`steps\` in order in their own wallet before \`expiresAt\`, or sends \`walletSendCalls\` (EIP-5792) in one request. No wallet in your agent? Give them \`review.url\` and \`review.howTo\`.
7. For a SIP, after the plan confirms, send the \`followUp\` request so the buys run on time. Then \`get_portfolio\` to confirm.

## Rules

- Never ask for a private key or seed phrase.
- Never change \`to\`, \`data\`, \`value\` or \`chainId\` of a prepared transaction. Prepare again instead.
- Check the wallet is on chain id ${NETWORK_INFO.chainId} before signing.
- Prices move, and Robinhood stock prices hold still while the market is closed. If a step fails or expires, prepare again.
`,
  },
  {
    name: "saveez-market-data",
    description: "Read-only market data for the Robinhood stock and ETF tokens on Robinhood Chain: search markets, best price across venues by trade size with the Chainlink reference, and a wallet's public SaveEZ holdings.",
    body: (SITE, deployed) => `---
name: saveez-market-data
description: Read-only market data for the Robinhood stock and ETF tokens on Robinhood Chain, plus a wallet's public SaveEZ holdings.
---

# SaveEZ: market data

Read-only tools. Nothing here changes anything or needs a sign-in. Network: ${network()}. Amounts are in ${CASH_SYMBOL}.

${deployed ? "Every tool below works." : "The market tools below work now; get_portfolio opens when the SaveEZ contracts are deployed (until then it answers not_deployed)."}

## Tools

- \`list_assets\` {}: the Robinhood stock and ETF tokens SaveEZ can buy, accepted spellings, limits and launch status.
- \`search_markets\` { query? }: all 205 Robinhood stock and ETF tokens. \`saveezAssets\` are buyable through SaveEZ; \`markets\` has prices, liquidity and tiers.
- \`get_quote\` { ticker, usdg? }: short answer: the best price across venues with the Chainlink reference, plus the SaveEZ buy estimate once live (\`answer\` is one sentence to show).
- \`get_stock_aggregate\` { ticker, sizesUsd? }: full detail for one token: every venue's price for each trade size, liquidity, price impact and the best route, with a compact \`summary\` first.
- \`get_portfolio\` { wallet }: ${CASH_SYMBOL}, assets in the vault, loans and recurring plans of one wallet.
- \`explain\` { topic }: ${AGENT_TOPICS.join(", ")}.

## How to call

- MCP: POST ${SITE}/mcp, method \`tools/call\`.
- REST: GET ${SITE}/api/agent/list_assets, GET ${SITE}/api/agent/get_quote?ticker=AAPL&usdg=25, GET ${SITE}/api/agent/get_stock_aggregate?ticker=NVDA, GET ${SITE}/api/agent/get_portfolio?wallet=0x...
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
