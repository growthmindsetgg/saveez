import type { Metadata } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { Suspense } from "react";
import { Card, Notice } from "@/components/ui";
import { buttonClass } from "@/components/styles";
import { adminConfig } from "@/lib/server/analytics/admin-session";
import { adminSessionFrom } from "@/lib/server/analytics/login";
import { readSummary } from "@/lib/server/analytics/read";
import { Dashboard } from "./dashboard";

/**
 * /admin: the hidden admin portal (docs/ADMIN.md). Not linked anywhere except a small dot in the
 * footer, not in the sitemap, robots.txt or any agent discovery file, and noindex everywhere (here,
 * and as an X-Robots-Tag header from proxy.ts).
 *
 * The static shell prerenders; everything that reads the request (the session cookie, the error
 * code, the numbers) streams in behind one Suspense boundary.
 */

export const metadata: Metadata = {
  title: "Admin",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "same-origin",
};

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function AdminPage({ searchParams }: Props) {
  return (
    <main id="main" className="min-h-dvh bg-canvas px-4 py-8 sm:px-7 sm:py-10">
      <div className="mx-auto max-w-[1180px]">
        <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <h1 className="font-display text-[length:clamp(30px,5vw,44px)] leading-[0.95] tracking-[-0.01em] text-ink">Admin</h1>
          <p className="text-[13px] text-muted">Private. Counts only, no personal data.</p>
        </header>
        <Suspense fallback={<p className="text-[14px] text-muted">Loading…</p>}>
          <AdminGate searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}

const ERRORS: Record<string, string> = {
  failed: "That did not work. Try again.",
  locked: "Too many tries. Wait an hour, then try again.",
  busy: "Sign-in is paused for a few minutes. Try again later.",
  origin: "Open this page directly and try again.",
};

async function AdminGate({ searchParams }: Props) {
  await connection();
  const cfg = adminConfig();
  if (!cfg.ok) {
    return (
      <Card>
        <p className="text-[15px] font-semibold text-ink">Admin is not configured.</p>
      </Card>
    );
  }
  const jar = await cookies();
  const session = await adminSessionFrom((name) => jar.get(name)?.value);
  if (!session) {
    const e = (await searchParams).e;
    const message = typeof e === "string" ? ERRORS[e] : undefined;
    return <LoginForm message={message} />;
  }
  let summary;
  try {
    summary = await readSummary();
  } catch {
    return <Notice tone="danger">The numbers could not be loaded right now. Reload in a moment.</Notice>;
  }
  return <Dashboard s={summary} generatedAt={new Date().toISOString().slice(0, 16).replace("T", " ")} />;
}

function LoginForm({ message }: { message?: string }) {
  return (
    <Card className="mx-auto max-w-[420px]">
      <form action="/api/admin/login" method="post" className="space-y-4">
        <div>
          <label htmlFor="admin-password" className="block text-[14px] font-semibold text-ink">
            Password
          </label>
          <input
            id="admin-password"
            name="password"
            type="password"
            required
            maxLength={512}
            autoComplete="current-password"
            autoFocus
            aria-describedby={message ? "admin-error" : undefined}
            className="mt-2 min-h-11 w-full rounded-md border border-line-strong bg-surface px-3 text-[16px] text-ink outline-none focus-visible:border-focus focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--focus)_18%,transparent)]"
          />
        </div>
        {message && (
          <div id="admin-error" role="alert">
            <Notice tone="danger">{message}</Notice>
          </div>
        )}
        <button type="submit" className={buttonClass("primary", "md", "w-full")}>
          Sign in
        </button>
      </form>
    </Card>
  );
}
