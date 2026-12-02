import Link from "next/link";
import type { ReactNode } from "react";
import { LaunchBanner, LogoMark, TestnetBanner } from "@/components/shell";
import { SiteNotices } from "@/components/site-notices";
import { buttonClass, cx } from "@/components/styles";
import { ThemeButton, ThemeToggle } from "@/components/theme";
import { BRAND } from "@/lib/brand";
import { NETWORK_NAME } from "@/lib/network";

/**
 * The shared frame for the marketing pages (/, /agents, /xp and the 404): a Flat header with the
 * wordmark, section links and one call to action, the testnet and launch strips (they render nothing
 * when they do not apply), and the footer with the one notice line (full notices one click away). Server component; each page passes its own
 * section links. Links use "/#how" style hrefs so they also work from /agents, /xp and the 404.
 */

export type MarketingNavItem = { href: string; label: string };

/** Sections of the home page, the default header links. */
export const HOME_NAV: MarketingNavItem[] = [
  { href: "/#how", label: "How it works" },
  { href: "/#calculator", label: "Calculator" },
  { href: "/#safety", label: "Safety" },
  { href: "/#business", label: "For teams" },
];

const NAV_LINK = "flex h-9 items-center rounded-md px-3 text-[14px] font-medium text-muted transition-colors duration-150 hover:bg-hover hover:text-ink";
const FOOT_LINK = "flex min-h-11 items-center text-small text-muted transition-colors duration-150 hover:text-ink";

const FOOTER_LINKS: { href: string; label: string; plain?: boolean }[] = [
  { href: "/", label: "Home" },
  { href: "/start", label: "Get started" },
  { href: "/markets", label: "Markets" },
  { href: "/docs", label: "Docs", plain: true },
  { href: "/#faq", label: "Questions" },
  { href: "/agents", label: "For AI agents" },
  { href: "/xp", label: "How XP works" },
  { href: "/llms.txt", label: "llms.txt", plain: true },
];

/** The SaveEZ wordmark: the mark (ink tile in light, chartreuse tile in dark) and the name in Hanken Grotesk 700. */
export function Wordmark() {
  return (
    <Link
      href="/"
      translate="no"
      aria-label={`${BRAND.name} home`}
      className="hit group flex shrink-0 items-center gap-2 rounded-md text-[17px] font-bold leading-none tracking-[-0.02em] text-ink"
    >
      <LogoMark size={24} />
      <span>{BRAND.name}</span>
    </Link>
  );
}

export function MarketingHeader({ nav = HOME_NAV }: { nav?: MarketingNavItem[] }) {
  return (
    <>
      <TestnetBanner />
      <LaunchBanner />
      <header className="header-sheen sticky top-0 z-30 border-b border-line">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-6">
            <Wordmark />
            <nav aria-label="Sections" className="hidden items-center gap-0.5 lg:flex">
              {nav.map((n) => (
                <a key={n.href} href={n.href} className={NAV_LINK}>
                  {n.label}
                </a>
              ))}
              <a href="/docs" className={NAV_LINK}>
                Docs
              </a>
            </nav>
          </div>
          <div className="flex items-center gap-2">
            <ThemeButton />
            <span className="hidden sm:block">
              <Link href="/dashboard" className={buttonClass("secondary", "sm")}>
                Open app
              </Link>
            </span>
            <Link href="/start" className={buttonClass("primary", "sm")}>
              Start investing
            </Link>
          </div>
        </div>
      </header>
    </>
  );
}

export function MarketingFooter() {
  return (
    <footer className="site-footer border-t border-line bg-surface">
      <div className="mx-auto flex max-w-[1200px] flex-col gap-8 px-4 py-12 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-start justify-between gap-8">
          <div className="max-w-[340px] space-y-3">
            <Wordmark />
            <p className="text-small text-muted">
              Recurring buys of Robinhood stock and ETF tokens into a vault only you control, on {NETWORK_NAME}.
            </p>
          </div>
          <nav aria-label="Footer" className="grid grid-cols-2 gap-x-10 sm:grid-cols-4">
            {FOOTER_LINKS.map((l) =>
              l.plain ? (
                <a key={l.href} href={l.href} className={FOOT_LINK}>
                  {l.label}
                </a>
              ) : (
                <Link key={l.href} href={l.href} className={FOOT_LINK}>
                  {l.label}
                </Link>
              ),
            )}
          </nav>
          <ThemeToggle />
        </div>
        {/* One notice line (red audit N-01); the full notices open from its "Full notices" button. */}
        <SiteNotices className="border-t border-line pt-6" />
      </div>
    </footer>
  );
}

/** Header, main and footer for a marketing page. `mainClassName` styles the <main> the skip link targets. */
export function MarketingShell({ nav, children, mainClassName }: { nav?: MarketingNavItem[]; children: ReactNode; mainClassName?: string }) {
  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip">
      <MarketingHeader nav={nav} />
      <main id="main" className={cx("flex-1", mainClassName)}>
        {children}
      </main>
      <MarketingFooter />
    </div>
  );
}
