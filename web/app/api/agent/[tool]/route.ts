import { NETWORK_INFO, siteFor } from "@/lib/server/agent/env";
import { logAgentPrepare } from "@/lib/server/points/prepares";
import { RATE_POLICY, agentJson, preflight, readBody, tooMany } from "@/lib/server/agent/http";
import { AGENT_RULES } from "@/lib/server/agent/limit";
import { queryArgs } from "@/lib/server/agent/rest";
import { agentDeps, agentLimit } from "@/lib/server/agent/runtime";
import { TOOL_META, TOOL_NAMES, isExitTool, restrictedError, runTool, unknownToolError, type ToolName, type ToolResult } from "@/lib/server/agent/tools";
import { geoCheck } from "@/lib/server/geo";

/**
 * REST mirror of the MCP tools.
 * - GET /api/agent/<read tool>?... (public, read only, CORS *)
 * - POST /api/agent/<tool> with a JSON body (every tool; prepare_* return unsigned transactions, no CORS)
 * proxy.ts already applies the origin check and, with the account database, the generic rate limit;
 * prepare_* is additionally limited here on every deployment.
 * Jurisdiction guard (lib/server/geo.ts): prepare_* from a blocked country answer 451 with code
 * restricted_jurisdiction, in the same error shape as every other agent error (runTool refuses them
 * before any other work). Read tools and exits (prepare_sell, prepare_limit_sell, prepare_cancel_order:
 * selling is an exit) are never geo-blocked.
 */
type Ctx = { params: Promise<{ tool: string }> };

/** 200 ok; 400 the request itself is wrong (fix the input); 404 unknown tool; 422 valid but refused (also not_deployed); 451 blocked or unknown country; 503 upstream down or the site's country check not set up (geo_not_configured). */
function statusOf(r: ToolResult): number {
  if (r.ok) return 200;
  switch (r.code) {
    case "invalid_input":
      return 400;
    case "restricted_jurisdiction":
      return 451;
    case "geo_not_configured":
      return 503;
    case "rate_limited":
      return 429;
    case "unknown_tool":
      return 404;
    case "chain_unavailable":
    case "market_unavailable":
    case "not_available":
      return 503;
    default:
      return 422;
  }
}

function known(tool: string): ToolName | null {
  return (TOOL_NAMES as string[]).includes(tool) ? (tool as ToolName) : null;
}

const unknownTool = (name: string, cors: boolean) => agentJson(unknownToolError(name), 404, { cors });

/**
 * Runs a tool and answers; an unexpected failure becomes a plain 500 answer, never a crash (audit A-10).
 * `headers`: the RateLimit-Policy of the rule that applies (only where it is known on every deployment).
 */
async function run(tool: ToolName, args: unknown, request: Request, cors: boolean, headers: Record<string, string> = {}): Promise<Response> {
  let result: ToolResult;
  try {
    // The country is only needed by prepare_* (runTool ignores it for read tools).
    result = await runTool(tool, args, agentDeps(), { site: siteFor(request.url), geo: TOOL_META[tool].readOnly ? undefined : geoCheck(request.headers) });
    // Points: records a successful prepare for the agent track (never throws, never delays the answer).
    logAgentPrepare(result, { surface: "rest", tool });
  } catch {
    return agentJson({ ok: false, network: NETWORK_INFO, code: "refused", error: "The tool failed. Try again." }, 500, { cors, headers });
  }
  return agentJson(result, statusOf(result), { cors, headers });
}

export async function GET(request: Request, ctx: Ctx) {
  const name = (await ctx.params).tool;
  const tool = known(name);
  if (!tool) return unknownTool(name, true);
  if (!TOOL_META[tool].readOnly) {
    return agentJson(
      {
        ok: false,
        network: NETWORK_INFO,
        code: "invalid_input",
        error: `${tool} prepares transactions, so it only accepts POST with a JSON body.`,
        example: { method: "POST", url: `/api/agent/${tool}`, headers: { "Content-Type": "application/json" }, body: TOOL_META[tool].example },
      },
      405,
      { headers: { Allow: "POST" } },
    );
  }
  const limited = await agentLimit(request, AGENT_RULES.read, true);
  if (limited.limited) return tooMany(limited.retryAfter, AGENT_RULES.read);
  return run(tool, queryArgs(tool, new URL(request.url).searchParams), request, true, RATE_POLICY.read);
}

export async function POST(request: Request, ctx: Ctx) {
  const name = (await ctx.params).tool;
  const tool = known(name);
  if (!tool) return unknownTool(name, false);
  // prepare_* is always counted here, in the bucket MCP and A2A use too (one shared 20 a minute, A-04),
  // also when proxy.ts limits /api with the database; read tools are left to proxy.ts in that case.
  const readOnly = TOOL_META[tool].readOnly;
  const rule = readOnly ? AGENT_RULES.read : AGENT_RULES.prepare;
  const limited = await agentLimit(request, rule, readOnly);
  if (limited.limited) return tooMany(limited.retryAfter, rule);
  // A POST read tool can also be counted by proxy.ts's write rule (with the account database), so only
  // prepare_* names its policy here: its 20 a minute is the binding limit on every deployment.
  const policy = readOnly ? {} : RATE_POLICY.prepare;
  // Jurisdiction guard first for transaction tools: a blocked country gets 451 before the body is read.
  // Exits (selling, limit orders, cancelling sell orders) are never blocked.
  if (!readOnly && !isExitTool(tool)) {
    const geo = geoCheck(request.headers);
    if (geo.blocked) return agentJson(restrictedError(geo), geo.reason === "config" ? 503 : 451, { headers: policy });
  }
  const body = await readBody(request);
  if (!body.ok) return agentJson({ ok: false, network: NETWORK_INFO, code: "invalid_input", error: body.error }, body.status, { headers: policy });
  let args: unknown = {};
  if (body.text.trim()) {
    try {
      args = JSON.parse(body.text);
    } catch {
      return agentJson(
        {
          ok: false,
          network: NETWORK_INFO,
          code: "invalid_input",
          error: "The body is not valid JSON. Send a JSON object with Content-Type: application/json.",
          example: { tool, arguments: TOOL_META[tool].example },
        },
        400,
        { headers: policy },
      );
    }
  }
  return run(tool, args, request, false, policy);
}

export const OPTIONS = preflight;
