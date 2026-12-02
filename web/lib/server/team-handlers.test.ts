import { test } from "node:test";
import assert from "node:assert/strict";
import {
  handleAddMember,
  handleAnswerInvite,
  handleEditMember,
  handleGetOwnBusiness,
  handleListMemberships,
  handleListTeam,
  handlePublicBusinesses,
  handleRemoveMember,
  handleSaveBusiness,
  type BusinessRow,
  type Deps,
  type MemberRow,
  type TeamStore,
} from "./team-handlers.ts";

const OWNER = "0x" + "aa".repeat(20);
const MAYA = "0x" + "bb".repeat(20);
const SAM = "0x" + "cc".repeat(20);
const MAYA_ID = "EZ-7K3F9Q2M";

/** An in-memory store with the same behaviour as the Supabase one (team-store.ts). */
function memoryStore(opts: { fail?: boolean } = {}) {
  const businesses = new Map<string, BusinessRow>();
  const members: MemberRow[] = [];
  const types = new Map<string, string>();
  const ids = new Map([[MAYA_ID, MAYA]]);
  const boom = () => {
    if (opts.fail) throw new Error("db down");
  };
  const store: TeamStore = {
    async ensureProfile() {
      boom();
    },
    async setAccountType(w, t) {
      types.set(w, t);
    },
    async getBusiness(o) {
      boom();
      return businesses.get(o) ?? null;
    },
    async upsertBusiness(o, f) {
      boom();
      const prev = businesses.get(o) ?? { owner_wallet: o, name: "", description: "", website: null, industry: null, team_size: null, pay_rhythm: null };
      businesses.set(o, { ...prev, ...f });
    },
    async publicBusinesses(owners) {
      boom();
      return [...businesses.values()].filter((b) => owners.includes(b.owner_wallet)).map(({ owner_wallet, name, description }) => ({ owner_wallet, name, description }));
    },
    async walletForId(uid) {
      return ids.get(uid) ?? null;
    },
    async listTeam(e) {
      boom();
      return members.filter((m) => m.employer_wallet === e);
    },
    async upsertMember(row) {
      const i = members.findIndex((m) => m.employer_wallet === row.employer_wallet && m.employee_wallet === row.employee_wallet);
      if (i >= 0) members[i] = { ...members[i], ...row };
      else members.push({ ...row, status: "invited" });
    },
    async updateMember(e, w, f) {
      const m = members.find((x) => x.employer_wallet === e && x.employee_wallet === w);
      if (!m) return false;
      Object.assign(m, f);
      return true;
    },
    async deleteMember(e, w) {
      const i = members.findIndex((x) => x.employer_wallet === e && x.employee_wallet === w);
      if (i < 0) return false;
      members.splice(i, 1);
      return true;
    },
    async membershipsOf(w) {
      return members.filter((m) => m.employee_wallet === w).map((m) => ({ employer_wallet: m.employer_wallet, role: m.role, status: m.status }));
    },
    async answer(e, w, action) {
      const i = members.findIndex((x) => x.employer_wallet === e && x.employee_wallet === w);
      if (i < 0) return false;
      if (action === "accept") members[i].status = "accepted";
      else members.splice(i, 1);
      return true;
    },
  };
  return { store, businesses, members, types };
}

const as = (store: TeamStore | null, wallet: string | null): Deps => ({ store, wallet });
const body = (r: { body: unknown }) => r.body as Record<string, unknown>;

test("no database: every signed-in call answers 503 backend_not_configured; public names answer 200", async () => {
  const calls = [
    handleGetOwnBusiness(as(null, OWNER)),
    handleSaveBusiness(as(null, OWNER), { name: "Northwind" }),
    handleListTeam(as(null, OWNER)),
    handleAddMember(as(null, OWNER), { wallet: MAYA, name: "Maya", salary: "1" }),
    handleEditMember(as(null, OWNER), { wallet: MAYA, salary: "2" }),
    handleRemoveMember(as(null, OWNER), MAYA),
    handleListMemberships(as(null, MAYA)),
    handleAnswerInvite(as(null, MAYA), { employer: OWNER, action: "accept" }),
  ];
  for (const r of await Promise.all(calls)) {
    assert.equal(r.status, 503);
    assert.equal(body(r).code, "backend_not_configured");
    assert.equal(body(r).configured, false);
  }
  const pub = await handlePublicBusinesses(as(null, null), OWNER);
  assert.equal(pub.status, 200);
  assert.deepEqual(pub.body, { configured: false, businesses: {} });
});

