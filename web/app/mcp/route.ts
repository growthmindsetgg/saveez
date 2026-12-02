import { NETWORK_INFO, siteFor } from "@/lib/server/agent/env";
import { RATE_POLICY, agentJson, readBody } from "@/lib/server/agent/http";
import { RPC, handleMcpBody, rpcError } from "@/lib/server/agent/mcp";
import { agentDeps, requestLimiter } from "@/lib/server/agent/runtime";
import { geoCheck } from "@/lib/server/geo";
import { originAllowed } from "@/lib/server/origin-check";

/**
 * POST /mcp: the SaveEZ MCP server (streamable HTTP transport, JSON responses, stateless).
 * Tools are in lib/server/agent/tools.ts. prepare_* return unsigned transactions only.
 * No CORS: a web page on another site cannot call this from a visitor's browser.
 * Rate limits are counted per JSON-RPC message inside handleMcpBody (a batch holds at most 5
 * messages and each one counts; prepare_* calls also count against the shared prepare_* limit).
 * Jurisdiction guard (lib/server/geo.ts): a tools/call of a prepare_* tool from a blocked country is
 * an isError result with code restricted_jurisdiction; read tools in the same batch still answer.
 */
export async function POST(request: Request) {
  // DNS-rebinding and cross-site protection (MCP spec): a browser Origin must be this site.
  if (!originAllowed({ method: "POST", origin: request.headers.get("origin"), host: new URL(request.url).host })) {
    return agentJson(rpcError(null, RPC.INVALID_REQUEST, "Requests from another website are refused."), 403);
  }
  const body = await readBody(request);
  if (!body.ok) return agentJson(rpcError(null, RPC.INVALID_REQUEST, body.error), body.status);
  const out = await handleMcpBody(body.text, agentDeps(), { site: siteFor(request.url), limit: requestLimiter(request), geo: geoCheck(request.headers) });
  if (out.status === 202) return new Response(null, { status: 202, headers: RATE_POLICY.rpc });
  return agentJson(out.body, out.status, { headers: { ...RATE_POLICY.rpc, ...(out.retryAfter !== undefined ? { "Retry-After": String(out.retryAfter) } : {}) } });
}

const notStreaming = () =>
  agentJson(
    {
      error: "This MCP server answers POST requests with JSON (streamable HTTP, stateless) and does not open an event stream. Connect with: claude mcp add --transport http saveez <this URL>",
      example: { jsonrpc: "2.0", id: 1, method: "tools/list" },
      docs: "/agents",
      network: NETWORK_INFO,
    },
    405,
    { headers: { Allow: "POST" } },
  );

export const GET = notStreaming;
export const DELETE = notStreaming;
