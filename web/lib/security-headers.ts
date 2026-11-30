/**
 * HTTP security headers for every page and API route, used by next.config.ts.
 * Kept in its own file with no imports so it can be unit tested (security-headers.test.ts) and loaded
 * by next.config.ts. The network values below mirror lib/network.ts (a test checks they agree).
 *
 * The Content-Security-Policy follows the Next.js "without nonces" pattern: pages stay static, so
 * inline scripts are allowed, but scripts, frames, objects and form posts from any other site are
 * not. Why not nonces (audit W-06): a nonce must be new on every request, which forces every page to
 * render dynamically, and Next.js documents nonces as incompatible with partial prerendering, which
 * this app uses (cacheComponents / partialPrefetching in next.config.ts). Next's hash-based option
 * (experimental SRI) covers script files, not the inline bootstrap scripts, and is also a
 * next.config.ts change. So 'unsafe-inline' stays for scripts; the defence is that no third-party
 * script is allowed at all (TradingView now runs only in its own sandboxed iframe), plus React's
 * escaping (no dangerouslySetInnerHTML with user data).
 */

export type Header = { key: string; value: string };

export type HeaderOptions = {
  /** true when running `next dev` (hot reload needs eval and a websocket). */
  isDev: boolean;
  /** The RPC address the browser reads the chain from (NEXT_PUBLIC_RPC_URL or the public default). */
  rpcUrl: string;
};

/**
 * Robinhood Chain, the only network. The same values as lib/network.ts (this file has no imports;
 * security-headers.test.ts checks they agree).
 */
export const ROBINHOOD_RPC_URL = "https://rpc.mainnet.chain.robinhood.com";
export const ROBINHOOD_EXPLORER = "https://robinhoodchain.blockscout.com";
/** Public RPC (next.config.ts uses it when NEXT_PUBLIC_RPC_URL is not set). */
export const defaultRpcUrl = () => ROBINHOOD_RPC_URL;
export const DEFAULT_RPC_URL = defaultRpcUrl();
/** Block explorer (Blockscout), read only: the site may look up a transaction or address there. */
export const explorerApi = () => ROBINHOOD_EXPLORER;

/**
 * TradingView price charts load ONLY as a sandboxed iframe of TradingView's hosted chart page
 * (components/tradingview.tsx, lib/charts.ts TV_EMBED_ORIGIN). No TradingView script runs in SaveEZ's
 * pages, so TradingView needs no script-src, connect-src or img-src entry: the frame's own requests
 * are governed by TradingView's page, not by this policy (audit W-06).
 */
export const TRADINGVIEW_FRAMES = ["https://s.tradingview.com"];

/** Origin (scheme, host, port) of a URL, or null if it is not a valid http(s) or ws(s) URL. */
export function originOf(url: string): string | null {
  try {
    const u = new URL(url);
    return ["http:", "https:", "ws:", "wss:"].includes(u.protocol) ? u.origin : null;
  } catch {
    return null;
  }
}

export function contentSecurityPolicy({ isDev, rpcUrl }: HeaderOptions): string {
  // Robinhood Chain's public RPC and its Blockscout explorer (read only) are always allowed, plus
  // NEXT_PUBLIC_RPC_URL below (a paid RPC, or http://127.0.0.1:8545 for a local fork in development).
  // Fairblock (private pay) is not on Robinhood Chain, so its service is no longer allowed.
  const connect = new Set(["'self'", defaultRpcUrl(), explorerApi()]);
  const rpc = originOf(rpcUrl);
  if (rpc) connect.add(rpc);
  if (isDev) connect.add("ws://localhost:*").add("ws://127.0.0.1:*");

  const directives = [
    "default-src 'self'",
    // No third-party script origin at all. 'unsafe-inline' remains for Next's inline bootstrap (see the top of this file).
    // No 'wasm-unsafe-eval': it was only for the Fairblock proof engine, and private pay is off on Robinhood Chain.
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    // TradingView's chart page, in a sandboxed iframe only.
    `frame-src ${TRADINGVIEW_FRAMES.join(" ")}`,
    `connect-src ${[...connect].join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // No other site may show SaveEZ inside a frame (stops clickjacking a wallet prompt).
    "frame-ancestors 'none'",
  ];
  return directives.join("; ");
}

export function securityHeaders(options: HeaderOptions): Header[] {
  const headers: Header[] = [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(options) },
    // Older browsers that ignore frame-ancestors.
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), browsing-topics=()" },
    // Keeps popups that wallets open working, but cuts the link to windows opened by other sites.
    { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  ];
  if (!options.isDev) {
    headers.push({ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" });
  }
  return headers;
}
