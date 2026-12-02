import { test } from "node:test";
import assert from "node:assert/strict";
import { contentSecurityPolicy, securityHeaders, WALLETCONNECT_CSP } from "./security-headers.ts";
import { browserWallets, directConnectOption, walletOptions, WALLETCONNECT_LABEL, type ConnectorLike } from "./wallet-connectors.ts";
import { walletConnectProjectId } from "./walletconnect-env.ts";

/** WalletConnect (phone wallets): on only with NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID; without it nothing changes. */

const wc: ConnectorLike = { id: "walletConnect", name: "WalletConnect", type: "walletConnect", uid: "wc" };
const metamask: ConnectorLike = { id: "io.metamask", name: "MetaMask", type: "injected", uid: "mm", icon: "data:image/svg+xml;base64,AAAA" };
const generic: ConnectorLike = { id: "injected", name: "Injected", type: "injected", uid: "inj" };

test("the project id is read only when it looks like one; empty or odd values keep WalletConnect off", () => {
  assert.equal(walletConnectProjectId(undefined), undefined);
  assert.equal(walletConnectProjectId(""), undefined);
  assert.equal(walletConnectProjectId("   "), undefined);
  assert.equal(walletConnectProjectId("abc def"), undefined);
  assert.equal(walletConnectProjectId("x".repeat(65)), undefined);
  assert.equal(walletConnectProjectId(" 0123456789abcdef0123456789abcdef "), "0123456789abcdef0123456789abcdef");
});

test("the picker shows 'WalletConnect (phone wallets)' after the browser wallets, without a remote icon", () => {
  const list = walletOptions([generic, wc, metamask], { hasInjectedProvider: true, mounted: true });
  assert.deepEqual(
    list.map((o) => [o.name, o.kind]),
    [
      ["MetaMask", "discovered"],
      [WALLETCONNECT_LABEL, "walletconnect"],
    ],
  );
  assert.equal(list[1].icon, undefined);
  // Used last: first.
  assert.equal(walletOptions([metamask, wc], { hasInjectedProvider: true, mounted: true, recentId: "walletConnect" })[0].kind, "walletconnect");
});

test("hidden during the server render and hydration, so the HTML matches (the connector exists in the browser only)", () => {
  assert.deepEqual(
    walletOptions([metamask, wc], { hasInjectedProvider: true, mounted: false }).map((o) => o.kind),
    ["discovered"],
  );
});

test("WalletConnect never connects by itself; one browser wallet still opens the picker when it is offered", () => {
  const onlyWc = walletOptions([wc], { hasInjectedProvider: false, mounted: true });
  assert.equal(directConnectOption(onlyWc, false), undefined);
  assert.deepEqual(browserWallets(onlyWc), []);
  const both = walletOptions([metamask, wc], { hasInjectedProvider: true, mounted: true });
  assert.equal(directConnectOption(both, false), undefined);
  // Without WalletConnect (no project id): one browser wallet connects straight away, as before.
  const one = walletOptions([metamask], { hasInjectedProvider: true });
  assert.equal(directConnectOption(one, false)?.id, "io.metamask");
  assert.equal(directConnectOption(one, true), undefined);
});

test("CSP: without the project id the policy is byte for byte what it was; with it only WalletConnect's hosts are added", () => {
  for (const isDev of [false, true]) {
    const base = { isDev, rpcUrl: "https://rpc.testnet.chain.robinhood.com" };
    const off = contentSecurityPolicy(base);
    assert.equal(contentSecurityPolicy({ ...base, walletConnect: false }), off);
    assert.doesNotMatch(off, /walletconnect|web3modal|reown|googleapis|gstatic/);
    assert.deepEqual(securityHeaders({ ...base, walletConnect: false }), securityHeaders(base));
    const on = contentSecurityPolicy({ ...base, walletConnect: true });
    const directive = (csp: string, name: string) => csp.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";
    for (const h of WALLETCONNECT_CSP.connect) assert.ok(directive(on, "connect-src").includes(h), h);
    for (const h of WALLETCONNECT_CSP.frame) assert.ok(directive(on, "frame-src").includes(h), h);
    for (const h of WALLETCONNECT_CSP.font) assert.ok(directive(on, "font-src").includes(h), h);
    for (const h of WALLETCONNECT_CSP.style) assert.ok(directive(on, "style-src").includes(h), h);
    // Still no third-party script, and framing of SaveEZ itself stays blocked.
    assert.equal(directive(on, "script-src"), directive(off, "script-src"));
    assert.match(on, /frame-ancestors 'none'/);
    // Nothing else moved: removing the added hosts gives the old policy back.
    let back = on;
    for (const h of [...WALLETCONNECT_CSP.connect, ...WALLETCONNECT_CSP.frame, ...WALLETCONNECT_CSP.font, ...WALLETCONNECT_CSP.style]) back = back.split(` ${h}`).join("");
    assert.equal(back, off);
  }
});
