/**
 * Wallet picking, as pure functions (no React, no wagmi), so the rules are unit tested
 * (lib/wallet-connectors.test.ts). components/wallet/connect-button.tsx renders them.
 *
 * Why (red audit W-01): one generic `injected()` connector talks to whatever owns `window.ethereum`.
 * OKX Wallet takes that slot, so "Connect wallet" always opened OKX. wagmi already discovers every
 * EIP-6963 wallet (MetaMask, Rabby, OKX, Coinbase Wallet...) as its own connector, with the wallet's
 * name and icon. The picker lists those, puts the last used one first, and keeps the generic entry
 * only as "Browser wallet" when no wallet announced itself (older wallets, some in-app browsers).
 */

/** The parts of a wagmi connector the picker reads. */
export type ConnectorLike = { id: string; name: string; type: string; icon?: string; uid: string };

/** wagmi's generic connector for `window.ethereum` (no EIP-6963 target). */
export const GENERIC_INJECTED_ID = "injected";
/** The local fork's pretend wallet (lib/wagmi.ts, NEXT_PUBLIC_DEV_ACCOUNT, local RPC only). */
export const MOCK_ID = "mock";
/** WalletConnect (lib/walletconnect.ts), only when NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID is set. */
export const WALLETCONNECT_TYPE = "walletConnect";
/** Its row in the picker. */
export const WALLETCONNECT_LABEL = "WalletConnect (phone wallets)";

export type WalletOption = {
  uid: string;
  id: string;
  /** Safe to render as text. */
  name: string;
  /** A data:image URI, or undefined (never a remote URL). */
  icon?: string;
  recent: boolean;
  kind: "discovered" | "generic" | "mock" | "walletconnect" | "other";
  /**
   * The wallet's id (EIP-6963 rdns, for example "io.metamask"), set only when another offered wallet has
   * the same name, so a look-alike extension cannot pass as a known wallet (red audit R2-A09).
   */
  detail?: string;
};

/**
 * Whether the app should treat a wallet as connected (red audit R2-A01). wagmi reports
 * `isConnected: false` for the whole `connecting` status, even while the current wallet is still
 * connected (a "Switch wallet" request is open). An address with any status but `disconnected` counts.
 */
export function walletLooksConnected(address: string | undefined, status: string): boolean {
  return !!address && status !== "disconnected";
}

/**
 * The "last used" wallet to show. Builds before the picker connected through the generic
 * window.ethereum connector ("injected"). Once real wallets announce themselves that entry is hidden,
 * so an old "injected" value marks nothing (red audit R2-A05).
 */
export function shownRecentId(recentId: string | null | undefined, connectors: readonly ConnectorLike[]): string | null {
  if (!recentId) return null;
  if (recentId === GENERIC_INJECTED_ID && connectors.some((c) => c.type === "injected" && c.id !== GENERIC_INJECTED_ID)) return null;
  return recentId;
}

/**
 * What to do when a connect request answers (red audit R2-A02). `stale` means the person moved on
 * ("Stop waiting", closed the picker, or picked another wallet). A stale approval must never switch the
 * account: that new connection is dropped again.
 */
export function onConnectAnswer(stale: boolean): "keep" | "drop" {
  return stale ? "drop" : "keep";
}

const MAX_NAME = 40;

/** A wallet's self-chosen name, cleaned for display: no control characters, trimmed, at most 40 characters. */
export function safeWalletName(name: unknown, fallback = "Browser wallet"): string {
  if (typeof name !== "string") return fallback;
  const clean = name.replace(/[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g, "").replace(/\s+/g, " ").trim();
  if (!clean) return fallback;
  return clean.length > MAX_NAME ? `${clean.slice(0, MAX_NAME - 1)}…` : clean;
}

/**
 * A wallet's icon, only when it is an inline image (EIP-6963 requires a data URI). Anything else, a
 * remote URL included, is dropped: an icon must never load from a host the wallet chose.
 */
export function safeWalletIcon(icon: unknown): string | undefined {
  if (typeof icon !== "string") return undefined;
  const v = icon.trim();
  if (v.length > 200_000) return undefined;
  return /^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml)[;,]/i.test(v) ? v : undefined;
}

