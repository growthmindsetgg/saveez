import { json, needSignIn, sessionWallet } from "@/lib/server/backend";
import { weeklyRouteReply } from "@/lib/research/weekly-route";

/**
 * POST /api/research/weekly/unlock { weekOf: "YYYY-MM-DD" } -> { report, access }.
 * Spends one Monday credit on that week's published report (reopening an unlocked Monday is free),
 * then returns it. The explicit POST is what spends a credit (audit W-07); GET never does.
 */
export async function POST(request: Request) {
  if (!(await sessionWallet(request))) return needSignIn();
  const body = ((await request.json().catch(() => null)) ?? {}) as { weekOf?: unknown };
  if (typeof body.weekOf !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.weekOf)) return json({ error: "weekOf must be YYYY-MM-DD." }, 400);
  return weeklyRouteReply(request, true, body.weekOf);
}
