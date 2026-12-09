"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useId, useState } from "react";
import { type ContractFunctionParameters } from "viem";
import { useReadContracts } from "wagmi";
import { LaunchingSoon } from "@/components/app/launching-soon";
import { AmountInput } from "@/components/app/amount-input";
import { AssetSelect } from "@/components/asset-select";
import { PriceChart } from "@/components/price-chart";
import { ConnectButton } from "@/components/wallet/connect-button";
import { useViewer } from "@/components/providers";
import {
  AssetIcon,
  Badge,
  Button,
  Card,
  Chip,
  cx,
  Empty,
  Field,
  FillAmount,
  InfoTip,
  Notice,
  PageHeader,
  ReviewPanel,
  Segmented,
  TxStatus,
  type ReviewItem,
} from "@/components/ui";
import { priceGuardAbi } from "@/lib/abis";
import { BRAND } from "@/lib/brand";
import { ADDR, ASSETS, CASH, SELL_ROUTER, assetByToken, type Asset } from "@/lib/contracts";
import { amountProblem, assetValue, fmtAsset, fmtPct, fmtPrice, fmtUsdc, parseAmount, parseUsdc } from "@/lib/format";
import { IS_TESTNET, NETWORK_NAME } from "@/lib/network";
import {
  DEFAULT_SELL_SLIPPAGE_BPS,
  FILL_CHECK_TEXT,
  LIMIT_NOTE,
  MARKET_CLOSED_NOTE,
  MAX_OPEN_ORDERS,
  MAX_ORDER_EXPIRY_DAYS,
  centsUp,
  keeperSkips,
  SELL_KEEPER_NOTE,
  SELL_PERMISSION_NOTE,
  SELL_SWITCH_ON_NOTE,
  accountOf,
  cancelOrdersCalls,
  expireOrdersCall,
  expiresAtFor,
  fillOrderCall,
  holdingOf,
  isExpired,
  limitOrderCalls,
  limitPriceAbove,
  limitPriceInput,
  limitPriceLabel,
  limitPriceOfFeed,
  limitUsdcOut,
  limitVsPriceBps,
  marketSellCalls,
  orderFunding,
  quickAmounts,
  reservedBlock,
  setSellKeeperAllowedCall,
  setSellRouterCall,
  TAKE_PROFIT_STEPS_BPS,
  vsPriceLabel,
  type Funding,
  type Holding,
  type SellAccount,
} from "@/lib/sell";
import { HoldingTable, ReservedHint } from "@/components/app/reserved-hint";
import { usePortfolio, type Position } from "@/lib/usePortfolio";
import { useSellState, type OrderView } from "@/lib/useSellState";
import { useTx, type Call, type TxState } from "@/lib/useTx";
import { PortfolioReadNotice } from "@/components/portfolio-read-notice";

type Tab = "now" | "limit";
type Calls = readonly ContractFunctionParameters[];

const ACCOUNTS: { value: SellAccount; label: string }[] = [
  { value: "vault", label: "Vault" },
  { value: "wallet", label: "Wallet" },
];
const SLIPPAGES = [50, 100, 200, 500] as const;
const EXPIRIES = [
  { value: "0", label: "No expiry" },
  { value: "1", label: "1 day" },
  { value: "7", label: "1 week" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "365", label: "1 year" },
] as const;

/** Where the reference price comes from, in words (a settable test feed on testnet, never "Chainlink" there). */
const PRICE_SOURCE = IS_TESTNET ? "test feed" : "Chainlink";
/** Gas line for the Network row. */
const GAS_NOTE = IS_TESTNET ? "Gas paid in test ETH" : "Gas paid in ETH";
/** One name and one tip for the price guard everywhere (audit SL-2). */
const PRICE_DROP_TIP = "The most below the reference price you accept. If the exchange pays less, nothing happens.";

/** The wall clock in seconds (event handlers and effects only). */
const clockSeconds = () => Math.floor(Date.now() / 1000);

/** A token amount as plain text for an input (no thousands commas, every decimal kept). */
const tokenInput = (v: bigint, decimals: number) => fmtAsset(v, decimals, decimals).replace(/,/g, "");

const placeLabel = (a: SellAccount) => (a === "vault" ? "Your vault" : "Your wallet");