/**
 * The wallets to offer, in order: the local fork wallet first (dev only), then the last used wallet,
 * then the rest in the order they announced themselves. The generic entry is hidden whenever a
 * discovered wallet exists (it would open the same wallet that took `window.ethereum`), and shown as
 * "Browser wallet" only when `hasInjectedProvider` says `window.ethereum` exists.
 */
export function walletOptions(
  connectors: readonly ConnectorLike[],
  opts: { recentId?: string | null; hasInjectedProvider: boolean; /** False during the server render and hydration: WalletConnect exists in the browser only. */ mounted?: boolean },
): WalletOption[] {
  const kindOf = (c: ConnectorLike): WalletOption["kind"] =>
    c.id === MOCK_ID || c.type === "mock"
      ? "mock"
      : c.id === GENERIC_INJECTED_ID
        ? "generic"
        : c.type === WALLETCONNECT_TYPE
          ? "walletconnect"
          : c.type === "injected"
            ? "discovered"
            : "other";
  const anyDiscovered = connectors.some((c) => kindOf(c) === "discovered");
  const seen = new Set<string>();
  const list: WalletOption[] = [];
  for (const c of connectors) {
    const kind = kindOf(c);
    if (kind === "generic" && (anyDiscovered || !opts.hasInjectedProvider)) continue;
    // Created in the browser only (lib/wagmi.ts): hidden until mounted, so the server HTML and hydration match.
    if (kind === "walletconnect" && opts.mounted === false) continue;
    // One entry per wallet id (a wallet that announces twice, or a configured connector with the same id).
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    list.push({
      uid: c.uid,
      id: c.id,
      // A discovered wallet with no usable name is "Unnamed wallet", never "Browser wallet" (that is the generic entry).
      name: kind === "mock" ? "Local test wallet" : kind === "generic" ? "Browser wallet" : kind === "walletconnect" ? WALLETCONNECT_LABEL : safeWalletName(c.name, "Unnamed wallet"),
      icon: kind === "discovered" || kind === "other" ? safeWalletIcon(c.icon) : undefined,
      recent: !!opts.recentId && c.id === opts.recentId,
      kind,
    });
  }
  // Browser wallets first; WalletConnect (a QR code for a phone wallet) after them unless it was used last.
  const rank = (o: WalletOption) => (o.kind === "mock" ? 0 : o.recent ? 1 : o.kind === "walletconnect" ? 3 : 2);
  // Two wallets with the same name: show each one's id under the name.
  const count = new Map<string, number>();
  for (const o of list) count.set(o.name.toLowerCase(), (count.get(o.name.toLowerCase()) ?? 0) + 1);
  for (const o of list) if ((count.get(o.name.toLowerCase()) ?? 0) > 1 && o.kind === "discovered") o.detail = safeWalletName(o.id, o.id).slice(0, 60);
  // Array.prototype.sort is stable, so equal ranks keep their announce order.
  return list.sort((a, b) => rank(a) - rank(b));
}

/** Browser wallets only (WalletConnect left out): what "No browser wallet found" and the one-wallet shortcut look at. */
export const browserWallets = (options: readonly WalletOption[]) => options.filter((o) => o.kind !== "walletconnect");

/**
 * The one wallet to connect straight away on "Connect wallet", or undefined to open the picker: only when
 * exactly one browser wallet is offered and nothing is connected. WalletConnect never connects by itself
 * (its QR code is a choice), and with it on, a single browser wallet still opens the picker so the phone
 * option is seen.
 */
export function directConnectOption(options: readonly WalletOption[], connected: boolean): WalletOption | undefined {
  if (connected || options.length !== 1) return undefined;
  return options[0].kind === "walletconnect" ? undefined : options[0];
}

/**
 * Whether this browser had a wallet connected when the page was last left (red audit W-05): wagmi keeps
 * its state in localStorage under "wagmi.store" ({ state: { current, connections } }). Before wagmi
 * restores it, the status is "disconnected", so pages would flash "Connect a wallet". With a saved
 * connection the app shows "Connecting…" instead until the restore settles.
 */
