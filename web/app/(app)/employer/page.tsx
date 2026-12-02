"use client";

import { PaydayLog, PayNow, PrivateBalancePanel, PrivatePaySoon } from "@/components/private-payday";
import { PRIVATE_PAY_AVAILABLE, addPrivateRecord, fmt6, usePrivateRecords } from "@/lib/confidential";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { refreshAll } from "@/lib/refresh";
import { isAddress, type ContractFunctionParameters } from "viem";
import { useReadContracts } from "wagmi";
import { useViewer } from "@/components/providers";
import {
  Badge,
  Button,
  Card,
  Empty,
  Field,
  FillAmount,
  InfoTip,
  LabelTip,
  Money,
  Notice,
  PageHeader,
  ReviewPanel,
  Row,
  Segmented,
  Select,
  Spinner,
  TxStatus,
  cx,
  type ButtonVariant,
} from "@/components/ui";
import { BusinessFacts, BusinessForm } from "@/components/business/business-form";
import { BusinessChecklist } from "@/components/business/checklist";
import { businessChecklist, draftFrom, draftProblems, draftToInput, rhythmSeconds, type BusinessDraft, type ChecklistStep, type SaveState } from "@/lib/business";
import { payrollAbi } from "@/lib/abis";
import { ADDR, CASH, MIN_SCHEDULE_INTERVAL, type Address } from "@/lib/contracts";
import { fmtUsdc, intervalLabel, parseUsdc, shortAddr, until } from "@/lib/format";
import {
  saveBusiness,
  searchPeople,
  useAccountState,
  useAttendance,
  useLastDays,
  useNames,
  useTeam,
  type BusinessProfile,
  type Person,
  type TeamMember,
} from "@/lib/useAccount";
import { usePortfolio } from "@/lib/usePortfolio";
import { useTx, type Call } from "@/lib/useTx";
import { BRAND } from "@/lib/brand";

/** A team member being typed. With the database, `picked` is the person chosen from search. */
type MemberDraft = { wallet: string; name: string; role: string; salary: string; picked?: Person; paste: boolean };
const EMPTY_MEMBER: MemberDraft = { wallet: "", name: "", role: "", salary: "", paste: false };

const INTERVALS = [
  ...(MIN_SCHEDULE_INTERVAL <= 60 ? [{ value: "60", label: "Every minute (local fork)" }] : []),
  { value: "86400", label: "Daily" },
  { value: "604800", label: "Weekly" },
  { value: "1209600", label: "Every 2 weeks" },
  { value: "2592000", label: "Monthly (30 days)" },
];

/** The one chartreuse button on the page (DESIGN.md 2): the next checklist step, then a due payday, then paying. */
type Primary = ChecklistStep["id"] | "run-due";

/** Whole paydays a balance covers (rounded down, audit PY-5). */
const paydaysCovered = (balance: bigint, perPayday: bigint) => (perPayday > 0n ? balance / perPayday : 0n);
const paydayWord = (n: bigint) => (n === 1n ? "payday" : "paydays");

/** "every week", "every 30 days": how often a schedule pays, for sentences. */
function everyPhrase(seconds: number) {
  if (seconds === 86400) return "every day";
  if (seconds === 604800) return "every week";
  if (seconds === 2592000) return "every 30 days";
  return intervalLabel(seconds).toLowerCase();
}

/** This wallet's one-off paydays (the latest 20 runs on the Payroll contract), newest first. */
function useMyRuns(employer?: string) {
  const count = useReadContracts({
    contracts: [{ address: ADDR.payroll, abi: payrollAbi, functionName: "runCount" }],
    query: { refetchInterval: 10_000 },
  });
  const total = Number((count.data?.[0]?.result as bigint | undefined) ?? 0n);
  const ids = Array.from({ length: Math.min(total, 20) }, (_, i) => BigInt(total - i));
  const runs = useReadContracts({
    contracts: ids.map((id) => ({ address: ADDR.payroll, abi: payrollAbi, functionName: "runs", args: [id] })) as unknown as readonly ContractFunctionParameters[],
    query: { enabled: ids.length > 0, refetchInterval: 10_000 },
  });
  return ids
    .map((id, i) => ({ id, run: runs.data?.[i]?.result as readonly [string, bigint, bigint, bigint] | undefined }))
    .filter((x) => x.run && employer && x.run[0].toLowerCase() === employer.toLowerCase());
}

