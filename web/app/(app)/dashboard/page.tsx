"use client";

import { cardActionClass, cardGhostClass } from "@/components/styles";
import { PrivatePaySetup, PrivatePayWaiting } from "@/components/private-collect";
import { GiftWaitingCard } from "@/components/gifts/gift-waiting";
import { useGameInput } from "@/components/app/progress-card";
import { AchievementToasts } from "@/components/fx/game-ui";
import { RewardsRow } from "@/components/rewards/rewards-row";
import { CompareBars } from "@/components/charts/compare-bars";
import { DotGrid, dotScaleNote } from "@/components/charts/dot-grid";
import { Donut, DonutLegend, rampColor, foldParts, type DonutPart } from "@/components/charts/donut";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ConnectButton } from "@/components/wallet/connect-button";
import { PortfolioReadNotice } from "@/components/portfolio-read-notice";
import { useBorrowBasket } from "@/lib/useBorrowBasket";
import { useViewer } from "@/components/providers";
import {
  AddressLink,
  AssetIcon,
  AssetStack,
  Badge,
  Button,
  Card,
  DeltaPill,
  Empty,
  Field,
  HealthMeter,
  InfoTip,
  KpiTile,
  LabelTip,
  Money,
  PageHeader,
  Row,
  Skeleton,
  SplitBar,
  buttonClass,
  cx,
  splitColor,
} from "@/components/ui";
import { BRAND } from "@/lib/brand";
import { apyPpm, summarize } from "@/lib/basket";
import { BORROW_FEE_BPS, CASH, SELL_ROUTER, assetByToken, type Asset } from "@/lib/contracts";
import { NETWORK_NAME } from "@/lib/network";
import { TestnetFaucet } from "@/components/app/testnet-faucet";
import { fmtAsset, fmtHealth, fmtPct, fmtPrice, fmtUsdc, intervalLabel, until } from "@/lib/format";
import { scheduleName } from "@/lib/payroll-checks";
import { nextBuyTime } from "@/lib/plan-status";
import { saveUsername, useAccountState, useAttendance, useLastDays, useNames } from "@/lib/useAccount";
import { InvitationList } from "@/components/business/invitations";
import { usePortfolio, type Portfolio } from "@/lib/usePortfolio";

/** The 16px quiet line icon at the top of a KPI tile. */
function TileIcon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

