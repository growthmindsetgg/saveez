"use client";

import "./globals.css";
import { ErrorView } from "@/components/error-view";

/**
 * Last resort: the root layout itself failed. It replaces the whole document, so it brings its own
 * <html>, <body> and the global styles (the colour tokens follow the system light or dark setting).
 * No providers here, so no wallet hooks: only the message, Try again, Reload and a link home.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full bg-canvas text-ink">
        <title>Something went wrong | SaveEZ</title>
        <main id="main" className="mx-auto w-full max-w-[1200px] px-4 sm:px-8">
          <ErrorView error={error} retry={retry} />
          <p className="pb-8 text-caption text-muted">Not investment advice. Not for US persons or restricted countries.</p>
        </main>
      </body>
    </html>
  );
}
