"use client";

import { useState, type ReactNode } from "react";
import { Field, Notice, Select, TextArea, cx } from "@/components/ui";
import {
  COUNTRIES,
  DESCRIPTION_MAX,
  INDUSTRIES,
  NAME_MAX,
  PAY_RHYTHMS,
  TEAM_SIZES,
  WEBSITE_MAX,
  countryInvestNote,
  countryLabel,
  draftProblems,
  labelOf,
  websiteHost,
  type BusinessDraft,
} from "@/lib/business";
import { countryName } from "@/lib/jurisdiction";
import { CASH } from "@/lib/network";
import type { BusinessProfile } from "@/lib/useAccount";

const choose = (list: readonly { value: string; label: string }[]) => [{ value: "", label: "Choose…" }, ...list.map((x) => ({ value: x.value, label: x.label }))];
const COUNTRY_OPTIONS = [{ value: "", label: "Choose…" }, ...COUNTRIES.map(([value, label]) => ({ value, label }))];

/** A problem line under a select (the Select primitive has no hint slot). */
function SelectProblem({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return <p className="mt-1.5 text-caption text-danger">{children}</p>;
}

/**
 * The business registration fields: name, country of registration, what it does, website, industry,
 * team size and how often it pays. No registration numbers or documents (docs/design/DECISIONS.md 5).
 *
 * Used on /start (pass `compact` for the tighter onboarding layout) and on the payroll page (Edit).
 * Controlled: the parent keeps the draft (EMPTY_DRAFT or draftFrom(profile)) and saves it with
 * saveBusiness(draftToInput(draft), { address }) once draftProblems(draft) is empty. Problems show once
 * a field was touched or the parent sets `showAll` (after a save attempt), so the form does not open
 * full of red text.
 */
export function BusinessForm({
  draft,
  onChange,
  showAll = false,
  disabled = false,
  compact = false,
}: {
  draft: BusinessDraft;
  onChange: (d: BusinessDraft) => void;
  showAll?: boolean;
  disabled?: boolean;
  /** Tighter spacing and two-column choices, for the /start onboarding step. */
  compact?: boolean;
}) {
  const [touched, setTouched] = useState<Partial<Record<keyof BusinessDraft, boolean>>>({});
  const problems = draftProblems(draft);
  const problem = (k: keyof BusinessDraft) => ((showAll || touched[k]) && problems[k] ? <span className="text-danger">{problems[k]}</span> : undefined);
  const set = (k: keyof BusinessDraft) => (v: string) => onChange({ ...draft, [k]: v });
  const blur = (k: keyof BusinessDraft) => () => setTouched((t) => ({ ...t, [k]: true }));
  const pick = (k: keyof BusinessDraft) => (v: string) => {
    set(k)(v);
    blur(k)();
  };
  const investNote = countryInvestNote(draft.country);

  return (
    <fieldset disabled={disabled} className={cx("grid min-w-0 disabled:opacity-70", compact ? "gap-3" : "gap-4")}>
      <legend className="sr-only">Your business</legend>
      <div className={cx("grid", compact ? "gap-3" : "gap-4 sm:grid-cols-2")}>
        <Field
          label="Business name"
          placeholder="Northwind Studio"
          autoComplete="organization"
          value={draft.name}
          maxLength={NAME_MAX}
          onChange={(e) => set("name")(e.target.value)}
          onBlur={blur("name")}
          hint={problem("name")}
        />
        <div className="min-w-0">
          <Select
            label="Country of registration"
            value={draft.country}
            onChange={pick("country")}
            options={COUNTRY_OPTIONS}
            tip="Where the business is legally registered. Each team member's own country decides whether they can invest a share of their pay."
          />
          <SelectProblem>{problem("country")}</SelectProblem>
        </div>
      </div>
      {investNote && !problems.country && (
        <Notice>
          People in {countryName(draft.country)} cannot invest a share of their pay on SaveEZ. You can still pay them in {CASH.symbol}.
        </Notice>
      )}
      <TextArea
        label="What does it do?"
        placeholder="A short description your team will see, for example: We design packaging for small food brands."
        value={draft.description}
        rows={compact ? 2 : 3}
        maxLength={DESCRIPTION_MAX}
        onChange={(e) => set("description")(e.target.value)}
        onBlur={blur("description")}
        hint={
          problem("description") ?? (
            <span className="tabular-nums">
              {draft.description.trim().length}/{DESCRIPTION_MAX}
            </span>
          )
        }
      />
      <Field
        label="Website (optional)"
        placeholder="https://northwind.studio"
        inputMode="url"
        autoComplete="url"
        value={draft.website}
        maxLength={WEBSITE_MAX}
        onChange={(e) => set("website")(e.target.value)}
        onBlur={blur("website")}
        tip="Shown on your business profile, to you only for now. https addresses only."
        hint={problem("website")}
      />
      <div className={cx("grid", compact ? "gap-3 sm:grid-cols-2" : "gap-4 sm:grid-cols-3")}>
        <div className="min-w-0">
          <Select label="Industry" value={draft.industry} onChange={pick("industry")} options={choose(INDUSTRIES)} />
          <SelectProblem>{problem("industry")}</SelectProblem>
        </div>
        <div className="min-w-0">
          <Select label="Team size" value={draft.teamSize} onChange={pick("teamSize")} options={choose(TEAM_SIZES)} />
          <SelectProblem>{problem("teamSize")}</SelectProblem>
        </div>
        <div className={cx("min-w-0", compact && "sm:col-span-2")}>
          <Select
            label="How often you pay"
            value={draft.payRhythm}
            onChange={pick("payRhythm")}
            options={choose(PAY_RHYTHMS)}
            tip="Only a preference. It pre-selects how often a payroll schedule pays, and you can change it there."
          />
          <SelectProblem>{problem("payRhythm")}</SelectProblem>
        </div>
      </div>
    </fieldset>
  );
}

/** The facts of a saved profile as plain text: country, industry, team size, how often it pays, website. */
export function businessFacts(business: BusinessProfile): string[] {
  return [
    countryLabel(business.country),
    labelOf(INDUSTRIES, business.industry),
    labelOf(TEAM_SIZES, business.teamSize),
    business.payRhythm && business.payRhythm !== "undecided" ? `Pays ${labelOf(PAY_RHYTHMS, business.payRhythm)?.toLowerCase()}` : undefined,
    websiteHost(business.website) || undefined,
  ].filter((f): f is string => !!f);
}

/** The saved profile, read-only: its facts in one quiet line (Flat, no chips). */
export function BusinessFacts({ business }: { business: BusinessProfile }) {
  const facts = businessFacts(business);
  if (facts.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-small text-muted" aria-label="Business details">
      {facts.map((f, i) => (
        <li key={f} className="flex items-center gap-3">
          {i > 0 && (
            <span aria-hidden className="text-faint">
              ·
            </span>
          )}
          <span className={f === websiteHost(business.website) ? "font-mono" : undefined}>{f}</span>
        </li>
      ))}
    </ul>
  );
}
