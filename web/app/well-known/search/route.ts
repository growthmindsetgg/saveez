import { siteFor } from "@/lib/server/agent/env";
import { markdown, preflight } from "@/lib/server/agent/http";
import { searchMarkdown } from "@/lib/server/agent/markdown";
import { agentDeps, agentLimit } from "@/lib/server/agent/runtime";
import { AGENT_RULES } from "@/lib/server/agent/limit";

/** GET /.well-known/search?q=...: site search for agents, answered in markdown. */
export async function GET(request: Request) {
  const limited = await agentLimit(request, AGENT_RULES.read, false);
  if (limited.limited) return markdown("# Too many requests\n\nWait a moment and try again.\n", 429, { "Retry-After": String(limited.retryAfter) });
  const url = new URL(request.url);
  const q = url.searchParams.get("q") ?? "";
  if (!q.trim()) return markdown('# Search\n\nAdd a query: /.well-known/search?q=nvda\n', 400, { "Accept-Query": "q" });
  const body = await searchMarkdown(q, siteFor(request.url), agentDeps().markets);
  return markdown(body, 200, { "Accept-Query": "q" });
}

export const OPTIONS = preflight;
