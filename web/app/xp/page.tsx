import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { BadgeGrid, BadgeIcon, LevelChip } from "@/components/fx/game-ui";
import { MarketingShell, type MarketingNavItem } from "@/components/marketing-shell";
import { buttonClass } from "@/components/styles";
import { BRAND } from "@/lib/brand";
import { BADGES, EMPTY_GAME_INPUT, FIRST_PLAN_EXAMPLE, XP, gameState, xpGuide } from "@/lib/game";
import { Badge, KpiTile } from "@/components/ui";

/**
 * /xp: the always-available "How XP works" explainer. A server page with no data of its own: every
 * number, title and badge comes from lib/game.ts (xpGuide), the same rules the dashboard, the
 * onboarding tour, the agent `explain` topic "xp" and `get_progress` use, so they never drift.
 * Agents get the same content as markdown (Accept: text/markdown, or /md/xp).
 * Calm on purpose (XP-3): a display heading on the canvas, Flat lists, no Poster.
 */

export const metadata: Metadata = {
  title: "How XP works",
  description: `XP, levels, streaks and badges on ${BRAND.name}: what earns XP, the level table, how streaks count and how to unlock every badge. XP rewards habits, not amounts, and only comes from what your wallet does on chain.`,
  alternates: { canonical: "/xp" },
  openGraph: { title: `How XP works | ${BRAND.name}`, description: "What earns XP, the level table, streak rules and every badge. Habits count, amounts do not." },
};

const NAV: MarketingNavItem[] = [
  { href: "#earn", label: "What earns XP" },
  { href: "#levels", label: "Levels" },
  { href: "#streaks", label: "Streaks" },
  { href: "#badges", label: "Badges" },
];

const INLINE_LINK = "font-medium text-brand-ink underline decoration-brand-ink/30 underline-offset-2 hover:decoration-brand-ink";

