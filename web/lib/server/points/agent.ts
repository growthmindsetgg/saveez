import { NETWORKS } from "../../network-config.ts";
import type { Board, WalletPoints, WeekSummary } from "../../points/api-types.ts";
import { POINTS_NOTE } from "../../points/copy.ts";
import { isAddress, leaderboard, parseScope, parseTrack, walletPoints, type ApiDeps } from "./api.ts";

/**
 * The read-only points answers for AI agents (GET /api/agent/points, /api/agent/points/leaderboard). They
 * never prepare a transaction, never need `attested` and never need a signature, like get_progress.
 * Pure over ApiDeps, so they are unit tested with a fake reader. The routes add CORS and rate limits.
 *
 * To register the same read as the MCP tool `get_points` and an A2A skill, see AGENT_POINTS_TOOL below:
 * the schema and the handler are ready, the only missing piece is the registration in
 * lib/server/agent/tools.ts (kept out of this change on purpose).
 */

export type AgentPointsError = { ok: false; code: "invalid_input" | "not_available"; error: string; hint?: string };

const brief = (w: WeekSummary | null) => (w ? { epoch: w.epoch, points: w.points, provisional: w.provisional, track: w.track, rank: w.rank, startsAt: w.startsAt, endsAt: w.endsAt } : null);

/** The accepted `chain` values: this site's network by id or name. Anything else is refused with the running network named. */
export function chainMatches(chain: string | null, d: Pick<ApiDeps, "chainId" | "network">): boolean {
  if (chain === null || chain === "") return true;
  const c = chain.trim().toLowerCase();
  if (c === String(d.chainId)) return true;
  return Object.values(NETWORKS).some((n) => n.chainId === d.chainId && (n.key === c || n.name.toLowerCase() === c));
}

export async function agentWalletPoints(d: ApiDeps, address: string | null, chain: string | null): Promise<(ReturnType<typeof shape> & { ok: true }) | AgentPointsError> {
  if (!address || !isAddress(address)) return { ok: false, code: "invalid_input", error: "address must be a 0x wallet address (40 hex characters).", hint: "Example: /api/agent/points?address=0x0000000000000000000000000000000000000001" };
  if (!chainMatches(chain, d)) return { ok: false, code: "invalid_input", error: `This SaveEZ site runs on ${d.network.name} (chain id ${d.chainId}).`, hint: "Leave chain out or send that chain id." };
  if (!d.configured || !d.reader) return { ok: false, code: "not_available", error: "Points are not available on this site yet: they need the SaveEZ account database." };
  return { ok: true, ...shape(await walletPoints(d, address)) };
}

function shape(w: WalletPoints) {
  const rank = w.lastWeek?.rank ?? w.thisWeek?.rank ?? null;
  return {
    address: w.address,
    chain: w.network,
    started: w.started,
    thisWeek: brief(w.thisWeek),
    lastWeek: brief(w.lastWeek),
    allTime: w.allTime,
    rank,
    rankWeek: w.lastWeek?.rank != null ? w.lastWeek.epoch : w.thisWeek?.rank != null ? w.thisWeek.epoch : null,
    rulesVersion: w.rulesVersion,
    note: POINTS_NOTE,
    testnet: w.network.testnet ? "Test points: this network uses test money. They do not carry over to mainnet." : undefined,
  };
}

export async function agentLeaderboard(d: ApiDeps, params: { track: string | null; scope: string | null; address: string | null; chain: string | null }): Promise<(Board & { ok: true }) | AgentPointsError> {
  const track = parseTrack(params.track);
  const scope = parseScope(params.scope);
  if (!track) return { ok: false, code: "invalid_input", error: "track must be agent (or agents) or person (or people)." };
  if (!scope) return { ok: false, code: "invalid_input", error: "scope must be last, current or all." };
  if (params.address && !isAddress(params.address)) return { ok: false, code: "invalid_input", error: "address must be a 0x wallet address (40 hex characters)." };
  if (!chainMatches(params.chain, d)) return { ok: false, code: "invalid_input", error: `This SaveEZ site runs on ${d.network.name} (chain id ${d.chainId}).` };
  if (!d.configured || !d.reader) return { ok: false, code: "not_available", error: "Points are not available on this site yet: they need the SaveEZ account database." };
  const board = await leaderboard(d, track, scope, params.address);
  return { ok: true, ...board, note: POINTS_NOTE };
}

/** Ready for lib/server/agent/tools.ts (see the file comment): name, description and the JSON schema of the input. */
export const AGENT_POINTS_TOOL = {
  name: "get_points",
  description: "A wallet's weekly SaveEZ points from public chain data: this week (provisional, updated daily), last week, all-time, rank. Read only; never prepares a transaction. Points have no cash value and are not a token.",
  inputSchema: { type: "object", properties: { address: { type: "string", description: "The 0x wallet address (40 hex characters)." } }, required: ["address"], additionalProperties: false },
  run: agentWalletPoints,
} as const;
