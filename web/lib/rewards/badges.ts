import { BADGES, BADGE_GUIDE, badgeProgress, type Badge, type BadgeGuide, type GameInput } from "../game.ts";

/**
 * The badge board of the Rewards hub (/points). Pure, tested in badges.test.ts.
 *
 * The chain decides whether a badge is earned (lib/game.ts, the same rule XP, the dashboard and the agent
 * `get_progress` use). A claim is only an acknowledgement stored off chain: it splits the earned badges into
 * "ready to claim" and "yours". A claim can never make an unearned badge show as earned, so a stale or bogus
 * claim row changes nothing that matters. Claiming adds no XP (the badge's XP already counts once it is
 * earned), no token and no money.
 */

/** Badge id to the ISO time it was first claimed. */
export type BadgeClaims = Readonly<Record<string, string>>;

export type BadgeStatus = "owned" | "claimable" | "locked";

export type BoardBadge = {
  badge: Badge;
  status: BadgeStatus;
  guide: BadgeGuide | undefined;
  /** When it was claimed, for an owned badge (null when not known, for example in read-only view). */
  claimedAt: string | null;
  /** Locked now but claimed before: it was earned once and can be held again (for example a vault that fell under $100). */
  heldBefore: boolean;
  /** Counted progress for a locked badge with a counted goal, else null. */
  progress: ReturnType<typeof badgeProgress>;
};

export type BadgeBoard = { owned: BoardBadge[]; claimable: BoardBadge[]; locked: BoardBadge[]; total: number };

/**
 * Sort every badge into owned, ready to claim and locked.
 * - `claims` null: claims do not apply (read-only view of someone else's wallet): every earned badge is owned.
 * - Locked badges are ordered closest first (highest progress), then in the BADGES order.
 */
export function badgeBoard(input: GameInput, claims: BadgeClaims | null): BadgeBoard {
  const owned: BoardBadge[] = [];
  const claimable: BoardBadge[] = [];
  const locked: BoardBadge[] = [];
  for (const badge of BADGES) {
    const earned = badge.earned(input);
    const claimedAt = claims ? (claims[badge.id] ?? null) : null;
    const guide = BADGE_GUIDE[badge.id];
    if (earned && (claims === null || claimedAt)) owned.push({ badge, status: "owned", guide, claimedAt, heldBefore: false, progress: null });
    else if (earned) claimable.push({ badge, status: "claimable", guide, claimedAt: null, heldBefore: false, progress: null });
    else locked.push({ badge, status: "locked", guide, claimedAt: null, heldBefore: !!claimedAt, progress: badgeProgress(badge, input) });
  }
  const order = new Map(BADGES.map((b, i) => [b.id, i]));
  locked.sort((a, z) => (z.progress?.ratio ?? 0) - (a.progress?.ratio ?? 0) || order.get(a.badge.id)! - order.get(z.badge.id)!);
  return { owned, claimable, locked, total: BADGES.length };
}

/** "2 of 4 buys in a row" or "$42 of $100 in your vault". Money is shown in whole dollars, rounded down. */
export function progressText(p: NonNullable<BoardBadge["progress"]>): string {
  if (p.money) return `$${Math.floor(p.have).toLocaleString("en-US")} of $${p.need.toLocaleString("en-US")} ${p.unit}`;
  return `${Math.floor(p.have)} of ${p.need} ${p.unit}`;
}
