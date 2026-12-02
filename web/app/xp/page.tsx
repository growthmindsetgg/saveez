import { redirect } from "next/navigation";

/**
 * /xp now lives in the Rewards hub (/points), in its "How XP works" section, so XP, badges and weekly
 * points are explained in one place. Old links and bookmarks land there. Agents are unaffected:
 * `Accept: text/markdown` on /xp is rewritten to /md/xp before this page runs (next.config.ts), and
 * /md/xp, the `explain` topic "xp" and `get_progress` keep the same rules (lib/game.ts).
 * A temporary redirect on purpose, so the address can come back without stale browser caches.
 */
export default function XpPage() {
  redirect("/points#how-xp");
}
