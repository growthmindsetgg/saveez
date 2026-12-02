import { AGENT_KINDS, actionOfTool, pageTemplate, type AgentKind, type Hit, type Usage } from "./classify.ts";
import type { Action, ParsedTrackEvent } from "./events.ts";
import { agentClientId, utcDay, visitorId, walletId } from "./hash.ts";
import { analyticsNamespace, analyticsStore, type AnalyticsStore, type Cmd, type StoreEnv } from "./store.ts";

/**
 * Turns classified requests and beacon events into counter updates (docs/ADMIN.md, "What is
 * counted"). One pipeline per event.
 *
 * Layout (all under the environment namespace, see store.ts):
 * - `d:<day>`      hash of daily counters, kept 400 days
 * - `t`            hash of all-time counters
 * - `d:<day>:hv`   HyperLogLog of daily visitor ids (hv), wallet ids (hw), agent client ids (ha, ha:<kind>)
 * - `wallets`      set of stable wallet ids (keyed hashes), for new vs returning and the all-time total
 * - `d:<day>:zp|zu|zb` and `t:zp|zu|zb`  sorted sets: top pages, agent user agents, bot user agents
 *
 * Counter fields: pv (human page views), pvp (of which with Do Not Track / GPC), bot, ag, ag:<kind>,
 * wc (wallet connects), wn (new wallets), chat, mv (Markets views), u:<action>:<source>:<prep|conf>.
 */

export const RETENTION_DAYS = 400;
const DAY_TTL = RETENTION_DAYS * 86_400;
/** All-time "top" lists keep at most this many entries. */
const TOP_KEEP = 200;

export type Keys = ReturnType<typeof keysFor>;

export function keysFor(ns: string, day: string) {
  const d = `${ns}d:${day}`;
  return {
    day: d,
    total: `${ns}t`,
    visitors: `${d}:hv`,
    wallets: `${d}:hw`,
    agents: `${d}:ha`,
    agentKind: (k: AgentKind) => `${d}:ha:${k}`,
    pagesDay: `${d}:zp`,
    pagesTotal: `${ns}t:zp`,
    agentUaDay: `${d}:zu`,
    agentUaTotal: `${ns}t:zu`,
    botUaDay: `${d}:zb`,
    botUaTotal: `${ns}t:zb`,
    walletSet: `${ns}wallets`,
  };
}

export type RecordContext = {
  now: Date;
  /** Null when unique counting is off (no ANALYTICS_SALT in production). */
  salt: string | null;
  ip: string;
  /** The full user agent; only ever hashed, never stored. */
  ua: string;
  /** Do Not Track or Global Privacy Control: count the view, skip the unique id. */
  privacy: boolean;
  env?: StoreEnv;
};

const usageField = (u: Usage) => ("event" in u ? "chat" : `u:${u.action}:${u.source}:${u.stage}`);

function both(k: Keys, field: string, by = 1): Cmd[] {
  return [
    ["HINCRBY", k.day, field, by],
    ["HINCRBY", k.total, field, by],
  ];
}

function top(dayKey: string, totalKey: string, member: string, trim: boolean): Cmd[] {
  const cmds: Cmd[] = [
    ["ZINCRBY", dayKey, 1, member],
    ["EXPIRE", dayKey, DAY_TTL],
    ["ZINCRBY", totalKey, 1, member],
  ];
  if (trim) cmds.push(["ZREMRANGEBYRANK", totalKey, 0, -(TOP_KEEP + 1)]);
  return cmds;
}

function pageView(k: Keys, page: string, ctx: RecordContext, day: string): Cmd[] {
  const cmds: Cmd[] = [...both(k, "pv"), ...top(k.pagesDay, k.pagesTotal, page, false)];
  if (page === "/markets" || page === "/markets/[ticker]") cmds.push(...both(k, "mv"));
  if (ctx.privacy) cmds.push(...both(k, "pvp"));
  else if (ctx.salt) cmds.push(["PFADD", k.visitors, visitorId(ctx.salt, day, ctx.ip, ctx.ua)], ["EXPIRE", k.visitors, DAY_TTL]);
  return cmds;
}

