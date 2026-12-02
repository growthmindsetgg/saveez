"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Badge, Card, Empty, KpiTile, Notice, PageHeader, PillTabs, Skeleton, TestDataBadge, cx } from "@/components/ui";
import { buttonClass } from "@/components/styles";
import { useViewer } from "@/components/providers";
import type { BoardRow, BoardScope, PointsMeta, Track, WeekSummary } from "@/lib/points/api-types";
import { NEEDS_DATABASE, NOT_STARTED, POINTS_DISCLAIMER, TESTNET_POINTS_NOTE } from "@/lib/points/copy";
import {
  AGENT_TRACK_SHARE,
  BORROW_THEN_REPAY_WINDOW,
  BUY_THEN_SELL_WINDOW,
  CATEGORIES,
  CATEGORY_RULES,
  CONSISTENCY_MAX_DAYS,
  CONSISTENCY_PER_DAY,
  DOLLAR_CAP_PER_WEEK,
  LEADERBOARD_MIN_POINTS,
  MAX_ACTIONS_PER_CATEGORY,
  MIN_USDG,
  STREAK_MAX_EPOCHS,
  STREAK_PER_EPOCH,
  WEEKLY_CAP,
} from "@/lib/points/rules";
import { shortAddr } from "@/lib/format";
import { CASH } from "@/lib/network";
import { usePointsBoard, usePointsMeta, useWalletPoints } from "./use-points";

/**
 * /points: this week, history, and the People and Agents leaderboards. Everything comes from the public
 * points API; every rule number comes from lib/points/rules.ts (the same file the scorer uses), so the page
 * can never describe rules the job does not run. Calm on purpose (DIRECTION-V3 section 9): no confetti, no
 * animated numbers. Points are a record of what someone did: no cash value, not a token.
 */

const DAY_FMT = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });
const LONG_FMT = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
const num = (n: number) => n.toLocaleString("en-US");

/** "7 Dec to 13 Dec" for a week that ends at the next Monday 00:00 UTC. */
function weekLabel(startsAt: string, endsAt: string) {
  if (!startsAt || !endsAt) return "";
  return `${DAY_FMT.format(new Date(startsAt))} to ${DAY_FMT.format(new Date(Date.parse(endsAt) - 1000))}`;
}

function useNowMs() {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function daysLeft(endsAt: string, now: number) {
  if (!now) return null;
  const d = Math.ceil((Date.parse(endsAt) - now) / 86_400_000);
  return d <= 0 ? "Ends today" : d === 1 ? "1 day left" : `${d} days left`;
}

function CopyAddress({ address }: { address: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label={`Copy address ${shortAddr(address)}`}
      className="hit text-caption text-brand-ink underline decoration-brand-ink/30 underline-offset-2 hover:decoration-brand-ink"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(address);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          // Clipboard blocked: nothing to do, the short address is still readable.
        }
      }}
    >
      {done ? "Copied" : "Copy"}
    </button>
  );
}

function Breakdown({ week }: { week: WeekSummary }) {
  const b = week.breakdown;
  if (!b) return null;
  const rows = CATEGORIES.filter((c) => b.categories[c]).map((c) => ({ key: c, label: CATEGORY_RULES[c].label, count: b.categories[c]!.count, points: b.categories[c]!.points }));
  return (
    <ul className="divide-y divide-line-soft text-small">
      {rows.map((r) => (
        <li key={r.key} className="flex items-center justify-between gap-3 py-2.5">
          <span className="min-w-0 text-ink">
            {r.label} <span className="text-muted">x {r.count}</span>
          </span>
          <span className="figure text-ink">{num(r.points)}</span>
        </li>
      ))}
      {b.consistency.points > 0 && (
        <li className="flex items-center justify-between gap-3 py-2.5">
          <span className="text-ink">
            Active days <span className="text-muted">x {b.consistency.days}</span>
          </span>
          <span className="figure text-ink">{num(b.consistency.points)}</span>
        </li>
      )}
      {b.streak.points > 0 && (
        <li className="flex items-center justify-between gap-3 py-2.5">
          <span className="text-ink">
            Plan streak <span className="text-muted">x {b.streak.prior + 1} {b.streak.prior === 0 ? "week" : "weeks"}</span>
          </span>
          <span className="figure text-ink">{num(b.streak.points)}</span>
        </li>
      )}
      <li className="flex items-center justify-between gap-3 py-2.5 font-semibold">
        <span className="text-ink">Total{b.capped ? ` (capped at ${num(WEEKLY_CAP)})` : ""}</span>
        <span className="figure text-ink">{num(week.points)}</span>
      </li>
    </ul>
  );
}

