"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useAccount, useConnect, useDisconnect } from "wagmi";
import { BRAND } from "@/lib/brand";
import { GUIDE } from "@/lib/guide";
// The chain the transaction layer (useTx) signs on, so the switch prompt and useTx always agree.
import { CHAIN_ID, IS_DEPLOYED } from "@/lib/contracts";
import { shortAddr } from "@/lib/format";
import { IS_LOCAL_FORK, NETWORK_NAME } from "@/lib/network";
import { switchOrAddChain } from "@/lib/walletChain";
import { homeFor, useAccountState, useNames, useSwitchMode, type Mode, type Role } from "@/lib/useAccount";
import { LaunchingSoon } from "./app/launching-soon";
import { GeoNotice } from "./geo-notice";
import { GiftBadge } from "./gifts/gift-waiting";
import { LearnMore } from "./learn-more";
import { useViewer } from "./providers";
import { ThemeToggle } from "./theme";
import { Button, cx } from "./ui";

type NavItem = { href: string; label: string; short?: string };

/** Copy text to the clipboard and say "Copied" for a moment. */
function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  async function copy(key: string, text: string) {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // Clipboard API blocked (no permission, embedded view): fall back to a hidden text field.
      const el = document.createElement("textarea");
      el.value = text;
      el.setAttribute("readonly", "");
      el.style.position = "fixed";
      el.style.opacity = "0";
      document.body.appendChild(el);
      el.select();
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      el.remove();
    }
    if (!ok) return;
    setCopied(key);
    setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500);
  }
  return { copied, copy };
}

const P = {
  portfolio: { href: "/dashboard", label: "Portfolio" },
  pay: { href: "/pay", label: "Payday" },
  invest: { href: "/invest", label: "Invest" },
  markets: { href: "/markets", label: "Markets" },
  borrow: { href: "/borrow", label: "Borrow" },
  research: { href: "/research", label: "Research" },
  gifts: { href: "/gifts", label: "Gifts" },
  risk: { href: "/risk", label: "Risk" },
  payroll: { href: "/employer", label: "Payroll" },
} satisfies Record<string, NavItem>;

/**
 * Personal and Business are two separate interfaces, each with its own pages.
 * Business splits again: the owner runs payroll, a team member gets paid.
 * Before a choice every page is listed. Risk lives under Borrow (its tab bar and the menu).
 * Themes is a tab inside Research ("My themes"), so it has no bar item of its own.
 */
const NAVS: Record<Role | "all", NavItem[]> = {
  individual: [P.portfolio, P.invest, P.markets, P.borrow, P.research, P.gifts],
  // An owner runs payroll and can still invest and borrow for themselves.
  owner: [P.payroll, P.portfolio, P.invest, P.markets, P.borrow, P.gifts],
  // In the order of the journey: overview, get paid, invest, borrow.
  employee: [P.portfolio, P.pay, P.invest, P.markets, P.borrow, P.research, P.gifts],
  all: [P.portfolio, P.pay, P.invest, P.markets, P.borrow, P.research, P.gifts, P.payroll],
};
/** The phone's section switch: the mode's two or three main pages. Everything else is in the menu. */
const SEGMENTS: Record<Role | "all", NavItem[]> = {
  individual: [P.portfolio, P.invest, P.borrow],
  owner: [P.payroll, P.portfolio, P.borrow],
  employee: [P.portfolio, P.borrow, P.pay],
  all: [P.portfolio, P.invest, P.borrow],
};
/** Pages that belong to both interfaces. */
const SHARED = ["/risk", "/demo", "/docs", "/start", "/gifts", "/research", "/themes", "/markets"];
/** Pages that only live in the menu (each is left out when the bar already shows it). The fork tools exist only on a local anvil fork. */
const EXTRA: NavItem[] = [
  { href: "/gifts", label: "Gifts" },
  ...(IS_LOCAL_FORK ? [{ href: "/demo", label: "Local fork tools" }] : []),
  { href: "/start", label: "Account" },
];

const MODE_LABEL: Record<Mode, string> = { personal: "Personal", business: "Business" };
const ROLE_LABEL: Record<Role, string> = {
  individual: "Personal",
  owner: "Business · owner",
  employee: "Business · team member",
};

