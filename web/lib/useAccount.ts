"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccount, useSignMessage } from "wagmi";
import { buildSignInMessage } from "./signin";
import { shortAddr } from "./format";
import { refreshAll } from "./refresh";
import { businessInput, firstProblem, type BusinessInput } from "./business";
import { useWallet } from "./useWallet";
import { normalizeSalary } from "./team-salary";

/** An API error with the server's machine-readable code ("backend_not_configured", "sign_in_required", ...). */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const b = body as { error?: string; code?: string };
    throw new ApiError(b.error ?? "Something went wrong.", res.status, b.code);
  }
  return body as T;
}

/**
 * The account database session. Signing in is one free wallet signature (no transaction).
 * `configured` is false when the database has not been connected, and everything that
 * needs it switches itself off.
 */
export function useSession() {
  const { address } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const session = useQuery({
    queryKey: ["session"],
    queryFn: () => api<{ configured: boolean; address: string | null }>("/api/session"),
    staleTime: 30_000,
  });

  const signedIn = !!address && session.data?.address === address.toLowerCase();

  const signIn = useCallback(async () => {
    if (!address) return false;
    setBusy(true);
    setError(undefined);
    try {
      // A single-use code from the server, signed together with this site's name and the chain.
      const { nonce } = await api<{ nonce: string }>("/api/session/nonce", { method: "POST" });
      const message = buildSignInMessage({
        address,
        domain: window.location.host,
        uri: window.location.origin,
        nonce,
        issuedAt: new Date(),
      });
      const signature = await signMessageAsync({ message });
      await api("/api/session", { method: "POST", body: JSON.stringify({ message, signature }) });
      await refreshAll(queryClient);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message.split("\n")[0] : "Could not sign in.");
      return false;
    } finally {
      setBusy(false);
    }
  }, [address, signMessageAsync, queryClient]);

  return { configured: session.data?.configured ?? false, loading: session.isLoading, signedIn, signIn, busy, error };
}

/**
 * Display names for a set of wallets: the business name if the wallet owns a business, else the
 * person's chosen name, else a shortened address. Also exposes each wallet's unique ID.
 */
export function useNames(wallets: (string | undefined)[]) {
  const list = Array.from(new Set(wallets.filter((w): w is string => !!w).map((w) => w.toLowerCase()))).sort();
  const key = list.join(",");
  const people = useQuery({
    queryKey: ["names", key],
    queryFn: () =>
      api<{ configured: boolean; profiles: Record<string, string>; ids: Record<string, string> }>(`/api/profile?wallets=${key}`),
    enabled: list.length > 0,
    staleTime: 60_000,
  });
  const firms = useQuery({
    queryKey: ["businesses", key],
    queryFn: () =>
      api<{ configured: boolean; businesses: Record<string, { name: string; description: string }> }>(`/api/business?wallets=${key}`),
    enabled: list.length > 0,
    staleTime: 60_000,
  });
  const profiles = people.data?.profiles ?? {};
  const ids = people.data?.ids ?? {};
  const businesses = firms.data?.businesses ?? {};
  const nameOf = (wallet?: string) => (wallet ? profiles[wallet.toLowerCase()] : undefined);
  const idOf = (wallet?: string) => (wallet ? ids[wallet.toLowerCase()] : undefined);
  const businessOf = (wallet?: string) => (wallet ? businesses[wallet.toLowerCase()] : undefined);
  const display = (wallet?: string) => businessOf(wallet)?.name ?? (nameOf(wallet) ? `@${nameOf(wallet)}` : shortAddr(wallet));
  return { nameOf, idOf, businessOf, display, configured: people.data?.configured ?? false };
}

export async function saveUsername(username: string) {
  return api<{ username: string }>("/api/profile", { method: "POST", body: JSON.stringify({ username }) });
}

export type TeamMember = {
  wallet: string;
  name: string;
  role: string;
  salary: string;
  status?: "invited" | "accepted";
  /** Saved on this device but not yet in the account (its copy after sign-in failed). Show a "Not saved to your account" badge (red audit R2-A08). */
  notSaved?: boolean;
};
/** A new team member: by wallet address, or by SaveEZ ID (`id`, resolved on the server; needs the database). */
export type NewMember = { wallet?: string; id?: string; name: string; role: string; salary: string };

