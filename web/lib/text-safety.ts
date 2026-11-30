/**
 * Checks for free text other people will see: gift notes, usernames, business names, team member
 * names and roles (audit W-10 and W-11). No imports, so it is unit tested (lib/audit/misc.test.ts)
 * and shared by the browser and the server.
 */

/** Zero-width and direction-control characters: they can make text display as something else (W-11). */
const HIDDEN = /[​-‏‪-‮⁠-⁤⁦-⁩﻿]/;
/** ASCII control characters. */
const CONTROL = /[\u0000-\u001f\u007f]/;

/** True when the text holds an invisible, direction-control or control character. */
export const hasHiddenChars = (s: string) => HIDDEN.test(s) || CONTROL.test(s);

/** A web address or a bare domain, as phishing text would carry it ("verify at saveez-claim.example"). */
const LINK = /(https?:\/\/|www\.|\b[a-z0-9][a-z0-9-]*\.(?:com|net|org|io|app|xyz|co|me|info|link|site|online|example|dev|ai|finance|money|top|click|live|pro|biz|gg|so|to|ly)\b)/i;
export const looksLikeLink = (s: string) => LINK.test(s);

/** Letters that look alike, folded to one form, so "SaveEZ", "S4veEZ", "Ѕаvееz" and "5aveez" compare equal. */
const CONFUSABLE: Record<string, string> = {
  "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "$": "s", "@": "a", "|": "i", "!": "i", l: "i",
  // Cyrillic and Greek look-alikes of Latin letters
  "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "у": "y", "х": "x", "ѕ": "s", "і": "i", "ј": "j", "к": "k", "м": "m", "т": "t", "в": "b", "н": "h", "ԁ": "d",
  "α": "a", "ε": "e", "ο": "o", "ρ": "p", "τ": "t", "ι": "i", "κ": "k", "ν": "v", "υ": "u", "ζ": "z", "η": "n",
};

/** A comparable "skeleton": compatibility-normalised, accents removed, lowercase, look-alikes folded. */
export function skeleton(s: string): string {
  const base = s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
  let out = "";
  for (const ch of base) out += CONFUSABLE[ch] ?? ch;
  return out.replace(/rn/g, "m").replace(/vv/g, "w");
}

const fold = (w: string) => skeleton(w).replace(/[^a-z0-9]/g, "");

/** Words a name may not be, or (for usernames) start or end with: they pretend to speak for SaveEZ. */
export const RESERVED_WORDS = ["support", "admin", "administrator", "official", "moderator", "helpdesk", "verify", "verification"].map(fold);
const BRAND = fold("saveez");

/**
 * Why a display name or username is refused, or null. Used for usernames, business names and team
 * member names (not job roles, where "Support" is a normal word). Refused: the brand in any spelling
 * or look-alike, a reserved word on its own, links, and hidden characters.
 */
export function nameProblem(raw: string, kind: "username" | "name"): string | null {
  if (hasHiddenChars(raw)) return "Remove the hidden or special characters.";
  if (looksLikeLink(raw)) return "Names cannot contain web addresses.";
  const all = fold(raw);
  if (all.includes(BRAND)) return "Names cannot include SaveEZ. Only SaveEZ itself uses it.";
  const tokens = skeleton(raw)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(fold);
  const reserved = tokens.some((t) =>
    RESERVED_WORDS.some((w) => (kind === "username" ? t === w || (t.length > w.length && (t.startsWith(w) || t.endsWith(w))) : t === w)),
  );
  if (reserved || RESERVED_WORDS.includes(all)) return "That name looks official (like Support, Admin or Official). Choose another.";
  return null;
}

/** Why a free-text field (job role, business description) is refused, or null: hidden characters, links, the brand name. */
export function freeTextProblem(raw: string): string | null {
  if (hasHiddenChars(raw)) return "Remove the hidden or special characters.";
  if (looksLikeLink(raw)) return "Web addresses are not allowed here.";
  if (fold(raw).includes(BRAND)) return "This text cannot include SaveEZ.";
  return null;
}
