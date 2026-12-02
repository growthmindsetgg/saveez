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

export type Call = {
  label: string;
  address: Address;
  abi: Abi | readonly unknown[];
  functionName: string;
  args?: readonly unknown[];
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
  try {
    const caps = (await walletClient.getCapabilities({ account, chainId: CHAIN_ID })) as { atomic?: { status?: string } };
    return caps.atomic?.status === "supported" || caps.atomic?.status === "ready";
  } catch {
    return false; // the wallet does not support EIP-5792: send the steps one by one
  }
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
  const checking = useRef(false);

  const run = useCallback(
    async (calls: Call[], doneMessage = "Done.") => {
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
      // The one jurisdiction gate for every page and chat card that sends through here. A second click
      // while it runs (it may fetch /api/geo) is ignored, so the wallet never opens twice.
      if (checking.current) return false;
      checking.current = true;
      let block;
      try {
        block = await eligibility(calls.map(toRaw), address);
      } finally {
        checking.current = false;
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
      try {
        if (calls.length > 1 && walletClient && (await canBatchAtomically(walletClient, address))) {
          setState({ busy: true, step: `${calls.length} steps in one signature` });
          // viem does not stop sendCalls on another network (it passes the chain id and the wallet
          // must honour it), so read the wallet's live network right before asking it to sign.
          if ((await walletClient.getChainId()) !== CHAIN_ID) throw new Error(WRONG_NETWORK);
          const { id } = await walletClient.sendCalls({
            account: address,
            chain: CHAIN,
            forceAtomic: true,
            calls: calls.map((c) => ({ to: c.address, abi: withKnownErrors(c.abi), functionName: c.functionName, args: c.args ?? [] })),
          });
          const result = await walletClient.waitForCallsStatus({ id, timeout: 180_000 });
          hash = result.receipts?.at(-1)?.transactionHash;
          for (const r of result.receipts ?? []) if (r.transactionHash && !hashes.includes(r.transactionHash)) hashes.push(r.transactionHash);
          if (result.status !== "success") throw new Error("The batch failed on-chain. Nothing in it was applied.");
          await refreshAll(queryClient);
          setState({ busy: false, hash, hashes, done: doneMessage });
          trackEvent({ event: "tx_confirmed", action, source: "app" });
          return hash ?? true;
        }
        for (const [i, call] of calls.entries()) {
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
          hash = await writeContractAsync({
            address: request.address,
            abi: request.abi,
            functionName: request.functionName,
            args: request.args,
            chainId: CHAIN.id,
            gas: (gas * 16n) / 10n,
          });
          hashes.push(hash);
          const receipt = await publicClient.waitForTransactionReceipt({ hash });
          if (receipt.status !== "success") throw new Error(`"${call.label}" failed on-chain.`);
        }
        await refreshAll(queryClient);
        setState({ busy: false, hash, hashes, done: doneMessage });
        trackEvent({ event: "tx_confirmed", action, source: "app" });
        return hash ?? true;
      } catch (e) {
        setState({ busy: false, error: explainTxError(e), hash, hashes });
        return false;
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
