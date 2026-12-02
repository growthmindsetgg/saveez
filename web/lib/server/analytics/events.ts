import { z } from "zod";

/**
 * What the browser beacon (components/analytics-beacon.tsx) may report to POST /api/track: only the
 * things the server cannot see itself. No framework or Node code in here, so the client can import
 * the types (type-only imports, erased from the bundle).
 */

/** Kinds of action counted as prepared and confirmed. `limit_order` is a limit sell order (SellRouter.placeOrder). */
export const ACTIONS = ["plan", "buy", "sell", "limit_order", "deposit", "withdraw", "borrow", "repay", "earn", "gift", "payroll", "other"] as const;
export type Action = (typeof ACTIONS)[number];

/** Where a transaction was prepared. "agent" is set by the server only (agent routes), never by the beacon. */
export const SOURCES = ["app", "chat", "agent"] as const;
export type Source = (typeof SOURCES)[number];

/** Page paths are at most this long; the server maps them to a route template anyway. */
const MAX_PATH = 200;

export const trackEventSchema = z.discriminatedUnion("event", [
  // A client-side navigation (the first page load is counted by proxy.ts).
  z.object({ event: z.literal("pageview"), path: z.string().min(1).max(MAX_PATH).startsWith("/") }).strict(),
  // A wallet connected in this browser. The address is hashed on the server and never stored.
  z.object({ event: z.literal("wallet_connected"), wallet: z.string().regex(/^0x[0-9a-fA-F]{40}$/) }).strict(),
  // A transaction the person was asked to sign, and one whose receipt confirmed it.
  z.object({ event: z.literal("tx_prepared"), action: z.enum(ACTIONS), source: z.enum(["app", "chat"]).default("app") }).strict(),
  z.object({ event: z.literal("tx_confirmed"), action: z.enum(ACTIONS), source: z.enum(["app", "chat"]).default("app") }).strict(),
]);

export type TrackEvent = z.input<typeof trackEventSchema>;
export type ParsedTrackEvent = z.output<typeof trackEventSchema>;
