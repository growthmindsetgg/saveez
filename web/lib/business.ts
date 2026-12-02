import { z } from "zod";
import { jurisdictionOf, normalizeCountry } from "./jurisdiction.ts";
import { freeTextProblem, hasHiddenChars, nameProblem, skeleton } from "./text-safety.ts";

/**
 * Business registration and team lists: the shared rules for the browser and the server.
 * No framework or Node code here (relative imports only), so it is unit tested (business.test.ts)
 * and the /start form, the /employer page and the API routes check exactly the same things.
 *
 * Nothing in here touches money. Salaries, the treasury and paydays live on chain (Payroll.sol);
 * this is only the names and preferences kept in the SaveEZ account database.
 */

// ------------------------------------------------------------------------------------ choices

/** Industry choices. The same values are in the check constraint in supabase/schema.sql. */
export const INDUSTRIES = [
  { value: "software", label: "Software and IT" },
  { value: "design", label: "Design and creative" },
  { value: "retail", label: "Retail and shops" },
  { value: "food", label: "Food and drink" },
  { value: "health", label: "Health and care" },
  { value: "education", label: "Education" },
  { value: "finance", label: "Finance and accounting" },
  { value: "construction", label: "Construction and trades" },
  { value: "media", label: "Media and marketing" },
  { value: "services", label: "Professional services" },
  { value: "nonprofit", label: "Non-profit" },
  { value: "other", label: "Something else" },
] as const;
export type Industry = (typeof INDUSTRIES)[number]["value"];

/** Team size ranges. Same values as the schema check constraint. */
export const TEAM_SIZES = [
  { value: "1", label: "Just me" },
  { value: "2-5", label: "2 to 5 people" },
  { value: "6-20", label: "6 to 20 people" },
  { value: "21-50", label: "21 to 50 people" },
  { value: "51-200", label: "51 to 200 people" },
  { value: "201+", label: "More than 200" },
] as const;
export type TeamSize = (typeof TEAM_SIZES)[number]["value"];

/** Payday rhythm preference. Only a preference: it pre-selects the rhythm on the payroll page. */
export const PAY_RHYTHMS = [
  { value: "weekly", label: "Weekly", seconds: 604_800 },
  { value: "biweekly", label: "Every 2 weeks", seconds: 1_209_600 },
  { value: "monthly", label: "Monthly (30 days)", seconds: 2_592_000 },
  { value: "undecided", label: "Not sure yet", seconds: 604_800 },
] as const;
export type PayRhythm = (typeof PAY_RHYTHMS)[number]["value"];

const values = <T extends readonly { value: string }[]>(list: T) => list.map((x) => x.value) as unknown as [T[number]["value"], ...T[number]["value"][]];
export const INDUSTRY_VALUES = values(INDUSTRIES);
export const TEAM_SIZE_VALUES = values(TEAM_SIZES);
export const PAY_RHYTHM_VALUES = values(PAY_RHYTHMS);

export const labelOf = (list: readonly { value: string; label: string }[], v: string | null | undefined) => list.find((x) => x.value === v)?.label;

/** The payroll interval (seconds) a pay rhythm preference pre-selects. Weekly when unknown. */
export function rhythmSeconds(rhythm: string | null | undefined): number {
  return PAY_RHYTHMS.find((r) => r.value === rhythm)?.seconds ?? 604_800;
}

/**
 * Countries of registration: every ISO 3166-1 alpha-2 code plus XK (Kosovo, which CDNs and banks use),
 * with a plain English name, sorted by name. A static table, so the server and the browser show the
 * same names (no Intl lookups at render). Pseudo and reserved codes are not in it.
 */
