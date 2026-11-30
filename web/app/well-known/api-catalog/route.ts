import { apiCatalog } from "@/lib/server/agent/discovery";
import { siteFor } from "@/lib/server/agent/env";
import { PUBLIC_CORS, discoveryJson, preflight } from "@/lib/server/agent/http";

/** GET /.well-known/api-catalog: RFC 9727 API catalog (application/linkset+json). */
export function GET(request: Request) {
  return discoveryJson(apiCatalog(siteFor(request.url)), "application/linkset+json");
}

/** RFC 9727 asks for HEAD with a Link header pointing at the catalog itself. */
export function HEAD() {
  return new Response(null, {
    status: 200,
    headers: { "Content-Type": "application/linkset+json; charset=utf-8", Link: '</.well-known/api-catalog>; rel="api-catalog"', ...PUBLIC_CORS },
  });
}

export const OPTIONS = preflight;
