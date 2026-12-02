import { blockedMessage, isBlockedStatus, jurisdictionOf, normalizeCountry, type JurisdictionStatus } from "../jurisdiction.ts";
import { JURISDICTION_ENFORCED } from "../network.ts";
import { edgeConfigProblem, validHeaderName } from "./edge-config.ts";

/**
 * Server-side country check for routes that prepare transactions with Robinhood stock tokens
 * (lib/jurisdiction.ts has the lists and the reasons). Shared on purpose: the agent and markets
 * routes can call `geoGuard(request)` too.
 *
 *   const blocked = geoGuard(request);
 *   if (blocked) return blocked;           // 451 with a plain-words reason (503 when the site is misconfigured)
 *
 * Where the country comes from:
 * - On Vercel (process.env.VERCEL === "1"): the `x-vercel-ip-country` header, which Vercel's edge sets
 *   from the visitor's IP address.
 * - Anywhere else: only the header named in GEO_COUNTRY_HEADER (for example `cf-ipcountry` behind
 *   Cloudflare), and only if that proxy overwrites it. Without a trusted proxy a visitor can send the
 *   header themselves, so it is not read by default.
 * - `next dev` only: GEO_TEST_COUNTRY=US pretends the visitor is in that country, to try the notice.
 *
 * Fails CLOSED in production (audit D-W-01):
 * - Unknown country (no header, Tor "T1", a pseudo or reserved code such as "EU", "XX", "A1", "ZZ";
 *   lib/jurisdiction.ts PSEUDO_COUNTRY_CODES): blocked, unless the operator explicitly sets
 *   GEO_ALLOW_UNKNOWN=1. In development unknown is allowed (GEO_BLOCK_UNKNOWN=1 blocks it there too).
 * - Off Vercel without GEO_COUNTRY_HEADER and TRUSTED_IP_HEADER (lib/server/edge-config.ts): every
 *   transaction route refuses with a configuration error (reason "config", HTTP 503), whatever
 *   GEO_ALLOW_UNKNOWN says.
 *
 * LIMITS, said plainly: this is an IP check. A VPN, proxy or Tor exit in another country gets past it,
 * and an IP database can be wrong. For agents the address is the agent's own server, not the person,
 * so for them the self-attestation (`attested: true`, lib/server/agent) is the control that matters.
 * It is one safeguard next to the self-attestation on /start and the terms, not proof of where a
 * person lives. It never blocks exits: withdraw, repay and sell routes must not call it.
 *
 * Testnet (lib/network.ts JURISDICTION_ENFORCED false): the code stays, but it blocks nothing,
 * because the Robinhood Chain testnet runs SaveEZ's own test tokens, which are not securities.
 */

export type GeoEnv = {
  VERCEL?: string;
  NODE_ENV?: string;
  GEO_COUNTRY_HEADER?: string;
  /** Development only: also block an unknown country (production blocks it unless GEO_ALLOW_UNKNOWN=1). */
  GEO_BLOCK_UNKNOWN?: string;
  /** Production: "1" lets a visitor whose country is unknown (also Tor and pseudo codes) through: an explicit opt-out of failing closed. */
  GEO_ALLOW_UNKNOWN?: string;
  GEO_TEST_COUNTRY?: string;
  /** Read only for the edge configuration check (lib/server/edge-config.ts). */
  TRUSTED_IP_HEADER?: string;
  /**
   * Whether the check may block. Not an environment variable: the default reads lib/network.ts
   * JURISDICTION_ENFORCED (false only on the Robinhood Chain testnet, whose test tokens are not
   * securities). Missing in an explicit env means true (fail closed).
   */
  enforced?: boolean;
};

/** Why a visitor is blocked: a listed country, a country that could not be told, or a site that is not set up. */
export type GeoReason = "country" | "unknown" | "config";

export type GeoResult = {
  /** Two-letter country code, or null when unknown. */
  country: string | null;
  status: JurisdictionStatus;
  /** True when transaction-preparing routes must refuse. */
  blocked: boolean;
  /** Where the country came from. */
  source: "vercel" | "header" | "test" | "none";
  /** Set when blocked. */
  reason?: GeoReason;
  /** Plain-words reason, set when blocked. */
  message?: string;
};

