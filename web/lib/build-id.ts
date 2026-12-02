/**
 * A short id of the running build, shown small in the footer so a screenshot can be matched to a
 * deployment (red audit B-03). On Vercel the system variables below are exposed to the browser as
 * NEXT_PUBLIC_* (the same way lib/brand.ts reads the production URL). Static references only, so Next
 * inlines them at build time. Anywhere else it reads "dev".
 */
export function buildIdFrom(sha: string | undefined, deploymentId: string | undefined): string {
  const s = (sha ?? "").trim();
  if (/^[0-9a-f]{7,40}$/i.test(s)) return s.slice(0, 7).toLowerCase();
  const d = (deploymentId ?? "").trim().replace(/^dpl_/, "");
  if (/^[A-Za-z0-9]{6,}$/.test(d)) return `dpl_${d.slice(0, 8)}`;
  return "dev";
}

// NEXT_PUBLIC_BUILD_* are mapped from VERCEL_GIT_COMMIT_SHA and VERCEL_DEPLOYMENT_ID in next.config.ts, so a
// CLI deploy without the exposed NEXT_PUBLIC_VERCEL_* copies still gets an id (red audit R2-A11).
export const BUILD_ID = buildIdFrom(
  process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA || process.env.NEXT_PUBLIC_BUILD_SHA,
  process.env.NEXT_PUBLIC_VERCEL_DEPLOYMENT_ID || process.env.NEXT_PUBLIC_BUILD_DEPLOYMENT,
);
