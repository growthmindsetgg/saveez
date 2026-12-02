import type { Metadata } from "next";
import Link from "next/link";
import { MarketingShell } from "@/components/marketing-shell";
import { buttonClass } from "@/components/styles";

export const metadata: Metadata = { title: "Page not found" };

/**
 * Branded 404 for any address that matches no page. It renders inside the root layout but outside
 * the app shell, so it uses the marketing frame, which brings the <main id="main"> the skip link
 * points to. A plain page (DIRECTION-V3 6.11): a muted label, one heading, one line and the ways out.
 */
export default function NotFound() {
  return (
    <MarketingShell mainClassName="mx-auto flex w-full max-w-[1200px] items-center px-4 py-16 sm:px-8 sm:py-24">
      <div className="w-full max-w-[560px]">
        <p className="text-caption font-medium text-muted">Error 404</p>
        <h1 className="mt-3 font-display text-display-2 text-ink">This page does not exist</h1>
        <p className="mt-3 max-w-[52ch] text-body text-muted">
          The link may be old or mistyped. Nothing in your vault has changed. Pick a place to go from here.
        </p>
        <nav aria-label="Ways out" className="mt-8 flex flex-wrap gap-3">
          <Link href="/dashboard" className={buttonClass("primary", "md")}>
            Go to your portfolio
          </Link>
          <Link href="/" className={buttonClass("ghost", "md")}>
            Go home
          </Link>
          <Link href="/markets" className={buttonClass("ghost", "md")}>
            See markets
          </Link>
        </nav>
      </div>
    </MarketingShell>
  );
}
