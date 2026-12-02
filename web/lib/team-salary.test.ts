import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeSalary } from "./team-salary.ts";

test("R2-A08: salaries typed with $, a leading or trailing dot or thousands commas are stored plainly", () => {
  assert.equal(normalizeSalary("$100"), "100");
  assert.equal(normalizeSalary(" $ 1,250.50 "), "1250.5");
  assert.equal(normalizeSalary(".5"), "0.5");
  assert.equal(normalizeSalary("12."), "12");
  assert.equal(normalizeSalary("007"), "7");
  assert.equal(normalizeSalary("0.000001"), "0.000001");
});

test("R2-A08: anything that is not a salary stays undefined", () => {
  for (const bad of ["", "abc", "-5", "1,5", "1.0000001", "1e6", "1234567890", "12.5.1"]) assert.equal(normalizeSalary(bad), undefined, bad);
});
