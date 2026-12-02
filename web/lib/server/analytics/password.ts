import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";

/**
 * The admin password check (docs/ADMIN.md). The plaintext password is never stored anywhere: the
 * server only knows ADMIN_PASSWORD_HASH, made with scripts/hash-admin-password.mjs.
 *
 * Format: `scrypt:N:r:p:<salt base64url>:<hash base64url>`. Colons, not dollar signs, because Next's
 * .env loader expands `$name` (a `$` line pasted into .env.local would silently change). A line with
 * `$` separators (`scrypt$N$r$p$salt$hash`, standard or url-safe base64) is accepted too, for values
 * set directly in Vercel.
 *
 * Parameters read from the environment are bounded, so a wrong value cannot make each login cost
 * gigabytes of memory.
 */

export type ParsedHash = { N: number; r: number; p: number; salt: Buffer; hash: Buffer };

export const DEFAULT_PARAMS = { N: 32768, r: 8, p: 1, keyLength: 32, saltLength: 16 } as const;
/** The longest password accepted, so a huge body cannot be hashed. */
export const MAX_PASSWORD_LENGTH = 512;

const b64 = (s: string) => (/^[A-Za-z0-9+/_-]+={0,2}$/.test(s) ? Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64") : null);

export function parsePasswordHash(line: string | undefined): ParsedHash | null {
  const raw = line?.trim();
  if (!raw || raw.length > 400) return null;
  const parts = raw.includes("$") ? raw.split("$") : raw.split(":");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const [, nRaw, rRaw, pRaw, saltRaw, hashRaw] = parts;
  if (![nRaw, rRaw, pRaw].every((x) => /^\d{1,8}$/.test(x))) return null;
  const N = Number(nRaw);
  const r = Number(rRaw);
  const p = Number(pRaw);
  // N a power of two between 2^14 and 2^20; memory 128 * N * r stays at most 256 MB.
  if (N < 16384 || N > 1048576 || (N & (N - 1)) !== 0) return null;
  if (r < 1 || r > 32 || p < 1 || p > 16 || 128 * N * r > 256 * 1024 * 1024) return null;
  const salt = b64(saltRaw);
  const hash = b64(hashRaw);
  if (!salt || !hash || salt.length < 16 || salt.length > 64 || hash.length < 16 || hash.length > 64) return null;
  return { N, r, p, salt, hash };
}

function scrypt(password: string, salt: Buffer, keyLength: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => scryptCb(password.normalize("NFKC"), salt, keyLength, opts, (err, key) => (err ? reject(err) : resolve(key))));
}

const options = (h: { N: number; r: number; p: number }): ScryptOptions => ({ N: h.N, r: h.r, p: h.p, maxmem: 128 * h.N * h.r * 2 + 1024 * 1024 });

/** Constant-time check of `password` against a parsed hash. Async, so the server keeps serving meanwhile. */
export async function verifyPassword(password: string, parsed: ParsedHash): Promise<boolean> {
  if (typeof password !== "string" || !password.length || password.length > MAX_PASSWORD_LENGTH) return false;
  const derived = await scrypt(password, parsed.salt, parsed.hash.length, options(parsed));
  return derived.length === parsed.hash.length && timingSafeEqual(derived, parsed.hash);
}

/** A new hash line (the same format scripts/hash-admin-password.mjs prints). Used by the tests. */
export async function hashPassword(password: string, params: { N?: number; r?: number; p?: number } = {}): Promise<string> {
  const N = params.N ?? DEFAULT_PARAMS.N;
  const r = params.r ?? DEFAULT_PARAMS.r;
  const p = params.p ?? DEFAULT_PARAMS.p;
  const salt = randomBytes(DEFAULT_PARAMS.saltLength);
  const key = await scrypt(password, salt, DEFAULT_PARAMS.keyLength, options({ N, r, p }));
  return `scrypt:${N}:${r}:${p}:${salt.toString("base64url")}:${key.toString("base64url")}`;
}
