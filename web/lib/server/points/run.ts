import { closedAfter, epochAt } from "../../points/epoch.ts";
import { parseRegistry, type VaultRegistry } from "../../points/events.ts";
import { PREPARE_MATCH_SECONDS, RULES_VERSION, STREAK_MAX_EPOCHS, WEEK_SECONDS } from "../../points/rules.ts";
import { streakPriorFromSets } from "../../points/score.ts";
import type { PointsChain } from "./chain.ts";
import { computeEpoch, type EpochComputation, type Progress } from "./compute.ts";
import { OutOfTimeError } from "./paging.ts";
import type { EpochRecord, EpochStatus, FlagWrite, PointsStore, ScoreRecord } from "./store.ts";

/**
 * The points job (docs/POINTS-PROGRAM.md 2.7). One entry point for both crons, so a missed Monday heals
 * itself: it closes every finished epoch after the last final one (oldest first, a few per run, inside a
 * time budget) and then refreshes the current week as provisional.
 *
 * Writer rules, in this file (and in the store write itself) so a fake store proves them:
 * - a FINAL epoch is never rewritten. With `recheckFinal` it is recomputed and compared; a difference is
 *   an alert in the report and the log, and nothing is written. The status is read again right before the
 *   write, and the epoch row write itself refuses to replace a final row, so an overlapping run cannot undo one;
 * - a provisional epoch is replaced: the new scores are upserted, wallets that no longer score are removed,
 *   and the epoch row is written LAST (it is the commit point: a crash before it leaves the old status);
 * - an epoch becomes final only when it is over, the chain has moved far enough past it, and the epoch before it is final;
 * - cluster flags (lib/points/cluster.ts) are set for review, never a ban, and a person's decision is never overwritten:
 *   a wallet a reviewer cleared or kept flagged (flag_source = human) is left as decided, in this epoch's row and in
 *   every later week's new row; the job only writes the flag of wallets nobody has reviewed;
 * - an epoch whose stored start time differs from the one computed (POINTS_EPOCH0 was changed) is refused, never overwritten.
 * Running out of time is not a failure: the reading progress is saved (see compute.ts) and the report says `partial`.
 * Every write is an upsert, so running twice changes nothing.
 */

export type RunMode = "all" | "close" | "refresh";

export type EpochOutcome = {
  epoch: number;
  result: "final" | "provisional" | "skipped_final" | "final_ok" | "final_mismatch" | "out_of_time" | "error";
  wallets?: number;
  events?: number;
  eventsHash?: string;
  scoresHash?: string;
  error?: string;
};

export type RunReport = {
  status: "ok" | "not_started" | "partial" | "error";
  closed: EpochOutcome[];
  current?: EpochOutcome;
  alerts: string[];
  /** Closed epochs still waiting after this run (cut by the per-run limit or the time budget). */
  remaining: number;
};

export type RunOptions = {
  chainId: number;
  /** Epoch 0 start in seconds, or null when points do not run on this network. */
  zero: number | null;
  chain: PointsChain;
  store: PointsStore;
  excluded: ReadonlySet<string>;
  /** Now, in seconds. */
  now: number;
  mode?: RunMode;
  maxEpochs?: number;
  budgetMs?: number;
  /** Milliseconds clock (injectable for tests). */
  clock?: () => number;
  recheckFinal?: boolean;
  /** Blocks read per segment (tests use small values). */
  segment?: number;
  log?: (message: string) => void;
};

export const MAX_EPOCHS_PER_RUN = 4;
export const DEFAULT_BUDGET_MS = 240_000;
const PREPARE_KEEP_SECONDS = 30 * 86_400;

const vaultsKey = (chainId: number) => `points:vaults:${chainId}`;
const progressKey = (chainId: number, epoch: number) => `points:progress:${chainId}:${epoch}`;

/** Consecutive earlier epochs with a recurring buy, from the stored rows of the (up to 4) epochs before `epoch`. */
export async function loadStreakPrior(store: PointsStore, chainId: number, epoch: number): Promise<Map<string, number>> {
  const sets: Set<string>[] = [];
  for (let k = 1; k < STREAK_MAX_EPOCHS && epoch - k >= 0; k++) sets.push(await store.recurringWallets(chainId, epoch - k));
  return streakPriorFromSets(sets);
}

