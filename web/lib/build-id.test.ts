import { test } from "node:test";
import assert from "node:assert/strict";
import { buildIdFrom } from "./build-id.ts";

test("build id: the short commit, else the deployment id, else dev", () => {
  assert.equal(buildIdFrom("3431F16abcdef0123456789abcdef0123456789", undefined), "3431f16");
  assert.equal(buildIdFrom(undefined, "dpl_5pfYCsB17PSBSjvuvCFLmncn9PiW"), "dpl_5pfYCsB1");
  assert.equal(buildIdFrom("", ""), "dev");
  assert.equal(buildIdFrom("<script>", "x y"), "dev");
});
