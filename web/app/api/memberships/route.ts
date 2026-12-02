import { json, sessionWallet } from "@/lib/server/backend";
import { handleAnswerInvite, handleListMemberships, type Deps } from "@/lib/server/team-handlers";
import { logError, teamStore } from "@/lib/server/team-store";

/**
 * A person's invitations and teams.
 * - GET: invitations and teams of the signed-in wallet, with each business's name and description.
 * - POST { employer, action: "accept" | "decline" }: accepting lets that business see your
 *   attendance; declining (or leaving) removes you from its list. Neither changes anything on chain:
 *   being paid never needs an invitation.
 */
async function deps(request: Request): Promise<Deps> {
  const store = teamStore();
  return { store, wallet: store ? await sessionWallet(request) : null, onError: logError };
}

const send = (r: { status: number; body: unknown }) => json(r.body, r.status);

export async function GET(request: Request) {
  return send(await handleListMemberships(await deps(request)));
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  return send(await handleAnswerInvite(await deps(request), body));
}
