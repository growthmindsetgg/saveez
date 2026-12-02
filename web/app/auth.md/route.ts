import { authMd } from "@/lib/server/agent/discovery";
import { siteFor } from "@/lib/server/agent/env";
import { discoveryText, preflight, tokenEstimate } from "@/lib/server/agent/http";

/** GET /auth.md: how agents authenticate (they do not need to: no key, account or OAuth). */
export function GET(request: Request) {
  const body = authMd(siteFor(request.url));
  return discoveryText(body, "text/markdown", { "x-markdown-tokens": tokenEstimate(body) });
}

export const OPTIONS = preflight;
