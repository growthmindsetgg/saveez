import { NETWORK_INFO } from "./env.ts";
import { AGENT_RULES, rateLimitExhausted, rateLimitPolicy } from "./limit.ts";
import type { Rule } from "../rate-limit.ts";

/**
 * Response helpers for the agent surface. Wildcard CORS is used ONLY for static discovery documents
 * and public read-only GET endpoints (no cookies are read on any of them). Anything that prepares a
 * transaction or speaks JSON-RPC gets no CORS header.
 */

export const PUBLIC_CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Accept, Content-Type",
  "Access-Control-Max-Age": "86400",
  "Access-Control-Expose-Headers": "RateLimit-Policy, RateLimit, Retry-After, x-markdown-tokens",
};

/**
 * `RateLimit-Policy` headers for agent answers, by surface. Read GETs: 120 a minute (the same numbers
 * as proxy.ts's read rule when the account database counts them). prepare_*: the shared 20 a minute.
 * MCP and A2A: messages, plus prepare_* calls inside them.
 */
export const RATE_POLICY = {
  read: { "RateLimit-Policy": rateLimitPolicy(AGENT_RULES.read) },
  prepare: { "RateLimit-Policy": rateLimitPolicy(AGENT_RULES.prepare) },
  rpc: { "RateLimit-Policy": rateLimitPolicy(AGENT_RULES.rpc, AGENT_RULES.prepare) },
} satisfies Record<string, Record<string, string>>;

const DISCOVERY_CACHE = "public, max-age=300, s-maxage=3600";

export function discoveryJson(body: unknown, contentType = "application/json"): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status: 200,
    headers: { "Content-Type": `${contentType}; charset=utf-8`, "Cache-Control": DISCOVERY_CACHE, ...PUBLIC_CORS },
  });
}

export function discoveryText(body: string, contentType: string, extra: Record<string, string> = {}): Response {
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": `${contentType}; charset=utf-8`, "Cache-Control": DISCOVERY_CACHE, ...PUBLIC_CORS, ...extra },
  });
}

/** Rough token count for x-markdown-tokens (about 4 characters a token). */
export const tokenEstimate = (text: string) => String(Math.ceil(text.length / 4));

/**
 * A markdown response. `negotiated`: the markdown version of an HTML page, which next.config.ts
 * rewrites to app/md when a request sends Accept: text/markdown. Next.js replaces the Vary header of
 * app pages with its own, so the HTML variant cannot be relied on to carry `Vary: Accept` (audit
 * A-08). The markdown variant is therefore never stored by shared caches (`private`): a cache that
 * keys on the URL only can then never hand markdown to a browser asking for the page.
 */
export function markdown(body: string, status = 200, extra: Record<string, string> = {}, opts: { negotiated?: boolean } = {}): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      Vary: "Accept",
      "x-markdown-tokens": tokenEstimate(body),
      "Cache-Control": opts.negotiated ? "private, max-age=60" : "public, max-age=60, s-maxage=300",
      ...PUBLIC_CORS,
      ...extra,
    },
  });
}

export function preflight(): Response {
  return new Response(null, { status: 204, headers: PUBLIC_CORS });
}

/** JSON for agent endpoints. `cors` only for public read-only GETs. Never cached. */
export function agentJson(body: unknown, status = 200, opts: { cors?: boolean; headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...(opts.cors ? PUBLIC_CORS : {}), ...(opts.headers ?? {}) },
  });
}

export const tooManyMessage = (retryAfter: number) =>
  `Too many requests. Wait ${retryAfter} seconds and try again (limits per client: prepare_* 20 calls a minute across REST, MCP and A2A; read tools 120 a minute; MCP/A2A 60 messages a minute, every message in a batch counts).`;

/** A 429 in the agent error shape. With `rule`, also the IETF RateLimit and RateLimit-Policy fields for it. */
export const tooMany = (retryAfter: number, rule?: Rule) =>
  agentJson({ ok: false, network: NETWORK_INFO, error: tooManyMessage(retryAfter), code: "rate_limited", retryAfterSeconds: retryAfter }, 429, {
    headers: { "Retry-After": String(retryAfter), ...(rule ? { RateLimit: rateLimitExhausted(rule, retryAfter), "RateLimit-Policy": rateLimitPolicy(rule) } : {}) },
  });

/** The same, shaped as a JSON-RPC error for /mcp and /a2a. */
export const tooManyRpc = (retryAfter: number) =>
  agentJson({ jsonrpc: "2.0", id: null, error: { code: -32029, message: tooManyMessage(retryAfter), data: { retryAfterSeconds: retryAfter } } }, 429, { headers: { "Retry-After": String(retryAfter) } });

/** Reads a JSON body of at most `max` bytes. */
export async function readBody(request: Request, max = 32_768): Promise<{ ok: true; text: string } | { ok: false; status: number; error: string }> {
  const len = Number(request.headers.get("content-length") ?? "0");
  if (len > max) return { ok: false, status: 413, error: "Request body too large." };
  const text = await request.text().catch(() => null);
  if (text === null) return { ok: false, status: 400, error: "Could not read the request body." };
  if (text.length > max) return { ok: false, status: 413, error: "Request body too large." };
  return { ok: true, text };
}
