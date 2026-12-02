import Link from "next/link";
import { Badge } from "@/components/ui";
import { buttonClass } from "@/components/styles";
import { IS_TESTNET, MONEY_WORDS, NETWORK_NAME } from "@/lib/network";
import { NextBuyCard, ProductMock } from "./product-mock";
import { TiltStage } from "./tilt-stage";
import { AssetStrip } from "./ticker";

/** One year of weekly buys per row, seven rows; one row lit partway along (a plan in progress). */
const COLS = 52;
const ROWS = 7;
const LIT_ROW = 4;
const LIT_TO = 19;

/**
 * The stage's background: the signature dot grid at stage scale (DIRECTION-V3 7.1). A SIP is many
 * small buys; in the app the same motif shows real plan progress. Static and decorative.
 */
function StageDots() {
  return (
    <svg aria-hidden className="pointer-events-none absolute left-6 top-6" width={COLS * 18} height={ROWS * 18} viewBox={`0 0 ${COLS * 18} ${ROWS * 18}`}>
      {Array.from({ length: ROWS * COLS }, (_, i) => {
        const r = Math.floor(i / COLS);
        const c = i % COLS;
        const lit = r === LIT_ROW && c <= LIT_TO;
        return (
          <g key={i}>
            <circle cx={c * 18 + 5} cy={r * 18 + 5} r={5} fill={lit ? "var(--brand)" : "var(--stage-dot)"} />
            {/* The specular bead on lit dots (FINISH-LAYER R9): light from above left. */}
            {lit && <circle cx={c * 18 + 5 - 1.5} cy={r * 18 + 5 - 1.5} r={1.9} fill="var(--bead-hi)" />}
          </g>
        );
      })}
    </svg>
  );
}

/**
 * "The plan, running": the promise in two tones on the left, and on the right an ink stage with the
 * dot grid behind a desktop picture of the product (sample data, labelled). No tilt, no float, and
 * nothing here moves or counts.
 */
export function Hero() {
  return (
    <section aria-labelledby="hero-title" className="px-4 pb-12 pt-10 sm:px-6 sm:pb-16 lg:px-8 lg:pt-24">
      <div className="mx-auto grid max-w-[1200px] items-center gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-12">
        <div className="min-w-0">
          <Badge>Robinhood stock tokens on Robinhood Chain</Badge>
          <h1 id="hero-title" className="mt-5 text-hero font-semibold text-ink">
            Stock SIPs, made ez.{" "}
            <span className="mt-4 block text-[clamp(22px,2.1vw,28px)] leading-[1.25] tracking-[-0.02em] text-muted">
              Invest a fixed amount on a schedule. Hold it in a vault only you control.
            </span>
          </h1>
          <p className="mt-6 max-w-[52ch] text-subhead font-normal text-muted">
            Pick NVDA, SPY or AAPL tokens, choose an amount and how often. Every buy is checked against the Chainlink price.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/start" className={buttonClass("primary", "lg")}>
              Start investing
            </Link>
            <a href="#how" className={buttonClass("secondary", "lg")}>
              See how it works
            </a>
          </div>
          <p className="mt-5 max-w-[60ch] text-small text-muted">
            One-time buys are free. Your wallet is your login. Not available to US persons or in restricted countries.
            {IS_TESTNET && ` Right now this runs on ${NETWORK_NAME} with ${MONEY_WORDS}.`}
          </p>
        </div>

        {/* The stage: satin metal on ink with a top-left catch light (FINISH-LAYER R5 material, R2). On desktop
            with a mouse the product mock tilts a few degrees toward the pointer and settles flat again (R6); it
            rests on a lit floor with a contact shadow and a soft reflection (R7). The one glass chip (R11) floats
            on the dot band, outside the 3D group. Nothing moves on touch, under reduced motion or below 1024px. */}
        <TiltStage
          className="finish-catch stage-metal focus-on-ink relative min-h-[440px] overflow-hidden rounded-2xl border border-rail-line sm:min-h-[520px] lg:h-[672px]"
          background={<StageDots />}
          mock={<ProductMock />}
          chip={<NextBuyCard className="absolute right-3 top-[106px] sm:right-6 sm:top-[92px]" />}
        />
      </div>
      <div className="mx-auto mt-10 max-w-[1200px]">
        <AssetStrip />
      </div>
    </section>
  );
}
