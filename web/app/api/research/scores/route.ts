import { connection } from "next/server";
import { configured, db, json, sessionWallet, today } from "@/lib/server/backend";
import { isReviewer } from "@/lib/research/engine/reviewers";
import { scoresReply } from "@/lib/research/engine/snapshot";
import { supabaseStore } from "@/lib/research/engine/store";

/**
 * GET /api/research/scores?asset=AAPL -> { scores: DailyScore[], calibration, reviewedOnly }.
 * Public track record: only calls a reviewer graded and whose 5-day result is in, wrong calls
 * included. Reviewers see every call (daily calls stay internal until reviewed, audit W-04).
 */
export async function GET(request: Request) {
  await connection();
  const assetId = new URL(request.url).searchParams.get("asset");
  const reviewer = isReviewer(await sessionWallet(request));
  const reply = await scoresReply(configured() ? supabaseStore(db()) : null, assetId, today(), reviewer);
  return json(reply.body, reply.status, reply.publicCache ? { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" } : {});
}