function useIsActive() {
  const pathname = usePathname();
  // My themes (/themes) is a tab inside Research, so Research stays lit there.
  return (href: string) => pathname === href || pathname.startsWith(href + "/") || (href === "/research" && pathname.startsWith("/themes"));
}

/** Switch between the Personal and Business interfaces. */
function ModeSwitch() {
  const account = useAccountState();
  const router = useRouter();
  const switchMode = useSwitchMode();
  const [busy, setBusy] = useState(false);
  if (!account.isConnected || !account.mode) return null;

  async function go(next: Mode) {
    if (next === account.mode || busy) return;
    setBusy(true);
    try {
      await switchMode(account.address, next, account.session.signedIn);
      // A business owner opens Payroll; everyone else in Business opens My pay.
      const nextRole: Role = next === "personal" ? "individual" : account.businessRole;
      router.push(homeFor(next, nextRole));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="radiogroup" aria-label="Interface" className="grid grid-cols-2 gap-[3px] rounded-[12px] border-2 border-outline bg-sunken p-[3px]">
      {(["personal", "business"] as Mode[]).map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={account.mode === m}
          disabled={busy}
          onClick={() => go(m)}
          className={cx(
            "min-h-11 rounded-[9px] border-2 text-[13px] font-bold transition-colors duration-150 sm:min-h-9",
            account.mode === m ? "border-outline bg-brand text-on-brand" : "border-transparent text-muted hover:text-ink",
          )}
        >
          {MODE_LABEL[m]}
        </button>
      ))}
    </div>
  );
}

/** A page from the other interface: say so, and offer to switch. */
function WrongModeNotice({ pathname }: { pathname: string }) {
  const account = useAccountState();
  const router = useRouter();
  const switchMode = useSwitchMode();
  const { mode, role } = account;
  if (!mode || !role || SHARED.some((p) => pathname.startsWith(p))) return null;
  if (NAVS[role].some((i) => pathname === i.href || pathname.startsWith(i.href + "/"))) return null;
  const other: Mode = mode === "personal" ? "business" : "personal";
  return (
    <div className="mx-auto max-w-[1120px] px-4 pt-4 sm:px-7">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border-2 border-outline bg-warn-soft px-4 py-2.5 shadow-hard-1">
        <p className="text-[13px] font-semibold text-ink">
          This page is part of the {MODE_LABEL[other]} interface. You are in {MODE_LABEL[mode]}.
        </p>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => switchMode(account.address, other, account.session.signedIn)}>
            Switch to {MODE_LABEL[other]}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => router.push(homeFor(mode, role))}>
            Back to {MODE_LABEL[mode]}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * Blocky, notched "S" on a 32 grid (three 4.5-unit bars, chamfered top-left and bottom-right).
 * The same path is in app/icon.svg, so the favicon and the header mark match. Reads down to 16px.
 */
export const LOGO_S_PATH = "M11.5 7H23v4.5h-9.5v2.25H23v8.75L20.5 25H9v-4.5h9.5v-2.25H9V9.5Z";

/** The mark: a chartreuse block with a black edge and a hard shadow, holding the blocky S. */
export function LogoMark({ size = 26 }: { size?: number }) {
  const shadow = size >= 22 ? 2 : 1.5;
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center border-2 border-outline bg-brand text-on-brand"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.3), boxShadow: `${shadow}px ${shadow}px 0 var(--outline)` }}
    >
      <svg viewBox="4 4 24 24" className="h-full w-full" fill="currentColor">
        <path d={LOGO_S_PATH} />
      </svg>
    </span>
  );
}

export function Logo({ light = false, size = 26 }: { light?: boolean; size?: number }) {
  return (
    <Link
      href="/"
      translate="no"
      aria-label={`${BRAND.name} home`}
      className={cx(
        // `hit`: a 44px-tall touch area on phones without making the header or footer taller.
        "hit group flex shrink-0 items-center gap-2.5 rounded-lg font-display leading-none tracking-[-0.01em]",
        size < 26 ? "text-[18px]" : "text-[20px]",
        light ? "text-white" : "text-ink",
      )}
    >
      <LogoMark size={size} />
      <span className={cx("transition-colors duration-150", !light && "group-hover:text-brand-ink")}>{BRAND.name}</span>
    </Link>
  );
}

