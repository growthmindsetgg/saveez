import Link from "next/link";
import { AssetTicker } from "@/components/landing/ticker";
import { Hero } from "@/components/landing/hero";
import {
  AgentsSection,
  BadgesPreview,
  BestPrice,
  BorrowSection,
  ClosingCta,
  Extras,
  Faq,
  HowItWorks,
  PaydaySplit,
  SectionHead,
  TrustSection,
} from "@/components/landing/sections";
import { SipPlayground, type PlaygroundAsset } from "@/components/landing/sip-playground";
import { Logo, SiteNotices } from "@/components/shell";
import { buttonClass } from "@/components/styles";
import { ThemeToggle } from "@/components/theme";
import { BRAND } from "@/lib/brand";
import { ASSETS, SIP_FEE_BPS, feeLabel } from "@/lib/contracts";
import { NETWORK_NAME } from "@/lib/network";

/** Calculator chips: two ETFs and a few well-known stocks (Robinhood tickers), plain data only (it is a client component). */
const PLAYGROUND_PICKS = ["SPY", "QQQ", "NVDA", "AAPL", "TSLA", "GOOGL"];
const PLAYGROUND_ASSETS: PlaygroundAsset[] = PLAYGROUND_PICKS.map((icon) => ASSETS.find((a) => a.icon === icon))
  .filter((a) => a !== undefined)
  .map((a) => ({ symbol: a.symbol, name: a.name, icon: a.icon }));

const RECURRING_FEE = feeLabel(SIP_FEE_BPS);

const NAV = [
  { href: "#how", label: "How it works" },
  { href: "#calculator", label: "Calculator" },
  { href: "#business", label: "For teams" },
  { href: "#safety", label: "Safety" },
];

const NAV_LINK = "flex min-h-11 items-center rounded-[10px] px-3 text-[14px] font-bold text-ink-soft transition-colors hover:bg-hover hover:text-ink";

export default function Home() {
  return (
    <div className="min-h-dvh overflow-x-clip">
      <header className="sticky top-0 z-30 border-b-2 border-outline bg-canvas">
        <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-3 px-4 sm:px-7">
          <div className="flex items-center gap-6">
            <Logo />
            <nav aria-label="Sections" className="hidden items-center gap-0.5 lg:flex">
              {NAV.map((n) => (
                <a key={n.href} href={n.href} className={NAV_LINK}>
                  {n.label}
                </a>
              ))}
              <a href="/docs" className={NAV_LINK}>
                Docs
              </a>
            </nav>
          </div>
          <div className="flex items-center gap-2">
            <div className="hidden xl:block">
              <ThemeToggle />
            </div>
            <span className="hidden sm:block">
              <Link href="/dashboard" className={buttonClass("secondary", "sm")}>
                Open app
              </Link>
            </span>
            <Link href="/start" className={buttonClass("primary", "sm")}>
              Start
            </Link>
          </div>
        </div>
      </header>

      <main id="main">
        <Hero />

        <AssetTicker />

        <HowItWorks />

        <section id="calculator" aria-labelledby="calc-title" className="scroll-mt-20 border-y-2 border-outline bg-sunken px-4 py-16 sm:px-7 sm:py-24">
          <div className="mx-auto max-w-[1180px]">
            <SectionHead
              id="calc-title"
              title="Play with the numbers"
              lead="Drag the sliders to see how small, regular buys can add up. Pick your own growth rate, including 0%."
            />
            <div className="mt-10">
              <SipPlayground assets={PLAYGROUND_ASSETS} feeBps={Number(SIP_FEE_BPS)} feeText={RECURRING_FEE} />
            </div>
          </div>
        </section>

        <BadgesPreview />

        <PaydaySplit />

        <BorrowSection />

        <BestPrice />

        <AgentsSection />

        <Extras />

        <TrustSection recurringFee={RECURRING_FEE} networkName={NETWORK_NAME} />

        <Faq recurringFee={RECURRING_FEE} />

        <ClosingCta />
      </main>

      <footer className="site-footer border-t-2 border-outline bg-surface">
        <div className="mx-auto flex max-w-[1180px] flex-col gap-6 px-4 py-10 sm:px-7">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="space-y-3">
              <Logo />
              <p className="max-w-[320px] text-[13px] text-muted">
                {BRAND.tagline}. Recurring buys of Robinhood stock and ETF tokens into a vault only you control, on {NETWORK_NAME}.
              </p>
            </div>
            <nav aria-label="Footer" className="grid grid-cols-2 gap-x-8 gap-y-1 text-[14px] font-bold sm:grid-cols-3">
              <a href="/docs" className="flex min-h-11 items-center text-ink hover:text-brand-ink">
                Docs
              </a>
              <Link href="/markets" className="flex min-h-11 items-center text-ink hover:text-brand-ink">
                Markets
              </Link>
              <a href="/llms.txt" className="flex min-h-11 items-center text-ink hover:text-brand-ink">
                llms.txt
              </a>
              <Link href="/start" className="flex min-h-11 items-center text-ink hover:text-brand-ink">
                Get started
              </Link>
              <a href="/agents" className="flex min-h-11 items-center text-ink hover:text-brand-ink">
                For agents
              </a>
              <a href="#faq" className="flex min-h-11 items-center text-ink hover:text-brand-ink">
                FAQ
              </a>
            </nav>
            <ThemeToggle />
          </div>
          <SiteNotices />
        </div>
      </footer>
    </div>
  );
}