const dateLabel = (unix: number) => new Date(unix * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** The review rows every sale ends with: where the cash goes, the one-time switch-on step when needed, the network. */
function tailItems(proceedsTo: SellAccount, needsSwitchOn: boolean): ReviewItem[] {
  return [
    { label: "Proceeds go to", value: placeLabel(proceedsTo) },
    ...(needsSwitchOn ? [{ label: "Extra step", value: "Switch selling on for your vault", tip: SELL_SWITCH_ON_NOTE }] : []),
    { label: "Network", value: NETWORK_NAME, tip: GAS_NOTE },
  ];
}

export default function SellPage() {
  // Before SellRouter is deployed (the shell already shows "Launching soon" before the whole launch).
  if (!SELL_ROUTER)
    return <LaunchingSoon title="Sell" what="Sell your stock tokens for cash now, or set a price and sell when it is reached." bare />;
  return (
    <Suspense fallback={<div aria-hidden className="skeleton h-[420px] rounded-lg" />}>
      <SellFromUrl />
    </Suspense>
  );
}

/** Reads ?asset=NVDA and ?tab=limit so holdings and asset pages can open the right sale. */
function SellFromUrl() {
  const q = useSearchParams();
  const asset = ASSETS.find((a) => a.symbol.toLowerCase() === (q.get("asset") ?? "").toLowerCase()) ?? ASSETS.find((a) => a.realTicker.toLowerCase() === (q.get("asset") ?? "").toLowerCase());
  return <SellInner key={`${asset?.symbol}-${q.get("tab")}`} initialSymbol={asset?.symbol} initialTab={q.get("tab") === "limit" ? "limit" : "now"} />;
}

function SellInner({ initialSymbol, initialTab }: { initialSymbol?: string; initialTab: Tab }) {
  const viewer = useViewer();
  const me = viewer.address;
  const p = usePortfolio(me);
  // One transaction hook per card that sends (audit SL-5 / IN-2), so each status shows next to its own button.
  const saleTx = useTx();
  const switchTx = useTx();
  const ordersTx = useTx();
  const keeperTx = useTx();
  // Sales, orders and cancels are all built from one snapshot of the allowance and the open orders, so
  // only one send at a time.
  const anyBusy = saleTx.state.busy || switchTx.state.busy || ordersTx.state.busy || keeperTx.state.busy;
  // No eligibility gate here: selling is an exit (like withdraw and repay), never blocked by the
  // attestation or the country check (CLAUDE.md, Safety rules; lib/tx-eligibility.ts classifies it).
  const s = useSellState(me, p.vault, ASSETS.map((a) => a.token));


  // Start on the asset asked for, else the first one the person holds.
  const firstHeld = p.positions.find((x) => x.idle > 0n || x.wallet > 0n)?.asset.symbol;
  const [picked, setPicked] = useState<string | undefined>(initialSymbol);
  const [showChart, setShowChart] = useState(false);
  const symbol = picked ?? firstHeld ?? ASSETS[0]?.symbol;
  const [tab, setTab] = useState<Tab>(initialTab);
  const [source, setSource] = useState<SellAccount>("vault");
  const [proceedsTo, setProceedsTo] = useState<SellAccount>("vault");
  const [amt, setAmt] = useState("");
  const [slippage, setSlippage] = useState<number>(DEFAULT_SELL_SLIPPAGE_BPS);
  const [limit, setLimit] = useState("");
  const [expiry, setExpiry] = useState("0");
  // A builder that refused its input (for example an amount past the contract's limit), in plain words (I-02).
  const [buildError, setBuildError] = useState<string | undefined>(undefined);
  const [now, setNow] = useState(0);

  useEffect(() => {
    const tick = () => setNow(clockSeconds());
    tick();
    const id = setInterval(tick, 10_000);
    return () => clearInterval(id);
  }, []);

  const pos: Position | undefined = p.positions.find((x) => x.asset.symbol === symbol) ?? p.positions[0];
  if (!pos) return <LaunchingSoon title="Sell" what="Sell your stock tokens for cash." bare />;
  const asset = pos.asset;

  // Free vault stock only: stock locked as loan collateral is never sold. Read for this asset alone.
  // usePortfolio's per-asset flag is the one source of truth (R2-A04): an asset whose own reads failed is unknown, not 0.
  const free = source === "vault" ? pos.idle : pos.wallet;
  const freeKnown = p.ready && pos.known;
  const amount = parseAmount(amt, asset.decimals);
  // Red audit R2-A03: "0,5" is refused with a reason, never read as 0 or 5.
  const amountIssue = amountProblem(amt, asset.decimals);
  // The exchange model (lib/sell.ts holdingOf): Total = In open orders + Available, per place. Both the
  // balance and the open orders must be read first (unread data is never zero, and never "nothing held").
  const balancesKnown = freeKnown && s.known;
  const holdingAt = (src: SellAccount): Holding | undefined => (balancesKnown ? holdingOf(s.orders, asset.token, src, src === "vault" ? pos.idle : pos.wallet, now) : undefined);
  const vaultHolding = holdingAt("vault");
  const walletHolding = holdingAt("wallet");
  const holding = source === "vault" ? vaultHolding : walletHolding;
  const available = holding?.available ?? 0n;
  // More than is free there at all (no order involved): the plain error.
  const over = freeKnown && amount > free && !(holding && holding.reserved > 0n);
  // Above Available because open orders hold the rest: the calm line with one cancel action (never a checkbox).
  const block = holding && amount > 0n ? reservedBlock(amount, holding, s.orders, asset.token, source, now, asset.symbol, asset.decimals) : undefined;
  const blocked = over || !!block;
  // Audit S-02: which open orders the free balance can still fund.
  const funding = orderFunding(
    s.orders,
    (token, src) => {
      const x = p.positions.find((y) => y.asset.token.toLowerCase() === token.toLowerCase());
      if (!p.ready || !x?.known) return undefined;
      return src === "vault" ? x.idle : x.wallet;
    },
    now,
  );
  const hasVault = !!p.vault;
  const openCount = s.orders.length;
  const atMaxOrders = openCount >= MAX_OPEN_ORDERS;
  const needsSwitchOn = source === "vault" && hasVault && s.known && !s.vaultSellOn;
  // Never send on unknown state: the wallet approval must cover the open wallet orders, and the vault
  // switch must only be added when it is really off.
  const walletAllowance = s.allowanceOf(asset.token);
  const stateKnown = s.known && (source === "vault" || walletAllowance !== undefined);

  // Why the sale cannot be sent right now, as the button's label (audit IN-4). Never the attestation or
  // the country: selling is an exit.
  const saleReason = !viewer.canAct
    ? me
      ? "Connect your own wallet to sell"
      : "Connect a wallet"
    : anyBusy
      ? "Waiting for your wallet…"
      : source === "vault" && !hasVault
        ? "No vault yet: choose Wallet"
        : amountIssue
          ? "Fix the amount"
          : amount <= 0n
          ? "Enter an amount"
          : !freeKnown
            ? p.ready
              ? `Could not read your ${asset.symbol} balance`
              : "Checking your balance…"
            : over
              ? "More than you have free"
              : block
                ? "More than is available"
                : !stateKnown
                ? s.ready
                  ? "Could not read your orders"
                  : "Checking your sale…"
                : undefined;
  // Red audit R2-B08: a failed read is said, with a way to try again, never "checking" forever.
  const readProblem = s.ready && !stateKnown;

  /** A finished sale result belongs to the form it came from: clear it when the asset or mode changes. */
  const clearSaleStatus = () => {
    if (!saleTx.state.busy) saleTx.reset();
    setBuildError(undefined);
  };
  const hasVaultOrders = s.orders.some((o) => accountOf(o.source) === "vault");
  /** "Cancel the order to free it": one tap, an exit (never gated). The typed amount stays, so it fits once done. */
  const freeByCancelling = (ids: bigint[]) => {
    setBuildError(undefined);
    void saleTx.run(cancelOrdersCalls(ids, s.orders, s.allowanceOf), ids.length === 1 ? "Order cancelled. Its tokens are available again." : `${ids.length} orders cancelled. Their tokens are available again.`);
  };

  return (
    <>
      <PageHeader title="Sell" lead="Sell at the market price now, or at your own price later." />

      {/* While a returning wallet reconnects, no "connect a wallet" flash (viewer.connecting). */}
      {!me && viewer.connecting && <div aria-hidden className="skeleton h-12 rounded-lg" />}
      {!me && !viewer.connecting && (
        <Notice>
          <span className="flex flex-wrap items-center justify-between gap-3">
            <span>Connect a wallet to sell.</span>
            <ConnectButton size="sm" />
          </span>
        </Notice>
      )}

      {me && <PortfolioReadNotice p={p} networkName={NETWORK_NAME} />}
      {me && readProblem && (
        <Notice tone="warn">
          <span className="flex flex-wrap items-center justify-between gap-3">
            <span role="alert">Could not read your open orders from the network just now.</span>
            <Button size="sm" variant="secondary" onClick={() => s.refetch()}>
              Try again
            </Button>
          </span>
        </Notice>
      )}

      {/* CLAUDE.md: whenever selling is switched on for the vault, say so with a one-click Switch off.
          A single Flat row at the top (audit SL-6). Switching off is an exit: never gated. */}
      {me && hasVault && s.vaultSellOn && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-3 sm:px-6">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-1 text-small font-semibold text-ink">
              Selling is switched on for your vault
              <InfoTip label="What this means">{SELL_PERMISSION_NOTE}</InfoTip>
            </p>
            <p className="mt-0.5 text-caption text-muted">
              Only for your own sales and orders. The cash always goes to you.
              {hasVaultOrders ? " Your open vault orders stop filling while it is off." : ""}
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={!viewer.canAct || anyBusy}
            onClick={() => p.vault && switchTx.run([setSellRouterCall(p.vault, false)], "Selling is switched off for your vault.")}
          >
            Switch off
          </Button>
        </div>
      )}
      {/* Outside the row: the row goes away once switching off succeeds, the result stays. */}
      <TxStatus state={switchTx.state} />

      {/* Same layout as Invest: the form, with the price chart beside it on large screens (helps pick a
          limit price) and behind "Show chart" on phones. The chart frame loads only once it is in view. */}
      <div className="grid items-start gap-4 sm:gap-6 lg:grid-cols-12">
        <Card title="Place your sale" className="lg:col-span-7">
          <AssetSelect
            label="Asset"
            assets={p.positions.map((x) => x.asset)}
            value={asset.symbol}
            onChange={(v) => {
              setPicked(v);
              setAmt("");
              setLimit("");
              clearSaleStatus();
            }}
            detail={(a) => {
              const x = p.positions.find((y) => y.asset.symbol === a.symbol);
              return x && x.idle + x.wallet > 0n ? `${fmtAsset(x.idle + x.wallet, a.decimals, 4)} held` : `$${fmtPrice(x?.price)}`;
            }}
          />
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-caption tabular-nums text-muted">
            <span>Price now: ${fmtPrice(pos.price)}</span>
            {pos.collateral > 0n && (
              <span className="inline-flex items-center gap-1">
                Locked for a loan: {fmtAsset(pos.collateral, asset.decimals)} {asset.symbol}
                <InfoTip label="Locked for a loan">Stock locked as collateral cannot be sold. Repay or unlock it on Borrow first.</InfoTip>
              </span>
            )}
          </div>
          {me && (
            <HoldingTable
              className="mt-3"
              symbol={asset.symbol}
              decimals={asset.decimals}
              rows={[
                { label: "Vault", h: vaultHolding, active: source === "vault" },
                { label: "Wallet", h: walletHolding, active: source === "wallet" },
              ]}
            />
          )}

          <div className="mt-6">
            {/* The main mode switch, in the body (audit SL-3): the "strong" tone (primary fill), DIRECTION-V3 6.3. */}
            <Segmented<Tab>
              ariaLabel="How to sell"
              tone="strong"
              value={tab}
              onChange={(t) => {
                setTab(t);
                clearSaleStatus();
              }}
              options={[
                { value: "now", label: "Sell now" },
                { value: "limit", label: "Limit sell" },
              ]}
            />
          </div>

          <div className="mt-6 grid gap-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Segmented<SellAccount>
                label="Sell from"
                value={source}
                onChange={(v) => {
                  setSource(v);
                  setAmt("");
                }}
                options={ACCOUNTS}
              />
              <Segmented<SellAccount> label="Cash goes to" value={proceedsTo} onChange={setProceedsTo} options={ACCOUNTS} />
            </div>

            <div>
              <AmountInput
                label="Amount to sell"
                unit={asset.symbol}
                quick={[]}
                value={amt}
                onChange={setAmt}
                invalid={over || !!amountIssue}
                hint={
                  amountIssue ? (
                    <span className="font-medium text-danger">{amountIssue}</span>
                  ) : over ? (
                    <span className="font-medium text-danger">
                      That is more than you have free in your {source}. {source === "vault" && pos.collateral > 0n ? "Stock locked for a loan does not count." : ""}
                    </span>
                  ) : block ? (
                    <ReservedHint block={block} onCancel={freeByCancelling} disabled={!viewer.canAct || anyBusy} />
                  ) : holding ? (
                    <>
                      Available in your {source}:{" "}
                      <FillAmount onFill={() => setAmt(tokenInput(available, asset.decimals))} label={`Sell all available ${asset.symbol} in your ${source}`}>
                        {fmtAsset(available, asset.decimals)} {asset.symbol}
                      </FillAmount>
                      {holding.reserved > 0n ? `. ${fmtAsset(holding.reserved, asset.decimals)} is held by your open orders.` : ""}
                    </>
                  ) : freeKnown && !s.ready ? (
                    "Checking your open orders…"
                  ) : undefined
                }
              />
              <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Share of what is available">
                {quickAmounts(available).map((q) => (
                  <Chip key={q.pct} disabled={available === 0n} active={amount > 0n && amount === q.amount} onClick={() => setAmt(tokenInput(q.amount, asset.decimals))}>
                    {q.label}
                  </Chip>
                ))}
              </div>
            </div>

            {source === "vault" && !hasVault && me && <Notice tone="warn">You have no vault yet, so there is nothing in it to sell. Choose Wallet to sell from your wallet.</Notice>}

            {tab === "now" ? (
              <SellNow
                asset={asset}
                amount={blocked ? 0n : amount}
                source={source}
                proceedsTo={proceedsTo}
                needsSwitchOn={needsSwitchOn}
                slippage={slippage}
                setSlippage={setSlippage}
                reason={saleReason}
                onSell={async (minUsdcOut) => {
                  // A sale may switch selling back on, so an old "switched off" result would contradict the row.
                  switchTx.reset();
                  let calls: Call[];
                  try {
                    calls = marketSellCalls(
                      { asset, amount, slippageBps: slippage, minUsdcOut, source, proceedsTo },
                      { source, vault: p.vault, vaultSellOn: s.vaultSellOn, walletAllowance: walletAllowance ?? 0n, openOrders: s.orders },
                    );
                  } catch (e) {
                    setBuildError(e instanceof Error ? e.message : "Could not prepare that sale.");
                    return;
                  }
                  setBuildError(undefined);
                  if (await saleTx.run(calls, `Sold. The ${CASH.symbol} is in ${placeLabel(proceedsTo).toLowerCase()}.`)) setAmt("");
                }}
              />
            ) : (
              <LimitSell
                pos={pos}
                amount={blocked ? 0n : amount}
                source={source}
                proceedsTo={proceedsTo}
                needsSwitchOn={needsSwitchOn}
                limit={limit}
                setLimit={setLimit}
                expiry={expiry}
                setExpiry={setExpiry}
                slippage={slippage}
                setSlippage={setSlippage}
                keeperMaxSlippageBps={s.keeperMaxSlippageBps}
                atMaxOrders={atMaxOrders}
                reason={saleReason}
                onPlace={async (limitPrice) => {
                  switchTx.reset();
                  let calls: Call[];
                  try {
                    calls = limitOrderCalls(
                      { asset, amount, limitPrice, slippageBps: slippage, expiresAt: expiresAtFor(Number(expiry), clockSeconds()), source, proceedsTo },
                      { source, vault: p.vault, vaultSellOn: s.vaultSellOn, walletAllowance: walletAllowance ?? 0n, openOrders: s.orders },
                    );
                  } catch (e) {
                    setBuildError(e instanceof Error ? e.message : "Could not prepare that order.");
                    return;
                  }
                  setBuildError(undefined);
                  if (await saleTx.run(calls, "Order placed. The keeper checks it on a schedule, and you can press Fill now once your price is reached.")) {
                    setAmt("");
                    setLimit("");
                  }
                }}
              />
            )}
            {buildError && (
              <Notice tone="danger">
                <span role="alert">{buildError}</span>
              </Notice>
            )}
            <TxStatus state={saleTx.state} />
          </div>
        </Card>

        <div className="grid gap-4 lg:sticky lg:top-28 lg:col-span-5">
          <Button
            variant="secondary"
            className="w-full lg:hidden"
            aria-expanded={showChart}
            aria-controls="sell-chart"
            onClick={() => setShowChart((v) => !v)}
          >
            {showChart ? "Hide chart" : `Show ${asset.symbol} chart`}
          </Button>
          <div id="sell-chart" className={cx(showChart ? "block" : "hidden", "lg:block")}>
            <Card>
              <PriceChart key={asset.symbol} asset={asset} testnetPrice={pos.price} />
            </Card>
          </div>
        </div>
      </div>

      <OpenOrders
        orders={s.orders}
        funding={funding}
        now={now}
        canAct={viewer.canAct}
        busy={anyBusy}
        tx={ordersTx.state}
        onCancel={(ids) => ordersTx.run(cancelOrdersCalls(ids, s.orders, s.allowanceOf), ids.length === 1 ? "Order cancelled." : `${ids.length} orders cancelled.`)}
        onExpire={(ids) => ordersTx.run([expireOrdersCall(ids)], "Expired orders cleaned up.")}
        onFill={(id) => ordersTx.run([fillOrderCall(id)], "Order filled. The cash is on its way to where you chose.")}
      />

      {/* The keeper switch is a setting, not part of the sale (audit SL-7). */}
      <details className="group rounded-lg border border-line bg-surface">
        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-4 py-3 sm:px-6 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0">
            <span className="block text-subhead font-semibold text-ink">Advanced: who can fill my orders</span>
            <span className="block text-caption text-muted">{BRAND.name} keeper: {s.keeperAllowed ? "on" : "off"}</span>
          </span>
          <svg aria-hidden viewBox="0 0 20 20" className="h-4 w-4 shrink-0 text-ink transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none">
            <path d="M5 7.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" />
          </svg>
        </summary>
        <div className="border-t border-line px-4 py-4 sm:px-6 sm:pb-6">
          <p className="max-w-prose text-small text-ink-soft">{SELL_KEEPER_NOTE}</p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <span className="text-small font-semibold text-ink">{BRAND.name} keeper</span>
            <Badge tone={s.keeperAllowed ? "grow" : "neutral"}>{s.keeperAllowed ? "On" : "Off"}</Badge>
            <Button
              variant="secondary"
              size="sm"
              aria-pressed={s.keeperAllowed}
              disabled={!viewer.canAct || anyBusy || !s.ready}
              onClick={() =>
                keeperTx.run([setSellKeeperAllowedCall(!s.keeperAllowed)], s.keeperAllowed ? "The keeper no longer fills your orders." : "The keeper fills your orders again.")
              }
            >
              {s.keeperAllowed ? "Switch off" : "Switch on"}
            </Button>
          </div>
          {!s.keeperAllowed && <p className="mt-2 text-caption text-muted">Only you or an executor you approved can fill your orders.</p>}
          <TxStatus state={keeperTx.state} />
        </div>
      </details>

      <p className="text-caption text-muted">
        {/* The pool fee note lives in the minimum's (i); this keeps only the exit. */}
        Want your tokens instead?{" "}
        <Link href="/borrow" className="hit font-medium text-brand-ink underline-offset-4 hover:underline">
          Withdraw on Borrow
        </Link>
        , which always works.
      </p>
    </>
  );
}