export function hadWalletSession(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const state = (JSON.parse(raw) as { state?: { current?: unknown; connections?: { value?: unknown[] } } })?.state;
    const n = Array.isArray(state?.connections?.value) ? state.connections.value.length : 0;
    return !!state?.current && n > 0;
  } catch {
    return false;
  }
}

/**
 * Where the page-load wallet restore stands, from what was saved and the wagmi statuses seen so far.
 * "restoring" until wagmi has tried (a status other than the initial "disconnected" was seen) and then
 * settled, or the time ran out.
 */
export function restorePhase(s: { hadSession: boolean; address?: string; sawAttempt: boolean; status: string; timedOut: boolean }): "restoring" | "done" {
  if (s.address || !s.hadSession || s.timedOut) return "done";
  if (s.status === "reconnecting" || s.status === "connecting") return "restoring";
  return s.sawAttempt ? "done" : "restoring";
}

/** Where to send someone who has no wallet yet. Fixed, well-known download pages only. */
export const INSTALL_LINKS = [
  { name: "MetaMask", href: "https://metamask.io/download/" },
  { name: "Rabby", href: "https://rabby.io/" },
  { name: "Coinbase Wallet", href: "https://www.coinbase.com/wallet/downloads" },
] as const;

type ErrLike = { code?: unknown; name?: unknown; message?: unknown; shortMessage?: unknown; cause?: unknown };

/** Every error in a cause chain (viem and wagmi wrap the wallet's own error), at most 8 deep. */
function chain(e: unknown): ErrLike[] {
  const out: ErrLike[] = [];
  let cur: unknown = e;
  for (let i = 0; i < 8 && cur && typeof cur === "object"; i++) {
    out.push(cur as ErrLike);
    cur = (cur as ErrLike).cause;
  }
  return out;
}

export type ConnectErrorKind = "rejected" | "pending" | "no-provider" | "already" | "chain" | "unauthorized" | "unknown";

/** What went wrong with a connect attempt, read from codes and names (not instanceof, which breaks across bundles). */
export function connectErrorKind(e: unknown): ConnectErrorKind {
  const errs = chain(e);
  const has = (test: (x: ErrLike) => boolean) => errs.some(test);
  const text = (x: ErrLike) => `${typeof x.shortMessage === "string" ? x.shortMessage : ""} ${typeof x.message === "string" ? x.message : ""}`.toLowerCase();
  if (has((x) => x.code === 4001 || x.name === "UserRejectedRequestError" || /user (rejected|denied|cancel)/.test(text(x)))) return "rejected";
  if (has((x) => x.code === -32002 || x.name === "ResourceUnavailableRpcError" || /already pending|request already|already processing/.test(text(x)))) return "pending";
  if (has((x) => x.name === "ProviderNotFoundError" || /provider not found/.test(text(x)))) return "no-provider";
  if (has((x) => x.name === "ConnectorAlreadyConnectedError")) return "already";
  if (has((x) => x.code === 4100 || x.name === "UnauthorizedProviderError")) return "unauthorized";
  if (
    has(
      (x) =>
        x.code === 4901 ||
        x.code === 4902 ||
        x.name === "ChainNotConfiguredError" ||
        x.name === "SwitchChainError" ||
        x.name === "SwitchChainNotSupportedError" ||
        x.name === "ConnectorChainMismatchError" ||
        x.name === "ChainDisconnectedError",
    )
  )
    return "chain";
  return "unknown";
}

/** Plain words for a failed connect attempt (red audit W-02: never "No wallet found" for a refusal). */
export function connectErrorMessage(e: unknown, networkName: string): string {
  switch (connectErrorKind(e)) {
    case "rejected":
      return "You closed the request in your wallet. Try again.";
    case "pending":
      return "Your wallet already has a request open. Open your wallet to finish it.";
    case "no-provider":
      return "That wallet did not answer. Make sure it is installed and unlocked, or pick another wallet.";
    case "already":
      return "That wallet is already connected.";
    case "unauthorized":
      return "Your wallet did not allow this site. Open your wallet, allow it, then try again.";
    case "chain":
      return `Your wallet could not use ${networkName}. Open your wallet, choose ${networkName}, then try again.`;
    default:
      return "Could not connect to your wallet. Try again, or pick another wallet.";
  }
}
