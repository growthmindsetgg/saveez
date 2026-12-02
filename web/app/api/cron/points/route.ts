import { epochZero } from "@/lib/points/epoch";
import { CHAIN_ID, NETWORK } from "@/lib/network";
import { configured, json } from "@/lib/server/backend";
import { cronAuthorized } from "@/lib/server/keeper";
import { pointsContracts } from "@/lib/server/points/addresses";
import { createRpcChain } from "@/lib/server/points/chain";
import { runPoints, type RunMode } from "@/lib/server/points/run";
import { supabasePointsStore } from "@/lib/server/points/store";

/**
 * The weekly points job (docs/POINTS-PROGRAM.md 2.7). Vercel cron calls it twice (vercel.json): Monday
 * 02:00 UTC and every day 03:00 UTC. Both run the same catch-up path, so a missed Monday heals itself:
 * every finished epoch after the last final one is closed (oldest first, at most 4 a run), then the
 * current week is refreshed as provisional. Idempotent: every write is an upsert and a final epoch is
 * never rewritten. Guarded like the keeper (CRON_SECRET, the same Bearer check).
 *
 * The ?run=weekly|daily in vercel.json is only a label that keeps the two cron entries distinct; it changes nothing.
 * Optional query: mode=close|refresh limits the work; recheck=1 recomputes final epochs and reports a
 * difference without writing. Needs the account database; the chain reads use POINTS_RPC_URL, else
 * KEEPER_RPC_URL, else the site's RPC (use a paid RPC on mainnet).
 */
export const maxDuration = 300;

export async function GET(request: Request) {
  if (!cronAuthorized(request.headers.get("authorization"), process.env.CRON_SECRET)) return json({ error: "Not allowed." }, 401);
  if (!configured()) return json({ ok: false, error: "The account database is not connected, so points are not computed." }, 503);
  const contracts = pointsContracts();
  const chain = contracts ? createRpcChain() : null;
  if (!contracts || !chain) return json({ ok: false, error: "SaveEZ is not deployed on this network yet." }, 503);
  const q = new URL(request.url).searchParams;
  const asked = q.get("mode");
  const mode: RunMode = asked === "close" || asked === "refresh" ? asked : "all";
  try {
    const report = await runPoints({
      chainId: CHAIN_ID,
      zero: epochZero(NETWORK, process.env),
      chain,
      store: supabasePointsStore(),
      excluded: contracts.excluded,
      now: Math.floor(Date.now() / 1000),
      mode,
      recheckFinal: q.get("recheck") === "1",
    });
    // `partial` (out of time, progress saved) is not an error: the next run continues where this one stopped.
    return json({ ok: report.status !== "error", chainId: CHAIN_ID, ...report });
  } catch (e) {
    console.error("points run failed:", e instanceof Error ? e.message : e);
    return json({ ok: false, error: "The points job failed. It will retry with the same inputs on the next run." }, 500);
  }
}
