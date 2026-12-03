/**
 * Where Fairblock StableTrust (confidential transfers, used for private payroll) runs.
 *
 * Plain data with no imports, so next.config.ts (security headers) and unit tests can load it.
 *
 * Robinhood Chain mainnet (4663): Fairblock runs a StableTrust contract there with USDG enabled. Source:
 * Fairblock's own live app (https://app.stabletrust.io, chain "robinhood_mainnet"), checked 2026-12-03,
 * and on chain the same day: an EIP-2535 diamond with 18 facets, the same layout as Fairblock's
 * Arbitrum One contract. The SDK (@fairblock/stabletrust 2.0.17) has no table entry for 4663 yet, so
 * the address is passed to it explicitly.
 *
 * Robinhood Chain testnet (46630): Fairblock has no contract there, so private payroll stays off on
 * testnet builds and everyone is paid the normal way.
 *
 * A code constant on purpose: an environment variable must never be able to switch on a payment path
 * or point it at another contract.
 */
export type FairblockDeployment = {
  /** Fairblock's StableTrust contract (diamond) on this chain. */
  contract: `0x${string}`;
  /** The cash token Fairblock accepts there that private payroll uses (USDG). */
  token: `0x${string}`;
  /** When the address was last checked against Fairblock's app and the chain. */
  checked: string;
};

export const FAIRBLOCK_BY_CHAIN: Readonly<Record<number, FairblockDeployment>> = Object.freeze({
  4663: {
    contract: "0xe76F1D7501ee4617fa2Cdf166680810EDC7bF4E0",
    token: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
    checked: "2026-12-03",
  },
});

/**
 * Fairblock's deployment for this chain and cash token, or undefined when private payroll must stay off
 * (no contract on the chain, or the app's cash token is not the one Fairblock accepts there).
 */
export function fairblockFor(chainId: number, cashToken?: string): FairblockDeployment | undefined {
  const d = FAIRBLOCK_BY_CHAIN[chainId];
  if (!d) return undefined;
  if (cashToken !== undefined && cashToken.toLowerCase() !== d.token.toLowerCase()) return undefined;
  return d;
}

/**
 * Services the Fairblock SDK calls from the browser: its request log (encrypted randomness for the
 * auditor path, plus sender, receiver, token and transaction hash) and FairyRing's public key for that
 * encryption. Allowed in the page's connect-src only on builds where private payroll is on.
 */
export const FAIRBLOCK_CONNECT = Object.freeze([
  "https://stabletrust-backend-api.fairblock.network",
  "https://api-mainnet.fairblock.network",
]);
