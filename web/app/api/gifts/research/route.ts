import { connection } from "next/server";
import { createPublicClient, http } from "viem";
import { giftBoxAbi } from "@/lib/abis";
import { GIFT_BOX } from "@/lib/contracts";
import { KIND, researchPick } from "@/lib/gifts/mix";
import { STATUS } from "@/lib/gifts/status";
import { CHAIN, RPC_URL } from "@/lib/network";
import { supabaseStore } from "@/lib/research/engine/store";
import { UNIVERSE } from "@/lib/research/universe";
import { configured, db, json, needSignIn, sessionWallet } from "@/lib/server/backend";
import { geoGuard } from "@/lib/server/geo";

/**
 * Research-pick gift boxes (audit W-05: the pick is built from the paid weekly report, so it is not
 * handed to everyone).
 *
 * GET /api/gifts/research             -> { ready, weekOf?, reason? }  whether a research pick exists (senders)
 * GET /api/gifts/research?gift=<id>   -> { pick: { weekOf, source, legs } | null, reason? }  (451 from a blocked country, lib/server/geo.ts)
 *   only for the signed-in wallet that is the on-chain recipient of that PENDING research gift: the
 *   legs are needed to open it (GiftBox.open takes them from the opener), and go on the chain then.
 *
 * Built from the latest APPROVED live weekly report only (never the labelled sample, never an
 * unapproved draft), and only from the researched assets. Spends no report credit.
 */
const chain = createPublicClient({ chain: CHAIN, transport: http(RPC_URL) });

export async function GET(request: Request) {
  await connection();
  if (!configured()) return json({ ready: false, pick: null, reason: "The research database is not connected here." });
  const giftParam = new URL(request.url).searchParams.get("gift");
  try {
    const latest = await supabaseStore(db()).latestWeekly(true);
    if (!latest?.approved) return json({ ready: false, pick: null, reason: "There is no approved weekly research report yet." });
    const pick = researchPick(latest.report, UNIVERSE.map((a) => a.assetId));
    const reason = pick
      ? undefined
      : !latest.report.assets.some((a) => a.status === "ok")
        ? `The report for the week of ${latest.report.weekOf} has no readings, so there is no research pick until the next report is approved.`
        : `The approved report for the week of ${latest.report.weekOf} rates no asset Accumulate or Hold, so there is no research pick this week.`;
    if (giftParam === null) return json({ ready: !!pick, ...(pick ? { weekOf: pick.weekOf } : {}), ...(reason ? { reason } : {}) });

    // The legs themselves: only for the recipient of a pending research gift, read from the chain.
    // They are the input of the open transaction (it buys stock tokens), so the country check applies.
    const blocked = geoGuard(request);
    if (blocked) return blocked;
    if (!/^[1-9][0-9]{0,17}$/.test(giftParam)) return json({ pick: null, reason: "Bad gift id." }, 400);
    const me = await sessionWallet(request);
    if (!me) return needSignIn();
    if (!GIFT_BOX) return json({ pick: null, reason: "Gift boxes are not deployed on this network." }, 503);
    const g = await chain.readContract({ address: GIFT_BOX, abi: giftBoxAbi, functionName: "giftOf", args: [BigInt(giftParam)] });
    if (g.recipient.toLowerCase() !== me || Number(g.status) !== STATUS.Pending || Number(g.kind) !== KIND.Research)
      return json({ pick: null, reason: "Only the person a waiting research gift is for can open it." }, 403);
    return json(pick ? { pick } : { pick: null, reason });
  } catch {
    return json({ ready: false, pick: null, reason: "Could not read the research right now." }, 502);
  }
}
