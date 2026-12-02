import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_RUN_SCAN, MAX_SCHEDULE_SCAN, pagesOf, pickClaims, rankSchedules, readPayData, scanWindow, windowed, type MulticallClient } from "./pay-runs.ts";

type Addr = `0x${string}`;
const PAYROLL = "0x00000000000000000000000000000000000000aa" as Addr;
const ME = "0x00000000000000000000000000000000000bEEf2" as Addr;
const BOSS = "0x0000000000000000000000000000000000000b05" as Addr;
const SPAMMER = "0x000000000000000000000000000000000000dead" as Addr;

type Sched = { employer: Addr; active: boolean; total: bigint; employees: Addr[]; amounts: bigint[] };
type Chain = {
  runs: bigint[];
  claimable: Map<string, bigint>;
  schedules: Map<string, Sched>;
  employeeSchedules: bigint[];
  employerSchedules: bigint[];
  balances: Map<string, bigint>;
  fail?: Set<string>;
  calls?: string[];
};

const ok = (result: unknown) => ({ status: "success" as const, result });

/** A fake Payroll behind viem's multicall shape (allowFailure: true). */
function fake(chain: Chain): MulticallClient {
  return {
    multicall: async ({ contracts }) =>
      contracts.map((c) => {
        chain.calls?.push(c.functionName);
        if (chain.fail?.has(c.functionName)) return { status: "failure" as const, error: new Error("reverted") };
        const a = (c.args ?? []) as unknown[];
        switch (c.functionName) {
          case "runIdsCount":
            return ok(BigInt(chain.runs.length));
          case "runIdsPage": {
            const start = Number(a[1]);
            const count = Number(a[2]);
            return ok(chain.runs.slice(start, start + count));
          }
          case "runIdsOf":
            return ok(chain.runs);
          case "totalClaimable":
            return ok(chain.runs.reduce((s, id) => s + (chain.claimable.get(id.toString()) ?? 0n), 0n));
          case "claimable":
            return ok(chain.claimable.get(String(a[0])) ?? 0n);
          case "schedulesOfEmployee":
            return ok(chain.employeeSchedules);
          case "schedulesOfEmployer":
            return ok(chain.employerSchedules);
          case "getSchedule": {
            const s = chain.schedules.get(String(a[0]))!;
            return ok([s.employer, 604800, 1_900_000_000, s.active, s.total, s.employees, s.amounts]);
          }
          case "employerBalance":
            return ok(chain.balances.get(String(a[0]).toLowerCase()) ?? 0n);
          default:
            return { status: "failure" as const, error: new Error(`unknown ${c.functionName}`) };
        }
      }),
  };
}

function chainWith(n: number, realPay: Map<number, bigint>, spam = 1n): Chain {
  const runs = Array.from({ length: n }, (_, i) => BigInt(i + 1));
  const claimable = new Map(runs.map((id) => [id.toString(), realPay.get(Number(id)) ?? spam]));
  return { runs, claimable, schedules: new Map(), employeeSchedules: [], employerSchedules: [], balances: new Map() };
}

test("P-03: after 61 runs naming a person, the oldest unclaimed pay is still listed and counted", async () => {
  // Run 1 is real pay (1,000 USDG). Runs 2..61 are 1-unit spam.
  const chain = chainWith(61, new Map([[1, 1_000_000_000n]]));
  const d = await readPayData(fake(chain), PAYROLL, ME);
  assert.equal(d.claims.length, 61);
  // Newest first, so the oldest (the real pay) is last, never cut off.
  assert.equal(d.claims.at(-1)!.runId, 1n);
  assert.equal(d.claims.at(-1)!.amount, 1_000_000_000n);
  assert.equal(d.totalClaimable, 1_000_000_000n + 60n);
  assert.equal(d.claimsComplete, true);
});

test("P-03: claimed runs drop out, the total comes from Payroll.totalClaimable", async () => {
  const chain = chainWith(
    5,
    new Map([
      [2, 0n],
      [4, 0n],
      [5, 7n],
    ]),
    3n,
  );
  const d = await readPayData(fake(chain), PAYROLL, ME);
  assert.deepEqual(
    d.claims.map((c) => c.runId),
    [5n, 3n, 1n],
  );
  assert.equal(d.totalClaimable, 13n);
});

test("P-03: run ids are read in pages, and a failed claimable read is not shown as 0", async () => {
  const chain = chainWith(1_200, new Map([[1, 50n]]), 0n);
  chain.calls = [];
  const d = await readPayData(fake(chain), PAYROLL, ME);
  assert.equal(chain.calls.filter((f) => f === "runIdsPage").length, 3);
  assert.equal(d.runCount, 1_200);
  assert.deepEqual(d.claims, [{ runId: 1n, amount: 50n }]);

  const broken = chainWith(3, new Map([[1, 9n]]));
  broken.fail = new Set(["claimable"]);
  const b = await readPayData(fake(broken), PAYROLL, ME);
  assert.equal(b.claimsComplete, false);
  assert.deepEqual(b.claims, []);
  // The contract's own total still counts everything.
  assert.equal(b.totalClaimable, 11n);
});

