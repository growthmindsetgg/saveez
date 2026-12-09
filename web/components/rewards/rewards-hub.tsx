"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useGameInput } from "@/components/app/progress-card";
import { BadgeIcon, RewardDisc, XpBar, gameState, streakLine } from "@/components/fx/game-ui";
import { History, Leaderboards, Rules, WeekBreakdown, LONG_FMT, useNowMs } from "@/components/points/points-view";
import { usePointsMeta, useWalletPoints } from "@/components/points/use-points";
import { useViewer } from "@/components/providers";
import { buttonClass } from "@/components/styles";
import { Badge, Button, Card, Empty, KpiTile, Notice, PageHeader, Skeleton, TestDataBadge, cx } from "@/components/ui";
import { ConnectButton } from "@/components/wallet/connect-button";
import type { GameInput } from "@/lib/game";
import type { PointsMeta, WalletPoints } from "@/lib/points/api-types";
import { NEEDS_DATABASE, NOT_STARTED, POINTS_DISCLAIMER, TESTNET_POINTS_NOTE } from "@/lib/points/copy";
import { MAX_ACTIONS_PER_CATEGORY } from "@/lib/points/rules";
import { badgeBoard, progressText, type BoardBadge } from "@/lib/rewards/badges";
import { weekCountdown, weeklyQuests, type Quest } from "@/lib/rewards/quests";
import { useGifts } from "@/lib/gifts/useGifts";
import { usePortfolio } from "@/lib/usePortfolio";
import { HowXp } from "./how-xp";
import { ClaimStamp } from "./claim-stamp";
import { useBadgeClaims } from "./use-badge-claims";

/*
 * /points, the Rewards hub: XP (your lifetime level, from the chain), badges (milestones: yours, ready to claim
 * and next up, with exactly what to do) and weekly points (quests, this week, the leaderboards). One page, one
 * showpiece (the level card in vault material, FINISH-LAYER R5). Calm next to money: no number ever moves or
 * hides; the only motion is the short claim moment on a badge coin, and none under reduced motion.
 * Points and claims have no cash value and are not a token. Nothing here moves money.
 */

const num = (n: number) => n.toLocaleString("en-US");
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const LINK = "hit font-medium text-brand-ink underline decoration-brand-ink/30 underline-offset-2 hover:decoration-brand-ink";

type XpState = "none" | "loading" | "error" | "ready";
type WeekState = "loading" | "error" | "off" | "not-started" | "none" | "ready";

/* ------------------------------------------------------------------------------------------------
   Header: level card, streak, this week
------------------------------------------------------------------------------------------------ */

function LevelCard({ state, input, owned, onRetry }: { state: XpState; input: GameInput; owned: BoardBadge[]; onRetry: () => void }) {
  const g = useMemo(() => gameState(input), [input]);
  const ready = state === "ready";
  const value =
    state === "ready" ? (
      <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-display-2">Level {g.level}</span>
        <span className="text-title font-medium text-ink-soft">{g.title}</span>
      </span>
    ) : state === "none" ? (
      "Connect a wallet"
    ) : state === "error" ? (
      "Not available"
    ) : (
      <Skeleton className="h-9 w-48 opacity-30" label="Loading your level" />
    );
  return (
    <KpiTile
      material="vault"
      className={cx("min-h-44 lg:col-span-1", !ready && "vault-busy")}
      label="Your level"
      icon={<BadgeIcon icon="crown" size={16} />}
      value={value}
      sub={
        ready ? (
          <span className="block">
            <XpBar progress={g.progress} xp={g.xp} ceil={g.ceil} />
            <span className="mt-1 block text-caption text-muted">
              {num(Math.max(0, g.ceil - g.xp))} XP to level {g.level + 1}. XP grows with what you hold and run.
            </span>
          </span>
        ) : state === "error" ? (
          <span className="block">
            We could not read your wallet. This is not a zero.{" "}
            <button type="button" onClick={onRetry} className={LINK}>
              Try again
            </button>
          </span>
        ) : state === "none" ? (
          <span className="block">Your level is worked out from what your wallet holds and runs on chain.</span>
        ) : undefined
      }
      aside={
        ready && owned.length > 0 ? (
          <span className="flex items-center justify-end gap-1.5" aria-label={`${owned.length} badges yours`}>
            {owned.slice(0, 5).map((b) => (
              <RewardDisc key={b.badge.id} icon={b.badge.icon} state="owned" size={32} />
            ))}
          </span>
        ) : undefined
      }
    />
  );
}

