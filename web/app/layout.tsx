import type { Metadata, Viewport } from "next";
import { Archivo, Dela_Gothic_One, Geist_Mono, Public_Sans } from "next/font/google";
import "./globals.css";
import { JsonLd } from "@/components/agent/json-ld";
import { WebMcp } from "@/components/agent/webmcp";
import { Providers } from "@/components/providers";
import { BRAND } from "@/lib/brand";

const sans = Public_Sans({ variable: "--font-public", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
const display = Dela_Gothic_One({ variable: "--font-dela", subsets: ["latin"], weight: "400" });
// Heading face (--font-display in globals.css). Variable font with the width axis, used at wdth 115.
const archivo = Archivo({ variable: "--font-archivo", subsets: ["latin"], axes: ["wdth"] });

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
    { media: "(prefers-color-scheme: light)", color: "#f6f7f1" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0f2e" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${sans.variable} ${geistMono.variable} ${display.variable} ${archivo.variable} h-full antialiased`}
    >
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
