import type { ReactNode } from "react";
import Link from "next/link";
import { LearnMore } from "@/components/learn-more";
import { buttonClass, cx } from "@/components/styles";
import { Badge } from "@/components/ui";
import { BORROW_CANDIDATES } from "@/lib/contracts";
import { CASH, IS_TESTNET, MARKETS_BUY_ENABLED, MONEY_WORDS, NETWORK_NAME } from "@/lib/network";

/*
  Everything below the hero is Flat (docs/DESIGN.md): hairlines, no hard shadows, no stickers.
  The only motion is one scroll reveal on each section heading, never on a number.
*/

/* ------------------------------------------------------------------------------------------------
   Shared bits
------------------------------------------------------------------------------------------------ */

export function SectionHead({ id, title, lead, className = "" }: { id: string; title: ReactNode; lead?: ReactNode; className?: string }) {
  return (
    <div className={cx("max-w-[720px]", className)}>
      <h2 id={id} className="fx-reveal scroll-mt-24 font-display text-display-1 text-ink">
        {title}
      </h2>
      {lead && <p className="mt-4 text-subhead font-normal leading-relaxed text-ink-soft">{lead}</p>}
    </div>
  );
}

function Wrap({ id, anchor, children, className = "" }: { id: string; anchor?: string; children: ReactNode; className?: string }) {
  return (
    <section id={anchor} aria-labelledby={id} className={cx("scroll-mt-20 px-4 py-16 sm:px-7 sm:py-24", className)}>
      <div className="mx-auto max-w-[1180px]">{children}</div>
    </section>
  );
}

/** A two-column list of facts with hairline rows: term on the left, explanation on the right. */
function Facts({ items }: { items: { term: string; text: ReactNode }[] }) {
  return (
    <dl className="border-b border-line">
      {items.map((f) => (
        <div key={f.term} className="grid gap-1 border-t border-line py-5 sm:grid-cols-[minmax(0,0.42fr)_minmax(0,1fr)] sm:gap-6">
          <dt className="text-subhead font-semibold text-ink">{f.term}</dt>
          <dd className="text-body leading-relaxed text-muted">{f.text}</dd>
        </div>
      ))}
    </dl>
  );
}

/** "NVDA, SPY, SPCX, GOOGL and AAPL": the assets with a usable Morpho market. */
const BORROW_SYMBOLS = (() => {
  const s = BORROW_CANDIDATES.map((a) => a.symbol);
  return s.length > 1 ? `${s.slice(0, -1).join(", ")} and ${s[s.length - 1]}` : (s[0] ?? "");
})();

/* ------------------------------------------------------------------------------------------------
   How it works
------------------------------------------------------------------------------------------------ */

const STEPS = [
  { title: "Pick what to buy", text: "Robinhood stock and ETF tokens like NVDA, SPY or AAPL. One, or a mix." },
  { title: "Set a schedule", text: "Choose an amount, how often and how many buys. The plan ends by itself." },
  { title: "It runs on its own", text: "Each buy lands in your vault. Change or stop the plan whenever you like." },
];

export function HowItWorks() {
  return (
    <Wrap id="how-title" anchor="how">
      <SectionHead id="how-title" title="How it works" lead="Three steps, then it takes care of itself." />
      <ol className="mt-10 grid divide-y divide-line rounded-lg border border-line bg-surface md:grid-cols-3 md:divide-x md:divide-y-0">
        {STEPS.map((s, i) => (
          <li key={s.title} className="p-5 sm:p-6">
            <span className="text-caption font-medium text-muted">Step {i + 1}</span>
            <h3 className="mt-2 text-heading font-semibold text-ink">{s.title}</h3>
            <p className="mt-1 text-body leading-relaxed text-muted">{s.text}</p>
          </li>
        ))}
      </ol>
      <p className="mt-6 text-small text-muted">
        <LearnMore href="/docs#how-it-works">Read the details in the docs</LearnMore>
      </p>
    </Wrap>
  );
}

/* ------------------------------------------------------------------------------------------------
   Fair prices (LD-1: recurring buys use one fixed pool per asset; only one-time Markets buys route)
------------------------------------------------------------------------------------------------ */

