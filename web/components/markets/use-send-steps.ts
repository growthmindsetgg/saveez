"use client";

import { useCallback, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { createPublicClient, http, type Hex } from "viem";
import { useAccount, useWalletClient } from "wagmi";
import * as network from "@/lib/network";
import { CHAIN, CHAIN_ID, RPC_URL } from "@/lib/network";
import { refreshAll } from "@/lib/refresh";
import { explainTxError, txFailureKind, type TxSendContext } from "@/lib/txError";
import { isWaitTimeout } from "@/lib/tx-timeouts";
import type { TxState } from "@/lib/useTx";
import { useTxEligibility } from "@/lib/useTxEligibility";
import type { TxStep } from "@/lib/server/aggregator/types";
import { BUY_CHAIN_ID, buyStepsProblem, type BuyExpectation } from "./step-guard";

// TODO(network.ts): NETWORK_NAME is read defensively until that file settles its exports.
const NETWORK_NAME = typeof (network as unknown as Record<string, unknown>).NETWORK_NAME === "string" ? ((network as unknown as Record<string, unknown>).NETWORK_NAME as string) : "Robinhood Chain";

/**
 * Sends prepared raw steps ({ to, data, value }) from the connected wallet. useTx needs an ABI and a
 * function name per call, so router calldata from /api/markets/.../buy goes through here instead.
 * - Wallets that can sign a batch atomically (EIP-5792) get approve + swap in ONE signature.
 * - Others send the steps one by one and wait for each receipt before the next.
 * The wallet must be on Robinhood Chain (4663), which must also be the app's network (lib/network.ts);
 * nothing is sent otherwise.
 * Only best-price buy steps are accepted: a USDG approval of exactly the amount the person typed to
 * a pinned router, then that router's pinned swap function for that amount (step-guard.ts). Anything
 * else is refused before the wallet is asked.
 * A buy adds exposure, so it also passes the shared jurisdiction gate (lib/tx-eligibility.ts): the
 * /start attestation for this wallet and an allowed country.
 * Failures are shown in SaveEZ's own words only: a router or pool on the route could revert with any
 * text, so that text is never passed on (audit D-W-11).
 */

/** An error SaveEZ itself throws while sending; only these messages are shown as they are. */
class SendError extends Error {}

/**
 * Plain words for a failed send, never the router's or the RPC's own text. The shared mapping
 * (lib/txError.ts) decides the kind: a refusal in the wallet, a network failure, missing gas and a
 * receipt that did not come in time get its words (which never say "nothing was sent" once a hash
 * exists); a router revert gets this page's own sentence.
 */
function sendErrorText(e: unknown, ctx: TxSendContext = {}): string {
  if (e instanceof SendError) return e.message;
  if (ctx.inFlight && isWaitTimeout(e)) return explainTxError(e, ctx);
  const kind = txFailureKind(e);
  if (kind === "rejected" || kind === "network" || kind === "gas") return explainTxError(e, ctx);
  if (kind === "revert") return "The router refused this swap, usually because the price moved. Nothing was bought. Review the buy again.";
  return (ctx.hashes?.length ?? 0) > 0
    ? "The buy did not finish. Part of it was already sent: check the transaction links before you review the buy again."
    : "The buy could not be sent. Check your wallet, then review the buy again.";
}
export function useSendSteps() {
  const { address, chainId } = useAccount();
  const { data: walletClient } = useWalletClient();
  const queryClient = useQueryClient();
  const eligibility = useTxEligibility();
  const [state, setState] = useState<TxState>({ busy: false });
  const checking = useRef(false);

  const send = useCallback(
    async (steps: TxStep[], doneMessage: string, expect: BuyExpectation) => {
      if (!address || !walletClient) {
        setState({ busy: false, error: "Connect your wallet first." });
        return false;
      }
      if (CHAIN_ID !== BUY_CHAIN_ID) {
        setState({ busy: false, error: "Buying here needs SaveEZ on Robinhood Chain. Nothing was sent." });
        return false;
      }
      if (chainId !== CHAIN_ID) {
        setState({ busy: false, error: `Your wallet is on another network. Switch it to ${NETWORK_NAME}, then try again.` });
        return false;
      }
      // Refuse anything that is not "approve exactly the typed USDG to a pinned router, then its swap" (A-02, D-W-03).
      const problem = buyStepsProblem(steps, expect);
      if (problem) {
        setState({ busy: false, error: `${problem} Nothing was sent. Review the buy again.` });
        return false;
      }
      const calls = steps.map((s) => ({ to: s.to, data: s.data as Hex, value: BigInt(s.value) }));
      // The shared jurisdiction gate, classified by selector like every other transaction. A second
      // click while it runs is ignored, so the wallet never opens twice.
      if (checking.current) return false;
      checking.current = true;
      let block;
      try {
        block = await eligibility(calls, address);
      } finally {
        checking.current = false;
      }
      if (block) {
        setState({ busy: false, error: block.message, blocked: block.reason });
        return false;
      }
      const reader = createPublicClient({ chain: CHAIN, transport: http(RPC_URL) });
      const hashes: `0x${string}`[] = [];
      // Set once the failing step itself reached the network (see lib/txError.ts TxSendContext).
      let inFlight = false;
      // Set while the wallet itself is sending (it may broadcast and then lose the connection).
      let submitting = false;
      try {
        if ((await walletClient.getChainId()) !== CHAIN_ID) throw new SendError(`Your wallet is on another network. Switch it to ${NETWORK_NAME}, then try again.`);
        let atomic = false;
        if (calls.length > 1) {
          try {
            const caps = (await walletClient.getCapabilities({ account: address, chainId: CHAIN_ID })) as { atomic?: { status?: string } };
            atomic = caps.atomic?.status === "supported" || caps.atomic?.status === "ready";
          } catch {
            atomic = false;
          }
        }
        if (atomic) {
          setState({ busy: true, step: `${calls.length} steps in one signature` });
          submitting = true;
          const { id } = await walletClient.sendCalls({ account: address, chain: CHAIN, forceAtomic: true, calls });
          submitting = false;
          inFlight = true;
          const result = await walletClient.waitForCallsStatus({ id, timeout: 180_000 });
          for (const r of result.receipts ?? []) if (r.transactionHash && !hashes.includes(r.transactionHash)) hashes.push(r.transactionHash);
          if (result.status !== "success") throw new SendError("The batch failed on-chain. Nothing in it was applied.");
        } else {
          for (const [i, step] of steps.entries()) {
            inFlight = false;
            setState({ busy: true, step: `Step ${i + 1} of ${steps.length}: ${step.description}`, hashes: [...hashes] });
            submitting = true;
            const hash = await walletClient.sendTransaction({ account: address, chain: CHAIN, ...calls[i] });
            hashes.push(hash);
            submitting = false;
            inFlight = true;
            const receipt = await reader.waitForTransactionReceipt({ hash, timeout: 180_000 });
            if (receipt.status !== "success") throw new SendError(i === 0 ? "The approval failed on-chain. Nothing was bought." : "The swap failed on-chain. Nothing was bought; only gas was spent.");
          }
        }
        await refreshAll(queryClient);
        setState({ busy: false, hash: hashes.at(-1), hashes, done: doneMessage });
        return true;
      } catch (e) {
        setState({ busy: false, error: sendErrorText(e, { hashes, inFlight, submitting }), hash: hashes.at(-1), hashes });
        return false;
      }
    },
    [address, chainId, walletClient, queryClient, eligibility],
  );

  const reset = useCallback(() => setState({ busy: false }), []);
  return { state, send, reset, address, chainId };
}
