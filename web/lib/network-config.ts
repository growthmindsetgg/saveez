/**
 * The networks SaveEZ can run on, as plain data with NO imports, so next.config.ts, the security
 * headers (lib/security-headers.ts) and lib/network.ts all read the same values and the same
 * NEXT_PUBLIC_NETWORK rules. lib/network.ts is still the one place pages import from.
 *
 * NEXT_PUBLIC_NETWORK:
 * - "robinhood" (aliases "robinhood-chain", "robinhood-mainnet"): Robinhood Chain mainnet, chain id
 *   4663, real money. Production and the local anvil fork of mainnet must set this.
 * - "robinhood-testnet" (alias "robinhood-chain-testnet"): Robinhood Chain testnet, chain id 46630,
 *   SaveEZ's own test tokens (tAAPL, tUSDG...) with no real value.
 * - unset: robinhood-testnet. The team runs on testnet first (decision 2026-11); switch the default
 *   here (DEFAULT_NETWORK) when mainnet becomes the normal build.
 * - anything else (for example a leftover "base"): next.config.ts stops the build. At run time an
 *   unsupported value counts as mainnet, so the jurisdiction safeguards stay on (fail closed).
 */

export type NetworkKey = "robinhood" | "robinhood-testnet";

/** Used when NEXT_PUBLIC_NETWORK is unset. The team's current choice: testnet first. */
export const DEFAULT_NETWORK: NetworkKey = "robinhood-testnet";

/** Every accepted spelling of each network (lower case). */
export const NETWORK_ALIASES: Readonly<Record<NetworkKey, readonly string[]>> = {
  robinhood: ["robinhood", "robinhood-chain", "robinhood-mainnet"],
  "robinhood-testnet": ["robinhood-testnet", "robinhood-chain-testnet"],
};

/**
 * The network a NEXT_PUBLIC_NETWORK value names: DEFAULT_NETWORK when it is empty, null when it is
 * not a supported value (next.config.ts refuses to build then).
 */
export function parseNetworkKey(raw: string | null | undefined): NetworkKey | null {
  const v = (raw ?? "").trim().toLowerCase();
  if (!v) return DEFAULT_NETWORK;
  for (const key of Object.keys(NETWORK_ALIASES) as NetworkKey[]) if (NETWORK_ALIASES[key].includes(v)) return key;
  return null;
}

/** The network to run on. An unsupported value is treated as mainnet (jurisdiction checks stay on). */
export const resolveNetworkKey = (raw: string | null | undefined): NetworkKey => parseNetworkKey(raw) ?? "robinhood";

export type NetworkConfig = {
  key: NetworkKey;
  chainId: number;
  name: string;
  /** Official public RPC (rate limited). NEXT_PUBLIC_RPC_URL overrides it for reads. */
  rpcUrl: string;
  /** Official block explorer (Blockscout). */
  explorer: string;
  testnet: boolean;
};

/**
 * Official URLs. Mainnet: docs/robinhood-assets.json. Testnet: docs/ROBINHOOD-CHAIN.md, "Testnet"
 * (RPC, Blockscout explorer and faucet published by Robinhood).
 */
export const NETWORKS: Readonly<Record<NetworkKey, NetworkConfig>> = {
  robinhood: {
    key: "robinhood",
    chainId: 4663,
    name: "Robinhood Chain",
    rpcUrl: "https://rpc.mainnet.chain.robinhood.com",
    explorer: "https://robinhoodchain.blockscout.com",
    testnet: false,
  },
  "robinhood-testnet": {
    key: "robinhood-testnet",
    chainId: 46630,
    name: "Robinhood Chain Testnet",
    rpcUrl: "https://rpc.testnet.chain.robinhood.com",
    explorer: "https://explorer.testnet.chain.robinhood.com",
    testnet: true,
  },
};

/** Robinhood's testnet faucet: free test ETH for gas (and Robinhood's own test stock tokens). */
export const TESTNET_FAUCET_URL = "https://faucet.testnet.chain.robinhood.com";
