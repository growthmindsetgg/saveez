import { poppyManifest } from "@/lib/server/agent/discovery";
import { siteFor } from "@/lib/server/agent/env";
import { discoveryJson, preflight } from "@/lib/server/agent/http";

/** GET /.well-known/poppy.json: Personal Agent Protocol website-only declaration (no sessions, no auth issuer). */
export function GET(request: Request) {
  return discoveryJson(poppyManifest(siteFor(request.url)));
}

export const OPTIONS = preflight;
