import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  COUNTRIES,
  COUNTRY_CODES,
  EMPTY_DRAFT,
  INDUSTRY_VALUES,
  MAX_TEAM,
  PAY_RHYTHM_VALUES,
  TEAM_SIZE_VALUES,
  businessChecklist,
  businessCountry,
  businessInput,
  countryInvestNote,
  countryLabel,
  draftFrom,
  draftProblems,
  draftToInput,
  memberInput,
  memberPatch,
  membershipAnswer,
  normalizeWebsite,
  onboardingState,
  rhythmSeconds,
  saveStateText,
  websiteHost,
  websiteProblem,
} from "./business.ts";
import { supabaseEnv } from "./server/backend.ts";
import { PROHIBITED_COUNTRIES, PSEUDO_COUNTRY_CODES } from "./jurisdiction.ts";

const W = "0x" + "ab".repeat(20);

// ------------------------------------------------------------------------------- business input

test("business input: a full registration is accepted and tidied", () => {
  const r = businessInput.safeParse({
    name: "  Northwind   Studio ",
    description: "We design  packaging\nfor small food brands.",
    website: "northwind.studio/about/",
    industry: "design",
    teamSize: "2-5",
    payRhythm: "biweekly",
  });
  assert.ok(r.success);
  assert.equal(r.data.name, "Northwind Studio");
  assert.equal(r.data.description, "We design packaging for small food brands.");
  assert.equal(r.data.website, "https://northwind.studio/about");
  assert.equal(r.data.teamSize, "2-5");
});

test("business input: only the name is required (older clients send name and description)", () => {
  assert.ok(businessInput.safeParse({ name: "Ab" }).success);
  assert.ok(businessInput.safeParse({ name: "Ab", description: "" }).success);
});

test("business input: name length, look-alikes, links and hidden characters are refused", () => {
  for (const name of ["A", "x".repeat(61), "SaveEZ Payroll", "S4veez team", "Official", "visit northwind.com", "North​wind"]) {
    assert.equal(businessInput.safeParse({ name }).success, false, name);
  }
});

test("business input: description over 400 characters or with a link is refused", () => {
  assert.equal(businessInput.safeParse({ name: "Northwind", description: "a".repeat(401) }).success, false);
  assert.equal(businessInput.safeParse({ name: "Northwind", description: "Claim at https://evil.example" }).success, false);
});

test("business input: choices must come from the lists", () => {
  assert.equal(businessInput.safeParse({ name: "Northwind", industry: "casino" }).success, false);
  assert.equal(businessInput.safeParse({ name: "Northwind", teamSize: "5" }).success, false);
  assert.equal(businessInput.safeParse({ name: "Northwind", payRhythm: "hourly" }).success, false);
});

test("website: https public hosts only, no look-alikes, shown as host text", () => {
  assert.equal(websiteProblem(""), null);
  assert.equal(websiteProblem("https://northwind.studio"), null);
  assert.equal(websiteProblem("northwind.studio"), null);
  assert.match(websiteProblem("http://northwind.studio")!, /https/);
  assert.ok(websiteProblem("javascript:alert(1)"));
  assert.ok(websiteProblem("https://user:pw@northwind.studio"));
  assert.ok(websiteProblem("https://127.0.0.1"));
  assert.ok(websiteProblem("https://localhost"));
  assert.ok(websiteProblem("https://xn--svez-qpa.com"));
  assert.ok(websiteProblem("https://saveez-claim.example"));
  assert.ok(websiteProblem("https://s4veez.app"));
  assert.ok(websiteProblem("https://northwind.studio:8443"));
  assert.ok(websiteProblem("https://nodot"));
  assert.ok(websiteProblem("https://" + "a".repeat(200) + ".com"));
  assert.equal(normalizeWebsite("HTTPS://Northwind.Studio/?utm=1#x"), "https://northwind.studio");
  assert.equal(websiteHost("https://northwind.studio/about"), "northwind.studio");
  assert.equal(websiteHost("not a url"), "");
});

// ------------------------------------------------------------------------------- team inputs

