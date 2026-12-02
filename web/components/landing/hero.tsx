import Link from "next/link";
import { buttonClass } from "@/components/styles";
import { IS_TESTNET, MONEY_WORDS, NETWORK_NAME } from "@/lib/network";
import { PhoneMock } from "./phone-mock";
import { AssetStrip } from "./ticker";

/**
 * The one Poster on the landing page: a cobalt slab with the promise in block lettering, the lead,
 * one primary and one secondary action. The phone picture sits beside it, straight and still.
 * A single entrance on the slab; nothing here loops and no number moves.
 */
export function Hero() {
  return (
    <section aria-labelledby="hero-title" className="px-4 pb-16 pt-6 sm:px-7 sm:pb-24 sm:pt-8">
      <div className="mx-auto grid max-w-[1280px] items-start gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(300px,340px)] lg:gap-12">
        <div className="min-w-0">
          <div className="fx-enter focus-on-cobalt rounded-xl border-[3px] border-rim bg-cobalt px-5 pb-8 pt-7 text-on-cobalt shadow-hard-3 [container-type:inline-size] sm:px-10 sm:pb-12 sm:pt-10">
            <h1 id="hero-title" className="block-type text-poster">
              {/* Short stacked lines so the poster size never clips on a phone. */}
              <span className="block">Stock</span> <span className="block">SIPs,</span>{" "}
              <span className="block">
                <span className="block sm:inline">made</span> <span className="block sm:inline">ez.</span>
              </span>
            </h1>
            <p className="mt-8 max-w-[56ch] text-subhead font-normal leading-relaxed sm:text-heading">
              Pick Robinhood stock and ETF tokens like NVDA, SPY or AAPL. Choose an amount and how often. Every buy is checked against the
              Chainlink price and lands in a vault only you control.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href="/start" className={buttonClass("primary", "lg")}>
                Start investing
              </Link>
              <a href="#how" className={buttonClass("secondary", "lg")}>
                See how it works
              </a>
            </div>
            <p className="mt-5 max-w-[60ch] text-small">
              One-time buys are free. Your wallet is your login. Not available to US persons or in restricted countries.
              {IS_TESTNET && ` Right now this runs on ${NETWORK_NAME} with ${MONEY_WORDS}.`}
            </p>
          </div>
          <AssetStrip className="mt-6" />
        </div>

        <div className="min-w-0 lg:mt-16">
          <PhoneMock />
        </div>
      </div>
    </section>
  );
}
