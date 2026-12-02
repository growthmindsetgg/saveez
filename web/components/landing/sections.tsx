import type { ReactNode } from "react";
import Link from "next/link";
import { LearnMore } from "@/components/learn-more";
import { buttonClass, cx } from "@/components/styles";
import { DotGrid } from "@/components/charts/dot-grid";
import { AssetIcon, Badge, ReviewPanel } from "@/components/ui";
import { BORROW_CANDIDATES } from "@/lib/contracts";
import { CASH, IS_TESTNET, MARKETS_BUY_ENABLED, MONEY_WORDS, NETWORK_NAME } from "@/lib/network";

/*
  Everything below the hero (DIRECTION-V3 7.2): hairlines and soft depth, real component snippets with
  sample values (always labelled), one ink band to close. The only motion is one scroll reveal on each
  section heading, never on a number.
*/

/* ------------------------------------------------------------------------------------------------
   Shared bits
------------------------------------------------------------------------------------------------ */

export function SectionHead({ id, title, lead, eyebrow, className = "" }: { id: string; title: ReactNode; lead?: ReactNode; eyebrow?: string; className?: string }) {
  return (
    <div className={cx("max-w-[720px]", className)}>
      {/* A sentence-case eyebrow that matches the header link, so a visitor always knows where they are. */}
      {eyebrow && <p className="eyebrow mb-4">{eyebrow}</p>}
      <h2 id={id} className="fx-reveal scroll-mt-24 font-display text-display-1 text-ink">
        {title}
      </h2>
      {lead && <p className="mt-5 max-w-[60ch] text-balance text-subhead font-normal text-muted">{lead}</p>}
    </div>
  );
}

function Wrap({ id, anchor, children, className = "" }: { id: string; anchor?: string; children: ReactNode; className?: string }) {
  return (
    <section id={anchor} aria-labelledby={id} className={cx("scroll-mt-20 px-4 py-20 sm:px-6 sm:py-28 lg:px-8 lg:py-32", className)}>
      <div className="mx-auto max-w-[1200px]">{children}</div>
    </section>
  );
}

