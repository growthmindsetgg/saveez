"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import type { RefPrice, RouterId, RouterQuote, StockAggregate } from "@/lib/server/aggregator/types";
import { Badge, Button, Card, LabelTip, Notice, Stat, buttonClass, cx } from "@/components/ui";
import { cardActionClass } from "@/components/styles";
import { fetchMarket } from "./api";
import { BuyPanel } from "./buy-panel";
import { BuyOffNotice, Change, ImpactValue, LiquidityMeter, Premium, Sources, TierBadge } from "./bits";
import { DETAIL_GRID, DetailBodySkeleton, DetailHeader, HERO_CARD, HERO_STATS, LeadSkeleton, SUMMARY_ROW, VENUE_ROW } from "./detail-skeleton";
import { CHAIN_LABEL, MARKET_CLOSED_NOTE, NONE, fmtCount, fmtGasUsd, fmtSignedPct, fmtTokens, fmtUsd, fmtUsdShort, isSipTier, marketToken, rankRouters, rateLabel, tierTip } from "./format";
import { LiveRefresh } from "./live-refresh";
import { DETAIL_REFRESH_MS } from "@/lib/server/aggregator/ttl";
import { BRAND } from "@/lib/brand";
import { SELL_ROUTER, SIP_FEE_BPS, assetBySymbol, feeLabel } from "@/lib/contracts";
import { CASH, IS_TESTNET } from "@/lib/network";

