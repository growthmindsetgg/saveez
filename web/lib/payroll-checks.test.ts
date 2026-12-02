import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_SCHEDULE_EMPLOYEES, RECLAIM_AFTER_SECONDS, everyPhrase, reclaimableAt, sameTeam, scheduleName, scheduleProblem } from "./payroll-checks.ts";
import { intervalLabel } from "./format.ts";

test("a daily schedule is called weekdays, because the keeper pays on weekdays only (audit P-07)", () => {
  assert.equal(scheduleName(86_400, intervalLabel), "Weekdays");
  assert.equal(scheduleName(604_800, intervalLabel), "Weekly");
  assert.equal(everyPhrase(86_400, intervalLabel), "every weekday");
  assert.equal(everyPhrase(604_800, intervalLabel), "every week");
  assert.equal(everyPhrase(2_592_000, intervalLabel), "every 30 days");
  assert.equal(everyPhrase(1_209_600, intervalLabel), "every 2 weeks");
});

test("schedule problems: nobody, too many people, no money", () => {
  assert.equal(scheduleProblem(0, 0n), "Add your team first.");
  assert.match(scheduleProblem(MAX_SCHEDULE_EMPLOYEES + 1, 5n)!, /up to 200 people/);
  assert.match(scheduleProblem(3, 0n)!, /above zero/);
  assert.equal(scheduleProblem(1, 1n), undefined);
  assert.equal(scheduleProblem(MAX_SCHEDULE_EMPLOYEES, 1n), undefined);
});

test("same team: same wallets and amounts in any order and case, so a second press is caught (audit P-10)", () => {
  const a = { employees: ["0xAbC0000000000000000000000000000000000001", "0x0000000000000000000000000000000000000002"], amounts: [5n, 7n] };
  const b = { employees: ["0x0000000000000000000000000000000000000002", "0xabc0000000000000000000000000000000000001"], amounts: [7n, 5n] };
  assert.ok(sameTeam(a, b));
  assert.ok(!sameTeam(a, { ...b, amounts: [7n, 6n] }));
  assert.ok(!sameTeam(a, { employees: [a.employees[0]], amounts: [5n] }));
});

test("pay nobody claimed can be taken back after 180 days", () => {
  assert.equal(RECLAIM_AFTER_SECONDS, 180 * 86_400);
  assert.equal(reclaimableAt(1_000), 1_000 + 180 * 86_400);
});
