import { json, sessionWallet } from "@/lib/server/backend";
import { handleClaim, handleListClaims, type ClaimDeps } from "@/lib/server/rewards/claims-handlers";
import { claimStore, logClaimError } from "@/lib/server/rewards/claims-store";
import { CHAIN_ID } from "@/lib/network";

/**
 * Badge claims for the Rewards hub (/points). Signed in with the wallet session (POST /api/session).
 * - GET: your claims on this network.
 * - POST { badges: [ids] }: claim, idempotent (a badge claimed before keeps its first time).
 * A claim is an off-chain acknowledgement only: no token, no money, no XP, and it never changes whether a
 * badge is earned (the chain decides that). Without the database: 503 `backend_not_configured`; signed out:
 * 401 `sign_in_required`. The page then keeps claims on the device. Rules: lib/server/rewards/claims-handlers.ts.
 */
async function deps(request: Request): Promise<ClaimDeps> {
  const store = claimStore();
  return { store, wallet: store ? await sessionWallet(request) : null, chainId: CHAIN_ID, onError: logClaimError };
}

const send = (r: { status: number; body: unknown }) => json(r.body, r.status);

export async function GET(request: Request) {
  return send(await handleListClaims(await deps(request)));
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  return send(await handleClaim(await deps(request), body));
}
