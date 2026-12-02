import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanClaims, deviceClaimsKey, mergeClaims, missingOnServer, parseClaimIds, readDeviceClaims, writeDeviceClaims, type KeyValueStorage } from "./claims.ts";

const W = "0x" + "Ab".repeat(20);
const memory = (): KeyValueStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};

test("claim ids: known badges only, deduplicated, whole request refused on any unknown id", () => {
  assert.deepEqual(parseClaimIds({ badges: ["autopilot", "first-buy", "autopilot"] }), ["first-buy", "autopilot"]);
  assert.deepEqual(parseClaimIds({ badge: "gifter" }), ["gifter"]);
  assert.equal(parseClaimIds({ badges: ["autopilot", "free-money"] }), null);
  assert.equal(parseClaimIds({ badges: [] }), null);
  assert.equal(parseClaimIds({ badges: "autopilot" }), null);
  assert.equal(parseClaimIds(null), null);
  assert.equal(parseClaimIds({ badges: Array(100).fill("autopilot") }), null);
});

test("merge keeps the first claim time and drops junk", () => {
  const a = { autopilot: "2026-12-02T00:00:00Z" };
  const b = { autopilot: "2026-11-30T00:00:00Z", gifter: "2026-12-01T00:00:00Z", nope: "2026-12-01T00:00:00Z", earner: "not a date" };
  assert.deepEqual(mergeClaims(a, b), { autopilot: "2026-11-30T00:00:00Z", gifter: "2026-12-01T00:00:00Z" });
  assert.deepEqual(cleanClaims(["autopilot"]), {});
  assert.deepEqual(cleanClaims("x"), {});
});

test("device fallback: idempotent, first time kept, keyed by network and lowercase wallet", () => {
  const s = memory();
  const first = writeDeviceClaims(s, 46630, W, ["autopilot"], "2026-12-01T00:00:00.000Z");
  assert.deepEqual(first, { autopilot: "2026-12-01T00:00:00.000Z" });
  const again = writeDeviceClaims(s, 46630, W, ["autopilot", "gifter"], "2026-12-02T00:00:00.000Z");
  assert.deepEqual(again, { autopilot: "2026-12-01T00:00:00.000Z", gifter: "2026-12-02T00:00:00.000Z" });
  assert.deepEqual(readDeviceClaims(s, 46630, W.toLowerCase()), again);
  assert.ok(s.data.has(deviceClaimsKey(46630, W)));
  // Another network sees nothing: test-money claims never show on mainnet.
  assert.deepEqual(readDeviceClaims(s, 4663, W), {});
  // Unknown ids are never stored.
  writeDeviceClaims(s, 46630, W, ["nope"], "2026-12-03T00:00:00.000Z");
  assert.deepEqual(Object.keys(readDeviceClaims(s, 46630, W)).sort(), ["autopilot", "gifter"]);
});

test("device fallback survives blocked or broken storage", () => {
  const blocked: KeyValueStorage = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  assert.deepEqual(readDeviceClaims(blocked, 46630, W), {});
  // The claim still shows for this visit.
  assert.deepEqual(writeDeviceClaims(blocked, 46630, W, ["gifter"], "2026-12-01T00:00:00.000Z"), { gifter: "2026-12-01T00:00:00.000Z" });
  const s = memory();
  s.setItem(deviceClaimsKey(46630, W), "{not json");
  assert.deepEqual(readDeviceClaims(s, 46630, W), {});
  assert.deepEqual(readDeviceClaims(null, 46630, W), {});
  assert.deepEqual(readDeviceClaims(s, 46630, "not-a-wallet"), {});
});

test("claims made on this device before sign-in are the ones sent up", () => {
  assert.deepEqual(missingOnServer({ autopilot: "a", gifter: "b" }, { autopilot: "c" }), ["gifter"]);
  assert.deepEqual(missingOnServer({}, { autopilot: "c" }), []);
});
