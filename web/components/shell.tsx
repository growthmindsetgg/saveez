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
import { IS_LOCAL_FORK, IS_TESTNET, NETWORK_NAME, TESTNET_LABEL } from "@/lib/network";
import { switchOrAddChain } from "@/lib/walletChain";
import { homeFor, useAccountState, useNames, useSwitchMode, type Mode, type Role } from "@/lib/useAccount";
import { AdminDot } from "./admin-dot";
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
  sell: { href: "/sell", label: "Sell" },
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
 * Sell sits next to Invest in every bar: leaving a position is as easy to find as entering one.
 */
const NAVS: Record<Role | "all", NavItem[]> = {
  individual: [P.portfolio, P.invest, P.sell, P.markets, P.borrow, P.research, P.gifts],
  // An owner runs payroll and can still invest, sell and borrow for themselves.
  owner: [P.payroll, P.portfolio, P.invest, P.sell, P.markets, P.borrow, P.gifts],
  // In the order of the journey: overview, get paid, invest, sell, borrow.
  employee: [P.portfolio, P.pay, P.invest, P.sell, P.markets, P.borrow, P.gifts],
  // Seven items fit a 1024px bar; Payday, Gifts and the rest stay one tap away in the menu.
  all: [P.portfolio, P.invest, P.sell, P.markets, P.borrow, P.research, P.payroll],
};
/** Pages left off a bar to keep it to seven items; they open from the menu instead. */
const MENU_ONLY: Record<Role | "all", NavItem[]> = {
  individual: [],
  owner: [P.research],
  employee: [P.research],
  all: [P.pay, P.gifts],
};
/** The phone's section switch: the mode's three main pages. Everything else is in the menu. */
const SEGMENTS: Record<Role | "all", NavItem[]> = {
  individual: [P.portfolio, P.invest, P.markets],
  owner: [P.payroll, P.portfolio, P.invest],
  employee: [P.portfolio, P.pay, P.invest],
  all: [P.portfolio, P.invest, P.markets],
};
/** On phones these open the menu's first group, ahead of the other pages, so the way out (Sell) and Borrow are one tap away. */
const PHONE_FIRST = [P.sell.href, P.borrow.href];
/** Pages that belong to both interfaces. */
const SHARED = ["/risk", "/demo", "/docs", "/start", "/gifts", "/research", "/themes", "/markets", "/sell"];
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
    <div role="radiogroup" aria-label="Interface" className="grid grid-cols-2 gap-1 rounded-md bg-sunken p-1">
      {(["personal", "business"] as Mode[]).map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={account.mode === m}
          disabled={busy}
          onClick={() => go(m)}
          className={cx(
            "press-flat min-h-11 rounded-sm border text-small transition-colors duration-150 sm:min-h-9",
            account.mode === m ? "border-line bg-surface font-semibold text-ink" : "border-transparent font-medium text-muted hover:text-ink",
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
      <div role="note" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-warn-soft px-4 py-2.5">
        <p className="text-small font-medium text-ink">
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

/** The mark: a chartreuse block with a black rim and a hard shadow, holding the blocky S. It is the logo, so it keeps its fill. */
export function LogoMark({ size = 26 }: { size?: number }) {
  // Whole pixels only: a 1.5px shadow snaps unevenly at 125% and 150% Windows scaling.
  const shadow = size >= 22 ? 2 : 1;
  return (
    <span
      aria-hidden
      className={cx("grid shrink-0 place-items-center border-2 border-rim bg-brand text-on-brand", size >= 20 ? "rounded-sm" : "rounded-xs")}
      style={{ width: size, height: size, boxShadow: `${shadow}px ${shadow}px 0 var(--outline)` }}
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
        // The wordmark is one of the two places Dela Gothic One appears (font-poster); it has one weight,
        // so font-normal stops a bold parent from drawing it as fake bold.
        "hit group flex shrink-0 items-center gap-2.5 rounded-md font-poster text-heading font-normal leading-none",
        light ? "text-white" : "text-ink",
      )}
    >
      <LogoMark size={size} />
      <span className={cx("transition-colors duration-150", !light && "group-hover:text-brand-ink")}>{BRAND.name}</span>
    </Link>
  );
}

/**
 * Network chip: a small, calm "Robinhood Chain" label. On testnet it says "Test network" ("Testnet"
 * on phones) in the warning colours, with the full label for screen readers and on hover.
 */
export function NetworkChip({ short = false }: { short?: boolean }) {
  return (
    <span
      className={cx(
        "inline-flex shrink-0 items-center gap-1.5 rounded-md border pl-2 pr-2.5 text-caption font-medium text-ink",
        IS_TESTNET ? "border-warn/30 bg-warn-soft" : "border-line bg-surface",
        short ? "h-7" : "h-8",
      )}
      title={IS_TESTNET ? `${NETWORK_NAME}. ${TESTNET_LABEL}` : undefined}
    >
      <i className={cx("h-2 w-2 rounded-xs", IS_TESTNET ? "bg-warn-dot" : "bg-cobalt")} aria-hidden />
      {IS_TESTNET ? (
        <>
          <span aria-hidden>{short ? "Testnet" : "Test network"}</span>
          <span className="sr-only">{`${NETWORK_NAME}. ${TESTNET_LABEL}`}</span>
        </>
      ) : (
        NETWORK_NAME
      )}
    </span>
  );
}

/**
 * Testnet only: a calm full-width strip on every page saying the money here is test money. Build-time
 * values only, so it is in the server HTML and never pushes the page down after loading. Always shown
 * on testnet (a safety notice): restyled to be readable, never hidden.
 */
export function TestnetBanner() {
  if (!IS_TESTNET) return null;
  return (
    <div role="note" className="flex min-h-8 items-center justify-center gap-2 border-b border-line bg-warn-soft px-4 py-1.5 text-center text-caption font-medium text-ink">
      <i className="h-2 w-2 shrink-0 rounded-xs bg-warn-dot" aria-hidden />
      <span>
        {TESTNET_LABEL}. You are on {NETWORK_NAME}.
      </span>
    </div>
  );
}

/** 3 x 5 mirrored block pattern from the address, so each wallet gets its own stable avatar. */
function avatarCells(address?: string): boolean[] {
  const hex = (address ?? "").toLowerCase().replace(/^0x/, "").padEnd(40, "0");
  const cells: boolean[] = [];
  for (let i = 0; i < 15; i++) cells.push(parseInt(hex[i * 2 + 2] ?? "0", 16) % 2 === 0);
  return cells;
}

/**
 * Wallet avatar: a black disc with a blocky chartreuse pattern drawn from the address. Keeps the neon
 * without a chartreuse ground. `bg-outline` is black in both themes, so the pattern stays 17:1; the
 * hairline keeps the disc's edge visible on a dark surface.
 */
function Avatar({ size = 24, address }: { size?: number; address?: string }) {
  const { address: connected } = useAccount();
  const cells = avatarCells(address ?? connected);
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center overflow-hidden rounded-full border border-line bg-outline text-brand"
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

/** Three bars, drawn on the same 2px stroke as the other UI icons. */
function MenuIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

/** Account, pages, theme. The same list in the desktop menu and the phone sheet. */
function MenuBody({ first = [], pages, bar = [], onNavigate }: { first?: NavItem[]; pages: NavItem[]; bar?: NavItem[]; onNavigate?: () => void }) {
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

  // Flat rows: hover is a colour change; the current page is ink on sunken with a short ink marker.
  const row =
    "relative flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-3 text-left text-small font-medium text-ink transition-colors duration-150 hover:bg-hover";
  const shown = [...first, ...pages, ...bar];
  const rest = [...pages, ...EXTRA.filter((e) => !shown.some((p) => p.href === e.href))];

  function pageLink(item: NavItem) {
    const active = isActive(item.href);
    return (
      <Link key={item.href} href={item.href} onClick={onNavigate} aria-current={active ? "page" : undefined} className={cx(row, active && "bg-sunken font-semibold hover:bg-sunken")}>
        {active && <span aria-hidden className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-xs bg-ink" />}
        {item.label}
        {item.href === "/gifts" && <GiftBadge address={address} />}
      </Link>
    );
  }

  return (
    <div className="grid gap-1">
      {isConnected && address ? (
        <div className="flex items-center gap-3 px-3 pb-2 pt-1.5">
          <Avatar size={36} address={address} />
          <div className="min-w-0">
            <div className="truncate text-body font-semibold text-ink">{name ?? display(address)}</div>
            <div className="truncate text-caption text-muted">
              {account.role ? ROLE_LABEL[account.role] : "Connected"} · <span className="font-mono">{shortAddr(address)}</span>
            </div>
          </div>
        </div>
      ) : viewer.readOnly && viewer.address ? (
        <div className="px-3 pb-2 pt-1.5 text-caption text-muted">
          Viewing <span className="font-mono text-ink">{shortAddr(viewer.address)}</span> (read-only)
        </div>
      ) : null}

      {isConnected && account.mode && (
        <div className="px-1.5 pb-1">
          <ModeSwitch />
        </div>
      )}

      {/* Pages first: the first group (Sell and Borrow on phones), then everything else. */}
      <nav aria-label="More pages" className="grid gap-0.5">
        {first.length > 0 && (
          <>
            {first.map(pageLink)}
            <div className="mx-3 my-1 border-t border-line" />
          </>
        )}
        {rest.map(pageLink)}
        {/* Docs: the guide is a static site in public/guide (built from docs-site/), so a plain link. */}
        <a href={GUIDE} onClick={onNavigate} className={row}>
          Docs
        </a>
      </nav>

      {isConnected && address && (
        <>
          <div className="my-1 border-t border-line" />
          <button type="button" className={row} onClick={() => copy("addr", address)}>
            Copy wallet address
            <span className="text-caption font-semibold text-brand-ink" aria-live="polite">
              {copied === "addr" ? "Copied" : ""}
            </span>
          </button>
          {uid && (
            <button type="button" className={row} onClick={() => copy("id", uid)} aria-label={`Copy your ${BRAND.name} ID ${uid}`}>
              <span>
                Copy {BRAND.name} ID <span className="font-mono text-caption text-muted">{uid}</span>
              </span>
              <span className="text-caption font-semibold text-brand-ink" aria-live="polite">
                {copied === "id" ? "Copied" : ""}
              </span>
            </button>
          )}
        </>
      )}

      <div className="my-1 border-t border-line" />
      <div className="flex items-center justify-between gap-3 px-3 py-1.5">
        <span className="text-small font-medium text-muted">Theme</span>
        <ThemeToggle withLabels />
      </div>

      {isConnected && (
        <>
          <div className="my-1 border-t border-line" />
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
          className="press-flat inline-flex h-10 max-w-64 items-center gap-2 rounded-md border border-line-strong bg-surface pl-1 pr-2.5 text-small font-semibold text-ink hover:bg-hover"
        >
          <Avatar size={28} address={address} />
          <span className="truncate">{display(address)}</span>
          {mode && <span className="rounded-xs bg-sunken px-1.5 text-caption font-medium text-muted">{MODE_LABEL[mode]}</span>}
        </button>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls={panelId}
          aria-label="Menu"
          className="press-flat grid h-10 w-10 place-items-center rounded-md border border-line-strong bg-surface text-ink hover:bg-hover"
        >
          <MenuIcon />
        </button>
      )}
      {open && (
        // Menus float, so they are a Block: 2px rim and the popover shadow.
        <div ref={panelRef} id={panelId} className="absolute right-0 z-50 mt-2 w-80 origin-top-right animate-pop rounded-lg border-2 border-rim bg-popover p-1.5 shadow-pop">
          <MenuBody pages={pages} bar={bar} onNavigate={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

/** Phone menu: the avatar opens a native <dialog> bottom sheet, so focus trapping and Escape come for free. */
function PhoneMenu({ first, pages }: { first: NavItem[]; pages: NavItem[] }) {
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
        className={cx(
          "press-flat grid h-11 w-11 place-items-center text-ink",
          isConnected ? "rounded-full" : "rounded-md border border-line-strong bg-surface hover:bg-hover",
        )}
      >
        {isConnected ? <Avatar size={32} /> : <MenuIcon />}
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
          <div className="mx-auto mb-3 h-1 w-10 rounded-xs bg-line-strong" aria-hidden />
          {!isConnected ? (
            <div className="px-1.5 pb-2">
              <WalletButton block />
            </div>
          ) : (
            <div className="px-1.5 pb-2 empty:hidden">
              <ChainSwitch block />
            </div>
          )}
          <MenuBody first={first} pages={pages} onNavigate={close} />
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
          "inline-flex h-10 max-w-48 items-center gap-2 rounded-md border pl-1 pr-3 text-small font-semibold",
          light ? "border-white/40 text-white" : "border-line-strong bg-surface text-ink",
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
        <p className="mt-1 max-w-48 text-caption text-danger" role="alert">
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
        <span role="alert" className="mt-1 max-w-56 text-caption text-danger">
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
 * header instead, in space that is already there. Calm: a sunken strip with a small chartreuse dot,
 * not a full chartreuse bar.
 */
export function LaunchBanner() {
  if (IS_DEPLOYED) return null;
  return (
    <div role="note" className="flex min-h-8 items-center justify-center gap-2 border-b border-line bg-sunken px-4 py-1.5 text-center text-caption font-medium text-ink">
      <i className="h-2 w-2 shrink-0 rounded-xs border border-rim bg-brand" aria-hidden />
      <span>
        {BRAND.name} on {NETWORK_NAME} is launching soon. Look around; buying opens when the contracts go live.
      </span>
    </div>
  );
}

/**
 * "Read-only" marker for a "?view=0x…" page. It appears after loading, so it always sits at the
 * leading (left) edge of a right-aligned header group: nothing already on screen moves when it shows.
 */
function ReadOnlyChip({ address, size }: { address?: string; size: "full" | "short" | "phone" }) {
  if (size === "phone") return <span className="text-caption font-semibold text-ink-soft">Read-only</span>;
  return (
    <span
      className={cx(
        "h-8 items-center rounded-md border border-dashed border-line-strong px-3 text-caption font-medium text-muted",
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

/**
 * Required notices, small and calm: not investment advice, who Robinhood stock tokens are for, no voting
 * rights, not affiliated with Robinhood. The wording is unchanged (it is required); only the style is
 * calmer. Left aligned on desktop so the floating Ask button never sits on top of it.
 */
export function SiteNotices({ className = "" }: { className?: string }) {
  return (
    <div className={cx("flex flex-col items-center gap-1 text-center text-caption text-faint sm:flex-row sm:items-start sm:justify-between sm:gap-4 sm:text-left", className)}>
      <p className="hidden sm:block">
        Not investment advice. Robinhood stock tokens are not available to US persons or in restricted countries, and carry no voting rights. SaveEZ is independent and not affiliated with Robinhood.{" "}
        <LearnMore href="/docs#notices">Full notices</LearnMore>
      </p>
      <p className="sm:hidden">
        Not investment advice. Not for US persons or restricted countries. No voting rights. Not affiliated with Robinhood. <LearnMore href="/docs#notices">Notices</LearnMore>
      </p>
      <AdminDot className="shrink-0" />
    </div>
  );
}

/**
 * A label that reserves its semibold width, so the bar does not shift when the current page (set in
 * semibold) changes.
 */
function NavLabel({ text }: { text: string }) {
  return (
    <span className="inline-grid">
      <span className="col-start-1 row-start-1">{text}</span>
      <span aria-hidden className="invisible col-start-1 row-start-1 font-semibold">
        {text}
      </span>
    </span>
  );
}

function DesktopNav({ items }: { items: NavItem[] }) {
  const isActive = useIsActive();
  const pathname = usePathname();
  const riskUnderBorrow = !items.some((i) => i.href === "/risk");
  const { address } = useAccount();
  return (
    // Scrolls sideways (no scrollbar) if a long role menu would not fit at 1024px; the padding keeps
    // the focus ring from being clipped.
    <nav aria-label="Main" className="-my-1 -ml-1 flex min-w-0 items-center gap-0.5 overflow-x-auto py-1 pl-1 pr-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {items.map((item) => {
        const active = isActive(item.href) || (item.href === "/borrow" && riskUnderBorrow && pathname.startsWith("/risk"));
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cx(
              "relative flex h-9 shrink-0 items-center rounded-md px-2.5 text-small transition-colors duration-150 xl:px-3",
              active ? "font-semibold text-ink" : "font-medium text-muted hover:bg-hover hover:text-ink",
            )}
          >
            <NavLabel text={item.label} />
            {item.href === "/gifts" && (
              <span className="ml-1.5 flex">
                <GiftBadge address={address} />
              </span>
            )}
            {/* The current page: a 2px ink bar under the label. No fill, no shadow. */}
            {active && <span aria-hidden className="absolute inset-x-2.5 bottom-0.5 h-0.5 rounded-xs bg-ink xl:inset-x-3" />}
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
    <nav aria-label="Sections" className="mx-4 mb-2 mt-1 grid gap-1 rounded-md bg-sunken p-1" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
      {items.map((item) => {
        const active = isActive(item.href) || (item.href === "/borrow" && pathname.startsWith("/risk") && !items.some((i) => i.href === "/risk"));
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cx(
              "hit press-flat flex h-9 items-center justify-center rounded-sm border text-small transition-colors duration-150",
              active ? "border-line bg-surface font-semibold text-ink" : "border-transparent font-medium text-muted hover:text-ink",
            )}
          >
            <NavLabel text={item.short ?? item.label} />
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
  const sentinel = useRef<HTMLDivElement>(null);

  // Choosing Personal or Business is required: a connected wallet without a choice goes to /start.
  useEffect(() => {
    if (account.needsSetup && !viewer.readOnly) router.replace("/start");
  }, [account.needsSetup, viewer.readOnly, router]);

  // The header rule appears once the top of the page scrolls under it. An observer on a 4px sentinel
  // (no scroll listener): it fires only when the page crosses that line.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setScrolled(!entry.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Pages for the menus: whatever the bar (desktop) or the section switch (phone) does not show.
  const deskMore = [...MENU_ONLY[key], ...(items.some((i) => i.href === "/risk") ? [] : [P.risk])];
  const phoneMore = [...items, ...MENU_ONLY[key], P.risk].filter((i, n, a) => !segments.some((s) => s.href === i.href) && a.findIndex((x) => x.href === i.href) === n);
  // Phone menu: Sell and Borrow lead, in that order; the rest keep the bar's order.
  const phoneFirst = PHONE_FIRST.flatMap((href) => phoneMore.filter((i) => i.href === href));
  const phoneRest = phoneMore.filter((i) => !PHONE_FIRST.includes(i.href));

  return (
    <div className="relative flex min-h-dvh flex-col">
      {/* Outside <main> on purpose: main remounts on every route, the sentinel must not. */}
      <div ref={sentinel} aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-1" />
      {/* Solid bar (no blur): a 1px hairline appears once the page scrolls under it. The border is always
          there (transparent at the top), so nothing moves when it shows. */}
      <header className={cx("sticky top-0 z-30 border-b bg-canvas transition-colors duration-150", scrolled ? "border-line" : "border-transparent")}>
        {/* Desktop and tablet bar */}
        <div className="mx-auto hidden h-16 max-w-[1280px] items-center gap-5 px-7 lg:flex xl:gap-7">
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
          <div className="flex h-14 items-center gap-2.5 pl-4 pr-2">
            <Logo size={24} />
            <div className="ml-auto flex items-center gap-1.5">
              {viewer.readOnly && <ReadOnlyChip size="phone" />}
              <ChainSwitch compact />
              <NetworkChip short />
              <PhoneMenu first={phoneFirst} pages={phoneRest} />
            </div>
          </div>
          <PhoneSections items={segments} />
        </div>
      </header>

      {/* Build-time values only (no read-only state), so it is in the first paint and never shifts the page. */}
      <TestnetBanner />
      <LaunchBanner />
      <WrongModeNotice pathname={pathname} />
      {/* Visitors from a country where Robinhood stock tokens may not be offered see why, on every page. */}
      <div className="mx-auto w-full max-w-[1120px] px-4 pt-3 empty:hidden sm:px-7">
        <GeoNotice />
      </div>

      {/* No entrance animation on route change: routine navigation should feel instant. */}
      <main id="main" key={pathname} className="mx-auto w-full max-w-[1120px] flex-1 space-y-6 px-4 pb-10 pt-3 sm:px-7 sm:pt-5">
        {/* Before launch on this network, only Markets (public data) works; every other page waits. */}
        {IS_DEPLOYED || pathname.startsWith("/markets") ? children : <LaunchingSoon title={`${BRAND.name} on ${NETWORK_NAME}`} what="Recurring buys of Robinhood stock and ETF tokens, into a vault only you control." bare />}
      </main>

      {/* globals.css adds room under the notices on phones so the Ask button (and any sticky action bar)
          never covers them. */}
      <footer className="site-footer mx-auto w-full max-w-[1120px] px-4 pb-[calc(1.75rem+env(safe-area-inset-bottom,0px))] pt-2 sm:px-7 sm:pb-8">
        <SiteNotices className="border-t border-line pt-4" />
      </footer>
    </div>
  );
}
