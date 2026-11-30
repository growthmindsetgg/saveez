import type { Metadata } from "next";
import type { ReactNode } from "react";

/** Gives /research/portfolio its own page title (WCAG 2.4.2). The page exports no metadata (most are client components), so it lives here. */
export const metadata: Metadata = { title: "Portfolio check" };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
