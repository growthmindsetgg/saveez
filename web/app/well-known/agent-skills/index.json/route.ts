import { siteFor } from "@/lib/server/agent/env";
import { discoveryJson, preflight } from "@/lib/server/agent/http";
import { skillsIndex } from "@/lib/server/agent/skills";

/** GET /.well-known/agent-skills/index.json: Agent Skills discovery index (v0.2.0) with sha256 digests. */
export function GET(request: Request) {
  return discoveryJson(skillsIndex(siteFor(request.url)));
}

export const OPTIONS = preflight;
