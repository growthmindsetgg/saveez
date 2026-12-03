import type { NetworkKey } from "../network-config.ts";

/**
 * Weekly points: the rules, as data (docs/POINTS-PROGRAM.md, section 2). No imports besides a type, so the
 * page, the API, the scorer and the verify script all read the same numbers.
 *
 * Points are a record of activity. They have no cash value, are not a token and are not a promise of one.
 * Rules are versioned: a change applies from the next epoch and a closed epoch is never rescored.
 */
export const RULES_VERSION = 3;
/*
 * Version history (a closed epoch is never rescored; old rule sets are not kept):
 * 1 first build. 2 round 2 audit: points need real money moved and kept (D01 to D12).
 * 3 cluster detection (docs/POINTS-PROGRAM.md 2.3 rule 7): the scoring is unchanged, but the job now sets `flagged`
 *   on suspected clusters, which changes the leaderboards and the all-time totals (flagged weeks are left out).
 *   Provisional epochs stored under an older version are recomputed on the next run; final epochs are left as they are.
 */

/** One week in seconds. An epoch runs Monday 00:00:00 UTC (included) to the next Monday 00:00:00 UTC (excluded). */
export const WEEK_SECONDS = 7 * 86_400;
export const DAY_SECONDS = 86_400;

/**
 * Epoch 0 starts on this Monday 00:00 UTC (testnet: the week of the testnet deployment, Monday 30 November 2026,
 * so activity from the first testnet week counts).
 * The deployment record has no launch time, so this is one named constant per network; mainnet is null
 * (points do not run there until the team picks the Monday). `POINTS_EPOCH0` (an ISO Monday) overrides it
 * on the server, for example to start a new numbering without a code change.
 */
export const POINTS_GENESIS: Readonly<Record<NetworkKey, string | null>> = {
  "robinhood-testnet": "2026-11-30T00:00:00Z",
  // Owner decision, 3 Dec 2026: mainnet week 0 starts Monday 7 December 2026.
  robinhood: "2026-12-07T00:00:00Z",
};

/** Smallest cash amount (USDG, 6 decimals) an action may move to count at all. */
export const MIN_USDG = 5_000_000n;
/** Dollar part: floor(12 * log2(1 + usd / 10)), see dollarPoints in score.ts. */
export const DOLLAR_SCALE = 12;
/** Most dollar-part points one address can add in a week, in total. */
export const DOLLAR_CAP_PER_WEEK = 300;
/** Most actions of one category that count in a week (the 6th and later earn nothing). */
export const MAX_ACTIONS_PER_CATEGORY = 5;
/** Consistency bonus: points per distinct UTC day with a counted action, at most 7 days. */
export const CONSISTENCY_PER_DAY = 10;
export const CONSISTENCY_MAX_DAYS = 7;
/** Plan streak bonus: points per consecutive epoch (this one included) with a recurring buy that ran. */
export const STREAK_PER_EPOCH = 10;
export const STREAK_MAX_EPOCHS = 5;
/** Hard cap on one address in one week, bonuses included. */
export const WEEKLY_CAP = 1000;
/** A cosmetic floor: below it a wallet is recorded but not listed on a leaderboard. */
export const LEADERBOARD_MIN_POINTS = 20;
/** An address is on the agent track when at least this share of its counted actions were prepared by the agent API. */
export const AGENT_TRACK_SHARE = 0.5;

/** Wash rules (windows in seconds). */
export const BUY_THEN_SELL_WINDOW = DAY_SECONDS;
/** A repayment counts only when the loan was open at least this long. */
export const BORROW_THEN_REPAY_WINDOW = DAY_SECONDS;
/** How far back before an epoch the scorer looks for the wash rules above. */
export const LOOKBACK_SECONDS = DAY_SECONDS;
/** An agent prepare matches a later on-chain action of the same wallet and contract within this long. */
export const PREPARE_MATCH_SECONDS = DAY_SECONDS;
/** A closed epoch is final only when the chain head is this many seconds past its end (and the finalized block, when the node reports one, has passed its last block). Time, not blocks: block time differs per chain. */
export const FINALITY_SECONDS = 3_600;

/**
 * Cluster detection (lib/points/cluster.ts). It only SETS A FLAG for a human to review, never bans, and its
 * numbers are part of the inputs hash, so a change here shows up in a verification.
 * Bump CLUSTER_RULES_VERSION together with RULES_VERSION when any number or rule changes.
 */