test("P-03: without the paged reads (older Payroll) the whole list is read", async () => {
  const chain = chainWith(70, new Map([[1, 5n]]), 0n);
  chain.fail = new Set(["runIdsCount"]);
  const d = await readPayData(fake(chain), PAYROLL, ME);
  assert.deepEqual(d.claims, [{ runId: 1n, amount: 5n }]);
});

test("spam far past the scan window keeps both the oldest and the newest runs", () => {
  const ranges = scanWindow(MAX_RUN_SCAN + 5_000, MAX_RUN_SCAN);
  assert.equal(ranges[0].start, 0);
  assert.equal(ranges.at(-1)!.end, MAX_RUN_SCAN + 5_000);
  assert.equal(
    ranges.reduce((s, r) => s + r.end - r.start, 0),
    MAX_RUN_SCAN,
  );
  assert.deepEqual(scanWindow(0, 10), []);
  assert.deepEqual(pagesOf([{ start: 0, end: 1_001 }], 500), [
    { start: 0, count: 500 },
    { start: 500, count: 500 },
    { start: 1_000, count: 1 },
  ]);
  assert.deepEqual(windowed([1, 2, 3, 4, 5, 6], 4), [1, 2, 5, 6]);
});

test("pickClaims: unique, newest first, unread counted", () => {
  const r = pickClaims([1n, 2n, 3n, 2n], [5n, undefined, 0n, 5n]);
  assert.deepEqual(r.claims, [
    { runId: 2n, amount: 5n },
    { runId: 1n, amount: 5n },
  ]);
  assert.equal(r.unread, 1);
});

test("P-04: the 13th schedule does not push out the first, and spam schedules rank below real ones", async () => {
  const chain = chainWith(0, new Map());
  // The employer's own 13 schedules: all listed.
  for (let i = 1; i <= 13; i++) {
    chain.schedules.set(String(i), { employer: ME, active: true, total: 10n, employees: [BOSS], amounts: [10n] });
    chain.employerSchedules.push(BigInt(i));
  }
  // As an employee: one real schedule (#100, funded), then 40 spam schedules from an empty treasury.
  chain.schedules.set("100", { employer: BOSS, active: true, total: 500n, employees: [ME], amounts: [500n] });
  chain.employeeSchedules.push(100n);
  for (let i = 101; i <= 140; i++) {
    chain.schedules.set(String(i), { employer: SPAMMER, active: true, total: 1n, employees: [ME], amounts: [1n] });
    chain.employeeSchedules.push(BigInt(i));
  }
  chain.balances.set(ME.toLowerCase(), 1_000n);
  chain.balances.set(BOSS.toLowerCase(), 500n);
  const d = await readPayData(fake(chain), PAYROLL, ME);
  const mine = d.schedules.filter((s) => s.employer.toLowerCase() === ME.toLowerCase());
  assert.equal(mine.length, 13);
  assert.ok(mine.some((s) => s.id === 1n));
  const paying = d.schedules.filter((s) => s.employees.some((e) => e.toLowerCase() === ME.toLowerCase()));
  assert.equal(paying.length, 41);
  // The real, funded schedule comes before every unfunded spam schedule.
  assert.equal(paying[0].id, 100n);
  assert.equal(paying[0].funded, true);
  assert.ok(paying.slice(1).every((s) => s.funded === false));
});

test("P-04: a real employer with a briefly empty treasury is ranked lower, never dropped", () => {
  const ranked = rankSchedules([
    { id: 3n, active: false, funded: true },
    { id: 2n, active: true, funded: false },
    { id: 1n, active: true, funded: true },
    { id: 4n, active: true, funded: undefined },
  ]);
  assert.deepEqual(
    ranked.map((s) => s.id),
    [1n, 2n, 4n, 3n],
  );
});

test("an employee list longer than the window is marked incomplete and keeps the oldest", async () => {
  const chain = chainWith(0, new Map());
  for (let i = 1; i <= MAX_SCHEDULE_SCAN + 2; i++) {
    chain.schedules.set(String(i), { employer: SPAMMER, active: true, total: 1n, employees: [ME], amounts: [1n] });
    chain.employeeSchedules.push(BigInt(i));
  }
  const d = await readPayData(fake(chain), PAYROLL, ME);
  assert.equal(d.schedulesComplete, false);
  assert.equal(d.schedules.length, MAX_SCHEDULE_SCAN);
  assert.ok(d.schedules.some((s) => s.id === 1n));
});

