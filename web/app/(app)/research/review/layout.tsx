import type { Metadata } from "next";
import type { ReactNode } from "react";

/** Gives /research/review its own page title (WCAG 2.4.2). The page exports no metadata (most are client components), so it lives here. */
export const metadata: Metadata = { title: "Research review" };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
