import type { ChainEvent, VaultRegistry } from "../../points/events.ts";
import { blockWindow, epochEnd, epochStart, isFinalizable, type BlockWindow, type Clock } from "../../points/epoch.ts";
import { detectClusters, type ClusterFlag } from "../../points/cluster.ts";
import { eventsHash, flagsHash, inputsHash, scoresHash } from "../../points/hash.ts";
import { RULES_VERSION } from "../../points/rules.ts";
import { scoreEpoch, type AgentPrepare, type ScoreRow } from "../../points/score.ts";
import type { PointsChain } from "./chain.ts";

/**
 * One epoch, from the chain to scored rows: block boundaries, events (with the 24 hour lookback the wash
 * rules need), scoring and the three hashes. The job (run.ts) and the verify script call exactly this, so a
 * recomputation by anyone gives the same hashes as the stored epoch.
 *
 * Resumable: the logs are read in segments and, with a `progress` store, the events read so far are saved
 * after each segment that is safely behind the chain head. A run that runs out of time keeps that progress and
 * the next run continues from it, so a busy epoch finishes over several runs instead of starting over.
 */

export type EpochComputation = {
  epoch: number;
  startsAt: number;
  endsAt: number;
  window: BlockWindow;
  eventCount: number;
  eventsHash: string;
  scoresHash: string;
  inputsHash: string;
  /** Wallets the cluster detector flagged for review (lib/points/cluster.ts). Never changes a score. */
  flags: ClusterFlag[];
  /** Hash of `flags` alone (a reviewer's decisions are not in it), stored as flags_hash. */
  flagsHash: string;
  rows: ScoreRow[];
  finalizable: boolean;
};

/** Saved reading progress of one epoch. Events are stored with the amount as a decimal string. */
export type Progress = { rulesVersion?: number; lookback: number; reached: number; events: (Omit<ChainEvent, "usd"> & { usd: string })[] };
export type ProgressStore = { load(): Promise<Progress | null>; save(p: Progress): Promise<void> };

const SEGMENT = 250_000;
/** Blocks behind the head that are never saved as progress (the unconfirmed tail can still change). */
export const SAFE_TAIL_BLOCKS = 300;

export async function computeEpoch(args: {
  chain: PointsChain;
  zero: number;
  epoch: number;
  head: Clock;
  excluded: ReadonlySet<string>;
  registry: VaultRegistry;
  /** Wallet to consecutive earlier epochs with a recurring buy (see streakPriorFromSets). */
  streakPrior: ReadonlyMap<string, number>;
  prepares: readonly AgentPrepare[];
  progress?: ProgressStore;
  segment?: number;
  shouldStop?: () => boolean;
}): Promise<EpochComputation> {
  const startsAt = epochStart(args.zero, args.epoch);
  const endsAt = epochEnd(args.zero, args.epoch);
  const window = await blockWindow(startsAt, endsAt, args.head, (n) => args.chain.blockTs(n));
  const o = { shouldStop: args.shouldStop };
  const segment = args.segment ?? (Number(process.env.POINTS_SEGMENT_BLOCKS) || SEGMENT);

  let events: ChainEvent[] = [];
  if (window.toBlock >= window.lookbackBlock) {
    await args.chain.syncVaults(args.registry, window.toBlock, o);
    let cursor = window.lookbackBlock;
    const saved = args.progress ? await args.progress.load() : null;
    // Progress saved under other rules is discarded: a new rules version always reads and scores the epoch afresh.
    if (saved && saved.rulesVersion === RULES_VERSION && saved.lookback === window.lookbackBlock && saved.reached >= window.lookbackBlock - 1 && saved.reached <= window.toBlock) {
      events = saved.events.map((e) => ({ ...e, usd: BigInt(e.usd) }));
      cursor = saved.reached + 1;
    }
    for (let a = cursor; a <= window.toBlock; a += segment) {
      const end = Math.min(window.toBlock, a + segment - 1);
      events.push(...(await args.chain.logs(a, end, args.registry, o)));
      if (args.progress && end <= args.head.number - SAFE_TAIL_BLOCKS) {
        await args.progress.save({ rulesVersion: RULES_VERSION, lookback: window.lookbackBlock, reached: end, events: events.map((e) => ({ ...e, usd: e.usd.toString() })) });
      }
    }
  }
  const resolved = await args.chain.resolve(events);

  // The track label: for wallets the agent API prepared for, fetch the input of the transactions they sent and
  // attach its hash. It is NOT part of the events hash (server data), only of the track.
  const prepared = new Set(args.prepares.map((p) => p.wallet.toLowerCase()));
  const needHash = events.filter((e) => prepared.has(e.person));
  const hashes = needHash.length ? await args.chain.inputHashes(needHash.map((e) => e.tx), o) : new Map<string, string>();
  const scored = events.map((e) => (prepared.has(e.person) && hashes.has(e.tx) ? { ...e, inputHash: hashes.get(e.tx) } : e));

  const rows = scoreEpoch({
    events: scored,
    window: { fromBlock: window.fromBlock, toBlock: window.toBlock, startSec: startsAt },
    excluded: args.excluded,
    runEmployer: resolved.runEmployer,
    giftInfo: resolved.giftInfo,
    streakPrior: args.streakPrior,
    prepares: args.prepares,
  });
  const flags = detectClusters({
    events: scored,
    window: { fromBlock: window.fromBlock, toBlock: window.toBlock },
    rows,
    excluded: args.excluded,
    runEmployer: resolved.runEmployer,
    giftInfo: resolved.giftInfo,
  });
  return {
    epoch: args.epoch,
    startsAt,
    endsAt,
    window,
    eventCount: events.length,
    eventsHash: eventsHash(events, resolved),
    scoresHash: scoresHash(rows),
    flags,
    flagsHash: flagsHash(flags),
    inputsHash: inputsHash({ rulesVersion: RULES_VERSION, excluded: args.excluded, zero: args.zero, streakPrior: args.streakPrior }),
    rows,
    finalizable: isFinalizable(window, args.head, endsAt),
  };
}