export const COUNTRIES: readonly (readonly [code: string, name: string])[] = [
  ["AF", "Afghanistan"], ["AX", "Åland Islands"], ["AL", "Albania"], ["DZ", "Algeria"], ["AS", "American Samoa"], ["AD", "Andorra"],
  ["AO", "Angola"], ["AI", "Anguilla"], ["AQ", "Antarctica"], ["AG", "Antigua and Barbuda"], ["AR", "Argentina"], ["AM", "Armenia"], ["AW", "Aruba"],
  ["AU", "Australia"], ["AT", "Austria"], ["AZ", "Azerbaijan"], ["BS", "Bahamas"], ["BH", "Bahrain"], ["BD", "Bangladesh"], ["BB", "Barbados"],
  ["BY", "Belarus"], ["BE", "Belgium"], ["BZ", "Belize"], ["BJ", "Benin"], ["BM", "Bermuda"], ["BT", "Bhutan"], ["BO", "Bolivia"],
  ["BA", "Bosnia and Herzegovina"], ["BW", "Botswana"], ["BV", "Bouvet Island"], ["BR", "Brazil"], ["IO", "British Indian Ocean Territory"],
  ["VG", "British Virgin Islands"], ["BN", "Brunei"], ["BG", "Bulgaria"], ["BF", "Burkina Faso"], ["BI", "Burundi"], ["KH", "Cambodia"],
  ["CM", "Cameroon"], ["CA", "Canada"], ["CV", "Cape Verde"], ["BQ", "Caribbean Netherlands"], ["KY", "Cayman Islands"],
  ["CF", "Central African Republic"], ["TD", "Chad"], ["CL", "Chile"], ["CN", "China"], ["CX", "Christmas Island"], ["CC", "Cocos Islands"],
  ["CO", "Colombia"], ["KM", "Comoros"], ["CG", "Congo"], ["CD", "Congo (DRC)"], ["CK", "Cook Islands"], ["CR", "Costa Rica"],
  ["CI", "Côte d'Ivoire"], ["HR", "Croatia"], ["CU", "Cuba"], ["CW", "Curaçao"], ["CY", "Cyprus"], ["CZ", "Czechia"], ["DK", "Denmark"],
  ["DJ", "Djibouti"], ["DM", "Dominica"], ["DO", "Dominican Republic"], ["EC", "Ecuador"], ["EG", "Egypt"], ["SV", "El Salvador"],
  ["GQ", "Equatorial Guinea"], ["ER", "Eritrea"], ["EE", "Estonia"], ["SZ", "Eswatini"], ["ET", "Ethiopia"], ["FK", "Falkland Islands"],
  ["FO", "Faroe Islands"], ["FJ", "Fiji"], ["FI", "Finland"], ["FR", "France"], ["GF", "French Guiana"], ["PF", "French Polynesia"],
  ["TF", "French Southern Territories"], ["GA", "Gabon"], ["GM", "Gambia"], ["GE", "Georgia"], ["DE", "Germany"], ["GH", "Ghana"],
  ["GI", "Gibraltar"], ["GR", "Greece"], ["GL", "Greenland"], ["GD", "Grenada"], ["GP", "Guadeloupe"], ["GU", "Guam"], ["GT", "Guatemala"],
  ["GG", "Guernsey"], ["GN", "Guinea"], ["GW", "Guinea-Bissau"], ["GY", "Guyana"], ["HT", "Haiti"], ["HM", "Heard and McDonald Islands"],
  ["HN", "Honduras"], ["HK", "Hong Kong"], ["HU", "Hungary"], ["IS", "Iceland"], ["IN", "India"], ["ID", "Indonesia"], ["IR", "Iran"],
  ["IQ", "Iraq"], ["IE", "Ireland"], ["IM", "Isle of Man"], ["IL", "Israel"], ["IT", "Italy"], ["JM", "Jamaica"], ["JP", "Japan"], ["JE", "Jersey"],
  ["JO", "Jordan"], ["KZ", "Kazakhstan"], ["KE", "Kenya"], ["KI", "Kiribati"], ["XK", "Kosovo"], ["KW", "Kuwait"], ["KG", "Kyrgyzstan"],
  ["LA", "Laos"], ["LV", "Latvia"], ["LB", "Lebanon"], ["LS", "Lesotho"], ["LR", "Liberia"], ["LY", "Libya"], ["LI", "Liechtenstein"],
  ["LT", "Lithuania"], ["LU", "Luxembourg"], ["MO", "Macao"], ["MG", "Madagascar"], ["MW", "Malawi"], ["MY", "Malaysia"], ["MV", "Maldives"],
  ["ML", "Mali"], ["MT", "Malta"], ["MH", "Marshall Islands"], ["MQ", "Martinique"], ["MR", "Mauritania"], ["MU", "Mauritius"], ["YT", "Mayotte"],
  ["MX", "Mexico"], ["FM", "Micronesia"], ["MD", "Moldova"], ["MC", "Monaco"], ["MN", "Mongolia"], ["ME", "Montenegro"], ["MS", "Montserrat"],
  ["MA", "Morocco"], ["MZ", "Mozambique"], ["MM", "Myanmar"], ["NA", "Namibia"], ["NR", "Nauru"], ["NP", "Nepal"], ["NL", "Netherlands"],
  ["NC", "New Caledonia"], ["NZ", "New Zealand"], ["NI", "Nicaragua"], ["NE", "Niger"], ["NG", "Nigeria"], ["NU", "Niue"], ["NF", "Norfolk Island"],
  ["KP", "North Korea"], ["MK", "North Macedonia"], ["MP", "Northern Mariana Islands"], ["NO", "Norway"], ["OM", "Oman"], ["PK", "Pakistan"],
  ["PW", "Palau"], ["PS", "Palestinian Territories"], ["PA", "Panama"], ["PG", "Papua New Guinea"], ["PY", "Paraguay"], ["PE", "Peru"],
  ["PH", "Philippines"], ["PN", "Pitcairn Islands"], ["PL", "Poland"], ["PT", "Portugal"], ["PR", "Puerto Rico"], ["QA", "Qatar"], ["RE", "Réunion"],
  ["RO", "Romania"], ["RU", "Russia"], ["RW", "Rwanda"], ["BL", "Saint Barthélemy"], ["SH", "Saint Helena"], ["KN", "Saint Kitts and Nevis"],
  ["LC", "Saint Lucia"], ["MF", "Saint Martin"], ["PM", "Saint Pierre and Miquelon"], ["VC", "Saint Vincent and Grenadines"], ["WS", "Samoa"],
  ["SM", "San Marino"], ["ST", "São Tomé and Príncipe"], ["SA", "Saudi Arabia"], ["SN", "Senegal"], ["RS", "Serbia"], ["SC", "Seychelles"],
  ["SL", "Sierra Leone"], ["SG", "Singapore"], ["SX", "Sint Maarten"], ["SK", "Slovakia"], ["SI", "Slovenia"], ["SB", "Solomon Islands"],
  ["SO", "Somalia"], ["ZA", "South Africa"], ["GS", "South Georgia and South Sandwich Islands"], ["KR", "South Korea"], ["SS", "South Sudan"],
  ["ES", "Spain"], ["LK", "Sri Lanka"], ["SD", "Sudan"], ["SR", "Suriname"], ["SJ", "Svalbard and Jan Mayen"], ["SE", "Sweden"],
  ["CH", "Switzerland"], ["SY", "Syria"], ["TW", "Taiwan"], ["TJ", "Tajikistan"], ["TZ", "Tanzania"], ["TH", "Thailand"], ["TL", "Timor-Leste"],
  ["TG", "Togo"], ["TK", "Tokelau"], ["TO", "Tonga"], ["TT", "Trinidad and Tobago"], ["TN", "Tunisia"], ["TR", "Türkiye"], ["TM", "Turkmenistan"],
  ["TC", "Turks and Caicos Islands"], ["TV", "Tuvalu"], ["UG", "Uganda"], ["UA", "Ukraine"], ["AE", "United Arab Emirates"],
  ["GB", "United Kingdom"], ["US", "United States"], ["UY", "Uruguay"], ["UM", "US Outlying Islands"], ["VI", "US Virgin Islands"],
  ["UZ", "Uzbekistan"], ["VU", "Vanuatu"], ["VA", "Vatican City"], ["VE", "Venezuela"], ["VN", "Vietnam"], ["WF", "Wallis and Futuna"],
  ["EH", "Western Sahara"], ["YE", "Yemen"], ["ZM", "Zambia"], ["ZW", "Zimbabwe"],
];
export const COUNTRY_CODES: ReadonlySet<string> = new Set(COUNTRIES.map(([c]) => c));
/** The plain name of a country code ("DE" -> "Germany"), or undefined for an unknown code. */
export const countryLabel = (code: string | null | undefined) => (code ? COUNTRIES.find(([c]) => c === code.toUpperCase())?.[1] : undefined);

