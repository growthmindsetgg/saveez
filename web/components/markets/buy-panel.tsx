"use client";

import { useState } from "react";
import { Button, Card, Field, Notice, ReviewPanel, Segmented, TxStatus } from "@/components/ui";
import { plansOf } from "@/lib/actions";
import { IS_DEPLOYED, assetBySymbol } from "@/lib/contracts";
import { fmtAsset, fmtUsdc } from "@/lib/format";
import { readMoney } from "@/lib/money-input";
import { buildRouteList, resolveRoute, SAVEEZ_ROUTE_NAME, type RouteId } from "@/lib/route-options";
import { saveezOnceCalls, saveezOnceProblem, saveezOnceQuote } from "@/lib/saveez-once";
import { usePoolFees } from "@/lib/usePoolFees";
import { usePortfolio } from "@/lib/usePortfolio";
import { useTx } from "@/lib/useTx";
import { BUY_PANEL_MIN } from "./detail-skeleton";
import { BUY_OFF_NOTE } from "./format";
import { PreparedBuyReview, usePreparedBuy } from "./prepared-buy";
import { RoutePicker } from "./route-picker";
import { useRouteQuotes } from "./use-route-quotes";

/** The smallest and largest buy, in 6-decimal USDG units (1 to 50,000). */
const MIN_UNITS = 1_000_000n;
const MAX_UNITS = 50_000n * 1_000_000n;
const SLIPPAGE = [
  { value: "30", label: "0.3%" },
  { value: "50", label: "0.5%" },
  { value: "100", label: "1%" },
] as const;

/**
 * Buy with USDG on Robinhood Chain through the route the person picks: amount -> route picker (live
 * estimates, best return first) -> review (numbers shown still, no animation) -> the wallet signs.
 * - KyberSwap or Velora: the server builds and checks the swap for exactly that router (prepared-buy.tsx
 *   keeps every guard: wallet and network A-09, typed amount D-W-03, attestation D-W-01, simulation A-02).
 * - SaveEZ pool (vault assets only): SipRouter into the person's vault, the same transaction as the
 *   Invest page's one-time buy (lib/saveez-once.ts), with its minimum checked on chain.
 * SaveEZ adds no fee on one-time buys. Off unless the build flag is on (stock-detail.tsx shows
 * BuyOffNotice instead).
 */
