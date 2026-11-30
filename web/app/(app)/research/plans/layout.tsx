import type { Metadata } from "next";
import type { ReactNode } from "react";

/** Gives /research/plans its own page title (WCAG 2.4.2). The page exports no metadata (most are client components), so it lives here. */
export const metadata: Metadata = { title: "Research plans" };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