function SlippagePicker({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <div>
      <span className="mb-1.5 inline-flex items-center gap-1 text-small font-medium text-ink-soft">
        Max price drop
        <InfoTip label="Max price drop">{PRICE_DROP_TIP}</InfoTip>
      </span>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Max price drop">
        {SLIPPAGES.map((bps) => (
          <Chip key={bps} size="sm" active={value === bps} onClick={() => onChange(bps)}>
            {fmtPct(bps)}
          </Chip>
        ))}
      </div>
    </div>
  );
}

/** Market sale: the oracle quote and the guaranteed minimum, both read from PriceGuard on chain. */
function SellNow({
  asset,
  amount,
  source,
  proceedsTo,
  needsSwitchOn,
  slippage,
  setSlippage,
  reason,
  onSell,
}: {
  asset: Asset;
  amount: bigint;
  source: SellAccount;
  proceedsTo: SellAccount;
  needsSwitchOn: boolean;
  slippage: number;
  setSlippage: (v: number) => void;
  /** Why the page cannot send right now (wallet, amount, state); undefined when it can. */
  reason?: string;
  onSell: (minUsdcOut: bigint) => void;
}) {
  const probe = amount > 0n ? amount : 10n ** BigInt(asset.decimals);
  const q = useReadContracts({
    contracts: [
      { address: ADDR.priceGuard, abi: priceGuardAbi, functionName: "priceStatus", args: [asset.token] },
      { address: ADDR.priceGuard, abi: priceGuardAbi, functionName: "quoteUsdc", args: [asset.token, probe] },
      { address: ADDR.priceGuard, abi: priceGuardAbi, functionName: "minUsdcOut", args: [asset.token, probe, slippage] },
    ] as unknown as Calls,
    query: { refetchInterval: 10_000 },
  });
  const status = q.data?.[0]?.result as readonly [boolean, bigint, number, boolean] | undefined;
  const worth = q.data?.[1]?.result as bigint | undefined;
  const min = q.data?.[2]?.result as bigint | undefined;
  // PriceGuard refuses the price (stale on a weekend, oracle paused, network pause): no sale can run.
  // Red audit R2-B08: a network that does not answer is not a pause. Only priceStatus saying "no" is a pause;
  // a failed read is said as such, with Try again.
  const paused = !q.isLoading && status?.[0] === false;
  const readFailed = !q.isLoading && !paused && (q.isError || q.data?.[0]?.status === "failure" || (amount > 0n && q.data?.[2]?.status === "failure"));
  const ready = amount > 0n && min !== undefined && min > 0n && !paused && !readFailed;
  const buttonReason = reason ?? (paused ? "Selling is paused right now" : readFailed ? "Could not read the price" : !ready ? "Waiting for the price…" : undefined);

  // The always-visible review rows (commit pattern, docs/DESIGN.md section 7; audit SL-1). The minimum
  // shown is the same `min` that is sent.
  const items: ReviewItem[] = [
    {
      label: "You sell",
      value: amount > 0n ? `${fmtAsset(amount, asset.decimals)} ${asset.symbol}` : "-",
      hint: `From ${placeLabel(source).toLowerCase()}`,
      emphasis: true,
    },
    {
      label: "You get about",
      value: amount > 0n && worth !== undefined ? `$${fmtUsdc(worth)}` : "-",
      tip: `The ${PRICE_SOURCE} price right now times your amount, before the exchange pool fee, so you get a little less than this.`,
    },
    {
      label: "You get at least",
      value: amount > 0n && min !== undefined && !paused ? `$${fmtUsdc(min)}` : "-",
      tip: `In ${CASH.symbol}, checked on chain: the reference value minus the exchange pool fee minus your max price drop. If the exchange pays less, nothing is sold.`,
    },
    { label: "Fee", value: `None from ${BRAND.name}` },
    { label: "Max price drop", value: fmtPct(slippage), tip: PRICE_DROP_TIP },
    ...tailItems(proceedsTo, needsSwitchOn),
  ];

  return (
    <div className="grid gap-4">
      <SlippagePicker value={slippage} onChange={setSlippage} />
      {paused && <Notice tone="warn">{MARKET_CLOSED_NOTE}</Notice>}
      {readFailed && (
        <Notice tone="warn">
          <span className="flex flex-wrap items-center justify-between gap-3">
            <span role="alert">Could not read the price of {asset.symbol} from the network just now. Nothing was sold.</span>
            <Button size="sm" variant="secondary" onClick={() => void q.refetch()}>
              Try again
            </Button>
          </span>
        </Notice>
      )}
      <ReviewPanel title="Your sale" items={items} />
      <Button size="lg" className="w-full" disabled={buttonReason !== undefined} onClick={() => min !== undefined && onSell(min)}>
        {buttonReason ?? `Sell ${fmtAsset(amount, asset.decimals)} ${asset.symbol}`}
      </Button>
    </div>
  );
}

