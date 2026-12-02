import Link from "next/link";
import type { ReactNode } from "react";
import { LaunchBanner, LogoMark, SiteNotices, TestnetBanner } from "@/components/shell";
import { buttonClass, cx } from "@/components/styles";
import { ThemeToggle } from "@/components/theme";
import { BRAND } from "@/lib/brand";
import { IS_TESTNET, MONEY_WORDS, NETWORK_NAME } from "@/lib/network";

/**
 * The shared frame for the marketing pages (/, /agents, /xp and the 404): a Flat header with the
 * wordmark, section links and one call to action, the testnet and launch strips (they render nothing
 * when they do not apply), and the full legal footer. Server component; each page passes its own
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

const NAV_LINK = "flex min-h-11 items-center rounded-md px-3 text-small font-medium text-muted transition-colors duration-150 hover:bg-hover hover:text-ink";
const FOOT_LINK = "flex min-h-11 items-center text-small font-medium text-ink-soft transition-colors duration-150 hover:text-brand-ink";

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

/** The SaveEZ wordmark: the chartreuse block with the S, and the name in the poster face. */
export function Wordmark() {
  return (
    <Link
      href="/"
      translate="no"
      aria-label={`${BRAND.name} home`}
      className="hit group flex shrink-0 items-center gap-2.5 rounded-md text-heading leading-none text-ink"
    >
      <LogoMark size={26} />
      <span className="font-poster transition-colors duration-150 group-hover:text-brand-ink">{BRAND.name}</span>
    </Link>
  );
}

export function MarketingHeader({ nav = HOME_NAV }: { nav?: MarketingNavItem[] }) {
  return (
    <>
      <TestnetBanner />
      <LaunchBanner />
      <header className="sticky top-0 z-30 border-b border-line bg-canvas">
        <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-3 px-4 sm:px-7">
          <div className="flex min-w-0 items-center gap-6">
            <Wordmark />
            <nav aria-label="Sections" className="hidden items-center gap-1 lg:flex">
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
            <div className="hidden xl:block">
              <ThemeToggle />
            </div>
            <span className="hidden sm:block">
              <Link href="/dashboard" className={buttonClass("secondary", "sm")}>
                Open app
              </Link>
            </span>
            {/* Ink, not chartreuse: each page owns its one primary button. */}
            <Link href="/start" className={buttonClass("ink", "sm")}>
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
      <div className="mx-auto flex max-w-[1180px] flex-col gap-8 px-4 py-12 sm:px-7">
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
        <div className="space-y-3 border-t border-line pt-6">
          <p className="max-w-[80ch] text-caption text-muted">
            {BRAND.disclaimer} Robinhood stock and ETF tokens are not offered to US persons and are restricted or prohibited in some other countries.
            Prices can fall and you can lose money. Nothing here is investment advice.
            {IS_TESTNET && ` This site runs on ${NETWORK_NAME} with ${MONEY_WORDS}.`}
          </p>
          <SiteNotices />
        </div>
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