/** What the wallet request is doing. A zero is only ever shown for `ready`. */
type WalletState = "none" | "loading" | "error" | "ready";

function ThisWeek({ meta, week, now, state }: { meta: PointsMeta; week: WeekSummary | null; now: number; state: WalletState }) {
  const connected = state !== "none";
  const cur = meta.currentEpoch;
  if (!cur) return null;
  const left = daysLeft(cur.endsAt, now);
  return (
    <section aria-label="This week" className="grid items-start gap-4 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
      <KpiTile
        material="vault"
        label="This week"
        value={state === "none" ? "Connect a wallet" : state === "loading" ? "Loading" : state === "error" ? "Not available" : `${num(week?.points ?? 0)} points`}
        sub={
          <span className="block">
            <span className="block">{weekLabel(cur.startsAt, cur.endsAt)}, UTC</span>
            <span className="mt-1 block">Updated daily{left ? `. ${left}.` : "."}</span>
            {week && state === "ready" && (
              <span className="mt-2 block">
                <Badge tone="warn" dot>
                  Provisional until Monday
                </Badge>
              </span>
            )}
          </span>
        }
      />
      <Card title="What counted this week" badge={meta.network.testnet ? <TestDataBadge>Test points</TestDataBadge> : undefined}>
        {state === "loading" ? (
          <Skeleton className="h-24 w-full" label="Loading your points" />
        ) : state === "error" ? (
          <Empty align="start" title="Your points are not available right now">
            We could not read them. Try again in a moment. This is not a zero.
          </Empty>
        ) : !connected ? (
          <Empty align="start" title="See your own points">
            Connect your wallet to see what you did this week. The leaderboards below are public.
          </Empty>
        ) : !week ? (
          <Empty align="start" title="Nothing counted yet">
            Points start counting when you do something on SaveEZ, like a buy, a payday share or a gift. The week closes on {LONG_FMT.format(new Date(cur.endsAt))} at 00:00 UTC.
          </Empty>
        ) : (
          <Breakdown week={week} />
        )}
        <p className="mt-3 text-caption text-muted">
          Each kind of action counts up to {MAX_ACTIONS_PER_CATEGORY} times a week. The amount part adds at most {DOLLAR_CAP_PER_WEEK} a week, and {num(WEEKLY_CAP)} is the most anyone can reach.
        </p>
      </Card>
    </section>
  );
}

