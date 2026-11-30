import { connection } from "next/server";
import { NETWORK_INFO, SERVICE_VERSION, contractsDeployed } from "@/lib/server/agent/env";
import { agentJson } from "@/lib/server/agent/http";

/** GET /api/health: service status and the network the agent tools answer on. */
export async function GET() {
  await connection();
  return agentJson(
    { status: "ok", service: "SaveEZ", version: SERVICE_VERSION, network: NETWORK_INFO, contractsDeployed: contractsDeployed().ok, time: new Date().toISOString() },
    200,
    { cors: true },
  );
}
