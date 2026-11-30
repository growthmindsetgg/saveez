import { MARKET_TOOLS, NETWORK_INFO, contractsDeployed, launchStatus, siteFor } from "@/lib/server/agent/env";
import { ATTESTATION_RULE, JURISDICTION_RULE } from "@/lib/server/agent/jurisdiction";
import { agentJson, preflight } from "@/lib/server/agent/http";
import { INSTRUCTIONS, toolList } from "@/lib/server/agent/mcp";
import { TOOL_META, type ToolName } from "@/lib/server/agent/tools";

/** GET /api/agent: the agent tools, their input schemas, an example call each and the network they answer on. */
export function GET(request: Request) {
  const site = siteFor(request.url);
  const deployed = contractsDeployed();
  return agentJson(
    {
      ok: true,
      network: NETWORK_INFO,
      contractsDeployed: deployed.ok,
      status: launchStatus(deployed.ok),
      ...(deployed.ok ? {} : { note: deployed.reason, availableNow: MARKET_TOOLS }),
      whoMayBuy: { rule: JURISDICTION_RULE, attestation: ATTESTATION_RULE },
      instructions: INSTRUCTIONS,
      tools: toolList().map((t) => ({
        ...t,
        endpoint: `${site}/api/agent/${t.name}`,
        methods: t.annotations.readOnlyHint ? ["GET", "POST"] : ["POST"],
        example: { method: "POST", url: `${site}/api/agent/${t.name}`, body: TOOL_META[t.name as ToolName].example },
      })),
      mcp: `${site}/mcp`,
      a2a: `${site}/a2a`,
      openapi: `${site}/openapi.json`,
      guide: `${site}/llms.txt`,
      setup: `${site}/agents`,
      warning: "prepare_* tools return UNSIGNED transactions. SaveEZ never signs, holds keys or broadcasts.",
    },
    200,
    { cors: true },
  );
}

export const OPTIONS = preflight;
