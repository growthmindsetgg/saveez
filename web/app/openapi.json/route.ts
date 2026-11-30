import { openApi } from "@/lib/server/agent/discovery";
import { siteFor } from "@/lib/server/agent/env";
import { discoveryJson, preflight } from "@/lib/server/agent/http";

/** GET /openapi.json: OpenAPI 3.1 for /api/agent/* (the service-desc of the API catalog). */
export function GET(request: Request) {
  return discoveryJson(openApi(siteFor(request.url)), "application/openapi+json");
}

export const OPTIONS = preflight;
