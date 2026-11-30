import { robotsTxt } from "@/lib/server/agent/discovery";
import { siteFor } from "@/lib/server/agent/env";
import { discoveryText } from "@/lib/server/agent/http";

/** GET /robots.txt: crawl rules, AI bot groups and Content-Signal (lib/server/agent/discovery.ts). */
export function GET(request: Request) {
  return discoveryText(robotsTxt(siteFor(request.url)), "text/plain");
}
