import type { ReactNode } from "react";
import { Badge, Card, Notice } from "@/components/ui";
import { buttonClass } from "@/components/styles";
import type { AgentKind } from "@/lib/server/analytics/classify";
import type { Summary, Top } from "@/lib/server/analytics/read";
import { DayChart } from "./chart";

/**
 * The admin dashboard (server rendered). Shows counts and short labels only: never a hash, an id or
 * a raw value (lib/server/analytics/read.ts returns nothing else).
 */

const fmt = new Intl.NumberFormat("en-US");
const num = (n: number) => fmt.format(n);

const KIND_LABEL: Record<AgentKind, string> = { mcp: "MCP", rest: "REST", a2a: "A2A", discovery: "Discovery" };
const ACTION_LABEL: Record<string, string> = {
  plan: "SIP plan",
  buy: "Buy",
  sell: "Sell",
  limit_order: "Limit order",
  deposit: "Deposit",
  withdraw: "Withdraw",
  borrow: "Borrow",
  repay: "Repay",
  earn: "Earn",
  gift: "Gift",
  payroll: "Payroll",
  other: "Other",
};
const SOURCE_LABEL = { app: "App", chat: "Chat", agent: "Agent" } as const;

function Figure({ label, value, hint }: { label: string; value: number; hint?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[13px] text-muted">{label}</div>
      <div className="mt-1 truncate font-display text-[26px] leading-[1.1] tabular-nums tracking-[-0.02em] text-ink sm:text-[30px]">{num(value)}</div>
      {hint && <div className="mt-1 text-[12px] text-muted">{hint}</div>}
    </div>
  );
}

function Block({ title, badge, children }: { title: string; badge?: ReactNode; children: ReactNode }) {
  return (
    <Card title={title} badge={badge}>
      <div className="grid grid-cols-2 gap-x-4 gap-y-5">{children}</div>
    </Card>
  );
}