/** The registration or edit form, mounted only while open (so it starts from the saved profile). */
function EditBusiness({
  business,
  address,
  primary,
  onDone,
  onCancel,
}: {
  business: BusinessProfile | null;
  address: string | undefined;
  primary: boolean;
  onDone: (savedTo: "database" | "device") => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<BusinessDraft>(() => draftFrom(business));
  const [showAll, setShowAll] = useState(false);
  const [state, setState] = useState<SaveState>({ kind: "idle" });

  async function save() {
    setShowAll(true);
    if (Object.keys(draftProblems(draft)).length) return;
    setState({ kind: "saving" });
    try {
      const r = await saveBusiness(draftToInput(draft), { address });
      await refreshAll(queryClient);
      onDone(r.savedTo);
    } catch (e) {
      setState({ kind: "error", message: e instanceof Error ? e.message : "Could not save." });
    }
  }

  return (
    <Card title={business ? "Edit your business" : "Register your business"}>
      <p className="-mt-2 mb-4 max-w-[60ch] text-small text-muted">Tell us about your business. Your team sees this name on every payday.</p>
      <BusinessForm draft={draft} onChange={setDraft} showAll={showAll} disabled={state.kind === "saving"} />
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Button variant={primary ? "primary" : "ink"} disabled={state.kind === "saving"} onClick={save}>
          {state.kind === "saving" ? (
            <>
              <Spinner /> Saving…
            </>
          ) : business ? (
            "Save changes"
          ) : (
            "Register business"
          )}
        </Button>
        <Button variant="ghost" disabled={state.kind === "saving"} onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {state.kind === "error" && (
        <p role="alert" className="mt-3 text-small text-danger">
          {state.message}
        </p>
      )}
    </Card>
  );
}

/**
 * The business profile at the top of the payroll page: name, country, website, team size, with Edit
 * (audit PY-8: a Flat Card). Works without the database: the profile is then kept on this device and
 * copied to the account after sign-in (useBusinessProfile in lib/useAccount.ts).
 */
function BusinessHeader({ canAct, editing, setEditing, primary }: { canAct: boolean; editing: boolean; setEditing: (v: boolean) => void; primary: boolean }) {
  const account = useAccountState();
  const session = account.session;
  const business = account.business;
  const [saved, setSaved] = useState<"database" | "device">();

  if (session.loading) return null;

  if (editing)
    return (
      <div id="business-profile" className="scroll-mt-20">
        <EditBusiness
          business={business}
          address={account.address}
          primary={primary}
          onCancel={() => setEditing(false)}
          onDone={(to) => {
            setSaved(to);
            setEditing(false);
          }}
        />
      </div>
    );

  const signInLine =
    session.configured && !session.signedIn ? (
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-caption text-muted">
        <span>{business
            ? "Saved on this device. Sign in to copy it to your account. If your account already has a business profile, that one is kept."
            : "Registered before? Sign in to load your profile."}</span>
        {canAct && (
          <Button size="sm" variant="secondary" disabled={session.busy} onClick={session.signIn}>
            {session.busy ? "Check your wallet…" : "Sign in"}
          </Button>
        )}
        {session.error && (
          <span role="alert" className="w-full text-danger">
            {session.error}
          </span>
        )}
      </div>
    ) : null;

  if (!business)
    return (
      <section id="business-profile" className="scroll-mt-20 rounded-lg border border-line bg-surface p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 max-w-[60ch]">
            <h2 className="text-subhead font-semibold text-ink">Register your business</h2>
            <p className="mt-1 text-small text-muted">A name, country and short description. Your team sees the name instead of a wallet address. No documents needed.</p>
          </div>
          <Button variant={primary ? "primary" : "ink"} disabled={!canAct} onClick={() => setEditing(true)}>
            Register business
          </Button>
        </div>
        {signInLine}
      </section>
    );

  return (
    <section id="business-profile" className="min-w-0 scroll-mt-20 rounded-lg border border-line bg-surface p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-caption font-medium text-muted">Your business</div>
          <h2 className="mt-1 break-words font-display text-title text-ink">{business.name}</h2>
          {business.description && <p className="mt-1 max-w-[60ch] text-small text-ink-soft">{business.description}</p>}
          <BusinessFacts business={business} />
          {!business.country && <p className="mt-2 text-caption text-warn">Add the country where the business is registered.</p>}
        </div>
        <Button size="sm" variant="secondary" disabled={!canAct} onClick={() => setEditing(true)}>
          Edit
        </Button>
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted" aria-live="polite">
        {account.me && (
          <span>
            Your {BRAND.name} ID <span className="ml-1 font-mono text-ink">{account.me.profile.uid}</span>
          </span>
        )}
        {account.businessSource === "device" && !session.configured && <span>Saved on this device (the {BRAND.name} database is not connected on this site yet).</span>}
        {saved && <span className="font-medium text-grow">{saved === "device" ? "Saved on this device." : "Saved."}</span>}
      </div>
      {account.businessSource === "device" && signInLine}
    </section>
  );
}

/** Find a person by their ID, name or wallet address, instead of pasting an address. */
function FindPeople({ onPick, already }: { onPick: (p: Person) => void; already: string[] }) {
  const [q, setQ] = useState("");
  const [people, setPeople] = useState<Person[]>();
  const [hint, setHint] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) {
      // Clearing the results when the query gets too short; the search itself runs in a timer below.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPeople(undefined);
      setHint(undefined);
      return;
    }
    let cancelled = false;
    setBusy(true);
    const timer = setTimeout(async () => {
      try {
        const r = await searchPeople(text);
        if (!cancelled) {
          setPeople(r.people);
          setHint(r.hint);
        }
      } catch (e) {
        if (!cancelled) {
          setPeople([]);
          setHint(e instanceof Error ? e.message : "Search failed.");
        }
      } finally {
        if (!cancelled) setBusy(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [q]);

  const none = people && people.length === 0 && !busy && !hint;
  const status = busy ? "Searching…" : (hint ?? (none ? "Nobody found." : people?.length ? `${people.length} found.` : ""));

  return (
    <div>
      <Field
        label={`Find someone on ${BRAND.name}`}
        placeholder={`${BRAND.name} ID (EZ-7K3F9Q2M), name, or wallet address`}
        value={q}
        spellCheck={false}
        onChange={(e) => setQ(e.target.value)}
        hint={busy ? "Searching…" : hint}
      />
      {/* DA-6: search progress and results are announced. */}
      <p className="sr-only" aria-live="polite">
        {status}
      </p>
      {none && (
        <p className="mt-2 text-small text-muted">
          Nobody found. Ask them to open {BRAND.name}, press Get started and send you their {BRAND.name} ID.
        </p>
      )}
      {people && people.length > 0 && (
        <ul className="mt-2 divide-y divide-line overflow-hidden rounded-md border border-line-strong bg-surface">
          {people.map((person) => {
            const added = already.includes(person.wallet.toLowerCase());
            return (
              <li key={person.wallet} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="truncate text-small font-medium text-ink">{person.username ? `@${person.username}` : "No name chosen"}</div>
                  <div className="font-mono text-caption text-muted">
                    {person.uid} · {shortAddr(person.wallet)}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={added}
                  onClick={() => {
                    onPick(person);
                    setQ("");
                  }}
                >
                  {added ? "On your team" : "Choose"}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export default function EmployerPage() {
  const viewer = useViewer();
  const me = viewer.address;
  const p = usePortfolio(me);
  // One transaction status per card that sends (DESIGN.md 7).
  const fundTx = useTx();
  const payTx = useTx();
  const scheduleTx = useTx();
  const busy = fundTx.state.busy || payTx.state.busy || scheduleTx.state.busy;
  const account = useAccountState();
  const session = account.session;
  const useDatabase = session.configured && session.signedIn;
  const { team, save, update, remove, saved, error: teamLoadError } = useTeam(me, useDatabase);
  const attendance = useAttendance(useDatabase);
  const names = useNames(team.map((m) => m.wallet));
  const [treasuryAmt, setTreasuryAmt] = useState("");
  const [draft, setDraft] = useState<MemberDraft>(EMPTY_MEMBER);
  const [teamError, setTeamError] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ wallet: string; name: string; role: string; salary: string }>();
  const [editError, setEditError] = useState<string>();
  const [removing, setRemoving] = useState<string>();
  const [editingProfile, setEditingProfile] = useState(false);
  const [mode, setMode] = useState<"recurring" | "once">("recurring");
  const [interval, setIntervalValue] = useState<string>();
  const [now, setNow] = useState(0);
  const myRuns = useMyRuns(me);
  const paidRecords = usePrivateRecords(me).filter((r) => r.kind === "paid");
  const business = account.business;
  // The pay rhythm chosen at registration pre-selects the schedule rhythm until the owner picks one here.
  const rhythm = interval ?? String(rhythmSeconds(business?.payRhythm));
  const rhythmWord = intervalLabel(Number(rhythm)).toLowerCase();
  // With the database people are found by search (ID, name or wallet); without it, by wallet address.
  const pasting = !useDatabase || draft.paste;

  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    tick();
    const id = setInterval(tick, 10_000);
    return () => clearInterval(id);
  }, []);

  const payable = team.filter((m) => isAddress(m.wallet) && parseUsdc(m.salary) > 0n);
  const total = payable.reduce((a, m) => a + parseUsdc(m.salary), 0n);
  const employees = payable.map((m) => m.wallet as Address);
  const amounts = payable.map((m) => parseUsdc(m.salary));
  const treasury = parseUsdc(treasuryAmt);
  const committed = p.schedulesIRun.filter((s) => s.active).reduce((a, s) => a + s.total, 0n);
  const days = useLastDays(14);

  async function addMember() {
    setTeamError(undefined);
    const wallet = draft.picked?.wallet ?? draft.wallet.trim();
    if (!wallet) return setTeamError(pasting ? "Paste their wallet address." : "Find the person first, or paste a wallet address instead.");
    if (!isAddress(wallet)) return setTeamError("That is not a valid wallet address.");
    if (!draft.name.trim()) return setTeamError("Enter a name.");
    if (parseUsdc(draft.salary) === 0n) return setTeamError("Enter a salary above zero.");
    setAdding(true);
    try {
      await save({ wallet, name: draft.name, role: draft.role, salary: draft.salary });
      setDraft({ ...EMPTY_MEMBER, paste: draft.paste });
    } catch (e) {
      setTeamError(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setAdding(false);
    }
  }

  async function saveEdit() {
    if (!editing) return;
    setEditError(undefined);
    if (!editing.name.trim()) return setEditError("Enter a name.");
    if (parseUsdc(editing.salary) === 0n) return setEditError("Enter a salary above zero.");
    try {
      await update(editing.wallet, { name: editing.name, role: editing.role, salary: editing.salary });
      setEditing(undefined);
    } catch (e) {
      setEditError(e instanceof Error ? e.message : "Could not save.");
    }
  }

  async function removeMember(m: TeamMember) {
    setTeamError(undefined);
    try {
      await remove(m.wallet);
      setRemoving(undefined);
      if (editing?.wallet === m.wallet) setEditing(undefined);
    } catch (e) {
      setTeamError(e instanceof Error ? e.message : "Could not remove.");
    }
  }

  /** Move cash from the wallet into the treasury, reported by the card that asked (`t`). */
  async function fundWith(t: ReturnType<typeof useTx>, amount: bigint) {
    const calls: Call[] = [
      ...(await t.withApproval(ADDR.cash, ADDR.payroll, amount, `Allow ${BRAND.name} to take the ${CASH.symbol}`)),
      { label: "Fund the treasury", address: ADDR.payroll, abi: payrollAbi, functionName: "deposit", args: [amount] },
    ];
    return t.run(calls, "Treasury funded.");
  }

  async function fundFromField() {
    const ok = await fundWith(fundTx, treasury);
    if (ok) setTreasuryAmt("");
  }

  const withdrawAll = () =>
    fundTx.run(
      [{ label: "Withdraw the treasury", address: ADDR.payroll, abi: payrollAbi, functionName: "withdrawUnallocated", args: [p.employerBalance] }],
      "Treasury returned to your wallet.",
    );

  /** One-off payday through the Payroll contract for these people, paid only from the treasury. */
  async function payMembers(list: { wallet: string; salary: string; name?: string }[], payday = Date.now()) {
    const who = list.map((m) => m.wallet as Address);
    const how = list.map((m) => parseUsdc(m.salary));
    const calls: Call[] = [{ label: "Pay the team now", address: ADDR.payroll, abi: payrollAbi, functionName: "createRun", args: [who, how] }];
    const result = await payTx.run(calls, "Payday created. Your team can claim now.");
    if (result) {
      const hash = typeof result === "string" ? result : undefined;
      for (const m of list)
        addPrivateRecord(me, { at: Date.now(), kind: "paid", who: m.wallet, name: m.name, amount: fmt6(parseUsdc(m.salary)), tx: hash, payday, private: false });
    }
    return result;
  }

  const startSchedule = () =>
    payTx.run(
      [
        {
          label: "Start the recurring payroll",
          address: ADDR.payroll,
          abi: payrollAbi,
          functionName: "createSchedule",
          args: [employees, amounts, Number(rhythm), 0],
        },
      ],
      "Recurring payroll started. The first payday is due today.",
    );

  // Payroll v2 (audit L-04): one call pays exactly one payday, then the schedule moves to its next
  // future date. Missed paydays are skipped, not paid in a burst; back pay is a separate one-off run.
  const runSchedule = (id: bigint, missed: number) =>
    scheduleTx.run(
      [{ label: "Pay the due payday", address: ADDR.payroll, abi: payrollAbi, functionName: "runSchedule", args: [id] }],
      missed > 0
        ? `One payday paid out of your treasury. ${missed} earlier ${missed === 1 ? "payday was" : "paydays were"} skipped; pay any back pay as a one-off run.`
        : "Payday paid out of your treasury.",
    );

  const setActive = (id: bigint, active: boolean) =>
    scheduleTx.run(
      [{ label: active ? "Resume the schedule" : "Pause the schedule", address: ADDR.payroll, abi: payrollAbi, functionName: "setScheduleActive", args: [id, active] }],
      active ? "Schedule resumed." : "Schedule paused.",
    );

  const shortOf = (s: { total: bigint }) => p.employerBalance < s.total;
  const isDue = (s: { active: boolean; nextPayAt: number }) => s.active && now > 0 && s.nextPayAt <= now;
  // Next scheduled payday across active schedules, and how much the treasury lacks for one round of them.
  const activeSchedules = p.schedulesIRun.filter((s) => s.active);
  const nextPayAt = activeSchedules.length ? Math.min(...activeSchedules.map((s) => Number(s.nextPayAt))) : 0;
  const treasuryShortfall = committed > p.employerBalance ? committed - p.employerBalance : 0n;
  const pending = team.filter((m) => m.status !== "accepted").length;
  const checklist = businessChecklist(
    {
      database: session.configured,
      registered: !!business,
      treasury: p.employerBalance,
      teamSize: team.length,
      paydays: myRuns.length + p.schedulesIRun.length,
      perPayday: total > 0n ? fmtUsdc(total) : undefined,
    },
    CASH.symbol,
  );
  const firstDue = p.schedulesIRun.find((s) => isDue(s) && !shortOf(s));
  const primary: Primary = !checklist.complete && checklist.next ? checklist.next : firstDue ? "run-due" : "pay";
  const variantFor = (step: Primary, other: ButtonVariant = "ink"): ButtonVariant => (primary === step ? "primary" : other);

  const go = (id: ChecklistStep["id"]) => {
    if (id === "register") setEditingProfile(true);
    const target = { register: "business-profile", fund: "treasury", team: "team", pay: "pay" }[id];
    // After React renders the opened form.
    requestAnimationFrame(() => {
      const el = document.getElementById(target);
      if (!el) return;
      el.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
      el.querySelector<HTMLElement>("input, select, textarea, button")?.focus({ preventScroll: true });
    });
  };

  const coverForTeam = paydaysCovered(p.employerBalance, total);
  const coverForSchedules = paydaysCovered(p.employerBalance, committed);

  return (
    <>
      <PageHeader title="Payroll" lead="Fund a treasury only you control, add your team, and pay them in one step or on a schedule." />

      {!me && <Notice>Connect a wallet to run payroll.</Notice>}

      {me && <BusinessHeader canAct={viewer.canAct} editing={editingProfile} setEditing={setEditingProfile} primary={primary === "register"} />}

      {me && !checklist.complete && <BusinessChecklist steps={checklist.steps} done={checklist.done} total={checklist.total} next={checklist.next} onGo={go} />}

      {treasuryShortfall > 0n && me && (
        <Notice tone="warn">
          <strong className="font-semibold">Top up your treasury.</strong> Your next scheduled payday is {nextPayAt <= now ? "due now" : until(nextPayAt, now)} and needs{" "}
          {fmtUsdc(committed)} {CASH.symbol}. The treasury holds {fmtUsdc(p.employerBalance)} {CASH.symbol}.{" "}
          <button type="button" className="hit font-semibold underline underline-offset-2" onClick={() => go("fund")}>
            Go to the treasury
          </button>
        </Notice>
      )}

      {/* Treasury */}
      <div id="treasury" className="scroll-mt-20">
        <Card>
          <div className="text-caption font-medium text-muted">
            <LabelTip label="Treasury" tip="Pay, once or on a schedule, is paid only from here. Only this wallet can withdraw unused money, any time." />
          </div>
          <div className="figure mt-1 break-words text-display-2 text-ink">
            <Money value={me ? p.employerBalance : 0n} prefix="" dimCents static /> <span className="text-subhead text-muted">{CASH.symbol}</span>
          </div>
          <p className="mt-1 text-caption text-muted">
            {committed > 0n
              ? `Covers ${coverForSchedules} more ${paydayWord(coverForSchedules)} of your active schedules (${fmtUsdc(committed)} ${CASH.symbol} each).`
              : total > 0n
                ? `Covers ${coverForTeam} ${paydayWord(coverForTeam)} for your team (${fmtUsdc(total)} ${CASH.symbol} each).`
                : "Add your team to see how many paydays it covers."}
          </p>

          {treasuryShortfall > 0n && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md bg-warn-soft px-3.5 py-3">
              <p className="text-small text-warn">
                {fmtUsdc(treasuryShortfall)} {CASH.symbol} short for the next payday.
              </p>
              <Button
                size="sm"
                variant="secondary"
                disabled={!viewer.canAct || busy || treasuryShortfall > p.walletUsdc}
                onClick={() => fundWith(fundTx, treasuryShortfall)}
              >
                Add {fmtUsdc(treasuryShortfall)} {CASH.symbol}
              </Button>
            </div>
          )}

          <div className="mt-6 grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <Field
              label={`Add ${CASH.symbol}`}
              inputMode="decimal"
              placeholder={total > 0n ? fmtUsdc(total).replace(/,/g, "") : "0.00"}
              suffix={CASH.symbol}
              value={treasuryAmt}
              onChange={(e) => setTreasuryAmt(e.target.value)}
              hint={
                <>
                  Wallet{" "}
                  <FillAmount onFill={() => setTreasuryAmt(fmtUsdc(p.walletUsdc).replace(/,/g, ""))} label="Use your whole wallet balance">
                    {fmtUsdc(p.walletUsdc)}
                  </FillAmount>{" "}
                  {CASH.symbol}
                  {total > 0n && (
                    <>
                      {" "}
                      · One payday{" "}
                      <FillAmount onFill={() => setTreasuryAmt(fmtUsdc(total).replace(/,/g, ""))} label="Use the cost of one payday">
                        {fmtUsdc(total)}
                      </FillAmount>
                    </>
                  )}
                </>
              }
            />
          </div>
          {treasury > 0n && (
            <ReviewPanel
              className="mt-4"
              items={[
                { label: "From your wallet", value: `${fmtUsdc(treasury)} ${CASH.symbol}`, tone: treasury > p.walletUsdc ? "danger" : undefined, hint: treasury > p.walletUsdc ? "More than your wallet holds" : undefined },
                { label: "Treasury after", value: `${fmtUsdc(p.employerBalance + treasury)} ${CASH.symbol}`, emphasis: true },
                { label: "Fee", value: "None" },
              ]}
            />
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant={variantFor("fund")} disabled={!viewer.canAct || treasury === 0n || treasury > p.walletUsdc || busy} onClick={fundFromField}>
              Fund treasury
            </Button>
            <Button variant="secondary" disabled={!viewer.canAct || p.employerBalance === 0n || busy} onClick={withdrawAll}>
              Withdraw all
            </Button>
          </div>
          <TxStatus state={fundTx.state} />
          {PRIVATE_PAY_AVAILABLE && (
            <div className="mt-6 border-t border-line pt-6">
              <PrivateBalancePanel address={me} canAct={viewer.canAct && !busy} walletUsdc={p.walletUsdc} />
            </div>
          )}
        </Card>
      </div>

      {/* Team */}
      <div id="team" className="scroll-mt-20">
        <Card flush>
          <div className="flex min-h-13 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3 sm:px-6">
            <h2 className="flex items-center gap-2 text-subhead font-semibold text-ink">
              {saved === "database" ? <LabelTip label="Team" tip="Only you see this list. People you add can be paid now and share check-ins once they accept." /> : "Team"}
              <Badge>{team.length}</Badge>
            </h2>
            {pending > 0 && saved === "database" && <span className="text-caption text-muted">{pending} invited, not accepted yet</span>}
            <div className="ml-auto flex flex-wrap items-center gap-3 text-caption text-muted">
              {saved !== "database" && (
                <span>{session.configured ? "Saved on this device until you sign in." : `Saved on this device (the ${BRAND.name} database is not connected).`}</span>
              )}
              {session.configured && !session.signedIn && viewer.canAct && (
                <Button size="sm" variant="secondary" disabled={session.busy} onClick={session.signIn}>
                  {session.busy ? "Check your wallet…" : "Sign in to save your team"}
                </Button>
              )}
            </div>
          </div>

          {teamLoadError ? (
            <div className="p-4 sm:p-6">
              <Notice tone="danger">{teamLoadError}</Notice>
            </div>
          ) : team.length === 0 ? (
            <div className="p-4 sm:p-6">
              <Empty title="No one on your team yet">
                Ask each person to open {BRAND.name}, choose Business, then &quot;I get paid by a business&quot;, and send you their {BRAND.name} ID. Then add them below.
              </Empty>
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {team.map((m) =>
                editing?.wallet === m.wallet ? (
                  <li key={m.wallet} className="space-y-3 bg-sunken px-4 py-4 sm:px-6">
                    <div className="font-mono text-caption text-muted">{names.idOf(m.wallet) ?? shortAddr(m.wallet)}</div>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <Field label="Name" value={editing.name} maxLength={80} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                      <Field label="Role (optional)" value={editing.role} maxLength={80} onChange={(e) => setEditing({ ...editing, role: e.target.value })} />
                      <Field
                        label={`Salary per payday (${rhythmWord})`}
                        inputMode="decimal"
                        suffix={CASH.symbol}
                        value={editing.salary}
                        onChange={(e) => setEditing({ ...editing, salary: e.target.value })}
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="ink" onClick={saveEdit}>
                        Save
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditing(undefined)}>
                        Cancel
                      </Button>
                    </div>
                    {editError && (
                      <p role="alert" className="text-small text-danger">
                        {editError}
                      </p>
                    )}
                  </li>
                ) : (
                  <li key={m.wallet} className="px-4 py-3 sm:px-6">
                    <div className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-2">
                      <div className="min-w-0 flex-1 basis-56">
                        <div className="flex flex-wrap items-center gap-2 text-small font-medium text-ink">
                          <span className="truncate">{m.name}</span>
                          {names.nameOf(m.wallet) && <span className="font-normal text-muted">@{names.nameOf(m.wallet)}</span>}
                          {m.status ? (
                            <Badge tone={m.status === "accepted" ? "grow" : "neutral"}>{m.status === "accepted" ? "Accepted" : "Invited"}</Badge>
                          ) : (
                            <span className="text-caption font-normal text-muted">This device</span>
                          )}
                        </div>
                        <div className="truncate text-caption text-muted">
                          {m.role ? `${m.role} · ` : ""}
                          <span className="font-mono">{names.idOf(m.wallet) ?? shortAddr(m.wallet)}</span>
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="figure text-small text-ink">
                          {fmtUsdc(parseUsdc(m.salary))} <span className="text-muted">{CASH.symbol}</span>
                        </div>
                        <div className="text-caption text-muted">per payday</div>
                      </div>
                      <div className="flex gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setEditError(undefined);
                            setRemoving(undefined);
                            setEditing({ wallet: m.wallet, name: m.name, role: m.role, salary: m.salary });
                          }}
                          aria-label={`Edit ${m.name}`}
                        >
                          Edit
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setRemoving(m.wallet)} aria-label={`Remove ${m.name}`}>
                          Remove
                        </Button>
                      </div>
                    </div>
                    {removing === m.wallet && (
                      // PY-4: removing asks first, and says what happens to running schedules.
                      <div role="alertdialog" aria-label={`Remove ${m.name}?`} className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md bg-sunken px-3.5 py-3">
                        <p className="max-w-[60ch] text-small text-ink">
                          Remove {m.name} from your team? Schedules already running keep paying them until you pause them.
                        </p>
                        <div className="flex gap-2">
                          <Button size="sm" variant="danger" onClick={() => removeMember(m)} autoFocus>
                            Remove
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setRemoving(undefined)}>
                            Keep
                          </Button>
                        </div>
                      </div>
                    )}
                  </li>
                ),
              )}
            </ul>
          )}

          <div className="space-y-4 border-t border-line p-4 sm:p-6">
            <h3 className="text-small font-semibold text-ink">Add someone</h3>
            {!pasting &&
              (draft.picked ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-sunken px-3.5 py-3">
                  <div className="min-w-0">
                    <div className="truncate text-small font-medium text-ink">{draft.picked.username ? `@${draft.picked.username}` : "No name chosen"}</div>
                    <div className="font-mono text-caption text-muted">
                      {draft.picked.uid} · {shortAddr(draft.picked.wallet)}
                    </div>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => setDraft({ ...draft, picked: undefined })}>
                    Change
                  </Button>
                </div>
              ) : (
                <FindPeople
                  already={team.map((m) => m.wallet.toLowerCase())}
                  onPick={(person) => setDraft((d) => ({ ...d, picked: person, name: d.name || person.username || "" }))}
                />
              ))}
            {pasting && (
              <Field label="Wallet address" placeholder="0x…" spellCheck={false} value={draft.wallet} onChange={(e) => setDraft({ ...draft, wallet: e.target.value })} />
            )}
            {useDatabase && (
              <button
                type="button"
                className="hit text-caption font-semibold text-brand-ink underline underline-offset-2"
                onClick={() => setDraft({ ...draft, paste: !draft.paste, picked: undefined, wallet: "" })}
              >
                {draft.paste ? `Find them on ${BRAND.name} instead` : "Paste a wallet address instead"}
              </button>
            )}
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Name" placeholder="Maya K." maxLength={80} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              <Field label="Role (optional)" placeholder="Designer" maxLength={80} value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value })} />
              <Field
                label={`Salary per payday (${rhythmWord})`}
                inputMode="decimal"
                placeholder="0.00"
                suffix={CASH.symbol}
                value={draft.salary}
                onChange={(e) => setDraft({ ...draft, salary: e.target.value })}
              />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant={variantFor("team", "secondary")} disabled={!me || adding} onClick={addMember}>
                {adding ? "Adding…" : "Add to team"}
              </Button>
              <p className="max-w-[60ch] text-caption text-muted">
                {useDatabase ? "They get an invitation to accept. " : ""}Adding someone sends no money. A running schedule keeps the team it started with: after
                changing the list, start a new schedule (and pause the old one).
              </p>
            </div>
            {/* DA-6: errors are announced. */}
            <p role="alert" className={cx("text-small text-danger", !teamError && "sr-only")}>
              {teamError ?? ""}
            </p>
          </div>
        </Card>
      </div>

      {/* Pay */}
      <div id="pay" className="scroll-mt-20">
        <Card title="Pay your team">
          <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
            <Segmented
              label="How"
              value={mode}
              onChange={setMode}
              options={[
                { value: "recurring", label: "On a schedule" },
                { value: "once", label: "Once, now" },
              ]}
            />
            {mode === "recurring" && <Select label="How often" value={rhythm} onChange={setIntervalValue} options={INTERVALS} />}
          </div>
          {mode === "recurring" ? (
            <div className="mt-4 space-y-4">
              <ReviewPanel
                items={[
                  { label: "People paid", value: payable.length === 0 ? "Add your team first" : String(payable.length) },
                  { label: "Each payday costs", value: `${fmtUsdc(total)} ${CASH.symbol}`, emphasis: true },
                  { label: "First payday", value: `Today, then ${everyPhrase(Number(rhythm))}`, hint: "Due as soon as the schedule starts" },
                  {
                    label: "Your treasury covers",
                    value: total > 0n ? `${coverForTeam} ${paydayWord(coverForTeam)}` : "Add your team first",
                    tone: total > 0n && coverForTeam === 0n ? "warn" : undefined,
                  },
                  { label: "Fee", value: "None", hint: "Paying salaries is free" },
                ]}
              />
              {total > 0n && total < 1_000_000n && (
                <p className="text-caption font-medium text-warn">Paydays under 1 {CASH.symbol} in total are not paid automatically. You can still press Pay now.</p>
              )}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Button size="lg" variant={variantFor("pay")} disabled={!viewer.canAct || payable.length === 0 || busy} onClick={startSchedule}>
                  Start paying {everyPhrase(Number(rhythm))}
                </Button>
                <span className="inline-flex items-center gap-1 text-caption text-muted">
                  {payable.length === 0 ? "Add your team first." : "Paid automatically, weekdays 16:00 UTC."}
                  <InfoTip label="Automatic paydays">
                    Our keeper pays each due payday once the treasury covers it. You can also press Pay now. Your team then claims their pay.
                  </InfoTip>
                </span>
              </div>
            </div>
          ) : (
            <div className="mt-4">
              <PayNow
                team={payable.map((m) => ({ wallet: m.wallet, name: m.name, salary: m.salary }))}
                address={me}
                canAct={viewer.canAct && !busy}
                treasury={p.employerBalance}
                onPayNormally={payMembers}
                onFundTreasury={(amount) => fundWith(payTx, amount)}
                primary={primary === "pay"}
              />
            </div>
          )}
          <TxStatus state={payTx.state} />
        </Card>
      </div>

      {/* Schedules */}
      {p.schedulesIRun.length > 0 && (
        <Card title="Your schedules">
          <ul className="divide-y divide-line">
            {p.schedulesIRun.map((s) => {
              const due = isDue(s);
              // Slots that passed before the latest one: Pay now pays one payday and skips these.
              const missed = due && s.interval > 0 ? Math.floor((now - s.nextPayAt) / s.interval) : 0;
              const funded = !shortOf(s);
              return (
                <li key={s.id.toString()} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-small font-medium text-ink">
                      {intervalLabel(s.interval)} · {s.employees.length} {s.employees.length === 1 ? "person" : "people"} ·{" "}
                      <span className="figure">
                        {fmtUsdc(s.total)} {CASH.symbol}
                      </span>
                      {!s.active && <Badge>Paused</Badge>}
                    </div>
                    {s.active && (
                      <div className={cx("mt-0.5 text-caption", due && !funded ? "text-danger" : "text-muted")}>
                        {due
                          ? funded
                            ? missed > 0
                              ? `A payday is due now. ${missed} earlier ${missed === 1 ? "payday was" : "paydays were"} missed: Pay now pays one and moves to the next date. Pay back pay as a one-off run.`
                              : "A payday is due now."
                            : "A payday is due, but the treasury is short. Top up to pay it."
                          : `Next payday ${until(s.nextPayAt, now)}`}
                      </div>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant={primary === "run-due" && firstDue?.id === s.id ? "primary" : "secondary"}
                      disabled={!viewer.canAct || !due || !funded || busy}
                      onClick={() => runSchedule(s.id, missed)}
                    >
                      Pay now
                    </Button>
                    <Button size="sm" variant="secondary" disabled={!viewer.canAct || busy} onClick={() => setActive(s.id, !s.active)}>
                      {s.active ? "Pause" : "Resume"}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
          <TxStatus state={scheduleTx.state} />
        </Card>
      )}

      {/* Attendance: collapsed, and only where it can show something (PY-2). */}
      {useDatabase && team.length > 0 && (
        <Card>
          <details className="group">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 sm:min-h-9">
              <span className="text-subhead font-semibold text-ink">Attendance, last 14 days</span>
              <span className="flex items-center gap-2 text-caption text-muted">
                A record only. It does not change pay.
                <span aria-hidden className="transition-transform group-open:rotate-180 motion-reduce:transition-none">
                  ▾
                </span>
              </span>
            </summary>
            <div className="mt-4 space-y-3">
              {pending > 0 && (
                <p className="text-caption text-muted">
                  {pending} invited {pending === 1 ? "person has" : "people have"} not accepted yet, so their check-ins are not shown.
                </p>
              )}
              {team
                .filter((m) => m.status === "accepted")
                .map((m) => {
                  const checked = attendance.data?.team[m.wallet.toLowerCase()] ?? [];
                  return (
                    <div key={m.wallet} className="grid items-center gap-2 sm:grid-cols-[10rem_1fr_3rem] sm:gap-3">
                      <div className="truncate text-small font-medium text-ink">{m.name}</div>
                      <div className="flex gap-1" role="img" aria-label={`${m.name}: ${checked.length} of 14 days`}>
                        {days.map((d) => (
                          <span key={d} className={cx("h-6 flex-1 rounded-xs", checked.includes(d) ? "bg-grow" : "bg-sunken")} />
                        ))}
                      </div>
                      <div className="text-right text-caption tabular-nums text-muted">{checked.length}/14</div>
                    </div>
                  );
                })}
            </div>
          </details>
        </Card>
      )}

      {/* History: one-off paydays on chain and the paydays paid from this browser, hidden while empty (PY-2). */}
      {me && (myRuns.length > 0 || paidRecords.length > 0) && (
        <Card title="History" tip="Pay unclaimed for 180 days can be taken back into the treasury.">
          <div className="space-y-6">
            {myRuns.length > 0 && (
              <div>
                {myRuns.map(({ id, run }) => (
                  <Row key={id.toString()} label={`Payday #${id} · ${new Date(Number(run![1]) * 1000).toLocaleString()}`}>
                    {fmtUsdc(run![3])} of {fmtUsdc(run![2])} {CASH.symbol} claimed
                  </Row>
                ))}
              </div>
            )}
            <PaydayLog address={me} bare />
          </div>
        </Card>
      )}

      {me && !PRIVATE_PAY_AVAILABLE && <PrivatePaySoon />}
    </>
  );
}
