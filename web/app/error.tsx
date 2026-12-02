"use client";

import { ErrorView } from "@/components/error-view";
import { SiteNotices } from "@/components/site-notices";

/**
 * A page outside the app shell (home, /start, /agents, /xp) that throws while rendering. The root
 * layout (and its wallet providers) stays; this replaces only the page, with the notice line kept.
 */
export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <main id="main" className="mx-auto w-full max-w-[1200px] flex-1 px-4 sm:px-8">
        <ErrorView error={error} retry={retry} />
      </main>
      <footer className="mx-auto w-full max-w-[1200px] px-4 pb-8 sm:px-8">
        <SiteNotices className="border-t border-line pt-4" />
      </footer>
    </div>
  );
}
