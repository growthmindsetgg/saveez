import { llmsFullTxt } from "@/lib/server/agent/discovery";
import { siteFor } from "@/lib/server/agent/env";
import { discoveryText, tokenEstimate } from "@/lib/server/agent/http";

/** GET /llms-full.txt: the full guide for language models, with every tool's input schema. */
export function GET(request: Request) {
  const body = llmsFullTxt(siteFor(request.url));
  return discoveryText(body, "text/markdown", { "x-markdown-tokens": tokenEstimate(body) });
}
