"use client";

import { useState } from "react";
import type { BuyTx } from "@/lib/server/aggregator/types";
import { fireConfetti } from "@/components/fx/confetti";
import { Button, Card, Field, Notice, Row, Segmented, TxStatus, cx } from "@/components/ui";
import { hasAttested } from "@/lib/attestation";
import { shortAddr } from "@/lib/format";
import { requestBuy } from "./api";
import { Premium, Sources } from "./bits";
import { BUY_PANEL_MIN } from "./detail-skeleton";
import { BUY_OFF_NOTE, fmtTokens, fmtUsd, fmtUsdgUnits } from "./format";
import { useSendSteps } from "./use-send-steps";

type Phase = "edit" | "review";
const AMOUNT = /^\d{1,9}(\.\d{1,6})?$/;

/** "25.5" -> 25500000n (USDG has 6 decimals). Only called on input that matched AMOUNT. */
function usdgUnits(s: string): bigint {
  const [whole, frac = ""] = s.split(".");
  return BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, "0"));
}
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

  const valid = AMOUNT.test(amount.trim()) && Number(amount) >= 1 && Number(amount) <= 50_000;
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
      const typed = amount.trim();
      const t = await requestBuy(ticker, { sender: address, usdgAmount: typed, recipient: to, slippageBps: Number(slip), ...(hasAttested(address) ? { attested: true as const } : {}) });
      setTx(t);
      setPreparedFor({ address, chainId, usdgIn: usdgUnits(typed), to });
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
    const ok = await send(tx.steps, `Bought ${tx.token.symbol}. It is in your ${where === "vault" ? "vault" : "wallet"}.`, {
      usdgIn: preparedFor.usdgIn,
      ...(where === "wallet" ? { recipient: address } : {}),
    });
    if (ok) fireConfetti();
  }

  if (phase === "review" && tx && !stale) {
    // The server only returns steps after a passing simulation; anything else is never signable here.
    const blocked = tx.simulation.ok !== true;
    return (
      <Card className={BUY_PANEL_MIN} title="Review your buy" badge={<span className="text-[12px] text-muted">Route: {tx.routerName}</span>}>
        {refreshed && (
          <div className="mb-3">
            <Notice tone="info">The price was older than a minute, so it was fetched again. Check it before you confirm.</Notice>
          </div>
        )}
        <div>
          <Row label="You pay">{fmtUsdgUnits(tx.quote.usdgIn)} USDG</Row>
          <Row label="Price per token">{fmtUsd(tx.quote.effPrice)}</Row>
          <Row label="vs reference" tip="How far this price is from the token's Chainlink price feed.">
            <Premium value={tx.quote.premiumPct} />
            {tx.quote.reference && <span className="ml-1.5 text-muted">({tx.quote.reference.freshness.label})</span>}
          </Row>
          <Row label="You get about">
            {fmtTokens(tx.quote.amountOut, tx.token.decimals)} {tx.token.symbol}
          </Row>
          <Row
            label="Minimum received"
            tip={
              tx.minOutBasis === "reference-band"
                ? "Set from the live Chainlink reference price with at most 0.5% leeway. If the swap would give less, it does not go through."
                : "The reference price is not live (the US market is closed, or the feed has not updated in the last 2 hours), so this is set from the quote with your slippage (at most 1%), and never below what the last Chainlink price plus 2% buys."
            }
          >
            {fmtTokens(tx.minOut, tx.token.decimals)} {tx.token.symbol}
          </Row>
          <Row label="Goes to">{tx.recipient.toLowerCase() === tx.sender.toLowerCase() ? "Your wallet" : `Your vault ${shortAddr(tx.recipient)}`}</Row>
          <Row label="Router fees">{tx.fees.router}</Row>
          <Row label="SaveEZ fee">Free on one-time buys</Row>
          <Row label="Simulation">
            {tx.simulation.ok === true ? <span className="text-grow">Passed</span> : tx.simulation.ok === false ? <span className="text-danger">Failed</span> : <span className="text-muted">Not available</span>}
          </Row>
          <Row label="Price valid until">{new Date(tx.expiresAt).toLocaleTimeString()}</Row>
        </div>
        {tx.simulation.reason && (
          <div className="mt-3">
            <Notice tone={blocked ? "danger" : "warn"}>{tx.simulation.reason}</Notice>
          </div>
        )}
        <ol className="mt-4 space-y-1.5 text-[13px] text-ink-soft">
          {tx.steps.map((s, i) => (
            <li key={i} className="flex gap-2">
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 border-outline text-[11px] font-bold tabular-nums">{i + 1}</span>
              <span>{s.description}</span>
            </li>
          ))}
        </ol>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={confirm} disabled={state.busy || loading || blocked || !!state.done}>
            {state.done ? "Done" : "Confirm in wallet"}
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              setPhase("edit");
              reset();
            }}
            disabled={state.busy}
          >
            {state.done ? "Buy more" : "Back"}
          </Button>
        </div>
        <div aria-live="polite">
          <TxStatus state={state} />
        </div>
        <div className="mt-3">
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
          onChange={(e) => setAmount(e.target.value.replace(",", "."))}
          hint={amount && !valid ? "Enter between 1 and 50,000 USDG." : undefined}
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
        <p className="text-[12px] leading-relaxed text-muted">
          SaveEZ only builds a buy when it can check the price against the token&apos;s Chainlink price feed, and refuses buys more than 2% above it (or more than 5%
          below it). While the US market is open and the feed updated in the last 2 hours, the minimum you receive is set from the live feed with at most 0.5% leeway.
          Otherwise buys are capped at 5,000 USDG and the minimum never drops below the last feed price plus 2%. Every buy is simulated before you can sign it.
        </p>
        {stale && <Notice tone="info">Your wallet or network changed, so the prepared buy was cleared. Review it again.</Notice>}
        {disabledWhy && <Notice tone="info">{disabledWhy}</Notice>}
        {error && (
          <p role="alert" className="rounded-[12px] border-2 border-outline bg-danger-soft px-3.5 py-2.5 text-[13px] font-semibold text-danger">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" className={cx("w-full")} disabled={!valid || !!disabledWhy || loading}>
          {loading ? "Finding the best route" : "Review buy"}
        </Button>
        <p className="text-center text-[11.5px] text-muted">Router fees only. SaveEZ charges nothing on one-time buys. Not investment advice.</p>
      </form>
    </Card>
  );
}
