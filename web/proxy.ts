import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { ADMIN_HEADERS } from "@/lib/server/analytics/admin-session";
import { isAdminPath } from "@/lib/server/analytics/classify";
import { collect } from "@/lib/server/analytics/collect";
import { configured, sessionSecret } from "@/lib/server/backend";
import { originAllowed } from "@/lib/server/origin-check";
import { limit } from "@/lib/server/rate-limit";
import { dbRateLimitStore } from "@/lib/server/rate-limit-store";

/**
 * Runs before every page and API request (the matcher below skips only build assets and images):
 * 1. Privacy-respecting analytics (lib/server/analytics/collect.ts, docs/ADMIN.md): a cheap
 *    classification by path and headers, written after the response through `waitUntil`, with a short
 *    timeout and every error swallowed, so it can never slow or break a request.
 * 2. The admin area (/admin, /api/admin) is marked noindex and no-store.
 * 3. /api only: an origin check on data changes, then rate limiting per visitor address (see
 *    lib/server/origin-check.ts and lib/server/rate-limit.ts). Without the account database nothing is
 *    limited, because every /api route that writes anything needs that database and answers "not
 *    connected" anyway. /api/track (the analytics beacon) limits itself, so it does not use up the
 *    shared write allowance.
 */
export async function proxy(request: NextRequest, event: NextFetchEvent) {
  const { pathname } = request.nextUrl;
  collect(request, (p) => event.waitUntil(p));

  const admin = isAdminPath(pathname);
  const pass = () => {
    const res = NextResponse.next();
    if (admin) for (const [k, v] of Object.entries(ADMIN_HEADERS)) res.headers.set(k, v);
    return res;
  };

  if (pathname !== "/api" && !pathname.startsWith("/api/")) return pass();

  // Refuse data changes sent from another website's page (see lib/server/origin-check.ts).
  if (!originAllowed({ method: request.method, origin: request.headers.get("origin"), host: request.nextUrl.host })) {
    return NextResponse.json({ error: "This request came from another website." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  if (!configured() || pathname === "/api/track") return pass();
  const decision = await limit({
    method: request.method,
    pathname,
    headers: request.headers,
    env: { VERCEL: process.env.VERCEL },
    secret: sessionSecret(),
    store: dbRateLimitStore,
    now: new Date(),
    onError: (e) => console.error("rate limit check skipped:", e instanceof Error ? e.message : e),
  });
  if (decision.limited) {
    return NextResponse.json(
      { error: "Too many requests. Wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(decision.retryAfter), "Cache-Control": "no-store", ...(admin ? ADMIN_HEADERS : {}) } },
    );
  }
  return pass();
}

export const config = {
  // Everything except build output, image optimization and static asset files. Files agents read
  // (/llms.txt, /openapi.json, /.well-known/*) and /guide pages are deliberately still matched.
  matcher: ["/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:png|jpe?g|gif|svg|ico|webp|avif|css|js|mjs|map|woff2?|ttf|otf|mp4|webm)$).*)"],
};
