"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useBalance, usePublicClient } from "wagmi";
import { Badge, Button, Card, Field, FillAmount, InfoTip, LabelTip, Notice, Row, Spinner } from "@/components/ui";
import {
  PRIVATE_PAY_AVAILABLE,
  addPrivateRecord,
  fmt6,
  fmtFairblockFee,
  isCents,
  readyToReceive,
  recordPaidWithoutHash,
  recordsCsv,
  replaceRecordTx,
  setRecordStatus,
  toCents,
  useFairblockFees,
  useLastPrivateStepAt,
  usePrivatePay,
  usePrivateRecords,
  type PrivateRecord,
  type PrivateStatus,
} from "@/lib/confidential";
import {
  alreadyPaid,
  clearAsked,
  decideMode,
  hashUnknown,
  isWalletRejection,
  itemOf,
  loadOrStartPayday,
  loadPayday,
  markAsking,
  markOutcome,
  markSent,
  paydayComplete,
  paydayStoreKey,
  resolveAsked,
  savePayday,
  storageWorks,
  unknownPayments,
  type Payday,
} from "@/lib/payday";
import { transferFeesFor, withdrawShareFee } from "@/lib/private-pay";
import type { RunOptions } from "@/lib/useTx";
import { fmtUsdc, parseUsdc, shortAddr } from "@/lib/format";
import { CASH, explorerTx } from "@/lib/network";

type Member = { wallet: string; name: string; salary: string };

