import * as contracts from "../../contracts.ts";
import { BRAND } from "../../brand.ts";
import { CASH, CHAIN_ID, EXPLORER, IS_MAINNET, IS_TESTNET, NETWORK, NETWORK_NAME } from "../../network.ts";
import { NETWORKS } from "../../network-config.ts";

/**
 * Where the agent surface runs: the public site address and the network every tool answers on
 * (lib/network.ts: Robinhood Chain mainnet, chain id 4663, cash token USDG; or Robinhood Chain testnet,
 * chain id 46630, test cash tUSDG and test tokens like tAAPL). One place, so every discovery
 * document, tool result and transaction says the same thing.
 */

export const SITE = BRAND.url;
export const SITE_HOST = new URL(SITE).host;

/**
 * Origin to put in absolute links of a response: the configured public address when
 * NEXT_PUBLIC_SITE_URL is set, otherwise the origin the request came to (a preview deployment or
 * localhost then links to itself instead of a placeholder domain).
 */
export function siteFor(requestUrl?: string): string {
  if (process.env.NEXT_PUBLIC_SITE_URL || !requestUrl) return SITE;
  try {
    const u = new URL(requestUrl);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : SITE;
  } catch {
    return SITE;
  }
}

export type NetworkInfo = { key: string; name: string; chainId: number; mainnet: boolean; explorer: string; cashToken: string };

export const NETWORK_INFO: NetworkInfo = { key: NETWORK, name: NETWORK_NAME, chainId: CHAIN_ID, mainnet: IS_MAINNET, explorer: EXPLORER, cashToken: CASH.symbol };

/** The cash token every amount is counted in (USDG, 6 decimals). */
export const CASH_SYMBOL: string = CASH.symbol;
export const CASH_NAME: string = CASH.name;

/** "Robinhood Chain (chain id 4663)", or "Robinhood Chain Testnet (chain id 46630)". */
export const NET_LABEL = `${NETWORK_NAME} (chain id ${CHAIN_ID})`;
/** Where market data comes from: always Robinhood Chain mainnet (live prices), on testnet too. */
export const MARKET_NET_LABEL = `${NETWORKS.robinhood.name} mainnet (chain id ${NETWORKS.robinhood.chainId})`;

/** The read tools that work before the SaveEZ contracts are deployed (market data and explanations). */
export const MARKET_TOOLS = ["list_assets", "search_markets", "get_quote", "get_stock_aggregate", "explain"] as const;
/** The tools that need the SaveEZ contracts: they answer `not_deployed` until launch. */
export const LAUNCH_TOOLS = ["prepare_buy", "prepare_sip_plan", "prepare_deposit", "prepare_sell", "prepare_limit_sell", "prepare_cancel_order", "prepare_borrow", "prepare_repay", "prepare_lock", "prepare_rebalance", "get_portfolio", "get_orders"] as const;

/** The refusal every transaction tool gives while the SaveEZ contracts are not deployed. */
export const NOT_DEPLOYED_REASON = `SaveEZ contracts are not deployed on ${NETWORK_NAME} yet; market data tools work. Transaction tools (prepare_buy, prepare_sip_plan, prepare_deposit, prepare_sell, prepare_limit_sell, prepare_cancel_order, prepare_borrow, prepare_repay, prepare_lock, prepare_rebalance), get_portfolio and get_orders open at launch. Use ${MARKET_TOOLS.join(", ")} now.`;

/**
 * True when SaveEZ contracts exist on the selected network. lib/contracts.ts exports IS_DEPLOYED;
 * its own CHAIN_ID must also match the selected network and the SipRouter must be set, so a
 * configuration can never hand out addresses for another chain or the zero address.
 */
export function contractsDeployed(): { ok: true } | { ok: false; reason: string } {
  const c = contracts as unknown as Record<string, unknown>;
  const flag = c.IS_DEPLOYED;
  const contractsChain = typeof c.CHAIN_ID === "number" ? c.CHAIN_ID : undefined;
  const zero = /^0x0{40}$/i;
  const routerOk = typeof contracts.ADDR.router === "string" && !zero.test(contracts.ADDR.router);
  if (flag === false || contractsChain !== CHAIN_ID || !routerOk) return { ok: false, reason: NOT_DEPLOYED_REASON };
  return { ok: true };
}

/**
 * One line for discovery documents: what works right now. Before the deployment, read-only market
 * tools work and transaction tools open at launch.
 */
export function launchStatus(deployed = contractsDeployed().ok): string {
  return deployed
    ? `Status: live on ${NET_LABEL}. Every tool works; prepare_* return unsigned transactions.`
    : `Status: SaveEZ contracts are not deployed on ${NETWORK_NAME} yet. Read-only market tools work now (${MARKET_TOOLS.join(", ")}). Transaction tools (prepare_buy, prepare_sip_plan, prepare_deposit, prepare_sell, prepare_limit_sell, prepare_cancel_order, prepare_borrow, prepare_repay, prepare_lock, prepare_rebalance), get_portfolio and get_orders open at launch; until then they answer with code "not_deployed".`;
}

/**
 * Null on mainnet (real money). On testnet, the note discovery documents repeat: test money only.
 */
export const TESTNET_NOTE: string | null = IS_TESTNET
  ? `TEST NETWORK: ${NET_LABEL} runs SaveEZ test tokens (tAAPL, tNVDA and others) and ${CASH.symbol} (${CASH.name}). They have no real value and are not real money or securities. Free ${CASH.symbol} comes from its public faucet() and test ETH from Robinhood's testnet faucet. Market data tools still describe live ${MARKET_NET_LABEL} prices.`
  : null;

export const SIGN_WARNING =
  "Unsigned transactions only. SaveEZ never signs, holds keys or broadcasts. The wallet owner must review every step (contract, amount, network) and sign it in their own wallet. Prices move: prepared steps expire after about two minutes.";

export const SERVICE_VERSION = "1.1.0";
