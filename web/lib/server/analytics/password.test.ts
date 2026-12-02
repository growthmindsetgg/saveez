import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { hashPassword, parsePasswordHash, verifyPassword } from "./password.ts";
// The team's CLI (scripts/hash-admin-password.mjs) must produce lines the server accepts.
import { hashPassword as cliHash, stripOneNewline } from "../../../scripts/hash-admin-password.mjs";

// A random password per run: no real password is ever written into the tests.
const PASSWORD = randomBytes(18).toString("base64url");
const FAST = { N: 16384, r: 8, p: 1 };

test("a hash line verifies the right password and refuses others", async () => {
  const line = await hashPassword(PASSWORD, FAST);
  assert.match(line, /^scrypt:16384:8:1:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]{43}$/);
  const parsed = parsePasswordHash(line);
  assert.ok(parsed);
  assert.equal(await verifyPassword(PASSWORD, parsed), true);
  assert.equal(await verifyPassword(`${PASSWORD}x`, parsed), false);
  assert.equal(await verifyPassword("", parsed), false);
  assert.equal(await verifyPassword("a".repeat(513), parsed), false);
});

test("each hash has its own salt", async () => {
  assert.notEqual(await hashPassword(PASSWORD, FAST), await hashPassword(PASSWORD, FAST));
});

test("the CLI's line is accepted by the server, with the default cost", async () => {
  const line = await cliHash(PASSWORD);
  assert.match(line, /^scrypt:32768:8:1:/);
  const parsed = parsePasswordHash(line);
  assert.ok(parsed);
  assert.equal(await verifyPassword(PASSWORD, parsed), true);
});

test("dollar-separated lines (standard base64) are accepted too", async () => {
  const [, N, r, p, salt, hash] = (await hashPassword(PASSWORD, FAST)).split(":");
  const std = (s: string) => Buffer.from(s, "base64url").toString("base64");
  const parsed = parsePasswordHash(`scrypt$${N}$${r}$${p}$${std(salt)}$${std(hash)}`);
  assert.ok(parsed);
  assert.equal(await verifyPassword(PASSWORD, parsed), true);
});

test("out-of-range or malformed parameters are refused", () => {
  const salt = Buffer.alloc(16, 1).toString("base64url");
  const hash = Buffer.alloc(32, 2).toString("base64url");
  assert.equal(parsePasswordHash(undefined), null);
  assert.equal(parsePasswordHash(""), null);
  assert.equal(parsePasswordHash(`bcrypt:16384:8:1:${salt}:${hash}`), null);
  assert.equal(parsePasswordHash(`scrypt:1024:8:1:${salt}:${hash}`), null); // too cheap
  assert.equal(parsePasswordHash(`scrypt:30000:8:1:${salt}:${hash}`), null); // not a power of two
  assert.equal(parsePasswordHash(`scrypt:1048576:32:1:${salt}:${hash}`), null); // too much memory
  assert.equal(parsePasswordHash(`scrypt:16384:8:1:${Buffer.alloc(8).toString("base64url")}:${hash}`), null); // short salt
  assert.equal(parsePasswordHash(`scrypt:16384:8:1:${salt}`), null);
  assert.ok(parsePasswordHash(`scrypt:16384:8:1:${salt}:${hash}`));
});

test("the CLI strips exactly one trailing line break from piped input", () => {
  assert.equal(stripOneNewline("secret\r\n"), "secret");
  assert.equal(stripOneNewline("secret\n"), "secret");
  assert.equal(stripOneNewline("secret\n\n"), "secret\n");
  assert.equal(stripOneNewline(" secret "), " secret ");
});