test("member input: by wallet or by SaveEZ ID, exactly one", () => {
  const byWallet = memberInput.safeParse({ wallet: W, name: "Maya", salary: "12.50" });
  assert.ok(byWallet.success);
  assert.equal(byWallet.data.salary, "12.5");
  assert.equal(byWallet.data.role, "");
  const byId = memberInput.safeParse({ id: " ez-7k3f9q2m ", name: "Maya", role: "Designer", salary: 100 });
  assert.ok(byId.success);
  assert.equal(byId.data.id, "EZ-7K3F9Q2M");
  assert.equal(byId.data.salary, "100");
  assert.equal(memberInput.safeParse({ name: "Maya", salary: "1" }).success, false, "neither");
  assert.equal(memberInput.safeParse({ wallet: W, id: "EZ-7K3F9Q2M", name: "Maya", salary: "1" }).success, false, "both");
  assert.equal(memberInput.safeParse({ id: "EZ-123", name: "Maya", salary: "1" }).success, false, "short id");
  assert.equal(memberInput.safeParse({ wallet: "0x123", name: "Maya", salary: "1" }).success, false, "bad wallet");
});

test("member input: salary is a plain decimal with at most 6 decimals, under a billion", () => {
  for (const salary of ["-1", "1e3", "abc", "1.1234567", "1000000000", "", Number.NaN, Infinity]) {
    assert.equal(memberInput.safeParse({ wallet: W, name: "Maya", salary }).success, false, String(salary));
  }
  const r = memberInput.safeParse({ wallet: W, name: "Maya", salary: "1,250.000100" });
  assert.ok(r.success);
  assert.equal(r.data.salary, "1250.0001");
  assert.equal(memberInput.safeParse({ wallet: W, name: "Maya", salary: "007" }).data?.salary, "7");
});

test("member input: names and roles follow the phishing rules", () => {
  assert.equal(memberInput.safeParse({ wallet: W, name: "SaveEZ Support", salary: "1" }).success, false);
  assert.equal(memberInput.safeParse({ wallet: W, name: "Maya", role: "see www.x.io", salary: "1" }).success, false);
  assert.equal(memberInput.safeParse({ wallet: W, name: "", salary: "1" }).success, false);
  assert.ok(memberInput.safeParse({ wallet: W, name: "Maya", role: "Support", salary: "1" }).success, "Support is a normal job role");
});

test("member patch: wallet plus at least one field", () => {
  assert.ok(memberPatch.safeParse({ wallet: W, salary: "20" }).success);
  assert.equal(memberPatch.safeParse({ wallet: W }).success, false);
  assert.equal(memberPatch.safeParse({ name: "Maya" }).success, false);
});

test("membership answer: accept or decline only, no extra fields", () => {
  assert.ok(membershipAnswer.safeParse({ employer: W, action: "accept" }).success);
  assert.ok(membershipAnswer.safeParse({ employer: W, action: "decline" }).success);
  assert.equal(membershipAnswer.safeParse({ employer: W, action: "approve" }).success, false);
  assert.equal(membershipAnswer.safeParse({ employer: "0x1", action: "accept" }).success, false);
  assert.equal(membershipAnswer.safeParse({ employer: W, action: "accept", employee: W }).success, false);
});

test("the team cap matches the Payroll contract's schedule limit", () => {
  const sol = readFileSync(new URL("../../src/Payroll.sol", import.meta.url), "utf8");
  assert.match(sol, new RegExp(`MAX_SCHEDULE_EMPLOYEES = ${MAX_TEAM};`));
});

// ------------------------------------------------------------------------------- schema

test("schema.sql: the business columns exist and their check constraints list the same values", () => {
  const sql = readFileSync(new URL("../../supabase/schema.sql", import.meta.url), "utf8");
  for (const col of ["website", "industry", "team_size", "pay_rhythm", "country"]) {
    assert.match(sql, new RegExp(`alter table businesses add column if not exists ${col}\\s`), col);
  }
  const listIn = (name: string) => {
    const m = sql.match(new RegExp(`constraint ${name}[\\s\\S]*?in \\(([^)]*)\\)`));
    assert.ok(m, name);
    return m![1].split(",").map((v) => v.trim().replace(/^'|'$/g, ""));
  };
  assert.deepEqual(listIn("businesses_industry_check"), [...INDUSTRY_VALUES]);
  assert.deepEqual(listIn("businesses_team_size_check"), [...TEAM_SIZE_VALUES]);
  assert.deepEqual(listIn("businesses_pay_rhythm_check"), [...PAY_RHYTHM_VALUES]);
  // Every new table or column stays behind row level security with no public policies.
  assert.doesNotMatch(sql, /create policy/i);
});

