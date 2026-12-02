import type { Metadata } from "next";
import { PointsView } from "@/components/points/points-view";
import { BRAND } from "@/lib/brand";

/**
 * /points: weekly points, the People and Agents leaderboards and how points work. A server page that
 * only sets the metadata; the numbers are read in the browser from the public points API
 * (/api/points), so the page loads without the account database and then says so.
 */
export const metadata: Metadata = {
  title: "Points",
  description: `Your weekly points on ${BRAND.name}: a record of what you did. No cash value, not a token and not a promise of one.`,
  alternates: { canonical: "/points" },
};

export default function PointsPage() {
  return <PointsView />;
}
