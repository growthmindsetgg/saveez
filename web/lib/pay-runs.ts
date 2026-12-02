import { payrollAbi } from "./abis.ts";

/**
 * Unclaimed pay and payroll schedules for one address, read in full (red audit P-03, P-04). Pure
 * apart from the injected `client`, so the window logic is unit tested with a fake chain
 * (lib/pay-runs.test.ts). usePortfolio (lib/usePortfolio.ts) calls readPayData.
 *
 * Why: the old reads kept only the newest 60 run ids and the newest 12 schedules. Anyone can create a
 * payroll run or a schedule naming anyone, so 61 tiny runs (or 13 schedules) pushed real, older pay
 * out of "Claim your pay" and out of the total until the employer could reclaim it after 180 days.
 *
 * The approach:
 * - The headline total is Payroll.totalClaimable(employee), which the contract sums over every run.
 *   If that read fails (a list so long the call runs out of gas), the sum of what was read is used and
 *   `claimsComplete` is false.
 * - Run ids are read in pages (runIdsCount + runIdsPage, oldest first), up to MAX_RUN_SCAN ids. Past
 *   that, the oldest half and the newest half are read, so neither old pay nor new pay can be pushed
 *   out by spam in the middle. Every id with claimable > 0 is kept, oldest pay included.
 * - Schedules: an employer's own list is read whole (only the employer can add to it). An employee's
 *   list (anyone can add to it) is read up to MAX_SCHEDULE_SCAN, with the same oldest-plus-newest
 *   window, and ranked, never dropped: active schedules whose employer treasury can pay them come first,
 *   so a real employer whose treasury is briefly empty is still listed, just lower.
 */

export const RUN_PAGE = 500;
export const MAX_RUN_SCAN = 20_000;
export const MAX_SCHEDULE_SCAN = 1_000;
export const MAX_EMPLOYER_SCHEDULES = 5_000;

type Address = `0x${string}`;
type CallResult = { status: "success"; result: unknown } | { status: "failure"; error: unknown };
type Contract = { address: Address; abi: typeof payrollAbi; functionName: string; args?: readonly unknown[] };
/** The one client method used: viem's multicall with allowFailure. */
export type MulticallClient = { multicall: (args: { contracts: readonly Contract[]; allowFailure: true; batchSize?: number }) => Promise<CallResult[]> };

export type Range = { start: number; end: number };

/**
 * Which indexes of a list of `count` items to read when at most `cap` fit: all of them, or the oldest
 * half and the newest half (spam lands in between, never at both ends).
 */
export function scanWindow(count: number, cap: number): Range[] {
  if (count <= 0) return [];
  if (count <= cap) return [{ start: 0, end: count }];
  const oldest = Math.floor(cap / 2);
  return [
    { start: 0, end: oldest },
    { start: count - (cap - oldest), end: count },
  ];
}

/** The ranges cut into pages of at most `page` items, as (start, count) pairs for runIdsPage. */
export function pagesOf(ranges: readonly Range[], page = RUN_PAGE): { start: number; count: number }[] {
  const out: { start: number; count: number }[] = [];
  for (const r of ranges) for (let s = r.start; s < r.end; s += page) out.push({ start: s, count: Math.min(page, r.end - s) });
  return out;
}

/** Items of `list` inside the window (same rule as scanWindow), order kept. */
export function windowed<T>(list: readonly T[], cap: number): T[] {
  return scanWindow(list.length, cap).flatMap((r) => list.slice(r.start, r.end));
}

export type Claim = { runId: bigint; amount: bigint };

/**
 * Every run with pay still to claim, newest first (the order the pages already use; the oldest is last).
 * `unread` counts runs whose claimable read failed: they are not shown as 0, they make the list incomplete.
 */
export function pickClaims(ids: readonly bigint[], amounts: readonly (bigint | undefined)[]): { claims: Claim[]; unread: number } {
  const claims: Claim[] = [];
  let unread = 0;
  ids.forEach((runId, i) => {
    const amount = amounts[i];
    if (amount === undefined) unread++;
    else if (amount > 0n) claims.push({ runId, amount });
  });
  // Unique by run id (a window overlap or a repeated id never counts twice), then newest first.
  const seen = new Set<string>();
  const unique = claims.filter((c) => (seen.has(c.runId.toString()) ? false : (seen.add(c.runId.toString()), true)));
  unique.sort((a, b) => (a.runId < b.runId ? 1 : a.runId > b.runId ? -1 : 0));
  return { claims: unique, unread };
}

export type RawSchedule = {
  id: bigint;
  employer: Address;
  interval: number;
  nextPayAt: number;
  active: boolean;
  total: bigint;
  employees: readonly Address[];
  amounts: readonly bigint[];
  /** True when the employer treasury holds enough for one payday; undefined when the balance could not be read. */
  funded?: boolean;
};