export function BuyPanel({ ticker, buyEnabled, buyable }: { ticker: string; buyEnabled: boolean; buyable: boolean }) {
  const prepared = usePreparedBuy();
  const { address } = prepared;
  const [amount, setAmount] = useState("100");
  const [to, setTo] = useState<"vault" | "wallet">("vault");
  const [slip, setSlip] = useState<string>("50");
  /** The route whose review is open (latched when the review starts), or null while editing. */
  const [reviewing, setReviewing] = useState<RouteId | null>(null);
  const [picked, setPicked] = useState<RouteId | null>(null);

  // The SaveEZ pool route: only for SaveEZ vault assets on this deployment.
  const asset = IS_DEPLOYED ? assetBySymbol(ticker) : undefined;
  const p = usePortfolio(asset ? address : undefined);
  const fees = usePoolFees();
  const buyTx = useTx();
  const pos = asset ? p.positions.find((x) => x.asset.token.toLowerCase() === asset.token.toLowerCase()) : undefined;
  const poolFee = asset ? fees.feeOf(asset.token) : undefined;

  // "1,000" is one thousand (the comma is a thousands separator), "-5" and letters are named, never guessed at (audit C-06).
  const amountIn = readMoney(amount, { max: MAX_UNITS });
  const valid = !amountIn.error && amountIn.value >= MIN_UNITS && amountIn.value <= MAX_UNITS;
  const units = valid ? amountIn.value : 0n;
  /** The amount as the server wants it, rebuilt from the value read: plain digits, one point, no "$", no commas, no "5.". */
  const typedAmount = `${amountIn.value / 1_000_000n}${amountIn.value % 1_000_000n ? "." + (amountIn.value % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "") : ""}`;

  const live = useRouteQuotes(ticker, units);
  const decimals = live.market?.token.decimals ?? asset?.decimals ?? 18;
  const once = asset ? saveezOnceQuote(units, pos?.price, asset.decimals, poolFee) : undefined;
  const list = buildRouteList({
    quotes: live.quotes,
    typedUnits: units,
    decimals,
    ticker,
    tokenPriceUsd: live.tokenPriceUsd,
    buyEnabled: buyEnabled && live.buyEnabled,
    tokenBuyable: buyable && (live.market?.token.buyable ?? buyable),
    saveez: asset ? { available: true, priceOut: once?.afterFee } : null,
  });
  const route = resolveRoute(list, picked);
  const viaSaveez = route?.id === "saveez";

  const disabledWhy = !buyEnabled
    ? BUY_OFF_NOTE
    : !buyable && !asset
      ? "SaveEZ only buys Robinhood tokens with a Chainlink reference price and enough liquidity. You can still compare prices here."
      : !address
        ? "Connect your wallet to buy."
        : null;
  const saveezWhy = viaSaveez
    ? !p.ready
      ? "Loading your balances…"
      : units > p.walletUsdc
        ? "Not enough USDG in your wallet"
        : saveezOnceProblem({ symbol: asset!.symbol, transfersPaused: pos?.transfersPaused, price: pos?.price, poolFee, feesFailed: fees.failed, minOut: once?.min ?? 0n })
    : undefined;
  const reviewWhy = disabledWhy ?? (!valid ? "Enter between 1 and 50,000 USDG" : !route ? "No route right now" : saveezWhy);

  async function review() {
    if (reviewWhy || !route) return;
    buyTx.reset();
    // Latch the route: a re-quote while the review is open never swaps it for another one.
    setPicked(route.id);
    if (viaSaveez) {
      setReviewing("saveez");
      return;
    }
    if (route.id !== "kyberswap" && route.id !== "paraswap") return;
    const ok = await prepared.prepare({ ticker, usdgIn: amountIn.value, usdgAmount: typedAmount, to, router: route.id, slippageBps: Number(slip), expectRecipient: to === "vault" ? p.vault : undefined });
    if (ok) setReviewing(route.id);
  }

  const back = () => {
    setReviewing(null);
    prepared.reset();
    buyTx.reset();
  };

  // ---- review: the SaveEZ pool route (numbers worked out here, the same ones that are sent)
  if (reviewing === "saveez" && viaSaveez && asset && once) {
    const min = once.min;
    const send = () =>
      buyTx.run(
        saveezOnceCalls(asset, units, min, plansOf(p.positions), p.routerAllowance, "Allow SaveEZ to take the USDG for this buy"),
        `Bought ${asset.symbol}. It is in your vault.`,
      );
    return (
      <Card className={BUY_PANEL_MIN} title="Review your buy">
        <div className="space-y-4">
          <ReviewPanel
            items={[
              { label: "You pay", value: `${fmtUsdc(units)} USDG`, emphasis: true },
              {
                label: "Estimated receive",
                value: `${fmtAsset(route.amountOut, asset.decimals)} ${asset.symbol}`,
                emphasis: true,
                tip: route.basis === "live" ? "From the pool's live quote. Not guaranteed: it can fill a little higher or lower." : "From the oracle price, after the pool's fee. Not guaranteed: the pool may fill a little higher or lower.",
              },
              {
                label: "Minimum received",
                value: `${fmtAsset(min, asset.decimals)} ${asset.symbol}`,
                tip: "The oracle price, minus the pool's fee, minus 1%. Checked on chain: if the pool would give less, the buy fails and nothing is taken.",
              },
              { label: "Route", value: SAVEEZ_ROUTE_NAME, hint: "The asset's own Uniswap pool" },
              { label: "SaveEZ fee", value: "Free", hint: "No fee on one-time buys" },
              { label: "Goes to", value: "Your vault", hint: "Only you control it" },
            ]}
          />
          <div className="flex flex-wrap gap-2">
            <Button size="lg" className="min-w-0 flex-1" onClick={() => void send()} disabled={buyTx.state.busy || !!buyTx.state.done || !!saveezWhy}>
              {buyTx.state.done ? "Done" : (saveezWhy ?? "Confirm in wallet")}
            </Button>
            <Button variant="secondary" size="lg" onClick={back} disabled={buyTx.state.busy}>
              {buyTx.state.done ? "Buy more" : "Back"}
            </Button>
          </div>
          <TxStatus state={buyTx.state} />
        </div>
      </Card>
    );
  }

  // ---- review: KyberSwap or Velora (numbers from the server)
  if (reviewing && reviewing !== "saveez" && prepared.tx && !prepared.stale) {
    return (
      <Card className={BUY_PANEL_MIN} title="Review your buy">
        <PreparedBuyReview p={prepared} onBack={back} />
      </Card>
    );
  }

  return (
    <Card className={BUY_PANEL_MIN} title="Buy" tip="Pick a route and pay with USDG. SaveEZ builds and checks the swap, and you sign it in your own wallet. Nothing is sent without your signature.">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void review();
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
        <RoutePicker
          list={list}
          selected={route?.id ?? null}
          onSelect={(id) => {
            setPicked(id);
            prepared.reset();
          }}
          ticker={ticker}
          decimals={decimals}
          refresh={live.refresh}
          loading={live.loading}
          error={live.error}
          empty={valid ? undefined : "Enter an amount to see routes."}
        />
        {viaSaveez ? (
          <p className="text-caption text-muted">The SaveEZ pool route always buys into your vault.</p>
        ) : (
          <>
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
          </>
        )}
        {prepared.stale && <Notice tone="info">Your wallet or network changed, so the prepared buy was cleared. Review it again.</Notice>}
        {disabledWhy && <Notice tone="info">{disabledWhy}</Notice>}
        {prepared.error && (
          <Notice tone="danger">
            <span role="alert">{prepared.error}</span>
          </Notice>
        )}
        <Button type="submit" size="lg" className="w-full" disabled={!!reviewWhy || prepared.loading}>
          {prepared.loading ? `Checking ${route?.name ?? "the route"}…` : (reviewWhy && !disabledWhy ? reviewWhy : route ? `Review buy via ${route.name}` : "Review buy")}
        </Button>
        <p className="text-center text-caption text-muted">SaveEZ charges nothing on one-time buys. Not investment advice.</p>
      </form>
    </Card>
  );
}
