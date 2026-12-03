"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useConfig, useConnect, useConnections, useConnectors, useDisconnect, type Config, type Connector } from "wagmi";
import { NETWORK_NAME } from "@/lib/network";
import { useWallet } from "@/lib/useWallet";
import {
  browserWallets,
  connectErrorMessage,
  directConnectOption,
  GENERIC_INJECTED_ID,
  INSTALL_LINKS,
  onConnectAnswer,
  shownRecentId,
  walletOptions,
  type WalletOption,
} from "@/lib/wallet-connectors";
import { Button, Spinner, cx } from "@/components/ui";
import { useViewer } from "@/components/providers";

/*
 * The one way to connect a wallet (red audit W-01, W-02, W-03, R2-A01, R2-A02). Every connect point
 * uses <ConnectButton />: the shell, the dashboard, /start, the chat dock and the signed-out notices
 * (components/wallet/signed-out-notice.tsx).
 *
 * A click opens a picker with every wallet the browser announced (EIP-6963), each with its own name and
 * icon, the last used one first. With exactly one wallet it connects straight away. "No wallet found"
 * shows only when no wallet announced itself and `window.ethereum` is missing. Connect errors are
 * plain words (lib/wallet-connectors.ts), never "No wallet found" for a refusal. A wallet whose popup
 * never answers can be abandoned with "Stop waiting" (for real: a late approval is undone), and another
 * wallet picked, without disabling any extension.
 *
 * WalletConnect (phone wallets) is a row only when NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID is set (lib/walletconnect.ts).
 * Picking it closes this picker first: the picker is a modal <dialog> in the browser's top layer, so the
 * WalletConnect QR window would sit underneath it, unclickable. If that connect fails, the picker opens again
 * with the reason.
 */

const subscribeNever = () => () => {};

/**
 * When the picker last closed on Escape. Chrome can group dialogs opened in a row so one Escape closes
 * them all; the phone menu sheet behind the picker reads this and stays open (red audit R2-A13).
 */
let pickerCancelledAt = 0;
export function pickerJustCancelled(): boolean {
  return Date.now() - pickerCancelledAt < 400;
}
const readInjected = () => typeof window !== "undefined" && !!(window as { ethereum?: unknown }).ethereum;
const readMounted = () => true;

/** The wallets to offer, read reactively (EIP-6963 wallets join after the page mounts). */
export function useWalletOptions() {
  const connectors = useConnectors();
  const config = useConfig();
  const { connector: current } = useWallet();
  const [recentId, setRecentId] = useState<string | null>(null);
  // The discovered wallet that shares its provider with a generic "injected" connection (a returning
  // visitor from a build before the picker): that row is shown as "Connected" (red audit R2-A05).
  const [twin, setTwin] = useState<{ of: string; uid: string } | null>(null);
  // Read in the browser only; the server snapshot has no wallet, so hydration matches.
  const hasInjectedProvider = useSyncExternalStore(subscribeNever, readInjected, () => false);
  // False in the server render and during hydration: the WalletConnect connector exists in the browser only.
  const mounted = useSyncExternalStore(subscribeNever, readMounted, () => false);

  useEffect(() => {
    let live = true;
    // Read again whenever the connection changes, so "Last used" is never stale in a session (R2-A13).
    Promise.resolve(config.storage?.getItem("recentConnectorId"))
      .then((v) => {
        if (live) setRecentId(typeof v === "string" ? v : null);
      })
      .catch(() => {});
    if (current?.id === GENERIC_INJECTED_ID) {
      void (async () => {
        const mine = await current.getProvider().catch(() => undefined);
        if (!mine) return;
        for (const c of connectors) {
          if (c.id === GENERIC_INJECTED_ID || c.type !== "injected") continue;
          if ((await c.getProvider().catch(() => undefined)) === mine) {
            if (live) setTwin({ of: current.uid, uid: c.uid });
            return;
          }
        }
      })();
    }
    return () => {
      live = false;
    };
  }, [config, connectors, current]);

  const options = useMemo(
    () => walletOptions(connectors, { recentId: shownRecentId(recentId, connectors), hasInjectedProvider, mounted }),
    [connectors, recentId, hasInjectedProvider, mounted],
  );
  const byUid = useCallback((uid: string) => connectors.find((c) => c.uid === uid), [connectors]);
  /** The row to mark "Connected": the current connector, or its discovered twin. */
  const currentUid = current ? (twin && twin.of === current.uid ? twin.uid : current.uid) : undefined;
  return { options, byUid, currentUid };
}