/** The counter updates for one classified request (empty for "skip"). Pure. */
export function commandsForHit(hit: Hit, ctx: RecordContext): Cmd[] {
  if (hit.type === "skip") return [];
  const day = utcDay(ctx.now);
  const k = keysFor(analyticsNamespace(ctx.env), day);
  let cmds: Cmd[];
  switch (hit.type) {
    case "page":
      cmds = pageView(k, hit.page, ctx, day);
      break;
    case "bot":
      cmds = [...both(k, "bot"), ...top(k.botUaDay, k.botUaTotal, hit.ua, true)];
      break;
    case "agent": {
      cmds = [...both(k, "ag"), ...both(k, `ag:${hit.kind}`), ...top(k.agentUaDay, k.agentUaTotal, hit.ua, true)];
      if (ctx.salt) {
        const id = agentClientId(ctx.salt, day, ctx.ip, ctx.ua);
        cmds.push(["PFADD", k.agents, id], ["EXPIRE", k.agents, DAY_TTL], ["PFADD", k.agentKind(hit.kind), id], ["EXPIRE", k.agentKind(hit.kind), DAY_TTL]);
      }
      if (hit.usage) cmds.push(...both(k, usageField(hit.usage)));
      break;
    }
    case "usage":
      cmds = both(k, usageField(hit.usage));
      break;
  }
  cmds.push(["EXPIRE", k.day, DAY_TTL]);
  return cmds;
}

/** Records one classified request. Never throws. */
export async function recordHit(hit: Hit, ctx: RecordContext, store: AnalyticsStore = analyticsStore(ctx.env), timeoutMs = 800): Promise<void> {
  const cmds = commandsForHit(hit, ctx);
  if (!cmds.length) return;
  try {
    await store.exec(cmds, { timeoutMs });
  } catch {
    // Analytics must never break or slow a request.
  }
}

/**
 * Records one validated beacon event. Throws only when the store cannot be reached (the route
 * answers 204 anyway).
 */
export async function recordTrackEvent(ev: ParsedTrackEvent, ctx: RecordContext, store: AnalyticsStore = analyticsStore(ctx.env)): Promise<void> {
  const day = utcDay(ctx.now);
  const k = keysFor(analyticsNamespace(ctx.env), day);
  switch (ev.event) {
    case "pageview": {
      await store.exec([...pageView(k, pageTemplate(ev.path), ctx, day), ["EXPIRE", k.day, DAY_TTL]]);
      return;
    }
    case "tx_prepared":
    case "tx_confirmed": {
      const stage = ev.event === "tx_prepared" ? "prep" : "conf";
      await store.exec([...both(k, `u:${ev.action}:${ev.source}:${stage}`), ["EXPIRE", k.day, DAY_TTL]]);
      return;
    }
    case "wallet_connected": {
      const cmds: Cmd[] = [...both(k, "wc"), ["EXPIRE", k.day, DAY_TTL]];
      if (ctx.privacy || !ctx.salt) {
        await store.exec(cmds);
        return;
      }
      const id = walletId(ctx.salt, ev.wallet);
      cmds.push(["SADD", k.walletSet, id], ["PFADD", k.wallets, id], ["EXPIRE", k.wallets, DAY_TTL]);
      const replies = await store.exec(cmds);
      // SADD answers 1 only the first time this wallet is ever seen.
      if (Number(replies[cmds.length - 3]) === 1) await store.exec(both(k, "wn"));
      return;
    }
  }
}

/**
 * Server-side hook for agent tool calls whose name is only in the request body (MCP and A2A).
 * Call it after the tool name was validated, with the surface it came from. Counts prepare_* tools
 * as prepared actions by agents. REST calls are ignored here because proxy.ts already counts them
 * from the path, and read tools are not counted (proxy.ts counts every agent request).
 * Never throws, never waits long.
 */
export async function trackAgentToolCall(
  tool: string,
  surface: "mcp" | "a2a" | "rest",
  opts: { now?: Date; env?: StoreEnv; store?: AnalyticsStore } = {},
): Promise<void> {
  const action: Action | null = surface === "rest" ? null : actionOfTool(tool);
  if (!action) return;
  const k = keysFor(analyticsNamespace(opts.env), utcDay(opts.now ?? new Date()));
  try {
    await (opts.store ?? analyticsStore(opts.env)).exec([...both(k, `u:${action}:agent:prep`), ["EXPIRE", k.day, DAY_TTL]], { timeoutMs: 800 });
  } catch {
    // never block a tool call
  }
}

export { AGENT_KINDS };
