import { toFunctionSelector, type Hex } from "viem";
import { fairblockFor, privatePayAvailableFor } from "./fairblock-config.ts";
import { CASH, CHAIN_ID, IS_LOCAL_FORK } from "./network.ts";
import type { RawCall } from "./tx-eligibility.ts";

/**
 * Whether private pay (Fairblock Stabletrust) runs on this build, without React, so it can be unit
 * tested (private-pay.test.ts) and imported by lib/confidential.ts and the pages.
 *
 * On: a Robinhood Chain mainnet build (NEXT_PUBLIC_NETWORK=robinhood), where Fairblock is live
 * (lib/fairblock-config.ts pins the contract for chain 4663). Off: the testnet (no Fairblock there) and a
 * local anvil fork (Fairblock never answers steps sent to a fork). No environment variable can turn it on.
 */
export const FAIRBLOCK = fairblockFor(CHAIN_ID);
export const PRIVATE_PAY_AVAILABLE = privatePayAvailableFor({ chainId: CHAIN_ID, cashToken: CASH.address, localFork: IS_LOCAL_FORK });

/** The Fairblock contract functions, as the SDK calls them (src/constants.js, the Predicate-era signatures). */
const ATTESTATION = "(string,uint256,address,bytes)";
export const FAIRBLOCK_SIGNATURES = {
  createAccount: `createConfidentialAccount(bytes,${ATTESTATION})`,
  deposit: `deposit(address,uint256,${ATTESTATION})`,
  transfer: `transferConfidential(address,address,bytes,bool,${ATTESTATION})`,
  withdraw: `withdraw(address,uint256,bytes,bool,${ATTESTATION})`,
  applyPending: `applyPending(${ATTESTATION})`,
} as const;

/** Which private pay steps add exposure (and so pass the jurisdiction gate) and which are exits. */
export type PrivateStep = "turnOn" | "reveal" | "deposit" | "pay" | "withdraw" | "collect";

/**
 * The jurisdiction rule for private pay, mirroring lib/tx-eligibility.ts for calls that do not go through
 * useTx (the Fairblock SDK sends them with its own signer):
 * - deposit (fund the private balance) and pay (send to someone else) are "entry", like funding the
 *   payroll treasury and creating a payday: they need the /start attestation and an allowed country.
 * - withdraw and collect (back to the person's own wallet) are exits and are never blocked. Turning on
 *   private pay and unlocking the balance move no money (needed to receive pay), so they are never blocked.
 */
export const GATED_STEPS: ReadonlySet<PrivateStep> = new Set(["deposit", "pay"]);

/**
 * The calls handed to the jurisdiction gate for a gated step: the exact USDG approval SaveEZ sends
 * first and the Fairblock call itself (selector only). Fairblock's selectors are not in the gate's exit
 * rules, so they classify as "entry" (unknown calls fail closed). Empty for an exit, which is never checked.
 */
export function gateCallsFor(step: PrivateStep, contract: string, cashToken: string): RawCall[] {
  if (!GATED_STEPS.has(step)) return [];
  const sel = (sig: string) => toFunctionSelector(sig) as Hex;
  if (step === "deposit") return [{ to: cashToken, data: sel("approve(address,uint256)") }, { to: contract, data: sel(FAIRBLOCK_SIGNATURES.deposit) }];
  return [{ to: contract, data: sel(FAIRBLOCK_SIGNATURES.transfer) }];
}

/** Fairblock's share of a withdrawal of `amount` (whole cents) at `ppm` parts per million, as its SDK quotes it. */
export const withdrawShareFee = (amount: bigint, ppm: bigint) => (amount * ppm) / 1_000_000n;

/** ETH an employer needs for Fairblock's fees on `payments` private payments (gas comes on top). */
export const transferFeesFor = (payments: number, feePerPayment: bigint) => BigInt(Math.max(0, payments)) * feePerPayment;

const APPROVE_SELECTOR = "0x095ea7b3";

/**
 * Why a transaction must not be sent, or undefined. Refuses any ERC-20 approval to Fairblock's contract
 * other than the exact one SaveEZ is sending right now (`allowed`), so the SDK's own unlimited approval
 * (before a deposit, or for a fee if Fairblock ever charges fees in a token) can never reach the wallet.
 * Lowering an approval to 0 is always allowed.
 */
export function fairblockApprovalProblem(tx: { data?: unknown }, contract: string, allowed: bigint | undefined): string | undefined {
  const d = typeof tx.data === "string" ? tx.data.toLowerCase() : "";
  if (!d.startsWith(APPROVE_SELECTOR) || d.length < 138) return undefined;
  const spender = `0x${d.slice(34, 74)}`;
  if (spender !== contract.toLowerCase()) return undefined;
  const amount = BigInt(`0x${d.slice(74, 138)}`);
  if (amount === 0n || amount === allowed) return undefined;
  return "SaveEZ stopped an approval to Fairblock's contract that was larger than this step needs. Nothing was sent. Try again.";
}