function shortAddress(a: string) {
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

/* ------------------------------------------------------------------------------------------------
   Price card (MK-5): one hero figure with its signed 24h change and how fresh the feed is, then four
   secondary stats. Everything else lives in the venue table and the token facts.
------------------------------------------------------------------------------------------------ */

/** "Market closed, last price from Fri" when the market is closed: a normal state, never a warning. */
function FeedState({ reference }: { reference: RefPrice | null }) {
  if (!reference) {
    return <p className="text-small text-muted">No Chainlink price feed for this token.</p>;
  }
  const f = reference.freshness;
  const lower = f.label.charAt(0).toLowerCase() + f.label.slice(1);
  if (!f.marketOpen) {
    return (
      <p className="flex items-start gap-2 text-small text-muted">
        <svg aria-hidden viewBox="0 0 16 16" width="16" height="16" className="mt-px shrink-0 text-ink-soft">
          <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M8 4.5V8l2.5 1.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
        <span>
          <span className="font-medium text-ink">{f.label.replace("price from", "last price from")}.</span> {MARKET_CLOSED_NOTE}
        </span>
      </p>
    );
  }
  return (
    <p className={cx("flex items-center gap-2 text-small font-medium", f.fresh ? "text-ink" : "text-warn")}>
      <span aria-hidden className={cx("h-2 w-2 shrink-0 rounded-full", f.fresh ? "bg-grow" : "bg-warn")} />
      {f.fresh ? `Market open. Chainlink feed ${lower}.` : `Market open, but the Chainlink feed is late: ${lower}.`}
    </p>
  );
}

function PriceCard({ m }: { m: StockAggregate }) {
  const ref = m.reference;
  const dex = m.dex;
  const best = m.bestAny;
  const price = best?.effPrice ?? dex?.priceUsd ?? ref?.price ?? null;
  const label = best ? "Best price" : dex?.priceUsd ? "DEX price" : "Chainlink price";
  const tip = best
    ? `The most ${m.ticker} any venue gives for a ${best.sizeUsd.toLocaleString("en-US")} USDG buy right now, before gas. Best venue: ${best.routerName}.`
    : dex?.priceUsd
      ? "The last trade price on Robinhood Chain's DEX pools. No venue quoted a buy."
      : "The token's Chainlink price feed. No venue quoted a buy and there is no DEX price.";
  return (
    <section aria-label={`${m.ticker} price`} className={HERO_CARD}>
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <div className="min-w-0">
          <p className="text-caption font-medium text-muted">
            <LabelTip label={best ? `${label}, ${best.sizeUsd.toLocaleString("en-US")} USDG buy` : label} tip={tip} />
          </p>
          <p className="figure mt-2 text-display-2 text-ink">{fmtUsd(price)}</p>
          <p className="mt-2 flex flex-wrap items-center gap-x-2 text-small">
            <Change pct={dex?.change24hPct} />
            <span className="text-muted">{dex?.change24hPct === null || dex?.change24hPct === undefined ? "24h change not known" : "in 24h"}</span>
          </p>
        </div>
        <div className="max-w-md">
          <FeedState reference={ref} />
        </div>
      </div>
      <div className={HERO_STATS}>
        <Stat
          label="Chainlink price"
          value={fmtUsd(ref?.price)}
          hint={ref ? ref.freshness.label : "No price feed"}
          tip="The token's Chainlink feed on Robinhood Chain. Stock feeds keep the last close while the US market is closed."
        />
        <Stat label="vs Chainlink" value={<Premium value={best?.premiumPct} />} hint={m.venues ? `${m.venues} venues quoted` : "No quotes"} tip="The best price compared with the Chainlink feed. Plus means you pay more than the feed." />
        <Stat label="Pool liquidity" value={fmtUsdShort(dex?.liquidityUsd)} hint={<LiquidityMeter liquidity={m.liquidity} />} tip="Money in the token's DEX pools. Deep means a 1,000 USDG buy barely moves the price." />
        <Stat label="24h volume" value={fmtUsdShort(dex?.volume24hUsd)} hint={dex ? (dex.source === "hoodscan" ? "HoodScan" : `Snapshot ${dex.updatedAt.slice(0, 10)}`) : "Not known"} />
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------
   What you can do with it: the tier, and "Start a SIP" only where a SIP is possible.
------------------------------------------------------------------------------------------------ */

function InvestCard({ m, primary }: { m: StockAggregate; primary: boolean }) {
  const t = m.token;
  const asset = assetBySymbol(m.ticker);
  const sip = isSipTier(t.tier);
  return (
    <Card title={`Invest in ${m.ticker}`} badge={<TierBadge tier={t.tier} borrowUsable={t.borrowUsable} withTip />}>
      {sip && asset ? (
        <div className="space-y-4">
          <p className="text-small text-ink-soft">
            Buy a fixed amount on a schedule. Each buy goes into your own vault, which only you control.
            {t.borrowUsable && " You can also borrow against it later instead of selling."}
          </p>
          {IS_TESTNET && (
            <p className="text-small text-muted">
              On the test network this buys {asset.symbol}, a test token, with test {CASH.symbol}. It has no value.
            </p>
          )}
          <Link href={`/invest?asset=${encodeURIComponent(asset.symbol)}`} className={buttonClass(primary ? "primary" : "secondary", "lg", "w-full")}>
            Start a SIP
          </Link>
          <p className="text-caption text-muted">
            {SIP_FEE_BPS > 0n ? `SIP fee ${feeLabel(SIP_FEE_BPS)} of each recurring buy. ` : ""}You choose {asset.symbol} on the Invest page. Not investment advice.
          </p>
        </div>
      ) : sip ? (
        <p className="text-small text-ink-soft">
          {IS_TESTNET
            ? `${m.ticker} meets the SIP rules, but it is not one of the test tokens on this network. Try a test token on Invest instead.`
            : `${m.ticker} meets the SIP rules. Recurring buys open when SaveEZ launches on ${CHAIN_LABEL}.`}{" "}
          {IS_TESTNET && (
            <Link href="/invest" className="hit font-semibold text-brand-ink underline underline-offset-2">
              See test tokens
            </Link>
          )}
        </p>
      ) : (
        <div className="space-y-2 text-small text-ink-soft">
          <p className="font-medium text-ink">Not available for SIPs.</p>
          <p>{tierTip(t.tier, t.borrowUsable)}</p>
          <p className="text-muted">
            SaveEZ only runs recurring buys where it can check every buy against a Chainlink price and a deep pool, so a buy never fills at a bad price while you are away.
          </p>
        </div>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------------------------------------
   Venues (MK-7: the venue column sticks on phones while the prices scroll)
------------------------------------------------------------------------------------------------ */

function QuoteCell({ q, decimals, ticker, best }: { q: RouterQuote | undefined; decimals: number; ticker: string; best: boolean }) {
  if (!q) return <span className="text-muted">{NONE}</span>;
  if (!q.ok) return <span className="text-caption text-muted">{q.reason === "Needs key" || q.reason === "Not checked" || q.reason === "Rate limited" ? q.reason : q.reason === "Router busy" ? "Rate limited" : "No quote"}</span>;
  const rate = rateLabel(q, decimals, ticker);
  return (
    <span className="inline-flex flex-col items-end">
      <span className={cx("figure", best ? "text-ink" : "text-ink-soft")}>{fmtUsd(q.effPrice)}</span>
      <span className="text-caption tabular-nums text-muted">
        {fmtTokens(q.amountOut ?? "0", decimals, 4)} {ticker}
      </span>
      {/* From sm up (on phones the price and amount above say the same). Never no-wrap: that made the whole page scroll sideways at 375px. */}
      {rate && <span className="hidden text-right text-caption tabular-nums text-muted sm:inline">{rate}</span>}
    </span>
  );
}

const V_TH = "h-10 whitespace-nowrap border-b border-line px-3 text-caption font-medium text-muted";
const V_TD = "px-3 text-small";
const STICKY_COL = "sticky left-0 z-[1] bg-surface border-r border-line-soft sm:border-r-0";
const V_LINES = "[&>*]:border-b [&>*]:border-line-soft";

/**
 * Every venue's quote side by side, one column per size, best return first (rankRouters). Prices and
 * rates are computed from the amounts, never from a venue's own dollar figures. The network cost is
 * the venue's own estimate at the first size, shown where it gives one.
 */
function VenueTable({ m, buyEnabled }: { m: StockAggregate; buyEnabled: boolean }) {
  const routers: RouterId[] = rankRouters(m.sizes);
  const any = (r: RouterId) => m.sizes.map((s) => s.quotes.find((q) => q.router === r)).find(Boolean)!;
  const firstSize = m.sizes[0];
  const gasAt = (r: RouterId) => firstSize?.quotes.find((q) => q.router === r && q.ok)?.gasUsd;
  return (
    <div role="region" aria-label="Prices by venue" tabIndex={0} className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-separate border-spacing-0">
        <thead>
          <tr className="text-left">
            <th scope="col" className={cx(V_TH, STICKY_COL, "pl-4 sm:pl-5")}>
              Venue
            </th>
            {m.sizes.map((s) => (
              <th scope="col" key={s.sizeUsd} className={cx(V_TH, "text-right")}>
                <span className="tabular-nums">{s.sizeUsd.toLocaleString("en-US")}</span> USDG
              </th>
            ))}
            <th scope="col" className={cx(V_TH, "text-right")}>
              <LabelTip
                label="Network cost"
                tip={`The venue's own estimate of the gas for the swap${firstSize ? ` at ${firstSize.sizeUsd.toLocaleString("en-US")} USDG` : ""}, paid in ETH on ${CHAIN_LABEL}. Not in the price. Every route here is one swap on ${CHAIN_LABEL}, settled in seconds.`}
              />
            </th>
            <th scope="col" className={cx(V_TH, "pr-4 sm:pr-5")}>
              Notes
            </th>
          </tr>
        </thead>
        <tbody>
          {routers.map((r) => {
            const first = any(r);
            return (
              <tr key={r} className={V_LINES}>
                <th scope="row" className={cx(V_TD, VENUE_ROW, STICKY_COL, "pl-4 text-left font-semibold text-ink sm:pl-5")}>
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    {first.routerName}
                    {firstSize?.best?.router === r ? <Badge>Best return</Badge> : m.sizes.some((s) => s.best?.router === r) && <Badge>Best at a larger size</Badge>}
                    {buyEnabled && first.buildable && m.token.buyable && <Badge tone="grow">Buy here</Badge>}
                  </span>
                </th>
                {m.sizes.map((s) => (
                  <td key={s.sizeUsd} className={cx(V_TD, VENUE_ROW, "text-right")}>
                    <QuoteCell q={s.quotes.find((x) => x.router === r)} decimals={m.token.decimals} ticker={m.ticker} best={s.best?.router === r} />
                  </td>
                ))}
                <td className={cx(V_TD, VENUE_ROW, "text-right tabular-nums text-ink-soft")}>{fmtGasUsd(gasAt(r))}</td>
                <td className={cx(V_TD, VENUE_ROW, "pr-4 text-caption text-muted sm:pr-5")}>
                  {first.ok
                    ? first.feeNote
                    : first.reason === "Needs key"
                      ? "Set an API key to compare."
                      : first.reason === "Rate limited" || first.reason === "Router busy"
                        ? "Compare only. Asked less often to stay inside its free rate limit, so its price is shown only when fresh."
                        : "Compare only."}
                </td>
              </tr>
            );
          })}
          <tr className="text-caption text-muted">
            <th scope="row" className={cx(V_TD, SUMMARY_ROW, STICKY_COL, "pl-4 text-left text-caption font-medium sm:pl-5")}>
              <LabelTip label="Impact vs DEX price" tip="How much worse than the DEX price a buy of this size fills. 'snapshot' means a recorded on-chain quote, not live." />
            </th>
            {m.sizes.map((s) => (
              <td key={s.sizeUsd} className={cx(V_TD, SUMMARY_ROW, "text-right")}>
                {s.impactPct === null ? <span className="text-muted">{NONE}</span> : <ImpactValue impact={{ pct: s.impactPct, source: "live" }} />}
              </td>
            ))}
            <td className={cx(V_TD, SUMMARY_ROW)} />
            <td className={cx(V_TD, SUMMARY_ROW)} />
          </tr>
          <tr className="text-caption text-muted">
            <th scope="row" className={cx(V_TD, SUMMARY_ROW, STICKY_COL, "border-t border-line-soft pl-4 text-left text-caption font-medium sm:pl-5")}>
              Best vs Chainlink
            </th>
            {m.sizes.map((s) => (
              <td key={s.sizeUsd} className={cx(V_TD, SUMMARY_ROW, "border-t border-line-soft text-right")}>
                <Premium value={s.premiumPct} />
              </td>
            ))}
            <td className={cx(V_TD, SUMMARY_ROW, "border-t border-line-soft")} />
            <td className={cx(V_TD, SUMMARY_ROW, "border-t border-line-soft")} />
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function TokenFacts({ m }: { m: StockAggregate }) {
  const t = m.token;
  return (
    <Card title="About this token" tip="Pinned from SaveEZ's Robinhood asset list. Liquidity, volume and holders come from HoodScan, off-chain.">
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-3 text-small">
        <dt className="text-muted">Tier</dt>
        <dd>
          <TierBadge tier={t.tier} borrowUsable={t.borrowUsable} />
          <span className="mt-1 block text-caption text-muted">{tierTip(t.tier, t.borrowUsable)}</span>
        </dd>
        <dt className="text-muted">Contract</dt>
        <dd>
          <a href={marketToken(t.address)} target="_blank" rel="noreferrer" className="hit font-mono text-caption text-brand-ink underline decoration-brand-ink/30 underline-offset-2 hover:decoration-brand-ink">
            {shortAddress(t.address)}
          </a>{" "}
          <span className="text-muted">on {CHAIN_LABEL}</span>
        </dd>
        <dt className="text-muted">Price feed</dt>
        <dd className="text-ink">{t.feed?.verified ? "Chainlink, read on chain" : t.feed ? "Feed not confirmed for this token" : "None"}</dd>
        <dt className="text-muted">DEX price</dt>
        <dd className="figure text-ink">{fmtUsd(m.dex?.priceUsd)}</dd>
        {m.reference247 && (
          <>
            <dt className="text-muted">24/7 feed</dt>
            <dd>
              <span className="figure text-ink">{fmtUsd(m.reference247.price)}</span> <span className="text-muted">({m.reference247.freshness.label}, information only)</span>
            </dd>
          </>
        )}
        <dt className="text-muted">Shares per token</dt>
        <dd className="tabular-nums text-ink">{t.uiMultiplier ? t.uiMultiplier.toFixed(4) : NONE}</dd>
        <dt className="text-muted">Holders</dt>
        <dd className="tabular-nums text-ink">{fmtCount(m.dex?.holders)}</dd>
        <dt className="text-muted">DEX pools</dt>
        <dd className="tabular-nums text-ink">{fmtCount(m.dex?.pools)}</dd>
      </dl>
      {t.note && <p className="mt-4 text-caption text-muted">{t.note}</p>}
    </Card>
  );
}

type Refresh = { updatedAt: number; fetching: boolean; onRefresh: () => void };

function Detail({ m, buyEnabled, refresh }: { m: StockAggregate; buyEnabled: boolean; refresh: Refresh }) {
  // One primary button per view: when the buy panel is live it owns it, and "Start a SIP" goes secondary.
  const buyLive = buyEnabled && m.token.buyable;
  const held = SELL_ROUTER ? assetBySymbol(m.ticker) : undefined;
  return (
    <div className="space-y-6">
      {/* No notice above the price: the right column says when buying is off, and a notice here would shift the page. */}
      <PriceCard m={m} />

      <div className={DETAIL_GRID}>
        <div className="min-w-0 space-y-6">
          <Card
            flush
            title="Every venue on Robinhood Chain"
            tip="What each venue gives for USDG right now, best return first. SaveEZ builds buys only through KyberSwap (first) and Velora; the others are shown to compare."
            action={<LiveRefresh intervalMs={DETAIL_REFRESH_MS} what="Quotes" {...refresh} />}
          >
            <div className="mt-3">
              <VenueTable m={m} buyEnabled={buyEnabled} />
            </div>
          </Card>
          <TokenFacts m={m} />
        </div>
        <div className="min-w-0 space-y-4">
          <InvestCard m={m} primary={!buyLive} />
          {buyEnabled ? <BuyPanel ticker={m.ticker} buyEnabled={buyEnabled} buyable={m.token.buyable} /> : <BuyOffNotice />}
          {held && (
            <Link href={`/sell?asset=${held.symbol}`} className={cx(cardActionClass, "w-full")}>
              Hold {held.symbol} in {BRAND.name}? Sell it
            </Link>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <Sources lines={m.sources} />
        <p className="text-caption text-muted">
          Data sources:{" "}
          {m.providers.map((p, i) => (
            <span key={p.id}>
              {i > 0 && ", "}
              {p.name} ({p.state === "live" ? "on" : p.state === "needs-key" ? "needs key" : p.state === "error" ? "unavailable" : "off"})
            </span>
          ))}
          . Updated <span className="tabular-nums">{new Date(m.updatedAt).toLocaleTimeString()}</span>. Slippage from {m.sizesUsd[0]?.toLocaleString("en-US")} to{" "}
          {m.sizesUsd[m.sizesUsd.length - 1]?.toLocaleString("en-US")} USDG: <span className="tabular-nums">{fmtSignedPct(m.slippagePct)}</span>. Not investment advice.
        </p>
      </div>
    </div>
  );
}

export function StockDetail({ ticker }: { ticker: string }) {
  const { data, error, isLoading, refetch, isFetching, dataUpdatedAt } = useQuery({
    queryKey: ["market", ticker],
    queryFn: () => fetchMarket(ticker),
    // Re-quote like an aggregator's route panel: every 15 s, paused while the tab is hidden, the last
    // quotes kept on screen while new ones load (lib/server/aggregator/ttl.ts sets the server side).
    staleTime: 5_000,
    refetchInterval: DETAIL_REFRESH_MS,
    refetchIntervalInBackground: false,
    retry: (n, e) => n < 1 && !(e instanceof Error && "status" in e && (e as { status: number }).status === 404),
  });
  const title = data?.market.ticker ?? ticker.toUpperCase();
  // One short line in every state, the same height as the placeholder.
  const lead = data ? <span className="block truncate">{data.market.name}</span> : isLoading ? <LeadSkeleton /> : `Robinhood token on ${CHAIN_LABEL}`;
  return (
    <div className="space-y-6">
      <DetailHeader ticker={title} lead={lead} />
      {isLoading && <DetailBodySkeleton />}
      {error && (
        <div className="space-y-3">
          <Notice tone="danger">
            <span role="alert">{error instanceof Error ? error.message : "Market data failed."}</span>
          </Notice>
          <Button variant="secondary" size="sm" onClick={() => refetch()} disabled={isFetching}>
            {isFetching ? "Trying again…" : "Try again"}
          </Button>
        </div>
      )}
      {data && <Detail m={data.market} buyEnabled={data.buyEnabled} refresh={{ updatedAt: dataUpdatedAt, fetching: isFetching, onRefresh: () => void refetch() }} />}
    </div>
  );
}
