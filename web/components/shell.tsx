"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { useWallet as useAccount } from "@/lib/useWallet";
import { BRAND } from "@/lib/brand";
import { GUIDE } from "@/lib/guide";
// The chain the transaction layer (useTx) signs on, so the switch prompt and useTx always agree.
import { CHAIN_ID, IS_DEPLOYED } from "@/lib/contracts";
import { shortAddr } from "@/lib/format";
import { isExitPath, shouldSendToStart } from "@/lib/exit-routes";
import { IS_LOCAL_FORK, IS_TESTNET, MONEY_WORDS, NETWORK_NAME, TESTNET_LABEL } from "@/lib/network";
import { switchOrAddChain } from "@/lib/walletChain";
import { homeFor, rememberMode, useAccountState, useNames, useSwitchMode, type Mode, type Role } from "@/lib/useAccount";
import { LaunchingSoon } from "./app/launching-soon";
import { RailTestFunds } from "./app/testnet-faucet";
import { GeoNotice } from "./geo-notice";
import { GiftBadge } from "./gifts/gift-waiting";
import { useViewer } from "./providers";
import { ThemeButton, ThemeToggle } from "./theme";
import { Button, LabelTip, cx } from "./ui";
import { cardActionClass } from "./styles";
import { SiteNotices } from "./site-notices";
import { ConnectButton, pickerJustCancelled, SwitchWalletButton, useDisconnectAll } from "./wallet/connect-button";

// The footer line lives in its own file (a client dialog); re-exported so older imports keep working.
export { SiteNotices };

/*
 * The app shell (DIRECTION-V3 6.10): the testnet strip on top, then an ink sidebar rail on desktop
 * (a 64px icon rail at lg, the full 248px rail from xl) beside a canvas "sheet" that holds the top
 * bar, the notices, the page and the footer notices. Phones keep a top bar, underline section tabs
 * and a menu sheet. Sell sits directly under Invest everywhere, so the way out is always one click.
 */

type NavIcon =
  | "portfolio"
  | "pay"
  | "invest"
  | "sell"
  | "markets"
  | "borrow"
  | "risk"
  | "research"
  | "gifts"
  | "points"
  | "payroll"
  | "tools"
  | "docs"
  | "account";
type NavItem = { href: string; label: string; short?: string; icon: NavIcon };
type NavGroup = { label?: string; items: NavItem[] };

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
  portfolio: { href: "/dashboard", label: "Portfolio", icon: "portfolio" },
  pay: { href: "/pay", label: "Payday", icon: "pay" },
  invest: { href: "/invest", label: "Invest", icon: "invest" },
  sell: { href: "/sell", label: "Sell", icon: "sell" },
  markets: { href: "/markets", label: "Markets", icon: "markets" },
  borrow: { href: "/borrow", label: "Borrow", icon: "borrow" },
  research: { href: "/research", label: "Research", icon: "research" },
  gifts: { href: "/gifts", label: "Gifts", icon: "gifts" },
  points: { href: "/points", label: "Rewards", icon: "points" },
  risk: { href: "/risk", label: "Risk", icon: "risk" },
  payroll: { href: "/employer", label: "Payroll", icon: "payroll" },
} satisfies Record<string, NavItem>;

/** The fork tools exist only on a local anvil fork. */
const EXPLORE: NavItem[] = [P.research, P.gifts, P.points, ...(IS_LOCAL_FORK ? [{ href: "/demo", label: "Local fork tools", icon: "tools" as const }] : [])];
const BORROWING: NavGroup = { label: "Borrowing", items: [P.borrow, P.risk] };

/**
 * Personal and Business are two separate interfaces, each with its own pages. Business splits again:
 * the owner runs payroll, a team member gets paid. Before a choice every page is listed. Themes is a
 * tab inside Research ("My themes"), so it has no item of its own. Sell sits right under Invest in
 * every list: leaving a position is as easy to find as entering one.
 */
const GROUPS: Record<Role | "all", NavGroup[]> = {
  individual: [{ items: [P.portfolio, P.invest, P.sell, P.markets] }, BORROWING, { label: "Explore", items: EXPLORE }],
  owner: [
    { label: "Business", items: [P.payroll] },
    { label: "Investing", items: [P.portfolio, P.invest, P.sell, P.markets] },
    BORROWING,
    { label: "Explore", items: EXPLORE },
  ],
  employee: [{ items: [P.portfolio, P.pay, P.invest, P.sell, P.markets] }, BORROWING, { label: "Explore", items: EXPLORE }],
  all: [
    { items: [P.portfolio, P.invest, P.sell, P.markets] },
    { label: "Business", items: [P.payroll, P.pay] },
    BORROWING,
    { label: "Explore", items: EXPLORE },
  ],
};
/** Every page of a role in one list (for the wrong-interface check and the breadcrumb). */
const flat = (groups: NavGroup[]) => groups.flatMap((g) => g.items);
/** The phone's section switch: the mode's three main pages. Everything is also in the menu sheet. */
const SEGMENTS: Record<Role | "all", NavItem[]> = {
  individual: [P.portfolio, P.invest, P.markets],
  owner: [P.payroll, P.portfolio, P.invest],
  employee: [P.portfolio, P.pay, P.invest],
  all: [P.portfolio, P.invest, P.markets],
};
/** Pages that belong to both interfaces. */
const SHARED = ["/risk", "/demo", "/docs", "/start", "/gifts", "/research", "/themes", "/markets", "/sell", "/points"];

const MODE_LABEL: Record<Mode, string> = { personal: "Personal", business: "Business" };
/** The menu title when the person has no name or business name yet. */
const ROLE_TITLE: Record<Role, string> = { individual: "Personal account", owner: "Business owner", employee: "Team member" };
/** The short role line under the account switcher. */
const ROLE_SHORT: Record<Role, string> = { individual: "Investing for yourself", owner: "Owner", employee: "Team member" };

