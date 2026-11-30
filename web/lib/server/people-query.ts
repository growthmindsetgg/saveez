/**
 * How /api/people reads a search (audit W-09). No imports, so it is unit tested (lib/audit/misc.test.ts).
 *
 * - A full wallet address, a full SaveEZ ID (EZ-XXXXXXXX) or an exact username finds that one person,
 *   anywhere on SaveEZ: that is what adding a known person to a team, a gift or a chat send needs.
 * - Partial text (the first letters of an ID or a name) lists only people already linked to the
 *   caller: their own team members and the businesses whose team they are on. So nobody can page
 *   through every profile.
 * - `_` and `%` are matched as plain characters, never as LIKE wildcards.
 */

export type PeopleQuery =
  | { kind: "wallet"; value: string }
  | { kind: "uid"; value: string; exact: boolean }
  | { kind: "username"; value: string }
  | { kind: "none" };

export function parsePeopleQuery(raw: string): PeopleQuery {
  const q = raw.trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(q)) return { kind: "wallet", value: q.toLowerCase() };
  if (/^ez-?[0-9a-z]{2,8}$/i.test(q)) {
    const tail = q.toUpperCase().replace(/^EZ-?/, "");
    return { kind: "uid", value: `EZ-${tail}`, exact: tail.length === 8 };
  }
  if (/^@?[a-z0-9_]{2,20}$/i.test(q)) return { kind: "username", value: q.replace(/^@/, "").toLowerCase() };
  return { kind: "none" };
}

/** A LIKE prefix pattern with the wildcards in the user's text escaped. */
export const likePrefix = (text: string) => `${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Results in order: exact matches first, then the rest, without repeats, at most `max`. */
export function rankPeople<T extends { wallet: string; uid?: string | null; username?: string | null }>(q: PeopleQuery, rows: T[], max = 8): T[] {
  const exact = (r: T) =>
    (q.kind === "wallet" && r.wallet === q.value) || (q.kind === "uid" && r.uid === q.value) || (q.kind === "username" && r.username === q.value);
  const seen = new Set<string>();
  const out: T[] = [];
  for (const r of [...rows.filter(exact), ...rows.filter((r) => !exact(r))]) {
    if (seen.has(r.wallet)) continue;
    seen.add(r.wallet);
    out.push(r);
    if (out.length >= max) break;
  }
  return out;
}
