import { BRAND } from "./brand.ts";
import { CASH, IS_TESTNET, MONEY_WORDS, NETWORK_NAME } from "./network.ts";

/**
 * The questions and answers on the home page (components/landing/sections.tsx Faq). One list, so the
 * visible FAQ and its FAQPage structured data (components/agent/json-ld.tsx FaqJsonLd) always say the
 * same thing, including the network-dependent "Is this real money?" answer.
 */
export type LandingFaq = { q: string; a: string; href: string };

export function landingFaqs(recurringFee: string): LandingFaq[] {
  return [
    {
      q: "What is a SIP?",
      a: "A systematic investment plan: you buy a fixed amount on a fixed schedule, rain or shine. Your fixed amount buys more when prices are low and less when they are high.",
      href: "/docs#what",
    },
    {
      q: "Do I need a lot of money to start?",
      a: "No. Pick an amount you are comfortable with. Small and steady is the whole idea.",
      href: "/docs#individuals",
    },
    {
      q: "Who holds my money?",
      a: "You do. Each person gets their own vault, and no one can withdraw from it but you. Buys and sales you switch on can run on schedule within your limits.",
      href: "/docs#vault",
    },
    {
      q: "What does it cost?",
      a: `One-time buys are free. Recurring buys cost ${recurringFee} each. Every fee is fixed in the contracts and capped at 0.2%.`,
      href: "/docs#security",
    },
    {
      q: "Is this real money?",
      a: IS_TESTNET
        ? `Not yet. SaveEZ runs on ${NETWORK_NAME} for now, with ${MONEY_WORDS}. You can get test ${CASH.symbol} from a faucet and try everything.`
        : `Yes. SaveEZ runs on ${NETWORK_NAME} and every buy uses real money.`,
      href: "/docs#notices",
    },
    {
      q: "What is a tokenized stock?",
      a: "A token on Robinhood Chain that tracks the price of a real share or ETF, issued by Robinhood Assets (Jersey) Limited. It is not available to US persons or in restricted countries, and carries no voting rights.",
      href: "/docs#notices",
    },
    {
      q: "What do I pay with?",
      a: `${CASH.symbol} (${CASH.name}), a dollar stablecoin on Robinhood Chain. Your wallet also needs a little ETH there for network fees.`,
      href: "/docs#individuals",
    },
    {
      q: "Can I stop or change a plan?",
      a: "Yes, at any time. What you already bought stays in your vault. You can also sell whenever you like.",
      href: "/docs#individuals",
    },
    {
      q: "What else is in the app?",
      a: `Gift boxes of stocks for friends, interest on idle ${CASH.symbol} in your vault, a weekly research report, and streaks and badges that mostly reward regular habits.`,
      href: "/docs#how-it-works",
    },
    {
      q: "Can an AI agent use it?",
      a: "Yes. An agent can check prices and prepare a buy, but it only ever gets an unsigned transaction back. It never holds keys or signs. You approve every step in your own wallet.",
      href: "/agents",
    },
  ];
}

/** The FAQPage structured data for the home page (schema.org): exactly the questions and answers shown there. */
export function faqPageData(recurringFee: string) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "@id": `${BRAND.url}/#faq`,
    url: `${BRAND.url}/`,
    mainEntity: landingFaqs(recurringFee).map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
  };
}
