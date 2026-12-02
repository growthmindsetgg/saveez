import type { Action, Source } from "./events.ts";

/**
 * Cheap request classification for proxy.ts: path and headers only, never the body. Pure, so it is
 * unit tested (classify.test.ts).
 *
 * Every count from here is a REQUEST, not a success: a prepare request that the route then refuses
 * is still counted as prepared.
 */

export type AgentKind = "mcp" | "rest" | "a2a" | "discovery";
export const AGENT_KINDS: AgentKind[] = ["mcp", "rest", "a2a", "discovery"];

export type Usage = { event: "chat_message" } | { action: Action; source: Source; stage: "prep" | "conf" };

export type Hit =
  | { type: "skip" }
  /** A human page view (a full document load; client-side navigations come from the beacon). */
  | { type: "page"; page: string }
  /** A crawler or script fetching a page. */
  | { type: "bot"; page: string; ua: string }
  /** A request to the agent surface. `ua` is a sanitized product token, never the full string. */
  | { type: "agent"; kind: AgentKind; ua: string; usage?: Usage }
  /** A human action the server can see (a chat message, a Markets buy prepared in the browser). */
  | { type: "usage"; usage: Usage };

type HeaderReader = { get(name: string): string | null };

/** Never counted: the admin area, the beacon itself, framework internals. */
export function isExcluded(pathname: string): boolean {
  const p = pathname.toLowerCase();
  return (
    p === "/admin" ||
    p.startsWith("/admin/") ||
    p === "/api/admin" ||
    p.startsWith("/api/admin/") ||
    p === "/api/track" ||
    p.startsWith("/_next/") ||
    p.startsWith("/__next") ||
    p === "/favicon.ico"
  );
}

/** True for the admin area (noindex, no-store). */
export function isAdminPath(pathname: string): boolean {
  const p = pathname.toLowerCase();
  return p === "/admin" || p.startsWith("/admin/") || p === "/api/admin" || p.startsWith("/api/admin/");
}

const BOT_UA =
  /bot\b|bot\/|crawl|spider|slurp|bingpreview|facebookexternalhit|embedly|quora link preview|whatsapp|telegrambot|discordbot|slackbot|slack-imgproxy|twitterbot|linkedinbot|pinterestbot|headless|phantomjs|puppeteer|playwright|selenium|lighthouse|pagespeed|gtmetrix|python-requests|python-urllib|aiohttp|httpx|curl\/|wget|go-http-client|java\/|okhttp|axios|node-fetch|undici|libwww|scrapy|semrush|ahrefs|mj12|dotbot|petalbot|yandex|baiduspider|duckduck|gptbot|chatgpt|oai-searchbot|claude|anthropic|perplexity|ccbot|bytespider|amazonbot|applebot|google-extended|googleother|uptime|pingdom|statuscake|monitor|preview|validator|feed|archive\.org|ia_archiver/i;

/** Common crawler and script user agents. An empty user agent counts as a bot. */
export function isBot(ua: string | null): boolean {
  if (!ua || !ua.trim()) return true;
  return BOT_UA.test(ua);
}

/** Tokens that say nothing about who is asking. */
const GENERIC = new Set(["mozilla", "applewebkit", "khtml", "like", "gecko", "chrome", "safari", "compatible", "version", "mobile", "windows", "linux", "x11", "macintosh", "intel", "win64", "x64", "u", "en-us"]);

/**
 * A short product label for an agent or bot user agent, for example "ClaudeBot/1.0" or
 * "python-httpx/0.27". Printable ASCII product tokens only: anything with "@", ":" or a slash path
 * (emails, URLs) is dropped, at most two tokens, at most 48 characters. Human user agents are never
 * passed here.
 */
export function uaLabel(ua: string | null): string {
  if (!ua || !ua.trim()) return "(none)";
  const ascii = ua.replace(/[^\x20-\x7e]/g, " ").slice(0, 512);
  const tokens = ascii
    .split(/[\s;()+,]+/)
    .filter((t) => /^[A-Za-z][A-Za-z0-9._-]{0,31}(\/[A-Za-z0-9._-]{1,16})?$/.test(t))
    .filter((t) => !GENERIC.has(t.split("/")[0].toLowerCase()));
  if (!tokens.length) return "(other)";
  return tokens.slice(0, 2).join(" ").slice(0, 48);
}

/**
 * Route template for a page path, so the "top pages" list never holds an address, a long id or 404
 * spam: known routes only, dynamic segments replaced, everything else "(other)".
 */
const STATIC_PAGES = new Set([
  "/",
  "/start",
  "/invest",
  "/markets",
  "/research",
  "/research/plans",
  "/research/portfolio",
  "/research/review",
  "/borrow",
  "/dashboard",
  "/demo",
  "/employer",
  "/gifts",
  "/pay",
  "/risk",
  "/themes",
  "/agents",
  "/sell",
]);