export async function runPoints(o: RunOptions): Promise<RunReport> {
  const log = o.log ?? ((m: string) => console.warn(`points: ${m}`));
  const clock = o.clock ?? Date.now;
  const started = clock();
  const budget = o.budgetMs ?? DEFAULT_BUDGET_MS;
  const outOfTime = () => clock() - started > budget;
  const mode = o.mode ?? "all";
  const report: RunReport = { status: "ok", closed: [], alerts: [], remaining: 0 };
  if (o.zero === null || o.now < o.zero) return { ...report, status: "not_started" };

  const zero = o.zero;
  const head = await o.chain.head();
  const registry: VaultRegistry = parseRegistry(await o.store.getState(vaultsKey(o.chainId)).catch(() => null));
  const saveRegistry = async () => {
    try {
      await o.store.setState(vaultsKey(o.chainId), registry);
    } catch {
      // The registry is rebuilt from the chain if it could not be saved.
    }
  };

  async function processEpoch(epoch: number, closed: boolean): Promise<EpochOutcome> {
    const existing = await o.store.getEpoch(o.chainId, epoch);
    const startsAt = zero + epoch * WEEK_SECONDS;
    if (existing && Date.parse(existing.startsAt) / 1000 !== startsAt) {
      throw new Error(`epoch ${epoch} is stored with another start time: the epoch numbering changed (POINTS_EPOCH0?), so nothing was written`);
    }
    if (existing?.status === "final" && !o.recheckFinal) return { epoch, result: "skipped_final" };

    const streakPrior = await loadStreakPrior(o.store, o.chainId, epoch);
    const prepares = await o.store.listPrepares(o.chainId, startsAt - PREPARE_MATCH_SECONDS, startsAt + WEEK_SECONDS);
    const key = progressKey(o.chainId, epoch);
    const comp: EpochComputation = await computeEpoch({
      chain: o.chain,
      zero,
      epoch,
      head,
      excluded: o.excluded,
      registry,
      streakPrior,
      prepares,
      segment: o.segment,
      shouldStop: outOfTime,
      // A recheck of a final epoch reads the chain afresh: it is a check, so it never reuses saved progress.
      progress: existing?.status === "final" ? undefined : {
        load: async () => {
          const v = (await o.store.getState(key).catch(() => null)) as Progress | null;
          return v && typeof v.reached === "number" && Array.isArray(v.events) ? v : null;
        },
        save: async (p) => {
          try {
            await o.store.setState(key, p);
          } catch {
            // Progress is an optimisation: without it the next run reads the epoch again.
          }
        },
      },
    });
    const outcome = { epoch, wallets: comp.rows.length, events: comp.eventCount, eventsHash: comp.eventsHash, scoresHash: comp.scoresHash };

    if (existing?.status === "final") {
      // Re-check only: never write.
      if (existing.rulesVersion !== RULES_VERSION) {
        const msg = `final epoch ${epoch} was scored with rules version ${existing.rulesVersion}; this code is version ${RULES_VERSION}, so it cannot be rechecked`;
        log(msg);
        report.alerts.push(msg);
        return { ...outcome, result: "skipped_final" };
      }
      const same = existing.eventsHash === comp.eventsHash && existing.scoresHash === comp.scoresHash && (!existing.inputsHash || existing.inputsHash === comp.inputsHash) && (!existing.flagsHash || existing.flagsHash === comp.flagsHash);
      if (same) return { ...outcome, result: "final_ok" };
      const msg = `final epoch ${epoch} on chain ${o.chainId} recomputes differently (stored ${existing.scoresHash}, now ${comp.scoresHash}); nothing was changed`;
      log(msg);
      report.alerts.push(msg);
      return { ...outcome, result: "final_mismatch" };
    }

    // An overlapping run may have finalised this epoch while this one was reading the chain: read the status again.
    if ((await o.store.getEpoch(o.chainId, epoch))?.status === "final") return { ...outcome, result: "skipped_final" };

    const previousFinal = epoch === 0 || (await o.store.getEpoch(o.chainId, epoch - 1))?.status === "final";
    const status: EpochStatus = closed && comp.finalizable && previousFinal ? "final" : "provisional";

    const decisions = await o.store.humanDecisions(o.chainId, epoch);
    const detected = new Map(comp.flags.map((f) => [f.wallet, f.reason]));
    const records: ScoreRecord[] = comp.rows.map((r) => {
      const base = { wallet: r.wallet, points: r.points, track: r.track, agentShare: r.agentShare, breakdown: r.breakdown };
      const human = decisions.get(r.wallet);
      // A reviewed wallet: this epoch's row already carries the decision (leave it), a new week's row inherits it.
      if (human) return human.here ? base : { ...base, flag: { flagged: human.flagged, reason: null, source: "human" } satisfies FlagWrite };
      const reason = detected.get(r.wallet) ?? null;
      return { ...base, flag: { flagged: reason !== null, reason, source: reason ? "auto" : null } satisfies FlagWrite };
    });
    await o.store.upsertScores(o.chainId, epoch, records);
    await o.store.deleteScoresExcept(o.chainId, epoch, comp.rows.map((r) => r.wallet));
    const rec: EpochRecord = {
      chainId: o.chainId,
      epoch,
      startsAt: new Date(comp.startsAt * 1000).toISOString(),
      endsAt: new Date(comp.endsAt * 1000).toISOString(),
      fromBlock: comp.window.fromBlock,
      toBlock: comp.window.toBlock,
      rulesVersion: RULES_VERSION,
      status,
      eventsHash: comp.eventsHash,
      scoresHash: comp.scoresHash,
      inputsHash: comp.inputsHash,
      flagsHash: comp.flagsHash,
    };
    await o.store.upsertEpoch(rec);
    if (status === "final") {
      try {
        await o.store.setState(key, {}); // the epoch is done: drop its reading progress
      } catch {
        // Harmless leftovers.
      }
    }
    return { ...outcome, result: status };
  }

  const fail = (epoch: number, e: unknown): EpochOutcome =>
    e instanceof OutOfTimeError ? { epoch, result: "out_of_time" } : { epoch, result: "error", error: e instanceof Error ? e.message : String(e) };

  if (mode !== "refresh") {
    const limit = o.maxEpochs ?? MAX_EPOCHS_PER_RUN;
    const last = await o.store.lastFinalEpoch(o.chainId);
    // A recheck also walks back over the most recent final epochs (compare only, never a write).
    const after = o.recheckFinal && last !== null ? (last - limit < 0 ? null : last - limit) : last;
    const all = closedAfter(zero, o.now, after, Number.MAX_SAFE_INTEGER);
    const todo = all.slice(0, limit);
    report.remaining = all.length - todo.length;
    for (let i = 0; i < todo.length; i++) {
      if (outOfTime()) {
        report.remaining += todo.length - i;
        report.status = "partial";
        break;
      }
      try {
        report.closed.push(await processEpoch(todo[i], true));
      } catch (e) {
        // Oldest first: a stopped epoch stops the later ones, and the next run continues it with the same inputs.
        const out = fail(todo[i], e);
        report.closed.push(out);
        report.remaining += todo.length - i;
        report.status = out.result === "out_of_time" ? "partial" : "error";
        if (out.result === "error") log(`epoch ${todo[i]} failed: ${out.error}`);
        break;
      }
    }
  }

  if (mode !== "close" && report.status !== "partial" && report.status !== "error" && !outOfTime()) {
    const cur = epochAt(zero, o.now);
    try {
      report.current = await processEpoch(cur, false);
    } catch (e) {
      report.current = fail(cur, e);
      report.status = report.current.result === "out_of_time" ? "partial" : "error";
      if (report.current.result === "error") log(`current epoch ${cur} not refreshed: ${report.current.error}`);
    }
  }

  await saveRegistry();
  try {
    await o.store.prunePrepares(o.chainId, o.now - PREPARE_KEEP_SECONDS);
    await o.store.setState(`points:${o.chainId}`, { at: new Date(o.now * 1000).toISOString(), status: report.status, closed: report.closed.map((c) => [c.epoch, c.result]), current: report.current ? [report.current.epoch, report.current.result] : null, remaining: report.remaining });
  } catch {
    // Housekeeping only: never fails the run.
  }
  return report;
}

