import Link from "next/link";
import { BadgeIcon } from "@/components/fx/game-ui";
import { XP, xpGuide } from "@/lib/game";

const INLINE_LINK = "font-medium text-brand-ink underline decoration-brand-ink/30 underline-offset-2 hover:decoration-brand-ink";

/**
 * "How XP works", the rules the old /xp page showed (it now redirects here). Every number and title comes
 * from lib/game.ts (xpGuide), the same rules the dashboard, the tour and the agent `explain` topic "xp" use.
 * Agents keep the markdown version at /md/xp (and /xp with Accept: text/markdown).
 */
export function HowXp() {
  const g = xpGuide();
  return (
    <div className="space-y-6 px-4 pb-5 sm:px-5">
      <div className="max-w-3xl space-y-2">
        <p className="text-body text-ink-soft">{g.principle}</p>
        <p className="text-small text-muted">{g.source}</p>
      </div>

      <div>
        <h3 className="text-small font-semibold text-ink">What earns XP</h3>
        <ul className="mt-2 divide-y divide-line-soft rounded-md border border-line">
          {g.rules.map((r) => (
            <li key={r.key} className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-3 px-3 py-2.5 sm:px-4">
              <span className="figure text-body text-ink">+{r.xp}</span>
              <span className="min-w-0">
                <span className="block text-small font-medium text-ink">XP for {r.per}</span>
                <span className="mt-0.5 block text-caption text-muted">{r.how}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <h3 className="text-small font-semibold text-ink">Levels and titles</h3>
          <p className="mt-1 text-caption text-muted">{g.levels.rule}</p>
          <div className="mt-2 overflow-x-auto rounded-md border border-line">
            <table className="dtable min-w-[280px]">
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
        </div>
        <div>
          <h3 className="text-small font-semibold text-ink">Streaks</h3>
          <p className="mt-1 text-caption text-muted">
            Every buy in your current streak adds {XP.perStreak} XP, on top of the {XP.perRun} XP each buy earns.
          </p>
          <ul className="mt-3 space-y-2.5">
            {g.streak.rules.map((rule) => (
              <li key={rule} className="flex gap-2.5 text-small leading-snug text-ink-soft">
                <span aria-hidden className="mt-0.5 shrink-0 text-muted">
                  <BadgeIcon icon="flame" size={16} />
                </span>
                {rule}
              </li>
            ))}
          </ul>
          <p className="mt-4 text-caption text-muted">Each badge adds {XP.perBadge} XP once it is earned. Claiming it adds nothing more.</p>
        </div>
      </div>

      <p className="text-caption text-muted">
        For AI agents: <code className="font-mono">explain</code> with topic <code className="font-mono">xp</code> and{" "}
        <code className="font-mono">get_progress</code> read the same rules. As markdown:{" "}
        {/* A route handler that answers text/markdown, not a page: a plain link. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a className={INLINE_LINK} href="/md/xp">
          /md/xp
        </a>
        . Setup:{" "}
        <Link className={INLINE_LINK} href="/agents">
          connect your agent
        </Link>
        .
      </p>
    </div>
  );
}
