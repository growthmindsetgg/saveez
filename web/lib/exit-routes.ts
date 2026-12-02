/**
 * Which app pages must stay reachable for a connected wallet that has not finished /start (red audit
 * O-01). Pure, so the rule is unit tested (lib/exit-routes.test.ts).
 *
 * A wallet with no account type on this device (new browser, cleared data) used to be sent to /start
 * from every page. Someone who cannot finish /start (geo-blocked, an unknown country, or unable to
 * attest) could then never sell, repay, withdraw or claim pay, which breaks the CLAUDE.md rule "never
 * block exits with the jurisdiction safeguards". These pages hold an exit, so they never redirect:
 * - /sell: sell now, limit orders, cancel orders.
 * - /pay: claim pay as cash.
 * - /borrow and /risk: repay, unlock, take assets out of the vault.
 * - /invest: take earning cash back, cancel a plan.
 * - /employer: withdraw unallocated treasury cash, reclaim, pause a schedule.
 * - /gifts: take a sent gift back, decline one.
 * Buying is not opened up by this: every transaction still passes the send-time jurisdiction gate
 * (lib/tx-eligibility.ts), which lets exits through and stops buys without the attestation.
 */
export const EXIT_PATHS = ["/sell", "/pay", "/borrow", "/risk", "/invest", "/employer", "/gifts"] as const;

const under = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

/** True when the page holds a way out (sell, repay, withdraw, claim as cash) and must never redirect. */
export function isExitPath(pathname: string): boolean {
  return EXIT_PATHS.some((p) => under(pathname, p));
}

/**
 * Whether the shell sends a connected wallet to /start. Only when the wallet still needs setup, is the
 * person's own (not a read-only "?view=" page) and the page holds no exit. On exit pages the shell shows
 * a "Finish setting up" notice instead.
 */
export function shouldSendToStart(s: { needsSetup: boolean; readOnly: boolean; pathname: string }): boolean {
  return s.needsSetup && !s.readOnly && !isExitPath(s.pathname);
}
