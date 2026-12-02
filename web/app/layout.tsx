import type { Metadata, Viewport } from "next";
import { Geist_Mono, Hanken_Grotesk } from "next/font/google";
import "./globals.css";
import { JsonLd } from "@/components/agent/json-ld";
import { WebMcp } from "@/components/agent/webmcp";
import { Providers } from "@/components/providers";
import { THEME_BOOT } from "@/lib/theme-boot";
import { BRAND } from "@/lib/brand";

// One family for the UI, headings and figures (DIRECTION-V3 4.1). Variable weight; tabular figures via tnum.
const sans = Hanken_Grotesk({ variable: "--font-hanken", subsets: ["latin"] });
// Addresses and IDs only.
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

const DESCRIPTION = `${BRAND.name}. ${BRAND.tagline}. ${BRAND.description}`;

export const metadata: Metadata = {
  metadataBase: new URL(BRAND.url),
  title: { default: `${BRAND.name} | ${BRAND.tagline}`, template: `%s | ${BRAND.name}` },
  description: DESCRIPTION,
  applicationName: BRAND.name,
  // "./" resolves against each page's own path, so every page is its own canonical.
  alternates: { canonical: "./" },
  openGraph: {
    type: "website",
    siteName: BRAND.name,
    title: `${BRAND.name} | ${BRAND.tagline}`,
    description: DESCRIPTION,
    url: "./",
    locale: "en_US",
  },
  twitter: { card: "summary_large_image", title: `${BRAND.name} | ${BRAND.tagline}`, description: DESCRIPTION },
  // Search for Agents discovery (docs/AGENTS-API.md).
  other: {
    "agent:instructions": `Use the ${BRAND.name} MCP server (/mcp) or REST API (/api/agent). Transactions are returned unsigned; the wallet owner signs.`,
    "agent:endpoint": `${BRAND.url}/.well-known/search?q={query}`,
    "agent:method": "GET",
    "agent:documentation": `${BRAND.url}/llms.txt`,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f6f3" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0c0a" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${sans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        {/* A saved Light or Dark choice, applied before the first paint (components/theme.tsx). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body className="min-h-full">
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        <Providers>{children}</Providers>
        {/* Agent discovery: React places these links in <head>. */}
        <link rel="api-catalog" href="/.well-known/api-catalog" />
        <link rel="ai-catalog" href="/.well-known/ai-catalog.json" />
        <JsonLd />
        <WebMcp />
      </body>
    </html>
  );
}
