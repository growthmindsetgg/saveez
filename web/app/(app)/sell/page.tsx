"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { type ContractFunctionParameters } from "viem";
import { useReadContracts } from "wagmi";
import { LaunchingSoon } from "@/components/app/launching-soon";
import { AmountInput } from "@/components/app/amount-input";
import { AssetSelect } from "@/components/asset-select";
import { useViewer } from "@/components/providers";
import {
  AssetIcon,
  Badge,
  Button,
  Card,
  Chip,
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
import { fmtAsset, fmtPct, fmtPrice, fmtUsdc, parseAmount, parseUsdc } from "@/lib/format";
import { IS_TESTNET, NETWORK_NAME } from "@/lib/network";
import {
  DEFAULT_SELL_SLIPPAGE_BPS,
  FILL_CHECK_TEXT,
  LIMIT_NOTE,
  MARKET_CLOSED_NOTE,
  MAX_OPEN_ORDERS,
  MAX_ORDER_EXPIRY_DAYS,
  MIN_KEEPER_ORDER_USDC,
  SELL_KEEPER_NOTE,
  SELL_PERMISSION_NOTE,
  SELL_SWITCH_ON_NOTE,
  accountOf,
  amountOfPercent,
  cancelOrdersCalls,
  expireOrdersCall,
  expiresAtFor,
  fillOrderCall,
  isExpired,
  limitOrderCalls,
  limitPriceLabel,
  limitPriceOfFeed,
  limitUsdcOut,
  limitVsPriceBps,
  marketSellCalls,
  setSellKeeperAllowedCall,
  setSellRouterCall,
  vsPriceLabel,
  type SellAccount,
} from "@/lib/sell";
import { usePortfolio, type Position } from "@/lib/usePortfolio";
import { useSellState, type OrderView } from "@/lib/useSellState";
import { useTx, type TxState } from "@/lib/useTx";

type Tab = "now" | "limit";
type Calls = readonly ContractFunctionParameters[];

const ACCOUNTS: { value: SellAccount; label: string }[] = [
  { value: "vault", label: "Vault" },
  { value: "wallet", label: "Wallet" },
];
const PERCENTS = [25, 50, 75, 100] as const;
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
    { label: "Network", value: NETWORK_NAME, hint: GAS_NOTE },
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
  const symbol = picked ?? firstHeld ?? ASSETS[0]?.symbol;
  const [tab, setTab] = useState<Tab>(initialTab);
  const [source, setSource] = useState<SellAccount>("vault");
  const [proceedsTo, setProceedsTo] = useState<SellAccount>("vault");
  const [amt, setAmt] = useState("");
  const [slippage, setSlippage] = useState<number>(DEFAULT_SELL_SLIPPAGE_BPS);
  const [limit, setLimit] = useState("");
  const [expiry, setExpiry] = useState("0");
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

  // Free vault stock only: stock locked as loan collateral is never sold.
  const available = source === "vault" ? pos.idle : pos.wallet;
  const amount = parseAmount(amt, asset.decimals);
  const over = amount > available;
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
        : amount === 0n
          ? "Enter an amount"
          : over
            ? "More than you have free"
            : !stateKnown
              ? "Checking your sale…"
              : undefined;

  /** A finished sale result belongs to the form it came from: clear it when the asset or mode changes. */
  const clearSaleStatus = () => {
    if (!saleTx.state.busy) saleTx.reset();
  };
  const hasVaultOrders = s.orders.some((o) => accountOf(o.source) === "vault");

  return (
    <>
      <PageHeader title="Sell" lead="Sell now at the market price, or set your price and sell when it is reached." />

      {!me && <Notice>Connect a wallet to sell.</Notice>}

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

      <Card title="Place your sale">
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
          <span>
            In your vault: {fmtAsset(pos.idle, asset.decimals)} {asset.symbol}
          </span>
          {pos.collateral > 0n && (
            <span className="inline-flex items-center gap-1">
              Locked for a loan: {fmtAsset(pos.collateral, asset.decimals)}
              <InfoTip label="Locked for a loan">Stock locked as collateral cannot be sold. Repay or unlock it on Borrow first.</InfoTip>
            </span>
          )}
          <span>
            In your wallet: {fmtAsset(pos.wallet, asset.decimals)} {asset.symbol}
          </span>
        </div>

        <div className="mt-6">
          {/* The main mode switch, in the body (audit SL-3): the one selected option allowed in chartreuse. */}
          <Segmented<Tab>
            ariaLabel="How to sell"
            tone="brand"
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
              invalid={over}
              hint={
                over ? (
                  <span className="font-medium text-danger">
                    That is more than you have free in your {source}. {source === "vault" && pos.collateral > 0n ? "Stock locked for a loan does not count." : ""}
                  </span>
                ) : (
                  <>
                    Free in your {source}:{" "}
                    <FillAmount onFill={() => setAmt(tokenInput(available, asset.decimals))} label={`Sell all ${asset.symbol} in your ${source}`}>
                      {fmtAsset(available, asset.decimals)} {asset.symbol}
                    </FillAmount>
                  </>
                )
              }
            />
            <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Share of your holding">
              {PERCENTS.map((pct) => {
                const v = amountOfPercent(available, pct);
                return (
                  <Chip key={pct} disabled={available === 0n} active={amount > 0n && amount === v} onClick={() => setAmt(tokenInput(v, asset.decimals))}>
                    {pct === 100 ? "All" : `${pct}%`}
                  </Chip>
                );
              })}
            </div>
          </div>

          {source === "vault" && !hasVault && me && <Notice tone="warn">You have no vault yet, so there is nothing in it to sell. Choose Wallet to sell from your wallet.</Notice>}

          {tab === "now" ? (
            <SellNow
              asset={asset}
              amount={over ? 0n : amount}
              source={source}
              proceedsTo={proceedsTo}
              needsSwitchOn={needsSwitchOn}
              slippage={slippage}
              setSlippage={setSlippage}
              reason={saleReason}
              onSell={async (minUsdcOut) => {
                // A sale may switch selling back on, so an old "switched off" result would contradict the row.
                switchTx.reset();
                const calls = marketSellCalls(
                  { asset, amount, slippageBps: slippage, minUsdcOut, source, proceedsTo },
                  { source, vault: p.vault, vaultSellOn: s.vaultSellOn, walletAllowance: walletAllowance ?? 0n, openOrders: s.orders },
                );
                if (await saleTx.run(calls, `Sold. The ${CASH.symbol} is in ${placeLabel(proceedsTo).toLowerCase()}.`)) setAmt("");
              }}
            />
          ) : (
            <LimitSell
              pos={pos}
              amount={over ? 0n : amount}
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
                const calls = limitOrderCalls(
                  { asset, amount, limitPrice, slippageBps: slippage, expiresAt: expiresAtFor(Number(expiry), clockSeconds()), source, proceedsTo },
                  { source, vault: p.vault, vaultSellOn: s.vaultSellOn, walletAllowance: walletAllowance ?? 0n, openOrders: s.orders },
                );
                if (await saleTx.run(calls, "Order placed. The keeper checks it on a schedule, and you can press Fill now once your price is reached.")) {
                  setAmt("");
                  setLimit("");
                }
              }}
            />
          )}
          <TxStatus state={saleTx.state} />
        </div>
      </Card>

      <OpenOrders
        orders={s.orders}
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
          {!s.keeperAllowed && <p className="mt-2 text-caption text-muted">With the keeper off, only you (with Fill now) or an executor you approved can fill your orders.</p>}
          <TxStatus state={keeperTx.state} />
        </div>
      </details>

      <p className="text-caption text-muted">
        Selling is free: {BRAND.name} takes no fee. The exchange keeps its own pool fee, which the minimum already counts. Want your tokens instead?{" "}
        <Link href="/borrow" className="hit font-semibold text-ink underline underline-offset-4 hover:text-brand-ink">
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
  const paused = !q.isLoading && (status?.[0] === false || q.data?.[2]?.status === "failure");
  const ready = amount > 0n && min !== undefined && min > 0n && !paused;
  const buttonReason = reason ?? (paused ? "Selling is paused right now" : !ready ? "Waiting for the price…" : undefined);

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
      hint: "At the reference price, before the pool fee",
      tip: `The ${PRICE_SOURCE} price right now times your amount. The exchange keeps its pool fee, so you get a little less than this.`,
    },
    {
      label: "You get at least",
      value: amount > 0n && min !== undefined && !paused ? `$${fmtUsdc(min)}` : "-",
      hint: `In ${CASH.symbol}, checked on chain`,
      tip: "The reference value minus the exchange pool fee minus your max price drop. If the exchange pays less, nothing is sold.",
    },
    { label: "Fee", value: "None", hint: `${BRAND.name} takes no fee on sales` },
    { label: "Max price drop", value: fmtPct(slippage), tip: PRICE_DROP_TIP },
    ...tailItems(proceedsTo, needsSwitchOn),
  ];

  return (
    <div className="grid gap-4">
      <SlippagePicker value={slippage} onChange={setSlippage} />
      {paused && <Notice tone="warn">{MARKET_CLOSED_NOTE}</Notice>}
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
  const vs = limitVsPriceBps(limitPrice, pos.price);
  const atLeast = limitUsdcOut(amount, limitPrice, asset.decimals);
  const lowLimit = vs !== undefined && vs <= 0;
  const days = Number(expiry);
  const buttonReason = reason ?? (atMaxOrders ? `You have ${MAX_OPEN_ORDERS} open orders` : limitPrice === 0n ? "Enter your price" : undefined);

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
      hint: limitPrice > 0n && vs !== undefined ? vsPriceLabel(vs).replace(/^./, (c) => c.toUpperCase()) : undefined,
    },
    {
      label: "You get at least",
      value: atLeast > 0n ? `$${fmtUsdc(atLeast)}` : "-",
      hint: `In ${CASH.symbol}`,
      tip: "Your price times the amount, rounded up. All or nothing: the whole amount sells, or none of it.",
    },
    { label: "Fee", value: "None", hint: `${BRAND.name} takes no fee on sales` },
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
        hint={
          <>
            Price now:{" "}
            <FillAmount onFill={() => pos.price && setLimit(fmtUsdc(limitPriceOfFeed(pos.price)).replace(/,/g, ""))} label="Use the price now">
              ${fmtPrice(pos.price)}
            </FillAmount>
            {limitPrice > 0n && vs !== undefined ? `. Yours is ${vsPriceLabel(vs)}.` : ""}
          </>
        }
      />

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
      {lowLimit && <Notice tone="warn">Your price is at or below the price now, so the order can fill right away at about the market price.</Notice>}
      {atLeast > 0n && atLeast < MIN_KEEPER_ORDER_USDC && (
        <Notice tone="warn">This order is worth less than 1 {CASH.symbol}, so the keeper will not fill it. Only you can, with Fill now.</Notice>
      )}
      {atMaxOrders && <Notice tone="warn">You have {MAX_OPEN_ORDERS} open orders, the most allowed. Cancel one first.</Notice>}

      <ReviewPanel title="Your order" items={items} />
      <Button size="lg" className="w-full" disabled={buttonReason !== undefined} onClick={() => onPlace(limitPrice)}>
        {buttonReason ?? "Place order"}
      </Button>
    </div>
  );
}