test("not signed in: 401 sign_in_required, nothing written", async () => {
  const m = memoryStore();
  for (const r of [
    await handleSaveBusiness(as(m.store, null), { name: "Northwind" }),
    await handleAddMember(as(m.store, null), { wallet: MAYA, name: "Maya", salary: "1" }),
    await handleAnswerInvite(as(m.store, null), { employer: OWNER, action: "accept" }),
  ]) {
    assert.equal(r.status, 401);
    assert.equal(body(r).code, "sign_in_required");
  }
  assert.equal(m.businesses.size, 0);
  assert.equal(m.members.length, 0);
});

test("business: register, read back, partial update keeps the other fields, account type set", async () => {
  const m = memoryStore();
  const saved = await handleSaveBusiness(as(m.store, OWNER), {
    name: "Northwind Studio",
    description: "Packaging design.",
    website: "northwind.studio",
    industry: "design",
    teamSize: "2-5",
    payRhythm: "monthly",
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(body(saved).business, { name: "Northwind Studio", description: "Packaging design.", website: "https://northwind.studio", industry: "design", teamSize: "2-5", payRhythm: "monthly" });
  assert.equal(m.types.get(OWNER), "business");

  await handleSaveBusiness(as(m.store, OWNER), { name: "Northwind", description: "New text." });
  const got = await handleGetOwnBusiness(as(m.store, OWNER));
  assert.deepEqual(body(got).business, { name: "Northwind", description: "New text.", website: "https://northwind.studio", industry: "design", teamSize: "2-5", payRhythm: "monthly" });

  await handleSaveBusiness(as(m.store, OWNER), { name: "Northwind", website: "" });
  assert.equal(m.businesses.get(OWNER)!.website, null, "an empty website clears it");
});

test("business: invalid input is a 400 with a plain reason and is not saved", async () => {
  const m = memoryStore();
  for (const raw of [null, {}, { name: "A" }, { name: "SaveEZ HQ" }, { name: "Northwind", industry: "casino" }, { name: "Northwind", website: "http://x.com" }]) {
    const r = await handleSaveBusiness(as(m.store, OWNER), raw);
    assert.equal(r.status, 400, JSON.stringify(raw));
    assert.equal(body(r).code, "invalid_input");
    assert.equal(typeof body(r).error, "string");
  }
  assert.equal(m.businesses.size, 0);
});

test("business: a wallet without a profile reads null; public lookup returns names only", async () => {
  const m = memoryStore();
  assert.equal(body(await handleGetOwnBusiness(as(m.store, OWNER))).business, null);
  await handleSaveBusiness(as(m.store, OWNER), { name: "Northwind", description: "Hi.", website: "northwind.studio" });
  const pub = await handlePublicBusinesses(as(m.store, null), `${OWNER.toUpperCase().replace("0X", "0x")},nonsense`);
  assert.deepEqual(pub.body, { configured: true, businesses: { [OWNER]: { name: "Northwind", description: "Hi." } } });
});

test("team: add by wallet and by SaveEZ ID, list, edit, remove", async () => {
  const m = memoryStore();
  const a = await handleAddMember(as(m.store, OWNER), { wallet: SAM, name: "Sam", salary: "10" });
  assert.equal(a.status, 200);
  const b = await handleAddMember(as(m.store, OWNER), { id: "ez-7k3f9q2m", name: "Maya", role: "Designer", salary: "12.5" });
  assert.equal(b.status, 200);
  assert.equal(body(b).wallet, MAYA);

  const list = body(await handleListTeam(as(m.store, OWNER))).employees as { employee_wallet: string; salary_usdc: number; status: string }[];
  assert.deepEqual(list.map((e) => [e.employee_wallet, e.salary_usdc, e.status]), [[SAM, 10, "invited"], [MAYA, 12.5, "invited"]]);

  assert.equal((await handleEditMember(as(m.store, OWNER), { wallet: MAYA, salary: "15", role: "Lead" })).status, 200);
  assert.equal(m.members.find((x) => x.employee_wallet === MAYA)!.salary_usdc, "15");
  assert.equal((await handleEditMember(as(m.store, OWNER), { wallet: "0x" + "dd".repeat(20), salary: "1" })).status, 404);

  assert.equal((await handleRemoveMember(as(m.store, OWNER), SAM)).status, 200);
  assert.equal((await handleRemoveMember(as(m.store, OWNER), "nope")).status, 400);
  assert.equal(m.members.length, 1);
});

test("team: an unknown SaveEZ ID is a 404 id_not_found", async () => {
  const m = memoryStore();
  const r = await handleAddMember(as(m.store, OWNER), { id: "EZ-ZZZZZZZZ", name: "X", salary: "1" });
  assert.equal(r.status, 404);
  assert.equal(body(r).code, "id_not_found");
});

test("team: adding again updates and keeps an accepted status", async () => {
  const m = memoryStore();
  await handleAddMember(as(m.store, OWNER), { wallet: MAYA, name: "Maya", salary: "10" });
  await handleAnswerInvite(as(m.store, MAYA), { employer: OWNER, action: "accept" });
  const again = await handleAddMember(as(m.store, OWNER), { wallet: MAYA, name: "Maya K", salary: "11" });
  assert.equal(body(again).updated, true);
  assert.equal(m.members[0].status, "accepted");
  assert.equal(m.members[0].name, "Maya K");
});

test("team: one employer's list is invisible to another wallet", async () => {
  const m = memoryStore();
  await handleAddMember(as(m.store, OWNER), { wallet: MAYA, name: "Maya", salary: "10" });
  assert.deepEqual(body(await handleListTeam(as(m.store, SAM))).employees, []);
  assert.equal((await handleEditMember(as(m.store, SAM), { wallet: MAYA, salary: "999" })).status, 404);
  assert.equal(m.members[0].salary_usdc, "10");
});

test("team: at most 200 people, the Payroll schedule limit", async () => {
  const m = memoryStore();
  for (let i = 0; i < 200; i++) m.members.push({ employer_wallet: OWNER, employee_wallet: "0x" + i.toString(16).padStart(40, "0"), name: "P", role: "", salary_usdc: "1", status: "invited" });
  const r = await handleAddMember(as(m.store, OWNER), { wallet: MAYA, name: "Maya", salary: "1" });
  assert.equal(r.status, 400);
  assert.match(String(body(r).error), /200/);
  // Updating someone already on the full list still works.
  assert.equal((await handleAddMember(as(m.store, OWNER), { wallet: m.members[0].employee_wallet, name: "Q", salary: "2" })).status, 200);
});

test("memberships: list with the business name and description, accept, then leave", async () => {
  const m = memoryStore();
  await handleSaveBusiness(as(m.store, OWNER), { name: "Northwind", description: "Packaging design." });
  await handleAddMember(as(m.store, OWNER), { wallet: MAYA, name: "Maya", role: "Designer", salary: "10" });

  const list = await handleListMemberships(as(m.store, MAYA));
  assert.deepEqual(body(list).memberships, [{ employer: OWNER, businessName: "Northwind", businessDescription: "Packaging design.", role: "Designer", status: "invited" }]);

  assert.equal(body(await handleAnswerInvite(as(m.store, MAYA), { employer: OWNER, action: "accept" })).status, "accepted");
  assert.equal(m.members[0].status, "accepted");
  assert.equal(body(await handleAnswerInvite(as(m.store, MAYA), { employer: OWNER, action: "decline" })).status, "declined");
  assert.equal(m.members.length, 0);
  const gone = await handleAnswerInvite(as(m.store, MAYA), { employer: OWNER, action: "accept" });
  assert.equal(gone.status, 404);
  assert.equal(body(gone).code, "invitation_gone");
});

test("memberships: a stranger cannot answer someone else's invitation; bad input is 400", async () => {
  const m = memoryStore();
  await handleAddMember(as(m.store, OWNER), { wallet: MAYA, name: "Maya", salary: "10" });
  assert.equal((await handleAnswerInvite(as(m.store, SAM), { employer: OWNER, action: "accept" })).status, 404);
  assert.equal(m.members[0].status, "invited");
  assert.equal((await handleAnswerInvite(as(m.store, MAYA), { employer: "0x1", action: "accept" })).status, 400);
  assert.equal((await handleAnswerInvite(as(m.store, MAYA), { employer: OWNER, action: "accept", employee: SAM })).status, 400);
});

test("a database error is a 500 with a fixed message and is reported, never thrown", async () => {
  const m = memoryStore({ fail: true });
  const seen: string[] = [];
  const deps: Deps = { store: m.store, wallet: OWNER, onError: (where) => seen.push(where) };
  const r = await handleSaveBusiness(deps, { name: "Northwind" });
  assert.equal(r.status, 500);
  assert.equal(body(r).code, "database_error");
  assert.equal((await handleListTeam(deps)).status, 500);
  assert.deepEqual(seen, ["business.save", "team.list"]);
});
