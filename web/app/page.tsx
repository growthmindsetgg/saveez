import { Hero } from "@/components/landing/hero";
import { BusinessSection, ClosingCta, FairPrices, Faq, HowItWorks, SectionHead, VaultSection } from "@/components/landing/sections";
import { SipPlayground, type PlaygroundAsset } from "@/components/landing/sip-playground";
import { MarketingShell } from "@/components/marketing-shell";
import { ASSETS, SIP_FEE_BPS, feeLabel } from "@/lib/contracts";

/** Calculator chips: two ETFs and a few well-known stocks (Robinhood tickers), plain data only (it is a client component). */
const PLAYGROUND_PICKS = ["SPY", "QQQ", "NVDA", "AAPL", "TSLA", "GOOGL"];
const PLAYGROUND_ASSETS: PlaygroundAsset[] = PLAYGROUND_PICKS.map((icon) => ASSETS.find((a) => a.icon === icon))
  .filter((a) => a !== undefined)
  .map((a) => ({ symbol: a.symbol, name: a.name, icon: a.icon }));

const RECURRING_FEE = feeLabel(SIP_FEE_BPS);

/**
 * The landing page, one short story: the Poster hero, how it works, the calculator, fair prices, the
 * vault only you control, payday for teams, questions and a closing call to action. Metadata and
 * structured data come from the root layout.
 */
export default function Home() {
  return (
    <MarketingShell>
      <Hero />

      <HowItWorks />

      <section id="calculator" aria-labelledby="calc-title" className="scroll-mt-20 border-t border-line bg-sunken px-4 py-16 sm:px-7 sm:py-24">
        <div className="mx-auto max-w-[1180px]">
          <SectionHead
            id="calc-title"
            title="Play with the numbers"
            lead="Move the sliders to see how small, regular buys can add up. Pick your own growth rate, including 0%."
          />
          <div className="mt-10">
            <SipPlayground assets={PLAYGROUND_ASSETS} feeBps={Number(SIP_FEE_BPS)} feeText={RECURRING_FEE} />
          </div>
        </div>
      </section>

      <FairPrices />

      <VaultSection recurringFee={RECURRING_FEE} />

      <BusinessSection />

      <Faq recurringFee={RECURRING_FEE} />

      <ClosingCta />
    </MarketingShell>
  );
}