test("schema.sql: a normalized website passes the database check", () => {
  const sql = readFileSync(new URL("../../supabase/schema.sql", import.meta.url), "utf8");
  const pattern = sql.match(/website ~ '([^']+)'/)![1].replace("[^[:space:]]", "[^\\s]");
  const re = new RegExp(pattern);
  for (const w of ["northwind.studio", "https://Northwind.Studio/About/", "shop.example.co.uk/a-b_c"]) assert.match(normalizeWebsite(w), re, w);
});

// ------------------------------------------------------------------------------- form + steps

test("form: a blank draft lists every required field; a full one has no problems", () => {
  const p = draftProblems(EMPTY_DRAFT);
  assert.deepEqual(Object.keys(p).sort(), ["country", "description", "industry", "name", "payRhythm", "teamSize"]);
  const full = { name: "Northwind", description: "Packaging design.", website: "", country: "DE", industry: "design", teamSize: "1", payRhythm: "monthly" };
  assert.deepEqual(draftProblems(full), {});
  assert.equal(draftProblems({ ...full, website: "http://x.com" }).website, "Use an https:// address.");
  assert.match(draftProblems({ ...full, country: "RU" }).country ?? "", /not available/);
  assert.deepEqual(draftToInput({ ...full, industry: "" }), { name: "Northwind", description: "Packaging design.", website: "", country: "DE", teamSize: "1", payRhythm: "monthly" });
  assert.deepEqual(draftFrom(null), EMPTY_DRAFT);
  assert.equal(draftFrom({ name: "N", website: null, industry: "food" }).industry, "food");
  assert.equal(draftFrom({ name: "N", country: "FR" }).country, "FR");
  assert.equal(draftFrom({ name: "N", country: null }).country, "");
});

test("pay rhythm pre-selects the payroll interval, weekly when unknown", () => {
  assert.equal(rhythmSeconds("monthly"), 2_592_000);
  assert.equal(rhythmSeconds("biweekly"), 1_209_600);
  assert.equal(rhythmSeconds(null), 604_800);
  assert.equal(rhythmSeconds("undecided"), 604_800);
});

const A = "0x" + "a1".repeat(20);
const B = "0x" + "b2".repeat(20);
const base = { connected: true, database: true, signedIn: true, address: A, registered: false };

test("onboarding: connect, sign in, choose, then owners register (4 steps)", () => {
  assert.equal(onboardingState({ ...base, connected: false }).step, 1);
  assert.equal(onboardingState({ ...base, signedIn: false }).step, 2);
  assert.deepEqual(
    (({ step, total, done }) => ({ step, total, done }))(onboardingState({ ...base, mode: "personal" })),
    { step: 3, total: 3, done: 2 },
  );
  const choosing = onboardingState({ ...base, mode: "business", role: "owner" });
  assert.equal(choosing.step, 3);
  assert.equal(choosing.total, 4);
  const registering = onboardingState({ ...base, mode: "business", role: "owner", choiceFor: A });
  assert.equal(registering.step, 4);
  assert.equal(registering.done, 3);
  assert.equal(onboardingState({ ...base, mode: "business", role: "owner", choiceFor: A, registered: true }).done, 4);
});

test("onboarding: team members stay at 3 steps; a saved owner choice alone never opens step 4", () => {
  const s = onboardingState({ ...base, mode: "business", role: "employee", choiceFor: A });
  assert.equal(s.step, 3);
  assert.equal(s.total, 3);
  assert.equal(s.registerStep, false);
});

test("onboarding: switching wallets after step 3 sends the new wallet back to step 3 (attestation again)", () => {
  assert.equal(onboardingState({ ...base, mode: "business", role: "owner", choiceFor: A.toUpperCase().replace("0X", "0x") }).step, 4, "same wallet, any case");
  assert.equal(onboardingState({ ...base, address: B, mode: "business", role: "owner", choiceFor: A }).step, 3);
  assert.equal(onboardingState({ ...base, address: undefined, connected: false, mode: "business", role: "owner", choiceFor: A }).step, 1);
});

test("onboarding without the database: connecting counts as signed in, owners still reach step 4", () => {
  const s = onboardingState({ ...base, database: false, signedIn: false, mode: "business", role: "owner", choiceFor: A });
  assert.equal(s.signedIn, true);
  assert.equal(s.step, 4);
});

test("save state words", () => {
  assert.equal(saveStateText({ kind: "idle" }), "");
  assert.match(saveStateText({ kind: "signing-in" }), /wallet/);
  assert.match(saveStateText({ kind: "saving" }), /Saving/);
  assert.match(saveStateText({ kind: "saved" }), /Saved/);
  assert.equal(saveStateText({ kind: "error", message: "Nope." }), "Nope.");
});

