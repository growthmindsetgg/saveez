import type { Breakdown } from "./score.ts";

/**
 * What the points API sends (GET /api/points, /api/points/leaderboard, /api/agent/points). Types only, so the
 * page, the portfolio row, the routes and the tests share one shape. Everything here is public chain data
 * or a count; there is no name, e-mail or profile data.
 */

export type Track = "person" | "agent";
export type BoardScope = "last" | "current" | "all";

export type PointsMeta = {
  /** False when the account database is not connected: points are computed and stored there. */
  configured: boolean;
  /** False before the first epoch starts or when points do not run on this network. */
  started: boolean;
  network: { chainId: number; name: string; testnet: boolean };
  rulesVersion: number;
  /** The running epoch, or null when points have not started. */
  currentEpoch: { epoch: number; startsAt: string; endsAt: string } | null;
  /** When epoch 0 starts, or null when points do not run on this network yet. */
  firstEpochStartsAt: string | null;
  note: string;
};

export type WeekSummary = {
  epoch: number;
  startsAt: string;
  endsAt: string;
  points: number;
  track: Track;
  /** True for the running week (updated daily) and for a closed week that is not final yet. */
  provisional: boolean;
  /** Place on the leaderboard of the same track for that week. null when the wallet is not listed or the place was not worked out for that week (see `listed`). */
  rank: number | null;
  /** true: on the leaderboard. false: not listed (under the minimum, or hidden by a reviewer, see `flagged`). null: not worked out for this week. */
  listed: boolean | null;
  /** A reviewer hid this wallet's week from the public leaderboards. The points are still recorded. */
  flagged: boolean;
  breakdown: Breakdown | null;
};

export type WalletPoints = PointsMeta & {
  address: string;
  thisWeek: WeekSummary | null;
  lastWeek: WeekSummary | null;
  /** Final weeks only. Weeks a reviewer hid (`flagged`) are not in the total. */
  allTime: { points: number; weeks: number; excludesFlagged: boolean };
  history: WeekSummary[];
};

export type BoardRow = { rank: number; wallet: string; points: number; weeks?: number };

export type Board = PointsMeta & {
  track: Track;
  scope: BoardScope;
  epoch: number | null;
  provisional: boolean;
  rows: BoardRow[];
  /** The asked wallet's own row (also when it is outside the top rows), or null. */
  you: BoardRow | null;
};
