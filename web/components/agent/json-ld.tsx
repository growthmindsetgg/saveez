import { BRAND } from "@/lib/brand";
import { SIP_FEE_BPS, feeLabel } from "@/lib/contracts";
import { CASH, NETWORK_NAME } from "@/lib/network";

/**
 * Structured data (schema.org JSON-LD) for search engines and agents: who SaveEZ is, the site, the
 * app and the recurring-buy product. Only true, checkable facts: no ratings, reviews or prices made up.
 */
export function JsonLd() {
  const org = { "@type": "Organization", "@id": `${BRAND.url}/#org`, name: BRAND.name, url: BRAND.url, logo: `${BRAND.url}/icon.svg` };
  const data = {
    "@context": "https://schema.org",
    "@graph": [
      org,
      {
        "@type": "WebSite",
        "@id": `${BRAND.url}/#website`,
        name: BRAND.name,
        url: BRAND.url,
        description: BRAND.description,
        publisher: { "@id": org["@id"] },
        potentialAction: { "@type": "SearchAction", target: `${BRAND.url}/.well-known/search?q={search_term_string}`, "query-input": "required name=search_term_string" },
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${BRAND.url}/#app`,
        name: BRAND.name,
        url: BRAND.url,
        applicationCategory: "FinanceApplication",
        operatingSystem: "Web",
        description: `${BRAND.tagline}. ${BRAND.description} ${BRAND.disclaimer}`,
        publisher: { "@id": org["@id"] },
      },
      {
        "@type": "FinancialProduct",
        "@id": `${BRAND.url}/#sip`,
        name: `${BRAND.name} recurring buy (SIP)`,
        description: `Recurring buys of Robinhood stock and ETF tokens on ${NETWORK_NAME}, paid in ${CASH.symbol}, into a vault only you control.`,
        url: `${BRAND.url}/invest`,
        provider: { "@id": org["@id"] },
        feesAndCommissionsSpecification: `${feeLabel(SIP_FEE_BPS)} of each recurring buy. One-time buys have no SaveEZ fee. Fees are fixed in the contracts and capped at 0.2%.`,
      },
    ],
  };
  // "<" is escaped so the JSON can never close the script tag.
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}
