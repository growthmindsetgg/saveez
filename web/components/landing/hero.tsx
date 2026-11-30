import type { CSSProperties } from "react";
import Link from "next/link";
import { buttonClass } from "@/components/styles";
import { PhoneMock } from "./phone-mock";
import { Shape } from "./shapes";

const enter = (i: number) => ({ "--i": i }) as CSSProperties;

/**
 * Poster hero: chartreuse block lettering on a cobalt slab, the phone hanging off its edge.
 * Asymmetric on purpose: lettering and copy on the left, the app picture dropped lower on the right.
 */
export function Hero() {
  return (
    <section aria-labelledby="hero-title" className="relative px-4 pb-14 pt-4 sm:px-7 sm:pb-20 sm:pt-6">
      <div className="mx-auto grid max-w-[1280px] items-start gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(300px,360px)] lg:gap-12">
        <div className="min-w-0">
          {/* The cobalt slab with the poster lettering */}
          <div className="fx-enter relative overflow-hidden rounded-[24px] border-2 border-outline bg-cobalt px-5 pb-8 pt-6 text-on-cobalt shadow-hard-3 [container-type:inline-size] sm:px-9 sm:pb-11 sm:pt-8" style={enter(0)}>
            <div aria-hidden className="dots absolute inset-0 opacity-40" />
            <Shape kind="coin" size={64} i={0} r={-12} className="right-[6%] top-[10%] hidden sm:block" />
            <Shape kind="block" size={40} i={1} r={14} className="bottom-[14%] right-[18%]" />
            <Shape kind="plus" size={46} i={2} r={8} className="right-[4%] bottom-[38%] hidden md:block" />

            <p className="relative inline-flex min-h-8 items-center gap-2 rounded-[10px] border-2 border-outline bg-outline px-3 text-[12.5px] font-bold text-brand">
              <span aria-hidden className="h-2 w-2 rounded-full bg-brand" />
              Robinhood stock and ETF tokens on Robinhood Chain
            </p>

            <h1 id="hero-title" className="relative mt-5">
              <span className="sr-only">Robinhood stock SIPs, made ez</span>
              {/* A plain display line, not poster lettering: nine letters at the poster size would not fit a phone. */}
              <span aria-hidden className="mb-2 block font-display text-[length:clamp(24px,7cqi,64px)] leading-none text-brand">
                Robinhood
              </span>
              <span aria-hidden className="block-type block text-[length:clamp(44px,18cqi,184px)]">
                <span className="block">STOCK</span>
                <span className="block pl-[0.55em]">SIPs,</span>
                <span className="block">MADE</span>
                <span className="block pl-[1.1em]">EZ.</span>
              </span>
            </h1>
          </div>

          {/* Copy and actions, set under the slab and pushed in from the left */}
          <div className="mt-7 max-w-[560px] sm:ml-[8%]">
            <p className="fx-enter text-[17px] font-semibold leading-relaxed text-ink-soft sm:text-[19px]" style={enter(1)}>
              Pick Robinhood stock and ETF tokens like NVDA, SPY or AAPL. Choose an amount and how often. Every buy is priced by Chainlink, takes
              the best price across Robinhood Chain venues, and lands in a vault only you control.
            </p>
            <div className="fx-enter mt-6 flex flex-wrap gap-3" style={enter(2)}>
              <Link href="/start" className={buttonClass("primary", "lg")}>
                Start your SIP
              </Link>
              <Link href="/markets" className={buttonClass("secondary", "lg")}>
                See markets
              </Link>
            </div>
            <p className="fx-enter mt-4 text-[13px] text-muted" style={enter(3)}>
              One-time buys are free. Your wallet is your login. Not available to US persons or in restricted countries.
            </p>
          </div>
        </div>

        <div className="fx-enter relative min-w-0 lg:mt-24" style={enter(2)}>
          <Shape kind="pill" size={92} i={3} r={-18} tone="surface" className="-left-10 -top-6 z-0 hidden lg:block" />
          <Shape kind="coin" size={52} i={4} r={10} tone="cobalt" className="-bottom-4 right-2 z-10" />
          <div className="relative lg:rotate-[2deg]">
            <PhoneMock />
          </div>
        </div>
      </div>
    </section>
  );
}
