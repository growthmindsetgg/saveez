import { MAX_TEAM, businessInput, firstProblem, memberInput, memberPatch, membershipAnswer } from "../business.ts";

/**
 * Framework-free handlers behind /api/business, /api/employees and /api/memberships. The session and
 * the database are passed in, so every rule is unit tested (team-handlers.test.ts) and the routes stay
 * a few lines each (same pattern as lib/research/portfolio/handlers.ts).
 *
 * - `store: null` means the account database is not connected: every signed-in call answers 503
 *   with code `backend_not_configured`, so the browser can say so honestly.
 * - `wallet` is the signed-in wallet (lowercase) after the session was checked, or null.
 * - Nothing here touches money. Paying people happens on chain (Payroll.sol) and never needs this list.
 */

export type Result = { status: number; body: unknown };

export type BusinessRow = {
  owner_wallet: string;
  name: string;
  description: string;
  website: string | null;
  industry: string | null;
  team_size: string | null;
  pay_rhythm: string | null;
};

export type MemberRow = {
  employer_wallet: string;
  employee_wallet: string;
  name: string;
  role: string;
  salary_usdc: string | number;
  status: "invited" | "accepted";
};

/** The database side. Every method throws on a database error. */
export interface TeamStore {
  ensureProfile(wallet: string): Promise<void>;
  setAccountType(wallet: string, type: "individual" | "business"): Promise<void>;
  getBusiness(owner: string): Promise<BusinessRow | null>;
  /** Writes only the fields given; a new row gets defaults for the rest. */
  upsertBusiness(owner: string, fields: Partial<Omit<BusinessRow, "owner_wallet">> & { name: string }): Promise<void>;
  publicBusinesses(owners: string[]): Promise<{ owner_wallet: string; name: string; description: string }[]>;
  walletForId(uid: string): Promise<string | null>;
  listTeam(employer: string): Promise<MemberRow[]>;
  /** Adds the member, or updates name, role and salary of an existing one (status kept). */
  upsertMember(row: Omit<MemberRow, "status">): Promise<void>;
  updateMember(employer: string, employee: string, fields: Partial<Pick<MemberRow, "name" | "role" | "salary_usdc">>): Promise<boolean>;
  deleteMember(employer: string, employee: string): Promise<boolean>;
  /** Invitations and teams the wallet is on, with each business's public profile when it has one. */
  membershipsOf(employee: string): Promise<{ employer_wallet: string; role: string; status: "invited" | "accepted" }[]>;
  answer(employer: string, employee: string, action: "accept" | "decline"): Promise<boolean>;
}

export type Deps = { store: TeamStore | null; wallet: string | null; onError?: (where: string, e: unknown) => void };

export const NOT_CONFIGURED: Result = {
  status: 503,
  body: {
    configured: false,
    code: "backend_not_configured",
    error: "Business profiles and team lists need the SaveEZ database, which is not connected on this site yet. Payroll on chain still works.",
  },
};
const NEED_SIGN_IN: Result = { status: 401, body: { code: "sign_in_required", error: "Sign in with your wallet first." } };
const bad = (error: string): Result => ({ status: 400, body: { code: "invalid_input", error } });
const failed = (error: string): Result => ({ status: 500, body: { code: "database_error", error } });
const isWallet = (s: unknown): s is string => typeof s === "string" && /^0x[0-9a-fA-F]{40}$/.test(s);

/** Shape a stored business for the browser (camelCase, nulls for unset choices). */
export function businessView(b: BusinessRow) {
  return {
    name: b.name,
    description: b.description ?? "",
    website: b.website ?? "",
    industry: b.industry ?? null,
    teamSize: b.team_size ?? null,
    payRhythm: b.pay_rhythm ?? null,
  };
}
export type BusinessView = ReturnType<typeof businessView>;

function gate(deps: Deps): Result | { store: TeamStore; wallet: string } {
  if (!deps.store) return NOT_CONFIGURED;
  if (!deps.wallet) return NEED_SIGN_IN;
  return { store: deps.store, wallet: deps.wallet };
}
const isResult = (x: unknown): x is Result => typeof x === "object" && x !== null && "status" in x && "body" in x;

