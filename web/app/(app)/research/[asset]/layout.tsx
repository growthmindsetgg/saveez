import type { Metadata } from "next";
import type { ReactNode } from "react";
import { UNIVERSE } from "@/lib/research/universe";

/** The same lookup the page uses: the SaveEZ symbol (AAPL) or the plain ticker, any case. */
function assetName(raw: string) {
  let s = raw;
  try {
    s = decodeURIComponent(raw);
  } catch {
    // keep the raw value
  }
  const p = s.slice(0, 40).toLowerCase();
  return UNIVERSE.find((a) => a.assetId.toLowerCase() === p || a.underlying.toLowerCase() === p)?.name;
}

/** Each research page gets its own title, for example "Apple research | SaveEZ" (WCAG 2.4.2). */
export async function generateMetadata({ params }: { params: Promise<{ asset: string }> }): Promise<Metadata> {
  const name = assetName((await params).asset);
  return { title: name ? `${name} research` : "Research not available" };
}

export default function AssetResearchLayout({ children }: { children: ReactNode }) {
  return children;
}
