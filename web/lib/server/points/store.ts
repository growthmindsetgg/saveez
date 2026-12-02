import { db } from "../backend.ts";
import type { ClusterReason } from "../../points/cluster.ts";
import { hadRecurringBuy, type AgentPrepare, type Breakdown } from "../../points/score.ts";

/**
 * The points tables (supabase/schema.sql: points_epochs, points_scores, agent_prepares) behind a small
 * interface. The interface is deliberately dumb (read, upsert, delete): the rules about final epochs and
 * replacing provisional ones live in run.ts, so a test with a fake store proves the writer's behaviour.
 * Server only (service role through lib/server/backend.ts). Every row is public chain data or a
 * count; nothing here is private.
 */

export type EpochStatus = "provisional" | "final";

export type EpochRecord = {
  chainId: number;
  epoch: number;
  startsAt: string;
  endsAt: string;
  fromBlock: number | null;
  toBlock: number | null;
  rulesVersion: number;
  status: EpochStatus;
  eventsHash: string | null;
  scoresHash: string | null;
  /** Hash of the settings the epoch was scored with (rules version, exclusion list, epoch 0, streak inputs). */
  inputsHash?: string | null;
  /** Hash of the flags the cluster detector set (see lib/points/cluster.ts), null for an epoch scored before it existed. */
  flagsHash?: string | null;
  computedAt?: string;
};

/** Who set a wallet's flag: the weekly job (`auto`) or a person reviewing it (`human`). The job never overwrites `human`. */
export type FlagSource = "auto" | "human";

/** What the job writes for a wallet's flag. Left out entirely, the flag columns are not touched. */
export type FlagWrite = { flagged: boolean; reason: ClusterReason | null; source: FlagSource | null };

export type ScoreRecord = {
  wallet: string;
  points: number;
  track: "person" | "agent";
  agentShare: number;
  breakdown: Breakdown;
  flagged?: boolean;
  /** Written with the row when present. A row without it keeps whatever flag it already has. */
  flag?: FlagWrite;
};

export interface PointsStore {
  getEpoch(chainId: number, epoch: number): Promise<EpochRecord | null>;
  lastFinalEpoch(chainId: number): Promise<number | null>;
  upsertScores(chainId: number, epoch: number, rows: ScoreRecord[]): Promise<void>;
  /**
   * The wallets a person has reviewed (flag_source = human): true = kept flagged, false = cleared. The decision of
   * this epoch's own row wins, else the latest earlier epoch's, so a cleared wallet stays cleared in later weeks.
   * `here` says whether this epoch's own row carries the decision (the job then leaves that row alone).
   */
  humanDecisions(chainId: number, epoch: number): Promise<Map<string, { flagged: boolean; here: boolean }>>;
  /** Removes the rows of this epoch whose wallet is not in `keep` (a provisional recompute that lost a wallet). */
  deleteScoresExcept(chainId: number, epoch: number, keep: string[]): Promise<void>;
  /** Writes the epoch row. It NEVER replaces a row that is already final (the guard is in the write itself). */
  upsertEpoch(rec: EpochRecord): Promise<void>;
  /** Wallets with a counted recurring buy in that epoch (the streak input of the next one). */
  recurringWallets(chainId: number, epoch: number): Promise<Set<string>>;
  listPrepares(chainId: number, fromSec: number, toSec: number): Promise<AgentPrepare[]>;
  prunePrepares(chainId: number, beforeSec: number): Promise<void>;
  getState(key: string): Promise<unknown | null>;
  setState(key: string, value: unknown): Promise<void>;
}

const PAGE = 1000;
const CHUNK = 500;

function fail(what: string, error: { message: string } | null) {
  if (error) throw new Error(`${what}: ${error.message}`);
}

const chunks = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

type EpochRow = {
  chain_id: number;
  epoch: number;
  starts_at: string;
  ends_at: string;
  from_block: number | string | null;
  to_block: number | string | null;
  rules_version: number;
  status: EpochStatus;
  events_hash: string | null;
  scores_hash: string | null;
  inputs_hash?: string | null;
  flags_hash?: string | null;
  computed_at?: string;
};

export const epochFromRow = (r: EpochRow): EpochRecord => ({
  chainId: r.chain_id,
  epoch: r.epoch,
  startsAt: r.starts_at,
  endsAt: r.ends_at,
  fromBlock: r.from_block === null ? null : Number(r.from_block),
  toBlock: r.to_block === null ? null : Number(r.to_block),
  rulesVersion: r.rules_version,
  status: r.status,
  eventsHash: r.events_hash,
  scoresHash: r.scores_hash,
  inputsHash: r.inputs_hash ?? null,
  flagsHash: r.flags_hash ?? null,
  computedAt: r.computed_at,
});

