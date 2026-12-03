/**
 * Fairblock Stabletrust (private pay) per chain, as plain data with NO imports, so lib/confidential.ts,
 * the security headers (lib/security-headers.ts, loaded by next.config.ts), the read-only check script
 * (scripts/fairblock-check.mjs) and the unit tests all read the same values.
 *
 * A code constant on purpose: an environment variable must never be able to switch on a payment path.
 * Add a chain here only after its contract was found and checked on chain (docs/FAIRBLOCK-PRIVATE-PAYROLL.md).
 *
 * Robinhood Chain mainnet (4663): Fairblock is live there. Found in Fairblock's own app
 * (app.stabletrust.io, network "robinhood_mainnet"), not yet in their docs or in the SDK's chain table
 * (@fairblock/stabletrust 2.0.17), so the SDK gets the address explicitly. Checked on chain on
 * 3 Dec 2026: the diamond's proxy code and all 18 facets have the same code hashes as Fairblock's
 * Arbitrum One contract, paused() is false, and it has recent activity. Its owner is a single key
 * (an EOA), not a multisig: a real risk that the app and the docs disclose.
 *
 * Robinhood Chain testnet (46630): no Fairblock contract, so private pay stays off there.
 */

export type FairblockDeployment = {
  /** Fairblock's Stabletrust diamond (EIP-2535, upgradeable by its owner). */
  contract: `0x${string}`;
  /** The one token SaveEZ uses with it (USDG on Robinhood Chain), 6 decimals. */
  token: `0x${string}`;
  /** The diamond's owner when last checked, for the warnings and the check script. Not trusted at run time. */
  ownerAtCheck: `0x${string}`;
  /** True when that owner was a plain key (EOA), not a multisig contract. */
  ownerIsSingleKey: boolean;
  /** When the address was checked on chain. */
  checkedOn: string;
};

export const FAIRBLOCK_BY_CHAIN: Readonly<Record<number, FairblockDeployment>> = {
  4663: {
    contract: "0xe76F1D7501ee4617fa2Cdf166680810EDC7bF4E0",
    token: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
    ownerAtCheck: "0x57Fd5E57B360476Be9b6C3f0cC0B6bA2ef2dEB92",
    ownerIsSingleKey: true,
    checkedOn: "2026-12-03",
  },
};

/** Fairblock's deployment on this chain, or undefined (then private pay is off). */
export const fairblockFor = (chainId: number): FairblockDeployment | undefined => FAIRBLOCK_BY_CHAIN[chainId];

/**
 * Whether private pay may run: a Fairblock contract on this chain for this cash token, and not a local
 * fork (Fairblock's network only answers steps sent to the real chain, so a step sent to a fork would
 * stay pending forever).
 */
export function privatePayAvailableFor(o: { chainId: number; cashToken: string; localFork: boolean }): boolean {
  const fb = fairblockFor(o.chainId);
  return !!fb && !o.localFork && fb.token.toLowerCase() === o.cashToken.toLowerCase();
}

/**
 * What the browser needs for private pay, allowed by the Content-Security-Policy only on a build whose
 * chain has a Fairblock deployment (lib/security-headers.ts):
 * - 'wasm-unsafe-eval': the SDK makes keys and proofs with a WebAssembly module served by this site.
 * - Fairblock's request log (stabletrust-backend-api) and FairyRing's public key (api-mainnet), which the
 *   SDK uses after a payment to keep Fairblock's own record of it (as Fairblock's app does). Both are
 *   optional for the payment itself: if they fail, the payment still goes through.
 * No script origin is added.
 */
export const FAIRBLOCK_CSP = {
  connect: ["https://stabletrust-backend-api.fairblock.network", "https://api-mainnet.fairblock.network"],
} as const;