function useIsActive() {
  const pathname = usePathname();
  // My themes (/themes) is a tab inside Research, so Research stays lit there.
  return (href: string) => pathname === href || pathname.startsWith(href + "/") || (href === "/research" && pathname.startsWith("/themes"));
}

/* ------------------------------------------------------------------------------------------------
   Icons: one line set, 24px grid, 1.75 stroke, currentColor.
------------------------------------------------------------------------------------------------ */

const ICON_PATHS: Record<NavIcon | "copy" | "check" | "updown" | "logout" | "menu" | "switch", string> = {
  portfolio: "M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z",
  pay: "M4 7.5h14.5A1.5 1.5 0 0 1 20 9v9.5H4zM4 7.5 15 4v3.5M16 13.25h.01",
  invest: "M3.5 16.5 9 11l4 4 7.5-7.5M15 7.5h5.5V13",
  sell: "M3.5 7.5 9 13l4-4 7.5 7.5M15 16.5h5.5V11",
  markets: "M5 20v-8M12 20V5M19 20v-5M3 20h18",
  borrow: "M3 9.5 12 4.5l9 5M5.5 11v6M10 11v6M14 11v6M18.5 11v6M3.5 20h17",
  risk: "M12 3.5 19.5 6.5v5.5c0 4.5-3.5 7.5-7.5 8.5-4-1-7.5-4-7.5-8.5V6.5zM12 8.5V13M12 16.25h.01",
  research: "M10.5 17.5a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20.5 20.5l-5-5",
  gifts: "M4 10.5h16V20H4zM3 7h18v3.5H3zM12 7v13M12 7c-2-3-6-3-6 0m6 0c2-3 6-3 6 0",
  points: "M12 3.5l2.55 5.2 5.7.85-4.12 4.03.97 5.7L12 16.6l-5.1 2.68.97-5.7L3.75 9.55l5.7-.85z",
  payroll: "M4 8h16v11H4zM9 8V5h6v3M4 13h16",
  tools: "M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  docs: "M6 3.5h8.5l3.5 3.5v13.5H6zM14 3.5V7.5h4M9 12h6M9 16h4",
  account: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5c1.5-3.5 4.25-5 7.5-5s6 1.5 7.5 5",
  copy: "M9 9h11v11H9zM15 9V4H4v11h5",
  check: "M5 12.5l4.5 4.5L19 7.5",
  updown: "M8 9.5l4-4 4 4M8 14.5l4 4 4-4",
  logout: "M14.5 4H19v16h-4.5M10 8l-4 4 4 4M6 12h10",
  menu: "M4 7h16M4 12h16M4 17h16",
  switch: "M7 4.5 4 7.5l3 3M4 7.5h13M17 13.5l3 3-3 3M20 16.5H7",
};

