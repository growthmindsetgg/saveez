import { isAddress, leaderboard, parseScope, parseTrack } from "@/lib/server/points/api";
import { POINTS_CACHE, pointsDeps } from "@/lib/server/points/deps";

/**
 * GET /api/points/leaderboard?track=people|agents&scope=last|current|all&address=0x...
 * The top 50 listed wallets (flagged wallets and wallets under the minimum are not listed) and, with
 * `address`, that wallet's own row. Public and read only.
 */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const track = parseTrack(q.get("track"));
  const scope = parseScope(q.get("scope"));
  const address = q.get("address");
  const bad = (error: string) => Response.json({ error }, { status: 400, headers: { "Cache-Control": "no-store" } });
  if (!track) return bad("track must be people or agents.");
  if (!scope) return bad("scope must be last, current or all.");
  if (address && !isAddress(address)) return bad("address must be a 0x wallet address (40 hex characters).");
  try {
    const body = await leaderboard(pointsDeps(), track, scope, address || null);
    return Response.json(body, { headers: { "Cache-Control": address ? "no-store" : POINTS_CACHE } });
  } catch (e) {
    console.error("points leaderboard failed:", e instanceof Error ? e.message : e);
    return Response.json({ error: "Points are not available right now. Try again later.", code: "points_unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