function TopList({ title, items, empty }: { title: string; items: Top; empty: string }) {
  const max = Math.max(1, ...items.map((i) => i.count));
  return (
    <div className="min-w-0">
      <h3 className="text-[13px] font-semibold text-ink-soft">{title}</h3>
      {items.length === 0 ? (
        <p className="mt-2 text-[13px] text-muted">{empty}</p>
      ) : (
        <ol className="mt-2 space-y-1.5">
          {items.map((i) => (
            <li key={i.label} className="relative overflow-hidden rounded-sm border border-line px-2.5 py-1.5">
              <span aria-hidden className="absolute inset-y-0 left-0 bg-cobalt-soft" style={{ width: `${(i.count / max) * 100}%` }} />
              <span className="relative flex items-center justify-between gap-3 text-[13px]">
                <span className="min-w-0 truncate font-mono text-ink">{i.label}</span>
                <span className="shrink-0 font-semibold tabular-nums text-ink">{num(i.count)}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

const TH = "px-3 py-2 text-left text-[12px] font-semibold text-muted";
const TD = "px-3 py-2 text-[13px] tabular-nums text-ink";

export function Dashboard({ s, generatedAt }: { s: Summary; generatedAt: string }) {
  const series = s.series;
  return (
    <div className="space-y-6">
      {s.storage === "memory" && (
        <Notice tone="warn">
          Storage not connected, numbers reset on each deploy. Without Upstash Redis each server instance keeps its own counts, so they can also be incomplete. Connect
          Upstash in Vercel (docs/ADMIN.md).
        </Notice>
      )}
      {!s.uniquesEnabled && <Notice tone="warn">ANALYTICS_SALT is not set, so unique visitors, wallets and agent clients are not counted. Page views and requests still are.</Notice>}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Block title="Visits" badge={<Badge>Humans</Badge>}>
          <Figure label="Page views today" value={s.visits.today.views} hint={s.visits.today.privateViews ? `${num(s.visits.today.privateViews)} with Do Not Track` : undefined} />
          <Figure label="Visitors today" value={s.visits.today.visitors} />
          <Figure label="Page views total" value={s.visits.total.views} hint={`Bots apart: ${num(s.bots.today)} today, ${num(s.bots.total)} total`} />
          <Figure label="Visitor-days total" value={s.visits.total.visitorDays} hint="Sum of daily visitors" />
        </Block>
        <Block title="Users" badge={<Badge>Wallets</Badge>}>
          <Figure label="Wallets today" value={s.users.today.wallets} hint={`${num(s.users.today.connects)} connects`} />
          <Figure label="New today" value={s.users.today.new} hint={`${num(s.users.today.returning)} returning`} />
          <Figure label="Wallets total" value={s.users.total.wallets} />
          <Figure label="Connects total" value={s.users.total.connects} />
        </Block>
        <Block title="Agents" badge={<Badge>MCP, REST, A2A</Badge>}>
          <Figure label="Requests today" value={s.agents.today.requests} />
          <Figure label="Clients today" value={s.agents.today.clients} />
          <Figure label="Requests total" value={s.agents.total.requests} />
          <Figure label="Client-days total" value={s.agents.total.clientDays} hint="Sum of daily clients" />
        </Block>
        <Block title="Usage" badge={<Badge>Requests</Badge>}>
          <Figure label="Chat messages today" value={s.usage.chat.today} />
          <Figure label="Markets views today" value={s.usage.marketsViews.today} />
          <Figure label="Chat messages total" value={s.usage.chat.total} />
          <Figure label="Markets views total" value={s.usage.marketsViews.total} />
        </Block>
      </div>

      <Card title="Last 30 days">
        <div className="grid gap-6 lg:grid-cols-3">
          <DayChart
            title="Visits"
            unit="page views"
            bars={series.map((p) => ({ day: p.day, value: p.views }))}
            line={series.map((p) => ({ day: p.day, value: p.visitors }))}
            lineUnit="visitors"
          />
          <DayChart title="Agents" unit="requests" bars={series.map((p) => ({ day: p.day, value: p.agents }))} />
          <DayChart title="Users" unit="wallets" bars={series.map((p) => ({ day: p.day, value: p.wallets }))} />
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Agents by kind" flush>
          <div className="overflow-x-auto pb-1">
            <table className="mt-3 w-full min-w-[420px]">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Kind</th>
                  <th className={`${TH} text-right`}>Requests today</th>
                  <th className={`${TH} text-right`}>Clients today</th>
                  <th className={`${TH} text-right`}>Requests total</th>
                </tr>
              </thead>
              <tbody>
                {(Object.keys(KIND_LABEL) as AgentKind[]).map((k) => (
                  <tr key={k} className="border-b border-line-soft last:border-0">
                    <td className={`${TD} font-semibold`}>{KIND_LABEL[k]}</td>
                    <td className={`${TD} text-right`}>{num(s.agents.today.byKind[k].requests)}</td>
                    <td className={`${TD} text-right`}>{num(s.agents.today.byKind[k].clients)}</td>
                    <td className={`${TD} text-right`}>{num(s.agents.total.byKind[k].requests)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Transactions prepared and confirmed" flush>
          <div className="overflow-x-auto pb-1">
            {s.usage.rows.length === 0 ? (
              <p className="px-4 pb-4 pt-3 text-[13px] text-muted sm:px-5">Nothing prepared yet.</p>
            ) : (
              <table className="mt-3 w-full min-w-[480px]">
                <thead>
                  <tr className="border-b border-line">
                    <th className={TH}>Action</th>
                    <th className={TH}>From</th>
                    <th className={`${TH} text-right`}>Today</th>
                    <th className={`${TH} text-right`}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {s.usage.rows.map((r) => (
                    <tr key={`${r.action}-${r.source}`} className="border-b border-line-soft last:border-0">
                      <td className={`${TD} font-semibold`}>{ACTION_LABEL[r.action] ?? r.action}</td>
                      <td className={TD}>{SOURCE_LABEL[r.source]}</td>
                      <td className={`${TD} text-right`}>
                        {num(r.today.prepared)} <span className="text-muted">/ {num(r.today.confirmed)}</span>
                      </td>
                      <td className={`${TD} text-right`}>
                        {num(r.total.prepared)} <span className="text-muted">/ {num(r.total.confirmed)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="px-4 pb-4 pt-2 text-[12px] text-muted sm:px-5">Prepared / confirmed. Agents never report confirmations, and only browsers that finish the receipt wait do.</p>
          </div>
        </Card>
      </div>

      <Card title="Top lists">
        <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
          <TopList title="Pages today" items={s.top.pagesToday} empty="No page views today." />
          <TopList title="Pages total" items={s.top.pagesTotal} empty="No page views yet." />
          <TopList title="Agent user agents today" items={s.top.agentsToday} empty="No agent requests today." />
          <TopList title="Agent user agents total" items={s.top.agentsTotal} empty="No agent requests yet." />
          <TopList title="Bot user agents today" items={s.top.botsToday} empty="No bot hits today." />
          <TopList title="Bot user agents total" items={s.top.botsTotal} empty="No bot hits yet." />
        </div>
      </Card>

      <footer className="flex flex-wrap items-center justify-between gap-3 text-[12px] text-muted">
        <p>
          Days are UTC. Counts are requests, not successes. Updated {generatedAt} UTC. Reload for fresh numbers.
        </p>
        <form action="/api/admin/logout" method="post">
          <button type="submit" className={buttonClass("secondary", "sm")}>
            Sign out
          </button>
        </form>
      </footer>
    </div>
  );
}