function Icon({ name, size = 18, className = "" }: { name: keyof typeof ICON_PATHS; size?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={cx("shrink-0", className)}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

/* ------------------------------------------------------------------------------------------------
   Brand marks
------------------------------------------------------------------------------------------------ */

/**
 * Blocky, notched "S" on a 32 grid (three 4.5-unit bars, chamfered top-left and bottom-right).
 * The same path is in app/icon.svg, so the favicon and the mark match. Reads down to 16px.
 */
export const LOGO_S_PATH = "M11.5 7H23v4.5h-9.5v2.25H23v8.75L20.5 25H9v-4.5h9.5v-2.25H9V9.5Z";

/**
 * The mark: the blocky S on a 6px-radius tile, no rim, no shadow (DIRECTION-V3 6.11). On ink grounds
 * (`onInk`, the rail and the landing stage) and in the dark theme it is a chartreuse tile with an ink S;
 * on light grounds an ink tile with a chartreuse S.
 */
export function LogoMark({ size = 24, onInk = false }: { size?: number; onInk?: boolean }) {
  return (
    <span
      aria-hidden
      // Enamel on the chartreuse tile (FINISH-LAYER R10): an inner highlight top-left, a soft inner shade below.
      className={cx("grid shrink-0 place-items-center", size >= 20 ? "rounded-sm" : "rounded-xs", onInk ? "enamel bg-brand text-on-brand" : "logo-lacquer bg-logo-tile text-logo-s")}
      style={{ width: size, height: size }}
    >
      <svg viewBox="4 4 24 24" className="h-full w-full" fill="currentColor">
        <path d={LOGO_S_PATH} />
      </svg>
    </span>
  );
}

/** The wordmark: the mark and "SaveEZ" in Hanken Grotesk 700, 17px, -0.02em. `light` is for ink grounds. */
export function Logo({ light = false, size = 24 }: { light?: boolean; size?: number }) {
  return (
    <Link
      href="/"
      translate="no"
      aria-label={`${BRAND.name} home`}
      className={cx(
        // `hit`: a 44px-tall touch area on phones without making the header or footer taller.
        "hit group flex shrink-0 items-center gap-2 rounded-md text-[17px] font-bold leading-none tracking-[-0.02em]",
        light ? "text-rail-ink" : "text-ink",
      )}
    >
      <LogoMark size={size} onInk={light} />
      <span>{BRAND.name}</span>
    </Link>
  );
}

/**
 * Network label: calm context, not a warning (the strip already warns). A small amber dot on testnet,
 * a cobalt dot on mainnet, the full label for screen readers and on hover.
 */
export function NetworkChip({ short = false }: { short?: boolean }) {
  return (
    <span
      className={cx("inline-flex shrink-0 items-center gap-1.5 rounded-full bg-sunken pl-2 pr-2.5 text-caption font-medium text-ink-soft", short ? "h-7" : "h-8")}
      title={IS_TESTNET ? `${NETWORK_NAME}. ${TESTNET_LABEL}` : undefined}
    >
      <i className={cx("h-1.5 w-1.5 rounded-full", IS_TESTNET ? "bg-warn-dot" : "bg-cobalt")} aria-hidden />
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

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Testnet only: the one safety strip (DIRECTION-V3 8.1), full width at the top of every page, phones
 * included. Build-time values only, so it is in the server HTML and never pushes the page down after
 * loading. Not dismissible. 32px tall from lg up, so the app shell can keep it in view.
 */
export function TestnetBanner() {
  if (!IS_TESTNET) return null;
  return (
    <div
      role="note"
      className="flex min-h-8 items-center justify-center gap-2 bg-warn-soft px-4 py-1.5 text-center text-caption font-medium text-ink lg:h-8 lg:py-0"
    >
      <i className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn-dot" aria-hidden />
      <span className="text-balance lg:truncate">
        Test network. {sentence(MONEY_WORDS)}. You are on {NETWORK_NAME}.
      </span>
    </div>
  );
}

/**
 * Full-width strip shown only before the SaveEZ contracts are live on Robinhood Chain. It depends on
 * build-time values only, so it is in the server HTML and never pushes the page down after loading
 * (audit P1-5). Same slot and style as the testnet strip, on a sunken ground with an ink dot.
 */
export function LaunchBanner() {
  if (IS_DEPLOYED) return null;
  return (
    <div
      role="note"
      className="flex min-h-8 items-center justify-center gap-2 border-b border-line bg-sunken px-4 py-1.5 text-center text-caption font-medium text-ink lg:h-8 lg:py-0"
    >
      <i className="h-1.5 w-1.5 shrink-0 rounded-full bg-ink" aria-hidden />
      <span className="text-balance lg:truncate">
        {BRAND.name} on {NETWORK_NAME} is launching soon. Look around; buying opens when the contracts go live.
      </span>
    </div>
  );
}

/** Height of the strips above the shell, known at build time. */
const STRIP_H = (IS_TESTNET ? 32 : 0) + (IS_DEPLOYED ? 0 : 32);

/** 3 x 5 mirrored block pattern from the address, so each wallet gets its own stable avatar. */
function avatarCells(address?: string): boolean[] {
  const hex = (address ?? "").toLowerCase().replace(/^0x/, "").padEnd(40, "0");
  const cells: boolean[] = [];
  for (let i = 0; i < 15; i++) cells.push(parseInt(hex[i * 2 + 2] ?? "0", 16) % 2 === 0);
  return cells;
}

/**
 * Wallet avatar: an ink disc with a blocky chartreuse pattern drawn from the address (chartreuse on
 * ink, 16:1). `onRail` adds a 1px rail ring so the disc keeps an edge on the ink rail.
 */
function Avatar({ size = 24, address, onRail = false }: { size?: number; address?: string; onRail?: boolean }) {
  const { address: connected } = useAccount();
  const cells = avatarCells(address ?? connected);
  return (
    <span
      aria-hidden
      className={cx("disc-face grid shrink-0 place-items-center overflow-hidden rounded-full bg-outline text-brand", onRail && "ring-1 ring-rail-line")}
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

/* ------------------------------------------------------------------------------------------------
   Personal / Business
------------------------------------------------------------------------------------------------ */

function useModeSwitch() {
  const account = useAccountState();
  const router = useRouter();
  const switchMode = useSwitchMode();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ for?: string; text: string }>();
  async function go(next: Mode) {
    if (!account.isConnected || next === account.mode || busy) return;
    const previous = account.mode;
    setBusy(true);
    setError(undefined);
    try {
      await switchMode(account.address, next, account.session.signedIn);
      // A business owner opens Payroll; everyone else in Business opens My pay.
      const nextRole: Role = next === "personal" ? "individual" : account.businessRole;
      router.push(homeFor(next, nextRole));
    } catch (e) {
      // Red audit O-03: the save failed (for example an expired sign-in). Put the previous choice back
      // on this device and say so, instead of flipping the interface silently.
      if (previous) rememberMode(account.address, previous);
      const why = e instanceof Error && /sign/i.test(e.message) ? " Your sign-in may have expired: sign in again from Account settings." : "";
      setError({ for: account.address, text: `Could not switch to ${MODE_LABEL[next]}.${why} Try again.` });
    } finally {
      setBusy(false);
    }
  }
  // An error belongs to the wallet that saw it.
  const message = error && error.for === account.address ? error.text : undefined;
  return { account, busy, go, error: message };
}

function SwitchError({ text, onInk = false }: { text?: string; onInk?: boolean }) {
  return (
    <p role="alert" className={cx("text-caption empty:hidden", onInk ? "mt-1.5 px-1 text-rail-ink" : "mt-1.5 px-1 text-danger")}>
      {text ?? ""}
    </p>
  );
}

/** Switch between the Personal and Business interfaces: a segmented control (phone menu sheet). */
function ModeSwitch() {
  const { account, busy, go, error } = useModeSwitch();
  if (!account.isConnected || !account.mode) return null;
  return (
    <>
    <div role="radiogroup" aria-label="Interface" className="grid grid-cols-2 gap-0.5 rounded-md bg-sunken p-0.5">
      {(["personal", "business"] as Mode[]).map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={account.mode === m}
          disabled={busy}
          onClick={() => go(m)}
          className={cx(
            "press-flat min-h-11 min-w-0 truncate rounded-sm px-2 text-small font-medium transition-colors duration-150 sm:min-h-8",
            account.mode === m ? "bg-thumb text-ink shadow-thumb" : "text-muted hover:text-ink",
          )}
        >
          {MODE_LABEL[m]}
        </button>
      ))}
    </div>
    <SwitchError text={error} />
    </>
  );
}

/** The rail's account switcher (desktop): the current interface, the role under it, and a small menu with both. */
function AccountSwitcher() {
  const { account, busy, go, error } = useModeSwitch();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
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

  if (!account.isConnected || !account.mode) return null;
  const business = account.role === "owner" ? account.me?.business?.name : null;
  const title = account.mode === "business" ? (business ? `Business, ${business}` : "Business") : "Personal";
  const initial = (account.mode === "business" ? (business ?? "B") : "P").slice(0, 1).toUpperCase();
  const sub = account.role ? ROLE_SHORT[account.role] : "";

  return (
    <div ref={ref} className="relative mt-2">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Interface: ${title}. Switch interface`}
        className="lacquer-hi press-flat focus-on-ink group/sw relative flex h-10 w-10 items-center gap-2.5 rounded-md border border-rail-line bg-rail-hover text-left transition-colors hover:bg-rail-active xl:h-12 xl:w-full xl:px-2.5"
      >
        <span aria-hidden className="mx-auto grid h-7 w-7 shrink-0 place-items-center rounded-sm bg-rail-active text-small font-semibold text-rail-ink xl:mx-0">
          {initial}
        </span>
        <span className="hidden min-w-0 flex-1 xl:block">
          <span className="block truncate text-small font-medium text-rail-ink">{title}</span>
          {sub && <span className="block truncate text-caption text-rail-muted">{sub}</span>}
        </span>
        <Icon name="updown" size={16} className="hidden text-rail-muted xl:block" />
        <RailTip label={title} />
      </button>
      <span className="hidden xl:block">
        <SwitchError text={error} onInk />
      </span>
      {/* On the icon rail the message has no room: it shows in a tooltip-sized popover instead. */}
      {error && (
        <p role="alert" className="absolute left-full top-0 z-50 ml-3 w-56 rounded-md bg-popover px-2.5 py-2 text-caption text-danger shadow-md xl:hidden">
          {error}
        </p>
      )}
      {open && (
        <div id={panelId} className="absolute left-0 top-full z-50 mt-2 w-60 animate-pop rounded-lg border border-line bg-popover p-1.5 text-ink shadow-md">
          <p className="px-2.5 pb-1 pt-1.5 text-caption font-medium text-muted">Switch interface</p>
          <div role="radiogroup" aria-label="Interface" className="grid grid-cols-[minmax(0,1fr)] gap-0.5">
            {(["personal", "business"] as Mode[]).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={account.mode === m}
                disabled={busy}
                onClick={() => {
                  setOpen(false);
                  void go(m);
                }}
                className="focus-inset flex h-9 min-w-0 items-center justify-between gap-2 rounded-md px-2.5 text-left text-[14px] font-medium text-ink transition-colors hover:bg-hover"
              >
                <span className="truncate">{MODE_LABEL[m]}</span>
                {account.mode === m && <Icon name="check" size={16} className="text-ink" />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** A page from the other interface: say so, and offer to switch. */
function WrongModeNotice({ pathname }: { pathname: string }) {
  const account = useAccountState();
  const router = useRouter();
  const switchMode = useSwitchMode();
  const [failed, setFailed] = useState(false);
  const { mode, role } = account;
  if (!mode || !role || SHARED.some((p) => pathname.startsWith(p))) return null;
  if (flat(GROUPS[role]).some((i) => pathname === i.href || pathname.startsWith(i.href + "/"))) return null;
  // Which interface (and, inside Business, which role) the page belongs to. Payroll is for business
  // owners and Payday for team members; every other page here belongs to Personal.
  const pageRole: Role | null = pathname.startsWith("/employer") ? "owner" : pathname.startsWith("/pay") ? "employee" : null;
  const pageMode: Mode = pageRole ? "business" : "personal";
  const other: Mode = mode === "personal" ? "business" : "personal";
  // Same interface, other role (a team member on Payroll, an owner on Payday): switching interface would not help.
  const sameMode = pageMode === mode;
  return (
    <div role="note" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warn/20 bg-warn-soft px-4 py-2.5">
      <p className="text-small font-medium text-ink">
        {sameMode && pageRole
          ? `This page is for ${pageRole === "owner" ? "business owners" : "team members"} in the Business interface. You are ${role === "owner" ? "the business owner" : "a team member"}.`
          : `This page is part of the ${MODE_LABEL[pageMode]} interface. You are in ${MODE_LABEL[mode]}.`}
      </p>
      <div className="flex gap-2">
        {!sameMode && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setFailed(false);
              switchMode(account.address, other, account.session.signedIn).catch(() => {
                rememberMode(account.address, mode);
                setFailed(true);
              });
            }}
          >
            Switch to {MODE_LABEL[other]}
          </Button>
        )}
        <Button size="sm" variant={sameMode ? "secondary" : "ghost"} onClick={() => router.push(homeFor(mode, role))}>
          Back to {MODE_LABEL[mode]}
        </Button>
      </div>
      {failed && (
        <p role="alert" className="w-full text-small text-danger">
          Could not switch. Your sign-in may have expired. Try again, or sign in again from Account settings.
        </p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
   The account menu (DIRECTION-V3 6.12)
------------------------------------------------------------------------------------------------ */

/**
 * The account menu body, shared by the desktop popover and the phone sheet. One column that can never
 * grow past its panel (`minmax(0,1fr)` plus `min-w-0` rows), so nothing pokes out of the right edge.
 * The phone sheet adds the interface switch and every page, grouped as in the rail.
 */
function MenuBody({ groups, onNavigate, phone = false }: { groups?: NavGroup[]; onNavigate?: () => void; phone?: boolean }) {
  const { address, isConnected } = useAccount();
  const disconnectAll = useDisconnectAll();
  const account = useAccountState();
  const viewer = useViewer();
  const { copied, copy } = useCopy();
  const isActive = useIsActive();
  const uid = account.me?.profile.uid;
  const name =
    account.role && account.me
      ? ((account.role === "owner" ? account.me.business?.name : null) ?? (account.me.profile.username ? `@${account.me.profile.username}` : null))
      : null;
  const title = name ?? (account.role ? ROLE_TITLE[account.role] : "Connected wallet");

  const row = cx(
    "focus-inset relative flex w-full min-w-0 items-center gap-2.5 rounded-md px-2.5 text-left text-[14px] font-medium text-ink transition-colors duration-150 hover:bg-hover",
    phone ? "min-h-11" : "h-9",
  );
  const divider = <div aria-hidden className="my-1 border-t border-line-soft" />;

  function pageLink(item: NavItem) {
    const active = isActive(item.href);
    return (
      <Link key={item.href} href={item.href} onClick={onNavigate} aria-current={active ? "page" : undefined} className={cx(row, active && "bg-sunken hover:bg-sunken")}>
        {active && <span aria-hidden className="absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-full bg-ink" />}
        <Icon name={item.icon} size={16} className={active ? "text-ink" : "text-icon-quiet"} />
        <span className="min-w-0 flex-1 truncate">{item.label}</span>
        {item.href === "/gifts" && <GiftBadge address={address} />}
      </Link>
    );
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-0.5">
      {isConnected && address ? (
        <div className="flex min-w-0 items-center gap-3 p-2.5">
          <Avatar size={36} address={address} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-semibold leading-5 text-ink">{title}</div>
            <div className="flex min-w-0 items-center gap-1">
              <span className="truncate font-mono text-caption text-muted">{shortAddr(address)}</span>
              <button
                type="button"
                onClick={() => copy("addr", address)}
                aria-label="Copy wallet address"
                title="Copy wallet address"
                className="hit grid h-6 w-6 shrink-0 place-items-center rounded-sm text-icon-quiet transition-colors hover:bg-hover hover:text-ink"
              >
                <Icon name={copied === "addr" ? "check" : "copy"} size={14} />
              </button>
              <span className="text-caption font-medium text-brand-ink" aria-live="polite">
                {copied === "addr" ? "Copied" : ""}
              </span>
            </div>
          </div>
        </div>
      ) : viewer.readOnly && viewer.address ? (
        <div className="p-2.5 text-caption text-muted">
          Viewing <span className="font-mono text-ink">{shortAddr(viewer.address)}</span> (read-only)
        </div>
      ) : null}

      {phone && isConnected && account.mode && <div className="px-1 pb-1.5">{<ModeSwitch />}</div>}

      {phone && groups && (
        <nav aria-label="Pages" className="grid grid-cols-[minmax(0,1fr)] gap-0.5">
          {groups.map((g, gi) => (
            <div key={gi} className="grid grid-cols-[minmax(0,1fr)] gap-0.5">
              {g.label && <p className="px-2.5 pb-1 pt-3 text-caption font-medium text-muted">{g.label}</p>}
              {g.items.map(pageLink)}
            </div>
          ))}
        </nav>
      )}

      {(phone || isConnected || viewer.readOnly) && divider}

      <Link href="/start" onClick={onNavigate} className={row}>
        <Icon name="account" size={16} className="text-icon-quiet" />
        <span className="min-w-0 flex-1 truncate">Account settings</span>
      </Link>
      {isConnected && uid && (
        <button type="button" className={row} onClick={() => copy("id", uid)} aria-label={`Copy your ${BRAND.name} ID ${uid}`}>
          <Icon name="copy" size={16} className="text-icon-quiet" />
          <span className="min-w-0 flex-1 truncate">
            Copy {BRAND.name} ID <span className="font-mono text-caption text-muted">{uid}</span>
          </span>
          <span className="shrink-0 text-caption font-medium text-brand-ink" aria-live="polite">
            {copied === "id" ? "Copied" : ""}
          </span>
        </button>
      )}
      {/* Docs: the guide is a static site in public/guide (built from docs-site/), so a plain link. */}
      <a href={GUIDE} onClick={onNavigate} className={row}>
        <Icon name="docs" size={16} className="text-icon-quiet" />
        <span className="min-w-0 flex-1 truncate">Docs</span>
      </a>

      {divider}
      <div className="flex min-w-0 items-center justify-between gap-3 py-1 pl-2.5 pr-1">
        <span className="text-small text-muted">Theme</span>
        <ThemeToggle size="menu" />
      </div>

      {isConnected && (
        <>
          {divider}
          {/* Another wallet without turning any extension off. The menu stays open behind the picker. */}
          <SwitchWalletButton className={row}>
            <Icon name="switch" size={16} className="text-icon-quiet" />
            <span className="min-w-0 flex-1 truncate">Switch wallet</span>
          </SwitchWalletButton>
          <button
            type="button"
            className={cx(row, "text-danger hover:bg-danger-soft")}
            onClick={() => {
              onNavigate?.();
              // Every connection, so a second wallet never quietly takes over (red audit W-02).
              void disconnectAll();
            }}
          >
            <Icon name="logout" size={16} />
            <span className="min-w-0 flex-1 truncate">Disconnect</span>
          </button>
        </>
      )}
    </div>
  );
}

/**
 * Desktop account menu: the rail's user row opens a 288px popover upward. A mouse open focuses the
 * panel itself (no ring shows until a key is pressed); a keyboard open (Enter, Space or ArrowDown)
 * focuses the first item. Escape closes it and returns focus to the trigger. A disclosure of links and
 * buttons, not role="menu".
 */
function AccountMenu() {
  const [open, setOpen] = useState(false);
  const [byKeyboard, setByKeyboard] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const { address, isConnected } = useAccount();
  const { display } = useNames([address]);
  const account = useAccountState();
  const viewer = useViewer();

  useEffect(() => {
    if (!open) return;
    // The first item ("Account settings"), not the small copy icon in the header.
    if (byKeyboard) panelRef.current?.querySelector<HTMLElement>("a[href]")?.focus();
    else panelRef.current?.focus({ preventScroll: true });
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
  }, [open, byKeyboard]);

  function onTriggerKey(e: ReactKeyboardEvent<HTMLButtonElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setByKeyboard(true);
      setOpen(true);
    }
  }

  const name =
    account.role && account.me
      ? ((account.role === "owner" ? account.me.business?.name : null) ?? (account.me.profile.username ? `@${account.me.profile.username}` : null))
      : null;
  const title = isConnected && address ? (name ?? (account.role ? ROLE_TITLE[account.role] : "Connected wallet")) : viewer.readOnly ? "Read-only view" : "Not connected";
  const sub = isConnected && address ? shortAddr(address) : viewer.readOnly && viewer.address ? shortAddr(viewer.address) : "Theme and docs";

  return (
    <div ref={ref} className="relative">
      <button
        ref={triggerRef}
        type="button"
        // detail is 0 for a click made with the keyboard (Enter or Space on the button).
        onClick={(e) => {
          setByKeyboard(e.detail === 0);
          setOpen((o) => !o);
        }}
        onKeyDown={onTriggerKey}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={isConnected && address ? `Connected as ${display(address)}${account.mode ? `, ${MODE_LABEL[account.mode]}` : ""}. Account menu` : "Menu"}
        className="lacquer-hi press-flat focus-on-ink group/sw relative flex h-10 w-10 items-center gap-2.5 rounded-md text-left transition-colors hover:bg-rail-hover xl:h-[52px] xl:w-full xl:px-2"
      >
        <span className="mx-auto xl:mx-0">
          {isConnected && address ? (
            <Avatar size={32} address={address} onRail />
          ) : (
            <span aria-hidden className="grid h-8 w-8 place-items-center rounded-full bg-rail-active text-rail-ink-soft">
              <Icon name="menu" size={16} />
            </span>
          )}
        </span>
        <span className="hidden min-w-0 flex-1 xl:block">
          <span className="block truncate text-small font-medium text-rail-ink">{title}</span>
          <span className={cx("block truncate text-caption text-rail-muted", isConnected && "font-mono")}>{sub}</span>
        </span>
        <Icon name="updown" size={16} className="hidden text-rail-muted xl:block" />
        <RailTip label="Account" />
      </button>
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          tabIndex={-1}
          className="focus-inset absolute bottom-full left-0 z-50 mb-2 w-72 animate-pop rounded-lg border border-line bg-popover p-1.5 text-ink shadow-md outline-none"
        >
          <MenuBody onNavigate={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

/** Phone menu: the avatar opens a native <dialog> bottom sheet, so focus trapping and Escape come for free. */
function PhoneMenu({ groups }: { groups: NavGroup[] }) {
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
          isConnected ? "rounded-full" : "rounded-md border border-[color-mix(in_srgb,var(--line-strong)_45%,transparent)] bg-surface shadow-xs hover:bg-hover",
        )}
      >
        {isConnected ? <Avatar size={32} /> : <Icon name="menu" size={20} />}
      </button>
      <dialog
        ref={ref}
        className="sheet"
        aria-label="Menu"
        // One Escape closes only the wallet picker on top, not this sheet too (red audit R2-A13).
        onCancel={(e) => {
          if (pickerJustCancelled()) e.preventDefault();
        }}
        onClick={(e) => {
          if (e.target === ref.current) close();
        }}
      >
        <div className="px-3 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-2.5">
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line-strong" aria-hidden />
          {!isConnected ? (
            <div className="px-1 pb-2">
              <WalletButton block />
            </div>
          ) : (
            <div className="px-1 pb-2 empty:hidden">
              <ChainSwitch block />
            </div>
          )}
          <MenuBody phone groups={groups} onNavigate={close} />
          <form method="dialog" className="mt-2 px-1">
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
  const { display } = useNames([address]);

  if (isConnected && chainId !== CHAIN_ID) return <ChainSwitch block={block} />;
  if (isConnected && address) {
    if (block) return null;
    return (
      <span
        className={cx(
          "inline-flex h-10 max-w-48 items-center gap-2 rounded-md border pl-1 pr-3 text-small font-medium",
          light ? "border-rail-line text-rail-ink" : "border-line bg-surface text-ink shadow-xs",
        )}
      >
        <Avatar size={28} address={address} />
        <span className="truncate">{display(address)}</span>
      </span>
    );
  }
  // The shared picker (components/wallet/connect-button.tsx): every discovered wallet, last used first.
  return <ConnectButton size="sm" className={block ? "w-full" : "items-end text-right"} />;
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
 * "Read-only" marker for a "?view=0x…" page. It appears after loading, so it always sits at the
 * leading (left) edge of a right-aligned group: nothing already on screen moves when it shows.
 */
function ReadOnlyChip({ address, size }: { address?: string; size: "full" | "phone" }) {
  if (size === "phone") return <span className="text-caption font-medium text-ink-soft">Read-only</span>;
  return (
    <span className="inline-flex h-8 items-center rounded-full bg-sunken px-3 text-caption font-medium text-muted">
      {address ? (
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
 * A connected wallet that has not finished /start, on a page with an exit (red audit O-01). Nothing is
 * blocked here: exits always work, and buys are still checked when they are sent (lib/tx-eligibility.ts).
 */
function SetupNotice() {
  return (
    <div role="note" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-sunken px-4 py-2.5">
      <p className="min-w-0 text-small text-ink">
        <LabelTip label="Finish setting up your account to invest." tip="Selling, repaying, withdrawing and claiming pay work without it." />
      </p>
      <Link href="/start" className={cardActionClass}>
        Finish setup
      </Link>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
   The rail (desktop)
------------------------------------------------------------------------------------------------ */

/** The icon rail's visible label on hover and keyboard focus (lg only; the full rail shows the text). */
function RailTip({ label }: { label: string }) {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute left-full top-1/2 z-50 ml-3 -translate-y-1/2 whitespace-nowrap rounded-md bg-tooltip px-2 py-1 text-caption font-medium text-on-tooltip opacity-0 shadow-md transition-opacity duration-100 group-hover/sw:opacity-100 group-focus-visible/sw:opacity-100 xl:hidden"
    >
      {label}
    </span>
  );
}

function RailNav({ groups }: { groups: NavGroup[] }) {
  const isActive = useIsActive();
  const { address } = useAccount();
  return (
    <nav aria-label="Main" className="focus-on-ink -mx-1 mt-2 min-h-0 flex-1 px-1 xl:overflow-y-auto xl:[scrollbar-width:thin]">
      {groups.map((g, gi) => (
        <div key={gi} className={gi === 0 ? "" : "mt-2 xl:mt-3"}>
          {g.label ? (
            <p className="mb-1 hidden px-2 text-caption font-medium text-rail-muted xl:block">{g.label}</p>
          ) : null}
          {gi > 0 && <div aria-hidden className="mx-2 mb-2 border-t border-rail-line xl:hidden" />}
          <ul className="grid gap-0.5">
            {g.items.map((item) => {
              const active = isActive(item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    aria-label={item.label}
                    className={cx(
                      // Icon rail: 40px squares, 32px tall on short screens so every page fits above the user row.
                      "group/sw focus-inset relative flex h-10 w-10 items-center justify-center gap-2.5 rounded-md text-[14px] font-medium transition-colors duration-150 [@media(max-height:760px)]:h-8 xl:h-9 xl:w-full xl:justify-start xl:px-2.5 [@media(max-height:760px)]:xl:h-8",
                      active ? "bg-rail-active text-rail-ink" : "text-rail-ink-soft hover:bg-rail-hover hover:text-rail-ink",
                    )}
                  >
                    {active && <span aria-hidden className="absolute -left-1 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-full bg-brand" />}
                    <Icon name={item.icon} className={active ? "text-brand" : "text-rail-muted group-hover/sw:text-rail-ink-soft"} />
                    <span className="hidden min-w-0 flex-1 truncate xl:block">{item.label}</span>
                    {item.href === "/gifts" && (
                      <span className="absolute -right-0.5 -top-0.5 flex xl:static [&>span]:m-0 [&>span]:rounded-full [&>span]:border-0 [&>span]:bg-rail-active [&>span]:text-rail-ink">
                        <GiftBadge address={address} />
                      </span>
                    )}
                    <RailTip label={item.label} />
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** A 5 x 3 cluster of chartreuse dots: the decoration on the rail's promo card. */
function DotCluster() {
  return (
    <span aria-hidden className="pointer-events-none absolute bottom-3 right-3 grid grid-cols-5 gap-1">
      {Array.from({ length: 15 }, (_, i) => (
        <i key={i} className={cx("h-1 w-1 rounded-full", i % 5 < 2 + Math.floor(i / 5) ? "bg-brand" : "bg-rail-line")} />
      ))}
    </span>
  );
}

/**
 * The one place for colour on the rail (full rail only): test funds on testnet, a pointer to Gifts on mainnet.
 * Hidden on short screens (under 820px tall), so every page in the rail stays in view; on phones and
 * short screens the dashboard faucet card still holds the test funds.
 */
function RailPromo() {
  return (
    <div
      className="finish-catch focus-on-ink relative mt-3 hidden overflow-hidden rounded-lg bg-rail-card p-3.5 xl:block [@media(max-height:820px)]:xl:hidden"
      style={{ backgroundImage: "radial-gradient(120% 80% at 100% 0%, var(--rail-glow), transparent 60%), var(--grain)", backgroundSize: "auto, 160px 160px" }}
    >
      <DotCluster />
      {IS_TESTNET ? (
        <RailTestFunds />
      ) : (
        <>
          <p className="text-small font-medium text-rail-ink">Gift a stock</p>
          <p className="mt-1 pr-10 text-caption text-rail-muted">Send a box of stock to a friend.</p>
          <Link
            href="/gifts"
            className="press-flat mt-3 inline-flex h-8 items-center rounded-md border border-rail-line px-3 text-small font-medium text-rail-ink transition-colors hover:bg-rail-hover"
          >
            Open Gifts
          </Link>
        </>
      )}
    </div>
  );
}

function Rail({ groups }: { groups: NavGroup[] }) {
  return (
    <aside
      aria-label="Sidebar"
      className="rail-finish sticky z-40 hidden w-16 shrink-0 flex-col border-r border-rail-line p-3 lg:flex xl:w-[248px]"
      style={{ top: STRIP_H, height: `calc(100dvh - ${STRIP_H}px)` }}
    >
      <div className="focus-on-ink flex h-10 items-center justify-center xl:h-12 xl:justify-start xl:px-1.5">
        <span className="xl:hidden">
          <Link href="/" aria-label={`${BRAND.name} home`} className="grid h-10 w-10 place-items-center rounded-md">
            <LogoMark size={24} onInk />
          </Link>
        </span>
        <span className="hidden xl:block">
          <Logo light />
        </span>
      </div>
      <AccountSwitcher />
      <RailNav groups={groups} />
      <RailPromo />
      <p className="mt-3 hidden items-center gap-2 px-2 text-caption text-rail-muted xl:flex" title={IS_TESTNET ? TESTNET_LABEL : undefined}>
        <i aria-hidden className={cx("h-1.5 w-1.5 shrink-0 rounded-full", IS_TESTNET ? "bg-warn-dot" : "bg-cobalt")} />
        <span className="truncate">{NETWORK_NAME}</span>
      </p>
      <span className="mx-auto mt-3 block h-1.5 w-1.5 rounded-full xl:hidden" aria-hidden style={{ background: IS_TESTNET ? "var(--warn-dot)" : "var(--cobalt)" }} />
      <div className="mt-2 border-t border-rail-line pt-2">
        <AccountMenu />
      </div>
    </aside>
  );
}

/* ------------------------------------------------------------------------------------------------
   Phones
------------------------------------------------------------------------------------------------ */

/** Underline tabs under the phone top bar: the mode's three main pages. */
function PhoneSections({ items }: { items: NavItem[] }) {
  const isActive = useIsActive();
  const pathname = usePathname();
  return (
    <nav aria-label="Sections" className="grid border-b border-line px-2" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
      {items.map((item) => {
        const active = isActive(item.href) || (item.href === "/borrow" && pathname.startsWith("/risk") && !items.some((i) => i.href === "/risk"));
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cx(
              "focus-inset relative flex h-11 items-center justify-center text-[14px] font-medium transition-colors duration-150",
              active ? "text-ink" : "text-muted hover:text-ink",
            )}
          >
            {item.short ?? item.label}
            {active && <span aria-hidden className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-ink dark:bg-brand" />}
          </Link>
        );
      })}
    </nav>
  );
}

/* ------------------------------------------------------------------------------------------------
   The shell
------------------------------------------------------------------------------------------------ */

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
  const groups = GROUPS[key];
  const segments = SEGMENTS[key];
  const [scrolled, setScrolled] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const current = [...flat(groups), ...flat(GROUPS.all)].find((i) => pathname === i.href || pathname.startsWith(i.href + "/"));
  const crumbRoot = account.mode ? MODE_LABEL[account.mode] : BRAND.name;

  // Choosing Personal or Business is required: a connected wallet without a choice goes to /start,
  // except from pages that hold an exit (sell, repay, withdraw, claim pay as cash), which must always
  // stay reachable (red audit O-01, lib/exit-routes.ts). Those pages show SetupNotice instead.
  const sendToStart = shouldSendToStart({ needsSetup: account.needsSetup, readOnly: viewer.readOnly, pathname });
  useEffect(() => {
    if (sendToStart) router.replace("/start");
  }, [sendToStart, router]);

  // The top bar's hairline appears once the top of the page scrolls under it. An observer on a 4px
  // sentinel (no scroll listener): it fires only when the page crosses that line.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setScrolled(!entry.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div className="flex min-h-dvh flex-col" style={{ "--strip-h": `${STRIP_H}px` } as CSSProperties}>
      {/* Build-time values only, so the strips are in the first paint and never shift the page. They stay
          in view on desktop (the rail and the top bar sit under them). */}
      <div className="lg:sticky lg:top-0 lg:z-50">
        <TestnetBanner />
        <LaunchBanner />
      </div>

      <div className="rail-frame flex flex-1 items-start">
        <Rail groups={groups} />

        {/* The sheet: canvas, radius 16, inset 8px from the rail's frame on desktop. */}
        {/* The light sheet rests on the ink frame from lg up: a deep soft shadow and a white catch light
            along its top-left edge (FINISH-LAYER R4). */}
        <div
          data-catch="sheet"
          className="finish-catch catch-lg-only sheet-on-ink relative flex min-h-[calc(100dvh-var(--strip-h))] min-w-0 flex-1 flex-col bg-canvas lg:my-2 lg:mr-2 lg:min-h-[calc(100dvh-16px-var(--strip-h))] lg:rounded-xl lg:border lg:border-line"
        >
          {/* Outside <main> on purpose: main remounts on every route, the sentinel must not. */}
          <div ref={sentinel} aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-1" />

          {/* Desktop top bar: breadcrumb left; read-only marker, network switch and wallet right. */}
          <header
            className={cx(
              "header-sheen sticky z-30 hidden h-16 items-center gap-3 border-b px-8 transition-colors duration-150 lg:flex lg:rounded-t-xl",
              scrolled ? "border-line" : "border-transparent",
            )}
            style={{ top: STRIP_H }}
          >
            <p className="min-w-0 truncate text-small text-muted">
              {crumbRoot}
              {current && (
                <>
                  <span aria-hidden className="px-1.5 text-icon-quiet">
                    /
                  </span>
                  <span className="font-medium text-ink">{current.label}</span>
                </>
              )}
            </p>
            <div className="ml-auto flex shrink-0 items-center gap-2.5">
              {/* First in the group on purpose: it appears after loading and must not push the rest. */}
              {viewer.readOnly && <ReadOnlyChip address={viewer.address} size="full" />}
              <ThemeButton />
              {isConnected ? <ChainSwitch /> : <WalletButton />}
            </div>
          </header>

          {/* Phone and tablet bar, and the section tabs */}
          <header className={cx("sticky top-0 z-30 bg-canvas lg:hidden", scrolled && "shadow-xs")}>
            <div className="flex h-14 items-center gap-2 pl-4 pr-2">
              <Logo size={24} />
              <div className="ml-auto flex items-center gap-1.5">
                {viewer.readOnly && <ReadOnlyChip size="phone" />}
                <ChainSwitch compact />
                <NetworkChip short />
                <ThemeButton />
                <PhoneMenu groups={groups} />
              </div>
            </div>
            <PhoneSections items={segments} />
          </header>

          <div className="mx-auto w-full max-w-[1200px] space-y-3 px-4 pt-4 empty:hidden sm:px-6 lg:px-8">
            <WrongModeNotice pathname={pathname} />
            {account.needsSetup && !viewer.readOnly && isExitPath(pathname) && <SetupNotice />}
            {/* Visitors from a country where Robinhood stock tokens may not be offered see why, on every page. */}
            <GeoNotice />
          </div>

          {/* No entrance animation on route change: routine navigation should feel instant. */}
          <main id="main" key={pathname} className="mx-auto w-full max-w-[1200px] flex-1 space-y-6 px-4 pb-10 pt-4 sm:px-6 lg:px-8 lg:pt-4">
            {/* Before launch on this network, only Markets (public data) works; every other page waits. */}
            {IS_DEPLOYED || pathname.startsWith("/markets") ? children : <LaunchingSoon title={`${BRAND.name} on ${NETWORK_NAME}`} what="Recurring buys of Robinhood stock and ETF tokens, into a vault only you control." bare />}
          </main>

          {/* globals.css adds room under the notices on phones so the Ask button (and any sticky action bar)
              never covers them. */}
          <footer className="site-footer mx-auto w-full max-w-[1200px] px-4 pb-[calc(1.75rem+env(safe-area-inset-bottom,0px))] pt-2 sm:px-6 sm:pb-8 lg:px-8">
            <SiteNotices className="border-t border-line pt-4" />
          </footer>
        </div>
      </div>
    </div>
  );
}
