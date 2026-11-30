import { mcpServerCard } from "@/lib/server/agent/discovery";
import { siteFor } from "@/lib/server/agent/env";
import { discoveryJson, preflight } from "@/lib/server/agent/http";

/** GET /.well-known/mcp/server-card.json: MCP server card (SEP-1649) for the server at /mcp. */
export function GET(request: Request) {
  return discoveryJson(mcpServerCard(siteFor(request.url)));
}

export const OPTIONS = preflight;