function LimitSell({
  pos,
  amount,
  source,
  proceedsTo,
  needsSwitchOn,
  limit,
  setLimit,
  expiry,
  setExpiry,
  slippage,
  setSlippage,
  keeperMaxSlippageBps,
  atMaxOrders,
  reason,
  onPlace,
}: {
  pos: Position;
  amount: bigint;
  source: SellAccount;
  proceedsTo: SellAccount;
  needsSwitchOn: boolean;
  limit: string;
  setLimit: (v: string) => void;
  expiry: string;
  setExpiry: (v: string) => void;
  slippage: number;
  setSlippage: (v: number) => void;
  keeperMaxSlippageBps?: number;
  atMaxOrders: boolean;
  /** Why the page cannot send right now (wallet, amount, state); undefined when it can. */
  reason?: string;
  onPlace: (limitPrice: bigint) => void;
}) {
  const asset = pos.asset;
  const limitPrice = parseUsdc(limit);
  const limitIssue = amountProblem(limit, CASH.decimals);
  const vs = limitVsPriceBps(limitPrice, pos.price);
  const atLeast = limitUsdcOut(amount, limitPrice, asset.decimals);
  const lowLimit = vs !== undefined && vs <= 0;
  // A limit above the price now is a take-profit order: it sells when the price reaches it.
  const takeProfit = vs !== undefined && vs > 0;
  const steps = TAKE_PROFIT_STEPS_BPS.map((bps) => ({ bps, price: limitPriceAbove(pos.price, bps) }));
  const takeProfitLabelId = useId();
  const days = Number(expiry);
  const buttonReason = reason ?? (atMaxOrders ? `You have ${MAX_OPEN_ORDERS} open orders` : limitIssue ? "Fix your price" : limitPrice <= 0n ? "Enter your price" : undefined);

  const items: ReviewItem[] = [
    {
      label: "You sell",
      value: amount > 0n ? `${fmtAsset(amount, asset.decimals)} ${asset.symbol}` : "-",
      hint: `From ${placeLabel(source).toLowerCase()}`,
      emphasis: true,
    },
    {
      label: "Your price",
      value: limitPrice > 0n ? `$${fmtUsdc(limitPrice)} per share` : "-",
      hint: limitPrice > 0n && vs !== undefined ? (takeProfit ? `Take profit, ${vsPriceLabel(vs)}` : vsPriceLabel(vs).replace(/^./, (c) => c.toUpperCase())) : undefined,
    },
    {
      label: "You get at least",
      value: atLeast > 0n ? `$${centsUp(atLeast)}` : "-",
      hint: `In ${CASH.symbol}`,
      tip: "Your price times the amount, rounded up. All or nothing: the whole amount sells, or none of it.",
    },
    { label: "Fee", value: `None from ${BRAND.name}` },
    // LIMIT_NOTE folded into one row (audit SL-4).
    { label: "How it fills", value: "All or nothing, at your price or better", tip: LIMIT_NOTE },
    {
      label: "Max price drop",
      value: fmtPct(slippage),
      tip: `${PRICE_DROP_TIP} A fill never goes below your price. The keeper also never fills more than ${fmtPct(keeperMaxSlippageBps ?? 100)} below the reference price.`,
    },
    {
      label: "Expires",
      value: days > 0 ? `After ${days} ${days === 1 ? "day" : "days"}` : "No expiry",
      hint: days > 0 ? `Closes by itself if it has not filled (at most ${MAX_ORDER_EXPIRY_DAYS} days)` : "Open until it fills or you cancel it",
    },
    ...tailItems(proceedsTo, needsSwitchOn),
  ];

  return (
    <div className="grid gap-4">
      <Field
        label="Your price per share"
        inputMode="decimal"
        autoComplete="off"
        placeholder={pos.price ? fmtPrice(pos.price).replace(/,/g, "") : "0"}
        suffix={CASH.symbol}
        value={limit}
        onChange={(e) => setLimit(e.target.value)}
        aria-invalid={!!limitIssue}
        hint={
          limitIssue ? (
            <span className="font-medium text-danger">{limitIssue}</span>
          ) : (
          <>
            Price now:{" "}
            <FillAmount onFill={() => pos.price && setLimit(fmtUsdc(limitPriceOfFeed(pos.price)).replace(/,/g, ""))} label="Use the price now">
              ${fmtPrice(pos.price)}
            </FillAmount>
          </>
          )
        }
      />

      {/* Take profit (owner request): a limit above the price now sells when the price gets there. Steps set
          the price once; the line below follows the live price. No steps below the price: there is no stop
          loss (SellRouter only sells at or above a minimum price). */}
      <div>
        <span id={takeProfitLabelId} className="mb-1.5 block text-small font-medium text-ink-soft">
          Take profit: sell when the price rises by
        </span>
        <div className="flex flex-wrap gap-2" role="group" aria-labelledby={takeProfitLabelId}>
          {steps.map(({ bps, price }) => (
            <Chip
              key={bps}
              disabled={price === undefined}
              active={price !== undefined && limitPrice === price}
              aria-label={`${bps / 100}% above the price now`}
              onClick={() => price !== undefined && setLimit(limitPriceInput(price))}
              className="tabular-nums"
            >
              +{bps / 100}%
            </Chip>
          ))}
        </div>
        <p className="mt-2 text-small text-muted" aria-live="polite">
          {limitIssue || limitPrice <= 0n || vs === undefined ? (
            "Pick a step or type your own price."
          ) : takeProfit ? (
            <>
              Sells when {asset.symbol} reaches <span className="figure text-ink">${fmtUsdc(limitPrice)}</span>,{" "}
              <span className="font-medium text-grow">{vsPriceLabel(vs)}</span>.
            </>
          ) : vs === 0 ? (
            "Your price is the same as the price now."
          ) : (
            <>
              Your price is <span className="font-medium text-danger">{vsPriceLabel(vs)}</span>.
            </>
          )}
        </p>
      </div>

      <div>
        <span className="mb-1.5 block text-small font-medium text-ink-soft">Expires</span>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Expires">
          {EXPIRIES.map((e) => (
            <Chip key={e.value} size="sm" active={expiry === e.value} onClick={() => setExpiry(e.value)}>
              {e.label}
            </Chip>
          ))}
        </div>
      </div>

      <SlippagePicker value={slippage} onChange={setSlippage} />

      {/* Warnings only when they apply (audit SL-4). */}
      {lowLimit &&
        (vs !== undefined && vs < 0 ? (
          <Notice tone="warn">
            <span className="font-semibold">This is not a stop loss.</span> Your price is below the price now, so this order can fill right away, at about the market price. It does not wait for the price to fall. To sell at the market price, use Sell now.
          </Notice>
        ) : (
          <Notice tone="warn">Your price is the same as the price now, so the order can fill right away at about the market price.</Notice>
        ))}
      {atLeast > 0n && keeperSkips(atLeast, pos.price ? assetValue(amount, pos.price, asset.decimals) : undefined) && (
        <Notice tone="warn">This order is worth less than 1 {CASH.symbol}, so the keeper will not fill it. Only you can, with Fill now.</Notice>
      )}
      {atMaxOrders && <Notice tone="warn">You have {MAX_OPEN_ORDERS} open orders, the most allowed. Cancel one first.</Notice>}

      <ReviewPanel title="Your order" items={items} />
      <Button size="lg" className="w-full" disabled={buttonReason !== undefined} onClick={() => onPlace(limitPrice)}>
        {buttonReason ?? (takeProfit ? "Place take-profit order" : "Place order")}
      </Button>
    </div>
  );
}

