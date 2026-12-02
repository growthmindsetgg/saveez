import type { MetadataRoute } from "next";
import { BRAND } from "@/lib/brand";

/**
 * GET /sitemap.xml: the public pages. Wallet-specific views (dashboard of an address, pay, employer)
 * are left out; they show nothing useful without a connected wallet. /demo is left out too: it is a
 * local-development tool shown only on a local fork.
 */
const PAGES: { path: string; priority: number; changeFrequency: "daily" | "weekly" | "monthly" }[] = [
  { path: "/", priority: 1, changeFrequency: "weekly" },
  { path: "/start", priority: 0.9, changeFrequency: "monthly" },
  { path: "/invest", priority: 0.9, changeFrequency: "weekly" },
  { path: "/markets", priority: 0.8, changeFrequency: "daily" },
  { path: "/research", priority: 0.7, changeFrequency: "weekly" },
  { path: "/themes", priority: 0.6, changeFrequency: "weekly" },
  { path: "/gifts", priority: 0.5, changeFrequency: "monthly" },
  { path: "/borrow", priority: 0.5, changeFrequency: "monthly" },
  { path: "/guide/index.html", priority: 0.7, changeFrequency: "monthly" },
  { path: "/xp", priority: 0.5, changeFrequency: "monthly" },
  { path: "/agents", priority: 0.6, changeFrequency: "monthly" },
  { path: "/llms.txt", priority: 0.3, changeFrequency: "monthly" },
];

export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.map((p) => ({ url: `${BRAND.url}${p.path === "/" ? "" : p.path}`, changeFrequency: p.changeFrequency, priority: p.priority }));
}
