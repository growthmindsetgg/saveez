"use client";

import { useState } from "react";
import type { BuyTx } from "@/lib/server/aggregator/types";
import { Button, Notice, ReviewPanel, TxStatus } from "@/components/ui";
import { hasAttested } from "@/lib/attestation";
import { shortAddr } from "@/lib/format";
import { requestBuy } from "./api";
import { Premium, Sources } from "./bits";
import { fmtTokens, fmtUsd, fmtUsdgUnits } from "./format";
import type { BuyRouterId } from "./step-guard";
import { useSendSteps } from "./use-send-steps";

/**
 * A checked aggregator buy (KyberSwap or Velora), shared by the Markets buy panel and the Invest page so
 * both keep the same guards. Moved from buy-panel.tsx:
 * - A prepared buy belongs to the wallet and network it was prepared for: if either changes, it is
 *   dropped and must be reviewed again (audit A-09).
 * - The amount the person typed is kept with the prepared buy and checked against the steps before the
 *   wallet opens (D-W-03); the steps must also be for the route they picked and, where the browser
 *   knows it, pay the address they expect (their wallet, or their vault on Invest).
 * - The request says `attested: true` only when this wallet gave the /start attestation in this
 *   browser (D-W-01). Signing needs a passing simulation (A-02). A price older than a minute is fetched
 *   again before the wallet opens.
 */

export type PrepareArgs = {
  ticker: string;
  usdgIn: bigint;
  /** The amount as the server wants it: plain digits, one point. */
  usdgAmount: string;
  to: "vault" | "wallet";
  router?: BuyRouterId;
  slippageBps?: number;
  /** The address the tokens must reach, when the browser knows it on its own (the person's vault). */
  expectRecipient?: string;
};

export function usePreparedBuy() {
  const { state, send, reset, address, chainId } = useSendSteps();
  const [tx, setTx] = useState<BuyTx | null>(null);
  // Who and which network the prepared steps are for. Compared on every render, so a switch in the
  // wallet makes the review disappear at once (derived, no effect needed).
  const [preparedFor, setPreparedFor] = useState<(PrepareArgs & { address: string; chainId: number | undefined }) | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshed, setRefreshed] = useState(false);

  const stale =
    !!tx &&
    (!address || !preparedFor || preparedFor.address.toLowerCase() !== address.toLowerCase() || preparedFor.chainId !== chainId || tx.sender.toLowerCase() !== address.toLowerCase());

  async function prepare(args: PrepareArgs, isRefresh = false): Promise<boolean> {
    if (!address) return false;
    setLoading(true);
    setError(null);
    reset();
    try {
      const t = await requestBuy(args.ticker, {
        sender: address,
        usdgAmount: args.usdgAmount,
        recipient: args.to,
        ...(args.router ? { router: args.router } : {}),
        ...(args.slippageBps !== undefined ? { slippageBps: args.slippageBps } : {}),
        ...(hasAttested(address) ? { attested: true as const } : {}),
      });
      // The route the person picked, never quietly another one.
      if (args.router && t.router !== args.router) throw new Error("The prepared buy is not for the route you picked. Review it again.");
      setTx(t);
      setPreparedFor({ ...args, address, chainId });
      setRefreshed(isRefresh);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not prepare the buy.");
      return false;
    } finally {
      setLoading(false);
    }
  }

  async function confirm(): Promise<boolean> {
    if (!tx || !preparedFor) return false;
    // Never send steps prepared for another wallet or network, an expired price, or another amount (D-W-03).
    if (stale || !address || tx.sender.toLowerCase() !== address.toLowerCase() || tx.simulation.ok !== true || Date.now() > Date.parse(tx.expiresAt) || BigInt(tx.quote.usdgIn) !== preparedFor.usdgIn) {
      await prepare(preparedFor, true);
      return false;
    }
    const where = preparedFor.to;
    const recipient = where === "wallet" ? address : preparedFor.expectRecipient;
    // A one-time buy is routine, not a milestone: the check mark in TxStatus, no confetti (DESIGN.md 6).
    return send(tx.steps, `Bought ${tx.token.symbol}. It is in your ${where === "vault" ? "vault" : "wallet"}.`, {
      usdgIn: preparedFor.usdgIn,
      sender: address,
      ...(recipient ? { recipient } : {}),
      ...(preparedFor.router ? { router: preparedFor.router } : {}),
    });
  }

  const clear = () => {
    setTx(null);
    setPreparedFor(null);
    setError(null);
    reset();
  };

  return { tx, stale, loading, error, refreshed, state, address, prepare, confirm, clear, reset, preparedTo: preparedFor?.to ?? null };
}

