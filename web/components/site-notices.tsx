"use client";

import { useId, useRef } from "react";
import { BRAND } from "@/lib/brand";
import { BUILD_ID } from "@/lib/build-id";
import { countryName, PROHIBITED_COUNTRIES } from "@/lib/jurisdiction";
import { IS_TESTNET, MONEY_WORDS, NETWORK_NAME } from "@/lib/network";
import { AdminDot } from "./admin-dot";
import { LearnMore } from "./learn-more";
import { buttonClass, cx } from "./styles";

/** "a, b and c". */
const list = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/**
 * The full required notices, unchanged in substance (CLAUDE.md: never remove them). They sit in the
 * page's HTML even while the dialog is closed, so they are always one click away and readable without
 * script.
 */
function FullNotices() {
  return (
    <div className="space-y-3 text-small leading-relaxed text-ink-soft">
      <p>
        <strong className="font-semibold text-ink">Not investment advice.</strong> Nothing on {BRAND.name} is investment, legal or tax advice. You decide what to buy, sell
        or borrow.
      </p>
      <p>
        <strong className="font-semibold text-ink">Independent.</strong> {BRAND.disclaimer}
      </p>
      <p>
        <strong className="font-semibold text-ink">Who may buy.</strong> Robinhood stock and ETF tokens are not offered to US persons or in the United States and
        its territories. They are restricted in Canada, the United Kingdom and Switzerland, and prohibited in {list(PROHIBITED_COUNTRIES.map(countryName))}.
      </p>
      <p>
        <strong className="font-semibold text-ink">No voting rights.</strong> Robinhood stock and ETF tokens carry no voting rights and are not shares of the company.
      </p>
      <p>
        <strong className="font-semibold text-ink">The issuer can act on the tokens.</strong> Robinhood, the issuer of the stock tokens, can block an address, pause
        one token or all of them, and burn tokens, including tokens inside a {BRAND.name} vault. Paxos can freeze USDG. {BRAND.name} cannot stop either.
      </p>
      <p>
        <strong className="font-semibold text-ink">Risk.</strong> Prices can fall and you can lose money. Loans can be liquidated if the stock behind them falls far
        enough.
      </p>
      {IS_TESTNET ? (
        <p>
          <strong className="font-semibold text-ink">Test network.</strong> This site runs on {NETWORK_NAME} with {MONEY_WORDS}. Nothing here can be swapped for real
          money or real stock. The real-money {BRAND.name} runs on Robinhood Chain mainnet at saveez.app.
        </p>
      ) : null}
      {/* The guide's own Notices page (docs-site/src/pages/15b-notices.html) holds the same text (red audit N-01, R2-A10). */}
      <p>
        The same notices in the guide: <LearnMore href="/docs#notices">Notices</LearnMore>
      </p>
    </div>
  );
}

/**
 * The one footer line on every page (red audit N-01): a short jurisdiction phrase, a "Full notices"
 * button that opens the full text in a native modal dialog (focus stays inside, Escape closes, focus
 * returns to the button), the admin dot. The build id (so a screenshot can be matched to a deployment) sits at the foot of the
 * notices dialog, off the main surface.
 * Left aligned from sm up, so the floating Ask button never sits on top of it.
 */
export function SiteNotices({ className = "" }: { className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  return (
    <div className={cx("flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center text-caption text-muted sm:justify-between sm:text-left", className)}>
      <p className="min-w-0">
        Not investment advice. Not for US persons or restricted countries.{" "}
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => ref.current?.showModal()}
          className="hit ml-1 inline-flex h-6 items-center rounded-sm border border-line px-2 align-middle text-caption font-medium text-ink transition-colors hover:bg-hover"
        >
          Full notices
        </button>
      </p>
      <span className="flex shrink-0 items-center gap-2">
        <AdminDot />
      </span>

      <dialog
        ref={ref}
        className="sheet sheet-center sheet-wide text-left"
        aria-labelledby={titleId}
        onClick={(e) => {
          if (e.target === ref.current) ref.current?.close();
        }}
      >
        <div className="px-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-3 sm:p-6">
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line-strong sm:hidden" aria-hidden />
          <div className="flex items-start justify-between gap-3">
            <h2 id={titleId} className="text-subhead font-semibold text-ink">
              Notices
            </h2>
            <button
              type="button"
              onClick={() => ref.current?.close()}
              aria-label="Close notices"
              className="hit -mr-1 -mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-md text-icon-quiet transition-colors hover:bg-hover hover:text-ink"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden>
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
          <div className="mt-3">
            <FullNotices />
          </div>
          <form method="dialog" className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <button type="submit" className={buttonClass("secondary", "md", "w-full sm:w-auto")}>
              Close
            </button>
            <span className="font-mono text-[11px] text-muted" translate="no" title="Build of this site">
              Build {BUILD_ID}
            </span>
          </form>
        </div>
      </dialog>
    </div>
  );
}
