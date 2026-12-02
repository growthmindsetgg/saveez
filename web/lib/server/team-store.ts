import { configured, db, ensureProfile } from "./backend.ts";
import type { BusinessRow, MemberRow, TeamStore } from "./team-handlers.ts";

/**
 * The Supabase side of the team handlers (lib/server/team-handlers.ts). Server only: it uses the
 * service key through db(). `teamStore()` is null when the account database is not connected, and
 * the handlers then answer 503 `backend_not_configured`.
 */

const BUSINESS_COLUMNS = "owner_wallet, name, description, website, industry, team_size, pay_rhythm";

function check<T>(res: { data: T; error: unknown }, what: string): T {
  if (res.error) throw new Error(`${what} failed`);
  return res.data;
}

const supabaseTeamStore: TeamStore = {
  async ensureProfile(wallet) {
    await ensureProfile(wallet);
  },
  async setAccountType(wallet, type) {
    check(await db().from("profiles").update({ account_type: type }).eq("wallet", wallet), "account type");
  },
  async getBusiness(owner) {
    const data = check(await db().from("businesses").select(BUSINESS_COLUMNS).eq("owner_wallet", owner).maybeSingle(), "business lookup");
    return (data as BusinessRow | null) ?? null;
  },
  async upsertBusiness(owner, fields) {
    check(await db().from("businesses").upsert({ owner_wallet: owner, ...fields }, { onConflict: "owner_wallet" }), "business save");
  },
  async publicBusinesses(owners) {
    if (owners.length === 0) return [];
    const data = check(await db().from("businesses").select("owner_wallet, name, description").in("owner_wallet", owners), "business list");
    return (data ?? []) as { owner_wallet: string; name: string; description: string }[];
  },
  async walletForId(uid) {
    const data = check(await db().from("profiles").select("wallet").eq("uid", uid).maybeSingle(), "id lookup");
    return (data as { wallet: string } | null)?.wallet ?? null;
  },
  async listTeam(employer) {
    const data = check(
      await db()
        .from("employees")
        .select("employer_wallet, employee_wallet, name, role, salary_usdc, status")
        .eq("employer_wallet", employer)
        .order("created_at", { ascending: true }),
      "team list",
    );
    return (data ?? []) as MemberRow[];
  },
  async upsertMember(row) {
    // status is left out on purpose: a new row starts as "invited", an existing one keeps its answer.
    check(await db().from("employees").upsert(row, { onConflict: "employer_wallet,employee_wallet" }), "team save");
  },
  async updateMember(employer, employee, fields) {
    const data = check(await db().from("employees").update(fields).eq("employer_wallet", employer).eq("employee_wallet", employee).select("employee_wallet"), "team edit");
    return (data ?? []).length > 0;
  },
  async deleteMember(employer, employee) {
    const data = check(await db().from("employees").delete().eq("employer_wallet", employer).eq("employee_wallet", employee).select("employee_wallet"), "team remove");
    return (data ?? []).length > 0;
  },
  async membershipsOf(employee) {
    const data = check(await db().from("employees").select("employer_wallet, role, status").eq("employee_wallet", employee), "memberships");
    return (data ?? []) as { employer_wallet: string; role: string; status: "invited" | "accepted" }[];
  },
  async answer(employer, employee, action) {
    const scope = db().from("employees");
    const res =
      action === "accept"
        ? await scope.update({ status: "accepted" }).eq("employer_wallet", employer).eq("employee_wallet", employee).select("status")
        : await scope.delete().eq("employer_wallet", employer).eq("employee_wallet", employee).select("status");
    return (check(res, "answer") ?? []).length > 0;
  },
};

export function teamStore(): TeamStore | null {
  return configured() ? supabaseTeamStore : null;
}

export const logError = (where: string, e: unknown) => console.error(`${where}:`, e instanceof Error ? e.message : e);
