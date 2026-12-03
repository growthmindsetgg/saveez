/**
 * HTTP security headers for every page and API route, used by next.config.ts.
 * Kept in its own file, importing only lib/network-config.ts and lib/fairblock-config.ts (plain data, no imports), so it can be
 * unit tested (security-headers.test.ts) and loaded by next.config.ts. The network values are the
 * ones lib/network.ts uses (a test checks they agree).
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

import { FAIRBLOCK_CSP, fairblockFor } from "./fairblock-config.ts";
import { NETWORKS, resolveNetworkKey } from "./network-config.ts";

export type Header = { key: string; value: string };

export type HeaderOptions = {
  /** true when running `next dev` (hot reload needs eval and a websocket). */
  isDev: boolean;
  /** The RPC address the browser reads the chain from (NEXT_PUBLIC_RPC_URL or the public default). */
  rpcUrl: string;
  /** NEXT_PUBLIC_NETWORK value; defaults to the build's own (unset means testnet). */
  network?: string;
  /**
   * True only when NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID is set (lib/walletconnect-env.ts): allows the
   * WalletConnect hosts below. Off (the default) leaves the policy exactly as it was.
   */
  walletConnect?: boolean;
};

/**
 * Robinhood Chain mainnet and testnet: the official public RPCs and Blockscout explorers, from
 * lib/network-config.ts (no imports there either, so next.config.ts can load both files).
 */
export const ROBINHOOD_RPC_URL = NETWORKS.robinhood.rpcUrl;
export const ROBINHOOD_EXPLORER = NETWORKS.robinhood.explorer;
export const ROBINHOOD_TESTNET_RPC_URL = NETWORKS["robinhood-testnet"].rpcUrl;
export const ROBINHOOD_TESTNET_EXPLORER = NETWORKS["robinhood-testnet"].explorer;
/** The network this build runs on (NEXT_PUBLIC_NETWORK; unset means testnet). */
const selected = (network: string | undefined = process.env.NEXT_PUBLIC_NETWORK) => NETWORKS[resolveNetworkKey(network)];
/** Public RPC of the selected network (next.config.ts uses it when NEXT_PUBLIC_RPC_URL is not set). */
export const defaultRpcUrl = (network?: string) => selected(network).rpcUrl;
export const DEFAULT_RPC_URL = defaultRpcUrl();
/** Block explorer (Blockscout) of the selected network, read only: the site may look up a transaction or address there. */
export const explorerApi = (network?: string) => selected(network).explorer;

/**
 * TradingView price charts load ONLY as a sandboxed iframe of TradingView's hosted chart page
 * (components/tradingview.tsx, lib/charts.ts TV_EMBED_ORIGIN). No TradingView script runs in SaveEZ's
 * pages, so TradingView needs no script-src, connect-src or img-src entry: the frame's own requests
 * are governed by TradingView's page, not by this policy (audit W-06).
 */
export const TRADINGVIEW_FRAMES = ["https://s.tradingview.com"];

/**
 * WalletConnect (phone wallets, lib/walletconnect.ts), allowed only when its project id is set. Its SDK
 * (@walletconnect/ethereum-provider 2.21 with the @reown/appkit QR window) talks to its relay (a
 * websocket) and RPC, sends anonymous usage events (pulse), loads the wallet list and wallet logos
 * (api.web3modal.org, fetched then shown as blob: images, which img-src already allows), checks this site
 * through the Verify API (an iframe), and its QR window imports the Inter font from Google Fonts (a
 * stylesheet plus font files; no script). Checked in the browser with the QR window open (the hosts it
 * reached and the CSP errors it logged); tested in walletconnect.test.ts. Nothing here allows a script.
 */
export const WALLETCONNECT_CSP = {
  connect: [
    "wss://relay.walletconnect.org",
    "wss://relay.walletconnect.com",
    "https://rpc.walletconnect.org",
    "https://rpc.walletconnect.com",
    "https://pulse.walletconnect.org",
    "https://api.web3modal.org",
    "https://verify.walletconnect.org",
    "https://verify.walletconnect.com",
  ],
  frame: ["https://verify.walletconnect.org", "https://verify.walletconnect.com"],
  style: ["https://fonts.googleapis.com"],
  font: ["https://fonts.gstatic.com"],
} as const;

/** Origin (scheme, host, port) of a URL, or null if it is not a valid http(s) or ws(s) URL. */
export function originOf(url: string): string | null {
  try {
    const u = new URL(url);
    return ["http:", "https:", "ws:", "wss:"].includes(u.protocol) ? u.origin : null;
  } catch {
    return null;
  }
}

export function contentSecurityPolicy({ isDev, rpcUrl, network, walletConnect = false }: HeaderOptions): string {
  // The selected network's public RPC and its Blockscout explorer (read only): mainnet's on a mainnet
  // build, the testnet's on a testnet build. Plus NEXT_PUBLIC_RPC_URL below (a paid RPC, or
  // http://127.0.0.1:8545 for a local fork in development).
  const connect = new Set(["'self'", defaultRpcUrl(network), explorerApi(network)]);
  // Private pay (Fairblock, lib/fairblock-config.ts) only where Fairblock is deployed: Robinhood Chain
  // mainnet, not the testnet. Its SDK makes keys and proofs in WebAssembly ('wasm-unsafe-eval', no
  // script origin) and reports each step to Fairblock's own record service (optional for the payment).
  const fairblock = !!fairblockFor(selected(network).chainId);
  const rpc = originOf(rpcUrl);
  if (rpc) connect.add(rpc);
  if (isDev) connect.add("ws://localhost:*").add("ws://127.0.0.1:*");
  if (walletConnect) for (const h of WALLETCONNECT_CSP.connect) connect.add(h);
  if (fairblock) for (const h of FAIRBLOCK_CSP.connect) connect.add(h);
  const wcFrames = walletConnect ? ` ${WALLETCONNECT_CSP.frame.join(" ")}` : "";
  const wcFonts = walletConnect ? ` ${WALLETCONNECT_CSP.font.join(" ")}` : "";
  const wcStyles = walletConnect ? ` ${WALLETCONNECT_CSP.style.join(" ")}` : "";

  const directives = [
    "default-src 'self'",
    // No third-party script origin at all. 'unsafe-inline' remains for Next's inline bootstrap (see the top of this file).
    // 'wasm-unsafe-eval' only on a build where private pay runs (the Fairblock proof engine); it allows
    // compiling WebAssembly, not JavaScript eval, and adds no script origin.
    `script-src 'self' 'unsafe-inline'${fairblock ? " 'wasm-unsafe-eval'" : ""}${isDev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'unsafe-inline'${wcStyles}`,
    "img-src 'self' blob: data:",
    `font-src 'self'${wcFonts}`,
    // TradingView's chart page, in a sandboxed iframe only (and WalletConnect's Verify frame when it is on).
    `frame-src ${TRADINGVIEW_FRAMES.join(" ")}${wcFrames}`,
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