/**
 * Why a country of registration is refused, or null. Robinhood's prohibited-investor jurisdictions
 * (sanctioned countries, web/lib/jurisdiction.ts) are stopped here, at registration, rather than at
 * the first payday. The US and the restricted countries (Canada, UK, Switzerland) may register: payroll
 * pays cash, and each team member's own attestation still decides whether they may invest a share.
 */
export function countryProblem(raw: string): string | null {
  const c = normalizeCountry(raw);
  if (!c || !COUNTRY_CODES.has(c)) return "Choose a country from the list.";
  if (jurisdictionOf(c) === "prohibited") return `${BRAND_NAME} is not available to businesses registered in ${countryLabel(c) ?? c}.`;
  return null;
}

/** "us" or "restricted" when team members there cannot invest a share of pay; null otherwise. */
export function countryInvestNote(code: string | null | undefined): "us" | "restricted" | null {
  const s = jurisdictionOf(code);
  return s === "us" || s === "restricted" ? s : null;
}

/** Most people on one team list: the Payroll contract pays at most this many per schedule. */
export const MAX_TEAM = 200;

// ------------------------------------------------------------------------------------ text rules

/** The product name, kept here so this file stays free of app imports (same as lib/brand.ts). */
const BRAND_NAME = "SaveEZ";