function OpenOrders({
  orders,
  funding,
  now,
  canAct,
  busy,
  tx,
  onCancel,
  onExpire,
  onFill,
}: {
  orders: OrderView[];
  /** Which live orders hold their tokens (lib/sell.ts allocation; no entry while balances are unread). */
  funding: Map<string, Funding>;
  now: number;
  canAct: boolean;
  busy: boolean;
  /** This card's own transaction status, shown under the list (audit SL-5). */
  tx: TxState;
  onCancel: (ids: bigint[]) => void;
  onExpire: (ids: bigint[]) => void;
  onFill: (id: bigint) => void;
}) {
  const expired = orders.filter((o) => o.check === "Expired" || (now > 0 && isExpired(o, now)));
  const live = orders.filter((o) => !expired.includes(o));
  const short = live.filter((o) => funding.get(o.id.toString())?.state === "short");
  return (
    <Card
      title="Open orders"
      badge={<Badge>{orders.length}</Badge>}
      action={
        orders.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {expired.length > 0 && (
              <Button variant="ghost" size="sm" disabled={!canAct || busy} onClick={() => onExpire(expired.map((o) => o.id))}>
                Clean up {expired.length} expired
              </Button>
            )}
            {short.length > 0 && short.length < live.length && (
              <Button variant="secondary" size="sm" disabled={!canAct || busy} onClick={() => onCancel(short.map((o) => o.id))}>
                Cancel {short.length} that can&apos;t fill
              </Button>
            )}
            {live.length > 1 && (
              <Button variant="secondary" size="sm" disabled={!canAct || busy} onClick={() => onCancel(live.map((o) => o.id))}>
                Cancel all
              </Button>
            )}
          </div>
        )
      }
    >
      {orders.length === 0 ? (
        <Empty>No open orders.</Empty>
      ) : (
        <ul className="divide-y divide-line">
          {orders.map((o) => {
            const a = assetByToken(o.stock);
            const sym = a?.symbol ?? "tokens";
            const isOld = expired.includes(o);
            const f = isOld ? undefined : funding.get(o.id.toString());
            const place = accountOf(o.source);
            const amountText = a ? fmtAsset(o.amount, a.decimals) : o.amount.toString();
            const freeText = f ? (a ? fmtAsset(f.free, a.decimals) : f.free.toString()) : "";
            const status = isOld
              ? FILL_CHECK_TEXT.Expired
              : f?.state === "short"
                ? f.free >= o.amount
                  ? `Can't fill: your older orders already hold the ${sym} in your ${place}. Cancel this one, or one of them.`
                  : `Can't fill: not enough ${sym} in your ${place} (you have ${freeText}, this order sells ${amountText}). Cancel it, or move tokens back.`
                : o.check
                  ? FILL_CHECK_TEXT[o.check]
                  : "Checking…";
            return (
              <li key={o.id.toString()} className="flex flex-wrap items-start gap-3 py-3 first:pt-1">
                <AssetIcon asset={a} size={24} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-small font-semibold tabular-nums text-ink">
                    <span className="min-w-0 break-words">
                      Sell {amountText} {a?.symbol ?? ""} at ${fmtUsdc(o.limitPrice)}
                    </span>
                    {f?.state === "short" && <Badge tone="danger">Can&apos;t fill</Badge>}
                  </div>
                  <div className="text-caption tabular-nums text-muted">
                    At least {limitPriceLabel(limitUsdcOut(o.amount, o.limitPrice, a?.decimals ?? 18))}. From {placeLabel(place).toLowerCase()}, cash to{" "}
                    {placeLabel(accountOf(o.proceedsTo)).toLowerCase()}. {o.expiresAt ? `Expires ${dateLabel(o.expiresAt)}.` : "No expiry."}
                  </div>
                  {f?.state === "ok" && (
                    <div className="text-caption tabular-nums text-ink-soft">
                      Reserved for this order: {amountText} {a?.symbol ?? ""}
                    </div>
                  )}
                  <div className={cx("mt-1 text-caption", f?.state === "short" ? "font-medium text-danger" : "text-ink-soft")}>{status}</div>
                </div>
                <div className="flex shrink-0 gap-2">
                  {/* Filling is a sale (an exit). Secondary, so the sale's button stays the one primary button. Hidden when it cannot fill. */}
                  {!isOld && o.ownerCanFill && f?.state !== "short" && (
                    <Button variant="secondary" size="sm" disabled={!canAct || busy} onClick={() => onFill(o.id)} aria-label={`Fill the ${sym} order now`}>
                      Fill now
                    </Button>
                  )}
                  {/* Cancelling is an exit: never blocked by the jurisdiction gate. */}
                  <Button variant="secondary" size="sm" disabled={!canAct || busy} onClick={() => onCancel([o.id])} aria-label={`Cancel the order to sell ${amountText} ${sym}`}>
                    Cancel
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <TxStatus state={tx} />
    </Card>
  );
}