export type PreparedBuy = ReturnType<typeof usePreparedBuy>;

/** The review of a prepared aggregator buy: every number from the server, still, above one primary button. */
export function PreparedBuyReview({ p, onBack }: { p: PreparedBuy; onBack: () => void }) {
  const tx = p.tx;
  if (!tx) return null;
  // The server only returns steps after a passing simulation; anything else is never signable here.
  const blocked = tx.simulation.ok !== true;
  const toWallet = tx.recipient.toLowerCase() === tx.sender.toLowerCase();
  const { state } = p;
  return (
    <div className="space-y-4">
      {/* A failed re-quote shows here, in the review, instead of nothing (audit C-06). */}
      {p.error && (
        <Notice tone="danger">
          <span role="alert">{p.error} The price shown below may be out of date: go back and review the buy again.</span>
        </Notice>
      )}
      {p.refreshed && <Notice tone="info">The price was older than a minute, so it was fetched again. Check it before you confirm.</Notice>}
      {tx.simulation.reason && <Notice tone={blocked ? "danger" : "warn"}>{tx.simulation.reason}</Notice>}
      <ReviewPanel
        items={[
          { label: "You pay", value: `${fmtUsdgUnits(tx.quote.usdgIn)} USDG`, emphasis: true },
          {
            label: "Estimated receive",
            value: `${fmtTokens(tx.quote.amountOut, tx.token.decimals)} ${tx.token.symbol}`,
            hint: `${fmtUsd(tx.quote.effPrice)} per token`,
            emphasis: true,
            tip: "The route's quote right now. Not guaranteed: the swap can give a little more or less, never below the minimum.",
          },
          {
            label: "Minimum received",
            value: `${fmtTokens(tx.minOut, tx.token.decimals)} ${tx.token.symbol}`,
            tip:
              tx.minOutBasis === "reference-band"
                ? "Set from the live Chainlink reference price with at most 0.5% leeway. If the swap would give less, it does not go through."
                : "The reference price is not live (the US market is closed, or the feed has not updated in the last 2 hours), so this is set from the quote with 0.5% slippage (or the slippage you picked, at most 1%), and never below what the last Chainlink price plus 2% buys.",
          },
          {
            label: "vs Chainlink",
            value: <Premium value={tx.quote.premiumPct} />,
            hint: tx.quote.reference ? tx.quote.reference.freshness.label : "No reference price",
            tip: "How far this price is from the token's Chainlink price feed.",
          },
          { label: "Route", value: tx.routerName, hint: tx.fees.router },
          { label: "SaveEZ fee", value: "Free", hint: "No fee on one-time buys" },
          {
            label: "Goes to",
            value: toWallet ? "Your wallet" : `Your vault ${shortAddr(tx.recipient)}`,
            hint: `${tx.routerName} sends it straight there`,
          },
          {
            label: "Simulation",
            value: tx.simulation.ok === true ? "Passed" : tx.simulation.ok === false ? "Failed" : "Not available",
            tone: tx.simulation.ok === true ? "grow" : tx.simulation.ok === false ? "danger" : undefined,
          },
          { label: "Price valid until", value: new Date(tx.expiresAt).toLocaleTimeString() },
        ]}
      />
      <div className="flex flex-wrap gap-2">
        <Button size="lg" className="min-w-0 flex-1" onClick={() => void p.confirm()} disabled={state.busy || p.loading || blocked || !!state.done}>
          {state.done ? "Done" : "Confirm in wallet"}
        </Button>
        <Button variant="secondary" size="lg" onClick={onBack} disabled={state.busy}>
          {state.done ? "Buy more" : "Back"}
        </Button>
      </div>
      {blocked && <p className="text-caption text-muted">This buy did not pass its simulation, so it cannot be signed. Go back and review it again.</p>}
      {/* TxStatus carries its own live regions. */}
      <TxStatus state={state} />
      <div>
        <p className="text-caption font-medium text-muted">Your wallet asks you to sign</p>
        <ol className="mt-2 space-y-1.5 text-small text-ink-soft">
          {tx.steps.map((s, i) => (
            <li key={i} className="flex gap-2">
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-xs bg-sunken text-caption font-medium tabular-nums text-ink-soft">{i + 1}</span>
              <span>{s.description}</span>
            </li>
          ))}
        </ol>
      </div>
      <Sources lines={tx.sources} />
    </div>
  );
}
