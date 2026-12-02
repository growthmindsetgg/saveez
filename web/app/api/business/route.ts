import { db, json, sessionWallet } from "@/lib/server/backend";
import { handleGetOwnBusiness, handlePublicBusinesses, handleSaveBusiness, type Deps } from "@/lib/server/team-handlers";
import { logError, teamStore } from "@/lib/server/team-store";
import { businessCountry } from "@/lib/business";

/**
 * Business profiles. Rules and validation live in lib/server/team-handlers.ts and lib/business.ts.
 * - GET ?wallets=a,b (public, no sign-in): business names and descriptions, so team members see a
 *   name and not an address. Answers `configured: false` (200) without the database. No country.
 * - GET (no wallets, signed in): your own business profile, with its `country`.
 * - PUT (POST kept for older clients): register or update your business. Signed in. Optional
 *   `country`: an ISO 3166-1 alpha-2 code (lib/business.ts businessCountry; prohibited countries are
 *   refused). A field left out keeps its saved value.
 * Without the database the signed-in calls answer 503 with code `backend_not_configured`.
 *
 * The country column (supabase/schema.sql) is read and written here, next to the shared handler,
 * because the handler and the store (team-handlers.ts, team-store.ts) do not know it yet.
 */
async function deps(request: Request, needWallet: boolean): Promise<Deps> {
  const store = teamStore();
  return { store, wallet: store && needWallet ? await sessionWallet(request) : null, onError: logError };
}

const send = (r: { status: number; body: unknown }) => json(r.body, r.status);

type WithBusiness = { business?: Record<string, unknown> | null };

/** The saved country of a business, or null (also when the column has not been added yet). */
async function readCountry(owner: string): Promise<string | null> {
  try {
    const r = await db().from("businesses").select("country").eq("owner_wallet", owner).maybeSingle();
    if (r.error) return null;
    return ((r.data as { country?: string | null } | null)?.country ?? null) || null;
  } catch {
    return null;
  }
}

/** Adds `country` to a 200 answer that carries a business. */
async function withCountry(result: { status: number; body: unknown }, owner: string | null) {
  const body = result.body as WithBusiness;
  if (result.status !== 200 || !owner || !body?.business) return result;
  return { ...result, body: { ...body, business: { ...body.business, country: await readCountry(owner) } } };
}

export async function GET(request: Request) {
  const wallets = new URL(request.url).searchParams.get("wallets");
  if (wallets !== null) return send(await handlePublicBusinesses(await deps(request, false), wallets));
  const d = await deps(request, true);
  return send(await withCountry(await handleGetOwnBusiness(d), d.wallet));
}

async function save(request: Request) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  // Check the country first, so a refused country saves nothing at all.
  const raw = body && typeof body === "object" ? body.country : undefined;
  let country: string | undefined;
  if (raw !== undefined) {
    const parsed = businessCountry.safeParse(raw);
    if (!parsed.success) return json({ code: "invalid_input", error: parsed.error.issues[0]?.message ?? "Choose a country from the list." }, 400);
    country = parsed.data;
  }
  const d = await deps(request, true);
  const result = await handleSaveBusiness(d, body);
  if (result.status !== 200 || !d.wallet) return send(result);
  if (country !== undefined) {
    // Before the country column exists (supabase/schema.sql not run again yet) this fails: the rest
    // of the profile is saved, and the answer carries `country: null`, so the page asks for it again.
    const r = await db().from("businesses").update({ country }).eq("owner_wallet", d.wallet);
    if (r.error) logError("business.country", r.error);
  }
  return send(await withCountry(result, d.wallet));
}

export async function PUT(request: Request) {
  return save(request);
}

/** Same as PUT. Kept because older clients and scripts/test-account-*.sh send POST. */
export async function POST(request: Request) {
  return save(request);
}