export function pageTemplate(pathname: string): string {
  const p = (pathname.replace(/\/+$/, "") || "/").toLowerCase();
  if (STATIC_PAGES.has(p)) return p;
  if (/^\/markets\/[^/]+$/.test(p)) return "/markets/[ticker]";
  if (/^\/research\/[^/]+$/.test(p)) return "/research/[asset]";
  if (p === "/guide" || p.startsWith("/guide/")) return "/guide";
  return "(other)";
}

const PREPARE_TOOLS: Record<string, Action> = {
  prepare_buy: "buy",
  prepare_sip_plan: "plan",
  prepare_deposit: "deposit",
  prepare_sell: "sell",
  prepare_limit_sell: "limit_order",
};

/** The action for an agent tool name, or null for read tools and unknown names. */
export const actionOfTool = (tool: string): Action | null => PREPARE_TOOLS[tool] ?? null;

const DISCOVERY_FILES = new Set(["/llms.txt", "/llms-full.txt", "/openapi.json"]);

/** True when the request came from a page of this site in a browser (fetch metadata headers). */
function fromOurPage(h: HeaderReader): boolean {
  return h.get("sec-fetch-site") === "same-origin" && !!h.get("sec-fetch-mode");
}

/** A prefetch or an RSC payload request: not a page view. */
function isPrefetchOrRsc(h: HeaderReader): boolean {
  return (
    !!h.get("rsc") ||
    !!h.get("next-router-prefetch") ||
    !!h.get("next-router-segment-prefetch") ||
    !!h.get("next-router-state-tree") ||
    h.get("purpose") === "prefetch" ||
    (h.get("sec-purpose") ?? "").includes("prefetch") ||
    !!h.get("x-middleware-prefetch")
  );
}

export function classifyRequest(req: { method: string; pathname: string; headers: HeaderReader }): Hit {
  const method = req.method.toUpperCase();
  if (method !== "GET" && method !== "POST") return { type: "skip" };
  const raw = req.pathname || "/";
  if (isExcluded(raw)) return { type: "skip" };
  const p = (raw.replace(/\/+$/, "") || "/").toLowerCase();
  const h = req.headers;
  const ua = h.get("user-agent");

  // Agent surface.
  if (p === "/mcp" || p.startsWith("/mcp/")) return { type: "agent", kind: "mcp", ua: uaLabel(ua) };
  if (p === "/a2a" || p.startsWith("/a2a/")) return { type: "agent", kind: "a2a", ua: uaLabel(ua) };
  if (p === "/api/agent" || p.startsWith("/api/agent/")) {
    const action = method === "POST" ? actionOfTool(p.slice("/api/agent/".length)) : null;
    return { type: "agent", kind: "rest", ua: uaLabel(ua), ...(action ? { usage: { action, source: "agent" as const, stage: "prep" as const } } : {}) };
  }
  if (method === "GET" && (DISCOVERY_FILES.has(p) || p.startsWith("/.well-known/") || p === "/md" || p.startsWith("/md/"))) {
    return { type: "agent", kind: "discovery", ua: uaLabel(ua) };
  }

  // Other API routes: only the human actions worth counting.
  if (p === "/api" || p.startsWith("/api/")) {
    if (method !== "POST") return { type: "skip" };
    if (p === "/api/chat") return { type: "usage", usage: { event: "chat_message" } };
    if (/^\/api\/markets\/[^/]+\/buy$/.test(p)) {
      // The Markets buy body is also open to agents: a request not from our page counts as an agent.
      if (fromOurPage(h)) return { type: "usage", usage: { action: "buy", source: "app", stage: "prep" } };
      return { type: "agent", kind: "rest", ua: uaLabel(ua), usage: { action: "buy", source: "agent", stage: "prep" } };
    }
    return { type: "skip" };
  }

  if (method !== "GET") return { type: "skip" };
  // A page asked for as markdown is an agent reading the site.
  if ((h.get("accept") ?? "").includes("text/markdown")) return { type: "agent", kind: "discovery", ua: uaLabel(ua) };
  if (isPrefetchOrRsc(h)) return { type: "skip" };

  if (isBot(ua)) return { type: "bot", page: pageTemplate(p), ua: uaLabel(ua) };

  // A human page view: a top-level document load only (images, scripts and fetches are not views).
  const dest = h.get("sec-fetch-dest");
  const isDocument = dest ? dest === "document" : (h.get("accept") ?? "").includes("text/html");
  if (!isDocument) return { type: "skip" };
  return { type: "page", page: pageTemplate(p) };
}
