import type { Metadata } from "next";
import type { ReactNode } from "react";

/** Gives /pay its own page title (WCAG 2.4.2). The page exports no metadata (most are client components), so it lives here. */
export const metadata: Metadata = { title: "Payday" };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
