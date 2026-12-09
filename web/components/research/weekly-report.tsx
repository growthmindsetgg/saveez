"use client";

import Link from "next/link";
import { Badge, Card, Notice, PageHeader, Skeleton, SplitBar, cx, splitColor } from "@/components/ui";
import type { ExampleSplit, Fact, Scorecard, WeeklyAssetSection, WeeklyReport } from "@/lib/research/types";
import { BRIER_TIP, VIEW_LABEL, showableBrier } from "@/lib/research/types";
import { UNIVERSE, universeAsset } from "@/lib/research/universe";
import { BRAND } from "@/lib/brand";
import {
  AsOf,
  BetaBanner,
  CitedFacts,
  ConvictionMeter,
  Disclaimer,
  LevelsRow,
  LoadError,
  ReasonList,
  ReportSection,
  ResearchAssetIcon,
  ResearchTabs,
  SampleBanner,
  ViewBadge,
  ViewChip,
  assetName,
  fmtDate,
  fmtPct,
  fmtUsd,
  useWeekly,
} from "./bits";

const REFUSAL: Record<string, string> = {
  "sign-in": "Sign in with your wallet to open this week's report.",
  "payment-required": "This week's report needs a plan or a single Monday purchase. See Plans.",
  "rate-limited": "Too many requests in a short time. Try again in a minute.",
};

/**
 * Every fact in the report, so ideas and market text can cite asset facts too. Ideas cite
 * "assetId:factId" (for example "SPY:px.1d.last" or "SPY:macro.dgs10"), so each asset's facts
 * and the market facts are also listed under that qualified id.
 */
export function allFacts(r: WeeklyReport): Fact[] {
  // Asset and market news are both numbered news.0, news.1, ... and CitedFacts keeps the last fact
  // with an id: a qualified id ("SPY:news.1") means the section's own fact, and a plain id (market
  // text) means the market fact, so each one is listed last where it must win.
  const qualified = r.assets.flatMap((a) => [...r.market.facts, ...a.facts].map((f) => ({ ...f, id: `${a.assetId}:${f.id}` })));
  return [...r.assets.flatMap((a) => a.facts), ...r.market.facts, ...qualified];
}

function AssetCard({ assetId, s, at }: { assetId: string; s?: WeeklyAssetSection; at: string }) {
  const u = universeAsset(assetId)!;
  const href = `/research/${assetId}`;
  const ok = s && s.status === "ok";
  return (
    // Flat link card (docs/DESIGN.md): hairline, no shadow, a quiet hover. The whole card is the link.
    <article className="relative flex h-full min-w-0 flex-col rounded-lg border border-line bg-surface p-4 transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus hover:bg-hover">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <ResearchAssetIcon assetId={assetId} size={32} />
          <div className="min-w-0">
            <h3 className="truncate text-subhead font-semibold text-ink" title={u.name}>
              {/* The link covers the whole card; controls inside sit above it. */}
              <Link href={href} className="after:absolute after:inset-0 after:rounded-lg after:content-[''] focus-visible:outline-none">
                {u.name}
              </Link>
            </h3>
            <p className="truncate text-caption text-muted" title={`${u.underlying} · ${u.sector}`}>
              {u.underlying} · {u.sector}
            </p>
          </div>
        </div>
        {ok && (
          <div className="relative z-10 flex shrink-0 flex-col items-end gap-1">
            <ViewBadge view={s.view.view} />
            <ConvictionMeter conviction={s.view.conviction} />
          </div>
        )}
      </div>
      {!ok ? (
        <p className="mt-3 text-small text-muted">No reading this week. Nothing is filled in to cover the gap.</p>
      ) : (
        <>
          <p className="mt-3 line-clamp-3 text-small text-ink-soft">{s.view.reasons[0]?.text ?? "No reason given."}</p>
          <div className="relative z-10 mt-3 min-h-5">
            {s.view.levels ? <LevelsRow levels={s.view.levels} compact at={at} /> : <p className="text-caption text-muted">No levels this week: not enough price data.</p>}
          </div>
          <div aria-hidden className="flex-1" />
          {/* AI-written and Data are marked once on the section heading, not on every card. */}
          <div className="relative z-10 mt-3 flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-line-soft pt-3">
            <span aria-hidden className="ml-auto text-caption font-semibold text-brand-ink">
              Read the full view
            </span>
          </div>
        </>
      )}
    </article>
  );
}

