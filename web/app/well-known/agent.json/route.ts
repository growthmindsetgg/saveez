import { agentCard } from "@/lib/server/agent/discovery";
import { siteFor } from "@/lib/server/agent/env";
import { discoveryJson, preflight } from "@/lib/server/agent/http";

/**
 * GET /.well-known/agent.json: the same A2A agent card as /.well-known/agent-card.json, at the path
 * A2A used before v0.3. Older A2A clients still look here first.
 */
export function GET(request: Request) {
  return discoveryJson(agentCard(siteFor(request.url)));
}

export const OPTIONS = preflight;