/**
 * An employer's team list. Saved in the account database when it is connected and the employer
 * is signed in. Otherwise it is kept in this browser only, so payroll still works without it.
 */
export function useTeam(employer: string | undefined, useDatabase: boolean) {
  const queryClient = useQueryClient();
  const key = employer ? `saveez-team-${employer.toLowerCase()}` : undefined;
  const [local, setLocal] = useState<TeamMember[]>([]);

  useEffect(() => {
    // Reads this employer's list from browser storage once the address is known (an external store).
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one read per address, never loops
    if (!key) return setLocal([]);
    try {
      setLocal(JSON.parse(window.localStorage.getItem(key) ?? "[]"));
    } catch {
      setLocal([]);
    }
  }, [key]);

  const remote = useQuery({
    queryKey: ["team", employer?.toLowerCase()],
    queryFn: async () => {
      const r = await api<{
        employees: { employee_wallet: string; name: string; role: string; salary_usdc: number; status: "invited" | "accepted" }[];
      }>("/api/employees");
      return r.employees.map((e) => ({
        wallet: e.employee_wallet,
        name: e.name,
        role: e.role,
        salary: String(Number(e.salary_usdc)),
        status: e.status,
      }));
    },
    enabled: !!employer && useDatabase,
  });

  // With the database: the account's list, plus anyone still only on this device (their copy failed),
  // marked notSaved so they are never silently hidden (red audit R2-A08).
  const remoteList = remote.data ?? [];
  const remoteWallets = new Set(remoteList.map((m) => m.wallet.toLowerCase()));
  const team = useDatabase ? [...remoteList, ...local.filter((m) => !remoteWallets.has(m.wallet.toLowerCase())).map((m) => ({ ...m, notSaved: true }))] : local;
  const [copyError, setCopyError] = useState<string>();

  // Red audit P-06: people added while signed out ("Saved on this device until you sign in") are copied
  // to the account database once it answers, then the device copy is cleared. Once per employer; a
  // failed copy keeps the device list so nothing is lost and it is tried again on the next visit.
  const copying = useRef<string | null>(null);
  useEffect(() => {
    if (!useDatabase || !key || !remote.isSuccess || local.length === 0 || copying.current === key) return;
    copying.current = key;
    const known = new Set((remote.data ?? []).map((m) => m.wallet.toLowerCase()));
    const missing = local.filter((m) => !known.has(m.wallet.toLowerCase()));
    void (async () => {
      const failed: TeamMember[] = [];
      for (const m of missing) {
        // The salary as the database accepts it ("$100" -> "100", ".5" -> "0.5"); R2-A08.
        const salary = normalizeSalary(m.salary);
        if (!salary) {
          failed.push(m);
          continue;
        }
        try {
          await api("/api/employees", { method: "POST", body: JSON.stringify({ wallet: m.wallet, name: m.name, role: m.role, salary }) });
        } catch {
          failed.push(m);
        }
      }
      if (missing.length > 0) await queryClient.invalidateQueries({ queryKey: ["team"] });
      // Keep only the people whose copy failed on this device; they stay listed with notSaved.
      try {
        if (failed.length === 0) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, JSON.stringify(failed));
      } catch {
        /* private window: nothing stored to update */
      }
      setLocal(failed);
      setCopyError(failed.length > 0 ? `${failed.length} ${failed.length === 1 ? "person is" : "people are"} saved on this device only and could not be added to your account. Check the salary and save again.` : undefined);
    })();
  }, [useDatabase, key, remote.isSuccess, remote.data, local, queryClient]);

  const writeLocal = useCallback(
    (next: TeamMember[]) => {
      setLocal(next);
      try {
        if (key) window.localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* private window: the list lasts until the page is closed */
      }
    },
    [key],
  );

  /** Add someone, or update them if they are already on the list (their invited or accepted status is kept). */
  const save = useCallback(
    async (member: NewMember) => {
      const body = { name: member.name, role: member.role, salary: normalizeSalary(member.salary) ?? member.salary, ...(member.id ? { id: member.id } : { wallet: member.wallet }) };
      if (useDatabase) {
        await api("/api/employees", { method: "POST", body: JSON.stringify(body) });
        await queryClient.invalidateQueries({ queryKey: ["team"] });
      } else if (key) {
        if (!member.wallet) throw new Error("Without the SaveEZ database, add people by wallet address.");
        const wallet = member.wallet;
        // Stored in the plain form, so a later copy to the account database never fails on "$100" (R2-A08).
        const salary = normalizeSalary(member.salary) ?? member.salary;
        const next = [...local.filter((m) => m.wallet.toLowerCase() !== wallet.toLowerCase()), { wallet, name: member.name, role: member.role, salary }];
        writeLocal(next);
      }
    },
    [useDatabase, key, local, queryClient, writeLocal],
  );

  /** Change the name, role or salary of someone on the list. */
  const update = useCallback(
    async (wallet: string, fields: { name?: string; role?: string; salary?: string }) => {
      if (useDatabase) {
        await api("/api/employees", { method: "PATCH", body: JSON.stringify({ wallet, ...fields }) });
        await queryClient.invalidateQueries({ queryKey: ["team"] });
      } else if (key) {
        writeLocal(local.map((m) => (m.wallet.toLowerCase() === wallet.toLowerCase() ? { ...m, ...fields } : m)));
      }
    },
    [useDatabase, key, local, queryClient, writeLocal],
  );

  const remove = useCallback(
    async (wallet: string) => {
      if (useDatabase) {
        await api(`/api/employees?wallet=${wallet}`, { method: "DELETE" });
        await queryClient.invalidateQueries({ queryKey: ["team"] });
      } else if (key) {
        writeLocal(local.filter((m) => m.wallet.toLowerCase() !== wallet.toLowerCase()));
      }
    },
    [useDatabase, key, local, queryClient, writeLocal],
  );

  return {
    team,
    save,
    update,
    remove,
    loading: useDatabase && remote.isLoading,
    error: useDatabase && remote.error ? (remote.error as Error).message : copyError,
    saved: useDatabase ? "database" : "browser",
  };
}

