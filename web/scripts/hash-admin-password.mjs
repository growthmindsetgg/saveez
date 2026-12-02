#!/usr/bin/env node
/**
 * Makes the ADMIN_PASSWORD_HASH line for the admin portal (docs/ADMIN.md).
 *
 *   cd web
 *   node scripts/hash-admin-password.mjs
 *
 * Type the password twice (nothing is shown while you type), then copy the printed line into
 * ADMIN_PASSWORD_HASH in Vercel. The password is read from the keyboard or from piped input, never
 * from the command line, so it does not end up in your shell history. Only the hash is printed.
 *
 * Format: scrypt:N:r:p:<salt base64url>:<hash base64url>  (the same as lib/server/analytics/password.ts).
 */
import { randomBytes, scrypt as scryptCb } from "node:crypto";
import { pathToFileURL } from "node:url";

export const PARAMS = { N: 32768, r: 8, p: 1, keyLength: 32, saltLength: 16 };
export const MIN_LENGTH = 12;
export const MAX_LENGTH = 512;

/** The hash line for `password` (NFKC-normalized, like the server). */
export function hashPassword(password, params = PARAMS) {
  const salt = randomBytes(PARAMS.saltLength);
  const { N, r, p } = params;
  return new Promise((resolve, reject) =>
    scryptCb(password.normalize("NFKC"), salt, PARAMS.keyLength, { N, r, p, maxmem: 128 * N * r * 2 + 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(`scrypt:${N}:${r}:${p}:${salt.toString("base64url")}:${key.toString("base64url")}`),
    ),
  );
}

/** Strips exactly one trailing line break (PowerShell pipes add CRLF). */
export const stripOneNewline = (s) => s.replace(/\r?\n$/, "");

/** Reads one line from a terminal without showing it. */
function readHidden(prompt) {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    process.stderr.write(prompt);
    let value = "";
    input.setRawMode(true);
    input.resume();
    input.setEncoding("utf8");
    const done = (err) => {
      input.setRawMode(false);
      input.pause();
      input.removeListener("data", onData);
      process.stderr.write("\n");
      if (err) reject(err);
      else resolve(value);
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") return done();
        if (ch === "\u0003") return done(new Error("Cancelled."));
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else if (ch >= " ") value += ch;
      }
    };
    input.on("data", onData);
  });
}

async function readPiped() {
  let data = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    data += chunk;
    if (data.length > MAX_LENGTH + 2) break;
  }
  return stripOneNewline(data);
}

async function main() {
  if (process.argv.length > 2) {
    process.stderr.write("Do not pass the password on the command line. Run the script and type it when asked.\n");
    process.exit(2);
  }
  let password;
  if (process.stdin.isTTY) {
    password = await readHidden("Admin password: ");
    const again = await readHidden("Type it again: ");
    if (password !== again) {
      process.stderr.write("The two passwords are different. Nothing was printed.\n");
      process.exit(1);
    }
  } else {
    password = await readPiped();
  }
  if (password.length < MIN_LENGTH || password.length > MAX_LENGTH) {
    process.stderr.write(`Use ${MIN_LENGTH} to ${MAX_LENGTH} characters. Nothing was printed.\n`);
    process.exit(1);
  }
  const line = await hashPassword(password);
  process.stderr.write("Copy this line into ADMIN_PASSWORD_HASH (Vercel > Settings > Environment Variables):\n");
  process.stdout.write(`${line}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    process.stderr.write(`${e instanceof Error ? e.message : "Failed."}\n`);
    process.exit(1);
  });
}