async function guarded(deps: Deps, where: string, message: string, fn: () => Promise<Result>): Promise<Result> {
  try {
    return await fn();
  } catch (e) {
    deps.onError?.(where, e);
    return failed(message);
  }
}

// ------------------------------------------------------------------------------------ /api/business

/** GET ?wallets=a,b: public names and descriptions of up to 100 businesses (no sign-in). */
export async function handlePublicBusinesses(deps: Deps, walletsParam: string): Promise<Result> {
  if (!deps.store) return { status: 200, body: { configured: false, businesses: {} } };
  const store = deps.store;
  const wallets = walletsParam
    .split(",")
    .filter(isWallet)
    .map((w) => w.toLowerCase())
    .slice(0, 100);
  if (wallets.length === 0) return { status: 200, body: { configured: true, businesses: {} } };
  return guarded(deps, "business.public", "Could not load businesses.", async () => {
    const rows = await store.publicBusinesses(wallets);
    return { status: 200, body: { configured: true, businesses: Object.fromEntries(rows.map((b) => [b.owner_wallet, { name: b.name, description: b.description }])) } };
  });
}

/** GET (no wallets): the signed-in wallet's own business profile, or null when none is registered. */
export async function handleGetOwnBusiness(deps: Deps): Promise<Result> {
  const g = gate(deps);
  if (isResult(g)) return g;
  return guarded(deps, "business.get", "Could not load your business.", async () => {
    const b = await g.store.getBusiness(g.wallet);
    return { status: 200, body: { configured: true, business: b ? businessView(b) : null } };
  });
}

/** PUT (and POST, kept for older clients): register or update the signed-in wallet's business. */
export async function handleSaveBusiness(deps: Deps, raw: unknown): Promise<Result> {
  const g = gate(deps);
  if (isResult(g)) return g;
  const parsed = businessInput.safeParse(raw ?? {});
  if (!parsed.success) return bad(firstProblem(parsed.error));
  const v = parsed.data;
  return guarded(deps, "business.save", "Could not save the business.", async () => {
    await g.store.ensureProfile(g.wallet);
    await g.store.upsertBusiness(g.wallet, {
      name: v.name,
      ...(v.description !== undefined ? { description: v.description } : {}),
      ...(v.website !== undefined ? { website: v.website || null } : {}),
      ...(v.industry !== undefined ? { industry: v.industry } : {}),
      ...(v.teamSize !== undefined ? { team_size: v.teamSize } : {}),
      ...(v.payRhythm !== undefined ? { pay_rhythm: v.payRhythm } : {}),
    });
    await g.store.setAccountType(g.wallet, "business");
    const saved = await g.store.getBusiness(g.wallet);
    return { status: 200, body: { configured: true, business: saved ? businessView(saved) : null, ...(saved ? { name: saved.name, description: saved.description } : {}) } };
  });
}

// ------------------------------------------------------------------------------------ /api/employees

/** GET: the signed-in employer's own team list. Only they can read it. */
export async function handleListTeam(deps: Deps): Promise<Result> {
  const g = gate(deps);
  if (isResult(g)) return g;
  return guarded(deps, "team.list", "Could not load the team.", async () => {
    const rows = await g.store.listTeam(g.wallet);
    return {
      status: 200,
      body: {
        employees: rows.map((r) => ({ employee_wallet: r.employee_wallet, name: r.name, role: r.role, salary_usdc: Number(r.salary_usdc), status: r.status })),
      },
    };
  });
}

