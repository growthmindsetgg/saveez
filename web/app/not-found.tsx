import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/shell";
import { buttonClass } from "@/components/styles";

export const metadata: Metadata = { title: "Page not found" };

/**
 * Branded 404 for any address that matches no page. It renders inside the root layout but outside
 * the app shell, so it brings its own header and the <main id="main"> the skip link points to.
 */
export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b-2 border-outline bg-canvas">
        <div className="mx-auto flex h-16 max-w-[1280px] items-center px-4 sm:px-7">
          <Logo />
        </div>
      </header>

      <main id="main" className="mx-auto flex w-full max-w-[1120px] flex-1 items-center px-4 py-12 sm:px-7 sm:py-20">
        <div className="focus-on-cobalt relative w-full overflow-hidden rounded-[18px] border-2 border-outline bg-cobalt p-6 text-on-cobalt shadow-hard-3 sm:p-10">
          <div aria-hidden className="dots absolute inset-0 opacity-40" />
          <p aria-hidden className="block-type relative text-[length:clamp(72px,18vw,176px)]">
            404
          </p>
          <h1 className="relative mt-5 font-display text-[length:clamp(28px,4.6vw,46px)]">This page does not exist</h1>
          <p className="relative mt-3 max-w-[52ch] text-[16px] font-medium leading-relaxed">
            The link may be old or mistyped. Nothing in your vault has changed. Pick a place to go from here.
          </p>
          <nav aria-label="Ways out" className="relative mt-7 flex flex-wrap gap-3">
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
      </main>
    </div>
  );
}