test("a dead payroll read throws, so the page shows an error instead of an empty list", async () => {
  const chain = chainWith(2, new Map());
  chain.fail = new Set(["runIdsCount", "schedulesOfEmployee", "schedulesOfEmployer"]);
  await assert.rejects(readPayData(fake(chain), PAYROLL, ME));
});

test("R2-C03: with the cache, an unchanged list re-reads only the head (no run pages, no claimable calls)", async () => {
  const { emptyPayCache } = await import("./pay-runs.ts");
  // 5,000 dust runs plus one real one.
  const chain = chainWith(5_000, new Map([[1, 1_000_000_000n]]));
  const cache = emptyPayCache();
  chain.calls = [];
  const first = await readPayData(fake(chain), PAYROLL, ME, cache, 0);
  assert.equal(first.claims.length, 5_000);
  assert.ok(chain.calls.filter((f) => f === "claimable").length === 5_000);
  chain.calls = [];
  const second = await readPayData(fake(chain), PAYROLL, ME, cache, 1_000);
  assert.equal(chain.calls.filter((f) => f === "claimable").length, 0);
  assert.equal(chain.calls.filter((f) => f === "runIdsPage").length, 0);
  assert.equal(chain.calls.filter((f) => f === "getSchedule").length, 0);
  // Nothing hidden: same claims, same total.
  assert.deepEqual(second.claims, first.claims);
  assert.equal(second.totalClaimable, first.totalClaimable);
});

test("R2-C03: a claim (total changes) re-reads the open amounts; a new run reads only its page; zeros are never re-read", async () => {
  const { emptyPayCache } = await import("./pay-runs.ts");
  const chain = chainWith(4, new Map([[2, 0n]]), 5n);
  const cache = emptyPayCache();
  await readPayData(fake(chain), PAYROLL, ME, cache, 0);
  // Run 3 is claimed.
  chain.claimable.set("3", 0n);
  chain.calls = [];
  const afterClaim = await readPayData(fake(chain), PAYROLL, ME, cache, 1_000);
  // Runs 1, 3 and 4 were open and are re-read; run 2 was already 0 and is not.
  assert.equal(chain.calls.filter((f) => f === "claimable").length, 3);
  assert.deepEqual(
    afterClaim.claims.map((x) => x.runId),
    [4n, 1n],
  );
  // A new run 5 with real pay.
  chain.runs.push(5n);
  chain.claimable.set("5", 70n);
  chain.calls = [];
  const afterNew = await readPayData(fake(chain), PAYROLL, ME, cache, 2_000);
  assert.equal(chain.calls.filter((f) => f === "runIdsPage").length, 1);
  assert.deepEqual(
    afterNew.claims.map((x) => x.runId),
    [5n, 4n, 1n],
  );
  assert.equal(afterNew.totalClaimable, 80n);
});

test("R2-C03: schedules are re-read when their ids change, otherwise at most every 2 minutes", async () => {
  const { emptyPayCache, SCHEDULE_REFRESH_MS } = await import("./pay-runs.ts");
  const chain = chainWith(0, new Map());
  chain.schedules.set("1", { employer: BOSS, active: true, total: 5n, employees: [ME], amounts: [5n] });
  chain.employeeSchedules.push(1n);
  const cache = emptyPayCache();
  await readPayData(fake(chain), PAYROLL, ME, cache, 0);
  chain.calls = [];
  await readPayData(fake(chain), PAYROLL, ME, cache, 10_000);
  assert.equal(chain.calls.filter((f) => f === "getSchedule").length, 0);
  chain.schedules.set("2", { employer: BOSS, active: true, total: 5n, employees: [ME], amounts: [5n] });
  chain.employeeSchedules.push(2n);
  chain.calls = [];
  const more = await readPayData(fake(chain), PAYROLL, ME, cache, 20_000);
  assert.equal(chain.calls.filter((f) => f === "getSchedule").length, 2);
  assert.equal(more.schedules.length, 2);
  chain.calls = [];
  await readPayData(fake(chain), PAYROLL, ME, cache, 20_000 + SCHEDULE_REFRESH_MS + 1);
  assert.equal(chain.calls.filter((f) => f === "getSchedule").length, 2);
});

test("R2-C03: big lists poll less often", async () => {
  const { payRefreshMs } = await import("./pay-runs.ts");
  assert.equal(payRefreshMs(undefined), 20_000);
  assert.equal(payRefreshMs({ runCount: 10, schedules: [] }), 20_000);
  assert.equal(payRefreshMs({ runCount: 1_000, schedules: [] }), 60_000);
  assert.equal(payRefreshMs({ runCount: 10_000, schedules: [] }), 300_000);
});
