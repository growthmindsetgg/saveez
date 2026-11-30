import { connection } from "next/server";
import { geoCheck } from "@/lib/server/geo";

/**
 * GET /api/geo -> { country, status, blocked, reason?, message? }
 * Whether SaveEZ may offer tokenized stocks to this visitor, from the hosting provider's country header
 * (lib/server/geo.ts). The UI fetches it to show the notice and the browser gate (lib/tx-eligibility.ts)
 * uses it; pages stay static. Read only, always 200, never cached: the answer depends on who asks.
 * `reason` says why it is blocked: "country" (a listed country), "unknown" (in production the country
 * could not be told: Tor, a proxy code, no header) or "config" (the site is not set up, see
 * lib/server/edge-config.ts). An IP check only (a VPN gets past it), see lib/server/geo.ts.
 */
export async function GET(request: Request) {
  await connection();
  const { country, status, blocked, reason, message } = geoCheck(request.headers);
  return new Response(JSON.stringify({ country, status, blocked, ...(reason ? { reason } : {}), ...(message ? { message } : {}) }), {
    status: 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store", Vary: "x-vercel-ip-country" },
  });
}