export function supabasePointsStore(): PointsStore {
  const c = () => db();
  return {
    async getEpoch(chainId, epoch) {
      const { data, error } = await c().from("points_epochs").select("*").eq("chain_id", chainId).eq("epoch", epoch).maybeSingle();
      fail("points epoch read failed", error);
      return data ? epochFromRow(data as EpochRow) : null;
    },
    async lastFinalEpoch(chainId) {
      const { data, error } = await c().from("points_epochs").select("epoch").eq("chain_id", chainId).eq("status", "final").order("epoch", { ascending: false }).limit(1);
      fail("points epoch read failed", error);
      return data && data.length ? Number((data[0] as { epoch: number }).epoch) : null;
    },
    async upsertScores(chainId, epoch, rows) {
      // Two groups, because every row of one upsert must have the same columns: rows with a flag to write and rows
      // without (those keep their flag). A reviewer's decision is protected twice: the job leaves those rows
      // out of `flag` (run.ts) and a database trigger (supabase/schema.sql) refuses to change a human flag from `auto`.
      const base = (r: ScoreRecord) => ({ chain_id: chainId, epoch, wallet: r.wallet, points: r.points, track: r.track, agent_share: r.agentShare, breakdown: r.breakdown });
      const withFlag = rows.filter((r) => r.flag);
      const without = rows.filter((r) => !r.flag);
      for (const part of chunks(without, CHUNK)) {
        const { error } = await c().from("points_scores").upsert(part.map(base), { onConflict: "chain_id,epoch,wallet" });
        fail("points scores not saved", error);
      }
      for (const part of chunks(withFlag, CHUNK)) {
        const { error } = await c()
          .from("points_scores")
          .upsert(
            part.map((r) => ({ ...base(r), flagged: (r.flag as FlagWrite).flagged, flag_reason: (r.flag as FlagWrite).reason, flag_source: (r.flag as FlagWrite).source })),
            { onConflict: "chain_id,epoch,wallet" },
          );
        fail("points scores not saved", error);
      }
    },
    async humanDecisions(chainId, epoch) {
      const out = new Map<string, { flagged: boolean; here: boolean }>();
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await c().from("points_scores").select("wallet, epoch, flagged").eq("chain_id", chainId).eq("flag_source", "human").lte("epoch", epoch).order("epoch", { ascending: true }).order("wallet", { ascending: true }).range(from, from + PAGE - 1);
        fail("points reviews read failed", error);
        const part = (data ?? []) as { wallet: string; epoch: number; flagged: boolean }[];
        for (const r of part) out.set(r.wallet, { flagged: r.flagged, here: Number(r.epoch) === epoch }); // ascending: the latest epoch wins
        if (part.length < PAGE) break;
      }
      return out;
    },
    async deleteScoresExcept(chainId, epoch, keep) {
      const keepSet = new Set(keep);
      const stale: string[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await c().from("points_scores").select("wallet").eq("chain_id", chainId).eq("epoch", epoch).order("wallet").range(from, from + PAGE - 1);
        fail("points scores read failed", error);
        const rows = (data ?? []) as { wallet: string }[];
        for (const r of rows) if (!keepSet.has(r.wallet)) stale.push(r.wallet);
        if (rows.length < PAGE) break;
      }
      for (const part of chunks(stale, 200)) {
        const { error } = await c().from("points_scores").delete().eq("chain_id", chainId).eq("epoch", epoch).in("wallet", part);
        fail("points scores not cleaned", error);
      }
    },
    async upsertEpoch(rec) {
      const row = {
        starts_at: rec.startsAt,
        ends_at: rec.endsAt,
        from_block: rec.fromBlock,
        to_block: rec.toBlock,
        rules_version: rec.rulesVersion,
        status: rec.status,
        events_hash: rec.eventsHash,
        scores_hash: rec.scoresHash,
        inputs_hash: rec.inputsHash ?? null,
        flags_hash: rec.flagsHash ?? null,
        computed_at: new Date().toISOString(),
      };
      // Insert if missing, then update only a row that is not final: a run that started earlier can never
      // turn a final epoch back into a provisional one.
      const ins = await c().from("points_epochs").upsert({ chain_id: rec.chainId, epoch: rec.epoch, ...row }, { onConflict: "chain_id,epoch", ignoreDuplicates: true });
      fail("points epoch not saved", ins.error);
      const upd = await c().from("points_epochs").update(row).eq("chain_id", rec.chainId).eq("epoch", rec.epoch).neq("status", "final");
      fail("points epoch not saved", upd.error);
    },
    async recurringWallets(chainId, epoch) {
      const out = new Set<string>();
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await c().from("points_scores").select("wallet, breakdown").eq("chain_id", chainId).eq("epoch", epoch).order("wallet").range(from, from + PAGE - 1);
        fail("points scores read failed", error);
        const rows = (data ?? []) as { wallet: string; breakdown: Breakdown }[];
        for (const r of rows) if (r.breakdown && hadRecurringBuy(r.breakdown)) out.add(r.wallet);
        if (rows.length < PAGE) break;
      }
      return out;
    },
    async listPrepares(chainId, fromSec, toSec) {
      const out: AgentPrepare[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await c()
          .from("agent_prepares")
          .select("wallet, calldata_hash, at")
          .eq("chain_id", chainId)
          .gte("at", new Date(fromSec * 1000).toISOString())
          .lt("at", new Date(toSec * 1000).toISOString())
          .order("id")
          .range(from, from + PAGE - 1);
        fail("agent prepares read failed", error);
        const rows = (data ?? []) as { wallet: string; calldata_hash: string; at: string }[];
        for (const r of rows) out.push({ wallet: r.wallet, hash: r.calldata_hash, at: Math.floor(Date.parse(r.at) / 1000) });
        if (rows.length < PAGE) break;
      }
      return out;
    },
    async prunePrepares(chainId, beforeSec) {
      const { error } = await c().from("agent_prepares").delete().eq("chain_id", chainId).lt("at", new Date(beforeSec * 1000).toISOString());
      fail("agent prepares not pruned", error);
    },
    async getState(key) {
      const { data, error } = await c().from("keeper_state").select("value").eq("key", key).maybeSingle();
      fail("state read failed", error);
      return data ? (data as { value: unknown }).value : null;
    },
    async setState(key, value) {
      const { error } = await c().from("keeper_state").upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: "key" });
      fail("state not saved", error);
    },
  };
}
