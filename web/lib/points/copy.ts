/**
 * Fixed words for points, in one place so the page, the API notes and the agent text never drift.
 * No em dashes. Habit-based on purpose: points are a record of what someone did, never a reason to invest
 * (docs/POINTS-PROGRAM.md 2.10; the copy still needs the legal reviewer's approval before mainnet).
 */

/** The short note every API answer carries. */
export const POINTS_NOTE = "Points are a record of what you did on SaveEZ. No cash value, not a token and not a promise of one.";

/** The fixed block shown on the Points page. */
export const POINTS_DISCLAIMER =
  "Points are a record of what you did on SaveEZ. They have no cash value, are not a token and are not a promise of one. They can change or end at any time. They are not a reason to invest.";

export const TESTNET_POINTS_NOTE = "This network uses test money, so these are test points. They do not carry over to mainnet.";

// Plain words for people: the cause (the account database is not connected) is a site setup detail.
export const NEEDS_DATABASE = "Points are not switched on for this site yet, so there is nothing to show.";

export const NOT_STARTED = (when: string | null) => (when ? `Points start counting on ${when}.` : "Points do not run on this network yet.");
