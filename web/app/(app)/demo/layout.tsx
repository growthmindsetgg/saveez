import type { Metadata } from "next";
import type { ReactNode } from "react";

/** Gives /demo its own page title (WCAG 2.4.2). The page exports no metadata (most are client components), so it lives here. */
export const metadata: Metadata = { title: "Local fork tools", robots: { index: false } };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