function Split({ split }: { split: ExampleSplit }) {
  const n = split.slices.length;
  return (
    // Inner panel inside a card: sunken ground, no outline (docs/DESIGN.md section 1).
    <div className="min-w-0 rounded-md bg-sunken p-4">
      <h4 className="mb-2 text-small font-semibold text-ink">{split.profile === "cautious" ? "Cautious example" : "Growth-minded example"}</h4>
      <SplitBar parts={split.slices.map((x, i) => ({ key: x.assetId, value: x.share, color: splitColor(i, n), label: assetName(x.assetId) }))} height={8} />
      <ul className="mt-3 space-y-1.5">
        {split.slices.map((x, i) => (
          <li key={x.assetId} className="flex items-center justify-between gap-3 text-small">
            <span className="flex min-w-0 items-center gap-2">
              <i aria-hidden className="h-2 w-2 shrink-0 rounded-xs" style={{ background: splitColor(i, n) }} />
              <span className="truncate">{assetName(x.assetId)}</span>
            </span>
            <span className="shrink-0 tabular-nums text-ink-soft">{Math.round(x.share * 100)}%</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-caption text-muted">{split.why.text}</p>
    </div>
  );
}

const RESULT: Record<Scorecard["rows"][number]["result"], { label: string; tone: "grow" | "danger" | "warn" | "neutral" }> = {
  right: { label: "Right", tone: "grow" },
  wrong: { label: "Wrong", tone: "danger" },
  mixed: { label: "Mixed", tone: "warn" },
  "no-data": { label: "No data", tone: "neutral" },
};

export function Calibration({ rows }: { rows: Scorecard["calibration"] }) {
  if (rows.length === 0) return <p className="text-small text-muted">No scored calls yet.</p>;
  return (
    <ul className="grid gap-3 sm:grid-cols-3">
      {rows.map((c) => {
        const share = c.calls > 0 ? c.right / c.calls : 0;
        return (
          <li key={c.conviction} className="rounded-md bg-sunken px-3.5 py-3">
            <div className="flex items-center justify-between gap-2 text-small">
              <span className="font-medium capitalize">{c.conviction} conviction</span>
              <span className="tabular-nums">{c.calls > 0 ? `${Math.round(share * 100)}%` : "-"}</span>
            </div>
            <div className="mt-2 h-1.5 rounded-xs bg-press" role="meter" aria-label={`${c.conviction} conviction calls that came true`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}>
              <span className="block h-full rounded-xs bg-ink-soft" style={{ width: `${Math.max(2, share * 100)}%` }} />
            </div>
            <p className="mt-1.5 text-caption text-muted">
              {c.right} of {c.calls} calls came true
            </p>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * "Brier score (lower is better)" with its call count and a short tip. Renders nothing unless the
 * figure is complete and rests on at least BRIER_MIN_CALLS scored calls (older reports have none).
 */
export function BrierLine({ figure, scope }: { figure: unknown; scope: string }) {
  if (!showableBrier(figure)) return null;
  return (
    <div className="mt-4 rounded-md bg-sunken px-3.5 py-3">
      <div className="flex items-center justify-between gap-2 text-small">
        <span className="font-medium">Brier score (lower is better)</span>
        <span className="tabular-nums">{figure.score.toFixed(2)}</span>
      </div>
      <p className="mt-1.5 text-caption text-muted">
        {scope}, {figure.calls} scored weekly calls.
      </p>
      <p className="mt-1 text-caption text-muted">{BRIER_TIP}</p>
    </div>
  );
}

export function ScorecardTable({ card, only }: { card: Scorecard; only?: string }) {
  const rows = only ? card.rows.filter((r) => r.assetId === only) : card.rows;
  if (rows.length === 0) return <p className="text-small text-muted">No call to score for this week.</p>;
  return (
    <div className="-mx-4 overflow-x-auto border-t border-line-soft sm:-mx-6">
      <table className="dtable min-w-[40rem]">
        <caption className="sr-only">Views from the week of {fmtDate(card.weekOf)} and what happened</caption>
        <thead>
          <tr>
            <th scope="col">Asset</th>
            <th scope="col">View</th>
            <th scope="col" className="r">
              Price then
            </th>
            <th scope="col" className="r">
              After
            </th>
            <th scope="col">Result</th>
            <th scope="col">Why</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.assetId}>
              <td className="whitespace-nowrap font-medium">{assetName(r.assetId)}</td>
              <td>
                <ViewChip view={r.view} conviction={r.conviction} />
              </td>
              <td className="r">{fmtUsd(r.priceAtCall)}</td>
              <td className={cx("r", r.change === null ? "text-muted" : r.change >= 0 ? "text-grow" : "text-danger")}>
                {r.priceAfter === null ? "-" : fmtUsd(r.priceAfter)}
                {r.change !== null && <span className="block text-caption">{fmtPct(r.change, true)}</span>}
              </td>
              <td>
                <span className="inline-flex flex-wrap items-center gap-1">
                  <Badge tone={RESULT[r.result].tone}>{RESULT[r.result].label}</Badge>
                  {r.invalidated && <Badge tone="danger">Invalidated</Badge>}
                </span>
              </td>
              <td className="min-w-[14rem] text-caption text-ink-soft">{r.why}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Report({ r, sample }: { r: WeeklyReport; sample: boolean }) {
  const facts = allFacts(r);
  const by = new Map(r.assets.map((a) => [a.assetId, a]));
  // A run that finished no reading has nothing to show: one plain line instead of empty cards.
  if (!r.assets.some((a) => a.status === "ok"))
    return (
      <Notice tone="warn">
        The report for the week of {fmtDate(r.weekOf)} could not be completed, so there are no views or ideas for that week. A new report is
        prepared every Monday.
      </Notice>
    );
  return (
    <>
      {!r.review.approved && (
        <Notice tone="warn">
          <Badge tone="warn">Not published</Badge> This report is waiting for review. Only reviewers can see it until it is approved.
        </Notice>
      )}

      <ReportSection
        id="wr-market"
        title="Market conditions"
        ai
        // The sample banner at the top already says it is an example, so the sample shows no extra line here.
        meta={
          sample ? undefined : (
            <>
              Week of {fmtDate(r.weekOf)} · <AsOf at={r.generatedAt} label="Written" />
            </>
          )
        }
      >
        <Card>
          <p className="text-subhead font-normal text-ink">{r.market.summary}</p>
          {r.market.developments.length > 0 && (
            <div className="mt-5 border-t border-line pt-4">
              <ReasonList items={r.market.developments} facts={facts} />
            </div>
          )}
        </Card>
      </ReportSection>

      <ReportSection
        id="wr-assets"
        title="The assets"
        ai
        data
        tip="Research covers assets with a lending market only. It is done on the real stock or fund each Robinhood token tracks, next to the token's own on-chain price."
      >
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {UNIVERSE.map((u) => (
            <li key={u.assetId} className="min-w-0">
              <AssetCard assetId={u.assetId} s={by.get(u.assetId)} at={r.generatedAt} />
            </li>
          ))}
        </ul>
      </ReportSection>

      <ReportSection
        id="wr-ideas"
        title="This week's ideas"
        ai
        tip="General allocation ideas for every reader of this report, ranked across the researched assets. Not an order or a recommendation for any one person."
      >
        <Card>
          {r.ideas.ranked.length === 0 ? (
            <p className="text-small text-muted">No ideas this week.</p>
          ) : (
            <ol className="divide-y divide-line-soft">
              {[...r.ideas.ranked]
                .sort((a, b) => a.rank - b.rank)
                .map((idea) => (
                  <li key={`${idea.rank}-${idea.assetId}`} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="w-6 shrink-0 text-small font-semibold tabular-nums text-muted">
                        <span className="sr-only">Rank </span>
                        {idea.rank}
                      </span>
                      <ResearchAssetIcon assetId={idea.assetId} size={20} />
                      <Link href={`/research/${idea.assetId}`} className="text-subhead font-semibold text-ink underline decoration-line underline-offset-2 hover:decoration-ink">
                        {VIEW_LABEL[idea.view]} {assetName(idea.assetId)}
                      </Link>
                      <ViewBadge view={idea.view} />
                    </div>
                    <div className="mt-2 grid gap-2 sm:pl-[34px]">
                      {idea.reasons.map((x, i) => (
                        <div key={i}>
                          <p className="text-body text-ink">{x.text}</p>
                          <CitedFacts ids={x.factIds} facts={facts} />
                        </div>
                      ))}
                      <div>
                        <p className="text-body text-ink-soft">
                          <span className="text-muted">Depends on: </span>
                          {idea.dependsOn.text}
                        </p>
                        <CitedFacts ids={idea.dependsOn.factIds} facts={facts} />
                      </div>
                      <div>
                        <p className="text-body text-ink-soft">
                          <span className="text-muted">Main risk: </span>
                          {idea.mainRisk.text}
                        </p>
                        <CitedFacts ids={idea.mainRisk.factIds} facts={facts} />
                      </div>
                    </div>
                  </li>
                ))}
            </ol>
          )}
          {r.ideas.exampleSplits.length > 0 && (
            <div className="mt-6 border-t border-line pt-5">
              <h3 className="text-subhead font-semibold text-ink">Example splits</h3>
              <p className="mb-3 mt-1 text-small text-muted">
                General examples of how a cautious and a growth-minded investor might spread money across these assets. Not an order for anyone.
              </p>
              <div className="grid gap-3 md:grid-cols-2">
                {r.ideas.exampleSplits.map((s) => (
                  <Split key={s.profile} split={s} />
                ))}
              </div>
            </div>
          )}
        </Card>
      </ReportSection>

      {/* Reports approved before this section existed have no list: the section is left out. */}
      {r.wrongAbout && r.wrongAbout.length > 0 && (
        <ReportSection
          id="wr-wrong"
          title="What could we be wrong about?"
          ai
          tip="The things most likely to make this week's views wrong, written after the views were final. Each one cites its facts and names the assets it affects."
        >
          <Card>
            <ol className="divide-y divide-line-soft">
              {r.wrongAbout.map((w, i) => (
                <li key={i} className="flex items-start gap-2.5 py-3 first:pt-0 last:pb-0">
                  <span aria-hidden className="w-6 shrink-0 pt-px text-small font-semibold tabular-nums text-muted">
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-body text-ink">{w.text}</p>
                    {/* One row under the sentence: the assets it affects, then the sources toggle. The opened list drops to its own full-width line. */}
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 text-caption text-muted [&>details]:mt-0 [&>details[open]]:basis-full">
                      {w.assetIds.length > 0 && (
                        <span className="inline-flex flex-wrap items-center gap-x-2">
                          <span>Affects</span>
                          {w.assetIds.map((id) => (
                            <Link key={id} href={`/research/${id}`} className="inline-flex min-h-11 items-center gap-1 text-ink-soft hover:text-ink hover:underline sm:min-h-8">
                              <ResearchAssetIcon assetId={id} size={16} />
                              {assetName(id)}
                            </Link>
                          ))}
                        </span>
                      )}
                      <CitedFacts ids={w.factIds} facts={facts} />
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </Card>
        </ReportSection>
      )}

      <ReportSection
        id="wr-scorecard"
        title="Last week's scorecard"
        data
        tip="Every view from last week's report and what happened, worked out in code. Wrong calls stay visible."
        meta={r.scorecard && !sample ? <>Views from the week of {fmtDate(r.scorecard.weekOf)}</> : undefined}
      >
        <Card>
          {r.scorecard ? (
            <>
              <ScorecardTable card={r.scorecard} />
              <div className="mt-6 border-t border-line pt-5">
                <h3 className="mb-1 text-subhead font-semibold text-ink">Calibration so far</h3>
                <p className="mb-3 text-small text-muted">How often calls at each conviction level came true. Higher conviction should come true more often.</p>
                <Calibration rows={r.scorecard.calibration} />
                <BrierLine figure={r.scorecard.brier} scope="Bull, base and bear probabilities of recent reports, all assets" />
              </div>
            </>
          ) : (
            <p className="text-small text-muted">No scorecard yet: this is the first report.</p>
          )}
        </Card>
      </ReportSection>

    </>
  );
}

export function WeeklyReportPage() {
  const w = useWeekly();
  const ready = w.status === "ready";
  const r = ready ? w.data.report : null;
  const access = ready ? w.data.access : null;
  return (
    <>
      <PageHeader
        title="Research"
        lead={`The Monday report on the most traded stocks and ETFs on ${BRAND.name}. Open one for its chart read and scenarios.`}
        aside={r && r.kind !== "sample" ? <Badge tone="neutral">Week of {fmtDate(r.weekOf)}</Badge> : undefined}
      />
      <ResearchTabs />
      {/* The sample shows one banner only: the sample one. */}
      <BetaBanner show={r ? r.beta && r.kind !== "sample" : w.status !== "loading"} />
      {w.status === "error" && <LoadError error={w.error} />}
      <SampleBanner show={r?.kind === "sample"} what="report" why={ready && w.from === "sample" ? w.why : undefined} />

      {w.status === "loading" ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-44 rounded-lg" label={i === 0 ? "Loading the weekly report…" : undefined} />
          ))}
        </div>
      ) : access && !access.allowed ? (
        <Notice>{REFUSAL[access.reason] ?? "This report is not available right now."}</Notice>
      ) : r ? (
        <Report r={r} sample={r.kind === "sample"} />
      ) : null}

      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <Disclaimer className="min-w-0 flex-1" />
        {/* One quiet way in for the people who approve reports. The review page only works for reviewer wallets. */}
        <Link href="/research/review" className="inline-flex min-h-11 items-center text-caption text-faint underline-offset-2 hover:text-ink hover:underline sm:min-h-0">
          Reviewers
        </Link>
      </div>
    </>
  );
}
