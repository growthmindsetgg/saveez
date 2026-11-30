import { weeklyRouteReply } from "@/lib/research/weekly-route";

/**
 * GET /api/research/weekly?weekOf=YYYY-MM-DD -> { report: WeeklyReport, access: AccessCheck }.
 * Latest approved report when weekOf is missing; unapproved reports only for reviewers; the
 * labelled sample (kind "sample") when there is none or the database is not connected.
 * GET never spends a credit (audit W-07: a link on another site must not use one up). A report that
 * needs a credit answers 402 with `unlock: { weekOf, method: "POST", url }`; POST that to spend it
 * (app/api/research/weekly/unlock). Answers that went through a paid access check are never publicly cached.
 */
export async function GET(request: Request) {
  return weeklyRouteReply(request, false, new URL(request.url).searchParams.get("weekOf"));
}