function StreakTile({ state, input }: { state: XpState; input: GameInput }) {
  const ready = state === "ready";
  return (
    <KpiTile
      label="Streak"
      icon={<BadgeIcon icon="flame" size={16} />}
      value={ready ? streakLine(input) : state === "loading" ? <Skeleton className="h-7 w-32" /> : state === "error" ? "Not available" : "No wallet"}
      sub={
        ready ? (
          <span className="block">
            Your best plan, on schedule. <span className="tabular-nums">{num(input.sipRuns)}</span> recurring {input.sipRuns === 1 ? "buy" : "buys"} so far.
          </span>
        ) : (
          <span className="block">Recurring buys in a row, from the chain.</span>
        )
      }
    />
  );
}

function weekValue(state: WeekState, w: WalletPoints | undefined, meta: PointsMeta | undefined) {
  if (state === "ready") return `${num(w?.thisWeek?.points ?? 0)} ${meta?.network.testnet ? "test points" : "points"}`;
  if (state === "loading") return <Skeleton className="h-7 w-32" label="Loading your points" />;
  if (state === "none") return "No wallet";
  if (state === "off") return "Not available here";
  if (state === "not-started") return "Not started";
  return "Not available";
}

function WeekTile({ state, w, meta, now }: { state: WeekState; w: WalletPoints | undefined; meta: PointsMeta | undefined; now: number }) {
  const end = meta?.currentEpoch?.endsAt;
  const left = end && now ? weekCountdown(Date.parse(end), now) : null;
  return (
    <KpiTile
      label="This week"
      icon={<BadgeIcon icon="spark" size={16} />}
      value={weekValue(state, w, meta)}
      sub={
        state === "ready" ? (
          <span className="block">
            {w?.lastWeek ? (
              <>
                Last week: <span className="tabular-nums text-ink">{num(w.lastWeek.points)}</span>.{" "}
              </>
            ) : null}
            {left ? `${left}.` : "Updated daily."}
          </span>
        ) : state === "off" ? (
          <span className="block">Not switched on yet.</span>
        ) : state === "error" ? (
          <span className="block">We could not read your points. This is not a zero.</span>
        ) : state === "none" ? (
          <span className="block">Connect to see what you did this week.</span>
        ) : state === "not-started" ? (
          <span className="block">{NOT_STARTED(meta?.firstEpochStartsAt ? LONG_FMT.format(new Date(meta.firstEpochStartsAt)) : null)}</span>
        ) : undefined
      }
    />
  );
}

