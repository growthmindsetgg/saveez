import { createHash } from "node:crypto";
import type { ChainEvent } from "./events.ts";
import { byPosition } from "./events.ts";
import type { ScoreRow } from "./score.ts";
import type { ClusterFlag } from "./cluster.ts";
import { CLUSTER, CLUSTER_RULES_VERSION } from "./rules.ts";

/**
 * Canonical JSON and the two hashes stored with every epoch (docs/POINTS-PROGRAM.md 2.5):
 * - events_hash: the decoded events the score was computed from (plus the two small lookups the scorer reads);
 * - scores_hash: the wallet, points and breakdown of every row.
 * The track label is server data (the agent prepare log) and is NOT in the hash, so anyone can recompute
 * the hashes from the chain alone. Server and Node only (node:crypto); the page does not import this file.
 */

/** JSON with sorted object keys and bigint as decimal strings: the same value always gives the same text. */
export function canonicalJson(value: unknown): string {
  const walk = (v: unknown): unknown => {
    if (typeof v === "bigint") return v.toString();
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v as object).sort()) {
        const x = (v as Record<string, unknown>)[k];
        if (x !== undefined) out[k] = walk(x);
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(walk(value));
}

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export type HashContext = {
  runEmployer?: ReadonlyMap<string, string>;
  giftInfo?: ReadonlyMap<string, { sender: string; usd: bigint }>;
};

const entries = <V>(m: ReadonlyMap<string, V> | undefined) => [...(m ?? [])].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

export function eventsHash(events: readonly ChainEvent[], ctx: HashContext = {}): string {
  // inputHash is server-side data for the track label and is never part of the hash.
  const list = events.map(({ inputHash: _unused, ...e }) => { void _unused; return e; }).sort(byPosition);
  return sha256(canonicalJson({ events: list, runEmployer: entries(ctx.runEmployer), giftInfo: entries(ctx.giftInfo) }));
}

/** The part of a row that the hash covers. */
export const hashedRow = (r: Pick<ScoreRow, "wallet" | "points" | "breakdown">) => ({ wallet: r.wallet, points: r.points, breakdown: r.breakdown });

export function scoresHash(rows: readonly Pick<ScoreRow, "wallet" | "points" | "breakdown">[]): string {
  const list = rows.map(hashedRow).sort((a, b) => (a.wallet < b.wallet ? -1 : a.wallet > b.wallet ? 1 : 0));
  return sha256(canonicalJson(list));
}

/**
 * The settings an epoch was scored with, hashed and stored (points_epochs.inputs_hash): the rules version, the
 * list of addresses that never score, epoch 0 and each wallet's streak input. A verifier recomputes it, so a
 * different exclusion list, a POINTS_EPOCH0 change or an inflated streak input shows up as a difference.
 */
export function inputsHash(i: { rulesVersion: number; excluded: Iterable<string>; zero: number; streakPrior: ReadonlyMap<string, number> }): string {
  // The cluster rules (version and thresholds) are inputs too: they decide which wallets are flagged.
  return sha256(canonicalJson({ rulesVersion: i.rulesVersion, cluster: { v: CLUSTER_RULES_VERSION, ...CLUSTER }, excluded: [...i.excluded].map((a) => a.toLowerCase()).sort(), zero: i.zero, streakPrior: entries(i.streakPrior) }));
}

/**
 * Hash of what the cluster detector produced (the flags the JOB set: wallet and machine-readable reason), stored
 * with the epoch as flags_hash. A reviewer's decisions are never part of it, so anyone can recompute it from the chain.
 */
export function flagsHash(flags: readonly ClusterFlag[]): string {
  const list = [...flags].sort((a, b) => (a.wallet < b.wallet ? -1 : a.wallet > b.wallet ? 1 : 0));
  return sha256(canonicalJson({ v: CLUSTER_RULES_VERSION, flags: list }));
}
