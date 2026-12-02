import { FINALITY_SECONDS, LOOKBACK_SECONDS, POINTS_GENESIS, WEEK_SECONDS } from "./rules.ts";
import type { NetworkKey } from "../network-config.ts";

/**
 * Epoch maths (docs/POINTS-PROGRAM.md 2.5): Monday 00:00:00 UTC to the next Monday 00:00:00 UTC, half open.
 * UTC only (no local time, so daylight saving never matters). Pure, apart from `epochZero`, which reads
 * the server's POINTS_EPOCH0 setting when it is given the environment.
 */

/** 1 January 1970 was a Thursday; the first Monday 00:00 UTC is 4 days later. */
const FIRST_MONDAY = 4 * 86_400;

export const isMondayStart = (sec: number) => Number.isInteger(sec) && sec >= FIRST_MONDAY && (sec - FIRST_MONDAY) % WEEK_SECONDS === 0;

/** Monday 00:00 UTC at or before `sec`. */
export function mondayOf(sec: number): number {
  return FIRST_MONDAY + Math.floor((sec - FIRST_MONDAY) / WEEK_SECONDS) * WEEK_SECONDS;
}

/**
 * Epoch 0 start in seconds for a network, or null when points do not run there yet. `env` may carry
 * POINTS_EPOCH0 (an ISO date that must be a Monday 00:00 UTC); a bad value is ignored (the constant stays).
 */
export function epochZero(network: NetworkKey, env: Record<string, string | undefined> = {}): number | null {
  const fromEnv = (env.POINTS_EPOCH0 ?? "").trim();
  if (fromEnv) {
    const t = Date.parse(fromEnv);
    if (Number.isFinite(t) && isMondayStart(t / 1000)) return t / 1000;
  }
  const iso = POINTS_GENESIS[network];
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t / 1000 : null;
}

export const epochStart = (zero: number, epoch: number) => zero + epoch * WEEK_SECONDS;
export const epochEnd = (zero: number, epoch: number) => zero + (epoch + 1) * WEEK_SECONDS;

/** The epoch that contains `sec`, or -1 before epoch 0. */
export const epochAt = (zero: number, sec: number) => (sec < zero ? -1 : Math.floor((sec - zero) / WEEK_SECONDS));

/** Epochs that are over at `now` and not yet final, oldest first: from `after + 1` up to the last closed one. */
export function closedAfter(zero: number, now: number, after: number | null, max: number): number[] {
  const current = epochAt(zero, now);
  const out: number[] = [];
  for (let e = (after ?? -1) + 1; e < current && out.length < max; e++) out.push(e);
  return out;
}

/** The chain head; `finalized` is the node's finalized block number when it reports one. */
export type Clock = { number: number; ts: number; finalized?: number };

/**
 * The first block whose timestamp is at or after `ts`, by binary search on block timestamps.
 * `tsOf` must not decrease with the block number. Returns head + 1 when even the head is older than `ts`.
 */
export async function firstBlockAtOrAfter(ts: number, head: number, tsOf: (n: number) => Promise<number>): Promise<number> {
  let lo = 0;
  let hi = head + 1; // answer is in [lo, hi]
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if ((await tsOf(mid)) >= ts) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

export type BlockWindow = {
  /** First block of the lookback (24 h before the epoch), for the wash rules. */
  lookbackBlock: number;
  /** First and last block of the epoch. toBlock is head while the epoch is still running. */
  fromBlock: number;
  toBlock: number;
  /** The head had reached the end of the epoch, so toBlock is its true last block. */
  complete: boolean;
};

/** The blocks that bound an epoch: the first block at or after the start, the last block before the end. */
export async function blockWindow(startSec: number, endSec: number, head: Clock, tsOf: (n: number) => Promise<number>): Promise<BlockWindow> {
  const [lookbackBlock, fromBlock, endBlock] = await Promise.all([
    firstBlockAtOrAfter(startSec - LOOKBACK_SECONDS, head.number, tsOf),
    firstBlockAtOrAfter(startSec, head.number, tsOf),
    head.ts >= endSec ? firstBlockAtOrAfter(endSec, head.number, tsOf) : Promise.resolve(head.number + 1),
  ]);
  return { lookbackBlock, fromBlock, toBlock: endBlock - 1, complete: head.ts >= endSec };
}

/**
 * An epoch is final only when it is over, its last block is known, the head is at least FINALITY_SECONDS past
 * its end (time, not a block count: block time differs per chain) and, when the node reports a finalized block,
 * that block has passed the epoch's last block.
 */
export const isFinalizable = (w: Pick<BlockWindow, "complete" | "toBlock">, head: Clock, endSec: number) =>
  w.complete && head.ts >= endSec + FINALITY_SECONDS && (head.finalized === undefined || head.finalized >= w.toBlock);