export const NAME_MIN = 2;
export const NAME_MAX = 60;
export const DESCRIPTION_MAX = 400;
export const WEBSITE_MAX = 200;

/** Collapse whitespace, so two names cannot differ only by invisible spacing. */
export const tidy = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Why a website is refused, or null. Only the owner sees it today (it is not sent to team members or
 * the public lookup), but it is held to the phishing rules of audit W-10 and W-11 anyway, so it is
 * safe to show to others later: https only, a real public host name (no IP address, no localhost,
 * no user:password@), no international look-alike host (xn--), no hidden characters and nothing
 * that spells SaveEZ. It is shown as plain text, never as a link.
 */
export function websiteProblem(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (s.length > WEBSITE_MAX) return `Keep the website under ${WEBSITE_MAX} characters.`;
  if (hasHiddenChars(s)) return "Remove the hidden or special characters.";
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`);
  } catch {
    return "That does not look like a website address.";
  }
  if (url.protocol !== "https:") return "Use an https:// address.";
  if (url.username || url.password) return "Remove the user name or password from the address.";
  const host = url.hostname.toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(host) || !host.includes(".") || host.startsWith(".") || host.endsWith(".")) return "That does not look like a website address.";
  if (/^\d+(\.\d+){3}$/.test(host) || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return "Use a public website address.";
  if (host.split(".").some((label) => label.startsWith("xn--"))) return "Use the plain spelling of the address (no special letters).";
  if (skeleton(host).replace(/[^a-z0-9]/g, "").includes("saveez")) return "The website cannot include SaveEZ.";
  if (url.port) return "Remove the port number from the address.";
  return null;
}

/** The stored form of a website: https://host/path, no query or fragment. Empty stays empty. */
export function normalizeWebsite(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`);
  const path = url.pathname === "/" ? "" : url.pathname.replace(/\/+$/, "");
  return `https://${url.hostname.toLowerCase()}${path}`;
}

/** The host name only, for showing a website as plain text ("northwind.studio"). */
export const websiteHost = (website: string | null | undefined) => {
  if (!website) return "";
  try {
    return new URL(website).hostname;
  } catch {
    return "";
  }
};

// ------------------------------------------------------------------------------------ schemas

