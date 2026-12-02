import type { Eip1193Provider, JsonRpcSigner, TransactionRequest } from "ethers";
import { CHAIN, CHAIN_ID, DEFAULT_RPC_URL, EXPLORER, NETWORK, NETWORK_NAME } from "./network.ts";

/** Shown when the wallet is on another network; the same words as `useTx`. */
export const WRONG_NETWORK = `Your wallet is on another network. Switch it to ${NETWORK_NAME}, then try again.`;

type Request = (args: { method: string; params?: unknown[] }) => Promise<unknown>;

/**
 * Refuses unless the wallet itself says it is on the network the site runs on (Robinhood Chain). Asks the wallet (`eth_chainId`)
 * every time instead of trusting a cached client or provider, because the wallet can switch network
 * after the page loaded, or between two payments.
 */
export async function assertWalletChain(request: Request, expected: number = CHAIN_ID): Promise<void> {
  let id: number;
  try {
    id = Number(BigInt((await request({ method: "eth_chainId" })) as string));
  } catch {
    throw new Error(WRONG_NETWORK);
  }
  if (id !== expected) throw new Error(WRONG_NETWORK);
}

/**
 * An ethers signer for the wallet that checks the wallet's real network right before EVERY
 * transaction it sends (ethers routes each send through `sendUncheckedTransaction`), so a switch
 * after load, or in the middle of a private payday, is refused before the wallet is asked to sign.
 * `ethers` is passed in so pages can keep loading it lazily.
 */
export function chainCheckedSigner(
  ethers: Pick<typeof import("ethers"), "BrowserProvider" | "JsonRpcSigner">,
  wallet: Eip1193Provider,
  address: string,
  expected: number = CHAIN_ID,
): JsonRpcSigner {
  const provider = new ethers.BrowserProvider(wallet, { chainId: expected, name: expected === CHAIN_ID ? NETWORK : `chain-${expected}` });
  class Checked extends ethers.JsonRpcSigner {
    override async sendUncheckedTransaction(tx: TransactionRequest): Promise<string> {
      await assertWalletChain((a) => wallet.request(a), expected);
      return super.sendUncheckedTransaction(tx);
    }
  }
  return new Checked(provider, address);
}

/** EIP-3085 `wallet_addEthereumChain` parameters for the selected network (Robinhood Chain mainnet or testnet). */
export type AddChainParams = {
  chainId: `0x${string}`;
  chainName: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  rpcUrls: string[];
  blockExplorerUrls: string[];
};

/**
 * What a wallet needs to add the selected network: chain id 4663 (0x1237) on mainnet, 46630 (0xb626)
 * "Robinhood Chain Testnet" on testnet, with that network's official RPC and Blockscout explorer
 * (lib/network-config.ts). Always the official public RPC, never NEXT_PUBLIC_RPC_URL:
 * that may carry a provider key, or be a local fork (http://127.0.0.1:8545) that would break the
 * person's wallet for the real chain afterwards.
 */
export function addChainParams(): AddChainParams {
  return {
    chainId: `0x${CHAIN_ID.toString(16)}`,
    chainName: NETWORK_NAME,
    nativeCurrency: { ...CHAIN.nativeCurrency },
    rpcUrls: [DEFAULT_RPC_URL],
    blockExplorerUrls: [EXPLORER],
  };
}

/**
 * Asks the wallet to switch to Robinhood Chain, and to add it first when the wallet does not know it
 * yet (error 4902, or -32603 with that code inside, which some wallets send). The person approves both
 * in their wallet. Throws what the wallet throws (for example 4001 when the person says no).
 */
export async function switchOrAddChain(request: Request): Promise<void> {
  const chainId = addChainParams().chainId;
  try {
    await request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
  } catch (e) {
    if (!isUnknownChain(e)) throw e;
    await request({ method: "wallet_addEthereumChain", params: [addChainParams()] });
  }
}

function isUnknownChain(e: unknown): boolean {
  const err = e as { code?: number; data?: { originalError?: { code?: number } }; cause?: { code?: number } } | null;
  return err?.code === 4902 || err?.data?.originalError?.code === 4902 || err?.cause?.code === 4902;
}