export function useAttendance(enabled: boolean) {
  const queryClient = useQueryClient();
  const q = useQuery({
    queryKey: ["attendance"],
    queryFn: () =>
      api<{ today: string; since: string; mine: string[]; team: Record<string, string[]> }>("/api/attendance?days=14"),
    enabled,
  });
  const checkIn = useCallback(async () => {
    await api("/api/attendance", { method: "POST" });
    await queryClient.invalidateQueries({ queryKey: ["attendance"] });
  }, [queryClient]);
  return { data: q.data, loading: q.isLoading, checkIn };
}

/** The last `n` days as YYYY-MM-DD, oldest first, ending today (UTC). Empty until the page is in the browser. */
export function useLastDays(n: number) {
  const [days, setDays] = useState<string[]>([]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- dates only exist in the browser (no hydration mismatch); runs once per n
    setDays(Array.from({ length: n }, (_, i) => new Date(Date.now() - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10)));
  }, [n]);
  return days;
}

// ------------------------------------------------------------------ account type, business, invitations

/** A business profile as the owner sees it (lib/server/team-handlers.ts businessView). */
export type BusinessProfile = {
  name: string;
  description: string;
  website: string;
  /** Country of registration, ISO 3166-1 alpha-2 ("DE"). Null for profiles saved before it was asked. */
  country?: string | null;
  industry: string | null;
  teamSize: string | null;
  payRhythm: string | null;
};

export type Membership = { employer: string; businessName: string | null; businessDescription?: string; role: string; status: "invited" | "accepted" };

export type Me = {
  profile: { wallet: string; uid: string; username: string | null; account_type: "individual" | "business" | null };
  business: BusinessProfile | null;
  memberships: Membership[];
};

export type Role = "individual" | "owner" | "employee";
/** The two interfaces. Personal = investing for yourself. Business = running payroll or being paid by one. */
export type Mode = "personal" | "business";

const MODE_KEY = (address: string) => `saveez-mode-${address.toLowerCase()}`;
/** Which side of a business this wallet chose: "owner" or "employee". Saved explicitly, never guessed. */
const ROLE_KEY = (address: string) => `saveez-business-role-${address.toLowerCase()}`;
type BusinessRole = "owner" | "employee";
const MODE_EVENT = "saveez-mode";

