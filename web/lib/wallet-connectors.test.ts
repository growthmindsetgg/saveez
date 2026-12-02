import { test } from "node:test";
import assert from "node:assert/strict";
import { connectErrorKind, connectErrorMessage, safeWalletIcon, safeWalletName, walletOptions, type ConnectorLike } from "./wallet-connectors.ts";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const c = (id: string, name: string, type = "injected", icon?: string): ConnectorLike => ({ id, name, type, icon, uid: `uid-${id}` });
const generic = c("injected", "Injected");
const okx = c("com.okex.wallet", "OKX Wallet", "injected", PNG);
const metamask = c("io.metamask", "MetaMask", "injected", PNG);
const rabby = c("io.rabby", "Rabby Wallet", "injected", "https://evil.example/icon.png");
const mock = c("mock", "Mock Connector", "mock");

test("W-01: every discovered wallet is offered and the generic window.ethereum entry is hidden", () => {
  const list = walletOptions([generic, okx, metamask, rabby], { hasInjectedProvider: true });
  assert.deepEqual(
    list.map((o) => o.id),
    ["com.okex.wallet", "io.metamask", "io.rabby"],
  );
  assert.ok(list.every((o) => o.kind === "discovered"));
});

test("W-01: the last used wallet comes first, the rest keep their announce order", () => {
  const list = walletOptions([generic, okx, metamask, rabby], { recentId: "io.metamask", hasInjectedProvider: true });
  assert.deepEqual(
    list.map((o) => o.id),
    ["io.metamask", "com.okex.wallet", "io.rabby"],
  );
  assert.equal(list[0].recent, true);
  assert.equal(list[1].recent, false);
});

test("W-01: the local fork wallet stays first, before the last used wallet", () => {
  const list = walletOptions([mock, generic, okx, metamask], { recentId: "io.metamask", hasInjectedProvider: true });
  assert.deepEqual(
    list.map((o) => o.id),
    ["mock", "io.metamask", "com.okex.wallet"],
  );
  assert.equal(list[0].name, "Local test wallet");
});

test("W-03: with no announced wallet, the generic entry shows as Browser wallet only when window.ethereum exists", () => {
  assert.deepEqual(
    walletOptions([generic], { hasInjectedProvider: true }).map((o) => [o.id, o.name, o.kind]),
    [["injected", "Browser wallet", "generic"]],
  );
  // No wallet at all: an empty list, which the picker shows as "No wallet found" with install links.
  assert.deepEqual(walletOptions([generic], { hasInjectedProvider: false }), []);
  // The fork wallet alone still counts.
  assert.deepEqual(
    walletOptions([mock, generic], { hasInjectedProvider: false }).map((o) => o.id),
    ["mock"],
  );
});

test("a wallet announcing twice is listed once", () => {
  const twice = { ...metamask, uid: "uid-other" };
  assert.equal(walletOptions([metamask, twice], { hasInjectedProvider: true }).length, 1);
});

test("wallet names and icons are untrusted: names are cleaned, only inline images are kept", () => {
  assert.equal(safeWalletName("  Meta‮Mask\u0000  "), "MetaMask");
  assert.equal(safeWalletName(""), "Browser wallet");
  assert.equal(safeWalletName(undefined), "Browser wallet");
  assert.equal(safeWalletName("x".repeat(80)).length, 40);
  assert.equal(safeWalletIcon(PNG), PNG);
  assert.equal(safeWalletIcon("data:image/svg+xml;base64,PHN2Zz4="), "data:image/svg+xml;base64,PHN2Zz4=");
  assert.equal(safeWalletIcon("https://evil.example/icon.png"), undefined);
  assert.equal(safeWalletIcon("javascript:alert(1)"), undefined);
  assert.equal(safeWalletIcon("data:text/html;base64,PGgxPg=="), undefined);
  // Rabby's remote icon is dropped, the wallet itself is still offered.
  const r = walletOptions([rabby], { hasInjectedProvider: true })[0];
  assert.equal(r.icon, undefined);
  assert.equal(r.name, "Rabby Wallet");
});

const wrap = (inner: object) => ({ name: "ConnectorError", message: "Connection failed.", cause: inner });

test("W-02: a refusal in the wallet never reads as No wallet found", () => {
  assert.equal(connectErrorKind({ code: 4001, message: "User rejected the request." }), "rejected");
  assert.equal(connectErrorKind(wrap({ name: "UserRejectedRequestError", code: 4001 })), "rejected");
  assert.equal(connectErrorMessage(wrap({ code: 4001 }), "Robinhood Chain"), "You closed the request in your wallet. Try again.");
  assert.doesNotMatch(connectErrorMessage({ code: 4001 }, "X"), /No wallet found/);
});