/** POST: add a member by wallet or SaveEZ ID (or update an existing one, status kept). */
export async function handleAddMember(deps: Deps, raw: unknown): Promise<Result> {
  const g = gate(deps);
  if (isResult(g)) return g;
  const parsed = memberInput.safeParse(raw ?? {});
  if (!parsed.success) return bad(firstProblem(parsed.error));
  const m = parsed.data;
  return guarded(deps, "team.add", "Could not save the team member.", async () => {
    let employee = m.wallet?.toLowerCase();
    if (!employee && m.id) {
      const found = await g.store.walletForId(m.id);
      if (!found) return { status: 404, body: { code: "id_not_found", error: "No one has that SaveEZ ID. Check it with the person, or use their wallet address." } };
      employee = found.toLowerCase();
    }
    const team = await g.store.listTeam(g.wallet);
    const existing = team.some((r) => r.employee_wallet === employee);
    if (!existing && team.length >= MAX_TEAM) return bad(`A team list holds at most ${MAX_TEAM} people, the most one payroll schedule can pay.`);
    await g.store.upsertMember({ employer_wallet: g.wallet, employee_wallet: employee!, name: m.name, role: m.role, salary_usdc: m.salary });
    return { status: 200, body: { ok: true, wallet: employee, updated: existing } };
  });
}

/** PATCH: change the name, role or salary of someone already on the list. */
export async function handleEditMember(deps: Deps, raw: unknown): Promise<Result> {
  const g = gate(deps);
  if (isResult(g)) return g;
  const parsed = memberPatch.safeParse(raw ?? {});
  if (!parsed.success) return bad(firstProblem(parsed.error));
  const m = parsed.data;
  return guarded(deps, "team.edit", "Could not save the change.", async () => {
    const ok = await g.store.updateMember(g.wallet, m.wallet.toLowerCase(), {
      ...(m.name !== undefined ? { name: m.name } : {}),
      ...(m.role !== undefined ? { role: m.role } : {}),
      ...(m.salary !== undefined ? { salary_usdc: m.salary } : {}),
    });
    if (!ok) return { status: 404, body: { code: "not_on_team", error: "That person is not on your team list." } };
    return { status: 200, body: { ok: true } };
  });
}

/** DELETE ?wallet=: take someone off the list. Running payroll schedules are not changed by this. */
export async function handleRemoveMember(deps: Deps, walletParam: string | null): Promise<Result> {
  const g = gate(deps);
  if (isResult(g)) return g;
  if (!isWallet(walletParam)) return bad("That is not a valid wallet address.");
  return guarded(deps, "team.remove", "Could not remove the team member.", async () => {
    await g.store.deleteMember(g.wallet, walletParam.toLowerCase());
    return { status: 200, body: { ok: true } };
  });
}

// ------------------------------------------------------------------------------------ /api/memberships

/** GET: the invitations and teams of the signed-in wallet, with each business's public profile. */
export async function handleListMemberships(deps: Deps): Promise<Result> {
  const g = gate(deps);
  if (isResult(g)) return g;
  return guarded(deps, "memberships.list", "Could not load your invitations.", async () => {
    const rows = await g.store.membershipsOf(g.wallet);
    const firms = rows.length ? await g.store.publicBusinesses(rows.map((r) => r.employer_wallet)) : [];
    const byOwner = new Map(firms.map((f) => [f.owner_wallet, f]));
    return {
      status: 200,
      body: {
        memberships: rows.map((r) => ({
          employer: r.employer_wallet,
          businessName: byOwner.get(r.employer_wallet)?.name ?? null,
          businessDescription: byOwner.get(r.employer_wallet)?.description ?? "",
          role: r.role,
          status: r.status,
        })),
      },
    };
  });
}

/**
 * POST: accept or decline an invitation. Accepting lets that business see the days you check in.
 * Declining (or leaving later) removes you from its list. Neither changes anything on chain: being
 * paid never needs an invitation.
 */
export async function handleAnswerInvite(deps: Deps, raw: unknown): Promise<Result> {
  const g = gate(deps);
  if (isResult(g)) return g;
  const parsed = membershipAnswer.safeParse(raw ?? {});
  if (!parsed.success) return bad(firstProblem(parsed.error));
  const { employer, action } = parsed.data;
  return guarded(deps, "memberships.answer", "Could not save your answer.", async () => {
    const ok = await g.store.answer(employer.toLowerCase(), g.wallet, action);
    if (!ok) return { status: 404, body: { code: "invitation_gone", error: "That invitation no longer exists." } };
    return { status: 200, body: { ok: true, status: action === "accept" ? "accepted" : "declined" } };
  });
}
