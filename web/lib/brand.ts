/**
 * The product name and the lines that go with it, in one place.
 */
export const BRAND = {
  name: "SaveEZ",
  tagline: "Robinhood stock SIPs, made ez",
  description:
    "Set a recurring buy of Robinhood stock and ETF tokens on Robinhood Chain. Recurring buys are checked against the Chainlink price and land in your own vault, which no admin function can empty.",
  /** Required wherever the Robinhood name is used to describe what SaveEZ offers. */
  disclaimer: "SaveEZ is independent and is not affiliated with, endorsed by or sponsored by Robinhood.",
  /** Public site address. Set NEXT_PUBLIC_SITE_URL in production; this fallback is a placeholder. */
  url: (
    process.env.NEXT_PUBLIC_SITE_URL ||
    // On Vercel, the project's production domain (system variable, exposed to the browser by default).
    (process.env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL}` : "") ||
    "https://saveez.app"
  ).replace(/\/$/, ""),
} as const;
