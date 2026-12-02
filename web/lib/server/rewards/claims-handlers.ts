import { claimsFromRows, parseClaimIds } from "../../rewards/claims.ts";

/**
 * Framework-free handlers behind /api/rewards/claims (same pattern as team-handlers.ts): the session and the
 * database are passed in, so every rule is unit tested (claims-handlers.test.ts) and the route stays short.
 *
 * - A claim is an off-chain acknowledgement of a badge: no token, no money, no XP. Whether a badge is earned is
 *   decided by the chain in the browser (lib/game.ts); a claim for a badge that is not earned shows nothing.
 * - The wallet comes only from the signed-in session, never from the request body.
 * - `store: null`: the account database is not connected (503 `backend_not_configured`). A store error (for
 *   example the `badge_claims` table not created yet) answers 503 `claims_unavailable`. In both cases the
 *   page keeps claims on the device instead.
 */

export type Result = { status: number; body: unknown };

export type ClaimRow = { badge_id: string; claimed_at: string };

/** The database side. Every method throws on a database error. */
export interface ClaimStore {
  list(chainId: number, wallet: string): Promise<ClaimRow[]>;
  /** Insert one row per id; an id already claimed keeps its first `claimed_at` (insert, ignore duplicates). */
  add(chainId: number, wallet: string, ids: readonly string[]): Promise<void>;
}

export type ClaimDeps = { store: ClaimStore | null; wallet: string | null; chainId: number; onError?: (where: string, e: unknown) => void };

export const NOT_CONFIGURED: Result = {
  status: 503,
  body: { configured: false, code: "backend_not_configured", error: "Badge claims are kept on this device: the account database is not connected here." },
};
export const NEED_SIGN_IN: Result = { status: 401, body: { code: "sign_in_required", error: "Sign in with your wallet first." } };
const UNAVAILABLE: Result = { status: 503, body: { configured: true, code: "claims_unavailable", error: "Badge claims cannot be saved to your account right now. They are kept on this device." } };
const BAD: Result = { status: 400, body: { code: "invalid_input", error: "Send the badges to claim as { badges: [badge ids] }." } };

function guard(d: ClaimDeps): Result | null {
  if (!d.store) return NOT_CONFIGURED;
  if (!d.wallet || !/^0x[0-9a-f]{40}$/.test(d.wallet)) return NEED_SIGN_IN;
  return null;
}

/** GET: the signed-in wallet's claims on this network, as `{ claims: { badgeId: isoTime } }`. */
export async function handleListClaims(d: ClaimDeps): Promise<Result> {
  const stop = guard(d);
  if (stop) return stop;
  try {
    const rows = await d.store!.list(d.chainId, d.wallet!);
    return { status: 200, body: { configured: true, claims: claimsFromRows(rows) } };
  } catch (e) {
    d.onError?.("claims.list", e);
    return UNAVAILABLE;
  }
}

/** POST `{ badges: [...] }`: claim, idempotent. Answers with every claim of the wallet (first times kept). */
export async function handleClaim(d: ClaimDeps, body: unknown): Promise<Result> {
  const stop = guard(d);
  if (stop) return stop;
  const ids = parseClaimIds(body);
  if (!ids) return BAD;
  try {
    await d.store!.add(d.chainId, d.wallet!, ids);
    const rows = await d.store!.list(d.chainId, d.wallet!);
    return { status: 200, body: { configured: true, claimed: ids, claims: claimsFromRows(rows) } };
  } catch (e) {
    d.onError?.("claims.add", e);
    return UNAVAILABLE;
  }
}