/** Network chip: a small, calm "Robinhood Chain" label. */
export function NetworkChip({ short = false }: { short?: boolean }) {
  return (
    <span
      className={cx(
        "inline-flex shrink-0 items-center gap-1.5 rounded-[10px] border-2 border-outline bg-popover pl-2 pr-2.5 font-bold text-ink",
        short ? "h-7 text-[11.5px]" : "h-8 text-xs",
      )}
    >
      <i className="h-2 w-2 rounded-full border border-outline bg-cobalt" aria-hidden />
      {NETWORK_NAME}
    </span>
  );
}

/** 3 x 5 mirrored block pattern from the address, so each wallet gets its own stable avatar. */
function avatarCells(address?: string): boolean[] {
  const hex = (address ?? "").toLowerCase().replace(/^0x/, "").padEnd(40, "0");
  const cells: boolean[] = [];
  for (let i = 0; i < 15; i++) cells.push(parseInt(hex[i * 2 + 2] ?? "0", 16) % 2 === 0);
  return cells;
}

/** Wallet avatar: a chartreuse disc with a black edge and a blocky ink pattern drawn from the address. */
function Avatar({ size = 24, address }: { size?: number; address?: string }) {
  const { address: connected } = useAccount();
  const cells = avatarCells(address ?? connected);
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center overflow-hidden rounded-full border-2 border-outline bg-brand text-on-brand"
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 5 5" style={{ width: size * 0.56, height: size * 0.56 }} fill="currentColor" shapeRendering="crispEdges">
        {cells.map((on, i) => {
          if (!on) return null;
          const row = Math.floor(i / 3);
          const col = i % 3;
          return (
            <g key={i}>
              <rect x={col} y={row} width="1" height="1" />
              {col < 2 && <rect x={4 - col} y={row} width="1" height="1" />}
            </g>
          );
        })}
      </svg>
    </span>
  );
}

function MenuIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="square" aria-hidden>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

/** Account, pages, theme. The same list in the desktop menu and the phone sheet. */
function MenuBody({ pages, bar = [], onNavigate }: { pages: NavItem[]; bar?: NavItem[]; onNavigate?: () => void }) {
  const { address, isConnected } = useAccount();
  const { disconnect } = useDisconnect();
  const account = useAccountState();
  const viewer = useViewer();
  const { display } = useNames([address]);
  const { copied, copy } = useCopy();
  const isActive = useIsActive();
  const uid = account.me?.profile.uid;
  const name =
    account.role && account.me
      ? ((account.role === "owner" ? account.me.business?.name : null) ?? (account.me.profile.username ? `@${account.me.profile.username}` : null))
      : null;

  const row =
    "flex min-h-11 w-full items-center justify-between gap-3 rounded-[10px] border-2 border-transparent px-3 text-left text-[13px] font-semibold text-ink transition-colors duration-150 hover:bg-brand-soft";

  return (
    <div className="grid gap-1">
      {isConnected && address ? (
        <div className="flex items-center gap-3 px-3 pb-2 pt-1.5">
          <Avatar size={36} address={address} />
          <div className="min-w-0">
            <div className="truncate text-[14px] font-extrabold text-ink">{name ?? display(address)}</div>
            <div className="truncate text-xs text-muted">
              {account.role ? ROLE_LABEL[account.role] : "Connected"} · <span className="font-mono">{shortAddr(address)}</span>
            </div>
          </div>
        </div>
      ) : viewer.readOnly && viewer.address ? (
        <div className="px-3 pb-2 pt-1.5 text-xs text-muted">
          Viewing <span className="font-mono text-ink">{shortAddr(viewer.address)}</span> (read-only)
        </div>
      ) : null}

      {isConnected && account.mode && (
        <div className="px-1.5 pb-1">
          <ModeSwitch />
        </div>
      )}

      {isConnected && address && (
        <button type="button" className={row} onClick={() => copy("addr", address)}>
          Copy wallet address
          <span className="text-xs font-bold text-brand-ink" aria-live="polite">{copied === "addr" ? "Copied" : ""}</span>
        </button>
      )}
      {uid && (
        <button type="button" className={row} onClick={() => copy("id", uid)} aria-label={`Copy your ${BRAND.name} ID ${uid}`}>
          <span>
            Copy {BRAND.name} ID <span className="font-mono text-xs text-muted">{uid}</span>
          </span>
          <span className="text-xs font-bold text-brand-ink" aria-live="polite">{copied === "id" ? "Copied" : ""}</span>
        </button>
      )}

      <div className="my-1 border-t-2 border-line" />
      <nav aria-label="More pages" className="grid gap-0.5">
        {[...pages, ...EXTRA.filter((e) => ![...pages, ...bar].some((p) => p.href === e.href))].map((item) => (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={isActive(item.href) ? "page" : undefined}
            className={cx(row, isActive(item.href) && "border-outline bg-brand font-bold text-on-brand hover:bg-brand")}
          >
            {item.label}
            {item.href === "/gifts" && <GiftBadge address={address} />}
            <span className={isActive(item.href) ? "text-on-brand" : "text-icon-quiet"} aria-hidden>
              ›
            </span>
          </Link>
        ))}
        {/* Docs: the guide is a static site in public/guide (built from docs-site/), so a plain link. */}
        <a href={GUIDE} onClick={onNavigate} className={row}>
          Docs
          <span className="text-icon-quiet" aria-hidden>
            ›
          </span>
        </a>
      </nav>

      <div className="my-1 border-t-2 border-line" />
      <div className="flex items-center justify-between gap-3 px-3 py-1.5">
        <span className="text-[13px] font-semibold text-muted">Theme</span>
        <ThemeToggle withLabels />
      </div>

      {isConnected && (
        <>
          <div className="my-1 border-t-2 border-line" />
          <button
            type="button"
            className={cx(row, "text-danger")}
            onClick={() => {
              onNavigate?.();
              disconnect();
            }}
          >
            Disconnect
          </button>
        </>
      )}
    </div>
  );
}

