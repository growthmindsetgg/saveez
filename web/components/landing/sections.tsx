import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import { BadgeGrid, BadgeIcon, LevelChip, XpBar } from "@/components/fx/game-ui";
import { LearnMore } from "@/components/learn-more";
import { buttonClass, cx } from "@/components/styles";
import { Badge, HealthMeter } from "@/components/ui";
import { BORROW_CANDIDATES } from "@/lib/contracts";
import { levelFor, titleFor, xpFor, type GameInput } from "@/lib/game";
import { CASH } from "@/lib/network";
import { Shape } from "./shapes";

const idx = (i: number) => ({ "--i": i }) as CSSProperties;

/* ------------------------------------------------------------------------------------------------
   Shared bits
------------------------------------------------------------------------------------------------ */

export function SectionHead({ id, title, lead, className = "" }: { id: string; title: ReactNode; lead?: ReactNode; className?: string }) {
  return (
    <div className={cx("fx-reveal max-w-[720px]", className)}>
      <h2 id={id} className="scroll-mt-24 font-display text-[length:clamp(32px,5.4vw,56px)] text-ink">
        {title}
      </h2>
      {lead && <p className="mt-4 text-[16px] font-medium leading-relaxed text-ink-soft sm:text-[17px]">{lead}</p>}
    </div>
  );
}

function Wrap({ id, anchor, children, className = "" }: { id: string; anchor?: string; children: ReactNode; className?: string }) {
  return (
    <section id={anchor} aria-labelledby={id} className={cx("relative scroll-mt-20 px-4 py-16 sm:px-7 sm:py-24", className)}>
      <div className="mx-auto max-w-[1180px]">{children}</div>
    </section>
  );
}

