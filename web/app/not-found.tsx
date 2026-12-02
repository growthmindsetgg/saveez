import type { Metadata } from "next";
import Link from "next/link";
import { MarketingShell } from "@/components/marketing-shell";
import { buttonClass } from "@/components/styles";

export const metadata: Metadata = { title: "Page not found" };

/**
 * Branded 404 for any address that matches no page. It renders inside the root layout but outside
 * the app shell, so it uses the marketing frame, which brings the <main id="main"> the skip link
 * points to. The one Poster allowed here: a cobalt slab with "404" in block lettering.
 */
export default function NotFound() {
  return (
    <MarketingShell mainClassName="mx-auto flex w-full max-w-[1120px] items-center px-4 py-12 sm:px-7 sm:py-20">
      <div className="focus-on-cobalt w-full rounded-xl border-[3px] border-rim bg-cobalt p-6 text-on-cobalt shadow-hard-3 [container-type:inline-size] sm:p-10">
        <p aria-hidden className="block-type text-poster">
          404
        </p>
        <h1 className="mt-6 font-display text-display-2">This page does not exist</h1>
        <p className="mt-3 max-w-[52ch] text-subhead font-normal leading-relaxed">
          The link may be old or mistyped. Nothing in your vault has changed. Pick a place to go from here.
        </p>
        <nav aria-label="Ways out" className="mt-8 flex flex-wrap gap-3">
          <Link href="/" className={buttonClass("primary", "lg")}>
            Go to the home page
          </Link>
          <Link href="/markets" className={buttonClass("secondary", "lg")}>
            See markets
          </Link>
          <Link href="/dashboard" className={buttonClass("secondary", "lg")}>
            Open your portfolio
          </Link>
        </nav>
      </div>
    </MarketingShell>
  );
}
