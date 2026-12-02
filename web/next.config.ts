import type { NextConfig } from "next";
import { parseNetworkKey } from "./lib/network-config.ts";
import { DEFAULT_RPC_URL, securityHeaders } from "./lib/security-headers.ts";
import { walletConnectProjectId } from "./lib/walletconnect-env.ts";

/**
 * Agent discovery (docs/AGENTS-API.md). Requests that ask for markdown (`Accept: text/markdown`) get
 * the markdown version of these public pages from app/md; everyone else gets the normal page.
 * Only public, wallet-independent pages are listed here.
 */
const ACCEPTS_MARKDOWN = { type: "header" as const, key: "accept", value: "(.*)text/markdown(.*)" };
const MARKDOWN_PAGES: { source: string; md: string }[] = [
  { source: "/", md: "/md" },
  { source: "/start", md: "/md/start" },
  { source: "/invest", md: "/md/invest" },
  { source: "/markets", md: "/md/markets" },
  { source: "/agents", md: "/md/agents" },
  { source: "/docs", md: "/md/docs" },
  { source: "/guide", md: "/md/docs" },
  { source: "/xp", md: "/md/xp" },
];
/** RFC 8288 Link header on the home page: where agents find the API catalog, API description and docs. */
const DISCOVERY_LINK = [
  '</.well-known/api-catalog>; rel="api-catalog"',
  '</openapi.json>; rel="service-desc"; type="application/openapi+json"',
  '</docs>; rel="service-doc"; type="text/html"',
  '</llms.txt>; rel="describedby"; type="text/markdown"',
  '</md>; rel="alternate"; type="text/markdown"',
].join(", ");

const nextConfig: NextConfig = {
  // The production build type-checks app code only. Unit tests (some read docs/ outside web/) are
  // type-checked by `npx tsc --noEmit -p .` and run by `npm test`.
  typescript: { tsconfigPath: "tsconfig.build.json" },
  // The footer's build id (lib/build-id.ts, red audit R2-A11): Vercel's commit or deployment id, also
  // for CLI deploys where the NEXT_PUBLIC_VERCEL_* copies are not exposed. Ids only, nothing secret.
  env: {
    NEXT_PUBLIC_BUILD_SHA: process.env.VERCEL_GIT_COMMIT_SHA ?? "",
    NEXT_PUBLIC_BUILD_DEPLOYMENT: process.env.VERCEL_DEPLOYMENT_ID ?? "",
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Security headers on every page and API route (see lib/security-headers.ts).
  async headers() {
    const headers = securityHeaders({
      isDev: process.env.NODE_ENV === "development",
      rpcUrl: process.env.NEXT_PUBLIC_RPC_URL || DEFAULT_RPC_URL,
      // WalletConnect's hosts only when its project id is set (lib/walletconnect.ts); otherwise the policy is unchanged.
      walletConnect: !!walletConnectProjectId(),
    });
    return [
      { source: "/:path*", headers },
      // Every page with a markdown version (the home page included) answers differently by Accept,
      // so caches must keep the two apart. Caveat (audit A-08): `next start` replaces the Vary
      // header of rendered app pages with its own (app-page runtime calls res.setHeader("Vary")
      // after these headers are applied), and a header set in proxy.ts goes the same way. A host
      // that applies config headers at its edge (for example Vercel) may keep it; not verified. The
      // markdown variant is therefore served with `Cache-Control: private` (app/md), so a cache
      // keyed on the URL only can never hand markdown to a browser.
      ...MARKDOWN_PAGES.map((p) => ({ source: p.source, headers: [{ key: "Vary", value: "Accept" }] })),
      // One Link header with every rel (a second entry with the same key would replace this one).
      { source: "/", headers: [{ key: "Link", value: DISCOVERY_LINK }] },
    ];
  },
  // Addresses from the first version of the site keep working.
  async redirects() {
    return [
      { source: "/employee", destination: "/pay", permanent: false },
      // The full guide is a static site in public/guide (built by docs-site/build.mjs).
      // Markdown clients are not redirected: they get the markdown guide (rewrite below).
      { source: "/guide", destination: "/guide/index.html", permanent: false, missing: [ACCEPTS_MARKDOWN] },
      // The old docs page was replaced by the guide; old links and bookmarks land there.
      { source: "/docs", destination: "/guide/index.html", permanent: false, missing: [ACCEPTS_MARKDOWN] },
    ];
  },
  // Markdown content negotiation for public pages (see MARKDOWN_PAGES above).
  async rewrites() {
    return {
      beforeFiles: [
        // The App Router skips folders that start with a dot, so discovery routes live in app/well-known.
        { source: "/.well-known/:path*", destination: "/well-known/:path*" },
        ...MARKDOWN_PAGES.map((p) => ({ source: p.source, destination: p.md, has: [ACCEPTS_MARKDOWN] })),
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

/**
 * Build guards. SaveEZ runs on Robinhood Chain mainnet ("robinhood", real money) or Robinhood Chain
 * testnet ("robinhood-testnet", test tokens). Unset means testnet (lib/network-config.ts DEFAULT_NETWORK).
 * - Any other NEXT_PUBLIC_NETWORK (a leftover "base" or "base-sepolia" from the Base era, a typo) stops
 *   the build, so a stale Vercel setting cannot ship a site that believes it is somewhere else.
 * - A mainnet build (NEXT_PUBLIC_NETWORK=robinhood) must say where the site lives: canonical URLs, Open Graph,
 *   JSON-LD and every agent discovery file are built from NEXT_PUBLIC_SITE_URL (or Vercel's production
 *   URL), and a placeholder domain would mislead agents.
 */
export default function config(phase: string): NextConfig {
  const raw = process.env.NEXT_PUBLIC_NETWORK;
  const network = parseNetworkKey(raw);
  if (!network) {
    throw new Error(
      `NEXT_PUBLIC_NETWORK="${raw}" is not supported. Set NEXT_PUBLIC_NETWORK=robinhood (Robinhood Chain mainnet) or robinhood-testnet (Robinhood Chain testnet), or remove it for testnet.`,
    );
  }
  // Mainnet is only ever chosen explicitly (unset means testnet), so every mainnet build counts as production.
  const production = network === "robinhood";
  if (phase === "phase-production-build" && production && !process.env.NEXT_PUBLIC_SITE_URL && !process.env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL) {
    throw new Error("NEXT_PUBLIC_SITE_URL must be set for a Robinhood Chain mainnet build (for example https://your-domain.com).");
  }
  return nextConfig;
}
