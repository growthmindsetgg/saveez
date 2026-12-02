import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handleClaim, handleListClaims, type ClaimDeps, type ClaimRow, type ClaimStore } from "./claims-handlers.ts";

const ME = "0x" + "aa".repeat(20);
const YOU = "0x" + "bb".repeat(20);
const CHAIN = 46630;

/** In memory, with the same behaviour as the Supabase store: insert, ignore duplicates (first time kept). */
function memoryStore(opts: { fail?: boolean } = {}) {
  const rows: (ClaimRow & { chain: number; wallet: string })[] = [];
  let tick = 0;
  const store: ClaimStore = {
    async list(chain, wallet) {
      if (opts.fail) throw new Error('relation "badge_claims" does not exist');
      return rows.filter((r) => r.chain === chain && r.wallet === wallet).map(({ badge_id, claimed_at }) => ({ badge_id, claimed_at }));
    },
    async add(chain, wallet, ids) {
      if (opts.fail) throw new Error('relation "badge_claims" does not exist');
      for (const id of ids) {
        if (rows.some((r) => r.chain === chain && r.wallet === wallet && r.badge_id === id)) continue;
        rows.push({ chain, wallet, badge_id: id, claimed_at: new Date(Date.UTC(2026, 11, 1, 0, tick++)).toISOString() });
      }
    },
  };
  return { store, rows };
}

const deps = (over: Partial<ClaimDeps>): ClaimDeps => ({ store: memoryStore().store, wallet: ME, chainId: CHAIN, ...over });
const body = (r: { body: unknown }) => r.body as { code?: string; claims?: Record<string, string>; claimed?: string[]; configured?: boolean };

test("auth required: signed out is 401 for both reading and claiming, and nothing is written", async () => {
  const m = memoryStore();
  for (const wallet of [null, "", "0xnotawallet", ME.toUpperCase().replace("0X", "0x")]) {
    const d = deps({ store: m.store, wallet });
    const list = await handleListClaims(d);
    const claim = await handleClaim(d, { badges: ["autopilot"] });
    assert.equal(list.status, 401);
    assert.equal(claim.status, 401);
    assert.equal(body(claim).code, "sign_in_required");
  }
  assert.equal(m.rows.length, 0);
});

test("no database: 503 backend_not_configured (the page keeps claims on the device)", async () => {
  const r = await handleClaim(deps({ store: null }), { badges: ["autopilot"] });
  assert.equal(r.status, 503);
  assert.equal(body(r).code, "backend_not_configured");
  assert.equal((await handleListClaims(deps({ store: null }))).status, 503);
});

test("claiming is idempotent and keeps the first time", async () => {
  const m = memoryStore();
  const d = deps({ store: m.store });
  const first = await handleClaim(d, { badges: ["autopilot"] });
  assert.equal(first.status, 200);
  const at = body(first).claims!.autopilot;
  assert.ok(at);
  const again = await handleClaim(d, { badges: ["autopilot", "gifter"] });
  assert.equal(again.status, 200);
  assert.equal(body(again).claims!.autopilot, at);
  assert.ok(body(again).claims!.gifter);
  assert.equal(m.rows.length, 2);
  const list = await handleListClaims(d);
  assert.deepEqual(body(list).claims, body(again).claims);
});

test("claims are per wallet and per network; the wallet comes from the session, never the body", async () => {
  const m = memoryStore();
  await handleClaim(deps({ store: m.store }), { badges: ["autopilot"], wallet: YOU });
  assert.deepEqual(body(await handleListClaims(deps({ store: m.store, wallet: YOU }))).claims, {});
  assert.deepEqual(body(await handleListClaims(deps({ store: m.store, chainId: 4663 }))).claims, {});
  assert.ok(body(await handleListClaims(deps({ store: m.store }))).claims!.autopilot);
});

test("unknown or missing badge ids are refused with 400 and nothing is written", async () => {
  const m = memoryStore();
  for (const b of [null, {}, { badges: [] }, { badges: ["autopilot", "free-money"] }, { badge: 5 }]) {
    const r = await handleClaim(deps({ store: m.store }), b);
    assert.equal(r.status, 400);
    assert.equal(body(r).code, "invalid_input");
  }
  assert.equal(m.rows.length, 0);
});

test("a database error (table not created yet) answers claims_unavailable, never a 500 with details", async () => {
  const errors: string[] = [];
  const d = deps({ store: memoryStore({ fail: true }).store, onError: (w) => errors.push(w) });
  const r = await handleClaim(d, { badges: ["autopilot"] });
  assert.equal(r.status, 503);
  assert.equal(body(r).code, "claims_unavailable");
  assert.ok(!JSON.stringify(r.body).includes("relation"));
  assert.equal((await handleListClaims(d)).status, 503);
  assert.deepEqual(errors, ["claims.add", "claims.list"]);
});

test("the route wires the session wallet and the network into the handlers", () => {
  const route = readFileSync(new URL("../../../app/api/rewards/claims/route.ts", import.meta.url), "utf8");
  assert.match(route, /sessionWallet\(request\)/);
  assert.match(route, /chainId: CHAIN_ID/);
  assert.match(route, /export async function GET/);
  assert.match(route, /export async function POST/);
  assert.ok(!/body\.wallet|searchParams/.test(route), "the wallet never comes from the request");
  const schema = readFileSync(new URL("../../../../supabase/schema.sql", import.meta.url), "utf8");
  assert.match(schema, /create table if not exists badge_claims/);
  assert.match(schema, /alter table badge_claims enable row level security/);
  assert.match(schema, /primary key \(chain_id, wallet, badge_id\)/);
});
