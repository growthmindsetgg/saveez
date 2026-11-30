/**
 * SAMPLE DATA for the Research pages, used only when /api/research/weekly is missing or fails.
 * `kind: "sample"` makes every page show a "Sample data" label.
 *
 * It is the same labelled sample report the server falls back to (web/lib/research/sample-weekly.json,
 * checked by lib/research/engine/snapshot.test.ts): every number in it is marked "Sample:" and cites
 * "Sample data (not real market data)". The text is hand-written demo copy, not model output and not
 * a view on any real asset.
 */
import type { WeeklyReport } from "@/lib/research/types";
import sampleWeeklyJson from "@/lib/research/sample-weekly.json";

export const SAMPLE_WEEKLY: WeeklyReport = sampleWeeklyJson as unknown as WeeklyReport;

/** The sample's own last daily close for an asset (a sample number, never a market price). */
export function samplePrice(assetId: string): number | undefined {
  const a = SAMPLE_WEEKLY.assets.find((x) => x.assetId === assetId);
  const v = a?.facts.find((f) => f.id === "px.1d.last")?.value;
  return typeof v === "number" ? v : undefined;
}
