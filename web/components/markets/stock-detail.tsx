"use client";

import { useQuery } from "@tanstack/react-query";
import type { RouterId, RouterQuote, StockAggregate } from "@/lib/server/aggregator/types";
import { Badge, Button, Card, Notice, Stat, cx } from "@/components/ui";
import { fetchMarket } from "./api";
import { BuyPanel } from "./buy-panel";
import { Freshness, ImpactValue, LiquidityMeter, Premium, Sources, TierBadges } from "./bits";
import { DetailBodySkeleton, DetailHeader, LeadSkeleton, STAT_GRID, SUMMARY_ROW, VENUE_ROW } from "./detail-skeleton";
import { CHAIN_LABEL, TIER_TIP, fmtCount, fmtSignedPct, fmtSignedPctPoints, fmtTokens, fmtUsd, fmtUsdShort, marketToken } from "./format";

function shortAddress(a: string) {
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

function QuoteCell({ q, decimals, best }: { q: RouterQuote | undefined; decimals: number; best: boolean }) {
  if (!q) return <span className="text-muted">–</span>;
  if (!q.ok) return <span className="text-[12.5px] text-muted">{q.reason === "Needs key" ? "Needs key" : q.reason === "Not checked" ? "Not checked" : "No quote"}</span>;
  return (
    <span className="inline-flex flex-col items-end">
      <span className={cx("font-display tabular-nums", best ? "text-ink" : "text-ink-soft")}>{fmtUsd(q.effPrice)}</span>
      <span className="text-[11.5px] tabular-nums text-muted">{fmtTokens(q.amountOut ?? "0", decimals, 4)} tokens</span>
    </span>
  );
}

/** Every venue's quote side by side, one column per size. Prices are computed from the amounts, never from a venue's own dollar figures. */
function VenueTable({ m }: { m: StockAggregate }) {
  const routers: RouterId[] = [];
  for (const s of m.sizes) for (const q of s.quotes) if (!routers.includes(q.router)) routers.push(q.router);
  const any = (r: RouterId) => m.sizes.map((s) => s.quotes.find((q) => q.router === r)).find(Boolean)!;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-[13px]">
        <thead>
          <tr className="border-b border-line text-left text-[12px] text-muted">
            <th scope="col" className="px-4 py-2 font-semibold sm:px-5">
              Venue
            </th>
            {m.sizes.map((s) => (
              <th scope="col" key={s.sizeUsd} className="px-3 py-2 text-right font-semibold">
                <span className="tabular-nums">{s.sizeUsd.toLocaleString("en-US")}</span> USDG
              </th>
            ))}
            <th scope="col" className="px-4 py-2 font-semibold sm:px-5">
              Notes
            </th>
          </tr>
        </thead>
        <tbody>
          {routers.map((r) => {
            const first = any(r);
            return (
              <tr key={r} className={cx("border-b border-line-soft last:border-0", VENUE_ROW)}>
                <th scope="row" className="px-4 py-2 text-left font-bold text-ink sm:px-5">
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    {first.routerName}
                    {m.sizes.some((s) => s.best?.router === r) && <Badge tone="brand">Best</Badge>}
                    {first.buildable && m.token.buyable && <Badge tone="grow">Buy here</Badge>}
                  </span>
                </th>
                {m.sizes.map((s) => (
                  <td key={s.sizeUsd} className="px-3 py-2 text-right">
                    <QuoteCell q={s.quotes.find((x) => x.router === r)} decimals={m.token.decimals} best={s.best?.router === r} />
                  </td>
                ))}
                <td className="px-4 py-2 text-[12px] text-muted sm:px-5">{first.ok ? first.feeNote : first.reason === "Needs key" ? "Set an API key to compare." : "Compare only."}</td>
              </tr>
            );
          })}
          <tr className={cx("border-t border-line text-[12px] text-muted", SUMMARY_ROW)}>
            <th scope="row" className="px-4 py-2 text-left font-semibold sm:px-5">
              Impact vs DEX price
            </th>
            {m.sizes.map((s) => (
              <td key={s.sizeUsd} className="px-3 py-2 text-right">
                {s.impactPct === null ? "–" : <ImpactValue impact={{ pct: s.impactPct, source: "live" }} />}
              </td>
            ))}
            <td className="px-4 py-2 sm:px-5" />
          </tr>
          <tr className={cx("text-[12px] text-muted", SUMMARY_ROW)}>
            <th scope="row" className="px-4 py-2 text-left font-semibold sm:px-5">
              Best vs reference
            </th>
            {m.sizes.map((s) => (
              <td key={s.sizeUsd} className="px-3 py-2 text-right">
                <Premium value={s.premiumPct} />
              </td>
            ))}
            <td className="px-4 py-2 sm:px-5" />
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
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[13px]">
        <dt className="text-muted">Tier</dt>
        <dd>
          <TierBadges tier={t.tier} borrowUsable={t.borrowUsable} />
          <span className="mt-1 block text-[12px] text-muted">{TIER_TIP[t.tier]}</span>
        </dd>
        <dt className="text-muted">Contract</dt>
        <dd>
          <a href={marketToken(t.address)} target="_blank" rel="noreferrer" className="font-semibold text-ink underline decoration-dotted underline-offset-2 hover:text-brand-ink">
            {shortAddress(t.address)}
          </a>{" "}
          <span className="text-muted">on {CHAIN_LABEL}</span>
        </dd>
        <dt className="text-muted">Price feed</dt>
        <dd>{t.feed?.verified ? "Chainlink, read on chain" : t.feed ? "Feed not confirmed for this token" : "None"}</dd>
        {m.reference247 && (
          <>
            <dt className="text-muted">24/7 feed</dt>
            <dd>
              <span className="font-display tabular-nums">{fmtUsd(m.reference247.price)}</span> <span className="text-muted">({m.reference247.freshness.label}, information only)</span>
            </dd>
          </>
        )}
        <dt className="text-muted">Shares per token</dt>
        <dd className="tabular-nums">{t.uiMultiplier ? t.uiMultiplier.toFixed(4) : "–"}</dd>
        <dt className="text-muted">Holders</dt>
        <dd className="tabular-nums">{fmtCount(m.dex?.holders)}</dd>
        <dt className="text-muted">DEX pools</dt>
        <dd className="tabular-nums">{fmtCount(m.dex?.pools)}</dd>
      </dl>
      {t.note && <p className="mt-3 text-[12px] leading-relaxed text-muted">{t.note}</p>}
    </Card>
  );
}