/**
 * Drops a connection from wagmi's state without asking the wallet to revoke anything. Used when the old
 * connection shares its provider with the new one (the generic connector and the same wallet's EIP-6963
 * entry), where a revoke would log out the wallet just chosen (red audit R2-A05).
 */
function forgetConnection(config: Config, uid: string) {
  config.setState((x) => {
    if (!x.connections.has(uid)) return x;
    const connections = new Map(x.connections);
    connections.delete(uid);
    const current = x.current === uid ? (connections.keys().next().value ?? null) : x.current;
    return { ...x, connections, current, status: current ? x.status : "disconnected" };
  });
}

/** Puts wagmi's status back after a connect request was abandoned, so the current wallet reads as connected again. */
function settleStatus(config: Config) {
  config.setState((x) => (x.status === "connecting" ? { ...x, status: x.current ? "connected" : "disconnected" } : x));
}

/** Disconnects every wallet connection, so no second wallet quietly takes over after "Disconnect". */
export function useDisconnectAll() {
  const connections = useConnections();
  const { disconnectAsync } = useDisconnect();
  return useCallback(async () => {
    for (const c of connections) await disconnectAsync({ connector: c.connector }).catch(() => {});
    // No connection left (or none listed yet): a plain disconnect clears wagmi's state as well.
    if (connections.length === 0) await disconnectAsync().catch(() => {});
  }, [connections, disconnectAsync]);
}

/**
 * Connecting, with the wallet being asked kept per attempt. A newer attempt, "Stop waiting" or closing
 * the picker abandons the older one for real (red audit R2-A02): wagmi's status is put back at once, and
 * if the abandoned wallet approves later, that new connection is disconnected again, so a late approval
 * can never switch the account.
 */
