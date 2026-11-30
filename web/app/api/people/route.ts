import { configured, db, json, needSignIn, notConfigured, sessionWallet } from "@/lib/server/backend";
import { likePrefix, parsePeopleQuery, rankPeople } from "@/lib/server/people-query";

/**
 * Find people to add to a team or send to, by unique ID (EZ-XXXXXXXX), by name, or by wallet address.
 * Signed-in only, at most 8 results, and only what is needed to recognise and pay someone:
 * their ID, their chosen name and their wallet address (which is public on-chain anyway).
 *
 * Audit W-09: an exact wallet, full ID or exact username finds that one person anywhere; partial
 * text lists only people already linked to the caller (their team members and the businesses whose
 * team they are on), so the directory cannot be paged through. LIKE wildcards in the text are
 * escaped. Lookups use the unique ID or the ASCII-only name, never free text, so lookalike
 * characters cannot be used to impersonate someone. Per-address limits: 30 a minute, 600 a day.
 */
export async function GET(request: Request) {
  if (!configured()) return notConfigured();
  const me = await sessionWallet(request);
  if (!me) return needSignIn();

  const q = parsePeopleQuery(new URL(request.url).searchParams.get("q") ?? "");
  if (q.kind === "none") return json({ people: [], hint: "Type a full SaveEZ ID like EZ-7K3F9Q2M, an exact username, or a wallet address." });
  const select = "wallet, uid, username";
  const base = () => db().from("profiles").select(select).neq("wallet", me);

  // 1. The exact match, anywhere on SaveEZ.
  const exact =
    q.kind === "wallet" ? base().eq("wallet", q.value) : q.kind === "uid" ? (q.exact ? base().eq("uid", q.value) : null) : base().eq("username", q.value);

  // 2. Partial matches, only among people linked to me (my team, and the businesses I am on).
  let partial = null;
  if (q.kind !== "wallet") {
    const [team, employers] = await Promise.all([
      db().from("employees").select("employee_wallet").eq("employer_wallet", me),
      db().from("employees").select("employer_wallet").eq("employee_wallet", me),
    ]);
    if (team.error || employers.error) return json({ error: "Search failed." }, 500);
    const linked = [...new Set([...(team.data ?? []).map((r) => r.employee_wallet as string), ...(employers.data ?? []).map((r) => r.employer_wallet as string)])].slice(0, 500);
    if (linked.length) partial = base().in("wallet", linked).like(q.kind === "uid" ? "uid" : "username", likePrefix(q.value)).limit(8);
  }

  const [a, b] = await Promise.all([exact ? exact.limit(1) : Promise.resolve({ data: [], error: null }), partial ?? Promise.resolve({ data: [], error: null })]);
  if (a.error || b.error) return json({ error: "Search failed." }, 500);
  const people = rankPeople(q, [...((a.data ?? []) as { wallet: string; uid: string | null; username: string | null }[]), ...((b.data ?? []) as { wallet: string; uid: string | null; username: string | null }[])]);
  return json({
    people,
    ...(people.length === 0 && q.kind !== "wallet" ? { hint: "No match. Type their full SaveEZ ID (EZ-XXXXXXXX), their exact username, or their wallet address." } : {}),
  });
}