function Check({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cx("h-5 w-5 shrink-0", className)} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="square" aria-hidden>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

function Points({ items }: { items: string[] }) {
  return (
    <ul className="mt-6 space-y-3">
      {items.map((t) => (
        <li key={t} className="flex gap-3 text-[15px] font-semibold text-ink-soft">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[8px] border-2 border-outline bg-brand text-on-brand">
            <Check className="h-4 w-4" />
          </span>
          <span className="pt-0.5">{t}</span>
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------------------------------------
   How it works
------------------------------------------------------------------------------------------------ */

const STEPS = [
  { title: "Pick what to buy", text: "Robinhood stock and ETF tokens like NVDA, SPY or AAPL. One, or a mix.", icon: "stack" as const },
  { title: "Set a schedule", text: "Choose an amount and how often: every week or every month.", icon: "spark" as const },
  { title: "It runs on its own", text: "Each buy lands in your vault. Change or stop the plan whenever you like.", icon: "rocket" as const },
];

export function HowItWorks() {
  return (
    <Wrap id="how-title" anchor="how" className="overflow-clip">
      <Shape kind="block" size={70} i={0} r={-10} className="right-[6%] top-12 hidden md:block" />
      <Shape kind="ring" size={58} i={1} r={0} className="left-[3%] bottom-10 hidden lg:block" />
      <Shape kind="bar" size={120} i={2} r={18} tone="cobalt" className="right-[30%] bottom-8 hidden md:block" />
      <SectionHead id="how-title" title="How it works" lead="Three steps, then it takes care of itself." />
      <ol className="relative mt-10 grid gap-5 md:grid-cols-3 md:gap-6">
        {STEPS.map((s, i) => (
          <li
            key={s.title}
            className={cx("fx-reveal rounded-[18px] border-2 border-outline bg-surface p-5 shadow-hard-2 sm:p-6", i === 1 && "md:mt-10", i === 2 && "md:mt-20")}
            style={idx(i)}
          >
            <div className="flex items-center justify-between">
              <span className="font-display text-[56px] leading-none text-ink">{i + 1}</span>
              <span className="grid h-12 w-12 place-items-center rounded-[12px] border-2 border-outline bg-brand text-on-brand shadow-hard-1">
                <BadgeIcon icon={s.icon} size={24} />
              </span>
            </div>
            <h3 className="mt-5 text-[19px] font-extrabold text-ink">{s.title}</h3>
            <p className="mt-1.5 text-[15px] leading-relaxed text-muted">{s.text}</p>
          </li>
        ))}
      </ol>
      <p className="relative mt-8 text-[14px] text-muted">
        <LearnMore href="/docs#how-it-works">Read the details in the docs</LearnMore>
      </p>
    </Wrap>
  );
}

/* ------------------------------------------------------------------------------------------------
   Badges preview
------------------------------------------------------------------------------------------------ */

// Kept under 1,000 XP so the preview reads the same in every locale.
const SAMPLE_GAME: GameInput = { assetsHeld: 2, activePlans: 1, sipRuns: 5, streak: 5, vaultUsd: 240, gifts: 1, borrowed: false, earning: false };

export function BadgesPreview() {
  const lvl = levelFor(xpFor(SAMPLE_GAME));
  return (
    <Wrap id="badges-title" className="border-b-2 border-outline bg-surface">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:items-start">
        <div>
          <SectionHead
            id="badges-title"
            title="Make the habit fun"
            lead="Every buy that runs grows your streak and earns XP. Hit milestones, unlock badges, level up. It rewards showing up, not how much you put in."
          />
          <div className="fx-reveal mt-8 rounded-[18px] border-2 border-outline bg-canvas p-4 shadow-hard-2 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <LevelChip level={lvl.level} title={titleFor(lvl.level)} />
              <Badge tone="warn">Preview, sample data</Badge>
            </div>
            <XpBar className="mt-4" progress={lvl.progress} xp={lvl.xp} ceil={lvl.ceil} />
            <p className="mt-3 text-[13px] text-muted">In the app, XP and badges come only from what is in your vault on chain.</p>
          </div>
        </div>
        <div className="fx-reveal min-w-0">
          <BadgeGrid input={SAMPLE_GAME} />
        </div>
      </div>
    </Wrap>
  );
}

/* ------------------------------------------------------------------------------------------------
   Business payday split
------------------------------------------------------------------------------------------------ */

export function PaydaySplit() {
  return (
    <Wrap id="payday-title" anchor="business">
      <div className="grid gap-10 lg:grid-cols-2 lg:items-center">
        <div>
          <SectionHead
            id="payday-title"
            title="Payday, meet invest day"
            lead={`Run a business? Fund a ${CASH.symbol} treasury and pay your team once or on a schedule. Each person can send a share of every payday into their own vault before they claim the rest.`}
          />
          <Points items={["Add people by their SaveEZ ID", "Each person picks their own share", "No fee is ever taken from salary"]} />
        </div>

        <figure className="fx-reveal relative rounded-[18px] border-2 border-outline bg-surface p-5 shadow-hard-3 sm:p-6" aria-label="Sample payday split">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-bold text-muted">Friday payday</span>
            <Badge tone="warn">Sample</Badge>
          </div>
          <div className="mt-2 font-display text-[40px] leading-none tabular-nums">$3,000.00</div>
          <div className="mt-6 flex h-14 overflow-hidden rounded-[12px] border-2 border-outline" role="img" aria-label="85% to wallet, 15% into the vault">
            <div className="flex w-[85%] items-center bg-surface px-3 text-[13px] font-bold text-ink">To your wallet</div>
            <div className="flex w-[15%] items-center justify-center border-l-2 border-outline bg-brand text-[13px] font-extrabold text-on-brand tabular-nums">15%</div>
          </div>
          <dl className="mt-5 grid grid-cols-2 gap-4">
            <div>
              <dt className="text-[12px] font-semibold text-muted">Claimed to wallet</dt>
              <dd className="mt-1 text-[20px] font-extrabold tabular-nums">$2,550.00</dd>
            </div>
            <div>
              <dt className="text-[12px] font-semibold text-muted">Into the vault</dt>
              <dd className="mt-1 text-[20px] font-extrabold tabular-nums">$450.00</dd>
            </div>
          </dl>
          <p className="mt-4 text-[12.5px] text-muted">Once, or every payday. You can change the share at any time.</p>
        </figure>
      </div>
    </Wrap>
  );
}

/* ------------------------------------------------------------------------------------------------
   Borrow instead of selling
------------------------------------------------------------------------------------------------ */

/** "NVDA, SPY, SPCX, GOOGL and AAPL": the assets with a usable Morpho market. */
const BORROW_SYMBOLS = (() => {
  const s = BORROW_CANDIDATES.map((a) => a.symbol);
  return s.length > 1 ? `${s.slice(0, -1).join(", ")} and ${s[s.length - 1]}` : (s[0] ?? "");
})();

export function BorrowSection() {
  return (
    <Wrap id="borrow-title">
      <div className="grid gap-10 lg:grid-cols-2 lg:items-center">
        <figure className="fx-reveal relative order-2 rounded-[18px] border-2 border-outline bg-surface p-5 shadow-hard-3 sm:p-6 lg:order-1" aria-label="Sample loan">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-bold text-muted">Loan on Morpho</span>
            <Badge tone="warn">Sample</Badge>
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-4">
            <div>
              <dt className="text-[12px] font-semibold text-muted">Locked as collateral</dt>
              <dd className="mt-1 text-[22px] font-extrabold tabular-nums">$2,000.00</dd>
            </div>
            <div>
              <dt className="text-[12px] font-semibold text-muted">Borrowed</dt>
              <dd className="mt-1 text-[22px] font-extrabold tabular-nums">$600.00 {CASH.symbol}</dd>
            </div>
          </dl>
          <div className="mt-6">
            <HealthMeter health={2.4} />
          </div>
          <p className="mt-5 rounded-[12px] border-2 border-outline bg-warn-soft px-3.5 py-2.5 text-[12.5px] font-semibold leading-relaxed text-warn">
            If prices fall far enough, part of your collateral can be sold to repay the loan.
          </p>
        </figure>

        <div className="order-1 lg:order-2">
          <SectionHead
            id="borrow-title"
            title="Need cash? Borrow, don't sell"
            lead={`Lock some of your holdings and borrow ${CASH.symbol} against them. Your plan keeps running, and you keep what you own.`}
          />
          <Points
            items={[
              "Loans come from an existing Morpho market on Robinhood Chain, not a pool of ours",
              ...(BORROW_SYMBOLS ? [`${BORROW_SYMBOLS} can back a loan`] : []),
              "Repay when you like, no fixed schedule",
              "New buys are never locked automatically",
            ]}
          />
          <p className="mt-6 text-[14px]">
            <LearnMore href="/docs#borrowing">How borrowing works</LearnMore>
          </p>
        </div>
      </div>
    </Wrap>
  );
}

/* ------------------------------------------------------------------------------------------------
   Best price
------------------------------------------------------------------------------------------------ */

const ROUTES = [
  { route: "KyberSwap", get: "0.04162", best: true },
  { route: "Velora (ParaSwap)", get: "0.04158", best: false },
  { route: "Uniswap v3 pool", get: "0.04151", best: false },
];

export function BestPrice() {
  return (
    <Wrap id="price-title" className="bg-cobalt text-on-cobalt border-y-2 border-outline">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-center">
        <div className="fx-reveal focus-on-cobalt max-w-[620px]">
          <h2 id="price-title" className="scroll-mt-24 font-display text-[length:clamp(32px,5.4vw,56px)]">
            Best price, checked every buy
          </h2>
          <p className="mt-4 text-[16px] font-medium leading-relaxed sm:text-[17px]">
            Robinhood stock tokens trade on more than one venue on Robinhood Chain. Each buy compares them, takes the route that gets you the
            most, and is checked against the Chainlink price so a bad fill is refused.
          </p>
          <Link href="/markets" className={buttonClass("primary", "lg", "mt-7")}>
            See markets
          </Link>
        </div>

        <figure className="fx-reveal rounded-[18px] border-2 border-outline bg-surface p-4 text-ink shadow-hard-3 sm:p-5" aria-label="Sample route comparison">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-bold">$25 into SPY</span>
            <Badge tone="warn">Sample, not a live quote</Badge>
          </div>
          <table className="mt-3 w-full text-left text-[13px] tabular-nums">
            <thead>
              <tr className="text-[12px] text-muted">
                <th className="border-b-2 border-outline pb-2 font-semibold">Route</th>
                <th className="border-b-2 border-outline pb-2 text-right font-semibold">You get</th>
              </tr>
            </thead>
            <tbody>
              {ROUTES.map((r) => (
                <tr key={r.route} className={r.best ? "bg-brand text-on-brand" : undefined}>
                  <td className="border-b border-line-soft px-2 py-3 font-bold">
                    <span className="flex flex-wrap items-center gap-2">
                      {r.route}
                      {r.best && <span className="rounded-[6px] border-2 border-outline bg-surface px-1.5 text-[11px] text-ink">Best</span>}
                    </span>
                  </td>
                  <td className="border-b border-line-soft px-2 py-3 text-right font-bold">{r.get} SPY</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-[12px] text-muted">Prices move all the time. You see the real quote before you confirm.</p>
        </figure>
      </div>
    </Wrap>
  );
}

/* ------------------------------------------------------------------------------------------------
   AI agents and assistant
------------------------------------------------------------------------------------------------ */

const AGENT_STEPS = [
  { k: "Your agent reads", v: "GET /llms.txt" },
  { k: "It asks for a plan", v: "\"$25 a week into SPY\"" },
  { k: "It gets back", v: "{ to, data, value }  // unsigned" },
  { k: "You", v: "review and sign in your wallet" },
];

export function AgentsSection() {
  return (
    <Wrap id="agents-title" className="overflow-clip">
      <Shape kind="plus" size={54} i={1} r={-8} className="right-[4%] top-10 hidden md:block" />
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:items-center">
        <figure className="fx-reveal order-2 min-w-0 overflow-hidden rounded-[18px] border-2 border-outline bg-surface shadow-hard-3 lg:order-1" aria-label="Example of an agent preparing a buy">
          <div className="flex items-center justify-between gap-2 border-b-2 border-outline bg-sunken px-4 py-2.5">
            <span className="flex gap-1.5" aria-hidden>
              <i className="h-3 w-3 rounded-full border-2 border-outline bg-brand" />
              <i className="h-3 w-3 rounded-full border-2 border-outline bg-cobalt" />
              <i className="h-3 w-3 rounded-full border-2 border-outline bg-surface" />
            </span>
            <Badge>Example</Badge>
          </div>
          <ol className="space-y-3 p-4 font-mono text-[12.5px] sm:p-5 sm:text-[13px]">
            {AGENT_STEPS.map((s, i) => (
              <li key={s.k} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-2">
                <span className="text-muted tabular-nums">{i + 1}.</span>
                <span className="min-w-0">
                  <span className="block font-sans text-[12px] font-bold text-muted">{s.k}</span>
                  <span className="block break-words text-ink">{s.v}</span>
                </span>
              </li>
            ))}
          </ol>
        </figure>

        <div className="order-1 lg:order-2">
          <SectionHead
            id="agents-title"
            title="Built for AI agents"
            lead="An AI agent can prepare an investment for you. It only ever gets an unsigned transaction back. It never holds keys, never signs, never sends. You approve every move."
          />
          <p className="fx-reveal mt-4 text-[15px] leading-relaxed text-muted">
            The app has its own assistant too: weekly research, plain answers in chat, and transactions it prepares for you to sign.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <a href="/agents" className={buttonClass("primary", "lg")}>
              Connect your agent
            </a>
            <a href="/llms.txt" className={buttonClass("secondary", "lg")}>
              Read llms.txt
            </a>
            <a href="/docs" className={buttonClass("ghost", "lg")}>
              Agent docs
            </a>
          </div>
        </div>
      </div>
    </Wrap>
  );
}

/* ------------------------------------------------------------------------------------------------
   Also inside
------------------------------------------------------------------------------------------------ */

const EXTRAS = [
  { icon: "gift" as const, title: "Gift boxes", text: "Send a box of stocks to a friend." },
  { icon: "coin" as const, title: "Idle cash earns", text: `Spare ${CASH.symbol} in your vault can earn interest.` },
  { icon: "spark" as const, title: "Research", text: "A weekly report and themes to explore." },
];

export function Extras() {
  return (
    <section aria-label="Also in the app" className="px-4 sm:px-7">
      <ul className="fx-reveal mx-auto grid max-w-[1180px] divide-y-2 divide-outline rounded-[18px] border-2 border-outline bg-surface shadow-hard-2 md:grid-cols-3 md:divide-x-2 md:divide-y-0">
        {EXTRAS.map((e) => (
          <li key={e.title} className="flex items-center gap-4 p-5">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-[12px] border-2 border-outline bg-brand text-on-brand">
              <BadgeIcon icon={e.icon} size={24} />
            </span>
            <span>
              <span className="block text-[15px] font-extrabold text-ink">{e.title}</span>
              <span className="block text-[13.5px] text-muted">{e.text}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------
   Trust
------------------------------------------------------------------------------------------------ */

export function TrustSection({ recurringFee, networkName }: { recurringFee: string; networkName: string }) {
  const items = [
    { title: "One vault per person", text: "Your money is never pooled with anyone else's." },
    {
      title: "Priced by Chainlink",
      text: `Every asset has a Chainlink price feed on ${networkName}. Buys that would fill far from it are refused.`,
    },
    { title: "Only you can move funds", text: "No admin or owner function can take money out of your vault. Not even ours." },
    {
      title: "Tiny, fixed fees",
      text: `One-time buys are free. Recurring buys cost ${recurringFee}. Fees are capped at 0.2% in the contracts and can never be raised. Never on salary.`,
    },
    { title: "Loans via Morpho", text: `We don't run a lending pool. Borrowing uses an existing Morpho market on ${networkName}.` },
    { title: "Open source", text: "The smart contracts are open source. Read the security notes in the docs." },
  ];
  return (
    <Wrap id="trust-title" anchor="safety">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
        <div>
          <SectionHead id="trust-title" title="Your money, your keys" lead="Built so that SaveEZ can't move your money. Here is how." />
          <div className="fx-reveal mt-7 space-y-3">
            <p className="text-[14px]">
              <LearnMore href="/docs#security">Security notes and risks</LearnMore>
            </p>
            <p className="text-[13px] font-semibold text-muted">Not investment advice. Prices can fall and you can lose money. SaveEZ is independent and is not affiliated with, endorsed by or sponsored by Robinhood.</p>
            <p className="text-[13px] font-semibold text-muted">Not available to US persons or in restricted countries.</p>
          </div>
        </div>
        <ul className="grid gap-3 sm:grid-cols-2">
          {items.map((t, i) => (
            <li
              key={t.title}
              className={cx("fx-reveal rounded-[18px] border-2 border-outline bg-surface p-5 shadow-hard-2", items.length % 2 === 1 && i === items.length - 1 && "sm:col-span-2")}
              style={idx(i)}
            >
              <span className="grid h-10 w-10 place-items-center rounded-[10px] border-2 border-outline bg-brand text-on-brand">
                <BadgeIcon icon="shield" size={20} />
              </span>
              <h3 className="mt-4 text-[16px] font-extrabold text-ink">{t.title}</h3>
              <p className="mt-1 text-[14px] leading-relaxed text-muted">{t.text}</p>
            </li>
          ))}
        </ul>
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
      a: "Yes, at any time. What you already bought stays in your vault.",
      href: "/docs#individuals",
    },
  ];
  return (
    <Wrap id="faq-title" anchor="faq">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)]">
        <SectionHead id="faq-title" title="Questions" lead="Short answers. The docs have the long ones." />
        <div className="faq space-y-3">
          {faqs.map((f) => (
            <details key={f.q} className="group rounded-[16px] border-2 border-outline bg-surface shadow-hard-1">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-5 py-3 text-[15px] font-extrabold text-ink">
                {f.q}
                <span
                  aria-hidden
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] border-2 border-outline bg-brand text-on-brand transition-transform duration-200 ease-[var(--ease-out)] group-open:rotate-45 motion-reduce:transition-none"
                >
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="square">
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                </span>
              </summary>
              <div className="px-5 pb-5 text-[14.5px] leading-relaxed text-muted">
                {f.a} <LearnMore href={f.href}>More in the docs</LearnMore>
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
      <div className="fx-reveal focus-on-brand relative mx-auto max-w-[1180px] overflow-hidden rounded-[18px] border-2 border-outline bg-brand p-6 text-on-brand shadow-hard-3 sm:p-10">
        <Shape kind="coin" size={70} i={0} r={-14} tone="cobalt" className="right-[5%] top-[12%] hidden sm:block" />
        <Shape kind="block" size={44} i={2} r={12} tone="cobalt" className="bottom-[14%] right-[22%] hidden md:block" />
        <h2 id="cta-title" className="relative max-w-[16ch] font-display text-[length:clamp(34px,6vw,64px)]">
          Your first buy could be this week
        </h2>
        <p className="relative mt-4 max-w-[520px] text-[16px] font-semibold">Set it once. Watch the streak grow.</p>
        <div className="relative mt-7 flex flex-wrap gap-3">
          <Link href="/start" className={buttonClass("ink", "lg")}>
            Start your SIP
          </Link>
          <Link
            href="/markets"
            className="press inline-flex min-h-13 items-center justify-center rounded-[14px] border-2 border-outline bg-brand px-6 text-[15px] font-bold text-on-brand shadow-hard-2 hover:bg-brand-strong"
          >
            See markets
          </Link>
        </div>
      </div>
    </section>
  );
}