function useWalletConnect() {
  const { connectAsync, reset } = useConnect();
  const connections = useConnections();
  const { connector: current } = useWallet();
  const { disconnectAsync } = useDisconnect();
  const config = useConfig();
  const [pendingUid, setPendingUid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef(0);
  // The wallet the newest attempt is asking, read by older attempts that answer late.
  const asking = useRef<string | null>(null);

  /** Stop waiting for a wallet that does not answer. If it approves later, that connection is undone. */
  const cancel = useCallback(() => {
    attempt.current++;
    asking.current = null;
    setPendingUid(null);
    reset();
    settleStatus(config);
  }, [reset, config]);

  /** true: connected; false: abandoned (stale); "failed": the wallet said no or errored (the reason is in `error`). */
  const connectTo = useCallback(
    async (connector: Connector): Promise<boolean | "failed"> => {
      setError(null);
      // Already the active wallet: stop any other request and keep it.
      if (current && current.uid === connector.uid) {
        cancel();
        return true;
      }
      const mine = ++attempt.current;
      reset();
      asking.current = connector.uid;
      setPendingUid(connector.uid);
      const others = connections.filter((c) => c.connector.uid !== connector.uid);
      // The moment wagmi makes this wallet current, check (synchronously, before React renders) whether
      // the person already moved on. If so it is forgotten at once, so an abandoned wallet is never the
      // active account, not even for one render: no redirect, no page reacting to it (red audit R2-A02).
      const unsubscribe = config.subscribe(
        (state) => state.current,
        (cur) => {
          if (cur === connector.uid && mine !== attempt.current && asking.current !== connector.uid) forgetConnection(config, connector.uid);
        },
      );
      try {
        await connectAsync({ connector });
        if (onConnectAnswer(mine !== attempt.current) === "drop") {
          // The person moved on. Undo this connection, unless the newest attempt asks the same wallet.
          if (asking.current !== connector.uid) {
            // Forget it at once (synchronously), so the late wallet is never the active account, not even
            // while its revoke is pending; then ask the wallet to revoke.
            forgetConnection(config, connector.uid);
            // "Last used" goes back to the wallet that stays connected.
            const stays = config.state.current ? config.state.connections.get(config.state.current)?.connector : undefined;
            if (stays) await Promise.resolve(config.storage?.setItem("recentConnectorId", stays.id)).catch(() => {});
            await connector.disconnect().catch(() => {});
          }
          return false;
        }
        // One wallet at a time: the chosen one is now active, so drop the old connections. A connection
        // that shares the new wallet's provider is forgotten, never revoked.
        const mineProvider = await connector.getProvider().catch(() => undefined);
        for (const c of others) {
          const theirs = await c.connector.getProvider().catch(() => undefined);
          if (mineProvider && theirs === mineProvider) forgetConnection(config, c.connector.uid);
          else await disconnectAsync({ connector: c.connector }).catch(() => forgetConnection(config, c.connector.uid));
        }
        // A discovered wallet was chosen: stop the generic window.ethereum connector from reconnecting
        // on the next visit as well (it would reach whichever wallet owns window.ethereum).
        if (connector.id !== GENERIC_INJECTED_ID) {
          const storage = config.storage as { removeItem?: (key: string) => unknown } | null | undefined;
          await Promise.resolve(storage?.removeItem?.("injected.connected")).catch(() => {});
        }
        return true;
      } catch (e) {
        if (mine !== attempt.current) return false;
        setError(connectErrorMessage(e, NETWORK_NAME));
        return "failed";
      } finally {
        unsubscribe();
        if (mine === attempt.current) {
          asking.current = null;
          setPendingUid(null);
        }
      }
    },
    [connectAsync, reset, connections, current, disconnectAsync, config, cancel],
  );

  const clearError = useCallback(() => setError(null), []);
  return { connectTo, cancel, pendingUid, error, clearError };
}

/** True when an icon draws nothing at all (an empty or fully transparent image), so the initial shows instead. */
function looksBlank(img: HTMLImageElement): boolean {
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 16;
    const ctx = c.getContext("2d");
    if (!ctx) return false;
    ctx.drawImage(img, 0, 0, 16, 16);
    const px = ctx.getImageData(0, 0, 16, 16).data;
    for (let i = 3; i < px.length; i += 4) if (px[i] > 0) return false;
    return true;
  } catch {
    return false; // cannot inspect: keep the icon
  }
}

function WalletGlyph({ option }: { option: WalletOption }) {
  // An icon that fails to load (or decodes to nothing) falls back to the initial (red audit R2-A09).
  const [failed, setFailed] = useState(false);
  const initial = option.kind === "mock" ? "T" : Array.from(option.name)[0]?.toUpperCase() ?? "?";
  return (
    <span aria-hidden className="relative grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-sm bg-sunken text-caption font-semibold text-ink-soft">
      {initial}
      {option.icon && !failed && (
        // A data: URI from the wallet (checked in lib/wallet-connectors.ts); next/image cannot optimise it.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={option.icon}
          alt=""
          width={28}
          height={28}
          onError={() => setFailed(true)}
          onLoad={(e) => {
            if (!e.currentTarget.naturalWidth || looksBlank(e.currentTarget)) setFailed(true);
          }}
          // Opaque behind the icon, so a transparent logo never shows the initial through it.
          className="absolute inset-0 h-7 w-7 bg-surface object-contain"
        />
      )}
    </span>
  );
}

