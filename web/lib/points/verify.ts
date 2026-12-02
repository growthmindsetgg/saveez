import { canonicalJson } from "./hash.ts";
import { hadRecurringBuy, streakPriorFromSets, type Breakdown } from "./score.ts";

/**
 * The pure parts of scripts/verify-points.mjs: reading its arguments, turning stored rows back into the
 * scorer's streak input, and comparing a stored epoch with a recomputation from the chain. No network, no
 * clock, so they are unit tested. The script (the thin wrapper) does the fetching.
 */

export type VerifyArgs = { network: string | null; epoch: number; api: string | null; file: string | null; rpc: string | null };

const USAGE = "Usage: node scripts/verify-points.mjs --epoch N [--network robinhood-testnet|robinhood] [--api https://site] [--file export.json] [--rpc https://rpc]";

/** Reads `--name value` pairs. Returns an error text (with the usage line) instead of throwing. */
export function parseArgs(argv: readonly string[]): { ok: true; args: VerifyArgs } | { ok: false; error: string } {
  const known = new Set(["--network", "--epoch", "--api", "--file", "--rpc"]);
  const map = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (!known.has(k)) return { ok: false, error: `Unknown option ${k}. ${USAGE}` };
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) return { ok: false, error: `${k} needs a value. ${USAGE}` };
    map.set(k, v);
    i++;
  }
  const epochText = map.get("--epoch");
  const epoch = Number(epochText);
  if (epochText === undefined || !Number.isInteger(epoch) || epoch < 0) return { ok: false, error: `--epoch must be a whole number, 0 or more. ${USAGE}` };
  const api = map.get("--api") ?? null;
  const file = map.get("--file") ?? null;
  if (!api && !file) return { ok: false, error: `Give the stored epoch with --api (the site) or --file (an export). ${USAGE}` };
  if (api && !/^https?:\/\//.test(api)) return { ok: false, error: `--api must start with http:// or https://. ${USAGE}` };
  return { ok: true, args: { network: map.get("--network") ?? null, epoch, api: api ? api.replace(/\/+$/, "") : null, file, rpc: map.get("--rpc") ?? null } };
}

export type StoredRow = { wallet: string; points: number; breakdown: Breakdown };

/**
 * The scorer's streak input, rebuilt from the stored rows of the earlier epochs (most recent first, at most 4),
 * never from the rows being verified: an inflated `prior` in the epoch under test changes nothing here.
 */
export function streakPriorFromEpochs(previous: readonly (readonly StoredRow[])[]): Map<string, number> {
  const sets = previous.map((rows) => new Set(rows.filter((r) => r.breakdown && hadRecurringBuy(r.breakdown)).map((r) => r.wallet.toLowerCase())));
  return streakPriorFromSets(sets);
}

export type Check = { name: string; ok: boolean; stored: unknown; recomputed: unknown };

export type EpochFacts = { rulesVersion: number; fromBlock: number | null; toBlock: number | null; eventsHash: string | null; scoresHash: string | null; inputsHash?: string | null; flagsHash?: string | null };

/** Compares what is stored with what a recomputation gave (the caller passes the code's own RULES_VERSION as the recomputed one). `ok` only when every check passes. */
export function compareEpoch(stored: EpochFacts, recomputed: EpochFacts): { ok: boolean; checks: Check[] } {
  const entries: [string, unknown, unknown][] = [
    ["rules version", stored.rulesVersion, recomputed.rulesVersion],
    ["first block", stored.fromBlock, recomputed.fromBlock],
    ["last block", stored.toBlock, recomputed.toBlock],
    ["events hash", stored.eventsHash, recomputed.eventsHash],
    ["scores hash", stored.scoresHash, recomputed.scoresHash],
    // An epoch stored before this hash existed has none: nothing to compare.
    ...(stored.inputsHash ? ([["inputs hash (rules, exclusion list, epoch 0, streak)", stored.inputsHash, recomputed.inputsHash ?? null]] as [string, unknown, unknown][]) : []),
    // The flags the cluster detector set (a reviewer's decisions are not in it). An epoch stored before it existed has none.
    ...(stored.flagsHash ? ([["flags hash (cluster detector)", stored.flagsHash, recomputed.flagsHash ?? null]] as [string, unknown, unknown][]) : []),
  ];
  const checks = entries.map(([name, a, b]) => ({ name, ok: a === b, stored: a, recomputed: b }));
  return { ok: checks.every((c) => c.ok), checks };
}

export type RowDiff = { missing: string[]; extra: string[]; different: { wallet: string; stored: number; recomputed: number; sameBreakdown: boolean }[] };

/** Which wallets are missing from the recomputation, extra in it, or scored differently. Sorted by wallet. */
export function diffRows(stored: readonly StoredRow[], recomputed: readonly StoredRow[]): RowDiff {
  const a = new Map(stored.map((r) => [r.wallet.toLowerCase(), r]));
  const b = new Map(recomputed.map((r) => [r.wallet.toLowerCase(), r]));
  const missing = [...a.keys()].filter((w) => !b.has(w)).sort();
  const extra = [...b.keys()].filter((w) => !a.has(w)).sort();
  const different: RowDiff["different"] = [];
  for (const [w, s] of a) {
    const r = b.get(w);
    if (!r) continue;
    const sameBreakdown = canonicalJson(s.breakdown) === canonicalJson(r.breakdown);
    if (s.points !== r.points || !sameBreakdown) different.push({ wallet: w, stored: s.points, recomputed: r.points, sameBreakdown });
  }
  different.sort((x, y) => (x.wallet < y.wallet ? -1 : 1));
  return { missing, extra, different };
}
