"use client";

import { useState } from "react";
import type { BuyTx } from "@/lib/server/aggregator/types";
import { Button, Card, Field, Notice, ReviewPanel, Segmented, TxStatus } from "@/components/ui";
import { hasAttested } from "@/lib/attestation";
import { shortAddr } from "@/lib/format";
import { readMoney } from "@/lib/money-input";
import { requestBuy } from "./api";
import { Premium, Sources } from "./bits";
import { BUY_PANEL_MIN } from "./detail-skeleton";
import { BUY_OFF_NOTE, fmtTokens, fmtUsd, fmtUsdgUnits } from "./format";
import { useSendSteps } from "./use-send-steps";

type Phase = "edit" | "review";
/** The smallest and largest buy, in 6-decimal USDG units (1 to 50,000). */
const MIN_UNITS = 1_000_000n;
const MAX_UNITS = 50_000n * 1_000_000n;
const SLIPPAGE = [
  { value: "30", label: "0.3%" },
  { value: "50", label: "0.5%" },
  { value: "100", label: "1%" },
] as const;

/**
 * "Buy at best price" with USDG on Robinhood Chain: amount -> review (numbers from the server, shown
 * still, no animation) -> the wallet signs an exact-amount USDG approval and the swap (KyberSwap
 * first, Velora as fallback). SaveEZ adds no fee on one-time buys. Off unless the build flag is on.
 * A prepared buy belongs to the wallet and network it was prepared for: if either changes, it is
 * dropped and must be reviewed again (audit A-09). Signing needs a passing simulation (A-02).
 * The amount the person typed is kept with the prepared buy and checked against the steps before the
 * wallet opens (D-W-03), and the request says `attested: true` only when this wallet gave the /start
 * attestation in this browser (D-W-01).
 */
