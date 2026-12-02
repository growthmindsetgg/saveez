import { defineChain } from "viem";
import { DEPLOYMENT_RECORD } from "./deployment.ts";
import { NETWORKS, TESTNET_FAUCET_URL, resolveNetworkKey, type NetworkKey } from "./network-config.ts";

/**
 * Which network SaveEZ runs on, in one place. Two networks (lib/network-config.ts has the values and
 * the NEXT_PUBLIC_NETWORK rules):
 * - "robinhood": Robinhood Chain mainnet, chain id 4663, real money. Every address and URL comes from
 *   docs/robinhood-assets.json (read on chain). Production must set NEXT_PUBLIC_NETWORK=robinhood.
 * - "robinhood-testnet": Robinhood Chain testnet, chain id 46630, SaveEZ's own test tokens (tAAPL,
 *   tUSDG...) with no real value. The default while NEXT_PUBLIC_NETWORK is unset (the team runs on
 *   testnet first; change DEFAULT_NETWORK in lib/network-config.ts to move the default).
 *
 * Local anvil fork of mainnet (keeps chain id 4663, so it needs NEXT_PUBLIC_NETWORK=robinhood):
 *   anvil --fork-url https://rpc.mainnet.chain.robinhood.com --auto-impersonate
 * with NEXT_PUBLIC_NETWORK=robinhood and NEXT_PUBLIC_RPC_URL=http://127.0.0.1:8545 (and optionally
 * NEXT_PUBLIC_DEV_ACCOUNT) in web/.env.local. `IS_LOCAL_FORK` is true then, and only then.
 */
export type { NetworkKey };

/**
 * The selected network. NEXT_PUBLIC_NETWORK is read literally so Next.js inlines it into the browser
 * bundle; next.config.ts refuses unsupported values at build time.
 */
export const NETWORK: NetworkKey = resolveNetworkKey(process.env.NEXT_PUBLIC_NETWORK);
const NET = NETWORKS[NETWORK];

/** True on Robinhood Chain mainnet (real money). Also true for an unsupported value (fail closed). */
export const IS_MAINNET = NETWORK === "robinhood";
/** True on Robinhood Chain testnet: test tokens with no real value. Use IS_LOCAL_FORK for fork-only tools. */
export const IS_TESTNET = NETWORK === "robinhood-testnet";

/**
 * Whether the jurisdiction safeguards (the /start self-attestation, the IP country check in
 * lib/server/geo.ts and the send-time gate in lib/tx-eligibility.ts) may block actions. On mainnet
 * Robinhood stock tokens are Reg S securities, so they must (CLAUDE.md, Safety rules). On testnet the
 * tokens are SaveEZ's own test tokens with no value, not securities, so the code stays in place but
 * blocks nothing. Derived from the network only: there is no separate switch, and it is true unless the
 * build is positively the testnet. docs/LAUNCH.md has the same note.
 */
export const JURISDICTION_ENFORCED = !IS_TESTNET;

/** Official public RPC. Rate limited and not for production traffic: set NEXT_PUBLIC_RPC_URL to a paid RPC. */
export const DEFAULT_RPC_URL = NET.rpcUrl;
/** Official block explorer (Blockscout). */
export const EXPLORER = NET.explorer;
/** Blockscout API (read only). */
export const EXPLORER_API = `${EXPLORER}/api/v2`;
/** Robinhood's testnet faucet (free test ETH for gas). Shown on testnet only. */
export const TESTNET_FAUCET = TESTNET_FAUCET_URL;

export const NETWORK_NAME = NET.name;

/**
 * The chain for viem and wagmi. Canonical Multicall3 is at the same address on both networks (code
 * verified on chain; docs/ROBINHOOD-CHAIN.md). Its deployment block is not recorded, so it is left out.
 */
export const CHAIN = defineChain({
  id: NET.chainId,
  name: NET.name,
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [DEFAULT_RPC_URL] } },
  blockExplorers: { default: { name: "Blockscout", url: EXPLORER, apiUrl: EXPLORER_API } },
  contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" } },
  testnet: NET.testnet,
});
/** @deprecated Old name of CHAIN. */
export const robinhoodChain = CHAIN;

export const CHAIN_ID: number = CHAIN.id;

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

export type CashToken = { symbol: string; name: string; decimals: number; address: `0x${string}` };

/**
 * Mainnet: Global Dollar (USDG) by Paxos. Verified on chain (docs/robinhood-assets.json infra.usdg):
 * 6 decimals, upgradeable proxy with admin, pause and supply-control roles.
 */
export const MAINNET_CASH: CashToken = {
  symbol: "USDG",
  name: "Global Dollar",
  decimals: 6,
  address: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
};

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as const;
const recordUsdg = (v: unknown): `0x${string}` => (typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v) ? (v as `0x${string}`) : ZERO_ADDRESS);

/**
 * The cash token every buy, payday and loan is counted in.
 * - Mainnet: USDG (MAINNET_CASH).
 * - Testnet: tUSDG, "SaveEZ Test USDG" (6 decimals, public rate-limited faucet), deployed by
 *   script/DeployRobinhoodTestnet.s.sol. Its address comes from the testnet deployment record
 *   ("usdg"); the zero address until that record exists.
 */
export const CASH: CashToken = IS_TESTNET
  ? { symbol: "tUSDG", name: "SaveEZ Test USDG", decimals: 6, address: recordUsdg(DEPLOYMENT_RECORD.usdg) }
  : MAINNET_CASH;

/**
 * How copy describes the money here, so "real money" is never claimed on testnet. Mainnet:
 * "real money"; testnet: "test money with no real value".
 */
export const MONEY_WORDS = IS_TESTNET ? "test money with no real value" : "real money";
/** The calm label shown on every page on testnet (shell banner, chips). */
export const TESTNET_LABEL = "Test network · test money, no real value";

/**
 * One-time "buy at best price" on Markets sends cash through an outside DEX router. Mainnet only, and
 * off until explicitly switched on (NEXT_PUBLIC_MARKETS_BUY=1), after a real small buy was tested.
 * Always off on testnet: Markets shows live mainnet data, and test tokens are bought on Invest.
 */
export const MARKETS_BUY_ENABLED = IS_MAINNET && process.env.NEXT_PUBLIC_MARKETS_BUY === "1";
