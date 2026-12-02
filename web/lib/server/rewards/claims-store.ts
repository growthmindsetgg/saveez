import { configured, db } from "../backend.ts";
import type { ClaimStore } from "./claims-handlers.ts";

/**
 * The Supabase side of the badge claim handlers. Server only: it uses the service key through db().
 * `claimStore()` is null when the account database is not connected.
 */

function check<T>(res: { data: T; error: unknown }, what: string): T {
  if (res.error) throw new Error(`${what} failed`);
  return res.data;
}

const supabaseClaimStore: ClaimStore = {
  async list(chainId, wallet) {
    const data = check(await db().from("badge_claims").select("badge_id, claimed_at").eq("chain_id", chainId).eq("wallet", wallet), "badge claims read");
    return (data ?? []) as { badge_id: string; claimed_at: string }[];
  },
  async add(chainId, wallet, ids) {
    if (ids.length === 0) return;
    const rows = ids.map((badge_id) => ({ chain_id: chainId, wallet, badge_id }));
    check(await db().from("badge_claims").upsert(rows, { onConflict: "chain_id,wallet,badge_id", ignoreDuplicates: true }), "badge claims write");
  },
};

export const claimStore = (): ClaimStore | null => (configured() ? supabaseClaimStore : null);

export function logClaimError(where: string, e: unknown) {
  console.error(`${where}:`, e instanceof Error ? e.message : "error");
}
