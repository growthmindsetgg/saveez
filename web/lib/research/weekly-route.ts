import { connection } from "next/server";
import { configured, db, json, sessionWallet } from "../server/backend.ts";
import { checkReportAccess, consumeReportCredit } from "./access/gate.ts";
import { researchFlags } from "./flags.ts";
import { isReviewer } from "./engine/reviewers.ts";
import { weeklyReply } from "./engine/snapshot.ts";
import { supabaseStore } from "./engine/store.ts";

/**
 * Shared by GET /api/research/weekly (never spends a credit) and POST /api/research/weekly/unlock
 * (spends one credit on the Monday named in the body). Audit W-07: spending is a state change, so it
 * needs an explicit POST, which the origin check in proxy.ts covers; a link can never spend one.
 */
export async function weeklyRouteReply(request: Request, spend: boolean, weekOf: string | null) {
  await connection();
  const wallet = await sessionWallet(request);
  const reviewer = isReviewer(wallet);
  const r = await weeklyReply(configured() ? supabaseStore(db()) : null, {
    weekOf,
    reviewer,
    access: () => checkReportAccess({ wallet, product: "weekly-report", ...(weekOf ? { weekOf } : {}) }),
    consume: spend
      ? async (week) => {
          if (!wallet) throw new Error("no wallet to spend a credit from");
          await consumeReportCredit(wallet, week);
        }
      : undefined,
    paidCheck: researchFlags().paywallEnabled && Boolean(wallet),
  });
  return json(r.body, r.status, r.publicCache ? { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" } : {});
}
