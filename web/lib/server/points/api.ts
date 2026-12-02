import type { Board, BoardRow, BoardScope, PointsMeta, Track, WalletPoints, WeekSummary } from "../../points/api-types.ts";
import { NEEDS_DATABASE, POINTS_NOTE } from "../../points/copy.ts";
import { epochAt, epochEnd, epochStart } from "../../points/epoch.ts";
import { LEADERBOARD_MIN_POINTS, RULES_VERSION } from "../../points/rules.ts";
import type { Breakdown } from "../../points/score.ts";
import type { EpochRecord } from "./store.ts";

/**
 * The shaping behind the points endpoints (site API and agent API): who may ask what, how a week and a
 * leaderboard are built from stored rows. The database access is the `PointsReader` interface, so this file
 * is tested with a fake. Read only; nothing here can write.
 */

export type StoredScore = { epoch: number; wallet: string; points: number; track: Track; breakdown: Breakdown; flagged?: boolean };

export interface PointsReader {
  /** Epoch rows by number (missing ones are simply absent). */
  epochs(chainId: number, epochs: number[]): Promise<EpochRecord[]>;
  lastFinalEpoch(chainId: number): Promise<number | null>;
  /** The wallet's rows, newest epoch first. */
  walletScores(chainId: number, wallet: string, limit: number): Promise<StoredScore[]>;
  /** Number of listed wallets (not flagged, at least the minimum) of that track with more points that week. */
  countAbove(chainId: number, epoch: number, track: Track, points: number): Promise<number>;
  /** Top listed rows of one epoch and track, points descending then wallet ascending. */
  board(chainId: number, epoch: number, track: Track, limit: number): Promise<{ wallet: string; points: number }[]>;
  /** Top listed wallets over final epochs, for one track. */
  allTimeBoard(chainId: number, track: Track, limit: number): Promise<{ wallet: string; points: number; weeks: number }[]>;
  /** The wallet's sum over final epochs and the weeks it counts: of one track when given, else of all. */
  allTime(chainId: number, wallet: string, track?: Track): Promise<{ points: number; weeks: number }>;
  /** Number of listed wallets of that track in the all-time list with more points. */
  countAboveAllTime(chainId: number, track: Track, points: number): Promise<number>;
  /** Listings left off a board because they are under review (flagged) and would otherwise be listed: one epoch, or all final epochs. */
  hiddenCount(chainId: number, scope: { epoch: number } | "all", track: Track): Promise<number>;
}

export type ApiDeps = {
  configured: boolean;
  chainId: number;
  network: { chainId: number; name: string; testnet: boolean };
  /** Epoch 0 start in seconds, or null when points do not run here. */
  zero: number | null;
  /** Now in seconds. */
  now: number;
  reader: PointsReader | null;
};

const iso = (sec: number) => new Date(sec * 1000).toISOString();

export function metaOf(d: ApiDeps): PointsMeta {
  const started = d.zero !== null && d.now >= d.zero;
  const cur = started && d.zero !== null ? epochAt(d.zero, d.now) : null;
  return {
    configured: d.configured,
    started,
    network: d.network,
    rulesVersion: RULES_VERSION,
    currentEpoch: cur !== null && d.zero !== null ? { epoch: cur, startsAt: iso(epochStart(d.zero, cur)), endsAt: iso(epochEnd(d.zero, cur)) } : null,
    firstEpochStartsAt: d.zero !== null ? iso(d.zero) : null,
    note: d.configured ? POINTS_NOTE : `${POINTS_NOTE} ${NEEDS_DATABASE}`,
  };
}

export const isAddress = (s: unknown): s is string => typeof s === "string" && /^0x[0-9a-fA-F]{40}$/.test(s);
export const parseTrack = (s: string | null): Track | null => (s === "agent" || s === "agents" ? "agent" : s === "person" || s === "people" ? "person" : s === null || s === "" ? "person" : null);
export const parseScope = (s: string | null): BoardScope | null => (s === null || s === "" ? "last" : s === "last" || s === "current" || s === "all" ? s : null);

/** Competition ranking: equal points share a place, and the next place skips (1, 2, 2, 4), the same rule `countAbove + 1` uses. */
function ranked(top: { wallet: string; points: number }[]): BoardRow[] {
  const out: BoardRow[] = [];
  top.forEach((x, i) => out.push({ rank: i > 0 && top[i - 1].points === x.points ? out[i - 1].rank : i + 1, wallet: x.wallet, points: x.points }));
  return out;
}

/** The answer for a request without a wallet: the network and the running week only. No database read. */
export function metaAnswer(d: ApiDeps): WalletPoints {
  return { ...metaOf(d), address: "", thisWeek: null, lastWeek: null, allTime: { points: 0, weeks: 0, excludesFlagged: false }, history: [] };
}