/** The mode remembered on this device, used when the account database is off or before it answers. */
function useLocalMode(address: string | undefined) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [businessRole, setBusinessRole] = useState<BusinessRole | null>(null);
  // Which address the stored choice was read for. On connect the address changes before the
  // effect runs, so "loaded" must belong to this address, or the app briefly thinks no choice
  // was made and sends the person back to /start.
  const [loadedFor, setLoadedFor] = useState<string | undefined | null>(null);
  useEffect(() => {
    const read = () => {
      try {
        const v = address ? window.localStorage.getItem(MODE_KEY(address)) : null;
        setMode(v === "personal" || v === "business" ? v : null);
        const r = address ? window.localStorage.getItem(ROLE_KEY(address)) : null;
        setBusinessRole(r === "owner" || r === "employee" ? r : null);
      } catch {
        setMode(null);
        setBusinessRole(null);
      }
      setLoadedFor(address);
    };
    read();
    window.addEventListener(MODE_EVENT, read);
    return () => window.removeEventListener(MODE_EVENT, read);
  }, [address]);
  const loaded = loadedFor === address;
  return { mode: loaded ? mode : null, businessRole: loaded ? businessRole : null, loaded };
}

export function rememberMode(address: string | undefined, mode: Mode, businessRole?: BusinessRole) {
  if (!address) return;
  try {
    window.localStorage.setItem(MODE_KEY(address), mode);
    if (businessRole) window.localStorage.setItem(ROLE_KEY(address), businessRole);
  } catch {
    /* private window: the choice simply is not remembered on this device */
  }
  window.dispatchEvent(new Event(MODE_EVENT));
}

/**
 * Where each interface opens (audit ON-7): business owners on /employer (Payroll), team members on
 * /pay (Payday: invitations and pay to claim), everyone else on /dashboard.
 * Call it as homeFor(mode, role) (shell, /start) or with the role alone: homeFor("employee").
 */
export function homeFor(modeOrRole: Mode | Role | undefined, role?: Role): string {
  // With a mode, the mode decides (no mode yet = Home). Only a role string on its own counts as a role.
  const r: Role | undefined =
    modeOrRole === "personal"
      ? "individual"
      : modeOrRole === "business"
        ? role === "owner"
          ? "owner"
          : "employee"
        : modeOrRole === "individual" || modeOrRole === "owner" || modeOrRole === "employee"
          ? modeOrRole
          : undefined;
  if (r === "owner") return "/employer";
  if (r === "employee") return "/pay";
  return "/dashboard";
}

/**
 * Who the connected wallet is on SaveEZ, and which interface it uses.
 * - `ready` is false until we know (so screens do not flash the wrong thing).
 * - `needsSetup` is true only when a connected wallet has never picked Personal or Business, on
 *   the profile or on this device. An expired sign-in no longer sends people back to /start: the
 *   choice remembered on this device is used, and sign-in is asked for only where it is needed.
 * - `business` is the wallet's business profile from the database, or from this device when the
 *   database is off or the wallet is not signed in (useBusinessProfile). Prefer it to `me.business`,
 *   which has no country.
 * - The business side (owner or team member) is saved as chosen, never guessed from whether the
 *   wallet once created a business. On a new device with no saved choice, a wallet with a business
 *   profile opens as the owner.
 */
export function useAccountState() {
  // Stays connected while a "Switch wallet" request is open (red audit R2-A01, lib/useWallet.ts).
  const { address, isConnected } = useWallet();
  const session = useSession();
  const local = useLocalMode(address);
  const me = useQuery({
    queryKey: ["me", address?.toLowerCase()],
    queryFn: () => api<Me>("/api/me"),
    enabled: session.configured && session.signedIn,
    staleTime: 15_000,
  });
  const type = me.data?.profile.account_type ?? null;
  const saved: Mode | null = type === "individual" ? "personal" : type === "business" ? "business" : null;
  // The choice made on this device wins; the profile fills in on a new device.
  const mode: Mode | undefined = local.mode ?? saved ?? undefined;
  // The business side as chosen; only a wallet with no saved choice falls back to its business profile.
  const businessRole: "owner" | "employee" = local.businessRole ?? (me.data?.business ? "owner" : "employee");
  const role: Role | undefined = mode === "personal" ? "individual" : mode === "business" ? businessRole : undefined;
  const ready = local.loaded && !session.loading && (!session.signedIn || !me.isLoading);
  // Also copies a business profile kept on this device to the database after sign-in (once).
  const profile = useBusinessProfile();
  return {
    address,
    isConnected,
    session,
    me: me.data,
    /** The business profile from the database or, without it, from this device (with its country). */
    business: profile.business,
    businessSource: profile.source,
    mode,
    role,
    businessRole,
    ready,
    needsSetup: isConnected && ready && !mode,
  };
}