const wallet = z.string().regex(/^0x[0-9a-fA-F]{40}$/, "That is not a valid wallet address.");
/** A SaveEZ ID: "EZ-" and 8 letters or digits. Any case and stray spaces are accepted, stored upper case. */
export const SAVEEZ_ID = /^EZ-[0-9A-Z]{8}$/;
const saveezId = z
  .string()
  .transform((s) => s.trim().toUpperCase())
  .refine((s) => SAVEEZ_ID.test(s), "A SaveEZ ID looks like EZ-7K3F9Q2M.");

const businessName = z
  .string({ error: "Enter the business name." })
  .transform(tidy)
  .refine((s) => s.length >= NAME_MIN && s.length <= NAME_MAX, `The business name must be ${NAME_MIN} to ${NAME_MAX} characters.`)
  .superRefine((s, ctx) => {
    const p = nameProblem(s, "name");
    if (p) ctx.addIssue({ code: "custom", message: p });
  });

const description = z
  .string()
  .transform(tidy)
  .refine((s) => s.length <= DESCRIPTION_MAX, `Keep the description under ${DESCRIPTION_MAX} characters.`)
  .superRefine((s, ctx) => {
    const p = s ? freeTextProblem(s) : null;
    if (p) ctx.addIssue({ code: "custom", message: p });
  });

/** Country of registration: an ISO 3166-1 alpha-2 code, any case, stored upper case. */
export const businessCountry = z
  .string({ error: "Choose a country from the list." })
  .transform((v) => v.trim().toUpperCase())
  .superRefine((s, ctx) => {
    const p = countryProblem(s);
    if (p) ctx.addIssue({ code: "custom", message: p });
  });

const website = z
  .string()
  .superRefine((s, ctx) => {
    const p = websiteProblem(s);
    if (p) ctx.addIssue({ code: "custom", message: p });
  })
  .transform(normalizeWebsite);

/**
 * Create or update a business profile (PUT or POST /api/business). Only `name` is required, so older
 * clients that send name and description keep working; a field that is left out keeps its saved value.
 */
export const businessInput = z.object({
  name: businessName,
  description: description.optional(),
  website: website.optional(),
  country: businessCountry.optional(),
  industry: z.enum(INDUSTRY_VALUES, { error: "Choose an industry from the list." }).optional(),
  teamSize: z.enum(TEAM_SIZE_VALUES, { error: "Choose a team size from the list." }).optional(),
  payRhythm: z.enum(PAY_RHYTHM_VALUES, { error: "Choose a payday rhythm from the list." }).optional(),
});
export type BusinessInput = z.input<typeof businessInput>;
export type ParsedBusinessInput = z.output<typeof businessInput>;

/** Salary per payday in the cash token: a plain decimal with at most 6 decimals, under a billion. */
const salary = z
  .union([z.string(), z.number()], { error: "Enter a valid salary." })
  .transform((v) => (typeof v === "number" ? (Number.isFinite(v) ? String(v) : "") : v.trim().replace(/,/g, "")))
  .refine((s) => /^\d{1,9}(\.\d{1,6})?$/.test(s), "Enter a valid salary (a number with at most 6 decimals).")
  .transform((s) => {
    const [whole, frac = ""] = s.split(".");
    const clean = `${BigInt(whole)}${frac.replace(/0+$/, "") ? `.${frac.replace(/0+$/, "")}` : ""}`;
    return clean;
  });

const memberName = z
  .string({ error: "Enter a name." })
  .transform(tidy)
  .refine((s) => s.length >= 1, "Enter a name.")
  .refine((s) => s.length <= 80, "Keep the name under 80 characters.")
  .superRefine((s, ctx) => {
    const p = nameProblem(s, "name");
    if (p) ctx.addIssue({ code: "custom", message: p });
  });

const role = z
  .string()
  .transform(tidy)
  .refine((s) => s.length <= 80, "Keep the role under 80 characters.")
  .superRefine((s, ctx) => {
    const p = s ? freeTextProblem(s) : null;
    if (p) ctx.addIssue({ code: "custom", message: p });
  });

