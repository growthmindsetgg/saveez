import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_RPC_URL, contentSecurityPolicy, defaultRpcUrl, explorerApi, originOf, securityHeaders } from "./security-headers.ts";
import { DEFAULT_RPC_URL as NETWORK_DEFAULT_RPC_URL, EXPLORER } from "./network.ts";
import { TV_EMBED_ORIGIN } from "./charts.ts";
import nextConfigFor from "../next.config.ts";

const nextConfig = nextConfigFor("phase-development-server");

const prod = { isDev: false, rpcUrl: "https://rpc.mainnet.chain.robinhood.com" };
const get = (headers: { key: string; value: string }[], key: string) => headers.find((h) => h.key === key)?.value;

test("production headers block framing, sniffing and outside scripts", () => {
  const h = securityHeaders(prod);
  const csp = get(h, "Content-Security-Policy") ?? "";
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /base-uri 'self'/);
  // Only our own scripts: no third-party script origin (audit W-06). The mainnet build allows
  // WebAssembly for Fairblock private pay (no script origin). TradingView charts are a sandboxed frame only.
  assert.match(csp, /script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'(;|$)/);
  assert.doesNotMatch(csp, /script-src[^;]*fairblock/);
  assert.doesNotMatch(csp, /tradingview-widget/);
  assert.match(csp, /frame-src https:\/\/s\.tradingview\.com(;|$)/);
  assert.doesNotMatch(csp, /(script|connect|img)-src[^;]*tradingview/);
  assert.doesNotMatch(csp, /script-src[^;]*\*/);
  assert.doesNotMatch(csp, /'unsafe-eval'/);
  assert.equal(get(h, "X-Frame-Options"), "DENY");
  assert.equal(get(h, "X-Content-Type-Options"), "nosniff");
  assert.equal(get(h, "Referrer-Policy"), "strict-origin-when-cross-origin");
  assert.ok(get(h, "Strict-Transport-Security"));
});

test("the browser may reach the Robinhood Chain RPC and Blockscout, including a custom RPC", () => {
  assert.match(
    contentSecurityPolicy(prod),
    /connect-src 'self' https:\/\/rpc\.mainnet\.chain\.robinhood\.com https:\/\/robinhoodchain\.blockscout\.com https:\/\/stabletrust-backend-api\.fairblock\.network https:\/\/api-mainnet\.fairblock\.network(;|$)/,
  );
  const custom = contentSecurityPolicy({ isDev: false, rpcUrl: "https://robinhood-mainnet.g.alchemy.com/v2/secret?key=1" });
  assert.match(custom, /connect-src 'self' https:\/\/rpc\.mainnet\.chain\.robinhood\.com https:\/\/robinhoodchain\.blockscout\.com https:\/\/robinhood-mainnet\.g\.alchemy\.com https:\/\/stabletrust-backend-api\.fairblock\.network https:\/\/api-mainnet\.fairblock\.network;/);
  // A key in the RPC path or query never ends up in the header.
  assert.doesNotMatch(custom, /secret|key=1/);
  for (const old of [/base\.org/, /sepolia/, /basescan/, /base\.blockscout/]) assert.doesNotMatch(custom, old);
});

test("the chart frame is TradingView's hosted page, the same origin lib/charts.ts embeds", () => {
  assert.match(contentSecurityPolicy(prod), new RegExp(`frame-src ${TV_EMBED_ORIGIN.replace(/[.\/]/g, "\\$&")}(;|$)`));
});

test("the network values match lib/network.ts", () => {
  assert.equal(defaultRpcUrl(), "https://rpc.mainnet.chain.robinhood.com");
  assert.equal(DEFAULT_RPC_URL, NETWORK_DEFAULT_RPC_URL);
  assert.equal(explorerApi(), EXPLORER);
});

test("a bad RPC value is ignored instead of breaking the header", () => {
  const csp = contentSecurityPolicy({ isDev: false, rpcUrl: "javascript:alert(1)" });
  assert.doesNotMatch(csp, /javascript/);
  assert.equal(originOf("not a url"), null);
});

test("development allows hot reload, production does not", () => {
  const dev = securityHeaders({ isDev: true, rpcUrl: "http://127.0.0.1:8545" });
  const csp = get(dev, "Content-Security-Policy") ?? "";
  assert.match(csp, /'unsafe-eval'/);
  assert.match(csp, /http:\/\/127\.0\.0\.1:8545/);
  assert.match(csp, /ws:\/\/localhost:\*/);
  assert.equal(get(dev, "Strict-Transport-Security"), undefined);
});

test("next.config.ts sends the headers on every route", async () => {
  assert.ok(nextConfig.headers, "next.config.ts has a headers() block");
  const rules = await nextConfig.headers!();
  const all = rules.find((r) => r.source === "/:path*");
  assert.ok(all, "one rule covers every path");
  const keys = all.headers.map((h) => h.key);
  for (const k of ["Content-Security-Policy", "X-Frame-Options", "X-Content-Type-Options", "Referrer-Policy"]) {
    assert.ok(keys.includes(k), `${k} is set`);
  }
});

test("private pay: WebAssembly and Fairblock's two hosts only on a build where Fairblock is deployed (mainnet), never on testnet", () => {
  const main = contentSecurityPolicy({ isDev: false, rpcUrl: "https://rpc.mainnet.chain.robinhood.com", network: "robinhood" });
  assert.match(main, /script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'(;|$)/);
  assert.match(main, /connect-src [^;]*https:\/\/stabletrust-backend-api\.fairblock\.network https:\/\/api-mainnet\.fairblock\.network(;|$)/);
  assert.doesNotMatch(main, /(script|img|frame)-src[^;]*fairblock/);
  assert.doesNotMatch(main, /ipfs/i, "inline proofs: no IPFS upload host");
  const test = contentSecurityPolicy({ isDev: false, rpcUrl: "https://rpc.testnet.chain.robinhood.com", network: "robinhood-testnet" });
  assert.doesNotMatch(test, /wasm-unsafe-eval|fairblock/);
});
