import { NETWORK_INFO } from "@/lib/server/agent/env";
import { agentJson, preflight, tooMany } from "@/lib/server/agent/http";
import { AGENT_RULES } from "@/lib/server/agent/limit";
import { agentLimit } from "@/lib/server/agent/runtime";
import { agentWalletPoints } from "@/lib/server/points/agent";
import { pointsDeps } from "@/lib/server/points/deps";

/**
 * GET /api/agent/points?address=0x...&chain=...: a wallet's weekly points for AI agents. Read only and public
 * (CORS *): it never prepares a transaction and needs no `attested`, no signature and no key. This static
 * route sits next to the generic /api/agent/[tool] route and takes precedence over it for this path.
 * Answers: 200 with the points, 400 for a bad input, 503 when the account database is not connected.
 */
export async function GET(request: Request) {
  const limited = await agentLimit(request, AGENT_RULES.read, true);
  if (limited.limited) return tooMany(limited.retryAfter);
  const q = new URL(request.url).searchParams;
  try {
    const result = await agentWalletPoints(pointsDeps(), q.get("address"), q.get("chain"));
    const status = result.ok ? 200 : result.code === "invalid_input" ? 400 : 503;
    return agentJson({ ...result, network: NETWORK_INFO }, status, { cors: true });
  } catch (e) {
    console.error("agent points failed:", e instanceof Error ? e.message : e);
    return agentJson({ ok: false, network: NETWORK_INFO, code: "not_available", error: "Points are not available right now. Try again later." }, 503, { cors: true });
  }
}

export const OPTIONS = preflight;