/** Active and funded first, then active but unfunded (or unknown), then paused; oldest id first within each. */
export function rankSchedules<T extends Pick<RawSchedule, "id" | "active" | "funded">>(list: readonly T[]): T[] {
  const rank = (s: T) => (s.active ? (s.funded === true ? 0 : 1) : 2);
  return [...list].sort((a, b) => rank(a) - rank(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const ok = (r: CallResult | undefined): r is { status: "success"; result: unknown } => r?.status === "success";
const big = (r: CallResult | undefined) => (ok(r) && typeof r.result === "bigint" ? r.result : undefined);
const ids = (r: CallResult | undefined) => (ok(r) && Array.isArray(r.result) ? (r.result as bigint[]) : undefined);

export type PayData = {
  claims: Claim[];
  totalClaimable: bigint;
  /** False when some runs could not be read or the list was longer than the scan window. */
  claimsComplete: boolean;
  runCount: number;
  schedules: RawSchedule[];
  schedulesComplete: boolean;
};

/**
 * What the last read learned, kept between polls so spam cannot make every poll re-read everything
 * (red audit R2-C03). Facts that can only stay true are reused: run ids are append-only, and a run's
 * claimable amount only goes down (claim or reclaim), so a 0 stays 0. Amounts above 0 are reused while
 * Payroll.totalClaimable and the run count are unchanged (any claim, reclaim or new run changes one of
 * them), so nothing real can be hidden by the cache. Schedules are re-read when their id lists change,
 * and otherwise at most every SCHEDULE_REFRESH_MS.
 */
export type PayCache = {
  key?: string;
  /** Run ids read so far, oldest first (index i is the employee's i-th run). Only for lists inside the scan window. */
  runIds: bigint[];
  /** Last claimable amount per run id (string key). */
  amounts: Map<string, bigint>;
  lastTotal?: bigint;
  lastCount?: number;
  scheduleKey?: string;
  schedulesAt?: number;
  schedules?: RawSchedule[];
};

export const SCHEDULE_REFRESH_MS = 120_000;

export function emptyPayCache(): PayCache {
  return { runIds: [], amounts: new Map() };
}

/**
 * How often to poll, by size: a normal person (a few runs and schedules) every 20 s, a list that looks
 * like spam less often, so a flood cannot turn into a steady storm of reads (R2-C03).
 */
export function payRefreshMs(d: Pick<PayData, "runCount" | "schedules"> | undefined): number {
  const size = (d?.runCount ?? 0) + (d?.schedules.length ?? 0) * 5;
  if (size > 5_000) return 300_000;
  if (size > 500) return 60_000;
  return 20_000;
}

/** Reads every unclaimed run and every schedule of the address (see the file comment for the windows and PayCache). */
export async function readPayData(client: MulticallClient, payroll: Address, who: Address, cache: PayCache = emptyPayCache(), now = Date.now()): Promise<PayData> {
  const P = (functionName: string, args?: readonly unknown[]): Contract => ({ address: payroll, abi: payrollAbi, functionName, args });
  const many = (contracts: Contract[]) => (contracts.length ? client.multicall({ contracts, allowFailure: true, batchSize: 32_768 }) : Promise.resolve([] as CallResult[]));

  const key = payroll.toLowerCase() + ":" + who.toLowerCase();
  if (cache.key !== key) Object.assign(cache, emptyPayCache(), { key, lastTotal: undefined, lastCount: undefined, scheduleKey: undefined, schedulesAt: undefined, schedules: undefined });

  const head = await many([P("runIdsCount", [who]), P("totalClaimable", [who]), P("schedulesOfEmployee", [who]), P("schedulesOfEmployer", [who])]);
  if (!ok(head[0]) && !ok(head[2]) && !ok(head[3])) throw new Error("Could not read payroll.");

  // ---- runs
  let runIds: bigint[] = [];
  let runCount = 0;
  let complete = true;
  let cacheableIds = false;
  const count = big(head[0]);
  // Fewer runs than cached can only mean a different chain (a restarted fork, another deployment):
  // forget everything learned, so a cached 0 can never hide pay (round 2 review).
  if (count !== undefined && Number(count) < cache.runIds.length) Object.assign(cache, emptyPayCache(), { key, lastTotal: undefined, lastCount: undefined, scheduleKey: undefined, schedulesAt: undefined, schedules: undefined });
  if (count !== undefined) {
    runCount = Number(count);
    if (runCount <= MAX_RUN_SCAN && cache.runIds.length <= runCount) {
      // Inside the window: only the new ids are read (ids never change once written).
      const known = cache.runIds.length;
      const fresh: bigint[] = [];
      let pagesOk = true;
      const pages = await many(pagesOf([{ start: known, end: runCount }]).map((p) => P("runIdsPage", [who, BigInt(p.start), BigInt(p.count)])));
      for (const r of pages) {
        const got = ids(r);
        if (got) fresh.push(...got);
        else pagesOk = false;
      }
      if (!pagesOk) complete = false;
      runIds = [...cache.runIds, ...(pagesOk ? fresh : [])];
      cacheableIds = pagesOk;
    } else {
      const windowRanges = scanWindow(runCount, MAX_RUN_SCAN);
      if (runCount > MAX_RUN_SCAN) complete = false;
      const pages = await many(pagesOf(windowRanges).map((p) => P("runIdsPage", [who, BigInt(p.start), BigInt(p.count)])));
      for (const r of pages) {
        const got = ids(r);
        if (got) runIds.push(...got);
        else complete = false;
      }
    }
  } else {
    // A Payroll without paged reads: the whole list in one call.
    const [all] = await many([P("runIdsOf", [who])]);
    const got = ids(all);
    if (!got) complete = false;
    runIds = windowed(got ?? [], MAX_RUN_SCAN);
    runCount = got?.length ?? 0;
    if (runCount > MAX_RUN_SCAN) complete = false;
  }

  const contractTotal = big(head[1]);
  if (contractTotal === undefined) complete = false;
  // Nothing claimed, reclaimed or added since the last poll: every amount above 0 is still exact.
  const unchanged = contractTotal !== undefined && cache.lastTotal === contractTotal && cache.lastCount === runCount;
  const toRead = runIds.filter((id) => {
    const last = cache.amounts.get(id.toString());
    if (last === 0n) return false; // a claimable amount never grows back
    return !(unchanged && last !== undefined);
  });
  const readAmounts = (await many(toRead.map((id) => P("claimable", [id, who])))).map(big);
  const fresh = new Map(toRead.map((id, i) => [id.toString(), readAmounts[i]]));
  const amounts = runIds.map((id) => {
    const k = id.toString();
    return fresh.has(k) ? fresh.get(k) : cache.amounts.get(k);
  });
  const picked = pickClaims(runIds, amounts);
  if (picked.unread > 0) complete = false;
  const listed = picked.claims.reduce((a, c) => a + c.amount, 0n);

  // ---- schedules
  const asEmployee = ids(head[2]) ?? [];
  const asEmployer = ids(head[3]) ?? [];
  let schedulesComplete = ok(head[2]) && ok(head[3]) && asEmployee.length <= MAX_SCHEDULE_SCAN && asEmployer.length <= MAX_EMPLOYER_SCHEDULES;
  const wanted = Array.from(new Set([...windowed(asEmployer, MAX_EMPLOYER_SCHEDULES), ...windowed(asEmployee, MAX_SCHEDULE_SCAN)].map((x) => x.toString()))).map(BigInt);
  const scheduleKey = wanted.join(",");
  const scheduleFresh = !!cache.schedules && cache.scheduleKey === scheduleKey && cache.schedulesAt !== undefined && now - cache.schedulesAt < SCHEDULE_REFRESH_MS;
  let schedules: RawSchedule[];
  let schedulesRead = true;
  if (scheduleFresh) {
    schedules = cache.schedules!.map((x) => ({ ...x }));
  } else {
    const reads = await many(wanted.map((id) => P("getSchedule", [id])));
    schedules = [];
    wanted.forEach((id, i) => {
      const r = reads[i];
      if (!ok(r)) {
        schedulesRead = false;
        return;
      }
      const s = r.result as readonly [Address, number, number, boolean, bigint, readonly Address[], readonly bigint[]];
      schedules.push({ id, employer: s[0], interval: Number(s[1]), nextPayAt: Number(s[2]), active: s[3], total: s[4], employees: s[5], amounts: s[6] });
    });
    const employers = Array.from(new Set(schedules.map((s) => s.employer.toLowerCase()))) as Address[];
    const balances = await many(employers.map((e) => P("employerBalance", [e])));
    const balanceOf = new Map(employers.map((e, i) => [e, big(balances[i])]));
    for (const s of schedules) {
      const bal = balanceOf.get(s.employer.toLowerCase() as Address);
      s.funded = bal === undefined ? undefined : bal >= s.total;
    }
  }
  if (!schedulesRead) schedulesComplete = false;

  // Commit what was learned only now, after every read of this poll came back.
  if (cacheableIds) cache.runIds = runIds;
  for (const [k, v] of fresh) if (v !== undefined) cache.amounts.set(k, v);
  cache.lastTotal = picked.unread === 0 ? contractTotal : undefined;
  cache.lastCount = runCount;
  if (!scheduleFresh && schedulesRead) {
    cache.scheduleKey = scheduleKey;
    cache.schedulesAt = now;
    cache.schedules = schedules.map((x) => ({ ...x }));
  }

  return {
    claims: picked.claims,
    // The contract's own sum covers every run; never less than what is listed.
    totalClaimable: contractTotal !== undefined && contractTotal >= listed ? contractTotal : listed,
    claimsComplete: complete,
    runCount,
    schedules: rankSchedules(schedules),
    schedulesComplete,
  };
}
