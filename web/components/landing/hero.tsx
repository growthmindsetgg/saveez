import Link from "next/link";
import { Badge } from "@/components/ui";
import { buttonClass } from "@/components/styles";
import { IS_TESTNET, MONEY_WORDS, NETWORK_NAME } from "@/lib/network";
import { NextBuyCard, ProductMock, ProductMockCompact } from "./product-mock";
import { TiltStage } from "./tilt-stage";
import { AssetStrip } from "./ticker";

/** One row of a year of weekly buys, lit partway along: a plan in progress. Same 18px pitch as the dot field. */
const LIT_COLS = 52;
const LIT_TO = 19;

/**
 * The stage's background (DIRECTION-V3 7.1): the signature dot field at stage scale, fading out
 * downwards, and one row lit in chartreuse partway along, just above the window. A SIP is many small
 * buys; in the app the same motif shows real plan progress. Static and decorative.
 */
function StageDots() {
  return (
    <>
      <span aria-hidden className="stage-dots pointer-events-none absolute inset-0" />
      <svg aria-hidden className="stage-lit pointer-events-none absolute" width={LIT_COLS * 18} height={10} viewBox={`0 0 ${LIT_COLS * 18} 10`}>
        {Array.from({ length: LIT_TO + 1 }, (_, c) => (
          <g key={c}>
            <circle cx={c * 18 + 5} cy={5} r={5} fill="var(--brand)" />
            {/* The specular bead on lit dots (FINISH-LAYER R9): light from above left. */}
            <circle cx={c * 18 + 5 - 1.5} cy={5 - 1.5} r={1.9} fill="var(--bead-hi)" />
          </g>
        ))}
      </svg>
    </>
  );
}

/**
 * "The plan, running": the promise in two tones, then an ink stage holding a complete window of the
 * product (sample data, labelled), resting on a lit floor. Two columns from 1280px; stacked below, so the
 * window is never squeezed or cropped. Nothing here moves or counts; the window tilts a few degrees
 * toward a desktop mouse only.
 */
export function Hero() {
  return (
    <section aria-labelledby="hero-title" className="px-4 pb-14 pt-10 sm:px-6 sm:pb-20 lg:px-8 lg:pt-20">
      <div className="mx-auto grid max-w-[1200px] items-center gap-10 xl:grid-cols-[minmax(0,10fr)_minmax(0,14fr)] xl:gap-12">
        <div className="min-w-0 max-w-[640px]">
          <Badge>Robinhood stock tokens on Robinhood Chain</Badge>
          <h1 id="hero-title" className="mt-6 text-hero font-semibold text-ink">
            Stock SIPs, made ez.{" "}
            {/* One sentence per line where it fits (owner: no early, awkward breaks); balanced when it must wrap. */}
            <span className="mt-4 block text-[clamp(21px,2vw,26px)] leading-[1.28] tracking-[-0.02em] text-muted [text-wrap:balance]">
              <span className="sm:block">Invest a fixed amount on a schedule.</span>{" "}
              <span className="sm:block">Hold it in a vault only you control.</span>
            </span>
          </h1>
          <p className="mt-6 text-subhead font-normal text-muted">
            Pick NVDA, SPY or AAPL tokens, choose an amount and how often. Recurring buys are checked against the Chainlink price.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/start" className={buttonClass("primary", "lg")}>
              Start investing
            </Link>
            <a href="#how" className={buttonClass("secondary", "lg")}>
              See how it works
            </a>
          </div>
          <p className="mt-6 text-small text-muted">
            One-time buys are free. Your wallet is your login. Not available to US persons or in restricted countries.
            {IS_TESTNET && ` Right now this runs on ${NETWORK_NAME} with ${MONEY_WORDS}.`}
          </p>
        </div>

        {/* The stage: satin metal on ink with a top-left catch light (FINISH-LAYER R5 material, R2). The window
            inside is always shown whole: scaled to fit from md up, one column below. It rests on a lit floor with
            a contact shadow and a soft reflection (R7); the glass chip (R11) rests on its title bar over the lit
            dot row. With a desktop mouse the window tilts a few degrees and settles flat again (R6). */}
        <TiltStage
          className="hero-stage finish-catch stage-metal focus-on-ink relative min-w-0 overflow-hidden rounded-2xl border border-rail-line px-4 pb-10 pt-16 sm:px-6 md:pb-20 md:pt-[72px]"
          background={<StageDots />}
          mock={<ProductMock />}
          compact={<ProductMockCompact />}
          chip={<NextBuyCard className="absolute -top-[26px] right-6" />}
        />
      </div>
      <div className="mx-auto mt-10 max-w-[1200px]">
        <AssetStrip />
      </div>
    </section>
  );
}
