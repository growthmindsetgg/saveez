import { BADGES } from "../game.ts";
import type { BadgeClaims } from "./badges.ts";

/**
 * Badge claims: an off-chain "thank you, seen it" per wallet and network. No token, no money, no XP. Pure
 * helpers shared by the browser (device fallback) and the server (the claim API). Tested in claims.test.ts.
 *
 * Stored in the account database (`badge_claims`, supabase/schema.sql) when it is connected and the wallet
 * is signed in; otherwise on this device (localStorage). Both are keyed by network, so a claim made with
 * test money never shows on mainnet.
 */

const IDS = new Set(BADGES.map((b) => b.id));
export const isBadgeId = (s: unknown): s is string => typeof s === "string" && IDS.has(s);
const isWallet = (s: string) => /^0x[0-9a-fA-F]{40}$/.test(s);

/**
 * The badge ids in a claim request body: `{ badges: ["streak-4", ...] }` or `{ badge: "streak-4" }`.
 * Deduplicated, in BADGES order. Returns null when anything is missing or unknown (the whole request is refused).
 */
export function parseClaimIds(body: unknown): string[] | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { badges?: unknown; badge?: unknown };
  const raw = Array.isArray(b.badges) ? b.badges : b.badge !== undefined ? [b.badge] : null;
  if (!raw || raw.length === 0 || raw.length > BADGES.length * 2) return null;
  if (!raw.every(isBadgeId)) return null;
  const want = new Set(raw as string[]);
  return BADGES.map((x) => x.id).filter((id) => want.has(id));
}

const validTime = (s: unknown): s is string => typeof s === "string" && Number.isFinite(Date.parse(s));

/** Union of two claim sets; when both have a badge, the earlier time wins (the first claim is the one kept). */
export function mergeClaims(a: BadgeClaims, b: BadgeClaims): BadgeClaims {
  const out: Record<string, string> = { ...a };
  for (const [id, at] of Object.entries(b)) {
    if (!isBadgeId(id) || !validTime(at)) continue;
    const prev = out[id];
    if (!prev || Date.parse(at) < Date.parse(prev)) out[id] = at;
  }
  return out;
}

/** Only known badge ids with a readable time (anything else in storage or a response is dropped). */
export function cleanClaims(v: unknown): BadgeClaims {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  return mergeClaims({}, v as BadgeClaims);
}

/** Rows from the database (`badge_id`, `claimed_at`) as a claim set. */
export const claimsFromRows = (rows: readonly { badge_id: string; claimed_at: string }[]): BadgeClaims =>
  mergeClaims({}, Object.fromEntries(rows.map((r) => [r.badge_id, r.claimed_at])));

/* ------------------------------------------------------------------------------------------------
   Device fallback (localStorage). The storage is passed in, so it is tested without a browser; every
   read and write is wrapped, because storage can be blocked (private windows, previews).
------------------------------------------------------------------------------------------------ */

export type KeyValueStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void };

export const deviceClaimsKey = (chainId: number, wallet: string) => `saveez-badge-claims-${chainId}-${wallet.toLowerCase()}`;

export function readDeviceClaims(storage: KeyValueStorage | null | undefined, chainId: number, wallet: string): BadgeClaims {
  if (!storage || !isWallet(wallet)) return {};
  try {
    const v = storage.getItem(deviceClaimsKey(chainId, wallet));
    return v ? cleanClaims(JSON.parse(v)) : {};
  } catch {
    return {};
  }
}

/**
 * Adds claims for `ids` at `nowIso` on this device and returns the full set. Idempotent: a badge claimed
 * before keeps its first time. Returns the merged set even when the write fails (blocked storage), so the
 * page still shows the claim for this visit.
 */
export function writeDeviceClaims(storage: KeyValueStorage | null | undefined, chainId: number, wallet: string, ids: readonly string[], nowIso: string): BadgeClaims {
  const before = readDeviceClaims(storage, chainId, wallet);
  const next = mergeClaims(before, Object.fromEntries(ids.filter(isBadgeId).map((id) => [id, nowIso])));
  if (storage && isWallet(wallet)) {
    try {
      storage.setItem(deviceClaimsKey(chainId, wallet), JSON.stringify(next));
    } catch {
      /* storage blocked: the claim shows for this visit only */
    }
  }
  return next;
}

/** Ids claimed on this device that the account does not have yet (sent up once after sign-in). */
export const missingOnServer = (device: BadgeClaims, server: BadgeClaims) => Object.keys(device).filter((id) => isBadgeId(id) && !server[id]);
