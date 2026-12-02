"use client";

import Link from "next/link";
import { useEffect } from "react";
import { buttonClass } from "./styles";

/**
 * The calm fallback for a page that failed to render (app/error.tsx, app/(app)/error.tsx and
 * app/global-error.tsx), so nobody sees Next's raw error screen (red audit I-01). It never prints the
 * error's message (it can hold details meant for developers); only the short digest Next attaches,
 * which matches the server log. A page error cannot move money, and the copy says so plainly.
 */
export function ErrorView({ error, retry, compact = false }: { error: unknown; retry?: () => void; compact?: boolean }) {
  const digest = error && typeof error === "object" && "digest" in error && typeof (error as { digest?: unknown }).digest === "string" ? (error as { digest: string }).digest : undefined;

  useEffect(() => {
    // For the browser console only (developers); the page shows none of it.
    console.error(error);
  }, [error]);

  return (
    <section aria-labelledby="error-title" className={compact ? "py-6" : "py-16 sm:py-24"}>
      <div role="alert" className="max-w-[560px]">
        <p className="text-caption font-medium text-muted">Something went wrong</p>
        <h1 id="error-title" className="mt-3 font-display text-display-2 text-ink">
          This page stopped working
        </h1>
        <p className="mt-3 max-w-[52ch] text-body text-muted">
          Your money is where it was: a page error cannot move anything in your vault or wallet. Try again, and if it keeps happening, reload the page.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          {retry && (
            <button type="button" className={buttonClass("primary", "md")} onClick={() => retry()}>
              Try again
            </button>
          )}
          <button type="button" className={buttonClass("secondary", "md")} onClick={() => window.location.reload()}>
            Reload the page
          </button>
          <Link href="/dashboard" className={buttonClass("ghost", "md")}>
            Go to your portfolio
          </Link>
        </div>
        {digest && (
          <p className="mt-6 text-caption text-muted">
            Error id <span className="font-mono" translate="no">{digest}</span>
          </p>
        )}
      </div>
    </section>
  );
}