/** A two-column list of facts with hairline rows: term on the left, explanation on the right. */
function Facts({ items }: { items: { term: string; text: ReactNode }[] }) {
  return (
    // Side by side only when the list itself is wide enough (a container query, not the viewport), so a
    // term never breaks into a narrow column of short lines.
    <dl className="@container border-b border-line">
      {items.map((f) => (
        <div key={f.term} className="grid gap-1.5 border-t border-line py-5 @[40rem]:grid-cols-[minmax(14rem,0.42fr)_minmax(0,1fr)] @[40rem]:gap-8">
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

/** Small, static pictures of the real controls, on a sunken panel. Decorative: the step text says it all. */
function PickSnippet() {
  return (
    <div className="flex flex-wrap gap-2">
      {[
        { icon: "SPY", name: "SPY", on: true },
        { icon: "NVDA", name: "NVDA", on: false },
        { icon: "AAPL", name: "AAPL", on: false },
      ].map((a) => (
        <span
          key={a.icon}
          className={cx(
            "inline-flex h-8 items-center gap-1.5 rounded-full border pl-1 pr-3 text-small font-medium",
            a.on ? "border-transparent bg-primary text-on-primary" : "border-line-strong bg-surface text-ink",
          )}
        >
          <AssetIcon icon={a.icon} size={24} />
          {a.name}
        </span>
      ))}
    </div>
  );
}

function ScheduleSnippet() {
  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-3 rounded-md bg-sunken p-0.5 text-small font-medium">
        <span className="grid h-8 place-items-center text-muted">Daily</span>
        <span className="grid h-8 place-items-center rounded-sm bg-thumb text-ink shadow-thumb">Weekly</span>
        <span className="grid h-8 place-items-center text-muted">Monthly</span>
      </div>
      <div className="flex h-10 items-center rounded-md border border-line-strong bg-surface px-3 text-[14px]">
        <span className="font-medium tabular-nums text-ink">50</span>
        <span className="ml-auto text-small text-muted">USDG per buy</span>
      </div>
    </div>
  );
}

function PlanSnippet() {
  return (
    <div>
      <DotGrid done={12} left={40} />
      <p className="mt-3 text-caption text-muted tabular-nums">12 of 52 buys, next Fri 9:00</p>
    </div>
  );
}

const STEPS = [
  { title: "Pick what to buy", text: "Robinhood stock and ETF tokens like NVDA, SPY or AAPL. One, or a mix.", art: <PickSnippet /> },
  { title: "Set a schedule", text: "Choose an amount, how often and how many buys. The plan ends by itself.", art: <ScheduleSnippet /> },
  { title: "It runs on its own", text: "Each buy lands in your vault. Change or stop the plan whenever you like.", art: <PlanSnippet /> },
];

/** Four plain facts under the hero. */
const PROOF: { text: string; d: string }[] = [
  { text: "Recurring buys checked against Chainlink", d: "M12 3.5 19.5 6.5v5.5c0 4.5-3.5 7.5-7.5 8.5-4-1-7.5-4-7.5-8.5V6.5zM9 12l2 2 4-4" },
  { text: "One deep Uniswap pool per asset", d: "M4 7c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3Zm0 0v10c0 1.7 3.6 3 8 3s8-1.3 8-3V7M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" },
  { text: "Your own vault contract", d: "M5 10.5h14V20H5zM8 10.5V7a4 4 0 0 1 8 0v3.5M12 14v2.5" },
  { text: "Borrow on Morpho, no repayment date", d: "M3 9.5 12 4.5l9 5M5.5 11v6M10 11v6M14 11v6M18.5 11v6M3.5 20h17" },
];

export function ProofStrip() {
  return (
    <section aria-label="How SaveEZ keeps buys safe" className="px-4 sm:px-6 lg:px-8">
      <ul className="mx-auto grid max-w-[1200px] grid-cols-1 gap-x-6 gap-y-3 border-y border-line py-6 sm:grid-cols-2 lg:grid-cols-4">
        {PROOF.map((f) => (
          <li key={f.text} className="flex items-center gap-2.5 text-small text-muted">
            <svg aria-hidden viewBox="0 0 24 24" width="16" height="16" className="shrink-0 text-icon-quiet" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <path d={f.d} />
            </svg>
            {f.text}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function HowItWorks() {
  return (
    <Wrap id="how-title" anchor="how">
      <SectionHead id="how-title" eyebrow="Getting started" title="How it works" lead="Three steps, then it takes care of itself." />
      <ol className="mt-10 grid gap-8 md:grid-cols-3 md:gap-6">
        {STEPS.map((s, i) => (
          <li key={s.title} className="min-w-0">
            <div aria-hidden className="flex h-36 items-center overflow-hidden rounded-lg bg-sunken p-5">
              <div className="w-full">{s.art}</div>
            </div>
            <span className="mt-5 block text-caption font-medium text-muted">Step {i + 1}</span>
            <h3 className="mt-1 text-heading font-semibold text-ink">{s.title}</h3>
            <p className="mt-1 text-body text-muted">{s.text}</p>
          </li>
        ))}
      </ol>
      <p className="mt-8 text-small text-muted">
        <LearnMore href="/docs#how-it-works">Read the details in the docs</LearnMore>
      </p>
    </Wrap>
  );
}

/* ------------------------------------------------------------------------------------------------
   Fair prices (LD-1: recurring buys use one fixed pool per asset; only one-time Markets buys route)
------------------------------------------------------------------------------------------------ */

export function FairPrices({ recurringFee }: { recurringFee: string }) {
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
    <Wrap id="price-title" className="seam">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-16">
        <div>
          <SectionHead
            id="price-title"
            eyebrow="Prices"
            title="Fair prices, checked on recurring buys"
            lead="Recurring buys, sales and gift openings are checked against the Chainlink price before they go through. A bad fill is refused, not filled. A one-time buy uses the minimum price shown in the app, set from the quote."
          />
          {IS_TESTNET && (
            <p className="mt-5 text-small text-muted">
              On {NETWORK_NAME} the prices come from test feeds and a test exchange, with {MONEY_WORDS}. The checks are the same.
            </p>
          )}
          <div className="mt-8">
            <Facts items={items} />
          </div>
        </div>
        <figure aria-label="Sample review of a recurring buy" data-variant="block" className="surface-card m-0 self-start rounded-xl p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-subhead font-semibold text-ink">
              <AssetIcon icon="SPY" size={24} />
              Review your buy
            </span>
            <Badge tone="warn" dot>
              Sample data
            </Badge>
          </div>
          <ReviewPanel
            className="mt-4"
            items={[
              { label: "You pay", value: `$50.00 ${CASH.symbol}`, emphasis: true },
              { label: "Chainlink price", value: "$512.40 per SPY", hint: "Updated 4 minutes ago" },
              { label: "You get at least", value: "0.0966 SPY", hint: "Refused if the price is worse" },
              { label: "Max price drop", value: "1.00%" },
              { label: "Fee", value: "$0.08", hint: `${recurringFee} of each recurring buy` },
            ]}
            note="The minimum is worked out on chain from the oracle price, the pool fee and your limit."
          />
          <div aria-hidden className="face-primary mt-4 flex h-12 items-center justify-center rounded-md text-[15px] font-medium">
            Start the plan
          </div>
        </figure>
      </div>
    </Wrap>
  );
}

/* ------------------------------------------------------------------------------------------------
   Your vault (safety)
------------------------------------------------------------------------------------------------ */

/** Wallet, your vault, SaveEZ contracts: who can move what. 1px lines, 12px labels, tokens only. */
function VaultDiagram() {
  const box = "flex h-12 items-center justify-center rounded-md border px-3 text-small font-medium";
  return (
    <figure className="m-0 mt-8 max-w-[440px]" aria-label="Your wallet controls your vault. SaveEZ contracts can only send buys into it.">
      <div aria-hidden className="grid grid-cols-[minmax(0,1fr)_56px_minmax(0,1fr)] items-center">
        <span className={cx(box, "border-line-strong bg-surface text-ink")}>Your wallet</span>
        <span className="relative h-px bg-ink-soft">
          <span className="absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap text-caption text-muted">controls</span>
          <span className="absolute -right-px -top-[3px] h-[7px] w-[7px] rotate-45 border-r border-t border-ink-soft" />
        </span>
        <span className={cx(box, "border-transparent bg-primary text-on-primary")}>Your vault</span>
      </div>
      <div aria-hidden className="grid grid-cols-[minmax(0,1fr)_56px_minmax(0,1fr)]">
        <span />
        <span />
        <span className="relative mx-auto h-10 w-px bg-ink-soft">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 whitespace-nowrap text-caption text-muted">buys in only</span>
          <span className="absolute -left-[3px] -top-px h-[7px] w-[7px] -rotate-45 border-r border-t border-ink-soft" />
        </span>
      </div>
      <div aria-hidden className="grid grid-cols-[minmax(0,1fr)_56px_minmax(0,1fr)]">
        <span />
        <span />
        <span className={cx(box, "border-dashed border-line-strong text-muted")}>SaveEZ contracts</span>
      </div>
    </figure>
  );
}

export function VaultSection({ recurringFee }: { recurringFee: string }) {
  const items = [
    { term: "One vault per person", text: "Your stock and cash in your vault are never mixed with anyone else's. Each person gets their own vault." },
    { term: "No admin can take your money", text: "No admin or owner function can take money out of your vault. Not even ours. Buys and sales you switch on can run on schedule without a new signature, and only within the limits you set." },
    {
      term: "Small fees, fixed for good",
      text: `Recurring buys cost ${recurringFee}. One-time buys are free. Fees are set when the contracts are deployed, capped at 0.2% in the code and can never be raised. The fee on a payday plan comes out of the share you choose to invest, never from the rest of your pay.`,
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
      term: "Check it yourself",
      text: (
        <>
          The contract addresses are public, so anyone can look them up on the block explorer. They have not been independently audited yet. <LearnMore href="/docs#security">Security notes and risks</LearnMore>
        </>
      ),
    },
  ];
  return (
    <Wrap id="trust-title" anchor="safety" className="band-surface">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-16">
        <div>
          <SectionHead id="trust-title" eyebrow="Safety" title="No admin function can move your money" lead="Your vault, only you control. Built so that SaveEZ can't move your money. Here is how." />
          <VaultDiagram />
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

const PAYDAY_POINTS = ["Add people by their SaveEZ ID", "Each person picks their own share, from 0%", "No fee on the cash they keep"];

export function BusinessSection() {
  return (
    <Wrap id="payday-title" anchor="business">
      <div className="grid gap-10 lg:grid-cols-2 lg:items-center">
        <div>
          <SectionHead
            id="payday-title"
            eyebrow="For teams"
            title="Pay your team. Let them invest a share of every payday."
            lead={`Run a business? Fund a ${CASH.symbol} treasury and pay your team once or on a schedule. Each person can send a share of every payday into their own vault before they claim the rest.`}
          />
          <ul className="mt-6 space-y-2">
            {PAYDAY_POINTS.map((t) => (
              <li key={t} className="flex gap-3 text-body text-ink-soft">
                <svg viewBox="0 0 24 24" className="mt-0.5 h-5 w-5 shrink-0 text-ink" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
                {t}
              </li>
            ))}
          </ul>
        </div>

        <figure data-variant="block" className="surface-card m-0 rounded-xl p-5 sm:p-6" aria-label="Sample payroll: treasury, coverage and a three-person payday">
          <div className="flex items-center justify-between gap-2">
            <span className="text-small font-medium text-muted">Treasury</span>
            <Badge tone="warn" dot>
              Sample data
            </Badge>
          </div>
          <div className="figure mt-1 text-display-2 text-ink">$9,000.00</div>
          <div className="mt-4 flex items-center gap-3">
            <span aria-hidden className="flex gap-0.5">
              {Array.from({ length: 12 }, (_, i) => (
                <i key={i} className={cx("h-5 w-1 rounded-[1px]", i < 3 ? "bg-data-1" : "bg-data-empty")} />
              ))}
            </span>
            <span className="text-caption text-muted">Covers 3 paydays</span>
          </div>
          <div className="mt-5 border-t border-line pt-3">
            <div className="flex items-center justify-between text-caption font-medium text-muted">
              <span>Friday payday, 3 people</span>
              <span>Into the vault</span>
            </div>
            <ul className="mt-1">
              {[
                { who: "Asha", pay: "$1,200.00", share: "15%" },
                { who: "Marco", pay: "$1,000.00", share: "10%" },
                { who: "Lin", pay: "$800.00", share: "0%" },
              ].map((r) => (
                <li key={r.who} className="flex h-11 items-center gap-3 border-b border-line-soft text-small last:border-0">
                  <span aria-hidden className="grid h-7 w-7 place-items-center rounded-full bg-sunken text-caption font-semibold text-ink-soft">
                    {r.who.slice(0, 1)}
                  </span>
                  <span className="flex-1 font-medium text-ink">{r.who}</span>
                  <span className="figure text-ink">{r.pay}</span>
                  <span className="w-10 text-right tabular-nums text-muted">{r.share}</span>
                </li>
              ))}
            </ul>
          </div>
          <p className="mt-3 text-caption text-muted">Once, or every payday. Off until the person turns it on, and they can change it at any time.</p>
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
  return (
    <Wrap id="faq-title" anchor="faq" className="seam">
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
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  className="shrink-0 text-icon-quiet transition-transform duration-150 ease-[var(--ease-out)] group-open:rotate-45 motion-reduce:transition-none"
                >
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </summary>
              <div className="max-w-[64ch] pb-5 text-body text-muted">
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
    <section aria-labelledby="cta-title" className="px-4 pb-16 sm:px-6 sm:pb-24 lg:px-8">
      {/* Static lacquer only (no motion): the vault material, a catch light, and the inverted primary (.on-ink). */}
      <div className="on-ink finish-catch stage-metal focus-on-ink relative mx-auto max-w-[1200px] overflow-hidden rounded-2xl border border-rail-line px-6 py-12 sm:px-12 sm:py-16">
        <span aria-hidden className="flex gap-2">
          {Array.from({ length: 26 }, (_, i) => (
            <i key={i} className={cx("h-2 w-2 shrink-0 rounded-full", i < 9 ? "bg-brand" : "bg-rail-line")} />
          ))}
        </span>
        <div className="mt-8 flex flex-wrap items-end justify-between gap-8">
          <div className="max-w-[560px]">
            <h2 id="cta-title" className="font-display text-display-1 text-rail-ink">
              Set it once. It runs on its own.
            </h2>
            <p className="mt-3 text-balance text-subhead font-normal text-rail-muted">Connect a wallet, pick an amount and a schedule. Your first buy could be this week.</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link href="/start" className={buttonClass("primary", "lg")}>
              Start investing
            </Link>
            <Link href="/markets" className="press-flat inline-flex min-h-12 items-center justify-center rounded-md px-5 text-[15px] font-medium text-rail-ink hover:bg-rail-hover">
              Browse markets
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
