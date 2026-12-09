"use client";

import { PaydayLog, PayNow, PrivateBalancePanel, PrivatePayRisks, PrivatePaySoon, type NormalPayHooks } from "@/components/private-payday";
import { PRIVATE_PAY_AVAILABLE, usePrivateRecords } from "@/lib/confidential";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { refreshAll } from "@/lib/refresh";
import { getAbiItem, isAddress, type ContractFunctionParameters } from "viem";
import { usePublicClient, useReadContracts } from "wagmi";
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
  KpiTile,
  PageHeader,
  ReviewPanel,
  Segmented,
  Select,
  Spinner,
  TxStatus,
  cx,
  type ButtonVariant,
} from "@/components/ui";
import { BusinessFacts, BusinessForm } from "@/components/business/business-form";
import { BusinessChecklist } from "@/components/business/checklist";
import { NETWORK_NAME } from "@/lib/network";
import { SignedOutNotice } from "@/components/wallet/signed-out-notice";
import { PortfolioReadNotice } from "@/components/portfolio-read-notice";
import { businessChecklist, draftFrom, draftProblems, draftToInput, rhythmSeconds, type BusinessDraft, type ChecklistStep, type SaveState } from "@/lib/business";
import { payrollAbi } from "@/lib/abis";
import { ADDR, CASH, MIN_SCHEDULE_INTERVAL, ZERO, type Address } from "@/lib/contracts";
import { findLogs } from "@/lib/chain-logs";
import { fmtUsdc, intervalLabel, shortAddr, until, usdcInput } from "@/lib/format";
import { readMoney } from "@/lib/money-input";
import { SCHEDULE_TIMING_NOTE, WEEKDAY_NOTE, everyPhrase as everyPhraseOf, sameTeam, scheduleName, scheduleProblem } from "@/lib/payroll-checks";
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
import { SegmentedMeter } from "@/components/charts/segmented-meter";

/** A team member being typed. With the database, `picked` is the person chosen from search. */
type MemberDraft = { wallet: string; name: string; role: string; salary: string; picked?: Person; paste: boolean };
const EMPTY_MEMBER: MemberDraft = { wallet: "", name: "", role: "", salary: "", paste: false };

/** A salary field as units: 0n for empty or wrong text (never negative, never NaN), so no maths below can throw. */
const salaryUnits = (text: string) => readMoney(text).value;

const INTERVALS = [
  ...(MIN_SCHEDULE_INTERVAL <= 60 ? [{ value: "60", label: "Every minute (local fork)" }] : []),
  // The keeper pays on weekdays only and a missed slot is skipped, so the label says weekdays (audit P-07).
  { value: "86400", label: "Weekdays (weekend paydays are skipped)" },
  { value: "604800", label: "Weekly" },
  { value: "1209600", label: "Every 2 weeks" },
  { value: "2592000", label: "Monthly (30 days)" },
];

/** The one primary button on the page (DIRECTION-V3 6.1): the next checklist step, then a due payday, then paying. */
type Primary = ChecklistStep["id"] | "run-due";

