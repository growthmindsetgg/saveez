import { ATTESTATION_TEXT, ATTESTATION_VERSION, PROHIBITED_COUNTRIES, countryName } from "../../jurisdiction.ts";
import type { GeoResult } from "../geo.ts";

/**
 * Who agents may help buy Robinhood stock tokens (lib/jurisdiction.ts has the lists and the reasons).
 * Two safeguards, both stated in every discovery document and prepared answer:
 * - the server refuses transaction tools from a blocked country (lib/server/geo.ts geoCheck, passed to
 *   runTool as `geo`): HTTP 451 on REST, an isError result on MCP, an error payload on A2A;
 * - the person must confirm the self-attestation below before anything is prepared or signed, and
 *   the agent says so with `attested: true` on prepare_* (audit D-W-01). Without it the steps are
 *   still built, but the answer carries `jurisdiction.attestationRequired` and must not be signed.
 * The country check sees the address the request comes from, which for an agent is the agent's own
 * server, not the person; so for agents the attestation is the control that matters.
 * Read-only tools stay available everywhere.
 */

export { ATTESTATION_TEXT, ATTESTATION_VERSION };

const NAMES = PROHIBITED_COUNTRIES.map((c) => countryName(c).replace(/^the /, ""));
const PROHIBITED = `${NAMES.slice(0, -1).join(", ")} and ${NAMES[NAMES.length - 1]}`;

export const JURISDICTION_RULE = `Robinhood stock and ETF tokens may not be offered to US persons, are restricted in Canada, the UK and Switzerland, and are prohibited in ${PROHIBITED}. Transaction tools refuse requests from those countries (code "restricted_jurisdiction", HTTP 451 over REST). Read-only tools stay available.`;

export const ATTESTATION_RULE = `Before preparing or signing anything, the person must confirm in their own words that this is true for them: "${ATTESTATION_TEXT}" Then send \`attested: true\` with prepare_* to say they did. If they cannot confirm it, or say they are in a restricted country, stop: do not prepare transactions for them and never suggest a VPN or another way around the check.`;

/** Why `attested: true` matters for agents: the server's country check sees the agent, not the person. */
export const AGENT_IP_NOTE = "SaveEZ's country check reads the address a request comes from, which for an agent is the agent's own server, not the person, so the person's own confirmation is the control that matters.";

/** The prominent note in a prepared answer sent without `attested: true`. */
export const ATTESTATION_REQUIRED = `NOT CONFIRMED: this request did not include attested: true. Before the person signs anything, ask them to confirm in their own words: "${ATTESTATION_TEXT}" If they confirm, prepare again with attested: true. If they cannot, stop and tell them not to sign. ${AGENT_IP_NOTE}`;

/**
 * The `jurisdiction` block of a prepared answer: the attestation text, whether the request said the
 * person confirmed it (`attested`), and, when it did not, `attestationRequired`.
 */
export const jurisdictionBlock = (attested = false) => ({
  attestation: ATTESTATION_TEXT,
  attestationVersion: ATTESTATION_VERSION,
  rule: ATTESTATION_RULE,
  attested,
  ...(attested ? {} : { attestationRequired: ATTESTATION_REQUIRED }),
});

/** What a refusal may say about where the request came from: the country code and status only. */
export const geoEcho = (geo: Pick<GeoResult, "country" | "status">) => ({ country: geo.country, status: geo.status });