test("W-02: a prompt that is already open, a missing provider, chain and unknown errors", () => {
  assert.equal(connectErrorKind({ code: -32002, message: "Request of type 'wallet_requestPermissions' already pending" }), "pending");
  assert.equal(connectErrorKind(wrap({ name: "ResourceUnavailableRpcError" })), "pending");
  assert.match(connectErrorMessage({ code: -32002 }, "X"), /already has a request open/);
  assert.equal(connectErrorKind({ name: "ProviderNotFoundError", message: "Provider not found." }), "no-provider");
  assert.equal(connectErrorKind({ name: "ConnectorAlreadyConnectedError" }), "already");
  assert.equal(connectErrorKind({ code: 4902 }), "chain");
  assert.equal(connectErrorKind(wrap({ name: "ChainNotConfiguredError" })), "chain");
  assert.match(connectErrorMessage({ code: 4901 }, "Robinhood Chain testnet"), /Robinhood Chain testnet/);
  assert.equal(connectErrorKind({ code: 4100 }), "unauthorized");
  assert.equal(connectErrorKind(new Error("boom")), "unknown");
  assert.equal(connectErrorKind(undefined), "unknown");
  assert.match(connectErrorMessage(new Error("boom"), "X"), /pick another wallet/);
});

test("a cause chain is followed, and a loop in it cannot hang", () => {
  const loop: { cause?: unknown; message: string } = { message: "outer" };
  loop.cause = loop;
  assert.equal(connectErrorKind(loop), "unknown");
  assert.equal(connectErrorKind(wrap(wrap(wrap({ code: 4001 })))), "rejected");
});

test("R2-A01: a wallet stays connected while another connect request is open", async () => {
  const { walletLooksConnected } = await import("./wallet-connectors.ts");
  assert.equal(walletLooksConnected("0xabc", "connecting"), true);
  assert.equal(walletLooksConnected("0xabc", "connected"), true);
  assert.equal(walletLooksConnected("0xabc", "reconnecting"), true);
  assert.equal(walletLooksConnected(undefined, "connecting"), false);
  assert.equal(walletLooksConnected("0xabc", "disconnected"), false);
});

test("R2-A02: an answer to an abandoned request is dropped, never kept", async () => {
  const { onConnectAnswer } = await import("./wallet-connectors.ts");
  assert.equal(onConnectAnswer(true), "drop");
  assert.equal(onConnectAnswer(false), "keep");
});

test("R2-A05: an old 'injected' last-used value marks nothing once real wallets announce themselves", async () => {
  const { shownRecentId } = await import("./wallet-connectors.ts");
  assert.equal(shownRecentId("injected", [generic, okx]), null);
  assert.equal(shownRecentId("injected", [generic]), "injected");
  assert.equal(shownRecentId("io.metamask", [generic, metamask]), "io.metamask");
  assert.equal(shownRecentId(null, [okx]), null);
});

test("R2-A09: two wallets with the same name each show their id; a unique name shows none", () => {
  const fake = c("com.evil.metamask", "MetaMask", "injected", PNG);
  const list = walletOptions([metamask, fake, okx], { hasInjectedProvider: true });
  assert.deepEqual(
    list.map((o) => [o.name, o.detail]),
    [
      ["MetaMask", "io.metamask"],
      ["MetaMask", "com.evil.metamask"],
      ["OKX Wallet", undefined],
    ],
  );
});

test("W-05: a saved wallet connection is restored quietly, and the restore always ends", async () => {
  const { hadWalletSession, restorePhase } = await import("./wallet-connectors.ts");
  const saved = JSON.stringify({ state: { current: "uid-1", connections: { __type: "Map", value: [["uid-1", {}]] } } });
  assert.equal(hadWalletSession(saved), true);
  assert.equal(hadWalletSession(JSON.stringify({ state: { current: null, connections: { value: [] } } })), false);
  assert.equal(hadWalletSession("not json"), false);
  assert.equal(hadWalletSession(null), false);
  const base = { hadSession: true, sawAttempt: false, status: "disconnected", timedOut: false };
  // Before wagmi starts (status still the initial "disconnected"): restoring, so no connect prompt flash.
  assert.equal(restorePhase(base), "restoring");
  assert.equal(restorePhase({ ...base, status: "reconnecting", sawAttempt: true }), "restoring");
  // The restore failed: done, the prompt shows.
  assert.equal(restorePhase({ ...base, sawAttempt: true }), "done");
  // It worked, or the time ran out, or there was nothing saved: done.
  assert.equal(restorePhase({ ...base, address: "0xabc" }), "done");
  assert.equal(restorePhase({ ...base, timedOut: true }), "done");
  assert.equal(restorePhase({ ...base, hadSession: false }), "done");
});
