import { AGENT_KINDS, type AgentKind } from "./classify.ts";
import { ACTIONS, type Action } from "./events.ts";
import { analyticsSalt, utcDay, type SaltEnv } from "./hash.ts";
import { RETENTION_DAYS, keysFor } from "./record.ts";
import { analyticsNamespace, analyticsStore, type AnalyticsStore, type Cmd, type StoreEnv } from "./store.ts";

/**
 * Reads the dashboard numbers in one pipeline. Only counts and labels come out: never an id, a hash
 * or a raw value.
 */

export const CHART_DAYS = 30;
const TOP_N = 10;

export type Top = { label: string; count: number }[];
export type DayPoint = { day: string; views: number; visitors: number; agents: number; wallets: number };
export type UsageRow = { action: Action; source: "app" | "chat" | "agent"; today: { prepared: number; confirmed: number }; total: { prepared: number; confirmed: number } };

export type Summary = {
  storage: "redis" | "memory";
  /** False when ANALYTICS_SALT is missing in production: unique counts stay at zero. */
  uniquesEnabled: boolean;
  today: string;
  visits: { today: { views: number; visitors: number; privateViews: number }; total: { views: number; visitorDays: number } };
  bots: { today: number; total: number };
  users: { today: { connects: number; wallets: number; new: number; returning: number }; total: { connects: number; wallets: number } };
  agents: {
    today: { requests: number; clients: number; byKind: Record<AgentKind, { requests: number; clients: number }> };
    total: { requests: number; clientDays: number; byKind: Record<AgentKind, { requests: number }> };
  };
  usage: { rows: UsageRow[]; chat: { today: number; total: number }; marketsViews: { today: number; total: number } };
  series: DayPoint[];
  top: { pagesToday: Top; pagesTotal: Top; agentsToday: Top; agentsTotal: Top; botsToday: Top; botsTotal: Top };
};

/** The last `n` UTC days, oldest first, ending today. */
export function lastDays(now: Date, n: number): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(utcDay(new Date(now.getTime() - i * 86_400_000)));
  return out;
}

function hash(reply: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (Array.isArray(reply)) for (let i = 0; i + 1 < reply.length; i += 2) out[String(reply[i])] = Number(reply[i + 1]) || 0;
  return out;
}
const n = (reply: unknown) => (typeof reply === "number" ? reply : Number(reply) || 0);
function top(reply: unknown): Top {
  const out: Top = [];
  if (Array.isArray(reply)) for (let i = 0; i + 1 < reply.length; i += 2) out.push({ label: String(reply[i]).slice(0, 64), count: Number(reply[i + 1]) || 0 });
  return out;
}

export async function readSummary(opts: { now?: Date; env?: StoreEnv & SaltEnv; store?: AnalyticsStore } = {}): Promise<Summary> {
  const now = opts.now ?? new Date();
  const env = opts.env ?? (process.env as StoreEnv & SaltEnv);
  const store = opts.store ?? analyticsStore(env);
  const ns = analyticsNamespace(env);
  const days = lastDays(now, CHART_DAYS);
  const today = days[days.length - 1];
  const kt = keysFor(ns, today);
  const retained = lastDays(now, RETENTION_DAYS).map((d) => keysFor(ns, d));

  const cmds: Cmd[] = [];
  const at = (c: Cmd) => cmds.push(c) - 1;
  const iTotal = at(["HGETALL", kt.total]);
  const iDays = days.map((d) => at(["HGETALL", keysFor(ns, d).day]));
  const iVisitors = days.map((d) => at(["PFCOUNT", keysFor(ns, d).visitors]));
  const iWallets = days.map((d) => at(["PFCOUNT", keysFor(ns, d).wallets]));
  const iAgents = days.map((d) => at(["PFCOUNT", keysFor(ns, d).agents]));
  const iKinds = AGENT_KINDS.map((k) => at(["PFCOUNT", kt.agentKind(k)]));
  // Daily ids rotate, so the union of every kept day is a sum of daily uniques ("visitor-days").
  const iVisitorDays = at(["PFCOUNT", ...retained.map((k) => k.visitors)]);
  const iClientDays = at(["PFCOUNT", ...retained.map((k) => k.agents)]);
  const iWalletSet = at(["SCARD", kt.walletSet]);
  const iTop = [kt.pagesDay, kt.pagesTotal, kt.agentUaDay, kt.agentUaTotal, kt.botUaDay, kt.botUaTotal].map((key) => at(["ZREVRANGE", key, 0, TOP_N - 1, "WITHSCORES"]));

  const r = await store.exec(cmds, { timeoutMs: 4000 });
  const total = hash(r[iTotal]);
  const daily = iDays.map((i) => hash(r[i]));
  const t = daily[daily.length - 1];
  const last = (arr: number[]) => n(r[arr[arr.length - 1]]);

  const byKindToday = Object.fromEntries(AGENT_KINDS.map((k, j) => [k, { requests: t[`ag:${k}`] ?? 0, clients: n(r[iKinds[j]]) }])) as Record<AgentKind, { requests: number; clients: number }>;
  const byKindTotal = Object.fromEntries(AGENT_KINDS.map((k) => [k, { requests: total[`ag:${k}`] ?? 0 }])) as Record<AgentKind, { requests: number }>;

  const rows: UsageRow[] = [];
  for (const action of ACTIONS) {
    for (const source of ["app", "chat", "agent"] as const) {
      const f = (h: Record<string, number>, stage: string) => h[`u:${action}:${source}:${stage}`] ?? 0;
      const row = { action, source, today: { prepared: f(t, "prep"), confirmed: f(t, "conf") }, total: { prepared: f(total, "prep"), confirmed: f(total, "conf") } };
      if (row.total.prepared || row.total.confirmed || row.today.prepared || row.today.confirmed) rows.push(row);
    }
  }

  const walletsToday = last(iWallets);
  const newToday = Math.min(t.wn ?? 0, walletsToday);

  return {
    storage: store.kind,
    uniquesEnabled: analyticsSalt(env) !== null,
    today,
    visits: { today: { views: t.pv ?? 0, visitors: last(iVisitors), privateViews: t.pvp ?? 0 }, total: { views: total.pv ?? 0, visitorDays: n(r[iVisitorDays]) } },
    bots: { today: t.bot ?? 0, total: total.bot ?? 0 },
    users: { today: { connects: t.wc ?? 0, wallets: walletsToday, new: newToday, returning: Math.max(0, walletsToday - newToday) }, total: { connects: total.wc ?? 0, wallets: n(r[iWalletSet]) } },
    agents: { today: { requests: t.ag ?? 0, clients: last(iAgents), byKind: byKindToday }, total: { requests: total.ag ?? 0, clientDays: n(r[iClientDays]), byKind: byKindTotal } },
    usage: { rows, chat: { today: t.chat ?? 0, total: total.chat ?? 0 }, marketsViews: { today: t.mv ?? 0, total: total.mv ?? 0 } },
    series: days.map((day, j) => ({ day, views: daily[j].pv ?? 0, visitors: n(r[iVisitors[j]]), agents: daily[j].ag ?? 0, wallets: n(r[iWallets[j]]) })),
    top: {
      pagesToday: top(r[iTop[0]]),
      pagesTotal: top(r[iTop[1]]),
      agentsToday: top(r[iTop[2]]),
      agentsTotal: top(r[iTop[3]]),
      botsToday: top(r[iTop[4]]),
      botsTotal: top(r[iTop[5]]),
    },
  };
}