/** Fixed, well-known download pages for a browser wallet. */
function InstallLinks() {
  return (
    <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
      {INSTALL_LINKS.map((l) => (
        <li key={l.href}>
          <a
            href={l.href}
            target="_blank"
            rel="noopener noreferrer"
            className="focus-inset flex min-h-11 items-center justify-between gap-3 rounded-md border border-line px-3 text-small font-medium text-ink transition-colors hover:bg-hover"
          >
            <span>Get {l.name}</span>
            <span className="text-caption text-muted">
              Opens in a new tab<span className="sr-only">: {l.href}</span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

type PickerProps = {
  open: boolean;
  /** Changes on every open request (see usePicker). */
  openNonce?: number;
  onClose: () => void;
  title: string;
  options: WalletOption[];
  currentUid?: string;
  pendingUid: string | null;
  error: string | null;
  onPick: (option: WalletOption) => void;
  onCancel: () => void;
};

/**
 * The picker: a native modal <dialog> (focus stays inside, Escape closes, focus returns to the button
 * that opened it). A bottom sheet on phones, a centred panel from sm up.
 */
function WalletPicker({ open, openNonce = 0, onClose, title, options, currentUid, pendingUid, error, onPick, onCancel }: PickerProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const pending = options.find((o) => o.uid === pendingUid);
  const noBrowserWallet = options.length > 0 && browserWallets(options).length === 0;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open, openNonce]);

  // Keep the open state in step with the native dialog, however it closed (Escape, the browser's close
  // request, a backdrop click or the close button). A native listener, not only React's onClose: when the
  // state stayed "open" after Escape, every later click on Connect was a no-op and the picker could not be
  // opened again until a reload.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    // Ignore a late close event that arrives after the picker was opened again (browsers may deliver it
    // with the next rendered frame): only a dialog that is closed right now counts as closed.
    const handle = () => {
      if (!d.open) onCloseRef.current();
    };
    d.addEventListener("close", handle);
    return () => d.removeEventListener("close", handle);
  }, []);

  return (
    <dialog
      ref={ref}
      // text-left: the dialog sits in the DOM under the header's right-aligned button group and would
      // otherwise inherit its alignment (the "No wallet found" lines showed right-aligned).
      className="sheet sheet-center text-left"
      aria-labelledby={titleId}
      // One Escape closes only this picker, not the account menu or sheet behind it (R2-A13).
      onKeyDown={(e) => {
        if (e.key === "Escape") e.stopPropagation();
      }}
      onCancel={(e) => {
        e.stopPropagation();
        pickerCancelledAt = Date.now();
      }}
      onClick={(e) => {
        if (e.target === ref.current) ref.current?.close();
      }}
    >
      <div className="px-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-3 sm:p-5">
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line-strong sm:hidden" aria-hidden />
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="text-subhead font-semibold text-ink">
            {title}
          </h2>
          <button
            type="button"
            onClick={() => ref.current?.close()}
            aria-label="Close"
            className="hit -mr-1 -mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-md text-icon-quiet transition-colors hover:bg-hover hover:text-ink"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>

        {options.length === 0 ? (
          <div className="mt-2 space-y-3">
            <p className="text-small font-medium text-ink">No wallet found.</p>
            <p className="text-small text-muted">Install a browser wallet, then reload this page. On a phone, open this site in your wallet app&rsquo;s browser.</p>
            <InstallLinks />
          </div>
        ) : (
          <>
            <p className="mt-1 text-small text-muted">
              {noBrowserWallet
                ? "No browser wallet found. Scan a QR code with a wallet app on your phone, or install a browser wallet. Connecting is free and moves no money."
                : "Pick the wallet you want to use. Connecting is free and moves no money."}
            </p>
            {/* One column that can never grow past the panel: a long wallet name truncates (break-ui pass at 320px). */}
            <ul className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-1.5" aria-busy={!!pendingUid}>
              {options.map((o, i) => {
                const isPending = o.uid === pendingUid;
                const isCurrent = o.uid === currentUid;
                return (
                  <li key={o.uid}>
                    <button
                      type="button"
                      // The first wallet gets focus when the dialog opens.
                      autoFocus={i === 0}
                      onClick={() => onPick(o)}
                      aria-describedby={isPending ? `${titleId}-wait` : undefined}
                      className={cx(
                        "press-flat focus-inset flex min-h-12 w-full min-w-0 items-center gap-3 rounded-md border px-3 py-1.5 text-left transition-colors duration-150",
                        isPending ? "border-ink bg-sunken" : "border-line bg-surface hover:bg-hover",
                      )}
                    >
                      <WalletGlyph option={o} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-medium text-ink" translate="no" dir="auto" title={o.name}>
                          {o.name}
                        </span>
                        {o.detail && (
                          <span className="block truncate font-mono text-caption text-muted" translate="no">
                            {o.detail}
                          </span>
                        )}
                        {o.kind === "walletconnect" && <span className="block truncate text-caption text-muted">Scan a QR code with your phone</span>}
                      </span>
                      {isPending ? (
                        <span className="flex shrink-0 items-center gap-1.5 text-caption text-muted">
                          <Spinner /> Waiting
                        </span>
                      ) : isCurrent ? (
                        <span className="shrink-0 whitespace-nowrap rounded-full bg-grow-soft px-2 py-0.5 text-caption font-medium text-grow">Connected</span>
                      ) : o.recent ? (
                        <span className="shrink-0 whitespace-nowrap rounded-full bg-sunken px-2 py-0.5 text-caption font-medium text-ink-soft">Last used</span>
                      ) : o.kind === "mock" ? (
                        <span className="shrink-0 whitespace-nowrap text-caption text-muted">Local fork only</span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
            {noBrowserWallet && (
              <div className="mt-3">
                <InstallLinks />
              </div>
            )}
          </>
        )}

        <div aria-live="polite" className="empty:hidden">
          {pending && (
            <div id={`${titleId}-wait`} className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-sunken px-3 py-2.5">
              <p className="min-w-0 text-small text-ink">
                Approve the request in <span translate="no">{pending.name}</span>. Nothing opened? Unlock the wallet, or pick another one.
              </p>
              <Button variant="ghost" size="sm" onClick={onCancel}>
                Stop waiting
              </Button>
            </div>
          )}
        </div>
        <p role="alert" className="mt-3 text-small text-danger empty:hidden">
          {error ?? ""}
        </p>
      </div>
    </dialog>
  );
}

/** The picker state shared by ConnectButton and SwitchWalletButton. */
function usePicker() {
  const { options, byUid, currentUid } = useWalletOptions();
  const { connector: current } = useWallet();
  const wc = useWalletConnect();
  const [open, setOpen] = useState(false);
  // Bumped on every open request, so a click always (re)opens the native dialog even if the open state
  // was left true because the browser closed the dialog without a close event reaching us yet.
  const [openNonce, setOpenNonce] = useState(0);
  // Set while the picker steps aside for WalletConnect's own QR window: closing for that is not "stop waiting".
  const handingOff = useRef(false);

  const reopen = () => {
    setOpen(true);
    setOpenNonce((n) => n + 1);
  };

  async function pick(o: WalletOption) {
    const connector = byUid(o.uid);
    if (!connector) return;
    // The discovered twin of a generic connection is the same wallet: nothing to ask.
    if (current && o.uid === currentUid && current.uid !== o.uid) {
      wc.cancel();
      setOpen(false);
      return;
    }
    if (o.kind === "walletconnect" && !(current && current.uid === o.uid)) {
      // WalletConnect shows its own QR window: get the modal picker out of its way first (see the top of the file).
      handingOff.current = true;
      setOpen(false);
      const result = await wc.connectTo(connector);
      handingOff.current = false;
      // Closed the QR window or the phone said no: back to the picker, with the reason and the other wallets.
      if (result === "failed") reopen();
      return;
    }
    const ok = await wc.connectTo(connector);
    if (ok === true) setOpen(false);
  }

  /** Opens the picker, or connects straight away when there is exactly one browser wallet and none is connected. */
  function start(direct: boolean) {
    wc.clearError();
    const only = direct ? directConnectOption(options, !!current) : undefined;
    if (only) {
      void pick(only);
      return;
    }
    reopen();
  }

  function close() {
    setOpen(false);
    if (handingOff.current) return;
    // Closing the picker while a wallet is being asked abandons that request (a late approval is undone).
    if (wc.pendingUid) wc.cancel();
  }

  return { options, currentUid, wc, open, openNonce, start, close, pick };
}

/**
 * The shared Connect button. Renders nothing once a wallet is connected (the shell shows the account).
 * While a returning wallet is being restored on page load (viewer.connecting, at most a few seconds) it
 * shows a quiet "Connecting…", so pages never flash a connect prompt on reload (red audit W-05).
 */
export function ConnectButton(props: { className?: string; size?: "sm" | "md" | "lg"; label?: string }) {
  const { className, size = "md", label = "Connect wallet" } = props;
  const { isConnected } = useWallet();
  const viewer = useViewer();
  const picker = usePicker();
  const busy = !!picker.wc.pendingUid && !picker.open;

  if (isConnected) return null;
  const waiting = viewer.connecting && !picker.wc.pendingUid && !picker.open;

  return (
    <span className={cx("inline-flex max-w-full flex-col gap-1.5", className)}>
      <Button
        type="button"
        size={size}
        className="w-full"
        aria-haspopup="dialog"
        disabled={waiting}
        aria-busy={waiting || busy}
        // While a direct connect waits, a click opens the picker (to stop waiting or pick another wallet).
        onClick={() => picker.start(!busy)}
      >
        {waiting ? (
          <>
            <Spinner /> Connecting…
          </>
        ) : busy ? (
          <>
            <Spinner /> Check your wallet…
          </>
        ) : (
          label
        )}
      </Button>
      {/* Errors from a direct connect (one wallet, no picker). Inside the picker they show there. */}
      {!picker.open && picker.wc.error && (
        <span role="alert" className="max-w-64 text-caption text-danger">
          {picker.wc.error}
        </span>
      )}
      <WalletPicker
        open={picker.open}
        openNonce={picker.openNonce}
        onClose={picker.close}
        title="Connect a wallet"
        options={picker.options}
        currentUid={picker.currentUid}
        pendingUid={picker.wc.pendingUid}
        error={picker.wc.error}
        onPick={(o) => void picker.pick(o)}
        onCancel={picker.wc.cancel}
      />
    </span>
  );
}

/**
 * "Switch wallet" for the account menu: the same picker while connected. Choosing another wallet
 * connects it first and only then drops the old one, so a refused, cancelled or unanswered switch
 * leaves you connected to the first wallet, and the picker stays open with the reason (red audit R2-A01).
 */
export function SwitchWalletButton({ className, children, onOpen }: { className?: string; children: ReactNode; onOpen?: () => void }) {
  const picker = usePicker();
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        className={className}
        onClick={() => {
          onOpen?.();
          picker.start(false);
        }}
      >
        {children}
      </button>
      <WalletPicker
        open={picker.open}
        openNonce={picker.openNonce}
        onClose={picker.close}
        title="Switch wallet"
        options={picker.options}
        currentUid={picker.currentUid}
        pendingUid={picker.wc.pendingUid}
        error={picker.wc.error}
        onPick={(o) => void picker.pick(o)}
        onCancel={picker.wc.cancel}
      />
    </>
  );
}
