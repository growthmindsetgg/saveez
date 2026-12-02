/**
 * The bridge pages use to ask "can this portfolio's numbers be acted on?" (red audit I-03).
 *
 * NOTE (WP-A): this file was created by another work package as a stand-in until usePortfolio returned
 * `ready`. It was overwritten by mistake while WP-A added the core-read check (now in
 * lib/portfolio-core.ts) and restored here with the same export and meaning. usePortfolio now returns
 * `ready` (true once every core read came back without error), so this reads it, and falls back to the
 * old "loaded" test for any older object without the flag.
 */
export function portfolioReady(p: { ready?: boolean; loading?: boolean; user?: unknown }): boolean {
  if (typeof p.ready === "boolean") return p.ready;
  return !!p.user && !p.loading;
}
