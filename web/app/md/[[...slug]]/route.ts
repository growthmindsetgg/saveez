import { siteFor } from "@/lib/server/agent/env";
import { markdown } from "@/lib/server/agent/http";
import { pageMarkdown } from "@/lib/server/agent/markdown";
import { agentDeps } from "@/lib/server/agent/runtime";

/**
 * GET /md/<page>: markdown version of a public page. next.config.ts rewrites "/", "/start",
 * "/invest", "/markets", "/agents", "/docs", "/guide" and "/xp" here when the request sends
 * `Accept: text/markdown`. Answered with `Vary: Accept` and `Cache-Control: private` (see markdown()
 * in lib/server/agent/http.ts): a shared cache keyed on the URL only must never keep this variant,
 * because Next.js does not let the HTML variant of an app page carry `Vary: Accept` (audit A-08).
 */
export async function GET(request: Request, ctx: { params: Promise<{ slug?: string[] }> }) {
  const { slug } = await ctx.params;
  const page = (slug ?? []).join("/");
  const body = await pageMarkdown(page, siteFor(request.url), agentDeps().markets);
  // The unknown path is not echoed back (A-11).
  if (body === null) return markdown("# Not found\n\nThere is no markdown version of that page. Try /md, /md/markets or /llms.txt.\n", 404, {}, { negotiated: true });
  return markdown(body, 200, {}, { negotiated: true });
}