export const CLUSTER_RULES_VERSION = 1;
export const CLUSTER = {
  /** A loop of gifts or payroll pay of at least this many wallets (a loop of 2 is a family or two co-founders and never flags). */
  ringMin: 3,
  /** One gift sender with at least this many receivers in a week ... */
  fanOutMin: 10,
  /** ... and at least this percent of them do nothing on SaveEZ but open that gift. */
  fanOutDeadEndPercent: 70,
  /** A connected group of at least this many wallets whose only activity is sending and opening gifts among themselves. */
  closedGroupMin: 6,
  /** Wallets with the same non-keeper actions (same kind, asset, exact amount, same 5 minute window) ... */
  fingerprintBucketSeconds: 300,
  /** ... at least this many actions of at least 2 kinds each ... */
  fingerprintMinActions: 3,
  /** ... flag when at least this many of them are linked by gifts or payroll pay ... */
  fingerprintLinkedMin: 3,
  /** ... or, with no link at all, when this many wallets share one fingerprint. */
  fingerprintBulkMin: 8,
} as const;

export const CATEGORIES = [
  "recurringBuy",
  "oneTimeBuy",
  "sell",
  "orderFill",
  "paydayShare",
  "payrollRun",
  "borrow",
  "repay",
  "earn",
  "giftSent",
  "giftOpened",
] as const;
export type Category = (typeof CATEGORIES)[number];

export type CategoryRule = {
  /** Plain label for the page. */
  label: string;
  /** What the person did, in the words of the page. */
  what: string;
  base: number;
  /** Percent of the dollar part that counts (100 = full, 50 = half). null = no dollar part. */
  dollarWeight: number | null;
  /** Most actions that count per week. */
  perWeek: number;
  /** Whether the minimum amount applies (the event carries a USDG amount). */
  minimum: boolean;
  /** Only the first qualifying action per asset per UTC day counts. */
  oncePerAssetPerDay: boolean;
  /** At most one per asset per week (a plan change). */
  oncePerAssetPerWeek: boolean;
};

const rule = (r: Partial<CategoryRule> & Pick<CategoryRule, "label" | "what" | "base">): CategoryRule => ({
  dollarWeight: null,
  perWeek: MAX_ACTIONS_PER_CATEGORY,
  minimum: false,
  oncePerAssetPerDay: false,
  oncePerAssetPerWeek: false,
  ...r,
});

export const CATEGORY_RULES: Readonly<Record<Category, CategoryRule>> = {
  recurringBuy: rule({ label: "Recurring buy ran", what: "A buy of your plan ran (whoever sent it)", base: 20, dollarWeight: 100, minimum: true, oncePerAssetPerDay: true }),
  oneTimeBuy: rule({ label: "One-time buy", what: "A one-time buy in the app", base: 10, dollarWeight: 100, minimum: true, oncePerAssetPerDay: true }),
  sell: rule({ label: "Sold at market", what: "You sold from your own holdings", base: 8, dollarWeight: 50, minimum: true, oncePerAssetPerDay: true }),
  orderFill: rule({ label: "Limit order filled", what: "One of your limit sell orders filled", base: 8, dollarWeight: 50, minimum: true, oncePerAssetPerDay: true }),
  paydayShare: rule({ label: "Payday share invested", what: "You claimed a payday with a share going into your vault", base: 15, dollarWeight: 100, minimum: true }),
  payrollRun: rule({ label: "Payroll run", what: "Your business paid its team", base: 15, dollarWeight: 50, minimum: true }),
  borrow: rule({ label: "Borrowed", what: "You used a loan against your stock (once a week; no amount part, and not counted if you repay the same week)", base: 10, minimum: true, perWeek: 1 }),
  repay: rule({ label: "Repaid", what: "You repaid a loan that had been open for at least a day", base: 10, minimum: true, perWeek: 1 }),
  earn: rule({ label: "Started earning", what: "You put idle cash to work (not counted if you take it out the same week)", base: 5, minimum: true, perWeek: 1 }),
  giftSent: rule({ label: "Gift sent and opened", what: "A gift box you sent was opened by someone else", base: 10, minimum: true }),
  giftOpened: rule({ label: "Gift opened", what: "You opened a gift box someone sent you", base: 5, minimum: true }),
};