function useNow() {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    tick();
    const id = setInterval(tick, 15_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** Every SaveEZ asset is a Robinhood stock token or a Robinhood ETF token. */
const kindLabel = (a: Asset) => (a.kind === "fund" ? "ETF token" : "stock token");
const healthNum = (h: bigint | undefined) => (h === undefined ? undefined : Number(h / 10n ** 14n) / 10_000);

/** "Fri 9:00": the day label plus the local time. Only called once the clock is read (now > 0). */
function dayTime(t: number, now: number) {
  if (t <= now) return "Due now";
  return `${dayLabel(t, now)} ${new Date(t * 1000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

/** "Today", "Tomorrow", "Fri" within a week, else "Mon, Dec 14". Only called once the clock is read (now > 0). */
function dayLabel(t: number, now: number) {
  if (t <= now) return "Due now";
  const day = (s: number) => {
    const d = new Date(s * 1000);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const days = Math.round((day(t) - day(now)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Tomorrow";
  const d = new Date(t * 1000);
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: "short" });
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

/** One cent in USDG units (6 decimals). */
const CENT = 10_000n;

/**
 * Signed change in dollars and percent: what it is worth now against what went in. "-" when nothing went
 * in. Display only. Never a signed zero: a change under a cent reads "−<$0.01" and under 0.1% "−<0.1%";
 * no change at all reads "$0.00" and "0.0%" with no sign.
 */
function signedChange(now: bigint, putIn: bigint) {
  if (putIn === 0n) return undefined;
  const diff = now - putIn;
  const abs = diff < 0n ? -diff : diff;
  const flat = diff === 0n;
  const up = diff >= 0n;
  const sign = flat ? "" : up ? "+" : "−";
  const pctBps = Number((abs * 10_000n) / putIn); // hundredths of a percent
  const dollars = flat ? "$0.00" : abs < CENT ? `${sign}<$0.01` : `${sign}$${fmtUsdc(abs)}`;
  const pct = flat ? "0.0%" : pctBps < 10 ? `${sign}<0.1%` : `${sign}${(pctBps / 100).toFixed(1)}%`;
  return { up, flat, dollars, pct, pctValue: flat ? 0 : (up ? 1 : -1) * (pctBps / 100) };
}

function Change({ now, putIn }: { now: bigint; putIn: bigint }) {
  const c = signedChange(now, putIn);
  if (!c) return <span className="text-muted">-</span>;
  return (
    <span className={cx("tabular-nums", c.flat ? "text-muted" : c.up ? "text-grow" : "text-danger")}>
      {c.dollars} ({c.pct})
    </span>
  );
}

/** One row's return. "-" while the price is missing or when nothing was bought (a gift), so it never reads as a loss. */
function ReturnCell({ value, putIn, priced, stacked = true }: { value: bigint; putIn: bigint; priced: boolean; stacked?: boolean }) {
  const c = priced ? signedChange(value, putIn) : undefined;
  if (!c) return <span className="text-muted">-</span>;
  return (
    <span className={cx("tabular-nums", c.flat ? "text-muted" : c.up ? "text-grow" : "text-danger")}>
      {c.dollars}
      {stacked ? <span className="block text-caption">{c.pct}</span> : <> ({c.pct})</>}
    </span>
  );
}

function Invitations({ canAct }: { canAct: boolean }) {
  const account = useAccountState();
  const teams = account.me?.memberships ?? [];
  if (teams.length === 0) return null;
  return (
    <Card title="Your teams">
      <InvitationList memberships={teams} />
      <PrivatePaySetup address={account.address} canAct={canAct} />
    </Card>
  );
}

function Account({ canAct, wallet }: { canAct: boolean; wallet?: string }) {
  const account = useAccountState();
  const session = account.session;
  const names = useNames([wallet]);
  const attendance = useAttendance(session.configured && session.signedIn);
  const [name, setName] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const current = names.nameOf(wallet);
  const days = useLastDays(14);
  const checkedToday = attendance.data?.mine.includes(attendance.data.today) ?? false;
  const uid = account.me?.profile.uid ?? names.idOf(wallet);

  // Without sign-in on this site the card has nothing to offer, so it is left out (declutter).
  if (!session.configured) return null;

  async function save() {
    setSaving(true);
    setMessage(undefined);
    try {
      await saveUsername(name);
      setMessage({ ok: true, text: "Name saved." });
      setName("");
      window.location.reload();
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : "Could not save." });
    } finally {
      setSaving(false);
    }
  }

  async function copyId() {
    if (!uid) return;
    await navigator.clipboard.writeText(uid).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  const idRow = uid && (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md bg-sunken px-4 py-3">
      <div>
        <div className="text-caption font-medium text-muted">
          <LabelTip
            label={`Your ${BRAND.name} ID`}
            tip={account.mode === "personal" ? `Your unique ${BRAND.name} ID.` : "Share it with a business so it can add you to its team."}
          />
        </div>
        <div className="mt-1 font-mono text-subhead font-medium tracking-wide text-ink">{uid}</div>
      </div>
      <Button size="sm" variant="secondary" onClick={copyId} aria-live="polite">
        {copied ? "Copied" : "Copy ID"}
      </Button>
    </div>
  );

  return (
    <Card
      title="Your account"
      badge={account.role ? <Badge>{account.role === "individual" ? "Personal" : account.role === "owner" ? "Business owner" : "Team member"}</Badge> : undefined}
      action={
        account.role ? (
          <Link href="/start" className={cardActionClass} aria-label="Change account type">
            Change
          </Link>
        ) : undefined
      }
    >
      {idRow}
      {!session.signedIn ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-md text-small text-muted">
            {current ? (
              <>
                This wallet is <strong className="font-medium text-ink">@{current}</strong>. Sign in to change it or check in.
              </>
            ) : (
              <LabelTip
                label={account.mode === "personal" ? "Sign in to pick a name." : "Sign in to pick a name and check in."}
                tip="Signing proves you own this wallet. It is free and sends no transaction."
              />
            )}
          </p>
          <Button variant="secondary" disabled={!canAct || session.busy} onClick={session.signIn}>
            {session.busy ? "Check your wallet…" : "Sign in with wallet"}
          </Button>
          {session.error && (
            <p className="w-full text-small text-danger" role="alert">
              {session.error}
            </p>
          )}
        </div>
      ) : (
        <div className="grid gap-6 sm:grid-cols-2">
          <div>
            {current && (
              <p className="text-small text-muted">
                You are <strong className="font-medium text-ink">@{current}</strong>.
              </p>
            )}
            <div className="mt-2 flex items-end gap-2">
              <div className="flex-1">
                <Field
                  label={current ? "Change name" : "Name"}
                  placeholder="Pick a unique name, for example maya_k"
                  value={name}
                  onChange={(e) => setName(e.target.value.toLowerCase())}
                  maxLength={20}
                />
              </div>
              <Button variant="secondary" disabled={saving || name.length < 3} onClick={save}>
                Save
              </Button>
            </div>
            {message && (
              <p className={cx("mt-2 text-small", message.ok ? "text-grow" : "text-danger")} role={message.ok ? "status" : "alert"}>
                {message.text}
              </p>
            )}
          </div>
          {account.mode !== "personal" && (
            <div>
              <div className="flex items-center justify-between gap-3">
                <p className="text-small text-muted">
                  <LabelTip label="Check in, last 14 days" tip="Only teams you accept can see your check-ins. It does not change your pay." />
                </p>
                {/* Not the page's primary: that is "Start a SIP" at the top. */}
                <Button size="sm" variant={checkedToday ? "secondary" : "secondary"} disabled={checkedToday} onClick={attendance.checkIn}>
                  {checkedToday ? "Checked in today" : "Check in for today"}
                </Button>
              </div>
              <div className="mt-3 flex gap-1" role="img" aria-label="Attendance for the last 14 days">
                {days.map((d) => (
                  <span key={d} className={cx("h-6 flex-1 rounded-xs", attendance.data?.mine.includes(d) ? "bg-grow" : "bg-press")} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function PaydayPlanCard({ p, now }: { p: Portfolio; now: number }) {
  const names = useNames(p.schedulesPayingMe.map((s) => s.employer));
  const legs = p.sipPlan.map((leg) => ({ leg, asset: assetByToken(leg.asset) })).filter((x): x is { leg: (typeof p.sipPlan)[number]; asset: Asset } => !!x.asset);
  const total = legs.reduce((a, l) => a + l.leg.bps, 0n);
  const ruleAsset = assetByToken(p.emergencyRule?.asset);
  const next = p.schedulesPayingMe.filter((s) => s.active).sort((a, b) => a.nextPayAt - b.nextPayAt)[0];

  return (
    <Card
      title="Payday plan"
      action={
        <Link href="/pay" className={cardActionClass}>
          {legs.length ? "Edit plan" : "Set a plan"}
        </Link>
      }
    >
      {legs.length === 0 ? (
        <p className="text-small text-muted">No payday plan yet.</p>
      ) : (
        <>
          <div className="flex items-baseline gap-3">
            <span className="figure text-title text-ink">{fmtPct(total)}</span>
            <span className="text-small text-muted">of each salary buys into your vault</span>
          </div>
          <div className="mt-4">
            <SplitBar parts={legs.map((l, i) => ({ key: l.asset.symbol, value: Number(l.leg.bps), color: splitColor(i), label: l.asset.name }))} />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-4">
            {legs.map((l, i) => (
              <div key={l.asset.symbol} className="flex items-center gap-2 text-caption text-muted">
                <i className="h-2 w-2 shrink-0 rounded-xs" style={{ background: splitColor(i) }} aria-hidden />
                <span className="truncate">{l.asset.name}</span>
                <b className="ml-auto font-medium tabular-nums text-ink">{total > 0n ? Math.round(Number((l.leg.bps * 100n) / total)) : 0}%</b>
              </div>
            ))}
          </div>
        </>
      )}
      <div className="mt-3">
        {p.schedulesPayingMe.map((s) => (
          <Row key={`s${s.id}`} label={`${names.display(s.employer)} · ${scheduleName(s.interval, intervalLabel)}`}>
            {s.active ? `${fmtUsdc(s.mine)} ${CASH.symbol}` : <span className="text-warn">Paused by the employer</span>}
          </Row>
        ))}
        {next && <Row label="Next payday">{until(next.nextPayAt, now)}</Row>}
        {p.emergencyRule && ruleAsset && (
          <Row
            label="Emergency rule"
            tip={`If the ${ruleAsset.name} loan's health is at or below ${fmtHealth(p.emergencyRule.threshold)} on payday, ${fmtPct(p.emergencyRule.bps)} of that salary buys collateral for it.`}
          >
            {p.emergencyActive ? <Badge tone="warn">Active</Badge> : <span className="text-muted">Not triggered</span>}
          </Row>
        )}
      </div>
    </Card>
  );
}

