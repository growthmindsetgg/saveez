/**
 * Who may be offered Robinhood stock and ETF tokens, in one place (no imports, safe in the browser and
 * on the server, unit tested in jurisdiction.test.ts).
 *
 * Robinhood stock tokens are Reg S debt securities issued by Robinhood Assets (Jersey) Limited:
 * - not to be offered, sold or delivered in the United States or to US persons;
 * - offers are restricted in Canada, the United Kingdom and Switzerland;
 * - Robinhood's "Prohibited Investor" jurisdictions: Cuba, Belarus, Iran, North Korea, Russia, Syria,
 *   Ukraine, South Sudan, Sudan, Myanmar and Venezuela.
 * Source: docs/ROBINHOOD-CHAIN.md and https://docs.robinhood.com/rhj/restricted-jurisdictions
 * (checked 2026-11-29). SaveEZ blocks all three groups. This is a product safeguard, not legal advice;
 * the list needs a legal review before launch and whenever Robinhood updates its page.
 */

export type JurisdictionStatus = "allowed" | "us" | "restricted" | "prohibited" | "unknown";

/** The United States and its territories (Reg S "United States"): Puerto Rico, Guam, US Virgin Islands, American Samoa, Northern Mariana Islands, US Minor Outlying Islands. */
export const US_COUNTRIES = ["US", "PR", "GU", "VI", "AS", "MP", "UM"] as const;
/** Offers restricted by the issuer's prospectus: Canada, United Kingdom, Switzerland. */
export const RESTRICTED_COUNTRIES = ["CA", "GB", "CH"] as const;
/** Robinhood's Prohibited Investor jurisdictions. */
export const PROHIBITED_COUNTRIES = ["CU", "BY", "IR", "KP", "RU", "SY", "UA", "SS", "SD", "MM", "VE"] as const;

const NAMES: Record<string, string> = {
  US: "the United States",
  PR: "Puerto Rico",
  GU: "Guam",
  VI: "the US Virgin Islands",
  AS: "American Samoa",
  MP: "the Northern Mariana Islands",
  UM: "the US Minor Outlying Islands",
  CA: "Canada",
  GB: "the United Kingdom",
  CH: "Switzerland",
  CU: "Cuba",
  BY: "Belarus",
  IR: "Iran",
  KP: "North Korea",
  RU: "Russia",
  SY: "Syria",
  UA: "Ukraine",
  SS: "South Sudan",
  SD: "Sudan",
  MM: "Myanmar",
  VE: "Venezuela",
};

/** Plain name of a blocked country, or the code itself. */
export const countryName = (code: string) => NAMES[code.toUpperCase()] ?? code.toUpperCase();

/**
 * Codes CDNs and IP databases send that are not one country (audit D-W-01): Cloudflare's Tor exit
 * "T1", "XX" (unknown), "A1"/"A2"/"O1" (anonymous proxy, satellite, other), "EU" and "AP" (a whole
 * region), and ISO's user-assigned and reserved codes ("AA", "QM" to "QZ", "XA" to "XZ" except
 * "XK", which CDNs use for Kosovo, and "ZZ"). None of them says where a person is, so they all count
 * as an unknown country.
 */
export const PSEUDO_COUNTRY_CODES: ReadonlySet<string> = new Set([
  "T1", "XX", "A1", "A2", "O1", "EU", "AP", "AA", "ZZ",
  ...Array.from({ length: 14 }, (_, i) => `Q${String.fromCharCode(77 + i)}`), // QM..QZ
  ...Array.from({ length: 26 }, (_, i) => `X${String.fromCharCode(65 + i)}`).filter((c) => c !== "XK"), // XA..XZ, not Kosovo
]);

/** True for a raw code that is a CDN pseudo-code or a reserved code rather than a country (see PSEUDO_COUNTRY_CODES). */
export const isPseudoCountry = (raw: string | null | undefined) => PSEUDO_COUNTRY_CODES.has((raw ?? "").trim().toUpperCase());

/** A two-letter ISO 3166-1 country code, upper case, or null (also for the pseudo and reserved codes above). */
export function normalizeCountry(raw: string | null | undefined): string | null {
  const c = (raw ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(c) || PSEUDO_COUNTRY_CODES.has(c)) return null;
  return c;
}

export function jurisdictionOf(country: string | null | undefined): JurisdictionStatus {
  const c = normalizeCountry(country);
  if (!c) return "unknown";
  if ((US_COUNTRIES as readonly string[]).includes(c)) return "us";
  if ((RESTRICTED_COUNTRIES as readonly string[]).includes(c)) return "restricted";
  if ((PROHIBITED_COUNTRIES as readonly string[]).includes(c)) return "prohibited";
  return "allowed";
}

/** True for a status where SaveEZ must not offer stock tokens. */
export const isBlockedStatus = (s: JurisdictionStatus) => s === "us" || s === "restricted" || s === "prohibited";

/** The notice shown to a visitor from a blocked country. Plain words, no em dashes. */
export function blockedMessage(country: string | null): string {
  const where = country ? countryName(country) : "your country";
  return `SaveEZ cannot offer tokenized stocks in ${where}. Robinhood stock tokens may not be offered to US persons, are restricted in Canada, the UK and Switzerland, and are prohibited in some other countries. You can still view the site, and sell, withdraw or repay anything you already hold.`;
}

/** The self-attestation text on /start. Bump ATTESTATION_VERSION whenever the words change. */
export const ATTESTATION_TEXT =
  "I am not a US person, and I do not live in, and am not a resident or citizen of, the United States, Canada, the United Kingdom, Switzerland, Cuba, Belarus, Iran, North Korea, Russia, Syria, Ukraine, South Sudan, Sudan, Myanmar or Venezuela.";
export const ATTESTATION_VERSION = "2026-11-29";