/** Desktop account menu: a popover under the account chip (or a menu button when no wallet is connected). */
function AccountMenu({ pages, bar, trigger }: { pages: NavItem[]; bar?: NavItem[]; trigger: "chip" | "icon" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const { address } = useAccount();
  const { display } = useNames([address]);
  const { mode } = useAccountState();

  useEffect(() => {
    if (!open) return;
    // Move focus into the panel so keyboard users land on its first control.
    panelRef.current?.querySelector<HTMLElement>("button, a[href], [tabindex]:not([tabindex='-1'])")?.focus();
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      {trigger === "chip" && address ? (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={`Connected as ${display(address)}${mode ? `, ${MODE_LABEL[mode]}` : ""}. Account menu`}
          className="press inline-flex h-10 max-w-64 items-center gap-2 rounded-[12px] border-2 border-outline bg-popover pl-1 pr-2.5 text-[13px] font-bold text-ink shadow-hard-1 hover:bg-brand-soft"
        >
          <Avatar size={28} address={address} />
          <span className="truncate">{display(address)}</span>
          {mode && <span className="rounded-[6px] bg-sunken px-1.5 text-[11px] font-bold leading-[18px] text-muted">{MODE_LABEL[mode]}</span>}
        </button>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls={panelId}
          aria-label="Menu"
          className="press grid h-10 w-10 place-items-center rounded-[12px] border-2 border-outline bg-popover text-ink shadow-hard-1 hover:bg-brand-soft"
        >
          <MenuIcon />
        </button>
      )}
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          className="absolute right-0 z-50 mt-2.5 w-80 origin-top-right animate-pop rounded-[16px] border-2 border-outline bg-popover p-1.5 shadow-hard-3"
        >
          <MenuBody pages={pages} bar={bar} onNavigate={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

/** Phone menu: the avatar opens a native <dialog> bottom sheet, so focus trapping and Escape come for free. */
function PhoneMenu({ pages }: { pages: NavItem[] }) {
  const ref = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();
  const { isConnected } = useAccount();
  const close = () => ref.current?.close();

  useEffect(() => {
    ref.current?.close();
  }, [pathname]);

  return (
    <>
      <button
        type="button"
        onClick={() => ref.current?.showModal()}
        aria-haspopup="dialog"
        aria-label="Open menu"
        className="grid h-11 w-11 place-items-center rounded-full text-ink"
      >
        {isConnected ? (
          <Avatar size={34} />
        ) : (
          <span className="grid h-9 w-9 place-items-center rounded-[11px] border-2 border-outline bg-popover shadow-hard-1">
            <MenuIcon />
          </span>
        )}
      </button>
      <dialog
        ref={ref}
        className="sheet"
        aria-label="Menu"
        onClick={(e) => {
          if (e.target === ref.current) close();
        }}
      >
        <div className="px-3 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-2.5">
          <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-line-strong" aria-hidden />
          {!isConnected ? (
            <div className="px-1.5 pb-2">
              <WalletButton block />
            </div>
          ) : (
            <div className="px-1.5 pb-2 empty:hidden">
              <ChainSwitch block />
            </div>
          )}
          <MenuBody pages={pages} onNavigate={close} />
          <form method="dialog" className="mt-2 px-1.5">
            <Button variant="secondary" className="w-full">
              Close
            </Button>
          </form>
        </div>
      </dialog>
    </>
  );
}

export function WalletButton({ light = false, block = false }: { light?: boolean; block?: boolean }) {
  const { address, chainId, isConnected } = useAccount();
  const { connectors, connect, isPending, error } = useConnect();
  const { display } = useNames([address]);

  if (isConnected && chainId !== CHAIN_ID) return <ChainSwitch block={block} />;
  if (isConnected && address) {
    if (block) return null;
    return (
      <span
        className={cx(
          "inline-flex h-10 max-w-48 items-center gap-2 rounded-[12px] border-2 pl-1 pr-3 text-[13px] font-bold",
          light ? "border-white/40 text-white" : "border-outline bg-popover text-ink shadow-hard-1",
        )}
      >
        <Avatar size={28} address={address} />
        <span className="truncate">{display(address)}</span>
      </span>
    );
  }
  const connector = connectors[0];
  return (
    <div className={block ? "" : "text-right"}>
      <Button size="sm" className={block ? "w-full" : ""} disabled={isPending || !connector} onClick={() => connector && connect({ connector })}>
        {isPending ? "Connecting…" : "Connect wallet"}
      </Button>
      {error && (
        <p className="mt-1 max-w-48 text-xs text-danger" role="alert">
          No wallet found. Install a browser wallet.
        </p>
      )}
    </div>
  );
}

type Eip1193 = { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };

/**
 * Asks the connected wallet to switch to Robinhood Chain, and to add the network first when the
 * wallet does not know it yet (lib/walletChain.ts). The person approves both in their wallet.
 */
function useSwitchToChain() {
  const { connector } = useAccount();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    if (!connector || busy) return;
    setBusy(true);
    setError(null);
    try {
      const provider = (await connector.getProvider()) as Eip1193 | undefined;
      if (!provider?.request) throw new Error("no wallet provider");
      await switchOrAddChain((a) => provider.request(a));
    } catch (e) {
      // 4001: the person said no in their wallet, so there is nothing to explain.
      if ((e as { code?: number } | null)?.code !== 4001) setError(`Your wallet did not switch. Open it and choose ${NETWORK_NAME}.`);
    } finally {
      setBusy(false);
    }
  }
  return { run, busy, error };
}

/** "Switch to Robinhood Chain" while a connected wallet is on another network. Renders nothing otherwise. */
export function ChainSwitch({ block = false, compact = false }: { block?: boolean; compact?: boolean }) {
  const { chainId, isConnected } = useAccount();
  const sw = useSwitchToChain();
  if (!isConnected || chainId === CHAIN_ID) return null;
  return (
    <span className={cx("inline-flex flex-col", block ? "w-full" : "items-end")}>
      <Button variant="danger" size="sm" className={block ? "w-full" : ""} disabled={sw.busy} onClick={() => void sw.run()}>
        {compact ? "Switch network" : `Switch to ${NETWORK_NAME}`}
      </Button>
      {sw.error && (
        <span role="alert" className="mt-1 max-w-56 text-xs text-danger">
          {sw.error}
        </span>
      )}
    </span>
  );
}

/**
 * Full-width strip shown only before the SaveEZ contracts are live on Robinhood Chain. It depends on
 * build-time values only, so it is in the server HTML and never pushes the page down after loading
 * (audit P1-5). The read-only "?view=" state is only known in the browser, so it is shown in the
 * header instead, in space that is already there.
 */
export function LaunchBanner() {
  if (IS_DEPLOYED) return null;
  return (
    <div className="border-b-2 border-outline bg-brand px-4 py-1.5 text-center text-xs font-bold text-on-brand">
      {BRAND.name} on {NETWORK_NAME} is launching soon. Look around; buying opens when the contracts go live.
    </div>
  );
}

/**
 * "Read-only" marker for a "?view=0x…" page. It appears after loading, so it always sits at the
 * leading (left) edge of a right-aligned header group: nothing already on screen moves when it shows.
 */
function ReadOnlyChip({ address, size }: { address?: string; size: "full" | "short" | "phone" }) {
  if (size === "phone") return <span className="text-[11.5px] font-bold text-ink-soft">Read-only</span>;
  return (
    <span
      className={cx(
        "h-8 items-center rounded-[10px] border-2 border-dashed border-line-strong px-3 text-xs font-semibold text-muted",
        size === "full" ? "hidden xl:inline-flex" : "inline-flex xl:hidden",
      )}
    >
      {size === "full" && address ? (
        <>
          Viewing&nbsp;<span className="font-mono text-ink">{shortAddr(address)}</span>&nbsp;(read-only)
        </>
      ) : (
        <span className="text-ink">Read-only</span>
      )}
    </span>
  );
}

/** Required notices, compact: not investment advice, and who Robinhood stock tokens are for. */
export function SiteNotices({ className = "" }: { className?: string }) {
  return (
    <div className={cx("text-xs leading-4 text-muted", className)}>
      <p className="hidden text-right sm:block">
        Not investment advice. Robinhood stock tokens are not available to US persons or in restricted countries, and carry no voting rights. SaveEZ is independent and not affiliated with Robinhood.{" "}
        <LearnMore href="/docs#notices">Full notices</LearnMore>
      </p>
      <p className="text-center sm:hidden">
        Not investment advice. Not for US persons or restricted countries. No voting rights. Not affiliated with Robinhood. <LearnMore href="/docs#notices">Notices</LearnMore>
      </p>
    </div>
  );
}

function DesktopNav({ items }: { items: NavItem[] }) {
  const isActive = useIsActive();
  const pathname = usePathname();
  const riskUnderBorrow = !items.some((i) => i.href === "/risk");
  const { address } = useAccount();
  return (
    // Scrolls sideways (no scrollbar) if a long role menu would not fit at 1024px; the padding keeps
    // the active block's hard shadow from being clipped.
    <nav aria-label="Main" className="-my-1 -ml-1 flex min-w-0 items-center gap-1 overflow-x-auto py-1 pl-1 pr-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {items.map((item) => {
        const active = isActive(item.href) || (item.href === "/borrow" && riskUnderBorrow && pathname.startsWith("/risk"));
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cx(
              "flex h-9 shrink-0 items-center rounded-[10px] border-2 px-2.5 text-[13px] font-bold transition-colors duration-150 xl:px-3.5",
              active ? "border-outline bg-brand text-on-brand shadow-hard-1" : "border-transparent text-ink-soft hover:bg-hover hover:text-ink",
            )}
          >
            {item.label}
            {item.href === "/gifts" && (
              <span className="ml-1.5 flex">
                <GiftBadge address={address} />
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

function PhoneSections({ items }: { items: NavItem[] }) {
  const isActive = useIsActive();
  const pathname = usePathname();
  return (
    <nav
      aria-label="Sections"
      className="mx-4 mb-2.5 mt-1 grid gap-[3px] rounded-[12px] border-2 border-outline bg-sunken p-[3px]"
      style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
    >
      {items.map((item) => {
        const active = isActive(item.href) || (item.href === "/borrow" && pathname.startsWith("/risk") && !items.some((i) => i.href === "/risk"));
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cx(
              "hit flex h-[36px] items-center justify-center rounded-[9px] border-2 text-[13px] font-bold transition-colors duration-150",
              active ? "border-outline bg-brand text-on-brand" : "border-transparent text-muted hover:text-ink",
            )}
          >
            {item.short ?? item.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const viewer = useViewer();
  const { isConnected } = useAccount();
  const account = useAccountState();
  const { role } = account;
  // A read-only "?view=" visitor has no wallet, so they get the same full list as any visitor without
  // one. Switching the list once the view address is read (after loading) made the header jump (P1-5).
  const key: Role | "all" = role ?? "all";
  const items = NAVS[key];
  const segments = SEGMENTS[key];
  const [scrolled, setScrolled] = useState(false);

  // Choosing Personal or Business is required: a connected wallet without a choice goes to /start.
  useEffect(() => {
    if (account.needsSetup && !viewer.readOnly) router.replace("/start");
  }, [account.needsSetup, viewer.readOnly, router]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Pages for the menus: whatever the bar (desktop) or the section switch (phone) does not show.
  const deskMore = items.some((i) => i.href === "/risk") ? [] : [P.risk];
  const phoneMore = [...items, P.risk].filter((i, n, a) => !segments.some((s) => s.href === i.href) && a.findIndex((x) => x.href === i.href) === n);

  return (
    <div className="flex min-h-dvh flex-col">
      {/* Solid bar (no blur): the black rule appears once the page scrolls under it. */}
      <header className={cx("sticky top-0 z-30 border-b-2 bg-canvas transition-colors duration-150", scrolled ? "border-outline" : "border-transparent")}>
        {/* Desktop and tablet bar */}
        <div className="mx-auto hidden h-[68px] max-w-[1280px] items-center gap-5 px-7 lg:flex xl:gap-7">
          <Logo />
          <DesktopNav items={items} />
          <div className="ml-auto flex shrink-0 items-center gap-2.5">
            {/* First in the group on purpose: it appears after loading and must not push the chips beside it. */}
            {viewer.readOnly && (
              <>
                <ReadOnlyChip address={viewer.address} size="full" />
                <ReadOnlyChip size="short" />
              </>
            )}
            <span className="hidden xl:inline-flex">
              <NetworkChip />
            </span>
            <span className="xl:hidden">
              <NetworkChip short />
            </span>
            {isConnected ? (
              <>
                <ChainSwitch />
                <AccountMenu pages={deskMore} bar={items} trigger="chip" />
              </>
            ) : (
              <>
                <WalletButton />
                <AccountMenu pages={deskMore} bar={items} trigger="icon" />
              </>
            )}
          </div>
        </div>

        {/* Phone bar and section switch */}
        <div className="lg:hidden">
          <div className="flex h-14 items-center gap-2.5 pl-4 pr-2.5">
            <Logo size={24} />
            <div className="ml-auto flex items-center gap-1.5">
              {viewer.readOnly && <ReadOnlyChip size="phone" />}
              <ChainSwitch compact />
              <NetworkChip short />
              <PhoneMenu pages={phoneMore} />
            </div>
          </div>
          <PhoneSections items={segments} />
        </div>
      </header>

      {/* Build-time values only (no read-only state), so it is in the first paint and never shifts the page. */}
      <LaunchBanner />
      <WrongModeNotice pathname={pathname} />
      {/* Visitors from a country where Robinhood stock tokens may not be offered see why, on every page. */}
      <div className="mx-auto w-full max-w-[1120px] px-4 pt-3 empty:hidden sm:px-7">
        <GeoNotice />
      </div>

      <main id="main" key={pathname} className="stagger mx-auto w-full max-w-[1120px] flex-1 space-y-6 px-4 pb-10 pt-3 sm:px-7 sm:pt-5">
        {/* Before launch on this network, only Markets (public data) works; every other page waits. */}
        {IS_DEPLOYED || pathname.startsWith("/markets") ? children : <LaunchingSoon title={`${BRAND.name} on ${NETWORK_NAME}`} what="Recurring buys of Robinhood stock and ETF tokens, into a vault only you control." bare />}
      </main>

      <footer className="site-footer mx-auto w-full max-w-[1120px] px-4 pb-[calc(1.75rem+env(safe-area-inset-bottom,0px))] pt-2 sm:px-7 sm:pb-8">
        <SiteNotices />
      </footer>
    </div>
  );
}