function History({ weeks, last, state, hidden }: { weeks: WeekSummary[]; last: WeekSummary | null; state: WalletState; hidden: boolean }) {
  const list = weeks;
  return (
    <Card title="Your weeks" flush>
      {state === "loading" ? (
        <div className="px-4 pb-5 sm:px-5">
          <Skeleton className="h-24 w-full" label="Loading your weeks" />
        </div>
      ) : state === "error" ? (
        <Empty title="Your weeks are not available right now">Try again in a moment.</Empty>
      ) : list.length === 0 ? (
        <Empty title="No finished weeks yet">Your first closed week shows up here on Monday.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="dtable min-w-[420px]">
            <caption className="sr-only">Your points for each finished week</caption>
            <thead>
              <tr>
                <th scope="col">Week</th>
                <th scope="col">Track</th>
                <th scope="col" className="r">
                  Rank
                </th>
                <th scope="col" className="r">
                  Points
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((w) => (
                <tr key={w.epoch}>
                  <td>
                    {weekLabel(w.startsAt, w.endsAt) || `Week ${w.epoch + 1}`}
                    {w.provisional && (
                      <span className="ml-2">
                        <Badge tone="warn">Provisional</Badge>
                      </span>
                    )}
                  </td>
                  <td className="text-muted">{w.track === "agent" ? "Agent" : "Person"}</td>
                  <td className="r text-muted">{w.rank ?? (w.flagged ? "Hidden" : w.listed === false ? "Not listed" : "-")}</td>
                  <td className="r figure text-ink">{num(w.points)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {state === "ready" && last && <p className="px-4 pb-4 text-caption text-muted sm:px-5">Last week: {num(last.points)} points.</p>}
      {state === "ready" && hidden && <p className="px-4 pb-4 text-caption text-muted sm:px-5">A reviewer hid some of your weeks from the leaderboards. Hidden weeks are not in the all-time total.</p>}
    </Card>
  );
}

function BoardTable({ rows, you, me, scope }: { rows: BoardRow[]; you: BoardRow | null; me: string | undefined; scope: BoardScope }) {
  const isMe = (w: string) => !!me && w.toLowerCase() === me.toLowerCase();
  const line = (r: BoardRow, pinned = false) => (
    <tr key={`${pinned ? "you-" : ""}${r.wallet}`} className={cx(isMe(r.wallet) && "bg-sunken")}>
      <td className="figure">{r.rank}</td>
      <td>
        <span className="inline-flex flex-wrap items-center gap-2">
          <span className="font-mono text-small text-ink">{shortAddr(r.wallet)}</span>
          <CopyAddress address={r.wallet} />
          {isMe(r.wallet) && <Badge tone="info">You</Badge>}
        </span>
      </td>
      {scope === "all" && <td className="r text-muted">{r.weeks ?? ""}</td>}
      <td className="r figure text-ink">{num(r.points)}</td>
    </tr>
  );
  return (
    <div className="overflow-x-auto">
      <table className="dtable min-w-[360px]">
        <caption className="sr-only">Leaderboard</caption>
        <thead>
          <tr>
            <th scope="col">Rank</th>
            <th scope="col">Wallet</th>
            {scope === "all" && (
              <th scope="col" className="r">
                Weeks
              </th>
            )}
            <th scope="col" className="r">
              Points
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => line(r))}
          {you && !rows.some((r) => r.wallet === you.wallet) && line(you, true)}
        </tbody>
      </table>
    </div>
  );
}

const SCOPES: { value: BoardScope; label: string }[] = [
  { value: "last", label: "Last week" },
  { value: "current", label: "This week" },
  { value: "all", label: "All time" },
];

function Leaderboards({ meta, address }: { meta: PointsMeta; address: string | undefined }) {
  const [track, setTrack] = useState<Track>("person");
  const [scope, setScope] = useState<BoardScope>("last");
  const board = usePointsBoard(track, scope, address, true);
  const data = board.data;
  return (
    <Card
      title="Leaderboard"
      badge={meta.network.testnet ? <TestDataBadge>Test points</TestDataBadge> : undefined}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <PillTabs<Track> ariaLabel="Track" value={track} onChange={setTrack} options={[{ value: "person", label: "People" }, { value: "agent", label: "Agents" }]} />
        </div>
      }
      flush
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3 sm:px-5">
        <PillTabs<BoardScope> ariaLabel="Period" value={scope} onChange={setScope} options={SCOPES} tone="quiet" />
        {data && data.epoch !== null && <span className="text-caption text-muted">{data.provisional ? "Provisional, updated daily" : "Final"}</span>}
      </div>
      {board.isPending ? (
        <div className="space-y-2 px-4 pb-5 sm:px-5">
          <Skeleton className="h-9 w-full" label="Loading the leaderboard" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : board.isError || !data ? (
        <Empty title="The leaderboard is not available right now">Try again in a moment.</Empty>
      ) : data.rows.length === 0 && !data.you ? (
        <Empty title="Nobody is listed yet">
          {track === "agent"
            ? "Agents appear here when most of a wallet's actions were prepared by the agent API."
            : `Wallets appear here once they reach ${LEADERBOARD_MIN_POINTS} points in a week.`}
        </Empty>
      ) : (
        <BoardTable rows={data.rows} you={data.you} me={address} scope={scope} />
      )}
      <p className="px-4 pb-4 pt-3 text-caption text-muted sm:px-5">
        Public data: shortened wallet addresses only. A wallet is listed from {LEADERBOARD_MIN_POINTS} points a week. The track shows how a wallet used SaveEZ (an agent prepared at least {Math.round(AGENT_TRACK_SHARE * 100)}% of its actions, or not). It never changes points.
      </p>
    </Card>
  );
}

function Rules() {
  const dollar = (w: number | null) => (w === null ? "None" : w === 100 ? "Full" : "Half");
  return (
    <Card title="How points work" flush>
      <div className="overflow-x-auto">
        <table className="dtable min-w-[420px]">
          <caption className="sr-only">What counts and how many points each action is worth</caption>
          <thead>
            <tr>
              <th scope="col">What you did</th>
              <th scope="col" className="r">
                Base
              </th>
              <th scope="col" className="r">
                Amount part
              </th>
            </tr>
          </thead>
          <tbody>
            {CATEGORIES.map((c) => (
              <tr key={c}>
                <td>
                  <span className="block text-ink">{CATEGORY_RULES[c].label}</span>
                  <span className="block text-caption text-muted">{CATEGORY_RULES[c].what}</span>
                </td>
                <td className="r figure">{CATEGORY_RULES[c].base}</td>
                <td className="r text-muted">{dollar(CATEGORY_RULES[c].dollarWeight)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="list-disc space-y-1.5 px-9 pb-5 pt-4 text-small text-muted sm:px-10">
        <li>
          Only actions that moved real money count, and only from {Number(MIN_USDG) / 1e6} {CASH.symbol} of money actually moved. Setting up or changing a plan, and moving stock around without any cash, earn nothing.
        </li>
        <li>
          Each kind of action counts up to {MAX_ACTIONS_PER_CATEGORY} times a week. The same asset counts once a day. The amount parts add at most {DOLLAR_CAP_PER_WEEK} a week.
        </li>
        <li>
          Bonus: {CONSISTENCY_PER_DAY} points for each UTC day with a counted action (up to {CONSISTENCY_MAX_DAYS} days), and {STREAK_PER_EPOCH} points for each week in a row with a recurring buy (up to {STREAK_PER_EPOCH * STREAK_MAX_EPOCHS}). The most one wallet can have in a week is {num(WEEKLY_CAP)}.
        </li>
        <li>
          Selling is a normal action and is never held back. It does not count when you sold the same asset within {BUY_THEN_SELL_WINDOW / 3600} hours of buying it. Loops net out: a loan repaid the same week counts once, a repayment of a loan taken in the last {BORROW_THEN_REPAY_WINDOW / 3600} hours counts for nothing, and cash taken back out of earning the same week does not count. A gift counts only once it is opened.
        </li>
        <li>Moves that only shuffle your own money do not count: gifts to yourself or that were taken back, paying yourself, withdrawals, collateral moves, plan changes and cancelled orders.</li>
        <li>Weeks run from Monday 00:00 UTC to the next Monday 00:00 UTC. Points are worked out from SaveEZ contract events on the chain, so anyone can check them.</li>
      </ul>
      <p className="px-4 pb-4 text-caption text-muted sm:px-5">
        This is separate from XP, which is your level from what you hold and run right now. <Link className="font-medium text-brand-ink underline decoration-brand-ink/30 underline-offset-2 hover:decoration-brand-ink" href="/xp">How XP works</Link>.
      </p>
    </Card>
  );
}

function Frame({ meta, children }: { meta?: PointsMeta; children: ReactNode }) {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Points"
        lead="A record of what you did on SaveEZ, week by week."
        aside={meta?.network.testnet ? <TestDataBadge>Test points</TestDataBadge> : undefined}
      />
      <Notice tone="info">{POINTS_DISCLAIMER}</Notice>
      {meta?.network.testnet && <Notice tone="warn">{TESTNET_POINTS_NOTE}</Notice>}
      {children}
    </div>
  );
}

export function PointsView() {
  const viewer = useViewer();
  const address = viewer.address;
  const metaQ = usePointsMeta();
  const meta = metaQ.data;
  const wallet = useWalletPoints(meta?.configured && meta.started ? address : undefined);
  const now = useNowMs();

  if (metaQ.isPending) {
    return (
      <Frame>
        <Skeleton className="h-40 w-full" label="Loading points" />
      </Frame>
    );
  }
  if (metaQ.isError || !meta) {
    return (
      <Frame>
        <Card>
          <Empty title="Points are not available right now">Try again in a moment.</Empty>
        </Card>
        <Rules />
      </Frame>
    );
  }
  if (!meta.configured) {
    return (
      <Frame meta={meta}>
        <Card>
          <Empty title="Points need the account database">{NEEDS_DATABASE}</Empty>
        </Card>
        <Rules />
      </Frame>
    );
  }
  if (!meta.started) {
    const first = meta.firstEpochStartsAt ? `${LONG_FMT.format(new Date(meta.firstEpochStartsAt))} at 00:00 UTC` : null;
    return (
      <Frame meta={meta}>
        <Card>
          <Empty title="Points have not started yet" action={<Link href="/invest" className={buttonClass("secondary", "md")}>Go to Invest</Link>}>
            {NOT_STARTED(first)}
          </Empty>
        </Card>
        <Rules />
      </Frame>
    );
  }
  const w = wallet.data;
  const state: WalletState = !address ? "none" : w ? "ready" : wallet.isError ? "error" : "loading";
  return (
    <Frame meta={meta}>
      <ThisWeek meta={meta} week={w?.thisWeek ?? null} now={now} state={state} />
      {address && <History weeks={w?.history ?? []} last={w?.lastWeek ?? null} state={state} hidden={!!w?.allTime.excludesFlagged} />}
      <Leaderboards meta={meta} address={address} />
      <Rules />
    </Frame>
  );
}
