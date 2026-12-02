import Link from "next/link";

/**
 * The quiet way into the admin portal (docs/ADMIN.md): a tiny, low-contrast dot for the footer. It
 * stays keyboard reachable with a visible focus ring, and the touch area is 24px even though the dot
 * is 6px. Not prefetched, and nofollow so crawlers do not walk into /admin (which is noindex anyway).
 * Server and client components can both render it.
 */
export function AdminDot({ className = "" }: { className?: string }) {
  return (
    <Link
      href="/admin"
      prefetch={false}
      rel="nofollow"
      aria-label="Admin"
      title="Admin"
      className={`group inline-flex size-6 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-focus ${className}`}
    >
      <span aria-hidden className="block size-1.5 rounded-full bg-line-strong transition-colors duration-200 group-hover:bg-muted group-focus-visible:bg-ink" />
    </Link>
  );
}