function Legend() {
  const items: { icon: Parameters<typeof BadgeIcon>[0]["icon"]; term: string; text: string }[] = [
    { icon: "crown", term: "XP", text: "your lifetime level." },
    { icon: "spark", term: "Points", text: "what you did this week." },
    { icon: "shield", term: "Badges", text: "milestones." },
  ];
  return (
    <ul aria-label="What each one means" className="flex flex-wrap gap-x-6 gap-y-2 px-1 text-small text-muted">
      {items.map((it) => (
        <li key={it.term} className="inline-flex items-center gap-2">
          <span aria-hidden className="text-icon-quiet">
            <BadgeIcon icon={it.icon} size={16} />
          </span>
          <span>
            <span className="font-semibold text-ink">{it.term}:</span> {it.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------------------------------------
   Badges
------------------------------------------------------------------------------------------------ */

function SectionLabel({ children, count }: { children: ReactNode; count?: number }) {
  return (
    <h3 className="flex items-center gap-2 text-small font-semibold text-ink">
      {children}
      {count !== undefined && <span className="tabular-nums font-medium text-muted">{count}</span>}
    </h3>
  );
}

function ClaimTile({ b, onClaim, busy }: { b: BoardBadge; onClaim: (b: BoardBadge) => void; busy: boolean }) {
  return (
    <li className="surface-card flex items-center gap-4 rounded-lg p-4">
      <RewardDisc icon={b.badge.icon} state="claimable" size={56} />
      <span className="min-w-0 flex-1">
        <span className="block text-body font-semibold text-ink">{b.badge.name}</span>
        <span className="mt-0.5 block text-caption text-muted">You did it: {b.badge.how.charAt(0).toLowerCase() + b.badge.how.slice(1)}.</span>
      </span>
      <Button size="sm" disabled={busy} onClick={() => onClaim(b)} aria-label={`Claim the ${b.badge.name} badge`}>
        Claim
      </Button>
    </li>
  );
}

function OwnedTile({ b, fresh }: { b: BoardBadge; fresh: boolean }) {
  return (
    <li className="flex flex-col items-center text-center">
      <ClaimStamp play={fresh}>
        <RewardDisc icon={b.badge.icon} state="owned" size={56} />
      </ClaimStamp>
      <span className="mt-2 text-small font-medium text-ink">{b.badge.name}</span>
      <span className="mt-0.5 text-caption text-muted">{b.claimedAt ? `Claimed ${DAY.format(new Date(b.claimedAt))}` : "Earned"}</span>
    </li>
  );
}

function LockedRow({ b }: { b: BoardBadge }) {
  const g = b.guide;
  return (
    <li className="grid grid-cols-[44px_minmax(0,1fr)] items-start gap-x-3 gap-y-3 py-4 sm:grid-cols-[44px_minmax(0,1fr)_auto] sm:items-center">
      <RewardDisc icon={b.badge.icon} state="locked" size={44} progress={b.progress?.ratio ?? null} />
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-small font-semibold text-ink">{b.badge.name}</span>
          {b.progress && <span className="text-caption font-medium tabular-nums text-ink-soft">{progressText(b.progress)}</span>}
          {b.heldBefore && <Badge tone="neutral">Held before</Badge>}
        </span>
        <span className="mt-0.5 block text-caption text-muted">{g?.todo ?? b.badge.how}</span>
      </span>
      {g && (
        <span className="col-start-2 flex flex-wrap gap-2 sm:col-start-3">
          <Link href={g.href} className={buttonClass("secondary", "sm")}>
            {g.cta}
          </Link>
          {g.alt && (
            <Link href={g.alt.href} className={buttonClass("ghost", "sm")}>
              {g.alt.cta}
            </Link>
          )}
        </span>
      )}
    </li>
  );
}

function BadgesCard({ state, input, claimsHook, readOnly }: { state: XpState; input: GameInput; claimsHook: ReturnType<typeof useBadgeClaims>; readOnly: boolean }) {
  const { claims, loaded, claim, mode, canSignIn, signIn, signingIn, signInError } = claimsHook;
  const ready = state === "ready" && loaded;
  const board = useMemo(() => badgeBoard(input, claims), [input, claims]);
  const [fresh, setFresh] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");

  async function onClaim(list: BoardBadge[]) {
    if (busy || list.length === 0) return;
    setBusy(true);
    const ids = list.map((b) => b.badge.id);
    setFresh((f) => [...f, ...ids]);
    await claim(ids);
    setSaid(list.length === 1 ? `Badge claimed: ${list[0].badge.name}.` : `${list.length} badges claimed.`);
    setBusy(false);
  }

  const earnedCount = board.owned.length + board.claimable.length;
  return (
    <Card
      title="Badges"
      badge={ready ? <Badge tone="neutral">{`${earnedCount} of ${board.total} earned`}</Badge> : undefined}
      action={
        ready && board.claimable.length > 1 ? (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => onClaim(board.claimable)}>
            Claim all {board.claimable.length}
          </Button>
        ) : undefined
      }
    >
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
      {state === "none" ? (
        <Empty title="See your badges" action={<ConnectButton size="md" />}>
          Connect your wallet to see the badges you own, the ones ready to claim and what to do for the next one.
        </Empty>
      ) : state === "error" ? (
        <Empty title="Your badges are not available right now">We could not read your wallet. Try again in a moment. This is not a zero.</Empty>
      ) : !ready ? (
        <div className="grid grid-cols-3 gap-4 sm:grid-cols-6" role="status">
          <span className="sr-only">Loading your badges</span>
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className="flex flex-col items-center gap-2">
              <span className="block h-14 w-14 overflow-hidden rounded-full">
                <Skeleton className="h-full w-full" />
              </span>
              <Skeleton className="h-3 w-16" />
            </span>
          ))}
        </div>
      ) : (
        <div className="space-y-7">
          {board.claimable.length > 0 && (
            <section aria-label="Ready to claim" className="space-y-3">
              <SectionLabel count={board.claimable.length}>Ready to claim</SectionLabel>
              <ul className="grid gap-3 md:grid-cols-2">
                {board.claimable.map((b) => (
                  <ClaimTile key={b.badge.id} b={b} busy={busy} onClaim={(x) => onClaim([x])} />
                ))}
              </ul>
            </section>
          )}

          <section aria-label="Yours" className="space-y-4">
            <SectionLabel count={board.owned.length}>Yours</SectionLabel>
            {board.owned.length === 0 ? (
              <p className="text-small text-muted">
                {board.claimable.length > 0
                  ? "Claim a badge above and it lands here."
                  : "No badges yet. The first one is one buy away."}
              </p>
            ) : (
              <ul className="grid grid-cols-3 gap-x-3 gap-y-6 sm:grid-cols-4 lg:grid-cols-6">
                {board.owned.map((b) => (
                  <OwnedTile key={b.badge.id} b={b} fresh={fresh.includes(b.badge.id)} />
                ))}
              </ul>
            )}
          </section>

          {board.locked.length > 0 && (
            <section aria-label="Next up">
              <SectionLabel count={board.locked.length}>Next up</SectionLabel>
              <ul className="divide-y divide-line-soft">
                {board.locked.map((b) => (
                  <LockedRow key={b.badge.id} b={b} />
                ))}
              </ul>
            </section>
          )}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line-soft pt-4 text-caption text-muted">
            <span>
              {readOnly
                ? "You are viewing another wallet: only its owner can claim."
                : `Claiming is a thank you only: no token, no money and no extra XP. ${mode === "account" ? "Your claims are saved to your account." : "Your claims are saved on this device."}`}
            </span>
            {canSignIn && (
              <button type="button" onClick={() => void signIn()} disabled={signingIn} className={LINK}>
                {signingIn ? "Check your wallet" : "Sign in to keep them on every device"}
              </button>
            )}
            {signInError && <span className="text-danger">{signInError}</span>}
          </div>
        </div>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------------------------------------
   This week: quests, points, breakdown
------------------------------------------------------------------------------------------------ */

function QuestRow({ q }: { q: Quest }) {
  return (
    <li className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-3 gap-y-2.5 py-3.5 sm:grid-cols-[28px_minmax(0,1fr)_auto] sm:items-center">
      <span
        aria-hidden
        className={cx("mt-0.5 grid h-7 w-7 place-items-center rounded-full sm:mt-0", q.done ? "disc-face bg-outline text-brand" : "border border-line bg-surface text-icon-quiet")}
      >
        {q.done ? (
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3.5 8.5 6.5 11.5 12.5 5" />
          </svg>
        ) : (
          <span className="h-1.5 w-1.5 rounded-full bg-current" />
        )}
      </span>
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cx("text-small font-semibold", q.done ? "text-ink-soft" : "text-ink")}>{q.title}</span>
          <Badge tone="neutral">{q.worth}</Badge>
          {q.have !== null && (
            <span className="text-caption font-medium tabular-nums text-muted">
              {q.done ? "Done" : `${q.have} of ${q.need}`}
              <span className="sr-only">{q.done ? ", quest complete" : ", in progress"}</span>
            </span>
          )}
        </span>
        <span className="mt-0.5 block text-caption text-muted">
          {q.optional ? `${q.optional}. ` : ""}
          {q.detail}
        </span>
      </span>
      {!q.done && (
        <span className="col-start-2 sm:col-start-3">
          <Link href={q.href} className={buttonClass("secondary", "sm")} aria-label={`${q.cta}: ${q.title}`}>
            {q.cta}
          </Link>
        </span>
      )}
    </li>
  );
}

function questNote(state: WeekState) {
  if (state === "ready") return `Updated daily, so a new action can take up to a day to show. Each kind of action counts up to ${MAX_ACTIONS_PER_CATEGORY} times a week.`;
  if (state === "none") return "Connect your wallet to see your progress.";
  if (state === "off") return "Your progress shows here once points are switched on.";
  if (state === "not-started") return "Progress shows once points start counting.";
  if (state === "error") return "Your progress is not available right now. Try again in a moment.";
  return "Loading your progress.";
}

function ThisWeekCard({ state, meta, w, now, hasPlan }: { state: WeekState; meta: PointsMeta | undefined; w: WalletPoints | undefined; now: number; hasPlan: boolean }) {
  const quests = weeklyQuests({ breakdown: state === "ready" ? (w?.thisWeek?.breakdown ?? null) : undefined, hasPlan });
  const done = quests.filter((q) => q.done).length;
  const end = meta?.currentEpoch?.endsAt;
  const left = end && now ? weekCountdown(Date.parse(end), now) : null;
  const unit = meta?.network.testnet ? "test points" : "points";
  return (
    <Card
      title="This week"
      badge={meta?.network.testnet ? <TestDataBadge>Test points</TestDataBadge> : undefined}
      action={left ? <span className="text-caption font-medium tabular-nums text-muted">{left}</span> : undefined}
    >
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-8">
        <section aria-label="Quests">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <SectionLabel>Quests</SectionLabel>
            {state === "ready" && (
              <span className="text-caption tabular-nums text-muted">
                {done} of {quests.length} done
              </span>
            )}
          </div>
          <ul className="divide-y divide-line-soft">
            {quests.map((q) => (
              <QuestRow key={q.id} q={q} />
            ))}
          </ul>
          <p className="mt-2 text-caption text-muted">{questNote(state)}</p>
        </section>

        <aside aria-label="Your points" className="rounded-lg bg-sunken p-4">
          <dl className="grid grid-cols-2 gap-4">
            <div>
              <dt className="text-caption text-muted">This week</dt>
              <dd className="figure mt-1 text-title text-ink">{state === "ready" ? num(w?.thisWeek?.points ?? 0) : state === "loading" ? <Skeleton className="h-7 w-14" /> : "-"}</dd>
            </div>
            <div>
              <dt className="text-caption text-muted">Last week</dt>
              <dd className="figure mt-1 text-title text-ink">{state === "ready" ? (w?.lastWeek ? num(w.lastWeek.points) : "None") : state === "loading" ? <Skeleton className="h-7 w-14" /> : "-"}</dd>
            </div>
          </dl>
          <p className="mt-3 text-caption text-muted">
            In {unit}.{" "}
            {end ? `The week closes ${LONG_FMT.format(new Date(end))} at 00:00 UTC.` : "Weeks run Monday to Monday, UTC."}
            {state === "ready" && w?.thisWeek ? " Provisional until then." : ""}
          </p>
          {state === "ready" && w?.thisWeek?.breakdown && (
            <details className="group mt-3 border-t border-line pt-3">
              <summary className="hit flex cursor-pointer list-none items-center justify-between text-small font-medium text-ink [&::-webkit-details-marker]:hidden">
                What counted
                <Chevron />
              </summary>
              <div className="mt-2">
                <WeekBreakdown week={w.thisWeek} />
              </div>
            </details>
          )}
        </aside>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------------------------------------
   Collapsed sections
------------------------------------------------------------------------------------------------ */

function Chevron() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" width="16" height="16" className="shrink-0 text-muted transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none">
      <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Fold({ id, title, lead, children }: { id: string; title: string; lead?: string; children: ReactNode }) {
  return (
    <details id={id} className="group surface-card scroll-mt-24 rounded-lg">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block text-subhead font-semibold text-ink">{title}</span>
          {lead && <span className="block text-caption text-muted">{lead}</span>}
        </span>
        <Chevron />
      </summary>
      {children}
    </details>
  );
}

/** /xp redirects to /points#how-xp: open that section and bring it into view. */
function useOpenFromHash() {
  useEffect(() => {
    const open = () => {
      const id = window.location.hash.slice(1);
      if (id !== "how-xp" && id !== "how-points") return;
      const el = document.getElementById(id);
      if (el instanceof HTMLDetailsElement) {
        el.open = true;
        el.scrollIntoView({ block: "start" });
      }
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
}

/* ------------------------------------------------------------------------------------------------
   The hub
------------------------------------------------------------------------------------------------ */

export function RewardsHub() {
  const viewer = useViewer();
  const address = viewer.address;
  const p = usePortfolio(address);
  const game = useGameInput(p, address);
  // useGameInput is never `ready` while the gift read failed: show that as an error, not an endless skeleton.
  const gifts = useGifts(address);
  const claimsHook = useBadgeClaims(address, viewer.canAct);
  const metaQ = usePointsMeta();
  const meta = metaQ.data;
  const pointsOn = !!meta?.configured && !!meta.started;
  const walletQ = useWalletPoints(pointsOn ? address : undefined);
  const now = useNowMs();
  useOpenFromHash();

  const xpState: XpState = !address ? (viewer.connecting ? "loading" : "none") : game.ready ? "ready" : p.error || gifts.error ? "error" : "loading";
  const weekState: WeekState = metaQ.isPending
    ? "loading"
    : metaQ.isError || !meta
      ? "error"
      : !meta.configured
        ? "off"
        : !meta.started
          ? "not-started"
          : !address
            ? viewer.connecting
              ? "loading"
              : "none"
            : walletQ.data
              ? "ready"
              : walletQ.isError
                ? "error"
                : "loading";

  const board = useMemo(() => badgeBoard(game.input, claimsHook.claims), [game.input, claimsHook.claims]);
  const testnet = !!meta?.network.testnet;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Rewards"
        lead="Your level, your badges and this week's points, in one place."
        aside={testnet ? <TestDataBadge>Test points</TestDataBadge> : undefined}
      />

      <section aria-label="Your progress" className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <div className="md:col-span-2 lg:col-span-1">
            <LevelCard state={xpState} input={game.input} owned={xpState === "ready" && claimsHook.loaded ? board.owned : []} onRetry={p.retry} />
          </div>
          <StreakTile state={xpState} input={game.input} />
          <WeekTile state={weekState} w={walletQ.data} meta={meta} now={now} />
        </div>
        <Legend />
      </section>

      <BadgesCard state={xpState} input={game.input} claimsHook={claimsHook} readOnly={viewer.readOnly} />

      <Notice tone="info">
        {POINTS_DISCLAIMER}
        {testnet && <span className="mt-1 block">{TESTNET_POINTS_NOTE}</span>}
      </Notice>

      <ThisWeekCard state={weekState} meta={meta} w={walletQ.data} now={now} hasPlan={game.input.activePlans > 0} />

      {pointsOn && meta ? (
        <Leaderboards meta={meta} address={address} />
      ) : weekState !== "loading" ? (
        <Card title="Leaderboard">
          <Empty title={weekState === "off" ? "No leaderboard yet" : weekState === "not-started" ? "Points have not started yet" : "The leaderboard is not available right now"}>
            {weekState === "off"
              ? NEEDS_DATABASE
              : weekState === "not-started"
                ? NOT_STARTED(meta?.firstEpochStartsAt ? `${LONG_FMT.format(new Date(meta.firstEpochStartsAt))} at 00:00 UTC` : null)
                : "Try again in a moment."}
          </Empty>
        </Card>
      ) : null}

      <div className="space-y-3">
        {pointsOn && address && (
          <Fold id="your-weeks" title="Your weeks" lead="Points and rank for each finished week.">
            <div className="pb-1">
              <History
                weeks={walletQ.data?.history ?? []}
                last={walletQ.data?.lastWeek ?? null}
                state={weekState === "ready" ? "ready" : weekState === "error" ? "error" : "loading"}
                hidden={!!walletQ.data?.allTime.excludesFlagged}
                bare
              />
            </div>
          </Fold>
        )}
        <Fold id="how-points" title="How points work" lead="What counts, what each action is worth and the weekly caps.">
          <Rules />
        </Fold>
        <Fold id="how-xp" title="How XP works" lead="What earns XP, the level table and how streaks count.">
          <HowXp />
        </Fold>
      </div>
    </div>
  );
}