/**
 * Recurring plans, each with the signature dot grid (DIRECTION-V3 6.7.1) built only from the plan's two
 * integers: buys done (SipRouter keeps the lifetime count for the asset) and buys left. The sentence under
 * the dots is the real value; the dots are a picture of it.
 */
function RecurringCard({ p, now }: { p: Portfolio; now: number }) {
  const recurring = p.positions.filter((x) => x.recurring);
  return (
    <Card
      title="Recurring buys"
      action={
        <Link href="/invest" className={cardActionClass}>
          {recurring.length ? "Manage" : "Start one"}
        </Link>
      }
    >
      {recurring.length === 0 ? (
        <Empty title="No plans yet">Pick an asset and an amount to start your first SIP.</Empty>
      ) : (
        <ul className="divide-y divide-line-soft">
          {recurring.map((x) => {
            const r = x.recurring!;
            const total = x.runsDone + r.buysLeft;
            const next = now > 0 ? dayTime(nextBuyTime(r.nextBuyAt, r.interval, now), now) : "…";
            const scale = dotScaleNote(total);
            return (
              <li key={x.asset.symbol} className="py-4 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <AssetIcon asset={x.asset} size={32} />
                    <div className="min-w-0">
                      <div className="truncate text-[14px] font-medium text-ink">{x.asset.name}</div>
                      <div className="text-caption text-muted">{intervalLabel(r.interval)}</div>
                    </div>
                  </div>
                  <div className="figure shrink-0 text-small text-ink">
                    {fmtUsdc(r.usdcPerBuy)} {CASH.symbol}
                  </div>
                </div>
                <div className="mt-3 overflow-hidden">
                  <DotGrid
                    done={x.runsDone}
                    left={r.buysLeft}
                    perRow={total > 13 ? 26 : 13}
                    // runsDone counts every buy of this asset ever (ended plans too), so never "N of M" (red audit I-09).
                    label={`${x.asset.name}: ${r.buysLeft} ${r.buysLeft === 1 ? "buy" : "buys"} left, ${x.runsDone} done so far`}
                  />
                </div>
                <p className="mt-2 text-caption text-muted tabular-nums">
                  {/* runsDone counts every buy of this asset ever, ended plans included (red audit I-09). */}
                  {r.buysLeft} {r.buysLeft === 1 ? "buy" : "buys"} left, next {next}
                  {x.runsDone > 0 && ` · ${x.runsDone} done so far`}
                  {scale && ` · ${scale}`}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** Allocation (DIRECTION-V3 6.7.2): the donut and its legend on desktop, a split bar and the same legend on phones. */
function AllocationCard({ p, held, loading }: { p: Portfolio; held: Portfolio["positions"]; loading: boolean }) {
  const parts: DonutPart[] = held.map((x) => ({
    key: x.asset.symbol,
    label: x.asset.name,
    value: Number(x.value) / 1e6,
    valueText: `$${fmtUsdc(x.value)}`,
    icon: <AssetIcon asset={x.asset} size={20} />,
  }));
  const shown = foldParts(parts);
  return (
    <Card title="Allocation" tip="Share of your vault's asset value, largest first. More than five assets fold into Other.">
      {loading ? (
        <Skeleton className="h-40 rounded-md" label="Loading your allocation" />
      ) : shown.length === 0 ? (
        <Empty>Your allocation shows here once you hold an asset.</Empty>
      ) : (
        <div className="grid gap-5">
          <div className="hidden justify-center sm:flex">
            <Donut parts={parts} center={`$${fmtUsdc(p.totalAssetValue)}`} centerLabel="in your vault" />
          </div>
          <div className="sm:hidden">
            <SplitBar height={10} parts={shown.map((x, i) => ({ key: x.key, value: x.value, color: rampColor(i), label: x.label }))} />
          </div>
          <DonutLegend parts={parts} />
        </div>
      )}
    </Card>
  );
}

function LoanCard({ p, health, rate, rateText }: { p: Portfolio; health: number | undefined; rate: number; rateText: string }) {
  const loans = p.positions.filter((x) => x.debt > 0n).sort((a, b) => (b.debt > a.debt ? 1 : -1));
  // Only stocks that back an open loan: locked stock with no loan of its own backs nothing (B-04).
  const backing = loans;
  return (
    <Card
      title="Loan"
      action={
        <span className="flex items-center gap-2">
          {loans.length > 0 && (
            <Link href="/risk" className={cardGhostClass}>
              Stress test
            </Link>
          )}
          <Link href={loans.length ? "/borrow?tab=repay" : "/borrow"} className={cardActionClass}>
            {loans.length ? "Repay" : "Borrow"}
          </Link>
        </span>
      }
    >
      {loans.length === 0 ? (
        <>
          <p className="text-subhead font-semibold text-muted">No loan</p>
          <p className="mt-1 text-small text-muted">Borrow {CASH.symbol} against your stock instead of selling. Optional.</p>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="figure text-title text-ink">{fmtUsdc(p.totalDebt)}</span>
            <span className="inline-flex items-center gap-2 text-small text-muted">
              {CASH.symbol} borrowed against
              {backing.length > 0 && <AssetStack assets={backing.map((x) => x.asset)} size={20} />}
              <span className="hidden sm:inline">
                {backing
                  .map((x) => x.asset.name)
                  .slice(0, 2)
                  .join(" and ")}
                {backing.length > 2 ? " and more" : ""}
              </span>
            </span>
          </div>
          <div className="mt-5">
            <HealthMeter health={health} />
          </div>
          <div className="mt-3">
            <Row label="Total borrow cost" tip={`Morpho interest plus the ${BRAND.name} fee of ${Number(BORROW_FEE_BPS) / 100}% a year, the same figure as on Borrow. The interest moves with how much of each market is lent out.`}>
              <span className="tabular-nums" title={`${rate.toFixed(2)}% a year`}>
                {rateText}
              </span>
            </Row>
          </div>
        </>
      )}
    </Card>
  );
}

export default function DashboardPage() {
  // Business team members see this page as Holdings; Personal users as Home.
  const { mode } = useAccountState();
  const businessMode = mode !== "personal";
  const viewer = useViewer();
  const p = usePortfolio(viewer.address);
  const names = useNames([viewer.address]);
  const now = useNow();
  const cash = p.earning + p.vaultUsdc;
  const netWorth = p.totalAssetValue + cash - p.totalDebt;
  const held = p.positions.filter((x) => x.idle + x.collateral > 0n).sort((a, b) => (b.value > a.value ? 1 : b.value < a.value ? -1 : 0));
  const name = names.nameOf(viewer.address);
  // Red audit I-03: figures stay as placeholders until every core read is in, so a failed or slow read
  // never shows as $0.00. A failed read gets a calm notice with Retry below the header.
  const loading = !!viewer.address && !p.ready;
  // One asset unread (red audit R2-A04): totals would leave it out, so they show as unknown until it is read.
  const totalsUnknown = loading || p.failedAssets.length > 0;

  // Whole basket, the same numbers and the same source the Borrow page uses (red audit R2-B02):
  // useBorrowBasket's legs (adapter limit with the margin, weekend cap, paused or unpriced legs left out).
  const borrowable = p.positions.filter((x) => x.asset.borrowable);
  const b = useBorrowBasket(p);
  const basket = summarize(b.basket.legs, p.borrowCapBps);
  // Morpho markets are separate: the headline is the weakest loan's health (BORROW-BASKET.md), never an
  // average that can look safe while one loan is close to liquidation.
  // Loans from the basket's own per-asset reads (useBorrowBasket), the same amounts Borrow shows.
  const loanCount = b.positions.filter((x) => x.asset.borrowable && x.debt > 0n).length;
  const hasLoan = basket.debt > 0n || p.totalDebt > 0n;
  const health = healthNum(basket.weakest ?? basket.health);
  // Total borrow cost, the same figure as Borrow's "Total borrow cost" (red audit R2-B12): Morpho interest
  // weighted by each loan (or by locked value, or a plain average with no loan) plus the SaveEZ fee.
  const basketPos = b.positions.filter((x) => x.asset.borrowable);
  const weighted = (items: { rate?: bigint; w: bigint }[]) => {
    const sum = items.reduce((a, x) => a + x.w, 0n);
    return sum > 0n ? items.reduce((a, x) => a + apyPpm(x.rate) * Number(x.w), 0) / Number(sum) / 10_000 : undefined;
  };
  const interest =
    weighted(basketPos.map((x) => ({ rate: x.ratePerSecond, w: x.debt }))) ??
    weighted(basketPos.map((x, i) => ({ rate: x.ratePerSecond, w: b.basket.legs[i]?.value ?? 0n }))) ??
    (basketPos.length ? basketPos.reduce((a, x) => a + apyPpm(x.ratePerSecond), 0) / basketPos.length / 10_000 : 0);
  const feeRate = Number(BORROW_FEE_BPS) / 100;
  const rate = interest + feeRate;
  const rateText = feeRate > 0 ? `${rate.toFixed(2)}% a year (${interest.toFixed(2)}% interest + ${feeRate.toFixed(2)}% fee)` : `${rate.toFixed(2)}% a year`;
  const splitOf = (token: string) => p.sipPlan.find((l) => l.asset.toLowerCase() === token.toLowerCase())?.bps;
  const showSplit = businessMode || p.sipPlan.length > 0;
  const money = (v: bigint) => (totalsUnknown ? <Skeleton className="h-7 w-24 rounded-xs" /> : <Money value={v} static dimCents />);

  // XP, levels and badges from the same on-chain reads. Badge toasts only for the connected wallet,
  // never while viewing someone else's wallet with ?view=.
  const game = useGameInput(p, viewer.address);

  // The next recurring buy across all plans, with the same skip rule as SipRouter (lib/plan-status.ts).
  const nextBuy =
    now > 0
      ? p.positions
          .filter((x) => x.recurring)
          .map((x) => nextBuyTime(x.recurring!.nextBuyAt, x.recurring!.interval, now))
          .sort((a, b) => a - b)[0]
      : undefined;
  // With no recurring buy, a payday split buys on the next payday instead (business team members).
  const nextPayday =
    nextBuy === undefined && now > 0 && p.sipPlan.length > 0
      ? p.schedulesPayingMe
          .filter((s) => s.active)
          .map((s) => s.nextPayAt)
          .sort((a, b) => a - b)[0]
      : undefined;
  const hasRecurring = p.positions.some((x) => x.recurring);

  const change = signedChange(p.totalAssetValue, p.totalPutIn);
  const reservedNote =
    p.reservedFees > 0n
      ? ` Not counted: $${fmtUsdc(p.reservedFees)} the vault holds for SaveEZ fees that could not be sent. Only the fee address can collect it, and only for itself.`
      : "";
  // The vault card's signature: the real dot grid of the largest running plan (by amount per buy). No plan: no dots.
  const topPlan = p.positions.filter((x) => x.recurring).sort((a, b) => (b.recurring!.usdcPerBuy > a.recurring!.usdcPerBuy ? 1 : -1))[0];
  // Borrowing exists on this network only for some assets (the five with a usable Morpho market).
  const canBorrow = hasLoan || borrowable.length > 0;
  const tiles = 1 + 1 + (canBorrow ? 1 : 0);
  const lead = businessMode ? "What your pay has bought." : "What you hold and what runs next.";
  const title = name ? `Hello, ${name}` : "Portfolio";

  // No wallet and no "?view=" address: one empty state instead of $0.00 figures and empty cards (DB-2).
  // While wagmi reconnects a returning wallet, a quiet placeholder instead, so the empty state never flashes.
  if (!viewer.address) {
    // Red audit W-05: a saved wallet is being restored (components/providers.tsx), so no connect prompt flash.
    const reconnecting = viewer.connecting;
    return (
      <>
        <PageHeader title="Portfolio" lead={lead} />
        {reconnecting ? (
          <Skeleton className="h-48 rounded-lg" label="Connecting your wallet" />
        ) : (
          <Card>
            <h2 className="text-heading font-semibold text-ink">See your portfolio</h2>
            <p className="mt-1 max-w-[60ch] text-body text-muted">Connect a wallet to see what you hold.</p>
            <div className="mt-6 flex flex-wrap items-start gap-3">
              <ConnectButton />
              <Link href="/markets" className={buttonClass("secondary", "md")}>
                See markets
              </Link>
            </div>
          </Card>
        )}
      </>
    );
  }

  return (
    <>
      {viewer.canAct && <AchievementToasts wallet={viewer.address} input={game.input} ready={game.ready} />}

      <PageHeader
        title={title}
        lead={lead}
        aside={
          viewer.canAct ? (
            <>
              {hasLoan && (
                <Link href="/borrow?tab=repay" className={buttonClass("secondary", "md")}>
                  Repay
                </Link>
              )}
              {SELL_ROUTER && (
                <Link href="/sell" className={buttonClass("secondary", "md")}>
                  Sell
                </Link>
              )}
              <Link href="/invest?mode=once" className={buttonClass("secondary", "md")}>
                Buy once
              </Link>
              {/* The one primary button on this screen (DB-4). */}
              <Link href="/invest" className={buttonClass("primary", "md")}>
                Start a SIP
              </Link>
            </>
          ) : undefined
        }
      />

      {/* Red audit R2-A04: one asset failing marks only that asset unknown; the rest of the page works. */}
      <PortfolioReadNotice p={p} networkName={NETWORK_NAME} />

      {/* KPI row (DIRECTION-V3 6.6): the net worth is the hero tile; the rest are real figures only. */}
      {/* Columns drop instead of squeezing: with three small tiles, 768 to 1399px shows the vault card on its own
          row and the three tiles in one row of three (five across only from 1400px, where every label fits on
          one line), and 640 to 767px lets the third tile take the full row, so no tile is left alone on half a row. */}
      <section aria-label="Summary" className={cx("grid gap-4 sm:grid-cols-2", tiles === 3 ? "md:grid-cols-3 min-[87.5rem]:grid-cols-5" : "xl:grid-cols-4")}>
        <KpiTile
          className={cx("sm:col-span-2", tiles === 3 && "md:col-span-3 min-[87.5rem]:col-span-2", loading && "vault-busy")}
          material="vault"
          aside={
            topPlan ? (
              <div className="flex flex-col items-start gap-2 sm:items-end">
                <DotGrid done={topPlan.runsDone} left={topPlan.recurring!.buysLeft} perRow={13} label={`${topPlan.asset.name} plan: ${topPlan.recurring!.buysLeft} buys left, ${topPlan.runsDone} done so far`} />
                <span className="text-caption tabular-nums text-muted">
                  {topPlan.asset.symbol}: {topPlan.recurring!.buysLeft} {topPlan.recurring!.buysLeft === 1 ? "buy" : "buys"} left
                </span>
              </div>
            ) : undefined
          }
          label="Vault net worth"
          tip="Assets plus cash in your vault, minus your loan. Cash in your wallet, borrowed cash included, is not counted here."
          icon={<TileIcon d="M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z" />}
          hero
          value={totalsUnknown ? <Skeleton className="h-11 w-56 rounded-xs" label="Loading your portfolio" /> : <Money value={netWorth} dimCents />}
          sub={
            p.totalPutIn > 0n ? (
              <>
                <Change now={p.totalAssetValue} putIn={p.totalPutIn} /> on{" "}
                <LabelTip
                  label={`$${fmtUsdc(p.totalPutIn)} put in`}
                  tip={`${CASH.symbol} you put in through buys and payday shares, before fees. It never goes down, so assets you withdraw show as a loss here.`}
                />
                {!loading && (
                  <CompareBars
                    className="mt-3 max-w-sm"
                    putIn={Number(p.totalPutIn) / 1e6}
                    value={Number(p.totalAssetValue) / 1e6}
                    putInText={`$${fmtUsdc(p.totalPutIn)}`}
                    valueText={`$${fmtUsdc(p.totalAssetValue)}`}
                  />
                )}
              </>
            ) : (
              `${held.length} ${held.length === 1 ? "asset" : "assets"} in your vault`
            )
          }
          delta={change && !loading ? <DeltaPill value={change.pctValue}>{change.pct.replace(/^[+−]/, "")}</DeltaPill> : undefined}
        />
        {nextBuy === undefined && nextPayday !== undefined ? (
          <KpiTile
            label="Next payday"
            tip="Your payday split buys into your vault when you claim that salary."
            icon={<TileIcon d="M4 7.5h14.5A1.5 1.5 0 0 1 20 9v9.5H4zM4 7.5 15 4v3.5M16 13.25h.01" />}
            value={dayLabel(nextPayday, now)}
            sub={until(nextPayday, now)}
          />
        ) : (
          <KpiTile
            label="Plans running"
            tip="Recurring buys that are still running, plus your payday split if you have one."
            icon={<TileIcon d="M3.5 16.5 9 11l4 4 7.5-7.5M15 7.5h5.5V13" />}
            value={loading ? <Skeleton className="h-7 w-10 rounded-xs" /> : game.input.activePlans}
            sub={nextBuy !== undefined ? `Next buy ${dayTime(nextBuy, now)}` : now === 0 && hasRecurring ? "…" : "No recurring buy yet"}
          />
        )}
        {hasLoan ? (
          <KpiTile
            label={loanCount > 1 ? "Weakest loan health" : "Loan health"}
            tip={
              loanCount > 1
                ? "Each loan is backed only by its own stock, so the riskiest loan is shown. Healthy above 1.25. At 1.00, part of that stock can be sold to repay that loan."
                : "How safe your loan is. Healthy above 1.25. At 1.00, part of your collateral can be sold to repay the loan."
            }
            icon={<TileIcon d="M12 3.5 19.5 6.5v5.5c0 4.5-3.5 7.5-7.5 8.5-4-1-7.5-4-7.5-8.5V6.5z" />}
            value={
              <span className={health === undefined ? "" : health < 1 ? "text-danger" : health < 1.25 ? "text-warn" : "text-grow"}>
                {health !== undefined ? health.toFixed(2) : "-"}
              </span>
            }
            sub={
              <span className="block w-full">
                <HealthMeter health={health} compact />
                <span className="mt-2 block">Liquidation at 1.00</span>
              </span>
            }
          />
        ) : (
          <KpiTile
            label="Cash in your vault"
            tip={`${CASH.symbol} in your vault. Earning: $${fmtUsdc(p.earning)}. Idle: $${fmtUsdc(p.vaultUsdc)}.${reservedNote}`}
            icon={<TileIcon d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13v8m-3-6h4.5a1.5 1.5 0 0 1 0 3h-3a1.5 1.5 0 0 0 0 3H15" />}
            value={money(cash)}
            sub={`Earning interest: ${p.earning > 0n ? "on" : "off"}`}
          />
        )}
        {canBorrow && (
          <KpiTile
            className="sm:col-span-2 md:col-span-1"
            label="Available to borrow"
            tip={`How much more ${CASH.symbol} you can borrow now, within your borrow limit.`}
            icon={<TileIcon d="M3 9.5 12 4.5l9 5M5.5 11v6M10 11v6M14 11v6M18.5 11v6M3.5 20h17" />}
            // Floored to the cent (Money rounds): "available" must never show more than can be borrowed, and
            // it then matches the Loan card's figure.
            value={money(basket.available - (basket.available % 10_000n))}
            // Not "of $X max": `available` adds up each asset's own room, so with one asset over its limit it
            // can be more than the combined limit minus the debt, and "$3.20 of $2.77 max" read as a bug.
            sub={`Borrow limit $${fmtUsdc(totalsUnknown ? undefined : basket.limit)}`}
          />
        )}
      </section>

      {/* Testnet only (renders nothing on mainnet): free test ETH and test USDG. */}
      {!viewer.readOnly && <TestnetFaucet />}
      <PrivatePayWaiting address={viewer.address} />
      {viewer.canAct && <GiftWaitingCard address={viewer.address} />}

      {businessMode && p.totalClaimable > 0n && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-small font-medium text-muted">Salary waiting for you</div>
              <div className="figure mt-1 text-title text-ink">
                <Money value={p.totalClaimable} static dimCents />
              </div>
            </div>
            <Link href="/pay" className={buttonClass("secondary", "md")}>
              Claim it
            </Link>
          </div>
        </Card>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
      {/* Holdings (DB-5) */}
      <Card flush>
        <div className="flex min-h-14 flex-wrap items-center gap-x-6 gap-y-2 border-b border-line px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2">
            <h2 className="text-subhead font-semibold text-ink">Holdings</h2>
            <Badge>{held.length}</Badge>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-small text-muted">
            {/* With a loan the summary shows loan figures, so the asset total moves here. */}
            {hasLoan && (
              <span>
                Assets <span className="figure text-ink">${fmtUsdc(totalsUnknown ? undefined : p.totalAssetValue)}</span>
              </span>
            )}
            {hasLoan && (
            <span className="inline-flex items-center gap-1">
              Cash <span className="figure text-ink">${fmtUsdc(totalsUnknown ? undefined : cash)}</span>
              <InfoTip label="Cash">
                {CASH.symbol} in your vault. Earning: ${fmtUsdc(p.earning)}. Idle: ${fmtUsdc(p.vaultUsdc)}.
                {reservedNote}
              </InfoTip>
            </span>
            )}
            {/* Without a loan the "Cash in your vault" tile above already says whether idle cash earns; with a
                loan that tile shows the loan instead, so the line comes back here. */}
            {hasLoan && (
              <>
                <span className="hidden h-4 w-px bg-line sm:block" aria-hidden />
                <span className="hidden sm:inline">
                  Earning on idle {CASH.symbol}: {p.earning > 0n ? <span className="text-grow">On</span> : "Off"}
                </span>
                {p.earning === 0n && viewer.canAct && (
                  <Link href="/invest" className="hidden font-medium text-brand-ink hover:underline sm:inline">
                    Turn on
                  </Link>
                )}
              </>
            )}
          </div>
        </div>

        {loading ? (
          <div className="space-y-3 p-4 sm:p-6">
            <Skeleton className="h-10 rounded-md" label="Loading your holdings" />
            <Skeleton className="h-10 rounded-md" />
          </div>
        ) : held.length === 0 ? (
          <div className="p-4 sm:p-6">
            <Empty title="Nothing in your vault yet">
              Start a SIP or buy once to fill it.
            </Empty>
          </div>
        ) : (
          <>
            {/* Desktop table. Columns are sized by the card, not the viewport (a container query): the card is
                narrowest beside the Allocation card on wide screens, so a viewport breakpoint let the columns
                spill past the card edge when zoomed out. Number columns have fixed widths that fit their
                header and figures, the asset column takes the rest and truncates, the allocation column only
                shows when the card is wide enough (the Allocation card carries the same numbers), and below
                the table's minimum width it scrolls inside the card instead of overflowing it. */}
            <div className="@container hidden overflow-x-auto lg:block">
              <table className="dtable dtable-fit min-w-[32rem] table-fixed">
                <thead>
                  <tr>
                    <th scope="col">Asset</th>
                    <th scope="col" className="r w-[6.5rem] whitespace-nowrap @min-[46rem]:w-[7.5rem]">
                      Value
                    </th>
                    <th scope="col" className="r w-[8.5rem] whitespace-nowrap @min-[46rem]:w-[9.75rem]">
                      <LabelTip
                        label="Vs money put in"
                        tip={`Value now against the ${CASH.symbol} you put into this asset, before fees. It is not a cost basis: what you put in never goes down, so assets you withdraw or sell show as a loss here.`}
                      />
                    </th>
                    <th scope="col" className="r hidden w-[10.5rem] whitespace-nowrap @min-[50rem]:table-cell">
                      <LabelTip label="Allocation" tip="Share of your vault's asset value." />
                    </th>
                    {showSplit && (
                      <th scope="col" className="r w-[5.5rem] whitespace-nowrap @min-[46rem]:w-[6.75rem]">
                        <LabelTip label="Payday" tip="Share of each payday that buys this asset." />
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {held.map((x) => {
                    const share = p.totalAssetValue > 0n ? Number((x.value * 1000n) / p.totalAssetValue) / 10 : 0;
                    const split = splitOf(x.asset.token);
                    return (
                      <tr key={x.asset.symbol}>
                        <td>
                          <div className="flex items-center gap-3">
                            <AssetIcon asset={x.asset} size={32} />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="truncate font-medium text-ink" title={x.asset.name}>
                                  {x.asset.name}
                                </span>
                                {x.collateral > 0n && (
                                  <span className="shrink-0" title="Backs your loan. You can't withdraw it past what the loan allows.">
                                    {/* A narrow card gets the lock (as on phones), so the name keeps its room. */}
                                    <span className="hidden @min-[46rem]:inline">
                                      <Badge>Collateral</Badge>
                                    </span>
                                    <svg viewBox="0 0 24 24" className="h-4 w-4 text-muted @min-[46rem]:hidden" fill="none" stroke="currentColor" strokeWidth="2" role="img" aria-label="Collateral">
                                      <path d="M6 11h12v9H6zM9 11V8a3 3 0 016 0v3" strokeLinecap="round" strokeLinejoin="round" />
                                    </svg>
                                  </span>
                                )}
                              </div>
                              {/* The Sell link never shrinks, so a long line can never hide this exit. */}
                              <div className="flex min-w-0 items-baseline gap-1 text-caption text-muted tabular-nums">
                                <span className="min-w-0 truncate">
                                  {fmtAsset(x.idle + x.collateral, x.asset.decimals, 4)} {x.asset.symbol} at ${fmtPrice(x.price)}
                                  <span className="hidden xl:inline"> · {kindLabel(x.asset)}</span>
                                </span>
                                {SELL_ROUTER && viewer.canAct && (
                                  <span className="shrink-0">
                                    {"· "}
                                    <Link href={`/sell?asset=${x.asset.symbol}`} className="font-medium text-brand-ink hover:underline" aria-label={`Sell ${x.asset.name}`}>
                                      Sell
                                    </Link>
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="r whitespace-nowrap">
                          <span className="figure text-ink">${fmtUsdc(x.value)}</span>
                        </td>
                        <td className="r whitespace-nowrap">
                          <ReturnCell value={x.value} putIn={x.putIn} priced={x.price !== undefined} />
                        </td>
                        <td className="r hidden @min-[50rem]:table-cell">
                          <div className="flex items-center justify-end gap-3">
                            <span className="h-1 w-16 overflow-hidden rounded-xs bg-sunken" aria-hidden>
                              <i className="block h-full bg-data-1" style={{ width: `${Math.min(100, share)}%` }} />
                            </span>
                            <span className="min-w-12 text-right tabular-nums">{share.toFixed(1)}%</span>
                          </div>
                        </td>
                        {showSplit && <td className={cx("r", !split && "text-muted")}>{split ? fmtPct(split) : "0%"}</td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Phone list */}
            <div className="lg:hidden">
              <div className="flex justify-between px-4 pb-1 pt-3 text-caption text-muted">
                <span>Asset</span>
                <span>Value, vs money put in</span>
              </div>
              <ul className="divide-y divide-line-soft">
                {held.map((x) => {
                  const share = p.totalAssetValue > 0n ? Number((x.value * 1000n) / p.totalAssetValue) / 10 : 0;
                  return (
                    <li key={x.asset.symbol} className="flex min-h-16 items-center gap-3 px-4 py-2">
                      <AssetIcon asset={x.asset} size={32} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-small font-medium text-ink">
                          <span className="truncate">{x.asset.name}</span>
                          {x.collateral > 0n && (
                            <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-muted" fill="none" stroke="currentColor" strokeWidth="2" role="img" aria-label="Collateral">
                              <path d="M6 11h12v9H6zM9 11V8a3 3 0 016 0v3" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          )}
                        </div>
                        <div className="flex min-w-0 items-baseline gap-1 text-caption text-muted tabular-nums">
                          <span className="min-w-0 truncate">
                            {fmtAsset(x.idle + x.collateral, x.asset.decimals, 4)} {x.asset.symbol} · {share.toFixed(1)}%
                          </span>
                          {SELL_ROUTER && viewer.canAct && (
                            <span className="shrink-0">
                              {"· "}
                              <Link href={`/sell?asset=${x.asset.symbol}`} className="hit font-medium text-brand-ink hover:underline" aria-label={`Sell ${x.asset.name}`}>
                                Sell
                              </Link>
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="figure text-small text-ink">${fmtUsdc(x.value)}</div>
                        <div className="text-caption">
                          <ReturnCell value={x.value} putIn={x.putIn} priced={x.price !== undefined} stacked={false} />
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          </>
        )}
      </Card>
      <AllocationCard p={p} held={held} loading={loading} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {businessMode ? <PaydayPlanCard p={p} now={now} /> : <RecurringCard p={p} now={now} />}
        <LoanCard p={p} health={health} rate={rate} rateText={rateText} />
      </div>

      {businessMode && p.positions.some((x) => x.recurring) && <RecurringCard p={p} now={now} />}

      {/* Rewards: one quiet row below Holdings and plans, never above the total (DB-3): level, badges to
          claim and this week's points, linking to the Rewards hub. Only once the portfolio and prices are in,
          so it never flashes "level 1, 0 XP" before real data. */}
      {p.ready && p.positions.some((x) => x.price !== undefined) && <RewardsRow input={game.input} />}

      {businessMode && <Invitations canAct={viewer.canAct} />}

      <Account canAct={viewer.canAct} wallet={viewer.address} />

      {p.vault && (
        <p className="text-caption text-muted">
          <AddressLink address={p.vault} label={`Your vault on the ${NETWORK_NAME} explorer`} />
        </p>
      )}
    </>
  );
}
