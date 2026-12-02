"use client";

import { PrivatePaySetup, PrivatePayWaiting } from "@/components/private-collect";
import { GiftWaitingCard } from "@/components/gifts/gift-waiting";
import { useGameInput } from "@/components/app/progress-card";
import { AchievementToasts, ProgressSummary } from "@/components/fx/game-ui";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAccount, useConnect } from "wagmi";
import { legOf } from "@/components/collateral-basket";
import { useViewer } from "@/components/providers";
import {
  AddressLink,
  AssetIcon,
  AssetStack,
  Badge,
  Button,
  Card,
  Empty,
  Field,
  HealthMeter,
  InfoTip,
  LabelTip,
  Money,
  PageHeader,
  Row,
  Skeleton,
  SplitBar,
  Stat,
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
import { nextBuyTime } from "@/lib/plan-status";
import { saveUsername, useAccountState, useAttendance, useLastDays, useNames } from "@/lib/useAccount";
import { InvitationList } from "@/components/business/invitations";
import { usePortfolio, type Portfolio } from "@/lib/usePortfolio";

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
const healthTone = (h: number | undefined) => (h === undefined ? undefined : h < 1 ? "danger" : h < 1.25 ? "warn" : "grow");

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

/** Signed change in dollars and percent: what it is worth now against what went in. "-" when nothing went in. */
function signedChange(now: bigint, putIn: bigint) {
  if (putIn === 0n) return undefined;
  const diff = now - putIn;
  const up = diff >= 0n;
  const pct = Math.abs(Number((diff * 10_000n) / putIn) / 100);
  const sign = up ? "+" : "−";
  return { up, dollars: `${sign}$${fmtUsdc(up ? diff : -diff)}`, pct: `${sign}${pct.toFixed(1)}%` };
}

function Change({ now, putIn }: { now: bigint; putIn: bigint }) {
  const c = signedChange(now, putIn);
  if (!c) return <span className="text-muted">-</span>;
  return (
    <span className={cx("tabular-nums", c.up ? "text-grow" : "text-danger")}>
      {c.dollars} ({c.pct})
    </span>
  );
}

/** One row's return. "-" while the price is missing or when nothing was bought (a gift), so it never reads as a loss. */
function ReturnCell({ value, putIn, priced, stacked = true }: { value: bigint; putIn: bigint; priced: boolean; stacked?: boolean }) {
  const c = priced ? signedChange(value, putIn) : undefined;
  if (!c) return <span className="text-muted">-</span>;
  return (
    <span className={cx("tabular-nums", c.up ? "text-grow" : "text-danger")}>
      {c.dollars}
      {stacked ? <span className="block text-caption">{c.pct}</span> : <> ({c.pct})</>}
    </span>
  );
}

/** Connect button for the visitor empty state, the same first-connector flow as the header's wallet button. */
function ConnectWallet() {
  const { connectors, connect, isPending, error } = useConnect();
  const connector = connectors[0];
  return (
    <div>
      <Button disabled={isPending || !connector} onClick={() => connector && connect({ connector })}>
        {isPending ? "Connecting…" : "Connect wallet"}
      </Button>
      {(error || !connector) && (
        <p className="mt-2 text-caption text-danger" role="alert">
          No wallet found. Install a browser wallet such as Coinbase Wallet or MetaMask.
        </p>
      )}
    </div>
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

  if (!session.configured)
    return (
      <Card title="Your account">
        <p className="text-small text-muted">Sign-in is not available right now. Your money does not depend on it.</p>
      </Card>
    );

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
      action={
        account.role ? (
          <Link href="/start" className="hit text-small font-semibold text-ink hover:text-brand-ink">
            {account.role === "individual" ? "Personal" : account.role === "owner" ? "Business owner" : "Team member"} · change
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
                {/* Not the page's chartreuse primary: that is "Start a SIP" at the top. */}
                <Button size="sm" variant={checkedToday ? "secondary" : "ink"} disabled={checkedToday} onClick={attendance.checkIn}>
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
        <Link href="/pay" className="hit text-small font-semibold text-ink hover:text-brand-ink">
          {legs.length ? "Edit plan" : "Set a plan"}
        </Link>
      }
    >
      {legs.length === 0 ? (
        <p className="text-small text-muted">No payday plan yet. Choose a share of every salary on Payday.</p>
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
          <Row key={`s${s.id}`} label={`${names.display(s.employer)} · ${intervalLabel(s.interval)}`}>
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

function RecurringCard({ p, now }: { p: Portfolio; now: number }) {
  const recurring = p.positions.filter((x) => x.recurring);
  return (
    <Card
      title="Recurring buys"
      action={
        <Link href="/invest" className="hit text-small font-semibold text-ink hover:text-brand-ink">
          {recurring.length ? "Manage" : "Start one"}
        </Link>
      }
    >
      {recurring.length === 0 ? (
        <p className="text-small text-muted">No recurring buys yet. A plan buys the same amount on a schedule and ends by itself.</p>
      ) : (
        <ul className="divide-y divide-line-soft">
          {recurring.map((x) => (
            <li key={x.asset.symbol} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
              <div className="flex min-w-0 items-center gap-3">
                <AssetIcon asset={x.asset} size={32} />
                <div className="min-w-0">
                  <div className="truncate text-small font-semibold text-ink">{x.asset.name}</div>
                  <div className="text-caption text-muted">
                    {intervalLabel(x.recurring!.interval)} · next {now > 0 ? until(nextBuyTime(x.recurring!.nextBuyAt, x.recurring!.interval, now), now) : "…"} · {x.recurring!.buysLeft} left
                    {x.runsDone > 0 && ` · ${x.runsDone} done`}
                  </div>
                </div>
              </div>
              <div className="figure shrink-0 text-small text-ink">
                {fmtUsdc(x.recurring!.usdcPerBuy)} {CASH.symbol}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function LoanCard({ p, health, available, rate }: { p: Portfolio; health: number | undefined; available: bigint; rate: number }) {
  const loans = p.positions.filter((x) => x.debt > 0n).sort((a, b) => (b.debt > a.debt ? 1 : -1));
  const backing = p.positions.filter((x) => x.collateral > 0n).sort((a, b) => (b.value > a.value ? 1 : -1));
  return (
    <Card
      title="Loan"
      action={
        <span className="flex items-center gap-4">
          {loans.length > 0 && (
            <Link href="/risk" className="hit text-small font-semibold text-muted hover:text-ink">
              Stress test
            </Link>
          )}
          <Link href={loans.length ? "/borrow?tab=repay" : "/borrow"} className="hit text-small font-semibold text-ink hover:text-brand-ink">
            {loans.length ? "Repay" : "Borrow"}
          </Link>
        </span>
      }
    >
      {loans.length === 0 ? (
        <>
          <p className="text-subhead font-semibold text-muted">No loan</p>
          <p className="mt-1 text-small text-muted">You can borrow {CASH.symbol} against some assets instead of selling them. It is optional.</p>
          {available > 0n && (
            <div className="mt-3">
              <Row label="Available to borrow" tip={`How much ${CASH.symbol} you can borrow now against what you locked, within your borrow limit.`}>
                ${fmtUsdc(available)}
              </Row>
            </div>
          )}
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
            <Row label="Borrow rate" tip={`Morpho interest plus the ${BRAND.name} fee of ${Number(BORROW_FEE_BPS) / 100}% a year. It moves with how much of the market is lent out.`}>
              {rate.toFixed(2)}% a year, variable
            </Row>
            <Row label="Available to borrow">${fmtUsdc(available)}</Row>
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
  const { status: walletStatus } = useAccount();
  const p = usePortfolio(viewer.address);
  const names = useNames([viewer.address]);
  const now = useNow();
  const cash = p.earning + p.vaultUsdc;
  const netWorth = p.totalAssetValue + cash - p.totalDebt;
  const held = p.positions.filter((x) => x.idle + x.collateral > 0n).sort((a, b) => (b.value > a.value ? 1 : b.value < a.value ? -1 : 0));
  const name = names.nameOf(viewer.address);
  const loading = !!viewer.address && p.loading;
  const hasLoan = p.totalDebt > 0n;

  // Whole basket, the same numbers the Borrow page shows.
  const borrowable = p.positions.filter((x) => x.asset.borrowable);
  const basket = summarize(borrowable.map((x) => legOf(x)), p.borrowCapBps);
  const health = healthNum(basket.health);
  const debtSum = p.positions.reduce((a, x) => a + x.debt, 0n);
  const morpho = debtSum > 0n ? p.positions.reduce((a, x) => a + apyPpm(x.ratePerSecond) * Number(x.debt), 0) / Number(debtSum) / 10_000 : 0;
  const rate = morpho + Number(BORROW_FEE_BPS) / 100;
  const splitOf = (token: string) => p.sipPlan.find((l) => l.asset.toLowerCase() === token.toLowerCase())?.bps;
  const showSplit = businessMode || p.sipPlan.length > 0;
  const money = (v: bigint) => (loading ? <Skeleton className="h-7 w-24 rounded-xs" /> : <Money value={v} static dimCents />);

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

  const lead = businessMode ? "What your pay has bought." : "What you hold and what runs next.";
  const title = name ? `Hello, ${name}` : "Portfolio";

  // No wallet and no "?view=" address: one empty state instead of $0.00 figures and empty cards (DB-2).
  // While wagmi reconnects a returning wallet, a quiet placeholder instead, so the empty state never flashes.
  if (!viewer.address) {
    const reconnecting = walletStatus === "reconnecting";
    return (
      <>
        <PageHeader title="Portfolio" lead={lead} />
        {reconnecting ? (
          <Skeleton className="h-48 rounded-lg" label="Connecting your wallet" />
        ) : (
          <Card>
            <h2 className="text-heading font-semibold text-ink">See your portfolio</h2>
            <p className="mt-1 max-w-[60ch] text-body text-muted">Connect a wallet to see what you hold, your plans and your next buy.</p>
            <div className="mt-6 flex flex-wrap items-start gap-3">
              <ConnectWallet />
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

      <PageHeader title={title} lead={lead} />

      {/* The one hero Block on this screen: the portfolio total, and the one primary button (DB-1, DB-4). */}
      <Card variant="block">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <div className="text-small font-medium text-muted">
              <LabelTip label="Net worth" tip="Assets plus cash in your vault, minus your loan." />
            </div>
            <div className="figure mt-2 break-words text-display-1 text-ink">
              {loading ? <Skeleton className="h-12 w-56 rounded-xs" label="Loading your portfolio" /> : <Money value={netWorth} dimCents />}
            </div>
            {p.totalPutIn > 0n && (
              <p className="mt-2 text-small text-muted">
                <Change now={p.totalAssetValue} putIn={p.totalPutIn} /> on{" "}
                <LabelTip
                  label={`$${fmtUsdc(p.totalPutIn)} invested`}
                  tip={`${CASH.symbol} you put in through buys and payday shares, before fees. It never goes down, so assets you withdraw show as a loss here.`}
                />
              </p>
            )}
          </div>

          {viewer.canAct && (
            <div className="grid gap-2 sm:flex sm:flex-wrap sm:items-center lg:justify-end">
              <Link href="/invest" className={buttonClass("primary", "md", "w-full sm:w-auto")}>
                Start a SIP
              </Link>
              <div className="grid auto-cols-fr grid-flow-col gap-2 sm:flex">
                <Link href="/invest?mode=once" className={buttonClass("secondary", "md")}>
                  Buy once
                </Link>
                {SELL_ROUTER && (
                  <Link href="/sell" className={buttonClass("secondary", "md")}>
                    Sell
                  </Link>
                )}
                {hasLoan && (
                  <Link href="/borrow?tab=repay" className={buttonClass("secondary", "md")}>
                    Repay
                  </Link>
                )}
              </div>
            </div>
          )}
        </div>

        <section aria-label="Summary" className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-line pt-4 sm:grid-cols-3 sm:pt-6">
          {hasLoan ? (
            <>
              <Stat label="Loan" value={money(p.totalDebt)} hint={`${CASH.symbol} at ${rate.toFixed(2)}% a year`} />
              <Stat
                label="Health"
                tip="How safe your loan is. Healthy above 1.25. At 1.00, part of your collateral can be sold to repay the loan."
                value={health !== undefined ? health.toFixed(2) : "-"}
                tone={healthTone(health)}
                hint="Liquidation at 1.00"
              />
              <Stat
                label="Available to borrow"
                tip={`How much more ${CASH.symbol} you can borrow now, within your borrow limit.`}
                value={money(basket.available)}
                hint={`of $${fmtUsdc(basket.limit > basket.debt ? basket.limit - basket.debt : 0n)} max`}
              />
            </>
          ) : (
            <>
              <Stat label="Assets" value={money(p.totalAssetValue)} hint={`${held.length} ${held.length === 1 ? "asset" : "assets"} in your vault`} />
              <Stat
                label="Plans running"
                tip="Recurring buys that are still running, plus your payday split if you have one."
                value={loading ? <Skeleton className="h-7 w-10 rounded-xs" /> : game.input.activePlans}
              />
              {nextBuy === undefined && nextPayday !== undefined ? (
                <Stat label="Next payday" tip="Your payday split buys into your vault when you claim that salary." value={dayLabel(nextPayday, now)} hint={until(nextPayday, now)} />
              ) : (
                <Stat
                  label="Next buy"
                  value={nextBuy !== undefined ? dayLabel(nextBuy, now) : now === 0 && hasRecurring ? "…" : "-"}
                  hint={nextBuy !== undefined ? until(nextBuy, now) : hasRecurring ? undefined : "No recurring buy yet"}
                />
              )}
            </>
          )}
        </section>
      </Card>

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
            <Link href="/pay" className={buttonClass("ink", "md")}>
              Claim it
            </Link>
          </div>
        </Card>
      )}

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
                Assets <span className="figure text-ink">${fmtUsdc(p.totalAssetValue)}</span>
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              Cash <span className="figure text-ink">${fmtUsdc(cash)}</span>
              <InfoTip label="Cash">
                {CASH.symbol} in your vault. Earning: ${fmtUsdc(p.earning)}. Idle: ${fmtUsdc(p.vaultUsdc)}.
                {p.reservedFees > 0n && ` Not counted: $${fmtUsdc(p.reservedFees)} the vault holds for SaveEZ fees that could not be sent. Only the fee address can collect it, and only for itself.`}
              </InfoTip>
            </span>
            <span className="hidden h-4 w-px bg-line sm:block" aria-hidden />
            <span className="hidden sm:inline">
              Earning on idle {CASH.symbol}: {p.earning > 0n ? <span className="text-grow">On</span> : "Off"}
            </span>
            {p.earning === 0n && viewer.canAct && (
              <Link href="/invest" className="hidden font-semibold text-ink hover:text-brand-ink sm:inline">
                Turn on
              </Link>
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
              What you buy lands here, in a vault only you control. Start a SIP or buy once to fill it.
            </Empty>
          </div>
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden overflow-x-auto lg:block">
              <table className="dtable min-w-[720px] table-fixed">
                <colgroup>
                  <col className={showSplit ? "w-[36%]" : "w-[44%]"} />
                  <col className="w-[18%]" />
                  <col className="w-[18%]" />
                  <col className="w-[20%]" />
                  {showSplit && <col className="w-[8%]" />}
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">Asset</th>
                    <th scope="col" className="r">
                      Value
                    </th>
                    <th scope="col" className="r">
                      <LabelTip
                        label="Vs money put in"
                        tip={`Value now against the ${CASH.symbol} you put into this asset, before fees. It is not a cost basis: what you put in never goes down, so assets you withdraw or sell show as a loss here.`}
                      />
                    </th>
                    <th scope="col" className="r">
                      <LabelTip label="Allocation" tip="Share of your vault's asset value." />
                    </th>
                    {showSplit && (
                      <th scope="col" className="r">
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
                                <span className="truncate font-medium text-ink">{x.asset.name}</span>
                                {x.collateral > 0n && (
                                  <span title="Backs your loan. You can't withdraw it past what the loan allows.">
                                    <Badge>Collateral</Badge>
                                  </span>
                                )}
                              </div>
                              {/* The Sell link never shrinks, so a long line can never hide this exit. */}
                              <div className="flex min-w-0 items-baseline gap-1 text-caption text-muted tabular-nums">
                                <span className="min-w-0 truncate">
                                  {fmtAsset(x.idle + x.collateral, x.asset.decimals, 4)} {x.asset.symbol} at ${fmtPrice(x.price)} · {kindLabel(x.asset)}
                                </span>
                                {SELL_ROUTER && viewer.canAct && (
                                  <span className="shrink-0">
                                    {"· "}
                                    <Link href={`/sell?asset=${x.asset.symbol}`} className="font-semibold text-ink hover:text-brand-ink" aria-label={`Sell ${x.asset.name}`}>
                                      Sell
                                    </Link>
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="r">
                          <span className="figure text-ink">${fmtUsdc(x.value)}</span>
                        </td>
                        <td className="r">
                          <ReturnCell value={x.value} putIn={x.putIn} priced={x.price !== undefined} />
                        </td>
                        <td className="r">
                          <div className="flex items-center justify-end gap-3">
                            <span className="h-1 w-16 overflow-hidden rounded-xs bg-sunken" aria-hidden>
                              <i className="block h-full bg-ink/70" style={{ width: `${Math.min(100, share)}%` }} />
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
                              <Link href={`/sell?asset=${x.asset.symbol}`} className="hit font-semibold text-ink hover:text-brand-ink" aria-label={`Sell ${x.asset.name}`}>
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

      <div className="grid gap-6 lg:grid-cols-2">
        {businessMode ? <PaydayPlanCard p={p} now={now} /> : <RecurringCard p={p} now={now} />}
        <LoanCard p={p} health={health} available={basket.available} rate={rate} />
      </div>

      {businessMode && p.positions.some((x) => x.recurring) && <RecurringCard p={p} now={now} />}

      {/* Progress: one quiet row below Holdings and plans, never above the total (DB-3). Only once the
          portfolio and prices are in, so it never flashes "level 1, 0 XP" before real data. */}
      {!p.loading && p.positions.some((x) => x.price !== undefined) && <ProgressSummary input={game.input} />}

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
