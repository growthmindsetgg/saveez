import { test } from "node:test";
import assert from "node:assert/strict";
import { ADDR, DEPLOYMENT } from "../../contracts.ts";
import { pointsContracts } from "./addresses.ts";

test("the points job reads its addresses from the deployment record and never scores SaveEZ's own addresses", () => {
  const c = pointsContracts();
  assert.ok(c, "the test deployment is deployed");
  assert.equal(c.addresses.router, ADDR.router.toLowerCase());
  assert.equal(c.addresses.payroll, ADDR.payroll.toLowerCase());
  assert.equal(c.factory, ADDR.factory.toLowerCase());
  for (const a of [c.addresses.router, c.addresses.sellRouter, c.addresses.payroll, c.factory]) assert.ok(c.excluded.has(a), a);
  // The keeper and the fee recipient never score either, when the record names them.
  for (const k of ["keeper", "feeRecipient"]) if (typeof DEPLOYMENT[k] === "string" && /^0x[0-9a-fA-F]{40}$/.test(DEPLOYMENT[k] as string)) assert.ok(c.excluded.has((DEPLOYMENT[k] as string).toLowerCase()), k);
  // No zero address in the exclusion list, and every entry is lower case.
  for (const a of c.excluded) assert.ok(a === a.toLowerCase() && !/^0x0{40}$/.test(a), a);
});