export function FairPrices() {
  const items = [
    {
      term: "Recurring buys",
      text: "Go through one deep Uniswap pool for each asset, chosen when SaveEZ was deployed. A buy is refused if its price is off from the Chainlink price, or if that price is stale or paused.",
    },
    {
      term: "One-time buys on Markets",
      text: MARKETS_BUY_ENABLED
        ? "Compare venues on Robinhood Chain and take the best checked route. You see the quote before you confirm."
        : "Will compare venues on Robinhood Chain for the best checked route. Buying on Markets is not switched on yet; for now Markets shows prices only.",
    },
    {
      term: "Your limit",
      text: "Every plan has a max price drop. If the price you would get is worse than that, the buy does not happen and your money stays put.",
    },
  ];
  return (
    <Wrap id="price-title" className="border-t border-line">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
        <div>
          <SectionHead
            id="price-title"
            title="Fair prices, checked every buy"
            lead="Every buy is checked against the Chainlink price before it goes through. A bad fill is refused, not filled."
          />
          {IS_TESTNET && (
            <p className="mt-5 text-small text-muted">
              On {NETWORK_NAME} the prices come from test feeds and a test exchange, with {MONEY_WORDS}. The checks are the same.
            </p>
          )}
        </div>
        <Facts items={items} />
      </div>
    </Wrap>
  );
}

/* ------------------------------------------------------------------------------------------------
   Your vault (safety)
------------------------------------------------------------------------------------------------ */

export function VaultSection({ recurringFee }: { recurringFee: string }) {
  const items = [
    { term: "One vault per person", text: "Your money is never pooled with anyone else's. Each person gets their own vault." },
    { term: "Only you can move funds", text: "No admin or owner function can take money out of your vault. Not even ours." },
    {
      term: "Small fees, fixed for good",
      text: `Recurring buys cost ${recurringFee}. One-time buys are free. Fees are set when the contracts are deployed, capped at 0.2% in the code and can never be raised. Never taken from salary.`,
    },
    {
      term: "Borrow instead of selling",
      text: (
        <>
          Optional. {BORROW_SYMBOLS ? `${BORROW_SYMBOLS} can back a ${CASH.symbol} loan` : `Some assets can back a ${CASH.symbol} loan`} on an existing Morpho market,
          not a pool of ours. Repay when you like. If prices fall far, part of the collateral can be sold to repay the loan.{" "}
          <LearnMore href="/docs#borrowing">How borrowing works</LearnMore>
        </>
      ),
    },
    {
      term: "Open source",
      text: (
        <>
          The smart contracts are open source. <LearnMore href="/docs#security">Security notes and risks</LearnMore>
        </>
      ),
    },
  ];
  return (
    <Wrap id="trust-title" anchor="safety" className="border-t border-line bg-surface">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
        <div>
          <SectionHead id="trust-title" title="Your vault, only you control" lead="Built so that SaveEZ can't move your money. Here is how." />
          <div className="mt-6 space-y-2 text-small text-muted">
            <p>Not investment advice. Prices can fall and you can lose money.</p>
            <p>SaveEZ is independent and is not affiliated with, endorsed by or sponsored by Robinhood.</p>
            <p>Not available to US persons or in restricted countries.</p>
          </div>
        </div>
        <Facts items={items} />
      </div>
    </Wrap>
  );
}

/* ------------------------------------------------------------------------------------------------
   For businesses: payday split
------------------------------------------------------------------------------------------------ */

const PAYDAY_POINTS = ["Add people by their SaveEZ ID", "Each person picks their own share, from 0%", "No fee is ever taken from salary"];

