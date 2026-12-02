import { createConfig, http, type Transport } from "wagmi";
import { injected, mock } from "wagmi/connectors";
import { CHAIN, IS_LOCAL_FORK, RPC_URL } from "./network";
import { lazyWalletConnect, walletConnectProjectId } from "./walletconnect";

/**
 * One chain only: the selected network (lib/network.ts: Robinhood Chain mainnet 4663, or Robinhood
 * Chain testnet 46630, the default while NEXT_PUBLIC_NETWORK is unset). Reads go through
 * NEXT_PUBLIC_RPC_URL when set (use a paid RPC in production, or http://127.0.0.1:8545 for a local fork).
 *
 * LOCAL TESTING ONLY. When NEXT_PUBLIC_DEV_ACCOUNT is set, a pretend wallet for that address is
 * offered. It only works against a local anvil fork of Robinhood Chain mainnet (anvil --fork-url
 * https://rpc.mainnet.chain.robinhood.com --auto-impersonate), never against the real network,
 * because it has no key and cannot sign anything. It is ignored unless the RPC is on this machine.
 */
const devAccount = IS_LOCAL_FORK ? (process.env.NEXT_PUBLIC_DEV_ACCOUNT as `0x${string}` | undefined) : undefined;

// The pretend wallet sends through the chain's default address, so point that at the local chain too.
const chain = devAccount ? { ...CHAIN, rpcUrls: { default: { http: [RPC_URL] } } } : CHAIN;

/**
 * Wallets (red audit W-01): every EIP-6963 wallet (MetaMask, Rabby, OKX, Coinbase Wallet...) is
 * discovered by wagmi as its own connector (`multiInjectedProviderDiscovery`), so two wallets never
 * fight over `window.ethereum`. With `ssr: true` they join the list when the page mounts, so the picker
 * (components/wallet/connect-button.tsx) reads them reactively. The generic `injected()` connector
 * stays only as the fallback for a wallet that does not announce itself; the picker hides it whenever a
 * discovered wallet exists (lib/wallet-connectors.ts).
 *
 * WalletConnect (phone wallets, QR code) is added only when NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID is set,
 * only in the browser (the server render has no picker rows to match: the picker shows it after mount), and
 * it stays asleep until chosen (lib/walletconnect.ts). Without the variable nothing changes.
 */
const wcProjectId = walletConnectProjectId();
const phoneWallets = wcProjectId && typeof window !== "undefined" ? [lazyWalletConnect(wcProjectId, window.location.origin)] : [];

export const config = createConfig({
  chains: [chain],
  connectors: devAccount ? [mock({ accounts: [devAccount] }), injected(), ...phoneWallets] : [injected(), ...phoneWallets],
  multiInjectedProviderDiscovery: true,
  // The selected chain is the only one, so only it needs a transport.
  transports: { [CHAIN.id]: http(RPC_URL) } as Record<(typeof CHAIN)["id"], Transport>,
  ssr: true,
});

declare module "wagmi" {
  interface Register {
    config: typeof config;
  }
}
