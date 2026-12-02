import { NETWORK_INFO } from "@/lib/server/agent/env";
import { agentJson, preflight, tooMany } from "@/lib/server/agent/http";
import { AGENT_RULES } from "@/lib/server/agent/limit";
import { agentLimit } from "@/lib/server/agent/runtime";
import { agentLeaderboard } from "@/lib/server/points/agent";
import { pointsDeps } from "@/lib/server/points/deps";

/**
 * GET /api/agent/points/leaderboard?track=agent|person&scope=last|current|all&address=0x...&chain=...
 * The top 50 listed wallets of one track for agents. Read only and public (CORS *), never a transaction.
 */
export async function GET(request: Request) {
  const limited = await agentLimit(request, AGENT_RULES.read, true);
  if (limited.limited) return tooMany(limited.retryAfter);
  const q = new URL(request.url).searchParams;
  try {
    const result = await agentLeaderboard(pointsDeps(), { track: q.get("track"), scope: q.get("scope"), address: q.get("address"), chain: q.get("chain") });
    const status = result.ok ? 200 : result.code === "invalid_input" ? 400 : 503;
    return agentJson({ ...result, network: NETWORK_INFO }, status, { cors: true });
  } catch (e) {
    console.error("agent leaderboard failed:", e instanceof Error ? e.message : e);
    return agentJson({ ok: false, network: NETWORK_INFO, code: "not_available", error: "Points are not available right now. Try again later." }, 503, { cors: true });
  }
}

export const OPTIONS = preflight;