export function BusinessSection() {
  return (
    <Wrap id="payday-title" anchor="business" className="border-t border-line">
      <div className="grid gap-10 lg:grid-cols-2 lg:items-center">
        <div>
          <SectionHead
            id="payday-title"
            title="Payday, meet invest day"
            lead={`Run a business? Fund a ${CASH.symbol} treasury and pay your team once or on a schedule. Each person can send a share of every payday into their own vault before they claim the rest.`}
          />
          <ul className="mt-6 space-y-2">
            {PAYDAY_POINTS.map((t) => (
              <li key={t} className="flex gap-3 text-body text-ink-soft">
                <svg viewBox="0 0 24 24" className="mt-0.5 h-5 w-5 shrink-0 text-ink" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="square" aria-hidden>
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
                {t}
              </li>
            ))}
          </ul>
        </div>

        <figure className="rounded-lg border border-line bg-surface p-4 sm:p-6" aria-label="Sample payday split">
          <div className="flex items-center justify-between gap-2">
            <span className="text-small font-medium text-muted">Friday payday</span>
            <Badge tone="warn">Sample</Badge>
          </div>
          <div className="figure mt-2 text-display-2 text-ink">$3,000.00</div>
          <div className="mt-6 flex h-3 overflow-hidden rounded-xs bg-sunken" role="img" aria-label="85% to the wallet, 15% into the vault">
            <div className="w-[85%] bg-split-4" />
            <div className="w-[15%] bg-split-2" />
          </div>
          <dl className="mt-5 grid grid-cols-2 gap-4">
            <div>
              <dt className="flex items-center gap-1.5 text-caption font-medium text-muted">
                <i aria-hidden className="h-2.5 w-2.5 rounded-xs bg-split-4" />
                Claimed to wallet, 85%
              </dt>
              <dd className="figure mt-1 text-title text-ink">$2,550.00</dd>
            </div>
            <div>
              <dt className="flex items-center gap-1.5 text-caption font-medium text-muted">
                <i aria-hidden className="h-2.5 w-2.5 rounded-xs bg-split-2" />
                Into the vault, 15%
              </dt>
              <dd className="figure mt-1 text-title text-ink">$450.00</dd>
            </div>
          </dl>
          <p className="mt-4 text-caption text-muted">Once, or every payday. Off until the person turns it on, and they can change it at any time.</p>
        </figure>
      </div>
    </Wrap>
  );
}

/* ------------------------------------------------------------------------------------------------
   FAQ
------------------------------------------------------------------------------------------------ */

export function Faq({ recurringFee }: { recurringFee: string }) {
  const faqs: { q: string; a: string; href: string }[] = [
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
      a: "You do. Each person gets their own vault, and only your wallet can move funds out of it.",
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
      a: `Gift boxes of stocks for friends, interest on idle ${CASH.symbol} in your vault, a weekly research report, and streaks and badges that reward regular buys, never amounts.`,
      href: "/docs#how-it-works",
    },
    {
      q: "Can an AI agent use it?",
      a: "Yes. An agent can check prices and prepare a buy, but it only ever gets an unsigned transaction back. It never holds keys or signs. You approve every step in your own wallet.",
      href: "/agents",
    },
  ];
  return (
    <Wrap id="faq-title" anchor="faq" className="border-t border-line">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)]">
        <SectionHead id="faq-title" title="Questions" lead="Short answers. The docs have the long ones." />
        <div className="faq border-b border-line">
          {faqs.map((f) => (
            <details key={f.q} className="group border-t border-line">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-4 text-subhead font-semibold text-ink">
                {f.q}
                <svg
                  aria-hidden
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="square"
                  className="shrink-0 text-ink transition-transform duration-150 ease-[var(--ease-out)] group-open:rotate-45 motion-reduce:transition-none"
                >
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </summary>
              <div className="pb-5 text-body leading-relaxed text-muted">
                {f.a} <LearnMore href={f.href}>{f.href === "/agents" ? "Connect your agent" : "More in the docs"}</LearnMore>
              </div>
            </details>
          ))}
        </div>
      </div>
    </Wrap>
  );
}

/* ------------------------------------------------------------------------------------------------
   Closing call to action
------------------------------------------------------------------------------------------------ */

export function ClosingCta() {
  return (
    <section aria-labelledby="cta-title" className="px-4 pb-16 sm:px-7 sm:pb-24">
      <div className="mx-auto flex max-w-[1180px] flex-wrap items-center justify-between gap-6 rounded-lg border border-line bg-surface p-6 sm:p-10">
        <div className="max-w-[560px]">
          <h2 id="cta-title" className="font-display text-display-2 text-ink">
            Set it once. It runs on its own.
          </h2>
          <p className="mt-3 text-body text-muted">Connect a wallet, pick an amount and a schedule. Your first buy could be this week.</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Link href="/start" className={buttonClass("primary", "lg")}>
            Start investing
          </Link>
          <Link href="/markets" className={buttonClass("secondary", "lg")}>
            See markets
          </Link>
        </div>
      </div>
    </section>
  );
}
