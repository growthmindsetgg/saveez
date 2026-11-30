import { llmsTxt } from "@/lib/server/agent/discovery";
import { siteFor } from "@/lib/server/agent/env";
import { discoveryText, tokenEstimate } from "@/lib/server/agent/http";

/** GET /llms.txt: short guide for language models (llmstxt.org). */
export function GET(request: Request) {
  const body = llmsTxt(siteFor(request.url));
  return discoveryText(body, "text/markdown", { "x-markdown-tokens": tokenEstimate(body) });
}
