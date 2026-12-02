import { test } from "node:test";
import assert from "node:assert/strict";
import { isExitPath, shouldSendToStart } from "./exit-routes.ts";

test("O-01: exit pages never send a wallet without an account type to /start", () => {
  for (const pathname of ["/sell", "/pay", "/borrow", "/risk", "/invest", "/employer", "/gifts", "/sell/anything"]) {
    assert.equal(isExitPath(pathname), true, pathname);
    assert.equal(shouldSendToStart({ needsSetup: true, readOnly: false, pathname }), false, pathname);
  }
});

test("O-01: other pages still send a wallet that needs setup to /start", () => {
  for (const pathname of ["/dashboard", "/markets", "/research", "/themes"]) {
    assert.equal(shouldSendToStart({ needsSetup: true, readOnly: false, pathname }), true, pathname);
  }
});

test("a finished account, or a read-only view, is never sent to /start", () => {
  assert.equal(shouldSendToStart({ needsSetup: false, readOnly: false, pathname: "/dashboard" }), false);
  assert.equal(shouldSendToStart({ needsSetup: true, readOnly: true, pathname: "/dashboard" }), false);
});

test("prefix look-alikes are not exit pages", () => {
  assert.equal(isExitPath("/seller"), false);
  assert.equal(isExitPath("/payroll-info"), false);
  assert.equal(isExitPath("/"), false);
});