/**
 * Add a team member (POST /api/employees) by wallet address or by SaveEZ ID. Adding someone who is
 * already on the list updates their name, role and salary and keeps their invited or accepted status.
 */
export const memberInput = z
  .object({
    wallet: wallet.optional(),
    id: saveezId.optional(),
    name: memberName,
    role: role.optional().default(""),
    salary,
  })
  .refine((m) => !!m.wallet !== !!m.id, { message: "Give a wallet address or a SaveEZ ID (one of them).", path: ["wallet"] });
export type MemberInput = z.input<typeof memberInput>;

/** Edit a team member (PATCH /api/employees). The wallet says who; at least one field changes. */
export const memberPatch = z
  .object({
    wallet,
    name: memberName.optional(),
    role: role.optional(),
    salary: salary.optional(),
  })
  .refine((m) => m.name !== undefined || m.role !== undefined || m.salary !== undefined, { message: "Nothing to change." });
export type MemberPatch = z.input<typeof memberPatch>;

/** Answer an invitation (POST /api/memberships). Declining (or leaving) removes you from the list. */
export const membershipAnswer = z
  .object({
    employer: wallet,
    action: z.enum(["accept", "decline"], { error: "Choose accept or decline." }),
  })
  .strict();

/** The first problem, in plain words, for a 400 answer. Never echoes the value that failed. */
export function firstProblem(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "Bad request.";
  if (issue.code === "unrecognized_keys") return "The request has fields that are not allowed.";
  if (issue.code === "invalid_type" && issue.path.length === 0) return "Send a JSON object.";
  return issue.message || "Bad request.";
}

// ------------------------------------------------------------------------------------ checklist

export type ChecklistInput = {
  /** The account database is connected. Kept for older callers: registering works without it now
   * (the profile is saved on this device), so it no longer changes the steps. */
  database?: boolean;
  registered: boolean;
  treasury: bigint;
  teamSize: number;
  /** Paydays this wallet has ever started: one-off runs plus schedules. */
  paydays: number;
  /** What one payday for the whole team costs, already formatted ("3,200.00"), when known. */
  perPayday?: string;
};

export type ChecklistStep = { id: "register" | "fund" | "team" | "pay"; title: string; text: string; done: boolean; unavailable?: boolean };

/**
 * The four first steps on the payroll page: register, fund the treasury, add the team, run payroll.
 * The payroll page orders its sections the same way. Registering works with or without the account
 * database (without it the profile is kept on this device), so every step counts.
 */
export function businessChecklist(i: ChecklistInput, cash = "USDG") {
  const steps: ChecklistStep[] = [
    { id: "register", title: "Register your business", text: "A name, country and short description. Your team sees the name instead of a wallet address.", done: i.registered },
    {
      id: "fund",
      title: "Fund your treasury",
      text: i.perPayday
        ? `One payday for your team costs ${i.perPayday} ${cash}. Move it from your wallet into the treasury. You can take unused money back any time.`
        : `Move ${cash} from your wallet into the payroll treasury. You can take unused money back any time.`,
      done: i.treasury > 0n || i.paydays > 0,
    },
    { id: "team", title: "Add your team", text: "Add each person by their SaveEZ ID or wallet address, with a salary per payday.", done: i.teamSize > 0 },
    { id: "pay", title: "Run your first payroll", text: "Pay once now, or start a schedule that pays every payday.", done: i.paydays > 0 },
  ];
  const counted = steps.filter((s) => !s.unavailable);
  const done = counted.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done && !s.unavailable)?.id ?? null;
  return { steps, done, total: counted.length, complete: done === counted.length, next };
}

// ------------------------------------------------------------------------------------ onboarding

export type OnboardingInput = {
  connected: boolean;
  /** The account database is connected. */
  database: boolean;
  signedIn: boolean;
  mode?: "personal" | "business";
  role?: "owner" | "employee";
  /** The connected wallet. */
  address?: string;
  /** The wallet that finished step 3 as a business owner. Step 4 opens only for that same wallet, so
   * switching wallets mid-way sends the new one back through the attestation in step 3. */
  choiceFor?: string;
  /** A business profile is saved for this wallet. */
  registered: boolean;
};

