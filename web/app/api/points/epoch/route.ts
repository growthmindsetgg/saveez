import { CHAIN_ID } from "@/lib/network";
import { configured } from "@/lib/server/backend";
import { epochExport } from "@/lib/server/points/read";
import { supabasePointsStore } from "@/lib/server/points/store";

/**
 * GET /api/points/epoch?epoch=N&offset=0&limit=500: one stored epoch for the verify script
 * (scripts/verify-points.mjs): the block range, rules version and both hashes, and a page of rows
 * (wallet, points, breakdown). Public chain data only. Without the database: 503.
 */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const asked = q.get("epoch");
  const epoch = asked === null || asked.trim() === "" ? NaN : Number(asked);
  const offset = Math.max(0, Math.trunc(Number(q.get("offset") ?? 0)) || 0);
  const limit = Math.min(1000, Math.max(1, Math.trunc(Number(q.get("limit") ?? 500)) || 500));
  const headers = { "Cache-Control": "no-store" };
  if (!Number.isInteger(epoch) || epoch < 0 || epoch > 100_000) return Response.json({ error: "epoch is required: a whole number from 0 to 100000." }, { status: 400, headers });
  if (!configured()) return Response.json({ configured: false, error: "The account database is not connected." }, { status: 503, headers });
  try {
    const record = await supabasePointsStore().getEpoch(CHAIN_ID, epoch);
    if (!record) return Response.json({ error: "That epoch is not stored yet." }, { status: 404, headers });
    const rows = await epochExport(CHAIN_ID, epoch, offset, limit);
    return Response.json({ epoch: record, offset, limit, rows }, { headers: record.status === "final" ? { "Cache-Control": "public, max-age=300, s-maxage=3600" } : headers });
  } catch (e) {
    console.error("points export failed:", e instanceof Error ? e.message : e);
    return Response.json({ error: "Points are not available right now. Try again later.", code: "points_unavailable" }, { status: 503, headers });
  }
}
