import { isAddress, metaAnswer, walletPoints } from "@/lib/server/points/api";
import { POINTS_CACHE, pointsDeps } from "@/lib/server/points/deps";

/**
 * GET /api/points?address=0x...: one wallet's points (this week, last week, all time, history).
 * Public and read only: the data is public chain data turned into scores. Without the account database
 * it answers 200 with `configured: false` (the page explains), never an error. Without `address` it
 * answers only the network, the running week and the note.
 */
export async function GET(request: Request) {
  const address = new URL(request.url).searchParams.get("address");
  if (address !== null && address !== "" && !isAddress(address)) {
    return Response.json({ error: "address must be a 0x wallet address (40 hex characters)." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  try {
    // No wallet: the network and the running week only, with no database read at all.
    if (!address) return Response.json({ ...metaAnswer(pointsDeps()), address: null }, { headers: { "Cache-Control": POINTS_CACHE } });
    return Response.json(await walletPoints(pointsDeps(), address), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("points read failed:", e instanceof Error ? e.message : e);
    return Response.json({ error: "Points are not available right now. Try again later.", code: "points_unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