const fromProcess = (): GeoEnv => ({
  VERCEL: process.env.VERCEL,
  NODE_ENV: process.env.NODE_ENV,
  GEO_COUNTRY_HEADER: process.env.GEO_COUNTRY_HEADER,
  GEO_BLOCK_UNKNOWN: process.env.GEO_BLOCK_UNKNOWN,
  GEO_ALLOW_UNKNOWN: process.env.GEO_ALLOW_UNKNOWN,
  GEO_TEST_COUNTRY: process.env.GEO_TEST_COUNTRY,
  TRUSTED_IP_HEADER: process.env.TRUSTED_IP_HEADER,
  enforced: JURISDICTION_ENFORCED,
});

export const UNKNOWN_COUNTRY_MESSAGE =
  "SaveEZ could not tell which country you are in, so it cannot offer tokenized stocks right now. If you use a VPN, proxy or Tor, the check cannot see your country. You can still view the site, and sell, withdraw or repay anything you already hold.";

/** The visitor's country and where it came from (see the top of this file). */
function readCountry(headers: Headers, env: GeoEnv): { country: string | null; source: GeoResult["source"] } {
  let country: string | null = null;
  let source: GeoResult["source"] = "none";
  if (env.NODE_ENV === "development" && normalizeCountry(env.GEO_TEST_COUNTRY)) {
    country = normalizeCountry(env.GEO_TEST_COUNTRY);
    source = "test";
  } else if (env.VERCEL === "1") {
    country = normalizeCountry(headers.get("x-vercel-ip-country"));
    source = country ? "vercel" : "none";
  } else if (validHeaderName(env.GEO_COUNTRY_HEADER)) {
    country = normalizeCountry(headers.get(env.GEO_COUNTRY_HEADER.trim()));
    source = country ? "header" : "none";
  }
  return { country, source };
}

/** The visitor's country and whether SaveEZ may offer stock tokens to them. Pure over its inputs. */
export function geoCheck(headers: Headers, env: GeoEnv = fromProcess()): GeoResult {
  // Testnet: never blocks (checked before the edge configuration too, so a self-hosted testnet site
  // without the proxy headers does not answer 503). The country is still read for information.
  if (env.enforced === false) {
    const country = readCountry(headers, env);
    return { country: country.country, status: jurisdictionOf(country.country), blocked: false, source: country.source };
  }
  const config = edgeConfigProblem(env);
  if (config) return { country: null, status: "unknown", blocked: true, source: "none", reason: "config", message: config.message };

  const { country, source } = readCountry(headers, env);
  const status = jurisdictionOf(country);
  if (isBlockedStatus(status)) return { country, status, blocked: true, source, reason: "country", message: blockedMessage(country) };
  if (status === "unknown") {
    // Tor and the CDN pseudo-codes are unknown too (normalizeCountry), so they follow the same rule.
    const blockUnknown = env.NODE_ENV === "production" ? env.GEO_ALLOW_UNKNOWN !== "1" : env.GEO_BLOCK_UNKNOWN === "1";
    if (blockUnknown) return { country: null, status, blocked: true, source, reason: "unknown", message: UNKNOWN_COUNTRY_MESSAGE };
  }
  return { country, status, blocked: false, source };
}

/**
 * The refusal for a blocked visitor. Never cached.
 * - 451 (Unavailable For Legal Reasons) for a listed or unknown country, code "restricted_jurisdiction".
 * - 503 with code "geo_not_configured" when the site itself is not set up (reason "config").
 */
export function geoBlockedResponse(geo: GeoResult): Response {
  const config = geo.reason === "config";
  return new Response(
    JSON.stringify({
      error: geo.message ?? blockedMessage(geo.country),
      code: config ? "geo_not_configured" : "restricted_jurisdiction",
      geo: { country: geo.country, status: geo.status, ...(geo.reason ? { reason: geo.reason } : {}) },
    }),
    {
      status: config ? 503 : 451,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    },
  );
}

/**
 * For transaction-preparing route handlers: a 451 (or 503 configuration error) response when the
 * visitor may not be offered stock tokens here, otherwise null. Do NOT use on exits (withdraw, repay,
 * sell) or on read-only public pages.
 */
export function geoGuard(request: Request, env?: GeoEnv): Response | null {
  const geo = geoCheck(request.headers, env);
  if (geo.reason === "config") console.error("geo: transaction routes refused: production off Vercel needs", edgeConfigProblem(env ?? fromProcess())?.missing.join(" and "));
  return geo.blocked ? geoBlockedResponse(geo) : null;
}
