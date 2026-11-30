import type { Metadata } from "next";
import type { ReactNode } from "react";

/** The same clean-up the page applies to the ticker: decoded, letters, digits and dots only, 12 characters at most. */
function cleanTicker(raw: string) {
  let s = raw;
  try {
    s = decodeURIComponent(raw);
  } catch {
    // keep the raw value
  }
  return s.replace(/[^A-Za-z0-9.]/g, "").slice(0, 12).toUpperCase();
}

/** Each ticker page gets its own title, for example "AAPL | SaveEZ" (WCAG 2.4.2). */
export async function generateMetadata({ params }: { params: Promise<{ ticker: string }> }): Promise<Metadata> {
  const ticker = cleanTicker((await params).ticker);
  return { title: ticker || "Market" };
}

export default function TickerLayout({ children }: { children: ReactNode }) {
  return children;
}
