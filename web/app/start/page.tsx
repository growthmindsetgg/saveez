"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { refreshAll } from "@/lib/refresh";
import { useConnect } from "wagmi";
import { Logo, NetworkChip, SiteNotices, WalletButton } from "@/components/shell";
import { BadgeIcon, ProgressRing } from "@/components/fx/game-ui";
import { Shape } from "@/components/landing/shapes";
import { Button, Field, LabelTip, Notice, Spinner, cx } from "@/components/ui";
import { BRAND } from "@/lib/brand";
import { ThemeToggle } from "@/components/theme";
import { homeFor, rememberMode, saveAccountType, saveBusiness, useAccountState, type Mode } from "@/lib/useAccount";
import { GeoNotice, useGeo } from "@/components/geo-notice";
import { hasAttested, saveAttestation } from "@/lib/attestation";
import { ATTESTATION_TEXT } from "@/lib/jurisdiction";
import { CASH } from "@/lib/network";

type BusinessRole = "owner" | "employee";
type Icon = Parameters<typeof BadgeIcon>[0]["icon"];

const MODES: { id: Mode; title: string; text: string; points: string[]; icon: Icon }[] = [
  {
    id: "personal",
    title: "Personal",
    text: "Invest for yourself. No employer needed.",
    points: ["Buy tokenized stocks and ETFs on a schedule", "Everything sits in a vault only you control", "Borrow against it instead of selling"],
    icon: "seed",
  },
  {
    id: "business",
    title: "Business",
    text: `Payroll in ${CASH.symbol} dollars, for the people who run it and the people it pays.`,
    points: ["Pay a team once or on a schedule", "Each person sends a share of their pay into assets", "Claim to any wallet you choose"],
    icon: "stack",
  },
];

const BUSINESS_ROLES: { id: BusinessRole; title: string; text: string; icon: Icon }[] = [
  { id: "owner", title: "I run the business", text: `Fund a treasury, add your team by their ${BRAND.name} ID, set a payday rhythm.`, icon: "crown" },
  { id: "employee", title: "I get paid by a business", text: `Claim your salary and send a share of it to work. Give your employer your ${BRAND.name} ID.`, icon: "coin" },
];

