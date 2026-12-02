import type { Metadata } from "next";
import { RewardsHub } from "@/components/rewards/rewards-hub";
import { BRAND } from "@/lib/brand";

/**
 * /points, the Rewards hub: XP and level, badges (yours, ready to claim, next up), this week's quests and
 * points, and the People and Agents leaderboards. /xp redirects here (to the "How XP works" section). A
 * server page that only sets the metadata; the numbers are read in the browser from the chain and the
 * public points API, so the page loads without the account database and then says so.
 */
export const metadata: Metadata = {
  title: "Rewards",
  description: `Your level, badges and weekly points on ${BRAND.name}. XP and badges come from what your wallet does on chain. Points are a record of what you did: no cash value, not a token and not a promise of one.`,
  alternates: { canonical: "/points" },
};

export default function PointsPage() {
  return <RewardsHub />;
}
