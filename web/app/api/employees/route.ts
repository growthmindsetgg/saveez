import { json, sessionWallet } from "@/lib/server/backend";
import { handleAddMember, handleEditMember, handleListTeam, handleRemoveMember, type Deps } from "@/lib/server/team-handlers";
import { logError, teamStore } from "@/lib/server/team-store";

/**
 * An employer's own team list. Only the signed-in employer can read or change it. Rules and
 * validation live in lib/server/team-handlers.ts and lib/business.ts.
 * - GET: the list. POST: add by wallet or SaveEZ ID (adding again updates, status kept).
 * - PATCH: edit name, role or salary. DELETE ?wallet=: remove.
 * A new member starts as "invited". The business can pay them straight away (on chain, no consent
 * needed), but it only sees their attendance once they accept (see /api/memberships).
 */
async function deps(request: Request): Promise<Deps> {
  const store = teamStore();
  return { store, wallet: store ? await sessionWallet(request) : null, onError: logError };
}

const send = (r: { status: number; body: unknown }) => json(r.body, r.status);
const body = (request: Request) => request.json().catch(() => null);

export async function GET(request: Request) {
  return send(await handleListTeam(await deps(request)));
}

export async function POST(request: Request) {
  return send(await handleAddMember(await deps(request), await body(request)));
}

export async function PATCH(request: Request) {
  return send(await handleEditMember(await deps(request), await body(request)));
}

export async function DELETE(request: Request) {
  return send(await handleRemoveMember(await deps(request), new URL(request.url).searchParams.get("wallet")));
}