function Section({ id, title, lead, children }: { id: string; title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="scroll-mt-24 font-display text-title text-ink">
        {title}
      </h2>
      {lead && <p className="mt-2 max-w-2xl text-body text-muted">{lead}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

export default function XpPage() {
  const g = xpGuide();
  // The level card (FINISH-LAYER R5, the /xp showpiece) shows the same worked example as the text: sample data.
  const ex = gameState(FIRST_PLAN_EXAMPLE);
  const planBadge = BADGES.find((b) => b.id === "autopilot")?.name;
  return (
    <MarketingShell nav={NAV} mainClassName="mx-auto w-full max-w-[1080px] space-y-12 px-4 pb-16 pt-8 sm:space-y-16 sm:px-7 sm:pt-12">
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_420px]">
      <header className="max-w-[680px]">
        <h1 className="font-display text-display-2 text-ink">How XP works</h1>
        <p className="mt-3 text-subhead font-normal leading-relaxed text-ink-soft">{g.principle}</p>
        <p className="mt-2 text-body text-muted">{g.source}</p>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <LevelChip level={g.example.level} title={g.example.title} />
          <span className="text-small text-muted">
            Example: {g.example.what.toLowerCase()} is <span className="figure text-ink">{g.example.xp} XP</span>.
          </span>
        </div>
      </header>
      <KpiTile
        material="vault"
        label="Example level"
        icon={<BadgeIcon icon="crown" size={16} />}
        value={`Level ${ex.level}, ${ex.title}`}
        sub={
          <span className="block">
            <span
              className="block h-2 overflow-hidden rounded-full bg-data-empty"
              role="progressbar"
              aria-label="Example experience points to the next level"
              aria-valuemin={0}
              aria-valuemax={ex.ceil}
              aria-valuenow={ex.xp}
            >
              <span className="gloss-pill block h-full rounded-full bg-data-1" style={{ width: `${Math.round(Math.min(1, Math.max(0, ex.progress)) * 100)}%` }} />
            </span>
            <span className="mt-2 block tabular-nums">
              {ex.xp.toLocaleString("en-US")} / {ex.ceil.toLocaleString("en-US")} XP
            </span>
          </span>
        }
        delta={
          <Badge tone="warn" dot>
            Sample data
          </Badge>
        }
      />
      </div>

      <Section id="earn" title="What earns XP" lead="Five things count. Every one of them is read from the blockchain for your wallet.">
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface shadow-xs">
          {g.rules.map((r) => (
            <li key={r.key} className="grid grid-cols-[4rem_minmax(0,1fr)] gap-4 p-4 sm:px-6">
              <span className="figure text-subhead text-ink">+{r.xp}</span>
              <span className="min-w-0">
                <span className="block text-body font-semibold text-ink">XP for {r.per}</span>
                <span className="mt-1 block text-small text-muted">{r.how}</span>
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="levels" title="Levels and titles" lead={g.levels.rule}>
        <div className="overflow-x-auto rounded-lg border border-line bg-surface shadow-xs">
          <table className="dtable min-w-[300px]">
            <caption className="sr-only">Total XP each level starts at, and its title</caption>
            <thead>
              <tr>
                <th scope="col">Level</th>
                <th scope="col" className="r">
                  Starts at
                </th>
                <th scope="col">Title</th>
              </tr>
            </thead>
            <tbody>
              {g.levels.table.map((l) => (
                <tr key={l.level}>
                  <td className="figure">{l.level}</td>
                  <td className="figure r">{l.startsAt.toLocaleString("en-US")} XP</td>
                  <td className="font-medium">{l.title}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-small text-muted">
          Titles: {g.titles.map((t) => `${t.title} (level ${t.fromLevel}${t.andAbove ? " and above" : ""})`).join(", ")}.
        </p>
      </Section>

      <Section id="streaks" title="Streaks" lead={`Every buy in your current streak adds ${XP.perStreak} XP, on top of the ${XP.perRun} XP each buy earns.`}>
        <ul className="max-w-3xl space-y-3">
          {g.streak.rules.map((rule) => (
            <li key={rule} className="flex gap-3 text-body leading-snug text-ink-soft">
              <span aria-hidden className="mt-0.5 shrink-0 text-muted">
                <BadgeIcon icon="flame" size={18} />
              </span>
              {rule}
            </li>
          ))}
        </ul>
      </Section>

      <Section id="badges" title="Badges" lead={`Each badge adds ${XP.perBadge} XP once it is unlocked. This is how they look before you start.`}>
        <BadgeGrid input={EMPTY_GAME_INPUT} discs />
      </Section>

      <section aria-labelledby="quest" className="rounded-lg border border-line bg-surface p-5 shadow-sm sm:p-6">
        <h2 id="quest" className="font-display text-title text-ink">
          XP comes from real actions only
        </h2>
        <p className="mt-2 max-w-2xl text-body text-muted">
          Nothing here can be bought, and reading this page gives no XP. Start a recurring plan and the XP for the plan
          {planBadge ? ` and the ${planBadge} badge` : ""} shows up once it is on chain.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link href="/invest" className={buttonClass("primary", "lg")}>
            Start your first plan
          </Link>
          <Link href="/start" className={buttonClass("secondary", "lg")}>
            Get started
          </Link>
        </div>
      </section>

      <Section id="agents" title="For AI agents" lead="Agents read the same rules.">
        <ul className="max-w-3xl list-disc space-y-2 pl-5 text-body text-ink-soft">
          <li>
            <code className="font-mono text-small">explain</code> with topic <code className="font-mono text-small">xp</code> returns these rules as text and as data.
          </li>
          <li>
            <code className="font-mono text-small">get_progress</code> with a wallet returns its level, XP, next level, streak and badges, from public on-chain data.
          </li>
          <li>
            This page as markdown:{" "}
            {/* A route handler that answers text/markdown, not a page: a plain link, never a client-side navigation. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a className={INLINE_LINK} href="/md/xp">
              /md/xp
            </a>
            . Setup:{" "}
            <Link className={INLINE_LINK} href="/agents">
              connect your agent
            </Link>
            .
          </li>
        </ul>
      </Section>
    </MarketingShell>
  );
}