function Detail({ m, buyEnabled }: { m: StockAggregate; buyEnabled: boolean }) {
  const ref = m.reference;
  const dex = m.dex;
  return (
    <div className="fx-enter space-y-6">
      {/* No notice above the stats: the buy panel says when buying is off, and a notice here would shift the page. */}
      <div className={STAT_GRID}>
        <Stat
          label="Best price"
          value={fmtUsd(m.bestAny?.effPrice)}
          hint={m.bestAny ? `${m.bestAny.routerName}, ${m.bestAny.sizeUsd.toLocaleString("en-US")} USDG` : "No venue quoted"}
          tip="The most tokens any venue gives for the smallest size, before gas."
        />
        <Stat label="vs reference" value={<Premium value={m.bestAny?.premiumPct} />} hint={m.venues ? `${m.venues} venues quoted` : "No quotes"} tip="Best price compared with the Chainlink price feed. Plus means you pay more." />
        <Stat label="Chainlink reference" value={fmtUsd(ref?.price)} hint={ref ? ref.freshness.label : "No reference"} tip="The token's Chainlink feed on Robinhood Chain. Stock feeds keep Friday's price while the US market is closed." />
        <Stat label="DEX price" value={fmtUsd(dex?.priceUsd)} hint={dex?.change24hPct !== null && dex?.change24hPct !== undefined ? `${fmtSignedPctPoints(dex.change24hPct)} in 24h` : dex ? "24h change not known" : "Not known"} />
        <Stat label="Impact at $1k" value={<ImpactValue impact={m.impact.at1k ?? undefined} />} hint="vs the DEX price" tip="How much worse than the DEX price a 1,000 USDG buy fills. 'snapshot' means a recorded on-chain quote, not live." />
        <Stat label="Impact at $10k" value={<ImpactValue impact={m.impact.at10k ?? undefined} />} hint="vs the DEX price" />
        <Stat label="Liquidity" value={fmtUsdShort(dex?.liquidityUsd)} hint={<LiquidityMeter liquidity={m.liquidity} />} />
        <Stat label="24h volume" value={fmtUsdShort(dex?.volume24hUsd)} hint={dex ? (dex.source === "hoodscan" ? "HoodScan" : `Snapshot ${dex.updatedAt.slice(0, 10)}`) : "Not known"} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-6">
          <Card
            flush
            title="Every venue on Robinhood Chain"
            tip="What each venue gives for USDG right now. SaveEZ builds buys only through KyberSwap (first) and Velora; the others are shown to compare."
            badge={<Freshness reference={ref} />}
          >
            <div className="mt-3">
              <VenueTable m={m} />
            </div>
          </Card>
          <TokenFacts m={m} />
        </div>
        <div className="min-w-0 space-y-4">
          <BuyPanel ticker={m.ticker} buyEnabled={buyEnabled} buyable={m.token.buyable} />
        </div>
      </div>

      <div className="space-y-2">
        <Sources lines={m.sources} />
        <p className="text-[12px] text-muted">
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
  const { data, error, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["market", ticker],
    queryFn: () => fetchMarket(ticker),
    staleTime: 30_000,
    refetchInterval: 60_000,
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
          <Notice tone="danger">{error instanceof Error ? error.message : "Market data failed."}</Notice>
          <Button variant="secondary" size="sm" onClick={() => refetch()} disabled={isFetching}>
            Try again
          </Button>
        </div>
      )}
      {data && <Detail m={data.market} buyEnabled={data.buyEnabled} />}
    </div>
  );
}
