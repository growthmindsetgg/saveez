import { siteFor } from "@/lib/server/agent/env";
import { discoveryText, preflight } from "@/lib/server/agent/http";
import { skillMarkdown } from "@/lib/server/agent/skills";

/** GET /.well-known/agent-skills/<name>/SKILL.md: exactly the bytes the index digest was computed from. */
export async function GET(request: Request, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params;
  const body = skillMarkdown(name, siteFor(request.url));
  if (body === undefined) return new Response("Not found\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return discoveryText(body, "text/markdown");
}

export const OPTIONS = preflight;