/** Switch interface. Saves to the profile when signed in, and always on this device. */
export function useSwitchMode() {
  const queryClient = useQueryClient();
  return useCallback(
    async (address: string | undefined, mode: Mode, signedIn: boolean) => {
      rememberMode(address, mode);
      if (signedIn) {
        await saveAccountType(mode === "personal" ? "individual" : "business");
        // The saved choice wins over this device's, so wait for the fresh profile before moving on.
        await queryClient.refetchQueries({ queryKey: ["me"] });
      }
    },
    [queryClient],
  );
}

export const saveAccountType = (accountType: "individual" | "business") =>
  api<{ accountType: string }>("/api/me", { method: "POST", body: JSON.stringify({ accountType }) });

// ------------------------------------------------------------------ business profile (database or this device)

export type BusinessSource = "database" | "device";
type LocalBusiness = { profile: BusinessProfile; savedAt: number };

const BUSINESS_KEY = (address: string) => `saveez-business-${address.toLowerCase()}`;
const BUSINESS_EVENT = "saveez-business";

function readLocalBusiness(address: string | undefined): LocalBusiness | null {
  if (!address) return null;
  try {
    const raw = JSON.parse(window.localStorage.getItem(BUSINESS_KEY(address)) ?? "null") as LocalBusiness | null;
    return raw && typeof raw.profile?.name === "string" ? raw : null;
  } catch {
    return null;
  }
}

function writeLocalBusiness(address: string, entry: LocalBusiness | null) {
  try {
    if (entry) window.localStorage.setItem(BUSINESS_KEY(address), JSON.stringify(entry));
    else window.localStorage.removeItem(BUSINESS_KEY(address));
  } catch {
    /* private window: the profile lasts until the page is closed */
  }
  window.dispatchEvent(new Event(BUSINESS_EVENT));
}

/** The request body for a saved profile (unset choices left out, so they keep the database's value). */
function profileToInput(b: BusinessProfile): BusinessInput {
  return {
    name: b.name,
    description: b.description,
    website: b.website,
    ...(b.country ? { country: b.country } : {}),
    ...(b.industry ? { industry: b.industry as BusinessInput["industry"] } : {}),
    ...(b.teamSize ? { teamSize: b.teamSize as BusinessInput["teamSize"] } : {}),
    ...(b.payRhythm ? { payRhythm: b.payRhythm as BusinessInput["payRhythm"] } : {}),
  };
}

/** Same rules as the server (lib/business.ts businessInput), then kept in this browser. */
function saveBusinessOnDevice(address: string, input: BusinessInput): BusinessProfile {
  const parsed = businessInput.safeParse(input);
  if (!parsed.success) throw new ApiError(firstProblem(parsed.error), 400, "invalid_input");
  const v = parsed.data;
  const prev = readLocalBusiness(address)?.profile;
  const profile: BusinessProfile = {
    name: v.name,
    description: v.description ?? prev?.description ?? "",
    website: v.website ?? prev?.website ?? "",
    country: v.country ?? prev?.country ?? null,
    industry: v.industry ?? prev?.industry ?? null,
    teamSize: v.teamSize ?? prev?.teamSize ?? null,
    payRhythm: v.payRhythm ?? prev?.payRhythm ?? null,
  };
  writeLocalBusiness(address, { profile, savedAt: Date.now() });
  return profile;
}

/**
 * Register or update a business. Fields left out keep their saved value.
 *
 * - `saveBusiness(input)`: the database only (PUT /api/business, needs sign-in). Throws ApiError
 *   (`backend_not_configured`, `sign_in_required`, `invalid_input`, ...) as before.
 * - `saveBusiness(input, { address })`: the database when it is connected and the wallet is signed
 *   in. Otherwise the profile is checked with the same rules and kept on this device, then copied to
 *   the database once that wallet signs in (useBusinessProfile does it, and never overwrites a
 *   profile the database already has). `savedTo` says which happened.
 */
