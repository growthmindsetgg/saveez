"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { refreshAll } from "@/lib/refresh";
import Link from "next/link";
import { LaunchBanner, Logo, NetworkChip, TestnetBanner, WalletButton } from "@/components/shell";
import { SiteNotices } from "@/components/site-notices";
import { ConnectButton } from "@/components/wallet/connect-button";
import { Button, Card, LabelTip, Notice, Spinner, cx } from "@/components/ui";
import { BRAND } from "@/lib/brand";
import { ThemeToggle } from "@/components/theme";
import { ApiError, homeFor, rememberMode, saveAccountType, saveBusiness, useAccountState, type BusinessSource, type Mode, type Role } from "@/lib/useAccount";
import { BusinessForm } from "@/components/business/business-form";
import { InvitationList, SaveEzIdCard } from "@/components/business/invitations";
import { draftFrom, draftProblems, draftToInput, type BusinessDraft } from "@/lib/business";
import { GeoNotice, useGeo } from "@/components/geo-notice";
import { hasAttested, saveAttestation } from "@/lib/attestation";
import { ATTESTATION_TEXT } from "@/lib/jurisdiction";
import { CASH, IS_TESTNET } from "@/lib/network";
import { shortAddr } from "@/lib/format";
import { OnboardingTour, tourSeen } from "@/components/onboarding/tour";

/**
 * /start: set up an account in a few short steps (audit ON-1 to ON-10, section 6.1 and 6.2).
 *
 * 1. Connect your wallet.
 * 2. Sign in with your wallet (only where the account database is connected; skipped otherwise).
 * 3. Where you live: the jurisdiction self-attestation, its own step before the account type.
 * 4. What is your role? Personal, or Business as the owner or as a team member.
 * 5. Owners: Your business (saved to the account database, or on this device without it), then the
 *    optional Add your team. Team members: Share your SaveEZ ID.
 *
 * The attestation is required for every account type on every network, exactly as before: the role
 * step cannot be saved without it, the country check (useGeo) still blocks it, and saveChoice saves the
 * attestation again before the account choice, so no wallet reaches the app without it.
 */

type BusinessRole = "owner" | "employee";
type StepId = "connect" | "signin" | "where" | "role" | "business" | "team" | "share";

/** What this wallet confirmed so far. Belongs to one wallet: switching wallets starts again at "Where you live". */
type Progress = { for?: string; where: boolean; role: boolean; business: boolean };
const NO_PROGRESS: Progress = { where: false, role: false, business: false };

type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "saved"; savedTo: BusinessSource } | { kind: "error"; message: string };

const MODES: { id: Mode; title: string; text: string; points: string[] }[] = [
  {
    id: "personal",
    title: "Personal",
    text: "Invest for yourself. No employer needed.",
    points: ["Buy tokenized stocks and ETFs on a schedule", "Everything sits in a vault only you control", "Borrow against it instead of selling"],
  },
  {
    id: "business",
    title: "Business",
    text: `Payroll in ${CASH.symbol} dollars, for the people who run it and the people it pays.`,
    points: ["Pay a team once or on a schedule", "Each person can send a share of their pay into stocks", "Pay is claimed to any wallet"],
  },
];

const BUSINESS_ROLES: { id: BusinessRole; title: string; text: string }[] = [
  { id: "owner", title: "I run the business", text: `Fund a treasury, add your team and choose a payday rhythm.` },
  { id: "employee", title: "I work for a business", text: `Claim your pay and, if you like, send a share of it into stocks. Your employer adds you with your ${BRAND.name} ID or wallet address.` },
];

const ROLE_NAMES: Record<Role, string> = { individual: "Personal", owner: "Business owner", employee: "Team member" };

function CheckMark({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="square" aria-hidden>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

/** 4px progress segments (DIRECTION-V3 6.11): done ink, current cobalt, next sunken. Decorative. */
function Segments({ count, current }: { count: number; current: number }) {
  return (
    <ol aria-hidden className="flex gap-1">
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className={cx("h-1 flex-1 rounded-xs", i < current ? "bg-ink" : i === current ? "bg-cobalt" : "bg-sunken")} />
      ))}
    </ol>
  );
}

