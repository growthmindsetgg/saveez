import { defineChain } from "viem";

/**
 * Which network SaveEZ runs on, in one place: Robinhood Chain (chain id 4663, gas paid in ETH).
 * Source of truth for every address and URL here: docs/robinhood-assets.json (read on chain).
 *
 * There is no hosted test network. Development runs against a local anvil fork of Robinhood Chain
 * mainnet (the fork keeps chain id 4663):
 *   anvil --fork-url https://rpc.mainnet.chain.robinhood.com --auto-impersonate
 * with NEXT_PUBLIC_RPC_URL=http://127.0.0.1:8545 (and optionally NEXT_PUBLIC_DEV_ACCOUNT) in web/.env.local.
 * `IS_LOCAL_FORK` is true then, and only then.
 */
export type NetworkKey = "robinhood";

/** The only network. NEXT_PUBLIC_NETWORK may be "robinhood" or unset; next.config.ts refuses other values at build time. */
export const NETWORK: NetworkKey = "robinhood";

/** Always true: Robinhood Chain mainnet is the only network (real money). */
export const IS_MAINNET = true;
/** Always false: there is no hosted test network. Kept so older imports compile. Use IS_LOCAL_FORK for dev-only tools. */
export const IS_TESTNET = false;

/** Official public RPC. Rate limited and not for production traffic: set NEXT_PUBLIC_RPC_URL to a paid RPC. */
export const DEFAULT_RPC_URL = "https://rpc.mainnet.chain.robinhood.com";
/** Official block explorer (Blockscout). */
export const EXPLORER = "https://robinhoodchain.blockscout.com";
/** Blockscout API (read only). */
export const EXPLORER_API = `${EXPLORER}/api/v2`;

export const robinhoodChain = defineChain({
  id: 4663,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [DEFAULT_RPC_URL] } },
  blockExplorers: { default: { name: "Blockscout", url: EXPLORER, apiUrl: EXPLORER_API } },
  // Canonical Multicall3, code verified on chain. Its deployment block is not recorded, so it is left out.
  contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" } },
});

export const CHAIN = robinhoodChain;
export const CHAIN_ID: number = CHAIN.id;
export const NETWORK_NAME = "Robinhood Chain";

/** Browser and server RPC. NEXT_PUBLIC_RPC_URL overrides the public default (use a paid RPC in production). */
export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL || DEFAULT_RPC_URL;

/** True when RPC_URL points at this machine (a local anvil fork of Robinhood Chain mainnet). */
export function isLoopbackRpc(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host.endsWith(".localhost");
  } catch {
    return false;
  }
}

/**
 * LOCAL DEVELOPMENT ONLY: the site reads a local anvil fork of Robinhood Chain mainnet. Dev-only tools
 * (the /demo page) are shown only then. A deployed site never reads a loopback RPC, so it is false there.
 */
export const IS_LOCAL_FORK = isLoopbackRpc(RPC_URL);

export const explorerTx = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const explorerAddress = (addr: string) => `${EXPLORER}/address/${addr}`;

/**
 * The cash token every buy, payday and loan is counted in: Global Dollar (USDG) by Paxos.
 * Verified on chain (docs/robinhood-assets.json infra.usdg): 6 decimals, upgradeable proxy with
 * admin, pause and supply-control roles.
 */
export const CASH = {
  symbol: "USDG",
  name: "Global Dollar",
  decimals: 6,
  address: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
} as const;

/**
 * One-time "buy at best price" on Markets sends cash through an outside DEX router. It is off until
 * explicitly switched on (NEXT_PUBLIC_MARKETS_BUY=1), after a real small buy was tested.
 */
export const MARKETS_BUY_ENABLED = process.env.NEXT_PUBLIC_MARKETS_BUY === "1";
