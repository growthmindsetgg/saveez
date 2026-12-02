import { handleTrack } from "@/lib/server/analytics/track";

/** POST /api/track: the analytics beacon (lib/server/analytics/track.ts, docs/ADMIN.md). */
export async function POST(request: Request) {
  return handleTrack(request);
}
