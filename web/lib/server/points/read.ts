import { db } from "../backend.ts";
import { LEADERBOARD_MIN_POINTS } from "../../points/rules.ts";
import type { Track } from "../../points/api-types.ts";
import type { Breakdown } from "../../points/score.ts";
import type { PointsReader } from "./api.ts";
import { epochFromRow } from "./store.ts";

/**
 * Read side of the points tables for the site and agent API (service role, server only). Leaderboards hide
 * flagged wallets and anyone below the cosmetic minimum; the score itself is still recorded.
 * All-time totals come from the `points_totals` view (final epochs only), so there is no second table to drift.
 */

function fail(what: string, error: { message: string } | null) {
  if (error) throw new Error(`${what}: ${error.message}`);
}

export function supabasePointsReader(): PointsReader {
  const c = () => db();
  const listed = (chainId: number, epoch: number, track: Track) => c().from("points_scores").select("wallet, points", { count: "exact", head: false }).eq("chain_id", chainId).eq("epoch", epoch).eq("track", track).eq("flagged", false).gte("points", LEADERBOARD_MIN_POINTS);
  return {
    async epochs(chainId, epochs) {
      if (epochs.length === 0) return [];
      const { data, error } = await c().from("points_epochs").select("*").eq("chain_id", chainId).in("epoch", epochs);
      fail("points epochs read failed", error);
      return ((data ?? []) as Parameters<typeof epochFromRow>[0][]).map(epochFromRow);
    },
    async lastFinalEpoch(chainId) {
      const { data, error } = await c().from("points_epochs").select("epoch").eq("chain_id", chainId).eq("status", "final").order("epoch", { ascending: false }).limit(1);
      fail("points epochs read failed", error);
      return data && data.length ? Number((data[0] as { epoch: number }).epoch) : null;
    },
    async walletScores(chainId, wallet, limit) {
      const { data, error } = await c().from("points_scores").select("epoch, wallet, points, track, breakdown, flagged").eq("chain_id", chainId).eq("wallet", wallet).order("epoch", { ascending: false }).limit(limit);
      fail("points read failed", error);
      return ((data ?? []) as { epoch: number; wallet: string; points: number; track: Track; breakdown: Breakdown; flagged: boolean }[]).map((r) => ({ epoch: Number(r.epoch), wallet: r.wallet, points: r.points, track: r.track, breakdown: r.breakdown, flagged: r.flagged }));
    },
    async countAbove(chainId, epoch, track, points) {
      const { count, error } = await c().from("points_scores").select("wallet", { count: "exact", head: true }).eq("chain_id", chainId).eq("epoch", epoch).eq("track", track).eq("flagged", false).gte("points", LEADERBOARD_MIN_POINTS).gt("points", points);
      fail("points rank failed", error);
      return count ?? 0;
    },
    async board(chainId, epoch, track, limit) {
      const { data, error } = await listed(chainId, epoch, track).order("points", { ascending: false }).order("wallet", { ascending: true }).limit(limit);
      fail("points leaderboard failed", error);
      return (data ?? []) as { wallet: string; points: number }[];
    },
    async allTimeBoard(chainId, track, limit) {
      const { data, error } = await c().from("points_totals").select("wallet, points, weeks").eq("chain_id", chainId).eq("track", track).gte("points", LEADERBOARD_MIN_POINTS).order("points", { ascending: false }).order("wallet", { ascending: true }).limit(limit);
      fail("points leaderboard failed", error);
      return (data ?? []) as { wallet: string; points: number; weeks: number }[];
    },
    async allTime(chainId, wallet, track) {
      let q = c().from("points_totals").select("points, weeks").eq("chain_id", chainId).eq("wallet", wallet);
      if (track) q = q.eq("track", track);
      const { data, error } = await q;
      fail("points read failed", error);
      const rows = (data ?? []) as { points: number; weeks: number }[];
      return { points: rows.reduce((n, r) => n + r.points, 0), weeks: rows.reduce((n, r) => n + r.weeks, 0) };
    },
    async countAboveAllTime(chainId, track, points) {
      const { count, error } = await c().from("points_totals").select("wallet", { count: "exact", head: true }).eq("chain_id", chainId).eq("track", track).gte("points", LEADERBOARD_MIN_POINTS).gt("points", points);
      fail("points rank failed", error);
      return count ?? 0;
    },
    async hiddenCount(chainId, scope, track) {
      let q = c().from("points_scores").select("wallet", { count: "exact", head: true }).eq("chain_id", chainId).eq("track", track).eq("flagged", true).gte("points", LEADERBOARD_MIN_POINTS);
      if (scope === "all") {
        // Finished weeks are final in order, so every epoch up to the last final one is final.
        const { data, error } = await c().from("points_epochs").select("epoch").eq("chain_id", chainId).eq("status", "final").order("epoch", { ascending: false }).limit(1);
        fail("points epochs read failed", error);
        if (!data || data.length === 0) return 0;
        q = q.lte("epoch", Number((data[0] as { epoch: number }).epoch));
      } else {
        q = q.eq("epoch", scope.epoch);
      }
      const { count, error } = await q;
      fail("points hidden count failed", error);
      return count ?? 0;
    },
  };
}

/** The rows of one epoch for the verify script (all wallets, flagged included, as scored), a page at a time. */
export async function epochExport(chainId: number, epoch: number, offset: number, limit: number) {
  const { data, error } = await db().from("points_scores").select("wallet, points, breakdown").eq("chain_id", chainId).eq("epoch", epoch).order("wallet", { ascending: true }).range(offset, offset + limit - 1);
  fail("points export failed", error);
  return (data ?? []) as { wallet: string; points: number; breakdown: Breakdown }[];
}