/** "2 h 10 min" style duration. */
function ago(ms: number) {
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h ${m % 60} min` : `${Math.floor(h / 24)} days`;
}

/**
 * Why private pay cannot be used right now, in plain words, or undefined when it can.
 * `lastStepAt` is when the waiting step was sent, if known.
 */
export function privateBlockedReason(status: PrivateStatus | undefined, lastStepAt?: number | null): string | undefined {
  if (status === "off") return "Turn on private pay to use a private balance.";
  if (status === "confirming") return "Your private account is being confirmed. This usually takes about a minute.";
  if (status === "processing") {
    const when = lastStepAt
      ? `, sent at ${new Date(lastStepAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} (${ago(Date.now() - lastStepAt)} ago),`
      : "";
    const late = lastStepAt && Date.now() - lastStepAt > 10 * 60_000 ? " Confirming usually takes about a minute, so this one is taking longer than normal." : "";
    return `Your last private step (a deposit, payment or withdrawal)${when} is still being confirmed. Private pay unlocks as soon as it is confirmed, and the money stays in your private account meanwhile.${late}`;
  }
  return undefined;
}

/**
 * Private pay (Fairblock confidential transfers) runs only on Robinhood Chain mainnet, where Fairblock
 * is live (lib/private-pay.ts). On the testnet one calm notice per page, never a form that looks like it
 * works. `what` is kept so older callers compile; the sentence is the same everywhere.
 */
export function PrivatePaySoon({ what }: { what?: string } = {}) {
  void what;
  return <Notice>Private payroll runs on Robinhood Chain mainnet only, where Fairblock is live. On this network everyone is paid the normal way.</Notice>;
}

/**
 * What a person must know before using private pay, in plain words: what stays public, where the
 * money sits and who controls that contract, Fairblock's fees, and that nothing here was tried with a
 * real payment yet. Shown on the employer page and on My pay while private pay is available.
 */
export function PrivatePayRisks({ role, compact = false }: { role: "employer" | "member"; compact?: boolean }) {
  if (!PRIVATE_PAY_AVAILABLE) return null;
  if (compact)
    return (
      <p className="text-caption text-warn">
        Only amounts are hidden; addresses stay public. The money sits in Fairblock&apos;s contract, controlled by one admin key on Robinhood Chain. New here and not yet tried with a
        real payment.{" "}
        <Link href="/pay" className="font-semibold underline underline-offset-2">
          Read the details on My pay
        </Link>
      </p>
    );
  return (
    <Notice tone="warn">
      <p className="font-medium">Before you use private pay</p>
      <ul className="mt-1.5 list-disc space-y-1 pl-4">
        <li>Only amounts and balances are hidden. Wallet addresses, who pays whom and when stay public. Deposits and withdrawals show their amounts.</li>
        <li>
          The money sits in Fairblock&apos;s contract, not with SaveEZ. Fairblock can change that contract, and on Robinhood Chain it is controlled by one admin key, not a
          multisig. Fairblock says its admin can freeze an account or force a withdrawal to the owner&apos;s own wallet.
        </li>
        <li>Each step waits for Fairblock&apos;s network. If it stops answering, money can stay pending in the contract.</li>
        <li>Fairblock charges its own small fees in ETH. SaveEZ charges nothing for private pay.</li>
        <li>New on Robinhood Chain and not yet tried here with a real payment. Start with a small amount.</li>
      </ul>
      {/* The main risks stay in view above; the finer points wait behind one disclosure (declutter). */}
      <details className="group mt-2">
        <summary className="hit inline-flex cursor-pointer list-none items-center gap-1 font-medium underline underline-offset-2 [&::-webkit-details-marker]:hidden">
          More details
        </summary>
        <ul className="mt-1.5 list-disc space-y-1 pl-4">
          <li>Fairblock keeps an encrypted record of each payment for its compliance tools.</li>
          {role === "employer" ? <li>There is no schedule: you sign every private payday yourself.</li> : <li>You collect each private payday yourself. Your keys stay in this browser.</li>}
        </ul>
      </details>
    </Notice>
  );
}

/**
 * The employer's (or anyone's) private balance at Fairblock: hidden until unlocked with one signature
 * per visit, with Deposit (from the wallet) and Withdraw (back to the wallet) for any amount.
 * Renders nothing while private pay is off; the page shows PrivatePaySoon once instead.
 */
export function PrivateBalancePanel(props: { address: string | undefined; canAct: boolean; walletUsdc: bigint }) {
  if (!PRIVATE_PAY_AVAILABLE) return null;
  return <PrivateBalanceInner {...props} />;
}

function PrivateBalanceInner({ address, canAct, walletUsdc }: { address: string | undefined; canAct: boolean; walletUsdc: bigint }) {
  const pp = usePrivatePay(address);
  const fees = useFairblockFees();
  const [amt, setAmt] = useState("");
  const amount = toCents(parseUsdc(amt));
  const busy = !!pp.busy || !canAct;
  const lastStep = useLastPrivateStepAt(address, pp.status === "processing");
  const blocked = privateBlockedReason(pp.status, lastStep.data);
  const bal = pp.balance;
  const f = fees.data;
  const share = f && amount > 0n ? withdrawShareFee(amount, f.withdrawPpm) : 0n;

  return (
    <div>
      <div className="text-small text-muted">
        <LabelTip label="Private balance" tip={`${CASH.symbol} at Fairblock for private pay. Amounts are encrypted on chain; only you can read this balance, in your browser.`} />
      </div>
      <div className="mt-2 figure text-display-2">
        {!address ? (
          <span className="text-muted">-</span>
        ) : pp.status === "off" ? (
          <span className="text-muted">Off</span>
        ) : bal ? (
          <span className="tabular-nums">
            {fmtUsdc(bal.spendable)} {CASH.symbol}
          </span>
        ) : (
          <span className="text-muted">Hidden</span>
        )}
      </div>
      {bal && bal.pending > 0n && (
        <p className="mt-1.5 text-caption text-muted">
          Plus {fmtUsdc(bal.pending)} {CASH.symbol} arriving, usable once Fairblock applies it.
        </p>
      )}

      {!address || pp.status === undefined ? (
        address && <p className="mt-3 text-caption text-muted">Checking with Fairblock…</p>
      ) : pp.status === "off" ? (
        <div className="mt-3">
          <Button variant="secondary" disabled={busy || pp.statusLoading} onClick={pp.turnOn}>
            Turn on private pay
          </Button>
          <p className="mt-2 text-caption text-muted">One signature makes your private keys. SaveEZ never sees them.</p>
        </div>
      ) : blocked ? (
        <p className="mt-3 text-caption text-warn">{blocked}</p>
      ) : !bal ? (
        <div className="mt-3">
          <Button variant="secondary" disabled={busy} onClick={pp.reveal}>
            Unlock balance
          </Button>
          <p className="mt-2 text-caption text-muted">One signature per visit. It is decrypted in your browser only.</p>
        </div>
      ) : (
        <div className="mt-3">
          <Field
            label="Amount"
            inputMode="decimal"
            placeholder="0.00"
            suffix={CASH.symbol}
            value={amt}
            onChange={(e) => setAmt(e.target.value)}
            hint={
              <>
                Wallet{" "}
                <FillAmount onFill={() => setAmt(fmtUsdc(toCents(walletUsdc)).replace(/,/g, ""))} label="Use your whole wallet balance">
                  {fmtUsdc(walletUsdc)}
                </FillAmount>{" "}
                · Private{" "}
                <FillAmount onFill={() => setAmt(fmtUsdc(bal.spendable).replace(/,/g, ""))} label="Use your whole private balance">
                  {fmtUsdc(bal.spendable)}
                </FillAmount>
              </>
            }
          />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button disabled={busy || amount === 0n || amount > walletUsdc} onClick={async () => (await pp.deposit(amount)) && setAmt("")}>
              Deposit
            </Button>
            <Button variant="secondary" disabled={busy || amount === 0n || amount > bal.spendable || !f} onClick={async () => (await pp.withdraw(amount)) && setAmt("")}>
              Withdraw
            </Button>
          </div>
          <div className="mt-2 space-y-1 text-caption text-muted">
            <p>Whole cents only. Each step waits for Fairblock, usually about a minute. A deposit asks you to approve exactly this amount first.</p>
            {f ? (
              <p>
                Fairblock&apos;s withdrawal fee: {fmtFairblockFee(f.withdrawFixedFee, f.feeToken)} plus {Number(f.withdrawPpm) / 10_000}% of the amount
                {amount > 0n ? ` (you receive about ${fmtUsdc(amount - share)} ${CASH.symbol})` : ""}. Deposits have no Fairblock fee. SaveEZ charges nothing.
              </p>
            ) : (
              <p>
                {fees.isError ? (
                  <>
                    Could not read Fairblock&apos;s fees, so Withdraw waits.{" "}
                    <button type="button" className="font-semibold text-brand-ink underline underline-offset-2" onClick={() => fees.refetch()}>
                      Try again
                    </button>
                  </>
                ) : (
                  "Reading Fairblock's fees…"
                )}
              </p>
            )}
          </div>
        </div>
      )}
      {pp.busy && (
        <p className="mt-3 flex items-center gap-2 text-small text-muted">
          <Spinner /> {pp.busy}… check your wallet, then Fairblock confirms.
        </p>
      )}
      {pp.done && !pp.busy && <p className="mt-3 text-small text-grow">{pp.done}</p>}
      {pp.error && !pp.busy && <p className="mt-3 text-small text-danger">{pp.error}</p>}
    </div>
  );
}

/** Hooks the employer page passes to useTx.run for the normal (Payroll contract) part of a payday. */
export type NormalPayHooks = Required<Pick<RunOptions, "onAsking" | "onSent" | "onReplaced" | "onFailed">>;

/**
 * Employer: pay the team once, now, in one list. On Robinhood Chain mainnet each person can be paid
 * privately (Fairblock: the amount is encrypted on chain, paid only from the employer's private balance)
 * or the normal way (Payroll contract, paid only from the treasury). People who have not turned on
 * private pay are paid the normal way. One "Pay all" button runs the normal payday first (one
 * transaction), then the private ones. On the testnet everyone is paid the normal way.
 *
 * The open payday (lib/payday.ts) makes retries safe: nobody is paid twice, every payment is saved
 * before the wallet is asked and again with its hash, and a person with private pay on is never paid
 * publicly because of a status change. Ported from Stackday without its payroll fee (private payroll is free).
 */
export function PayNow({
  team,
  address,
  canAct,
  treasury,
  onPayNormally,
  onFundTreasury,
  primary = true,
}: {
  team: Member[];
  address: string | undefined;
  canAct: boolean;
  /** Unpaid cash in the employer's Payroll treasury: normal pay comes only from here. */
  treasury: bigint;
  /** Pays these people through the Payroll contract with these hooks; returns the transaction hash (or true) on success. */
  onPayNormally: (members: Member[], hooks: NormalPayHooks) => Promise<boolean | string>;
  /** Moves this much from the wallet into the treasury. */
  onFundTreasury: (amount: bigint) => Promise<unknown>;
  /** Pay all is the page's one primary button (default). False draws it as a secondary. */
  primary?: boolean;
}) {
  // Private pay is off on the testnet (lib/private-pay.ts): no Fairblock reads run and everyone is paid
  // the normal way from the treasury. The payday tracker runs either way.
  const pp = usePrivatePay(PRIVATE_PAY_AVAILABLE ? address : undefined);
  const fees = useFairblockFees();
  const eth = useBalance({ address: PRIVATE_PAY_AVAILABLE ? (address as `0x${string}` | undefined) : undefined, query: { enabled: PRIVATE_PAY_AVAILABLE && !!address } });
  const queryClient = useQueryClient();
  const publicClient = usePublicClient();
  const [progress, setProgress] = useState<{ done: number; note: string }>();
  const [checking, setChecking] = useState(false);
  // Sent payments whose transaction the chain does not know at all (dropped, or replaced by the wallet).
  const [notFound, setNotFound] = useState<Record<string, boolean>>({});
  const [payError, setPayError] = useState<string>();
  // People the employer explicitly switched to normal pay although they could receive privately.
  const [publicOverride, setPublicOverride] = useState<Record<string, boolean>>({});
  // The open payday (lib/payday.ts), kept in this browser across clicks and reloads.
  const paydayKey = ["payday", address?.toLowerCase()];
  const { data: payday = null } = useQuery({ queryKey: paydayKey, queryFn: () => loadPayday(address), enabled: !!address, staleTime: Infinity });
  // Read the latest saved copy on every change, so two quick updates never overwrite each other.
  const updatePayday = (f: (p: Payday) => Payday) => {
    if (!address) return;
    const next = f(loadOrStartPayday(address));
    queryClient.setQueryData(paydayKey, next);
    // A payment that cannot be saved could be paid again after a reload: stop paying anyone else.
    if (!savePayday(next, address)) throw new Error("Your browser refused to save this payday, so SaveEZ stopped before paying anyone else. Allow site storage, reload and check the list.");
  };
  // Another tab of this site changed the payday: show it here too.
  useEffect(() => {
    if (!address) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key === paydayStoreKey(address)) queryClient.setQueryData(["payday", address.toLowerCase()], loadPayday(address));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [address, queryClient]);

  const payable = team.filter((m) => parseUsdc(m.salary) > 0n);
  const ready = useQuery({
    queryKey: ["private-ready", payable.map((m) => m.wallet.toLowerCase()).sort().join(",")],
    enabled: PRIVATE_PAY_AVAILABLE && payable.length > 0,
    queryFn: () => readyToReceive(payable.map((m) => m.wallet)),
    refetchInterval: 30_000,
  });
  const status = pp.status;
  const lastStep = useLastPrivateStepAt(address, status === "processing");
  const blocked = privateBlockedReason(status, lastStep.data);
  // undefined while unknown (loading, or the whole read failed), and undefined is never "pay them normally".
  const readyOf = (m: Member): boolean | undefined => (ready.isSuccess ? ready.data?.[m.wallet.toLowerCase()] : undefined);
  const amountOf = (m: Member) => parseUsdc(m.salary);

  const decisions = payable.map((m) => ({
    m,
    paid: alreadyPaid(payday, m.wallet),
    decision: decideMode(m.name || shortAddr(m.wallet), {
      ready: readyOf(m),
      employerStatus: status,
      untickedByEmployer: !!publicOverride[m.wallet.toLowerCase()],
      recorded: itemOf(payday, m.wallet),
      privateAvailable: PRIVATE_PAY_AVAILABLE,
    }),
  }));
  const remaining = decisions.filter((d) => !d.paid);
  const privateList = remaining.filter((d) => "mode" in d.decision && d.decision.mode === "private").map((d) => d.m);
  const normalList = remaining.filter((d) => "mode" in d.decision && d.decision.mode === "normal").map((d) => d.m);
  const blockedReasons = remaining.flatMap((d) => ("blocked" in d.decision ? [d.decision.blocked] : []));
  const unknown = unknownPayments(payday);
  const complete = paydayComplete(payday, payable);
  const privateTotal = privateList.reduce((a, m) => a + toCents(amountOf(m)), 0n);
  const normalTotal = normalList.reduce((a, m) => a + amountOf(m), 0n);
  const busy = !!pp.busy || !canAct || !!progress || checking;
  const unevenCents = privateList.some((m) => !isCents(amountOf(m)));
  const anyReady = PRIVATE_PAY_AVAILABLE && payable.some((m) => readyOf(m));
  const paidCount = decisions.filter((d) => d.paid).length;

  // Each kind of pay comes from its own balance only. Short balances block Pay all with a one-click fix.
  const treasuryShort = normalTotal > treasury ? normalTotal - treasury : 0n;
  const privateSpendable = pp.balance?.spendable;
  const privateShort =
    privateList.length === 0 ? 0n : privateSpendable === undefined ? undefined : privateTotal > privateSpendable ? toCents(privateTotal - privateSpendable + 9_999n) : 0n;
  // Fairblock's fee per private payment, paid in ETH from the employer's wallet (not from the private balance).
  const fbFees = fees.data;
  const ethNeeded = fbFees && !fbFees.feeToken ? transferFeesFor(privateList.length, fbFees.transferFee) : 0n;
  const ethShort = privateList.length > 0 && fbFees && !fbFees.feeToken && eth.data !== undefined && eth.data.value < ethNeeded;
  const feesKnown = privateList.length === 0 || !!fbFees;
  const covered = treasuryShort === 0n && privateShort === 0n && feesKnown && !ethShort;
  const canPay = covered && blockedReasons.length === 0 && unknown.length === 0 && remaining.length > 0;
  // Normal pay is one transaction. Fairblock takes one private payment at a time, each signed.
  const signatures = (normalList.length > 0 ? 1 : 0) + privateList.length;

  function reasonFor(d: (typeof decisions)[number]): string {
    const it = itemOf(payday, d.m.wallet);
    if (d.paid && it) {
      const how = it.mode === "private" ? "privately" : "the normal way";
      return it.status === "confirmed" ? `Paid ${how} in this payday` : `Sent ${how}, checking the transaction`;
    }
    if ("blocked" in d.decision) return d.decision.blocked;
    if (it?.status === "failed") return `The last payment failed; paid again ${it.mode === "private" ? "privately" : "the normal way"}`;
    if (!PRIVATE_PAY_AVAILABLE) return "Paid from your treasury";
    if (d.decision.mode === "private") return "Paid privately";
    return readyOf(d.m) ? "Paid the normal way (you unticked Private)" : "Paid the normal way: they have not turned on private pay in My pay yet";
  }

  /**
   * Runs `run` while holding the same one-tab lock as Pay all, so no payday action (mark not paid,
   * it went through, start the next payday, check now) can interleave with a payment running in
   * another tab. Refuses with a message if another tab holds it.
   */
  async function withPaydayLock(run: () => void | Promise<void>, busyMessage = "A payment is running in another tab of this site. Wait for it to finish, then try again.") {
    if (!address) return;
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    if (!locks) return run();
    await locks.request(paydayStoreKey(address), { ifAvailable: true }, async (lock) => {
      if (!lock) setPayError(busyMessage);
      else await run();
    });
  }

  /** Looks up every "sent" payment on chain: confirmed, failed (can be paid again) or still unknown. */
  async function checkUnknown() {
    await withPaydayLock(checkUnknownLocked);
  }

  async function checkUnknownLocked() {
    if (!publicClient || unknown.length === 0) return;
    setChecking(true);
    try {
      for (const it of unknown) {
        if (hashUnknown(it)) continue; // no hash to look up: only the employer can resolve it
        const hash = it.txs[it.txs.length - 1] as `0x${string}`;
        try {
          const r = await publicClient.getTransactionReceipt({ hash });
          const st = r.status === "success" ? "confirmed" : "failed";
          // Only the attempt this hash belongs to; a newer attempt (another tab) is left alone.
          updatePayday((p) => markOutcome(p, it.wallet, hash, st));
          setRecordStatus(address, hash, st);
        } catch {
          // No receipt yet. If the chain does not know the transaction at all, offer the explicit
          // "mark as not paid" step; otherwise it is pending and keeps blocking.
          const known = await publicClient.getTransaction({ hash }).then(
            () => true,
            () => false,
          );
          setNotFound((n) => ({ ...n, [hash.toLowerCase()]: !known }));
        }
      }
    } finally {
      setChecking(false);
    }
  }

  /** Only after the employer confirms their wallet shows it cancelled or failed: lets the person be paid again. */
  function markNotPaid(wallet: string, name: string, hash: string, attempt: string | undefined) {
    const which = hash ? `The chain does not know transaction ${hash.slice(0, 10)}… right now.` : "The wallet returned no transaction for it.";
    const ok = window.confirm(
      `Mark the payment to ${name} as not paid?\n\nOnly do this if your wallet shows it as cancelled, failed or never sent. ${which} If it went through after all, ${name} would be paid twice.`,
    );
    if (!ok) return;
    // Under the lock, and applied only if this is still the same attempt (another tab may have retried).
    void withPaydayLock(() => {
      updatePayday((p) => (hash ? markOutcome(p, wallet, hash, "failed") : resolveAsked(p, wallet, attempt, false)));
      if (hash) setRecordStatus(address, hash, "failed");
    });
  }

  /** The employer saw a hashless payment go through (in the wallet or the explorer): record it as paid. */
  function markPaidAnyway(wallet: string, name: string, attempt: string | undefined) {
    const ok = window.confirm(`Mark the payment to ${name} as paid?\n\nOnly do this if your wallet or the explorer shows it went through. It will not be paid again in this payday.`);
    if (!ok || !address) return;
    void withPaydayLock(() => {
      const before = loadPayday(address);
      updatePayday((p) => resolveAsked(p, wallet, attempt, true));
      const it = itemOf(loadPayday(address), wallet);
      // Keep the history complete: a payment recorded as paid without a transaction hash.
      if (before && it?.status === "confirmed" && itemOf(before, wallet)?.status !== "confirmed")
        recordPaidWithoutHash(address, { wallet: it.wallet, name: it.name, amount: BigInt(it.amount), private: it.mode === "private", payday: before.id });
    });
  }

  async function payAll() {
    if (!address || !canPay) return;
    setPayError(undefined);
    if (!storageWorks()) {
      setPayError("Your browser blocks site storage, which SaveEZ needs to remember who was paid. Allow it and reload.");
      return;
    }
    // One tab at a time: a second tab waits instead of paying the same people.
    await withPaydayLock(payAllLocked, "Pay all is already running in another tab of this site.");
  }

  async function payAllLocked() {
    if (!address) return;
    // Re-read the saved payday at click time: another tab may have paid someone since this page drew.
    const fresh = loadPayday(address);
    queryClient.setQueryData(paydayKey, fresh);
    if ([...normalList, ...privateList].some((m) => alreadyPaid(fresh, m.wallet)) || unknownPayments(fresh).length > 0) {
      setPayError("This payday changed in another tab. Check the list, then press Pay again.");
      return;
    }
    try {
      if (!fresh) updatePayday((p) => p);
      const day = loadOrStartPayday(address).id;
      if (normalList.length > 0) {
        setProgress({ done: 0, note: `Paying ${normalList.length} from your treasury` });
        let sentHash: string | undefined;
        let asked = false;
        const ok = await onPayNormally(normalList, {
          onAsking: () => {
            // Saved before the wallet answers, so a send without a returned hash is never paid twice.
            asked = true;
            for (const m of normalList) updatePayday((p) => markAsking(p, m, amountOf(m), "normal"));
          },
          onSent: (hash) => {
            const previous = sentHash;
            sentHash = hash;
            for (const m of normalList) {
              updatePayday((p) => markSent(p, m, amountOf(m), "normal", hash));
              // A wallet speed-up reports a new hash for the same payment: one record per person.
              if (!previous) addPrivateRecord(address, { at: Date.now(), kind: "paid", who: m.wallet, name: m.name, amount: fmt6(amountOf(m)), tx: hash, payday: day, private: false, status: "sent" });
            }
            if (previous) replaceRecordTx(address, previous, hash);
          },
          onReplaced: (hash) => {
            // The wallet cancelled or replaced it: nobody was paid by it, so they can be paid again.
            for (const m of normalList) updatePayday((p) => markOutcome(p, m.wallet, hash, "failed"));
            setRecordStatus(address, hash, "failed");
          },
          onFailed: (e) => {
            // Refused in the wallet: nothing was sent. Any other error after asking stays "sent, hash unknown".
            if (asked && !sentHash && isWalletRejection(e)) for (const m of normalList) updatePayday((p) => clearAsked(p, m.wallet));
          },
        });
        if (ok && sentHash) {
          const confirmedHash = sentHash;
          for (const m of normalList) updatePayday((p) => markOutcome(p, m.wallet, confirmedHash, "confirmed"));
          setRecordStatus(address, confirmedHash, "confirmed");
        }
        // A payment that was sent but not confirmed stays "sent" and is checked before any retry.
        if (!ok) return;
      }
      if (privateList.length > 0) {
        setProgress({ done: 0, note: "Starting private pay" });
        await pp.payMany(
          privateList.map((m) => ({ to: m.wallet, amount: toCents(amountOf(m)), name: m.name })),
          (done, note) => setProgress({ done, note }),
          {
            onAsking: (item) => updatePayday((p) => markAsking(p, { wallet: item.to, name: item.name }, item.amount, "private")),
            onSent: (item, hash) => {
              updatePayday((p) => markSent(p, { wallet: item.to, name: item.name }, item.amount, "private", hash));
              addPrivateRecord(address, { at: Date.now(), kind: "paid", who: item.to, name: item.name, amount: fmt6(item.amount), tx: hash, payday: day, private: true, status: "sent" });
            },
            onConfirmed: (item, hash) => {
              updatePayday((p) => markOutcome(p, item.to, hash, "confirmed"));
              setRecordStatus(address, hash, "confirmed");
            },
            onNoHash: (item, rejected) => {
              if (rejected) updatePayday((p) => clearAsked(p, item.to));
            },
          },
        );
      }
    } catch (e) {
      setPayError(e instanceof Error ? e.message : String(e));
    } finally {
      setProgress(undefined);
    }
  }

  /** Closes a finished payday, under the lock so nothing is running meanwhile. */
  function startNextPayday() {
    if (!address) return;
    void withPaydayLock(() => {
      const p = loadPayday(address);
      if (!p || !paydayComplete(p, payable)) return;
      savePayday(null, address);
      queryClient.setQueryData(paydayKey, null);
      setPublicOverride({});
    });
  }

  if (payable.length === 0) return <Notice>Add your team first. Paying needs at least one person with a salary.</Notice>;

  return (
    <div>
      {payday && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-sunken px-4 py-2.5 text-caption text-muted">
          <span>
            Payday started {new Date(payday.id).toLocaleString()}: {paidCount} of {payable.length} paid.
            {complete ? " Everyone is paid." : " People already paid in it are never paid again."}
          </span>
          {complete && (
            <Button size="sm" variant="secondary" disabled={busy} onClick={startNextPayday}>
              Start the next payday
            </Button>
          )}
        </div>
      )}
      <div className="divide-y divide-line-soft rounded-md bg-sunken">
        {decisions.map((d) => {
          const m = d.m;
          const key = m.wallet.toLowerCase();
          const recorded = itemOf(payday, m.wallet);
          const priv = recorded ? recorded.mode === "private" : "mode" in d.decision ? d.decision.mode === "private" : !publicOverride[key] && !!readyOf(m);
          // Only someone who can receive privately, and is not yet in this payday, can be unticked or ticked again.
          const canToggle = PRIVATE_PAY_AVAILABLE && !recorded && !!readyOf(m) && !busy;
          return (
            <div key={m.wallet} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
              <div className="min-w-0">
                <div className="truncate text-small font-medium">{m.name || shortAddr(m.wallet)}</div>
                <div className={`text-caption ${"blocked" in d.decision && !d.paid ? "text-warn" : "text-muted"}`}>{reasonFor(d)}</div>
              </div>
              <div className="flex items-center gap-4">
                {PRIVATE_PAY_AVAILABLE && (
                  <label className={`flex min-h-11 items-center gap-2 text-caption font-medium sm:min-h-9 ${canToggle ? "cursor-pointer text-ink" : "cursor-not-allowed text-muted"}`}>
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-cobalt"
                      aria-label={`Pay ${m.name || shortAddr(m.wallet)} privately`}
                      checked={priv}
                      disabled={!canToggle}
                      onChange={(e) => setPublicOverride((o) => ({ ...o, [key]: !e.target.checked }))}
                    />
                    Private
                  </label>
                )}
                <span className="w-24 text-right text-small tabular-nums">
                  {fmtUsdc(priv ? toCents(amountOf(m)) : amountOf(m))} {CASH.symbol}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {anyReady && blocked && <p className="mt-3 px-1 text-caption text-warn">{blocked}</p>}
      {unknown.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md bg-sunken px-4 py-3">
          <p className="max-w-md text-caption text-warn">
            {unknown.length === 1 ? "One payment was sent" : `${unknown.length} payments were sent`} but not confirmed yet. Pay all waits until it is checked, so nothing is paid twice.
          </p>
          <Button size="sm" variant="secondary" disabled={busy || !publicClient} onClick={checkUnknown}>
            {checking ? "Checking…" : "Check now"}
          </Button>
          {unknown.filter(hashUnknown).map((it) => (
            <div key={`nohash-${it.wallet}`} className="flex w-full flex-wrap items-center justify-between gap-2 text-caption text-muted">
              <span>Your wallet was asked to pay {it.name || shortAddr(it.wallet)} but returned no transaction. Check your wallet&apos;s activity, then say what happened:</span>
              <span className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => markNotPaid(it.wallet, it.name || shortAddr(it.wallet), "", it.attempt)}>
                  Mark as not paid
                </Button>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => markPaidAnyway(it.wallet, it.name || shortAddr(it.wallet), it.attempt)}>
                  It went through
                </Button>
              </span>
            </div>
          ))}
          {unknown
            .filter((it) => !hashUnknown(it) && notFound[(it.txs[it.txs.length - 1] ?? "").toLowerCase()])
            .map((it) => (
              <div key={it.wallet} className="flex w-full flex-wrap items-center justify-between gap-2 text-caption text-muted">
                <span>The chain does not know the payment to {it.name || shortAddr(it.wallet)}. If your wallet shows it cancelled or failed:</span>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => markNotPaid(it.wallet, it.name || shortAddr(it.wallet), it.txs[it.txs.length - 1] ?? "", it.attempt)}>
                  Mark as not paid
                </Button>
              </div>
            ))}
        </div>
      )}

      {remaining.length > 0 && (
        <div className="mt-3 rounded-md bg-sunken px-4 py-1.5">
          <Row label={`Normal pay · ${normalList.length}`} tip="Paid only from your treasury.">
            {fmtUsdc(normalTotal)} {CASH.symbol}
          </Row>
          <Row label="Treasury">
            <span className={treasuryShort > 0n ? "text-danger" : ""}>
              {fmtUsdc(treasury)} {CASH.symbol}
            </span>
          </Row>
          {privateList.length > 0 && (
            <>
              <Row label={`Private pay · ${privateList.length}`} tip="Paid only from your private balance. Only each person can read their amount; wallet addresses still show.">
                {fmtUsdc(privateTotal)} {CASH.symbol}
              </Row>
              <Row label="Private balance">
                {privateSpendable === undefined ? (
                  <span className="text-muted">Hidden</span>
                ) : (
                  <span className={privateShort && privateShort > 0n ? "text-danger" : ""}>
                    {fmtUsdc(privateSpendable)} {CASH.symbol}
                  </span>
                )}
              </Row>
              <Row label="Fairblock fee" tip="Fairblock's own fee for each private payment, paid in ETH from your wallet, plus gas. Your team receives their full pay.">
                {fbFees ? (
                  <span className={ethShort ? "text-danger" : ""}>
                    {fmtFairblockFee(fbFees.transferFee, fbFees.feeToken)} each · {fmtFairblockFee(transferFeesFor(privateList.length, fbFees.transferFee), fbFees.feeToken)}
                  </span>
                ) : (
                  <span className="text-muted">{fees.isError ? "Could not read" : "Reading…"}</span>
                )}
              </Row>
              <Row label="SaveEZ fee">None</Row>
            </>
          )}
        </div>
      )}

      {(treasuryShort > 0n || privateShort !== 0n || ethShort) && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md bg-sunken px-4 py-3">
          <div className="max-w-md space-y-1 text-caption text-muted">
            {treasuryShort > 0n && (
              <p>
                Your treasury is {fmtUsdc(treasuryShort)} {CASH.symbol} short for normal pay.
              </p>
            )}
            {privateShort === undefined && <p>Unlock your private balance to check it covers private pay.</p>}
            {privateShort !== undefined && privateShort > 0n && (
              <p>
                Your private balance is {fmtUsdc(privateShort)} {CASH.symbol} short for private pay.
              </p>
            )}
            {ethShort && <p>Your wallet needs more ETH for Fairblock&apos;s fees and gas.</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {treasuryShort > 0n && (
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => onFundTreasury(treasuryShort)}>
                Add {fmtUsdc(treasuryShort)} {CASH.symbol} to treasury
              </Button>
            )}
            {privateShort === undefined && (
              <Button size="sm" variant="secondary" disabled={busy} onClick={pp.reveal}>
                Unlock private balance
              </Button>
            )}
            {privateShort !== undefined && privateShort > 0n && (
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => pp.deposit(privateShort)}>
                Deposit {fmtUsdc(privateShort)} {CASH.symbol} privately
              </Button>
            )}
          </div>
        </div>
      )}
      {privateList.length > 0 && <p className="mt-2 px-1 text-caption text-muted">Private pay hides amounts only. Wallet addresses still show.</p>}
      {unevenCents && <p className="mt-2 px-1 text-caption text-muted">Private amounts are rounded down to whole cents.</p>}

      {!complete && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button size="lg" variant={primary ? "primary" : "secondary"} disabled={busy || !canPay} onClick={payAll}>
            {paidCount > 0 ? `Pay the remaining ${remaining.length}` : `Pay all ${remaining.length}`} · {fmtUsdc(normalTotal + privateTotal)} {CASH.symbol}
          </Button>
          <span className="inline-flex items-center gap-1 text-caption text-muted">
            About {signatures} {signatures === 1 ? "signature" : "signatures"}
            {privateList.length > 0 && <InfoTip label="Signatures">Fairblock sends one private payment at a time, each signed.</InfoTip>}
          </span>
        </div>
      )}
      {payError && <p className="mt-3 px-1 text-small text-danger">{payError}</p>}
      {blockedReasons.length > 0 && <p className="mt-2 px-1 text-caption text-warn">Pay all waits: nobody with private pay on is ever paid the normal way unless you untick Private for them.</p>}

      {progress && (
        <p className="mt-3 flex items-center gap-2 text-small text-muted">
          <Spinner /> {progress.note}…{privateList.length > 0 ? " private steps wait for Fairblock (about a minute each). Keep this page open." : ""}
        </p>
      )}
      {pp.busy && !progress && (
        <p className="mt-3 flex items-center gap-2 text-small text-muted">
          <Spinner /> {pp.busy}… check your wallet.
        </p>
      )}
      {pp.done && !pp.busy && <p className="mt-3 text-small text-grow">{pp.done}</p>}
      {pp.error && !pp.busy && <p className="mt-3 text-small text-danger">{pp.error}</p>}
    </div>
  );
}

/**
 * Employer: one entry per payday, each opening to show every payment, whether it was private or
 * normal, its status and its transaction. Kept in this browser (private amounts are encrypted on chain,
 * so this is the readable copy); paydays run by the keeper are not listed here. Renders nothing while empty.
 */
export function PaydayLog({ address, bare = false }: { address: string | undefined; bare?: boolean }) {
  const records = usePrivateRecords(address).filter((r) => r.kind === "paid");
  if (!address || records.length === 0) return null;
  const groups = new Map<number, PrivateRecord[]>();
  for (const r of records) {
    const key = r.payday ?? r.at;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const paydays = [...groups.entries()].sort((a, b) => b[0] - a[0]);
  function exportCsv() {
    const blob = new Blob([recordsCsv(records)], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `saveez-payday-log-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
  const exportButton = (
    <Button size="sm" variant="secondary" onClick={exportCsv}>
      Export CSV
    </Button>
  );
  const log = (
    <div className="divide-y divide-line">
      {paydays.map(([day, list]) => {
        const total = list.filter((r) => r.status !== "failed").reduce((a, r) => a + Number(r.amount), 0);
        const priv = list.filter((r) => r.private).length;
        return (
          <details key={day} className="group py-3 first:pt-0">
            <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-2 sm:min-h-9">
              <span className="text-small font-medium">
                {new Date(day).toLocaleString()}
                <span className="ml-2 font-normal text-muted">
                  {list.length} {list.length === 1 ? "payment" : "payments"}
                  {priv > 0 ? ` · ${priv} private` : ""}
                  {list.length - priv > 0 ? ` · ${list.length - priv} normal` : ""}
                </span>
              </span>
              <span className="flex items-center gap-2 text-small tabular-nums">
                {total.toFixed(2)} {CASH.symbol}
                <span className="text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden>
                  ▾
                </span>
              </span>
            </summary>
            <div className="mt-2 space-y-2 rounded-md bg-sunken p-3">
              {list.map((r, i) => (
                <div key={i} className="flex flex-wrap items-center justify-between gap-2 text-small">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-medium">{r.name || shortAddr(r.who ?? "")}</span>
                    <Badge tone={r.private ? "grow" : "neutral"}>{r.private ? "Private" : "Normal"}</Badge>
                    {r.status && r.status !== "confirmed" && <Badge tone={r.status === "failed" ? "danger" : "warn"}>{r.status === "failed" ? "Failed" : "Sent, not confirmed"}</Badge>}
                  </span>
                  <span className="flex items-center gap-3">
                    <span className="tabular-nums">
                      {r.amount} {CASH.symbol}
                    </span>
                    {r.tx ? (
                      <a className="font-mono text-caption text-brand-ink underline-offset-4 hover:underline" href={explorerTx(r.tx)} target="_blank" rel="noreferrer">
                        {r.tx.slice(0, 10)}…
                      </a>
                    ) : (
                      <span className="text-caption text-muted">no hash</span>
                    )}
                  </span>
                </div>
              ))}
              {priv > 0 && <p className="pt-1 text-caption text-muted">Private amounts are encrypted on chain: the transaction shows who was paid, not how much.</p>}
            </div>
          </details>
        );
      })}
    </div>
  );
  if (bare)
    return (
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-small font-semibold text-ink">
            <LabelTip label="Paid from this browser" tip="Paydays you paid from this browser, private and normal, with each transaction. Paydays our keeper pays are not listed." />
          </h3>
          {exportButton}
        </div>
        <div className="mt-2">{log}</div>
      </div>
    );
  return (
    <Card title="Payday log" tip="Paydays you pay from this browser, private and normal, with each transaction. Paydays our keeper pays are not listed." action={exportButton}>
      {log}
    </Card>
  );
}
