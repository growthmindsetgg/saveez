import { handleA2a } from "@/lib/server/agent/a2a";
import { NETWORK_INFO, siteFor } from "@/lib/server/agent/env";
import { RATE_POLICY, agentJson, readBody, tooManyRpc } from "@/lib/server/agent/http";
import { RPC, rpcError } from "@/lib/server/agent/mcp";
import { agentDeps, requestLimiter } from "@/lib/server/agent/runtime";
import { geoCheck } from "@/lib/server/geo";
import { originAllowed } from "@/lib/server/origin-check";

/**
 * POST /a2a: minimal A2A agent (JSON-RPC binding): message/send (v0.3) and SendMessage (v1.0).
 * Answers market questions; a data part {tool, arguments} runs an agent tool (prepare_* return
 * unsigned transactions only). Card: /.well-known/agent-card.json. No CORS.
 * One message per request (no batches): counted against the A2A message limit here, and a prepare_*
 * data part also against the prepare_* limit shared with REST and MCP (inside handleA2a).
 * Jurisdiction guard (lib/server/geo.ts): a prepare_* data part from a blocked country gets the
 * restricted_jurisdiction error payload, and text gets no pre-filled transaction call.
 */
export async function POST(request: Request) {
  if (!originAllowed({ method: "POST", origin: request.headers.get("origin"), host: new URL(request.url).host })) {
    return agentJson(rpcError(null, RPC.INVALID_REQUEST, "Requests from another website are refused."), 403);
  }
  const limit = requestLimiter(request);
  const wait = await limit("message");
  if (wait !== null) return tooManyRpc(wait);
  const body = await readBody(request);
  if (!body.ok) return agentJson(rpcError(null, RPC.INVALID_REQUEST, body.error), body.status);
  let msg: unknown;
  try {
    msg = JSON.parse(body.text);
  } catch {
    return agentJson(rpcError(null, RPC.PARSE, "Parse error"), 400);
  }
  try {
    const res = await handleA2a(msg, agentDeps(), { site: siteFor(request.url), limit, geo: geoCheck(request.headers) });
    const retry = res.error?.code === RPC.RATE_LIMITED ? (res.error.data as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds : undefined;
    return agentJson(res, retry !== undefined ? 429 : 200, { headers: { ...RATE_POLICY.rpc, ...(retry !== undefined ? { "Retry-After": String(retry) } : {}) } });
  } catch {
    const id = msg && typeof msg === "object" && "id" in msg && (typeof msg.id === "string" || typeof msg.id === "number") ? msg.id : null;
    return agentJson(rpcError(typeof id === "string" ? id.slice(0, 200) : id, RPC.INTERNAL, "Internal error while handling this message. Try again."), 500);
  }
}

export function GET() {
  return agentJson({ error: "Send A2A JSON-RPC requests with POST. Agent card: /.well-known/agent-card.json", network: NETWORK_INFO }, 405, {
    headers: { Allow: "POST", Link: '</.well-known/agent-card.json>; rel="describedby"' },
  });
}
