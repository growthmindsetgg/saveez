import { aiCatalog } from "@/lib/server/agent/discovery";
import { siteFor } from "@/lib/server/agent/env";
import { discoveryJson, preflight } from "@/lib/server/agent/http";

/** GET /.well-known/ai-catalog.json: ARD capability manifest (MCP server, A2A agent, API, skills). */
export function GET(request: Request) {
  return discoveryJson(aiCatalog(siteFor(request.url)));
}

export const OPTIONS = preflight;
