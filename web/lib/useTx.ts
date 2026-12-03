"use client";

import { useCallback, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { erc20Abi, type Abi, type WalletClient } from "viem";
import { useAccount, usePublicClient, useWalletClient, useWriteContract } from "wagmi";
import { type Address } from "./contracts";
import { CHAIN, CHAIN_ID } from "./network";
import { refreshAll } from "./refresh";
import { toRaw, type BlockReason } from "./tx-eligibility";
import { explainTxError, withKnownErrors } from "./txError";
import { useTxEligibility } from "./useTxEligibility";
import { actionOfCalls, trackEvent } from "@/components/analytics-beacon";
import { WRONG_NETWORK } from "./walletChain";
import { atomicBatchSupported, CAPABILITIES_TIMEOUT_MS, RECEIPT_TIMEOUT_MS, withTimeout } from "./tx-timeouts";

export type Call = {
  label: string;
  address: Address;
  abi: Abi | readonly unknown[];
  functionName: string;
  args?: readonly unknown[];
};

/**
 * Optional hooks for a run, used by the payday tracker (lib/payday.ts, components/private-payday.tsx)
 * so a payment is saved the moment the wallet returns its hash, before any receipt wait.
 */
export type RunOptions = {
  /** Right before the wallet is asked to sign (after the jurisdiction gate, the simulation and the gas estimate). */
  onAsking?: () => void;
  /** The hash the moment the wallet returns it (again with the new hash if the wallet speeds it up). Turns off one-signature batches. */
  onSent?: (hash: `0x${string}`) => void;
  /** The wallet cancelled or replaced a sent transaction, so it did not run. */
  onReplaced?: (hash: `0x${string}`) => void;
  /** The run failed after it started sending; `e` says why (for example the person refused in the wallet). */
  onFailed?: (e: unknown) => void;
};

export type TxState = {
  busy: boolean;
  step?: string;
  error?: string;
  hash?: `0x${string}`;
  /** Every transaction hash of the last run, in order (one for a batch, one per step otherwise). */
  hashes?: `0x${string}`[];
  done?: string;
  /** Set when the jurisdiction gate (lib/tx-eligibility.ts) stopped the run; TxStatus then links to /start. */
  blocked?: BlockReason;
};

/**
 * Sends one or more transactions.
 * - Wallets that can sign a batch atomically (EIP-5792, for example Coinbase Smart Wallet or a
 *   MetaMask smart account) get every step in ONE signature, all or nothing.
 * - Other wallets get the steps one after another, each simulated first (so a failure is caught
 *   before the wallet opens) and sent with 60% extra gas, because lending market interest can
 *   make the real cost higher than the estimate.
 * Pages also fold their vault steps into one multicall (lib/batch.ts), so even plain wallets sign
 * once for the vault part.
 * Every run passes the jurisdiction gate first (lib/tx-eligibility.ts): calls that add exposure need
 * the /start attestation for this wallet and an allowed country; exits always go through.
 */
/** True when the wallet says it can run a batch of calls atomically on this chain (EIP-5792). */
export async function canBatchAtomically(
  walletClient: WalletClient,
  account: Address,
): Promise<boolean> {
  // A wallet that never answers counts as "cannot batch" after 3 seconds (red audit R2-A06). A wallet
  // that throws, answers nothing, or answers in any other shape counts as "cannot batch" too: the steps
  // are then sent one by one (round 2 blocker: "Cannot read properties of undefined (reading 'atomic')").
  const caps = await withTimeout<unknown>(
    Promise.resolve().then(() => walletClient.getCapabilities({ account, chainId: CHAIN_ID })),
    CAPABILITIES_TIMEOUT_MS,
    undefined,
  );
  return atomicBatchSupported(caps, CHAIN_ID);
}

export function useTx() {
  const { address, chainId } = useAccount();
  const publicClient = usePublicClient();
  const { writeContractAsync } = useWriteContract();
  const { data: walletClient } = useWalletClient();
  const queryClient = useQueryClient();
  const eligibility = useTxEligibility();
  const [state, setState] = useState<TxState>({ busy: false });
  // The hashes of the last run, readable right after `run` resolves (state updates land later).
  const lastHashes = useRef<`0x${string}`[]>([]);
  // One run at a time (red audit X-01). Set before the first await and cleared only when the run ends,
  // so a second click during the eligibility check, the batching question or any wallet prompt is
  // ignored and the wallet never opens twice. A ref, not state: it is read in the same tick as the click.
  const running = useRef(false);

  const run = useCallback(
    async (calls: Call[], doneMessage = "Done.", opts: RunOptions = {}) => {
      // A second click while a run is going is ignored before anything else, so it cannot reset the status.
      if (running.current) return false;
      if (!address || !publicClient) {
        setState({ busy: false, error: "Connect your wallet first." });
        return false;
      }
      // The pre-checks read the site's network (NEXT_PUBLIC_NETWORK), so a wallet on any other network
      // must not sign: it would send to the wrong chain (paying gas there) while the receipt wait polls this one.
      if (chainId !== CHAIN_ID) {
        setState({ busy: false, error: WRONG_NETWORK });
        return false;
      }
      running.current = true;
      try {
        // Busy from the first moment, so pages disable their buttons before any await.
        setState({ busy: true, step: "Preparing…" });
        // The one jurisdiction gate for every page and chat card that sends through here (it may fetch /api/geo).
        let block;
        try {
          block = await eligibility(calls.map(toRaw), address);
        } catch {
          setState({ busy: false, error: "Could not check this transaction right now. Try again." });
          return false;
        }
        if (block) {
          setState({ busy: false, error: block.message, blocked: block.reason });
          return false;
        }
        const action = actionOfCalls(calls);
        trackEvent({ event: "tx_prepared", action, source: "app" });
        let hash: `0x${string}` | undefined;
        const hashes: `0x${string}`[] = [];
        lastHashes.current = hashes;
        // Set once a batch went to the wallet, so a failure or timeout afterwards still refreshes (X-02).
        let sent = false;
        // Set once the failing step itself reached the network (its hash exists, or the wallet accepted the
        // batch), so the error never says "nothing was sent" for it (lib/txError.ts explainTxError).
        let inFlight = false;
        // Set while the wallet itself is sending (it may broadcast and then lose the connection).
        let submitting = false;
        try {
          if (calls.length > 1 && !opts.onSent && walletClient && (await canBatchAtomically(walletClient, address))) {
            setState({ busy: true, step: `${calls.length} steps in one signature` });
            // viem does not stop sendCalls on another network (it passes the chain id and the wallet
            // must honour it), so read the wallet's live network right before asking it to sign.
            if ((await walletClient.getChainId()) !== CHAIN_ID) throw new Error(WRONG_NETWORK);
            opts.onAsking?.();
            sent = true;
            submitting = true;
            const { id } = await walletClient.sendCalls({
              account: address,
              chain: CHAIN,
              forceAtomic: true,
              calls: calls.map((c) => ({ to: c.address, abi: withKnownErrors(c.abi), functionName: c.functionName, args: c.args ?? [] })),
            });
            submitting = false;
            inFlight = true;
            const result = await walletClient.waitForCallsStatus({ id, timeout: RECEIPT_TIMEOUT_MS });
            hash = result.receipts?.at(-1)?.transactionHash;
            for (const r of result.receipts ?? []) if (r.transactionHash && !hashes.includes(r.transactionHash)) hashes.push(r.transactionHash);
            if (result.status !== "success") throw new Error("The batch failed on-chain. Nothing in it was applied.");
            await refreshAll(queryClient);
            setState({ busy: false, hash, hashes, done: doneMessage });
            trackEvent({ event: "tx_confirmed", action, source: "app" });
            return hash ?? true;
          }
          for (const [i, call] of calls.entries()) {
            inFlight = false;
            setState({ busy: true, step: calls.length > 1 ? `Step ${i + 1} of ${calls.length}: ${call.label}` : call.label, hashes: [...hashes] });
            // The call's ABI plus every SaveEZ error, so a revert from a contract it calls (PriceGuard's
            // StalePrice / SequencerDown inside SipRouter.executePlan, for example) gets a plain message.
            const request = {
              account: address,
              address: call.address,
              abi: withKnownErrors(call.abi),
              functionName: call.functionName,
              args: call.args ?? [],
            };
            await publicClient.simulateContract(request);
            const gas = await publicClient.estimateContractGas(request);
            opts.onAsking?.();
            submitting = true;
            hash = await writeContractAsync({
              address: request.address,
              abi: request.abi,
              functionName: request.functionName,
              args: request.args,
              chainId: CHAIN.id,
              gas: (gas * 16n) / 10n,
            });
            hashes.push(hash);
            submitting = false;
            inFlight = true;
            // Saved by the caller before the receipt wait, so a sent payment is never lost.
            opts.onSent?.(hash);
            // viem returns the replacement's receipt when the wallet replaces a transaction. A speed-up
            // ("repriced") is the same payment; a cancel or a different transaction is not.
            let replaced = false;
            const sentHash = hash;
            const receipt = await publicClient.waitForTransactionReceipt({
              hash,
              timeout: RECEIPT_TIMEOUT_MS,
              onReplaced: (r) => {
                if (r.reason === "repriced") {
                  hash = r.transaction.hash;
                  hashes[hashes.length - 1] = r.transaction.hash;
                  opts.onSent?.(r.transaction.hash);
                } else replaced = true;
              },
            });
            if (replaced) {
              opts.onReplaced?.(sentHash);
              throw new Error(`Your wallet cancelled or replaced "${call.label}", so it did not run.`);
            }
            if (receipt.status !== "success") throw new Error(`"${call.label}" failed on-chain.`);
          }
          await refreshAll(queryClient);
          setState({ busy: false, hash, hashes, done: doneMessage });
          trackEvent({ event: "tx_confirmed", action, source: "app" });
          return hash ?? true;
        } catch (e) {
          // Red audit X-02: an earlier step may have gone through (an approval, the sell switch), so read
          // the chain again now instead of showing the old allowance until the next poll.
          if (hashes.length > 0 || sent) void refreshAll(queryClient);
          // One shared mapping (lib/txError.ts): sent but not confirmed in time is a calm note, never a failure
          // (R2-A06); a network failure is "Network problem", never "the contract refused"; and once a hash
          // exists the message never says that nothing was sent (the hashes are linked under it by TxStatus).
          setState({ busy: false, error: explainTxError(e, { hashes, inFlight, submitting }), hash, hashes });
          opts.onFailed?.(e);
          return false;
        }
      } finally {
        running.current = false;
      }
    },
    [address, chainId, publicClient, writeContractAsync, walletClient, queryClient, eligibility],
  );

  /** Adds a cash (USDG) or token approval step only when the current allowance is too small. */
  const withApproval = useCallback(
    async (token: Address, spender: Address, amount: bigint, label: string): Promise<Call[]> => {
      if (!address || !publicClient || amount === 0n) return [];
      const allowance = await publicClient.readContract({
        address: token,
        abi: erc20Abi,
        functionName: "allowance",
        args: [address, spender],
      });
      if (allowance >= amount) return [];
      return [{ label, address: token, abi: erc20Abi, functionName: "approve", args: [spender, amount] }];
    },
    [address, publicClient],
  );

  const reset = useCallback(() => setState({ busy: false }), []);
  /** Every transaction hash of the last run, in order. */
  const hashesOfLastRun = useCallback(() => [...lastHashes.current], []);
  return { state, run, withApproval, reset, hashesOfLastRun };
}