const week = (s: StoredScore, e: EpochRecord | undefined, rank: number | null, listed: boolean | null): WeekSummary => ({
  epoch: s.epoch,
  startsAt: e?.startsAt ?? "",
  endsAt: e?.endsAt ?? "",
  points: s.points,
  track: s.track,
  provisional: e ? e.status !== "final" : true,
  rank,
  listed,
  flagged: !!s.flagged,
  breakdown: s.breakdown,
});

/** One wallet's points: this week, last week, all time and history. Address must be valid (the caller checks). */
export async function walletPoints(d: ApiDeps, address: string): Promise<WalletPoints> {
  const meta = metaOf(d);
  const wallet = address.toLowerCase();
  const empty: WalletPoints = { ...meta, address: wallet, thisWeek: null, lastWeek: null, allTime: { points: 0, weeks: 0, excludesFlagged: false }, history: [] };
  if (!d.configured || !d.reader || !meta.started || !meta.currentEpoch) return empty;
  const r = d.reader;
  const scores = await r.walletScores(d.chainId, wallet, 60);
  const epochRows = await r.epochs(d.chainId, [...new Set([...scores.map((s) => s.epoch), meta.currentEpoch.epoch, meta.currentEpoch.epoch - 1])].filter((n) => n >= 0));
  const byEpoch = new Map(epochRows.map((e) => [e.epoch, e]));
  // A week's rank is only worked out for the two weeks the page leads with.
  const lead = new Set([meta.currentEpoch.epoch, meta.currentEpoch.epoch - 1]);
  const weeks: WeekSummary[] = [];
  for (const s of scores) {
    // Hidden or under the minimum: not listed. Listed weeks get a place only for the two weeks the page leads with.
    const listed = s.flagged || s.points < LEADERBOARD_MIN_POINTS ? false : lead.has(s.epoch) ? true : null;
    const rank = listed ? (await r.countAbove(d.chainId, s.epoch, s.track, s.points)) + 1 : null;
    weeks.push(week(s, byEpoch.get(s.epoch), rank, listed));
  }
  return {
    ...meta,
    address: wallet,
    thisWeek: weeks.find((x) => x.epoch === meta.currentEpoch!.epoch) ?? null,
    lastWeek: weeks.find((x) => x.epoch === meta.currentEpoch!.epoch - 1) ?? null,
    allTime: { ...(await r.allTime(d.chainId, wallet)), excludesFlagged: scores.some((s) => s.flagged) },
    history: weeks.filter((x) => !x.provisional || x.epoch !== meta.currentEpoch!.epoch),
  };
}

/** A leaderboard: top rows for one week or all time, plus the asked wallet's own row. */
export async function leaderboard(d: ApiDeps, track: Track, scope: BoardScope, wallet: string | null, limit = 50): Promise<Board> {
  const meta = metaOf(d);
  const base: Board = { ...meta, track, scope, epoch: null, provisional: false, rows: [], hidden: 0, you: null };
  if (!d.configured || !d.reader || !meta.started || !meta.currentEpoch) return base;
  const r = d.reader;
  const me = wallet ? wallet.toLowerCase() : null;
  const n = Math.min(100, Math.max(1, limit));

  if (scope === "all") {
    const top = await r.allTimeBoard(d.chainId, track, n);
    const rows: BoardRow[] = ranked(top).map((x) => ({ ...x, weeks: top.find((t) => t.wallet === x.wallet)?.weeks }));
    let you = rows.find((x) => x.wallet === me) ?? null;
    if (me && !you) {
      const mine = await r.allTime(d.chainId, me, track);
      if (mine.points >= LEADERBOARD_MIN_POINTS) you = { rank: (await r.countAboveAllTime(d.chainId, track, mine.points)) + 1, wallet: me, points: mine.points, weeks: mine.weeks };
    }
    return { ...base, rows, hidden: await r.hiddenCount(d.chainId, "all", track), you };
  }

  const cur = meta.currentEpoch.epoch;
  // The last closed week is final when the job has finished it, otherwise it is shown as computed so far.
  const epoch = scope === "current" ? cur : cur - 1;
  if (epoch < 0) return base;
  const [row] = await r.epochs(d.chainId, [epoch]);
  const top = await r.board(d.chainId, epoch, track, n);
  const rows: BoardRow[] = ranked(top);
  let you = rows.find((x) => x.wallet === me) ?? null;
  if (me && !you) {
    const mine = (await r.walletScores(d.chainId, me, 60)).find((s) => s.epoch === epoch && s.track === track);
    // A week under review has no place: it is not on the list, so it is not ranked against it.
    if (mine && !mine.flagged && mine.points >= LEADERBOARD_MIN_POINTS) you = { rank: (await r.countAbove(d.chainId, epoch, track, mine.points)) + 1, wallet: me, points: mine.points };
  }
  return { ...base, epoch, provisional: row ? row.status !== "final" : true, rows, hidden: await r.hiddenCount(d.chainId, { epoch }, track), you };
}