test("checklist: register, fund, team, pay, in order", () => {
  const c = businessChecklist({ database: true, registered: false, treasury: 0n, teamSize: 0, paydays: 0 });
  assert.deepEqual(c.steps.map((s) => s.id), ["register", "fund", "team", "pay"]);
  assert.equal(c.done, 0);
  assert.equal(c.total, 4);
  assert.equal(c.next, "register");
  const mid = businessChecklist({ database: true, registered: true, treasury: 5_000_000n, teamSize: 2, paydays: 0 });
  assert.equal(mid.done, 3);
  assert.equal(mid.next, "pay");
  assert.equal(businessChecklist({ database: true, registered: true, treasury: 0n, teamSize: 1, paydays: 1 }).complete, true, "a spent treasury after a payday still counts as funded");
});

test("checklist without the database: registering still counts (the profile is saved on this device)", () => {
  const c = businessChecklist({ database: false, registered: false, treasury: 0n, teamSize: 0, paydays: 0 });
  assert.equal(c.steps[0].unavailable, undefined);
  assert.equal(c.total, 4);
  assert.equal(c.next, "register");
  assert.equal(businessChecklist({ registered: true, treasury: 1n, teamSize: 1, paydays: 1 }).complete, true);
  assert.equal(businessChecklist({ registered: false, treasury: 1n, teamSize: 1, paydays: 1 }).complete, false);
});

test("checklist: the fund step names the cost of one payday when it is known", () => {
  const c = businessChecklist({ registered: true, treasury: 0n, teamSize: 2, paydays: 0, perPayday: "3,200.00" }, "USDG");
  assert.match(c.steps[1].text, /3,200\.00 USDG/);
});

// ------------------------------------------------------------------------------- country

test("country: the full ISO list plus Kosovo, no pseudo codes, every code once", () => {
  assert.equal(COUNTRIES.length, 250);
  assert.equal(COUNTRY_CODES.size, 250);
  for (const [code, name] of COUNTRIES) {
    assert.match(code, /^[A-Z]{2}$/);
    assert.ok(name.length > 1, code);
    assert.ok(!PSEUDO_COUNTRY_CODES.has(code), code);
    assert.doesNotMatch(name, /[\u2013\u2014&]/, code);
  }
  assert.equal(countryLabel("de"), "Germany");
  assert.equal(countryLabel("XK"), "Kosovo");
  assert.equal(countryLabel("ZZ"), undefined);
});

test("country: any case accepted and stored upper case; unknown, pseudo and prohibited refused", () => {
  assert.equal(businessCountry.parse(" de "), "DE");
  for (const bad of ["", "ZZ", "XX", "T1", "DEU", "12"]) assert.equal(businessCountry.safeParse(bad).success, false, bad);
  for (const c of PROHIBITED_COUNTRIES) assert.equal(businessCountry.safeParse(c).success, false, c);
  for (const c of ["US", "CA", "GB", "CH", "IN", "NG"]) assert.equal(businessCountry.safeParse(c).success, true, c);
  assert.equal(businessInput.parse({ name: "Northwind", country: "fr" }).country, "FR");
  assert.equal(businessInput.parse({ name: "Northwind" }).country, undefined, "optional for older clients");
});

test("country: the investing note covers the US and the restricted countries only", () => {
  assert.equal(countryInvestNote("US"), "us");
  assert.equal(countryInvestNote("PR"), "us");
  assert.equal(countryInvestNote("GB"), "restricted");
  assert.equal(countryInvestNote("DE"), null);
  assert.equal(countryInvestNote(""), null);
});

// ------------------------------------------------------------------------------- env names

test("database env: our names or Vercel's Supabase integration names, never a public key", () => {
  assert.deepEqual(supabaseEnv({ SUPABASE_URL: "https://a.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "k1" }), { url: "https://a.supabase.co", key: "k1" });
  assert.deepEqual(supabaseEnv({ NEXT_PUBLIC_SUPABASE_URL: "https://b.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_x" }), { url: "https://b.supabase.co", key: "sb_secret_x" });
  assert.equal(supabaseEnv({ SUPABASE_URL: "https://a.supabase.co", SUPABASE_ANON_KEY: "anon", SUPABASE_PUBLISHABLE_KEY: "pub", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "pub" }), null);
  assert.equal(supabaseEnv({ SUPABASE_SECRET_KEY: "k" }), null);
  assert.equal(supabaseEnv({}), null);
});
