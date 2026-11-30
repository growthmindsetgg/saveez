/**
 * What a production deployment needs from the host in front of it before SaveEZ may prepare
 * transactions (audit D-W-01 point 3 and D-W-06). One shared check, used per request by the country
 * check (lib/server/geo.ts geoCheck), so every transaction-preparing route (the markets buy, agent
 * prepare_* over REST, MCP and A2A, chat card turns) refuses with the same configuration error.
 *
 * - On Vercel (VERCEL=1) the platform sets both the visitor's country (`x-vercel-ip-country`) and
 *   address (`x-real-ip`): nothing else is needed.
 * - Anywhere else, in production, both must be named explicitly, and only when the proxy in front
 *   overwrites them on every request:
 *   - GEO_COUNTRY_HEADER: the visitor's country (for example `cf-ipcountry` behind Cloudflare);
 *     without it no country can be read, so every visitor would be "unknown".
 *   - TRUSTED_IP_HEADER: the visitor's address for rate limits (for example `cf-connecting-ip`);
 *     without it every visitor shares one rate-limit bucket.
 * - `next dev` (NODE_ENV not "production") keeps working without either.
 *
 * GEO_ALLOW_UNKNOWN does not lift this: it only decides what happens to a visitor whose country the
 * named header could not tell. Read-only pages and exits never call this check.
 */

export type EdgeEnv = {
  NODE_ENV?: string;
  VERCEL?: string;
  GEO_COUNTRY_HEADER?: string;
  TRUSTED_IP_HEADER?: string;
};

/** A header name we are willing to read: letters, digits and dashes only. */
export const validHeaderName = (name: string | undefined): name is string => !!name && /^[a-z0-9-]{1,64}$/i.test(name.trim());

export const EDGE_CONFIG_MESSAGE =
  "This SaveEZ site is not set up to check visitors' country and address, so it cannot prepare transactions right now. Read-only pages, withdrawals and repayments still work.";

/**
 * Null when this deployment may prepare transactions; otherwise the missing settings (for logs and
 * the operator) and a plain-words message for the visitor. Pure over its input.
 */
export function edgeConfigProblem(env: EdgeEnv): { missing: string[]; message: string } | null {
  if (env.NODE_ENV !== "production" || env.VERCEL === "1") return null;
  const missing: string[] = [];
  if (!validHeaderName(env.GEO_COUNTRY_HEADER)) missing.push("GEO_COUNTRY_HEADER");
  if (!validHeaderName(env.TRUSTED_IP_HEADER)) missing.push("TRUSTED_IP_HEADER");
  return missing.length ? { missing, message: EDGE_CONFIG_MESSAGE } : null;
}