function CheckMark({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="square" aria-hidden>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

function Step({ n, title, done, active, children }: { n: number; title: string; done: boolean; active: boolean; children?: React.ReactNode }) {
  return (
    <section
      aria-current={active ? "step" : undefined}
      className={cx(
        "rounded-[18px] border-2 p-4 transition-colors duration-300 sm:p-5",
        active ? "border-outline bg-surface shadow-hard-2" : done ? "border-outline bg-surface" : "border-dashed border-line-strong bg-transparent",
      )}
    >
      <div className="flex items-center gap-3">
        <span
          className={cx(
            "grid h-9 w-9 shrink-0 place-items-center rounded-[10px] border-2 font-display text-[15px] tabular-nums transition-colors duration-300",
            done ? "border-outline bg-grow-soft text-grow" : active ? "border-outline bg-brand text-on-brand shadow-hard-1" : "border-line-strong bg-sunken text-muted",
          )}
        >
          {done ? (
            <>
              <CheckMark />
              <span className="sr-only">Done:</span>
            </>
          ) : (
            n
          )}
        </span>
        <h2 className={cx("min-w-0 flex-1 text-[16px] font-extrabold", !active && !done ? "text-muted" : "text-ink")}>{title}</h2>
        {done && (
          <span className="fx-pop rounded-[8px] border-2 border-outline bg-brand px-2 text-[11.5px] font-extrabold leading-[22px] text-on-brand" aria-hidden>
            Done
          </span>
        )}
      </div>
      {active && <div className="mt-4 animate-[var(--animate-fade)]">{children}</div>}
    </section>
  );
}

function Option({
  selected,
  onSelect,
  children,
  icon,
}: {
  selected: boolean;
  onSelect: () => void;
  children: React.ReactNode;
  /** Kept for callers; both options use the same highlight now. */
  tone: "grow" | "brand";
  icon?: Icon;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cx(
        "press relative flex flex-col rounded-[16px] border-2 border-outline p-4 pr-12 text-left",
        selected ? "bg-brand-soft shadow-hard-2" : "bg-popover shadow-hard-1 hover:bg-hover",
      )}
    >
      <span
        aria-hidden
        className={cx(
          "absolute right-3.5 top-3.5 grid h-6 w-6 place-items-center rounded-full border-2 border-outline transition-colors duration-150",
          selected ? "bg-brand text-on-brand" : "bg-surface text-transparent",
        )}
      >
        <CheckMark size={13} />
      </span>
      {icon && (
        <span
          aria-hidden
          className={cx(
            "mb-3 grid h-11 w-11 place-items-center rounded-[12px] border-2 border-outline transition-colors duration-150",
            selected ? "bg-brand text-on-brand" : "bg-sunken text-ink",
          )}
        >
          <BadgeIcon icon={icon} size={22} />
        </span>
      )}
      {children}
    </button>
  );
}

export default function StartPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { connectors, connect, isPending } = useConnect();
  const account = useAccountState();
  const { session, me, mode: savedMode, role: savedRole } = account;
  const [mode, setMode] = useState<Mode>();
  const [businessRole, setBusinessRole] = useState<BusinessRole>();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // Jurisdiction self-attestation, stored per wallet (lib/attestation.ts). Pre-ticked for a wallet that already gave it.
  const [attest, setAttest] = useState(false);
  const geo = useGeo();
  const geoBlocked = !!geo.data?.blocked;

  // Returning wallets see their current choice pre-selected.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time prefill from saved account data, guarded so it never loops
    if (savedMode && !mode) setMode(savedMode);
    if (savedRole === "owner" && !businessRole) setBusinessRole("owner");
    if (savedRole === "employee" && !businessRole) setBusinessRole("employee");
    if (me?.business && !name) {
      setName(me.business.name);
      setDescription(me.business.description);
    }
  }, [savedMode, savedRole, me, mode, businessRole, name]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads this wallet's saved attestation once the address is known
    setAttest(hasAttested(account.address));
  }, [account.address]);

  const connected = account.isConnected;
  const database = session.configured;
  const signedIn = database ? session.signedIn : connected;
  const step = !connected ? 1 : !signedIn ? 2 : 3;
  const ownerNeedsName = mode === "business" && businessRole === "owner" && database;
  const canFinish = !!mode && (mode === "personal" || !!businessRole) && (!ownerNeedsName || name.trim().length >= 2) && attest && !geoBlocked;
  const doneCount = (connected ? 1 : 0) + (signedIn ? 1 : 0);

  async function finish() {
    if (!mode || !attest || geoBlocked) return;
    setError(undefined);
    setBusy(true);
    try {
      if (!account.address || !saveAttestation(account.address)) throw new Error("This browser could not save your answer. Allow site data for SaveEZ and try again.");
      if (database) {
        if (mode === "business" && businessRole === "owner") await saveBusiness(name, description);
        else await saveAccountType(mode === "personal" ? "individual" : "business");
      }
      rememberMode(account.address, mode, mode === "business" ? businessRole : undefined);
      await refreshAll(queryClient);
      router.push(homeFor(mode, mode === "personal" ? "individual" : businessRole));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save. Try again.");
      setBusy(false);
    }
  }

  return (
    <div className="min-h-dvh overflow-x-clip">
      <header className="mx-auto flex h-16 max-w-3xl items-center justify-between gap-3 px-4 sm:px-7">
        <Logo />
        <div className="flex items-center gap-2.5">
          <ThemeToggle />
          <span className="hidden sm:inline-flex">
            <NetworkChip short />
          </span>
          <WalletButton />
        </div>
      </header>

      <main id="main" className="stagger mx-auto max-w-3xl space-y-4 px-4 pb-12 pt-4 sm:px-7">
        <GeoNotice />
        <div className="relative overflow-hidden rounded-[22px] border-2 border-outline bg-cobalt p-5 text-on-cobalt shadow-hard-3 sm:p-7">
          <div aria-hidden className="dots absolute inset-0 opacity-40" />
          <Shape kind="coin" size={54} i={0} r={-12} className="right-[30%] top-3 hidden sm:block" />
          <Shape kind="block" size={30} i={1} r={16} className="bottom-4 right-[42%] hidden sm:block" />
          <div className="relative flex flex-wrap items-center justify-between gap-5">
            <div className="min-w-0 max-w-[420px]">
              <h1 className="block-type text-[length:clamp(40px,9vw,64px)]">Let&apos;s set you up</h1>
              <p className="mt-4 text-[15px] font-semibold">Three short steps. Nothing here costs anything or moves any money.</p>
            </div>
            <div className="flex items-center gap-3">
              <div className="rounded-full bg-surface text-ink">
                <ProgressRing value={doneCount / 3} size={88} label="Setup progress">
                  <span className="font-display text-[18px] leading-none tabular-nums">
                    {doneCount}/3
                  </span>
                </ProgressRing>
              </div>
              <div className="text-[13px] font-bold leading-snug">
                Step {step} of 3
                <span className="block text-[12px] font-semibold opacity-90">Next up: your first buy</span>
              </div>
            </div>
          </div>
        </div>

        <Step n={1} title="Connect your wallet" done={connected} active={step === 1}>
          <p className="text-[13px] text-muted">
            <LabelTip label="Your wallet is your account." tip="What you buy sits in a vault only your wallet controls." />
          </p>
          <Button className="mt-3" size="lg" disabled={isPending || !connectors[0]} onClick={() => connectors[0] && connect({ connector: connectors[0] })}>
            {isPending ? "Connecting…" : "Connect wallet"}
          </Button>
          {!connectors[0] && <p className="mt-2 text-[13px] text-danger">No wallet found. Install a browser wallet such as MetaMask or Rabby.</p>}
        </Step>

        <Step n={2} title="Prove it is yours" done={signedIn} active={step === 2}>
          <p className="text-[13px] text-muted">Sign one message to create your profile and your {BRAND.name} ID. One free signature, no transaction.</p>
          <Button className="mt-3" size="lg" disabled={session.busy} onClick={session.signIn}>
            {session.busy ? (
              <>
                <Spinner /> Check your wallet…
              </>
            ) : (
              "Sign in with wallet"
            )}
          </Button>
          {session.error && <p className="mt-2 text-[13px] text-danger">{session.error}</p>}
        </Step>

        <Step n={3} title={`Choose how you use ${BRAND.name}`} done={false} active={step === 3}>
          {me && (
            <p className="mb-4 inline-flex flex-wrap items-center gap-2 rounded-[12px] border-2 border-outline bg-brand-soft px-3 py-2 text-[13px] text-ink">
              Your {BRAND.name} ID is <strong className="font-mono font-semibold text-ink">{me.profile.uid}</strong>
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Interface">
            {MODES.map((m) => (
              <Option key={m.id} selected={mode === m.id} onSelect={() => setMode(m.id)} tone={m.id === "personal" ? "grow" : "brand"} icon={m.icon}>
                <span className="font-display text-[24px] leading-none">
                  {m.title}
                </span>
                <span className="mt-1.5 text-[13px] text-muted">{m.text}</span>
                <ul className="mt-3 space-y-1.5 text-[13px] leading-snug text-ink-soft">
                  {m.points.map((pt) => (
                    <li key={pt} className="flex gap-2">
                      <span className="mt-[5px] h-2 w-2 shrink-0 rotate-45 bg-outline" />
                      {pt}
                    </li>
                  ))}
                </ul>
              </Option>
            ))}
          </div>

          {mode === "business" && (
            <div className="mt-5 animate-[var(--animate-fade)]">
              <h3 className="text-[14px] font-extrabold">Which side are you on?</h3>
              <div className="mt-2.5 grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Business role">
                {BUSINESS_ROLES.map((r) => (
                  <Option key={r.id} selected={businessRole === r.id} onSelect={() => setBusinessRole(r.id)} tone="brand" icon={r.icon}>
                    <span className="text-[15px] font-extrabold">{r.title}</span>
                    <span className="mt-1 text-[13px] text-muted">{r.text}</span>
                  </Option>
                ))}
              </div>
            </div>
          )}

          {ownerNeedsName && (
            <div className="mt-5 grid animate-[var(--animate-fade)] gap-4">
              <Field label="Business name" placeholder="Northwind Studio" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
              <label className="block">
                <span className="text-[13px] text-ink-soft">What does it do? (optional)</span>
                <textarea
                  value={description}
                  maxLength={400}
                  rows={3}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="A short description your team will see."
                  className="mt-1.5 w-full rounded-xl border-2 border-outline bg-popover px-3.5 py-2.5 text-base text-ink placeholder:text-muted sm:text-sm"
                />
              </label>
            </div>
          )}

          <fieldset className="mt-5 rounded-[14px] border-2 border-outline bg-popover px-4 py-3">
            <legend className="px-1 text-[13px] font-extrabold">Where you live</legend>
            <label className="flex cursor-pointer items-start gap-3 text-[13px] leading-snug text-ink">
              <input
                type="checkbox"
                required
                className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--cobalt)]"
                checked={attest}
                disabled={geoBlocked}
                onChange={(e) => setAttest(e.target.checked)}
              />
              <span>
                {ATTESTATION_TEXT} <span className="text-muted">(required)</span>
              </span>
            </label>
            <p className="mt-2 text-xs text-muted">
              <LabelTip
                label="Why we ask."
                tip="The tokenized stocks and ETFs on SaveEZ are issued by Robinhood under rules that do not allow offering them to US persons, restrict them in Canada, the UK and Switzerland, and prohibit them in some other countries. Your answer is saved for this wallet on this device."
              />
            </p>
          </fieldset>

          {!database && (
            <div className="mt-4">
              <Notice>Your choice is saved on this device.</Notice>
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button size="lg" disabled={!canFinish || busy} onClick={finish}>
              {busy ? "Saving…" : mode === "business" ? (businessRole === "owner" ? "Open Business: payroll" : "Open Business: my pay") : "Open Personal"}
            </Button>
            <p className="text-xs text-muted">You can switch between Personal and Business at any time.</p>
          </div>
          {error && <p className="mt-3 text-[13px] text-danger">{error}</p>}
        </Step>
      </main>
      <footer className="mx-auto max-w-3xl px-4 pb-8 sm:px-7">
        <SiteNotices />
      </footer>
    </div>
  );
}