/**
 * Which /start step is open. Owners get a fourth step, Register your business, before the payroll
 * page opens. Without the database step 2 (sign-in) is done by connecting, and step 4 saves the
 * profile on this device (saveBusiness in lib/useAccount.ts), to be copied to the database after sign-in.
 */
export function onboardingState(i: OnboardingInput) {
  const owner = i.mode === "business" && i.role === "owner";
  const total = owner ? 4 : 3;
  const signedIn = i.database ? i.signedIn : i.connected;
  const choiceMade = !!i.address && !!i.choiceFor && i.choiceFor.toLowerCase() === i.address.toLowerCase();
  const step = !i.connected ? 1 : !signedIn ? 2 : owner && choiceMade ? 4 : 3;
  const done = (i.connected ? 1 : 0) + (i.connected && signedIn ? 1 : 0) + (step === 4 ? 1 : 0) + (step === 4 && i.registered ? 1 : 0);
  return { step, total, done, owner, signedIn, registerStep: owner };
}

export type SaveState = { kind: "idle" } | { kind: "signing-in" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; message: string };

/** The words for each save state of the registration form. */
export function saveStateText(s: SaveState): string {
  switch (s.kind) {
    case "signing-in":
      return "Check your wallet to sign in…";
    case "saving":
      return "Saving your business…";
    case "saved":
      return "Saved. Opening payroll…";
    case "error":
      return s.message;
    default:
      return "";
  }
}

// ------------------------------------------------------------------------------------ the form

/**
 * The registration form's values, as typed ("" means not chosen yet). Stable shape: /start (WP2) and
 * the payroll page both build it with EMPTY_DRAFT or draftFrom, never as a literal.
 */
export type BusinessDraft = { name: string; description: string; website: string; country: string; industry: string; teamSize: string; payRhythm: string };

export const EMPTY_DRAFT: BusinessDraft = { name: "", description: "", website: "", country: "", industry: "", teamSize: "", payRhythm: "" };

/** The form's values from a saved profile (or empty). */
export function draftFrom(
  b: { name: string; description?: string; website?: string | null; country?: string | null; industry?: string | null; teamSize?: string | null; payRhythm?: string | null } | null | undefined,
): BusinessDraft {
  if (!b) return { ...EMPTY_DRAFT };
  return {
    name: b.name,
    description: b.description ?? "",
    website: b.website ?? "",
    country: b.country ?? "",
    industry: b.industry ?? "",
    teamSize: b.teamSize ?? "",
    payRhythm: b.payRhythm ?? "",
  };
}

/**
 * Problems with the form, by field. The form asks for everything except the website (the API itself
 * only requires a name, so older clients keep working). Empty object = ready to save.
 */
export function draftProblems(d: BusinessDraft): Partial<Record<keyof BusinessDraft, string>> {
  const out: Partial<Record<keyof BusinessDraft, string>> = {};
  const parsed = businessInput.safeParse(draftToInput(d));
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "name") as keyof BusinessDraft;
      if (!out[key]) out[key] = issue.message;
    }
  }
  if (!out.country && !d.country) out.country = "Choose the country where the business is registered.";
  if (!out.description && !tidy(d.description)) out.description = "Add a short description your team will see.";
  if (!out.industry && !d.industry) out.industry = "Choose an industry.";
  if (!out.teamSize && !d.teamSize) out.teamSize = "Choose a team size.";
  if (!out.payRhythm && !d.payRhythm) out.payRhythm = "Choose how often you pay.";
  return out;
}

/** The request body for PUT /api/business. Unchosen selects are left out. */
export function draftToInput(d: BusinessDraft): BusinessInput {
  return {
    name: d.name,
    description: d.description,
    website: d.website,
    ...(d.country ? { country: d.country } : {}),
    ...(d.industry ? { industry: d.industry as Industry } : {}),
    ...(d.teamSize ? { teamSize: d.teamSize as TeamSize } : {}),
    ...(d.payRhythm ? { payRhythm: d.payRhythm as PayRhythm } : {}),
  };
}