/**
 * One step. Only the active step is a Block (2px rim, 4px shadow); done steps are one Flat row with a
 * check and an optional Change; future steps are Flat with a muted title.
 */
function Step({
  n,
  title,
  state,
  summary,
  onChange,
  changeDisabled,
  children,
}: {
  n: number;
  title: string;
  state: "done" | "active" | "next";
  summary?: ReactNode;
  onChange?: () => void;
  changeDisabled?: boolean;
  children?: ReactNode;
}) {
  if (state === "active")
    return (
      <section aria-current="step">
        <Card variant="block">
          <p className="text-caption font-medium text-muted">Step {n}</p>
          <h2 className="mt-1 text-heading font-semibold text-ink">{title}</h2>
          <div className="mt-4">{children}</div>
        </Card>
      </section>
    );
  return (
    <section className="flex min-h-14 items-center gap-3 rounded-lg border border-line bg-surface px-4 py-2">
      {state === "done" ? (
        <span className="grid w-5 shrink-0 place-items-center text-grow">
          <CheckMark />
          <span className="sr-only">Done:</span>
        </span>
      ) : (
        <span className="w-5 shrink-0 text-center text-small tabular-nums text-faint">{n}</span>
      )}
      <div className="min-w-0 flex-1">
        <h2 className={cx("text-subhead font-semibold", state === "done" ? "text-ink" : "text-muted")}>{title}</h2>
        {state === "done" && summary && <p className="truncate text-small text-muted" title={typeof summary === "string" ? summary : undefined}>{summary}</p>}
      </div>
      {state === "done" && onChange && (
        <Button variant="ghost" size="sm" disabled={changeDisabled} onClick={onChange}>
          Change<span className="sr-only">: {title}</span>
        </Button>
      )}
    </section>
  );
}

/**
 * A choice card with a real radio input (audit ON-9): arrow keys move between options, the accessible
 * name is the title only and the description is linked with aria-describedby. Border only; selected
 * gets the rim and a 2px hard shadow.
 */