function OpenOrders({
  orders,
  now,
  canAct,
  busy,
  tx,
  onCancel,
  onExpire,
  onFill,
}: {
  orders: OrderView[];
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
  return (
    <Card
      title="Open orders"
      badge={<Badge>{orders.length}</Badge>}
      action={
        orders.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {expired.length > 0 && (
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => onExpire(expired.map((o) => o.id))}>
                Clean up {expired.length} expired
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
        <Empty>No open orders. Choose Limit sell above to set your price.</Empty>
      ) : (
        <ul className="divide-y divide-line">
          {orders.map((o) => {
            const a = assetByToken(o.stock);
            const isOld = expired.includes(o);
            return (
              <li key={o.id.toString()} className="flex flex-wrap items-start gap-3 py-3 first:pt-1">
                <AssetIcon asset={a} size={24} />
                <div className="min-w-0 flex-1">
                  <div className="text-small font-semibold tabular-nums text-ink">
                    Sell {a ? fmtAsset(o.amount, a.decimals) : o.amount.toString()} {a?.symbol ?? ""} at ${fmtUsdc(o.limitPrice)}
                  </div>
                  <div className="text-caption tabular-nums text-muted">
                    At least {limitPriceLabel(limitUsdcOut(o.amount, o.limitPrice, a?.decimals ?? 18))}. From {placeLabel(accountOf(o.source)).toLowerCase()}, cash to{" "}
                    {placeLabel(accountOf(o.proceedsTo)).toLowerCase()}. {o.expiresAt ? `Expires ${dateLabel(o.expiresAt)}.` : "No expiry."}
                  </div>
                  <div className="mt-1 text-caption text-ink-soft">{isOld ? FILL_CHECK_TEXT.Expired : o.check ? FILL_CHECK_TEXT[o.check] : "Checking…"}</div>
                </div>
                <div className="flex gap-2">
                  {/* Filling is a sale (an exit). Ink, so the sale's button stays the one chartreuse button. */}
                  {!isOld && o.ownerCanFill && (
                    <Button variant="ink" size="sm" disabled={!canAct || busy} onClick={() => onFill(o.id)}>
                      Fill now
                    </Button>
                  )}
                  {/* Cancelling is an exit: never blocked by the jurisdiction gate. */}
                  <Button variant="secondary" size="sm" disabled={!canAct || busy} onClick={() => onCancel([o.id])}>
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