/** The 16px quiet line icon at the top of a KPI tile. */
function TileGlyph({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

/** Whole paydays a balance covers (rounded down, audit PY-5). */
const paydaysCovered = (balance: bigint, perPayday: bigint) => (perPayday > 0n ? balance / perPayday : 0n);
const paydayWord = (n: bigint) => (n === 1n ? "payday" : "paydays");

/** "every weekday", "every week", "every 30 days": how often a schedule pays, for sentences. */
const everyPhrase = (seconds: number) => everyPhraseOf(seconds, intervalLabel);

const RUN_CREATED = getAbiItem({ abi: payrollAbi, name: "RunCreated" });

/**
 * Every payday this employer created, newest first (audit P-08). The runs are found by their RunCreated logs,
 * filtered by the indexed employer, so other businesses' runs never push this list out. If the log search is
 * refused by the node, it falls back to the latest 20 runs on the contract and says the list is partial.
 */
function useMyRuns(employer?: string) {
  const client = usePublicClient();
  const count = useReadContracts({
    contracts: [{ address: ADDR.payroll, abi: payrollAbi, functionName: "runCount" }],
    query: { refetchInterval: 10_000 },
  });
  const total = Number((count.data?.[0]?.result as bigint | undefined) ?? 0n);
  const logs = useQuery({
    queryKey: ["employer-runs", employer?.toLowerCase(), total],
    enabled: !!client && !!employer && ADDR.payroll !== ZERO && total > 0,
    staleTime: 30_000,
    placeholderData: (previous) => previous,
    // Bounded block windows from the deployment block, cached (lib/chain-logs.ts): the public RPC refuses "earliest".
    queryFn: async () => {
      const r = await findLogs(client!, { address: ADDR.payroll, event: RUN_CREATED, args: { employer }, key: `runs:${employer!.toLowerCase()}` });
      return { ids: r.logs.map((l) => l.args.runId).filter((id): id is bigint => typeof id === "bigint"), complete: r.complete };
    },
  });
  // If the search stopped early, the latest 20 runs on the contract are added so the newest paydays are never missing.
  const partial = logs.data !== undefined && !logs.data.complete;
  const recent = Array.from({ length: Math.min(total, 20) }, (_, i) => BigInt(total - i));
  const ids = [...new Set([...(logs.data?.ids ?? []), ...(partial ? recent : [])].map(String))]
    .map(BigInt)
    .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
    .slice(0, 50);
  const runs = useReadContracts({
    contracts: ids.map((id) => ({ address: ADDR.payroll, abi: payrollAbi, functionName: "runs", args: [id] })) as unknown as readonly ContractFunctionParameters[],
    query: { enabled: ids.length > 0, refetchInterval: 10_000 },
  });
  const list = ids
    .map((id, i) => ({ id, run: runs.data?.[i]?.result as readonly [string, bigint, bigint, bigint] | undefined }))
    .filter((x) => x.run && employer && x.run[0].toLowerCase() === employer.toLowerCase());
  return { runs: list, partial };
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
        <Button variant={primary ? "primary" : "secondary"} disabled={state.kind === "saving"} onClick={save}>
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
      <div id="business-profile" className="scroll-mt-28">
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
      <section id="business-profile" className="scroll-mt-28 rounded-lg border border-line bg-surface p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 max-w-[60ch]">
            <h2 className="text-subhead font-semibold text-ink">Register your business</h2>
            <p className="mt-1 text-small text-muted">Your team sees your business name instead of a wallet address.</p>
          </div>
          <Button variant={primary ? "primary" : "secondary"} disabled={!canAct} onClick={() => setEditing(true)}>
            Register business
          </Button>
        </div>
        {signInLine}
      </section>
    );

  return (
    <section id="business-profile" className="min-w-0 scroll-mt-28 rounded-lg border border-line bg-surface p-4 sm:p-6">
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
        {account.businessSource === "device" && !session.configured && <span>Saved on this device.</span>}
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
  const ready = p.ready;
  const publicClient = usePublicClient();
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
  const { runs: myRuns, partial: runsPartial } = useMyRuns(me);
  /** "Withdraw all" asks first when schedules are running (they would miss their paydays), and reports a failed read. */
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const [withdrawNote, setWithdrawNote] = useState<string>();
  // A payment that failed on chain is not a payday.
  const paidRecords = usePrivateRecords(me).filter((r) => r.kind === "paid" && r.status !== "failed");
  const business = account.business;
  // The pay rhythm chosen at registration pre-selects the schedule rhythm until the owner picks one here.
  const rhythm = interval ?? String(rhythmSeconds(business?.payRhythm));
  const rhythmWord = scheduleName(Number(rhythm), intervalLabel).toLowerCase();
  // With the database people are found by search (ID, name or wallet); without it, by wallet address.
  const pasting = !useDatabase || draft.paste;

  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    tick();
    const id = setInterval(tick, 10_000);
    return () => clearInterval(id);
  }, []);

  const payable = team.filter((m) => isAddress(m.wallet) && salaryUnits(m.salary) > 0n);
  const total = payable.reduce((a, m) => a + salaryUnits(m.salary), 0n);
  const employees = payable.map((m) => m.wallet as Address);
  const amounts = payable.map((m) => salaryUnits(m.salary));
  const treasuryIn = readMoney(treasuryAmt);
  const treasury = treasuryIn.value;
  const treasuryOver = ready && treasury > p.walletUsdc;
  const problem = scheduleProblem(payable.length, total);
  const committed = p.schedulesIRun.filter((s) => s.active).reduce((a, s) => a + s.total, 0n);
  const days = useLastDays(14);

  async function addMember() {
    setTeamError(undefined);
    const wallet = draft.picked?.wallet ?? draft.wallet.trim();
    if (!wallet) return setTeamError(pasting ? "Paste their wallet address." : "Find the person first, or paste a wallet address instead.");
    if (!isAddress(wallet)) return setTeamError("That is not a valid wallet address.");
    if (!draft.name.trim()) return setTeamError("Enter a name.");
    const salary = readMoney(draft.salary);
    if (salary.error) return setTeamError(salary.error);
    if (salary.value === 0n) return setTeamError("Enter a salary above zero.");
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
    const salary = readMoney(editing.salary);
    if (salary.error) return setEditError(salary.error);
    if (salary.value === 0n) return setEditError("Enter a salary above zero.");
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
    // Never a deposit of nothing, a negative or more than the wallet holds, and never before the balances are read.
    if (!ready || amount <= 0n || amount > p.walletUsdc) return false;
    const calls: Call[] = [
      ...(await t.withApproval(ADDR.cash, ADDR.payroll, amount, `Allow ${BRAND.name} to take the ${CASH.symbol}`)),
      { label: "Fund the treasury", address: ADDR.payroll, abi: payrollAbi, functionName: "deposit", args: [amount] },
    ];
    return t.run(calls, "Treasury funded.");
  }

  async function fundFromField() {
    if (treasuryIn.error) return;
    const ok = await fundWith(fundTx, treasury);
    if (ok) setTreasuryAmt("");
  }

  /**
   * Takes the whole treasury back. The balance is read again right before sending, so a payday the keeper paid in
   * between never makes the call revert (audit P-09). With schedules running, it asks first (see the card).
   */
  async function withdrawAll() {
    setWithdrawNote(undefined);
    setConfirmWithdraw(false);
    let balance: bigint;
    try {
      balance = (await publicClient!.readContract({ address: ADDR.payroll, abi: payrollAbi, functionName: "employerBalance", args: [me as Address] })) as bigint;
    } catch {
      setWithdrawNote("Could not read your treasury balance. Try again in a moment.");
      return;
    }
    if (balance === 0n) {
      setWithdrawNote("The treasury is empty now, so there is nothing to withdraw.");
      return;
    }
    await fundTx.run(
      [{ label: "Withdraw the treasury", address: ADDR.payroll, abi: payrollAbi, functionName: "withdrawUnallocated", args: [balance] }],
      "Treasury returned to your wallet.",
    );
  }

  /**
   * One-off payday through the Payroll contract for these people, paid only from the treasury. PayNow
   * (components/private-payday.tsx) passes the hooks that keep its payday record and the payday log.
   */
  async function payMembers(list: { wallet: string; salary: string; name?: string }[], hooks: NormalPayHooks) {
    const who = list.map((m) => m.wallet as Address);
    const how = list.map((m) => salaryUnits(m.salary));
    const calls: Call[] = [{ label: "Pay the team now", address: ADDR.payroll, abi: payrollAbi, functionName: "createRun", args: [who, how] }];
    return payTx.run(calls, "Payday created. Your team can claim now.", hooks);
  }

  // A schedule that already pays these same people the same amounts: a second one would pay everyone twice (audit P-10).
  const duplicateRunning = p.schedulesIRun.filter((x) => x.active && sameTeam(x, { employees, amounts }));

  function startSchedule() {
    if (problem || !ready) return;
    return payTx.run(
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
  }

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
      // A partial history can miss runs: paydays paid from this browser then count too, so a first payday is never asked for twice.
      paydays: myRuns.length + p.schedulesIRun.length + (runsPartial ? paidRecords.length : 0),
      perPayday: total > 0n ? fmtUsdc(total) : undefined,
    },
    CASH.symbol,
  );
  const firstDue = p.schedulesIRun.find((s) => isDue(s) && !shortOf(s));
  const primary: Primary = !checklist.complete && checklist.next ? checklist.next : firstDue ? "run-due" : "pay";
  const variantFor = (step: Primary, other: ButtonVariant = "secondary"): ButtonVariant => (primary === step ? "primary" : other);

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
  // Coverage meter (DIRECTION-V3 6.7.6): one segment per payday up to 12, warn at 1, danger at 0.
  const perPayday = committed > 0n ? committed : total;
  const covered = committed > 0n ? coverForSchedules : coverForTeam;
  const coverText =
    committed > 0n
      ? `Covers ${coverForSchedules} more ${paydayWord(coverForSchedules)} of your active schedules (${fmtUsdc(committed)} ${CASH.symbol} each).`
      : total > 0n
        ? `Covers ${coverForTeam} ${paydayWord(coverForTeam)} for your team (${fmtUsdc(total)} ${CASH.symbol} each).`
        : "Add your team to see how many paydays it covers.";
  const nextPeople = new Set(activeSchedules.filter((s) => Number(s.nextPayAt) === nextPayAt).flatMap((s) => s.employees.map((e) => e.toLowerCase()))).size;
  const nextAmount = activeSchedules.filter((s) => Number(s.nextPayAt) === nextPayAt).reduce((a, s) => a + s.total, 0n);

  return (
    <>
      <PageHeader title="Payroll" lead="Fund a treasury, add your team and pay them, once or on a schedule." />

      <SignedOutNotice>Connect a wallet to run payroll.</SignedOutNotice>
      <PortfolioReadNotice p={p} networkName={NETWORK_NAME} />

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

      {/* KPI row (DIRECTION-V3 6.7.6): treasury with its coverage meter, the next payday, the team. */}
      {me && (
        <section aria-label="Payroll summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiTile
            className="sm:col-span-2"
            material="vault"
            label="Treasury"
            tip="Pay, once or on a schedule, is paid only from here. Only this wallet can withdraw unused money, any time."
            icon={<TileGlyph d="M4 8h16v11H4zM9 8V5h6v3M4 13h16" />}
            value={
              <>
                <Money value={p.employerBalance} prefix="" dimCents static /> <span className="text-subhead text-muted">{CASH.symbol}</span>
              </>
            }
            sub={
              <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
                {perPayday > 0n && (
                  <SegmentedMeter
                    value={Number(covered > 12n ? 12n : covered)}
                    max={12}
                    segments={12}
                    tone={covered === 0n ? "danger" : covered === 1n ? "warn" : "data"}
                    label={`Covers ${covered} ${paydayWord(covered)}`}
                  />
                )}
                <span className={covered === 0n && perPayday > 0n ? "text-danger" : covered === 1n ? "text-warn" : ""}>{coverText}</span>
              </span>
            }
          />
          <KpiTile
            label="Next payday"
            tip="The next date one of your active schedules pays out, and what it pays."
            icon={<TileGlyph d="M5 5.5h14v14H5zM5 9.5h14M9 3.5v4M15 3.5v4" />}
            value={nextPayAt > 0 ? (now > 0 ? (nextPayAt <= now ? "Due now" : until(nextPayAt, now)) : "…") : "-"}
            sub={nextPayAt > 0 ? `${fmtUsdc(nextAmount)} ${CASH.symbol} to ${nextPeople} ${nextPeople === 1 ? "person" : "people"}` : "No schedule running"}
          />
          <KpiTile
            label="Team"
            tip="People you can pay. Invited people can be paid now; check-ins show once they accept."
            icon={<TileGlyph d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c.8-3.2 3-5 6-5s5.2 1.8 6 5M16 4.5a3.5 3.5 0 0 1 0 6.5M18 15c1.6.6 2.6 2.2 3 5" />}
            value={team.length}
            sub={total > 0n ? `${fmtUsdc(total)} ${CASH.symbol} per payday${pending > 0 ? `, ${pending} invited` : ""}` : "Add people to pay them"}
          />
        </section>
      )}

      {/* Treasury */}
      <div id="treasury" className="scroll-mt-28">
        <Card title="Fund the treasury" tip="Pay, once or on a schedule, is paid only from here. Only this wallet can withdraw unused money, any time.">
          {/* The balance and what it covers live in the Treasury tile above, so they are not repeated here. */}

          {treasuryShortfall > 0n && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md bg-warn-soft px-3.5 py-3">
              <p className="text-small text-warn">
                {fmtUsdc(treasuryShortfall)} {CASH.symbol} short for the next payday.
              </p>
              <Button
                size="sm"
                variant="secondary"
                disabled={!viewer.canAct || !ready || busy || treasuryShortfall > p.walletUsdc}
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
              aria-invalid={!!treasuryIn.error || treasuryOver || undefined}
              hint={
                treasuryIn.error ? (
                  <span role="alert" className="font-medium text-danger">
                    {treasuryIn.error}
                  </span>
                ) : (
                <>
                  Wallet{" "}
                  <FillAmount onFill={() => setTreasuryAmt(usdcInput(p.walletUsdc))} label="Use your whole wallet balance">
                    {ready ? fmtUsdc(p.walletUsdc) : "…"}
                  </FillAmount>{" "}
                  {CASH.symbol}
                  {total > 0n && (
                    <>
                      {" "}
                      · One payday{" "}
                      <FillAmount onFill={() => setTreasuryAmt(usdcInput(total))} label="Use the cost of one payday">
                        {fmtUsdc(total)}
                      </FillAmount>
                    </>
                  )}
                </>
                )
              }
            />
          </div>
          {treasury > 0n && (
            <ReviewPanel
              className="mt-4"
              items={[
                { label: "From your wallet", value: `${fmtUsdc(treasury)} ${CASH.symbol}`, tone: treasuryOver ? "danger" : undefined, hint: treasuryOver ? "More than your wallet holds" : undefined },
                { label: "Treasury after", value: `${fmtUsdc(p.employerBalance + treasury)} ${CASH.symbol}`, emphasis: true },
                { label: "Fee", value: "None" },
              ]}
            />
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              variant={variantFor("fund")}
              disabled={!viewer.canAct || !ready || !!treasuryIn.error || treasury === 0n || treasuryOver || busy}
              onClick={fundFromField}
            >
              {me && viewer.canAct && !ready ? "Loading your balances…" : treasuryIn.error ? "Fix the amount" : "Fund treasury"}
            </Button>
            <Button
              variant="secondary"
              disabled={!viewer.canAct || !ready || p.employerBalance === 0n || busy}
              onClick={() => (activeSchedules.length > 0 ? setConfirmWithdraw(true) : withdrawAll())}
            >
              Withdraw all
            </Button>
          </div>
          {confirmWithdraw && (
            <div role="alertdialog" aria-label="Withdraw the whole treasury?" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md bg-sunken px-3.5 py-3">
              <p className="max-w-[60ch] text-small text-ink">
                You have {activeSchedules.length} {activeSchedules.length === 1 ? "schedule" : "schedules"} running. With an empty treasury their next paydays are
                skipped, not paid later. Withdraw the whole treasury anyway?
              </p>
              <div className="flex gap-2">
                <Button size="sm" variant="danger" onClick={withdrawAll} autoFocus>
                  Withdraw all
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmWithdraw(false)}>
                  Keep it
                </Button>
              </div>
            </div>
          )}
          {withdrawNote && (
            <p role="alert" className="mt-3 text-small text-danger">
              {withdrawNote}
            </p>
          )}
          <TxStatus state={fundTx.state} />
          {PRIVATE_PAY_AVAILABLE && (
            <div className="mt-6 space-y-4 border-t border-line pt-6">
              <PrivatePayRisks role="employer" />
              <PrivateBalancePanel address={me} canAct={viewer.canAct && !busy} walletUsdc={p.walletUsdc} />
            </div>
          )}
        </Card>
      </div>

      {/* Team */}
      <div id="team" className="scroll-mt-28">
        <Card flush>
          <div className="flex min-h-13 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3 sm:px-6">
            <h2 className="flex items-center gap-2 text-subhead font-semibold text-ink">
              {saved === "database" ? <LabelTip label="Team" tip="Only you see this list. People you add can be paid now and share check-ins once they accept." /> : "Team"}
              <Badge>{team.length}</Badge>
            </h2>
            {pending > 0 && saved === "database" && <span className="text-caption text-muted">{pending} invited, not accepted yet</span>}
            <div className="ml-auto flex flex-wrap items-center gap-3 text-caption text-muted">
              {saved !== "database" && (
                <span>{session.configured ? "Saved on this device until you sign in." : "Saved on this device."}</span>
              )}
              {session.configured && !session.signedIn && viewer.canAct && (
                <Button size="sm" variant="secondary" disabled={session.busy} onClick={session.signIn}>
                  {session.busy ? "Check your wallet…" : "Sign in to save your team"}
                </Button>
              )}
            </div>
          </div>

          {teamLoadError && team.length === 0 ? (
            <div className="p-4 sm:p-6">
              <Notice tone="danger">{teamLoadError}</Notice>
            </div>
          ) : team.length === 0 ? (
            <div className="p-4 sm:p-6">
              <Empty title="No one on your team yet">
                <LabelTip
                  label="Add people below."
                  tip={`Ask each person to open ${BRAND.name}, choose Business, then "I get paid by a business", and send you their ${BRAND.name} ID.`}
                />
              </Empty>
            </div>
          ) : (
            <>
            {/* People saved on this device only keep showing, with the reason; the list is never hidden by an error. */}
            {teamLoadError && (
              <div className="px-4 pt-4 sm:px-6">
                <Notice tone="warn">{teamLoadError}</Notice>
              </div>
            )}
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
                        aria-invalid={!!readMoney(editing.salary).error || undefined}
                        hint={readMoney(editing.salary).error ? <span className="font-medium text-danger">{readMoney(editing.salary).error}</span> : undefined}
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="secondary" onClick={saveEdit}>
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
                          {(m as TeamMember).notSaved && (
                            <Badge tone="warn">Not saved to your account</Badge>
                          )}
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
                        {(m as TeamMember).notSaved && <div className="text-caption text-warn">{teamLoadError ?? "Saved on this device only. It could not be added to your account."}</div>}
                      </div>
                      <div className="text-right">
                        <div className="figure text-small text-ink">
                          {fmtUsdc(salaryUnits(m.salary))} <span className="text-muted">{CASH.symbol}</span>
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
            </>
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
                aria-invalid={!!readMoney(draft.salary).error || undefined}
                hint={readMoney(draft.salary).error ? <span className="font-medium text-danger">{readMoney(draft.salary).error}</span> : undefined}
              />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant={variantFor("team", "secondary")} disabled={!me || adding} onClick={addMember}>
                {adding ? "Adding…" : "Add to team"}
              </Button>
              <p className="max-w-[60ch] text-caption text-muted">
                <LabelTip
                  label="Adding someone sends no money."
                  tip={`${useDatabase ? "They get an invitation to accept. " : ""}A running schedule keeps the team it started with: after changing the list, start a new schedule (and pause the old one).`}
                />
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
      <div id="pay" className="scroll-mt-28">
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
                  ...(Number(rhythm) === 86_400 ? [{ label: "Weekends", value: "Skipped", hint: "The keeper pays on weekdays. A weekend payday is not paid later." }] : []),
                  {
                    label: "Your treasury covers",
                    value: total > 0n ? `${coverForTeam} ${paydayWord(coverForTeam)}` : "Add your team first",
                    tone: total > 0n && coverForTeam === 0n ? "warn" : undefined,
                  },
                  { label: "Fee", value: "None" },
                ]}
              />
              {total > 0n && total < 1_000_000n && (
                <p className="text-caption font-medium text-warn">Paydays under 1 {CASH.symbol} in total are not paid automatically. You can still press Pay now.</p>
              )}
              {duplicateRunning.length > 0 && (
                <Notice tone="warn">
                  You already have {duplicateRunning.length === 1 ? "a schedule" : `${duplicateRunning.length} schedules`} running that pays these same people the same amounts. Starting another pays
                  everyone twice on each payday. Pause the old one first, or change the team.
                </Notice>
              )}
              {problem && payable.length > 0 && (
                <p role="alert" className="text-caption font-medium text-danger">
                  {problem}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Button size="lg" variant={variantFor("pay")} disabled={!viewer.canAct || !ready || !!problem || busy} onClick={startSchedule}>
                  {duplicateRunning.length > 0 ? "Start another schedule anyway" : `Start paying ${everyPhrase(Number(rhythm))}`}
                </Button>
                <span className="inline-flex items-center gap-1 text-caption text-muted">
                  {payable.length === 0 ? "Add your team first." : Number(rhythm) === 86_400 ? WEEKDAY_NOTE : SCHEDULE_TIMING_NOTE}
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
                      {scheduleName(s.interval, intervalLabel)} · {s.employees.length} {s.employees.length === 1 ? "person" : "people"} ·{" "}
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
        <Card title="History" tip="Pay nobody claimed for 180 days can be taken back by this wallet from the Payroll contract. A button for it is not in the app yet.">
          <div className="space-y-6">
            {runsPartial && myRuns.length > 0 && (
              <p className="text-caption text-muted">The network would not search the whole history, so older paydays may be missing here. The newest are shown.</p>
            )}
            {myRuns.length > 0 && (
              <div className="-mx-4 overflow-x-auto sm:-mx-5">
                <table className="dtable">
                  <thead>
                    <tr>
                      <th scope="col">Payday</th>
                      <th scope="col">Date</th>
                      <th scope="col" className="r">
                        Claimed
                      </th>
                      <th scope="col" className="r">
                        Paid out
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {myRuns.map(({ id, run }) => (
                      <tr key={id.toString()}>
                        <td className="font-medium text-ink">#{id.toString()}</td>
                        <td className="text-muted">{new Date(Number(run![1]) * 1000).toLocaleString()}</td>
                        <td className="r">
                          <span className="figure text-ink">{fmtUsdc(run![3])}</span>
                        </td>
                        <td className="r">
                          <span className="figure text-ink">
                            {fmtUsdc(run![2])} {CASH.symbol}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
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