function Option({
  name,
  checked,
  onSelect,
  title,
  text,
  points,
}: {
  name: string;
  checked: boolean;
  onSelect: () => void;
  title: string;
  text: string;
  points?: string[];
}) {
  const id = useId();
  return (
    <label
      className={cx(
        "press-flat relative flex cursor-pointer flex-col rounded-lg border p-4 pr-12 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus",
        checked ? "border-ink bg-surface shadow-[inset_0_0_0_1px_var(--ink)]" : "border-line bg-surface shadow-xs hover:border-line-strong",
      )}
    >
      <input type="radio" name={name} checked={checked} onChange={onSelect} className="sr-only" aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`} />
      <span
        aria-hidden
        className={cx(
          "absolute right-4 top-4 grid h-5 w-5 place-items-center rounded-sm border transition-colors duration-150",
          checked ? "border-transparent bg-primary text-on-primary" : "border-line-strong bg-surface text-transparent",
        )}
      >
        <CheckMark size={12} />
      </span>
      <span id={`${id}-title`} className="text-subhead font-semibold text-ink">
        {title}
      </span>
      <span id={`${id}-text`} className="mt-1 block text-small text-muted">
        {text}
        {points && (
          <span className="mt-3 block space-y-1.5 text-ink-soft">
            {points.map((pt) => (
              <span key={pt} className="flex gap-2">
                <span aria-hidden className="mt-2 h-1 w-1 shrink-0 rounded-xs bg-faint" />
                <span>{pt}.</span>
              </span>
            ))}
          </span>
        )}
      </span>
    </label>
  );
}

/** The reason under a disabled button (audit ON-3). Linked to the button with aria-describedby. */
function Missing({ id, children }: { id: string; children?: ReactNode }) {
  if (!children) return null;
  return (
    <p id={id} className="w-full text-small text-muted">
      {children}
    </p>
  );
}

function ErrorLine({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="mt-3 text-small text-danger">
      {children}
    </p>
  );
}

export default function StartPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const account = useAccountState();
  const { session, me, mode: savedMode, role: savedRole } = account;
  const address = account.address;
  const connected = account.isConnected;
  // The choices on this page belong to one wallet (red audit O-02): switching account in the wallet
  // starts from the new wallet's own saved choice, never the previous wallet's.
  const [modeState, setModeState] = useState<{ for?: string; value?: Mode }>({});
  const [roleState, setRoleState] = useState<{ for?: string; value?: BusinessRole }>({});
  const [progressState, setProgressState] = useState<Progress>(NO_PROGRESS);
  // The business form and its save state, both for the wallet that typed them.
  const [draftState, setDraftState] = useState<{ for?: string; value: BusinessDraft }>();
  const [saveState, setSaveState] = useState<{ for?: string; value: SaveState }>({ value: { kind: "idle" } });
  const [showAll, setShowAll] = useState(false);
  // The server said the database is not connected (it can be switched off after the page loaded).
  const [noBackend, setNoBackend] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [whereError, setWhereError] = useState<string>();
  // Jurisdiction self-attestation, stored per wallet (lib/attestation.ts). Pre-ticked for a wallet that already gave it.
  const [attest, setAttest] = useState(false);
  // The 60-second tour, shown once per wallet after the account is saved (components/onboarding/tour.tsx).
  const [tour, setTour] = useState<{ home: string; role: Role }>();
  const geo = useGeo();
  const geoBlocked = !!geo.data?.blocked;
  const ids = useId();


  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads this wallet's saved attestation once the address is known
    setAttest(hasAttested(address));
  }, [address]);

  const same = (a?: string) => !!a && !!address && a.toLowerCase() === address.toLowerCase();
  // What this wallet picked here, or (returning wallets) its saved choice pre-selected.
  const savedBusinessRole: BusinessRole | undefined = savedRole === "owner" || savedRole === "employee" ? savedRole : undefined;
  const mode: Mode | undefined = same(modeState.for) ? modeState.value : savedMode;
  const businessRole: BusinessRole | undefined = same(roleState.for) ? roleState.value : savedBusinessRole;
  const setMode = (value: Mode) => setModeState({ for: address, value });
  const setBusinessRole = (value: BusinessRole) => setRoleState({ for: address, value });
  const progress = same(progressState.for) ? progressState : NO_PROGRESS;
  const setProgress = (patch: Partial<Progress>) => setProgressState({ ...progress, ...patch, for: address });
  // What this wallet typed, or its saved profile (database or this device), or an empty form.
  const draft = draftState && same(draftState.for) ? draftState.value : draftFrom(account.business);
  const setDraft = (value: BusinessDraft) => setDraftState({ for: address, value });
  const save: SaveState = same(saveState.for) ? saveState.value : { kind: "idle" };
  const setSave = (value: SaveState) => setSaveState({ for: address, value });

  const database = session.configured && !noBackend;
  // While the session check runs, keep the sign-in slot (and hide the count) so the steps do not jump.
  const checking = session.loading;
  const role: Role | undefined = mode === "personal" ? "individual" : mode === "business" && businessRole ? businessRole : undefined;
  const canChoose = !!mode && (mode === "personal" || !!businessRole) && attest && !geoBlocked;
  const pending = (me?.memberships ?? []).filter((m) => m.status === "invited");
  const problems = draftProblems(draft);
  const firstProblem = Object.values(problems)[0];

  const steps: StepId[] = [
    "connect",
    ...(database || checking ? (["signin"] as const) : []),
    "where",
    "role",
    ...(role === "owner" ? (["business", "team"] as const) : role === "employee" ? (["share"] as const) : []),
  ];
  const isDone = (s: StepId): boolean => {
    switch (s) {
      case "connect":
        return connected;
      case "signin":
        return !checking && session.signedIn;
      case "where":
        // A country answer that arrives late reopens this step.
        return progress.where && attest && !geoBlocked;
      case "role":
        // Personal ends on this step, so it stays open while the home page opens.
        return progress.role && role !== "individual";
      case "business":
        return progress.business;
      default:
        return false;
    }
  };
  const active = steps.find((s) => !isDone(s)) ?? steps[steps.length - 1];
  const activeIndex = steps.indexOf(active);

  const nextLine =
    role === "owner"
      ? "Next up: set up payroll."
      : role === "employee"
        ? "Next up: share your ID or wallet address with your employer."
        : role === "individual"
          ? "Next up: your first plan."
          : "A few short steps.";

  /** "Where you live": saves the attestation for this wallet. */
  function confirmWhere() {
    setWhereError(undefined);
    if (!address || !attest || geoBlocked) return;
    if (!saveAttestation(address)) {
      setWhereError(`This browser could not save your answer. Allow site data for ${BRAND.name} and try again.`);
      return;
    }
    setProgress({ where: true });
  }

  /** Saves the attestation and the account choice. Throws with a message the person can act on. */
  async function saveChoice() {
    if (!mode || !canChoose) throw new Error("Confirm where you live and choose your role first.");
    if (!address || !saveAttestation(address)) throw new Error(`This browser could not save your answer. Allow site data for ${BRAND.name} and try again.`);
    if (database) {
      try {
        await saveAccountType(mode === "personal" ? "individual" : "business");
      } catch (e) {
        if (!(e instanceof ApiError && e.code === "backend_not_configured")) throw e;
        // The database went away after the page loaded: the choice is kept on this device instead.
        setNoBackend(true);
      }
    }
    rememberMode(address, mode, mode === "business" ? businessRole : undefined);
  }

  /** Opens the chosen home, after the skippable tour for a wallet new to this device. */
  async function open() {
    if (!mode || !role) return;
    setBusy(true);
    await refreshAll(queryClient);
    const home = homeFor(mode, role);
    if (!tourSeen(address)) {
      setTour({ home, role });
      setBusy(false);
      return;
    }
    router.push(home);
  }

  /** The last step's button (team and share): opens the home, or says what went wrong. */
  async function finish() {
    setError(undefined);
    try {
      await open();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open the next page. Try again.");
      setBusy(false);
    }
  }

  /** "What is your role?": Personal opens its home; owners and team members go on to their next step. */
  async function finishRole() {
    if (!canChoose) return;
    setError(undefined);
    setBusy(true);
    try {
      await saveChoice();
      setProgress({ role: true });
      if (role === "individual") await open();
      else setBusy(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save. Try again.");
      setBusy(false);
    }
  }

  /** "Your business": saved to the account database, or on this device without it (copied after sign-in). */
  async function register() {
    setShowAll(true);
    if (firstProblem) return;
    setSave({ kind: "saving" });
    try {
      const r = await saveBusiness(draftToInput(draft), { address });
      setSave({ kind: "saved", savedTo: r.savedTo });
      setProgress({ business: true });
    } catch (e) {
      setSave({ kind: "error", message: e instanceof Error ? e.message : "Could not save. Try again." });
    }
  }

  const savedLine = (to: BusinessSource | null | undefined) =>
    to === "database" ? "Saved to your account." : to === "device" ? (database ? "Saved on this device. It is copied to your account when you sign in." : "Saved on this device.") : undefined;

  const missingRole = !mode
    ? "Choose Personal or Business to continue."
    : mode === "business" && !businessRole
      ? "Choose whether you run the business or work for one."
      : geoBlocked
        ? `${BRAND.name} is not available in your country. The notice at the top of the page explains why.`
        : !attest
          ? "Confirm where you live first."
          : undefined;

  function content(s: StepId): ReactNode {
    switch (s) {
      case "connect":
        return (
          <>
            <p className="text-body text-ink-soft">
              <LabelTip label="Your wallet is your account." tip="What you buy sits in a vault only your wallet controls." />
            </p>
            <ConnectButton className="mt-4" size="lg" />
          </>
        );
      case "signin":
        if (checking)
          return (
            <p aria-live="polite" className="flex items-center gap-2 text-body text-muted">
              <Spinner /> Checking your account…
            </p>
          );
        return (
          <>
            <p className="text-body text-ink-soft">Sign one message to create your profile and your {BRAND.name} ID. It is free and it is not a transaction.</p>
            <Button className="mt-4" size="lg" disabled={session.busy} onClick={session.signIn}>
              {session.busy ? (
                <>
                  <Spinner /> Check your wallet…
                </>
              ) : (
                "Sign in with your wallet"
              )}
            </Button>
            <ErrorLine>{session.error}</ErrorLine>
          </>
        );
      case "where":
        return (
          <>
            <fieldset>
              <legend className="sr-only">Where you live</legend>
              <p className="text-body text-ink-soft">Robinhood stock tokens have rules about who may buy them. Confirm this once for this wallet.</p>
              <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-md bg-sunken p-3 text-small leading-snug text-ink">
                <input
                  type="checkbox"
                  required
                  className="mt-0.5 h-5 w-5 shrink-0 accent-cobalt"
                  checked={attest}
                  disabled={geoBlocked}
                  onChange={(e) => setAttest(e.target.checked)}
                />
                <span>
                  {ATTESTATION_TEXT} <span className="text-muted">(required)</span>
                </span>
              </label>
              <p className="mt-2 text-caption text-muted">
                <LabelTip
                  label="Why we ask."
                  tip="The tokenized stocks and ETFs on SaveEZ are issued by Robinhood under rules that do not allow offering them to US persons, restrict them in Canada, the UK and Switzerland, and prohibit them in some other countries. Your answer is saved for this wallet on this device."
                />
              </p>
            </fieldset>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Button size="lg" disabled={!attest || geoBlocked} aria-describedby={`${ids}-where`} onClick={confirmWhere}>
                Continue
              </Button>
              <Missing id={`${ids}-where`}>
                {geoBlocked ? `${BRAND.name} is not available in your country. The notice at the top of the page explains why.` : !attest ? "Tick the box above to continue." : undefined}
              </Missing>
            </div>
            <ErrorLine>{whereError}</ErrorLine>
          </>
        );
      case "role":
        return (
          <>
            <fieldset>
              <legend className="sr-only">Account type</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {MODES.map((m) => (
                  <Option key={m.id} name="account-type" checked={mode === m.id} onSelect={() => setMode(m.id)} title={m.title} text={m.text} points={m.points} />
                ))}
              </div>
            </fieldset>

            {mode === "business" && (
              <fieldset className="mt-6">
                <legend className="text-subhead font-semibold text-ink">Your part in the business</legend>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {BUSINESS_ROLES.map((r) => (
                    <Option key={r.id} name="business-role" checked={businessRole === r.id} onSelect={() => setBusinessRole(r.id)} title={r.title} text={r.text} />
                  ))}
                </div>
              </fieldset>
            )}

            {!database && (
              <div className="mt-4">
                <Notice>Your choice is saved on this device.</Notice>
              </div>
            )}

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Button size="lg" disabled={!canChoose || busy} aria-describedby={`${ids}-role`} onClick={finishRole}>
                {busy ? (role === "individual" ? "Opening…" : "Saving…") : "Continue"}
              </Button>
              <Missing id={`${ids}-role`}>{missingRole ?? "You can switch between Personal and Business at any time."}</Missing>
            </div>
            <ErrorLine>{error}</ErrorLine>
          </>
        );
      case "business": {
        const saving = save.kind === "saving";
        return (
          <>
            <p className="text-body text-ink-soft">Tell us about your business. Your team sees this name on every payday.</p>
            <p className="mt-2 text-small text-muted">
              Payroll is run from this wallet{address ? ` (${shortAddr(address)})` : ""}. Funds sit in the payroll contract and only this wallet can withdraw them. No documents needed.
            </p>
            {!database ? (
              <div className="mt-4">
                <Notice>
                  The {BRAND.name} account database is not connected on this site yet, so your business details are saved on this device only. Payroll itself runs on chain and works the same.
                </Notice>
              </div>
            ) : !session.signedIn ? (
              <div className="mt-4">
                <Notice>You are not signed in, so your business details are saved on this device and copied to your account after you sign in.</Notice>
              </div>
            ) : null}
            {account.business && save.kind === "idle" && (
              <p className="mt-3 text-small text-muted">
                Your saved details are filled in{account.businessSource === "device" ? " from this device" : " from your account"}. Change anything, then save.
              </p>
            )}
            <div className="mt-4">
              <BusinessForm compact draft={draft} onChange={setDraft} showAll={showAll} disabled={saving} />
            </div>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Button size="lg" disabled={saving} onClick={register}>
                {saving ? (
                  <>
                    <Spinner /> Saving…
                  </>
                ) : (
                  "Save and continue"
                )}
              </Button>
              <Button variant="ghost" disabled={saving} onClick={() => setProgress({ role: false })}>
                Back
              </Button>
            </div>
            <p aria-live="polite" className="sr-only">
              {saving ? "Saving your business…" : ""}
            </p>
            {showAll && firstProblem && <ErrorLine>{`Check the form: ${firstProblem}`}</ErrorLine>}
            {save.kind === "error" && <ErrorLine>{save.message}</ErrorLine>}
          </>
        );
      }
      case "team":
        return (
          <>
            {save.kind === "saved" && (
              <p aria-live="polite" className="mb-4 text-small font-medium text-grow">
                {savedLine(save.savedTo)}
              </p>
            )}
            <p className="text-body text-ink-soft">Optional. You can add people now on the payroll page, or any time later.</p>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-body text-ink-soft marker:text-faint">
              {database ? (
                <>
                  <li>Ask each person for their {BRAND.name} ID. They find it on their Payday page after signing in.</li>
                  <li>On the payroll page, add each person by ID or wallet address, with a salary per payday. They get an invitation.</li>
                </>
              ) : (
                <>
                  <li>Ask each person for their wallet address.</li>
                  <li>On the payroll page, add each person with a salary per payday. The list is saved on this device.</li>
                </>
              )}
              <li>Nothing is paid until you fund the treasury and run a payday yourself.</li>
            </ul>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Button size="lg" disabled={busy} onClick={() => void finish()}>
                {busy ? "Opening…" : "Continue to payroll"}
              </Button>
            </div>
            <ErrorLine>{error}</ErrorLine>
          </>
        );
      case "share":
        return (
          <>
            <p className="text-body text-ink-soft">
              {database
                ? `Send your ${BRAND.name} ID to the person who runs payroll at your business. They add you to their team, and you claim each payday.`
                : "Send your wallet address to the person who runs payroll at your business. They can pay it directly, and you claim each payday."}
            </p>
            <div className="mt-4">
              <SaveEzIdCard uid={me?.profile.uid} wallet={address} database={database} />
            </div>
            {database && (
              <div className="mt-6">
                <h3 className="text-subhead font-semibold text-ink">Invitations</h3>
                <div className="mt-3">
                  <InvitationList memberships={pending} emptyText="No invitations yet. Once your employer adds you with your ID, the invitation shows up here and on Payday." />
                </div>
              </div>
            )}
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Button size="lg" disabled={busy} onClick={() => void finish()}>
                {busy ? "Opening…" : "Continue"}
              </Button>
            </div>
            <ErrorLine>{error}</ErrorLine>
          </>
        );
    }
  }

  const TITLES: Record<StepId, string> = {
    connect: "Connect your wallet",
    signin: "Sign in with your wallet",
    where: "Where you live",
    role: "What is your role?",
    business: "Your business",
    team: "Add your team",
    share: database ? `Share your ${BRAND.name} ID` : "Share your wallet address",
  };

  function summary(s: StepId): ReactNode {
    switch (s) {
      case "connect":
        return address ? shortAddr(address) : undefined;
      case "signin":
        return "Signed in";
      case "where":
        return "Confirmed for this wallet";
      case "role":
        return role ? ROLE_NAMES[role] : undefined;
      case "business": {
        const name = account.business?.name ?? draft.name;
        const where = save.kind === "saved" ? save.savedTo : account.businessSource;
        return [name, where === "database" ? "saved to your account" : where === "device" ? "saved on this device" : undefined].filter(Boolean).join(" · ");
      }
      default:
        return undefined;
    }
  }

  const changeFor = (s: StepId): (() => void) | undefined => {
    if (s === "where") return () => setProgress({ where: false });
    if (s === "role") return () => setProgress({ role: false });
    if (s === "business")
      return () => {
        setSave({ kind: "idle" });
        setProgress({ business: false });
      };
    return undefined;
  };

  return (
    <div className="min-h-dvh overflow-x-clip">
      {/* The testnet strip is on every page (DIRECTION-V3 8.1); both render nothing when they do not apply. */}
      <TestnetBanner />
      <LaunchBanner />
      <header className="mx-auto flex h-16 max-w-3xl items-center justify-between gap-3 px-4 sm:px-7">
        <Logo />
        <div className="flex min-w-0 items-center gap-2">
          {/* The colour theme lives in the footer on phones (audit ON-1). */}
          <div className="hidden sm:block">
            <ThemeToggle />
          </div>
          {/* Always shown on testnet, phones included, so test money is never mistaken for real money. */}
          <div className={cx("shrink-0", IS_TESTNET ? "flex" : "hidden sm:flex")}>
            <NetworkChip short />
          </div>
          {/* On phones, step 1 owns connecting, so the header button only appears once connected. */}
          <div className={cx("min-w-0", connected ? "block" : "hidden sm:block")}>
            <WalletButton />
          </div>
        </div>
      </header>

      <main id="main" className="mx-auto max-w-3xl space-y-4 px-4 pb-12 pt-4 sm:px-7">
        <GeoNotice />
        {tour ? (
          <OnboardingTour wallet={address} role={tour.role} home={tour.home} onLeave={(href) => router.push(href)} />
        ) : (
          <>
            <div className="pb-4">
              <h1 className="font-display text-display-2 text-ink">Set up your account</h1>
              <p className="mt-2 max-w-prose text-body text-muted">{nextLine} Nothing here costs anything or moves any money.</p>
              {!checking && (
                <div className="mt-6 max-w-sm">
                  <Segments count={steps.length} current={activeIndex} />
                  <p className="mt-2 text-small font-medium text-ink-soft">
                    Step {activeIndex + 1} of {steps.length}
                  </p>
                </div>
              )}
            </div>

            {steps.map((s, i) => {
              const state = s === active ? "active" : i < activeIndex || isDone(s) ? "done" : "next";
              return (
                <Step
                  key={s}
                  n={i + 1}
                  title={TITLES[s]}
                  state={state}
                  summary={state === "done" ? summary(s) : undefined}
                  onChange={changeFor(s)}
                  changeDisabled={busy || save.kind === "saving"}
                >
                  {state === "active" ? content(s) : null}
                </Step>
              );
            })}

            {/* Exits never wait for setup (red audit O-01): these pages work without an account type, and
                selling, repaying, withdrawing and claiming pay as cash are never blocked by the checks above. */}
            {connected && (
              <nav aria-label="Ways out" className="rounded-lg border border-line px-4 py-3 text-small text-muted">
                Already hold something here? You can always{" "}
                <Link href="/sell" className="font-medium text-brand-ink underline underline-offset-2">
                  sell
                </Link>
                ,{" "}
                <Link href="/borrow?tab=repay" className="font-medium text-brand-ink underline underline-offset-2">
                  repay or withdraw
                </Link>{" "}
                and{" "}
                <Link href="/pay" className="font-medium text-brand-ink underline underline-offset-2">
                  claim pay as cash
                </Link>
                , even before you finish setting up.
              </nav>
            )}
          </>
        )}
      </main>
      <footer className="mx-auto max-w-3xl space-y-4 px-4 pb-8 sm:px-7">
        <div className="flex justify-center sm:hidden">
          <ThemeToggle />
        </div>
        <SiteNotices />
      </footer>
    </div>
  );
}
