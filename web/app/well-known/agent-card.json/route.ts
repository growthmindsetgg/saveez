import { agentCard } from "@/lib/server/agent/discovery";
import { siteFor } from "@/lib/server/agent/env";
import { discoveryJson, preflight } from "@/lib/server/agent/http";

/** GET /.well-known/agent-card.json: A2A agent card for the JSON-RPC agent at /a2a. */
export function GET(request: Request) {
  return discoveryJson(agentCard(siteFor(request.url)));
}

export const OPTIONS = preflight;