export function BuyPanel({ ticker, buyEnabled, buyable }: { ticker: string; buyEnabled: boolean; buyable: boolean }) {
  const { state, send, reset, address, chainId } = useSendSteps();
  const [amount, setAmount] = useState("100");
  const [to, setTo] = useState<"vault" | "wallet">("vault");
  const [slip, setSlip] = useState<string>("50");
  const [phase, setPhase] = useState<Phase>("edit");
  const [tx, setTx] = useState<BuyTx | null>(null);
  // Who and which network the prepared steps are for. Compared on every render, so a switch in the
  // wallet makes the review disappear at once (derived, no effect needed).
  const [preparedFor, setPreparedFor] = useState<{ address: string; chainId: number | undefined; usdgIn: bigint; to: "vault" | "wallet" } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshed, setRefreshed] = useState(false);

  // "1,000" is one thousand (the comma is a thousands separator), "-5" and letters are named, never guessed at (audit C-06).
  const amountIn = readMoney(amount, { max: MAX_UNITS });
  const valid = !amountIn.error && amountIn.value >= MIN_UNITS && amountIn.value <= MAX_UNITS;
  /** The amount as the server wants it, rebuilt from the value read: plain digits, one point, no "$", no commas, no "5.". */
  const typedAmount = `${amountIn.value / 1_000_000n}${amountIn.value % 1_000_000n ? "." + (amountIn.value % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "") : ""}`;
  const stale =
    !!tx &&
    (!address || !preparedFor || preparedFor.address.toLowerCase() !== address.toLowerCase() || preparedFor.chainId !== chainId || tx.sender.toLowerCase() !== address.toLowerCase());
  const disabledWhy = !buyEnabled
    ? BUY_OFF_NOTE
    : !buyable
      ? "SaveEZ only buys Robinhood tokens with a Chainlink reference price and enough liquidity. You can still compare prices here."
      : !address
        ? "Connect your wallet to buy."
        : null;

  async function review(isRefresh = false) {
    if (!address) return;
    setLoading(true);
    setError(null);
    reset();
    try {
      const typed = typedAmount;
      const t = await requestBuy(ticker, { sender: address, usdgAmount: typed, recipient: to, slippageBps: Number(slip), ...(hasAttested(address) ? { attested: true as const } : {}) });
      setTx(t);
      setPreparedFor({ address, chainId, usdgIn: amountIn.value, to });
      setPhase("review");
      setRefreshed(isRefresh);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not prepare the buy.");
    } finally {
      setLoading(false);
    }
  }

  async function confirm() {
    if (!tx) return;
    // Never send steps prepared for another wallet or network: the tokens would go to the old one.
    if (stale || !address || tx.sender.toLowerCase() !== address.toLowerCase() || tx.simulation.ok !== true) {
      await review(true);
      return;
    }
    if (Date.now() > Date.parse(tx.expiresAt)) {
      await review(true);
      return;
    }
    // The amount the person typed, never only the server's own number (D-W-03).
    if (!preparedFor || BigInt(tx.quote.usdgIn) !== preparedFor.usdgIn) {
      await review(true);
      return;
    }
    const where = preparedFor.to;
    // A one-time buy is routine, not a milestone: the check mark in TxStatus, no confetti (DESIGN.md 6).
    await send(tx.steps, `Bought ${tx.token.symbol}. It is in your ${where === "vault" ? "vault" : "wallet"}.`, {
      usdgIn: preparedFor.usdgIn,
      ...(where === "wallet" ? { recipient: address } : {}),
    });
  }

  if (phase === "review" && tx && !stale) {
    // The server only returns steps after a passing simulation; anything else is never signable here.
    const blocked = tx.simulation.ok !== true;
    const toWallet = tx.recipient.toLowerCase() === tx.sender.toLowerCase();
    return (
      <Card className={BUY_PANEL_MIN} title="Review your buy">
        <div className="space-y-4">
          {/* A failed re-quote shows here, in the review card, instead of nothing (audit C-06). */}
          {error && (
            <Notice tone="danger">
              <span role="alert">{error} The price shown below may be out of date: go back and review the buy again.</span>
            </Notice>
          )}
          {refreshed && <Notice tone="info">The price was older than a minute, so it was fetched again. Check it before you confirm.</Notice>}
          {tx.simulation.reason && <Notice tone={blocked ? "danger" : "warn"}>{tx.simulation.reason}</Notice>}
          {/* The commit pattern (DECISIONS 3): every number, still, directly above one primary button. */}
          <ReviewPanel
            items={[
              { label: "You pay", value: `${fmtUsdgUnits(tx.quote.usdgIn)} USDG`, emphasis: true },
              {
                label: "You get about",
                value: `${fmtTokens(tx.quote.amountOut, tx.token.decimals)} ${tx.token.symbol}`,
                hint: `${fmtUsd(tx.quote.effPrice)} per token`,
                emphasis: true,
              },
              {
                label: "You get at least",
                value: `${fmtTokens(tx.minOut, tx.token.decimals)} ${tx.token.symbol}`,
                tip:
                  tx.minOutBasis === "reference-band"
                    ? "Set from the live Chainlink reference price with at most 0.5% leeway. If the swap would give less, it does not go through."
                    : "The reference price is not live (the US market is closed, or the feed has not updated in the last 2 hours), so this is set from the quote with your slippage (at most 1%), and never below what the last Chainlink price plus 2% buys.",
              },
              {
                label: "vs Chainlink",
                value: <Premium value={tx.quote.premiumPct} />,
                hint: tx.quote.reference ? tx.quote.reference.freshness.label : "No reference price",
                tip: "How far this price is from the token's Chainlink price feed.",
              },
              { label: "Route", value: tx.routerName, hint: tx.fees.router },
              { label: "SaveEZ fee", value: "Free", hint: "No fee on one-time buys" },
              { label: "Goes to", value: toWallet ? "Your wallet" : `Your vault ${shortAddr(tx.recipient)}` },
              {
                label: "Simulation",
                value: tx.simulation.ok === true ? "Passed" : tx.simulation.ok === false ? "Failed" : "Not available",
                tone: tx.simulation.ok === true ? "grow" : tx.simulation.ok === false ? "danger" : undefined,
              },
              { label: "Price valid until", value: new Date(tx.expiresAt).toLocaleTimeString() },
            ]}
          />
          <div className="flex flex-wrap gap-2">
            <Button size="lg" className="min-w-0 flex-1" onClick={confirm} disabled={state.busy || loading || blocked || !!state.done}>
              {state.done ? "Done" : "Confirm in wallet"}
            </Button>
            <Button
              variant="secondary"
              size="lg"
              onClick={() => {
                setPhase("edit");
                reset();
              }}
              disabled={state.busy}
            >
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
      </Card>
    );
  }

  return (
    <Card className={BUY_PANEL_MIN} title="Buy at best price" tip="SaveEZ compares routes on Robinhood Chain and builds the swap. You pay with USDG and sign it in your own wallet. Nothing is sent without your signature.">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !disabledWhy) void review();
        }}
      >
        <Field
          label="Amount"
          suffix="USDG"
          inputMode="decimal"
          autoComplete="off"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          aria-invalid={(!!amount.trim() && !valid) || undefined}
          hint={
            amountIn.error ? (
              <span role="alert" className="font-medium text-danger">
                {amountIn.error}
              </span>
            ) : amount.trim() && !valid ? (
              <span role="alert" className="font-medium text-danger">
                Enter between 1 and 50,000 USDG.
              </span>
            ) : undefined
          }
        />
        <Segmented
          label="Send to"
          value={to}
          onChange={setTo}
          options={[
            { value: "vault", label: "My vault" },
            { value: "wallet", label: "My wallet" },
          ]}
        />
        <Segmented label="Max slippage when the price is not live" value={slip} onChange={setSlip} options={SLIPPAGE.map((s) => ({ ...s }))} />
        <details className="group rounded-md bg-sunken">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3.5 text-small font-medium text-ink [&::-webkit-details-marker]:hidden">
            How SaveEZ protects this buy
            <svg aria-hidden viewBox="0 0 20 20" className="h-4 w-4 shrink-0 transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none">
              <path d="M5 7.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" />
            </svg>
          </summary>
          <p className="px-3.5 pb-3 text-caption text-muted">
            SaveEZ only builds a buy when it can check the price against the token&apos;s Chainlink price feed, and refuses buys more than 2% above it (or more than 5%
            below it). While the US market is open and the feed updated in the last 2 hours, the minimum you receive is set from the live feed with at most 0.5% leeway.
            Otherwise buys are capped at 5,000 USDG and the minimum never drops below the last feed price plus 2%. Every buy is simulated before you can sign it.
          </p>
        </details>
        {stale && <Notice tone="info">Your wallet or network changed, so the prepared buy was cleared. Review it again.</Notice>}
        {disabledWhy && <Notice tone="info">{disabledWhy}</Notice>}
        {error && (
          <Notice tone="danger">
            <span role="alert">{error}</span>
          </Notice>
        )}
        <Button type="submit" size="lg" className="w-full" disabled={!valid || !!disabledWhy || loading}>
          {loading ? "Finding the best route…" : "Review buy"}
        </Button>
        <p className="text-center text-caption text-muted">Router fees only. SaveEZ charges nothing on one-time buys. Not investment advice.</p>
      </form>
    </Card>
  );
}