export async function saveBusiness(input: BusinessInput, where?: { address?: string }): Promise<{ business: BusinessProfile | null; savedTo: BusinessSource }> {
  try {
    const r = await api<{ business: BusinessProfile | null }>("/api/business", { method: "PUT", body: JSON.stringify(input) });
    // Drops a device copy (the database now has the profile) and, either way, tells every
    // useBusinessProfile to refetch, so no page keeps showing "Register your business".
    if (where?.address && readLocalBusiness(where.address)) writeLocalBusiness(where.address, null);
    else window.dispatchEvent(new Event(BUSINESS_EVENT));
    return { business: r.business, savedTo: "database" };
  } catch (e) {
    const offline = e instanceof ApiError && (e.code === "backend_not_configured" || e.code === "sign_in_required");
    if (!offline || !where?.address) throw e;
    return { business: saveBusinessOnDevice(where.address, input), savedTo: "device" };
  }
}

/** This wallet's profile as kept on this device, re-read whenever saveBusiness writes it. */
function useLocalBusiness(address: string | undefined) {
  const [entry, setEntry] = useState<LocalBusiness | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | undefined | null>(null);
  useEffect(() => {
    const read = () => {
      setEntry(readLocalBusiness(address));
      setLoadedFor(address);
    };
    read();
    window.addEventListener(BUSINESS_EVENT, read);
    return () => window.removeEventListener(BUSINESS_EVENT, read);
  }, [address]);
  const loaded = loadedFor === address;
  return { entry: loaded ? entry : null, loaded };
}

/** Wallets whose device copy is being sent to the database right now (one upload per wallet). */
const syncing = new Set<string>();

/**
 * The connected wallet's business profile: from the database when it is connected and the wallet is
 * signed in, otherwise from this device. After sign-in a profile kept on this device is copied to the
 * database once, only when the database has none for that wallet; when the database already has one,
 * the database wins and the device copy is dropped.
 */
export function useBusinessProfile() {
  const { address } = useAccount();
  const session = useSession();
  const queryClient = useQueryClient();
  const local = useLocalBusiness(address);
  const fromDatabase = !!address && session.configured && session.signedIn;
  const remote = useQuery({
    queryKey: ["business", address?.toLowerCase()],
    queryFn: () => api<{ configured: boolean; business: BusinessProfile | null }>("/api/business"),
    enabled: fromDatabase,
    staleTime: 15_000,
  });
  const remoteBusiness = remote.data?.business;
  const localEntry = local.entry;

  // A save anywhere (this page, /start, another hook) refetches the database copy at once.
  useEffect(() => {
    const refetch = () => void queryClient.invalidateQueries({ queryKey: ["business"] });
    window.addEventListener(BUSINESS_EVENT, refetch);
    return () => window.removeEventListener(BUSINESS_EVENT, refetch);
  }, [queryClient]);

  useEffect(() => {
    if (!fromDatabase || !address || !remote.isSuccess) return;
    if (remoteBusiness) {
      if (localEntry) writeLocalBusiness(address, null);
      return;
    }
    const key = address.toLowerCase();
    if (!localEntry || syncing.has(key)) return;
    syncing.add(key);
    api("/api/business", { method: "PUT", body: JSON.stringify(profileToInput(localEntry.profile)) })
      .then(async () => {
        writeLocalBusiness(address, null);
        await Promise.all([queryClient.invalidateQueries({ queryKey: ["business"] }), queryClient.invalidateQueries({ queryKey: ["me"] })]);
      })
      .catch(() => {
        /* stays on this device and is tried again on the next visit */
      })
      .finally(() => syncing.delete(key));
  }, [fromDatabase, address, remote.isSuccess, remoteBusiness, localEntry, queryClient]);

  const business: BusinessProfile | null = fromDatabase && remoteBusiness ? remoteBusiness : (localEntry?.profile ?? null);
  const source: BusinessSource | null = fromDatabase && remoteBusiness ? "database" : localEntry ? "device" : null;
  const loading = session.loading || !local.loaded || (fromDatabase && remote.isLoading);
  return { business, source, loading, error: fromDatabase && remote.error ? (remote.error as Error).message : undefined };
}

export type Person = { wallet: string; uid: string | null; username: string | null };

export const searchPeople = (q: string) => api<{ people: Person[]; hint?: string }>(`/api/people?q=${encodeURIComponent(q)}`);

export const answerInvite = (employer: string, action: "accept" | "decline") =>
  api<{ ok: boolean }>("/api/memberships", { method: "POST", body: JSON.stringify({ employer, action }) });
