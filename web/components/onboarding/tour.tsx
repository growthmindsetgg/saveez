"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button, Card, cx } from "@/components/ui";
import { BRAND } from "@/lib/brand";
import { BORROW_FEE_BPS, EARN_FEE_BPS, SIP_FEE_BPS, feeLabel } from "@/lib/contracts";
import { CASH, NETWORK_NAME } from "@/lib/network";
import type { Role } from "@/lib/useAccount";

/**
 * "SaveEZ in 60 seconds": a short walkthrough shown once per wallet after the account step on /start,
 * then one first step. The cards depend on the role (audit ON-6): business owners learn payroll, the
 * treasury, claims and fees; team members learn how their payday works; individuals learn SIPs and
 * plans. Everyone gets the vault and safety cards. XP is one sentence on the last card, never for owners.
 *
 * Skippable at any time; the answer is remembered per wallet on this device (localStorage, every access
 * in try/catch, so a blocked storage only means the tour may show again). It awards nothing.
 *
 * Motion: none. Cards swap at once and focus moves to the new heading, so nothing waits on an animation
 * and prefers-reduced-motion needs no special case.
 */

const tourKey = (wallet: string) => `saveez-tour-${wallet.toLowerCase()}`;

/** True once this wallet finished or skipped the tour on this device. */
export function tourSeen(wallet: string | undefined): boolean {
  if (!wallet) return true;
  try {
    return !!localStorage.getItem(tourKey(wallet));
  } catch {
    // Storage blocked: show the tour (it can always be skipped).
    return false;
  }
}

/** Remembers that this wallet finished or skipped the tour. */
export function rememberTour(wallet: string | undefined, how: "done" | "skipped") {
  if (!wallet) return;
  try {
    localStorage.setItem(tourKey(wallet), how);
  } catch {
    /* storage blocked: the tour may show again next time, which is harmless */
  }
}

/** The first step after the tour. `xp` adds the one XP sentence (never for business owners). */
type FirstStep = { href: string; label: string; text: string; xp: boolean };

/** The first step at the end of the tour, by role. */
function firstStepFor(role: Role): FirstStep {
  if (role === "owner")
    return {
      href: "/employer",
      label: "Set up payroll",
      text: `Fund your ${CASH.symbol} treasury, add your team and run your first payday.`,
      xp: false,
    };
  if (role === "employee")
    return {
      href: "/pay",
      label: "Open Payday",
      text: `Send your ${BRAND.name} ID or wallet address to the person who runs payroll. Once they add you, your pay shows up on Payday.`,
      xp: true,
    };
  return {
    href: "/invest",
    label: "Start your first plan",
    text: "Set up a recurring buy of a stock or ETF. It takes about a minute, and you confirm it in your own wallet.",
    xp: true,
  };
}

type TourCard = { id: string; title: string; body: ReactNode };

/** An illustrative SIP: the same $25 each week buys more when the price is lower. Not real prices. */
const SIP_DEMO = [
  { week: 1, price: 100 },
  { week: 2, price: 80 },
  { week: 3, price: 125 },
  { week: 4, price: 100 },
];

function Points({ children }: { children: ReactNode }) {
  return <ul className="mt-3 list-disc space-y-2 pl-5 text-body text-ink-soft marker:text-faint">{children}</ul>;
}

function Lead({ children }: { children: ReactNode }) {
  return <p className="max-w-prose text-body text-ink-soft">{children}</p>;
}

function SipDemo() {
  const per = 25;
  const total = SIP_DEMO.reduce((n, w) => n + per / w.price, 0);
  const spent = per * SIP_DEMO.length;
  const average = SIP_DEMO.reduce((n, w) => n + w.price, 0) / SIP_DEMO.length;
  return (
    <figure className="mt-4 rounded-md bg-sunken p-3">
      <figcaption className="text-caption font-medium text-muted">Example with made-up prices: $25 every week</figcaption>
      <ol className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {SIP_DEMO.map((w) => (
          <li key={w.week} className="rounded-sm bg-surface p-2 text-center">
            <span className="block text-caption font-medium text-muted">Week {w.week}</span>
            <span className="figure block text-small">${w.price} a share</span>
            <span className="figure mt-1 block text-subhead text-ink">{(per / w.price).toFixed(2)}</span>
            <span className="block text-caption text-muted">shares</span>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-small text-ink-soft">
        <span className="tabular-nums">${spent}</span> bought <span className="tabular-nums">{total.toFixed(2)}</span> shares, about{" "}
        <span className="tabular-nums">${(spent / total).toFixed(2)}</span> each, less than the <span className="tabular-nums">${average.toFixed(2)}</span> average price, because the cheap week bought more.
      </p>
    </figure>
  );
}

const SIP_CARD: TourCard = {
  id: "sip",
  title: "Small buys, on repeat",
  body: (
    <>
      <Lead>A SIP (systematic investment plan) buys the same dollar amount of a stock or ETF on a schedule, for example $25 every week.</Lead>
      <Points>
        <li>You never have to guess the right day. Regular small buys build a habit.</li>
        <li>When the price is low, the same amount buys more. When it is high, it buys less. Over time that evens out what you pay.</li>
        <li>It is a habit, not a promise: prices go down as well as up.</li>
      </Points>
      <SipDemo />
    </>
  ),
};

const PLANS_CARD: TourCard = {
  id: "plans",
  title: "How plans run",
  body: (
    <>
      <Lead>You pick an amount in {CASH.symbol}, how often (every 1, 2 or 4 weeks) and how many buys (1 to 520). After the last buy, the plan ends by itself.</Lead>
      <Points>
        <li>The {BRAND.name} keeper runs each buy when it is due. It can only buy what your plan says, into your vault. You can switch it off and run buys yourself.</li>
        <li>Stock prices hold still on weekends and market holidays, so a due buy waits for a fresh price and runs when the market reopens.</li>
        <li>A buy that cannot run within half an interval of its slot is skipped, never doubled up later.</li>
        <li>Your wallet approves exactly what your plans still need. Nothing more.</li>
      </Points>
    </>
  ),
};

const PAYROLL_CARD: TourCard = {
  id: "payroll",
  title: "How payroll works",
  body: (
    <>
      <Lead>Pay your team in {CASH.symbol} dollars, once or on a schedule that keeps paying every payday while the treasury has money.</Lead>
      <Points>
        <li>Add each person with their {BRAND.name} ID or wallet address and a salary per payday.</li>
        <li>Pay once now, or start a schedule, for example weekly or monthly.</li>
        <li>A payday you run now is a transaction you sign. A schedule runs by itself on its due day: anyone can trigger it, and the {BRAND.name} keeper does. It only pays what you set up, from your treasury.</li>
      </Points>
    </>
  ),
};

const TREASURY_CARD: TourCard = {
  id: "treasury",
  title: "Your treasury",
  body: (
    <>
      <Lead>Payroll pays from a {CASH.symbol} treasury that you fund from your wallet.</Lead>
      <Points>
        <li>You can take unused money back at any time.</li>
        <li>Salary you assign belongs to that person, and only they can claim it. If it stays unclaimed for 180 days, you can take it back.</li>
        <li>The payroll contract has no owner and no admin. Nobody else can move your treasury.</li>
      </Points>
    </>
  ),
};

const CLAIMS_CARD: TourCard = {
  id: "claims",
  title: "How your team gets paid",
  body: (
    <>
      <Lead>Each person claims their pay themselves, to any wallet they choose.</Lead>
      <Points>
        <li>Before claiming, they can send a share of their pay into stocks and ETFs, held in a vault only they control.</li>
        <li>That share is their choice: off until they turn it on, once or every payday.</li>
        <li>You never hold their investments, and neither does {BRAND.name}.</li>
      </Points>
    </>
  ),
};

const FEES_CARD: TourCard = {
  id: "fees",
  title: "Fees",
  body: (
    <>
      <Lead>Fees are fixed in the contracts at deployment and can never change.</Lead>
      <Points>
        <li>Running payroll is free. No fee is taken from the pay a person keeps.</li>
        <li>
          When a team member sends a share of every payday into stocks, that buy pays {feeLabel(SIP_FEE_BPS)}, taken from their share. A one-time share at claim is free.
        </li>
        <li>Network gas is paid in ETH.</li>
      </Points>
    </>
  ),
};

const PAYDAY_CARD: TourCard = {
  id: "payday",
  title: "Your payday",
  body: (
    <>
      <Lead>Your employer adds you to their team with your {BRAND.name} ID or wallet address and a salary per payday.</Lead>
      <Points>
        <li>Each payday, you claim your pay to any wallet you choose.</li>
        <li>If you like, send a share of it into stocks and ETFs first, once or every payday. It is off until you turn it on.</li>
        <li>Taking your pay as cash is always open.</li>
      </Points>
    </>
  ),
};

function vaultCard(role: Role): TourCard {
  return {
    id: "vault",
    title: "Your vault, your keys",
    body: (
      <>
        <Lead>
          {role === "owner"
            ? `Everyone who invests on ${BRAND.name} gets their own vault: a smart contract on ${NETWORK_NAME} that only their wallet controls. That includes you, if you invest for yourself.`
            : `Every buy lands in your own vault: a smart contract on ${NETWORK_NAME} that only your wallet controls.`}
        </Lead>
        <Points>
          <li>No admin can move money out of a vault. Not even {BRAND.name}.</li>
          <li>One vault per person. Your vault is never mixed with anyone else&apos;s.</li>
          <li>New buys land free, never locked. Borrowing against them is always your own choice.</li>
          <li>You can withdraw to your wallet at any time.</li>
        </Points>
      </>
    ),
  };
}

function safetyCard(role: Role): TourCard {
  return {
    id: "safety",
    title: "Safety basics",
    body: (
      <Points>
        <li>You sign everything in your own wallet. {BRAND.name} never asks for your seed phrase and no admin can take money from your vault. The one exception to signing each time: if you leave the keeper on, it runs your due buys and limit sell orders without a new signature, only within the limits you set. You can switch it off.</li>
        {role !== "owner" && (
          <li>
            Fees are fixed in the contracts and can never change: one-time buys are free, recurring buys {feeLabel(SIP_FEE_BPS)} each, earning {feeLabel(EARN_FEE_BPS)} a year taken only from interest,
            borrowing {feeLabel(BORROW_FEE_BPS)} a year. Network gas is paid in ETH.
          </li>
        )}
        <li>This is not investment advice. You choose what to buy, and you can lose money.</li>
      </Points>
    ),
  };
}

/** The cards for each role, in order. */
function cardsFor(role: Role): TourCard[] {
  if (role === "owner") return [PAYROLL_CARD, TREASURY_CARD, CLAIMS_CARD, FEES_CARD, vaultCard(role), safetyCard(role)];
  if (role === "employee") return [PAYDAY_CARD, vaultCard(role), safetyCard(role)];
  return [SIP_CARD, PLANS_CARD, vaultCard(role), safetyCard(role)];
}

/** 4px progress segments: done ink, current cobalt, next sunken. Decorative. */
function Segments({ count, current }: { count: number; current: number }) {
  return (
    <ol aria-hidden className="flex gap-1">
      {Array.from({ length: count }, (_, i) => (
        <li
          key={i}
          className={cx("h-1 flex-1 rounded-xs", i < current ? "bg-ink" : i === current ? "bg-cobalt" : "bg-sunken")}
        />
      ))}
    </ol>
  );
}

export function OnboardingTour({ wallet, role, home, onLeave }: { wallet: string | undefined; role: Role; home: string; onLeave: (href: string) => void }) {
  const cards = cardsFor(role);
  const first = firstStepFor(role);
  const [index, setIndex] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const finale = index >= cards.length;
  const card = cards[Math.min(index, cards.length - 1)];

  // Each card change (and the first one) moves focus to its heading, so screen readers read it and
  // keyboard users continue from there.
  useEffect(() => {
    headingRef.current?.focus();
  }, [index]);

  // Reaching the first step counts as finished.
  useEffect(() => {
    if (finale) rememberTour(wallet, "done");
  }, [finale, wallet]);

  const go = (to: number) => setIndex(Math.max(0, Math.min(cards.length, to)));
  const skip = () => {
    rememberTour(wallet, "skipped");
    onLeave(home);
  };
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, select")) return;
    if (e.key === "ArrowRight" && !finale) {
      e.preventDefault();
      go(index + 1);
    } else if (e.key === "ArrowLeft" && index > 0) {
      e.preventDefault();
      go(index - 1);
    }
  };

  return (
    <section aria-labelledby={titleId} onKeyDown={onKey}>
      <Card variant="block">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 id={titleId} className="font-display text-title text-ink">
              {BRAND.name} in 60 seconds
            </h2>
            <p className="mt-1 text-small text-muted">
              {finale ? "All done" : `Card ${index + 1} of ${cards.length}`}
              <span className="sr-only">. Use the left and right arrow keys, or the Back and Next buttons, to move between cards.</span>
            </p>
          </div>
          {!finale && (
            <Button variant="ghost" size="sm" onClick={skip}>
              Skip tour
            </Button>
          )}
        </div>

        <div className="mt-4">
          <Segments count={cards.length + 1} current={index} />
        </div>

        {!finale ? (
          <div key={card.id} className="mt-6">
            <h3 ref={headingRef} tabIndex={-1} className="text-heading font-semibold text-ink outline-none">
              {card.title}
            </h3>
            <div className="mt-3">{card.body}</div>
          </div>
        ) : (
          <div key="first-step" className="mt-6">
            <h3 ref={headingRef} tabIndex={-1} className="text-heading font-semibold text-ink outline-none">
              First step
            </h3>
            <p className="mt-3 max-w-prose text-body text-ink">{first.text}</p>
            {first.xp && <p className="mt-2 text-small text-muted">You earn XP for regular buys. See it on your portfolio.</p>}
            <div className="mt-6 flex flex-wrap gap-3">
              <Button size="lg" onClick={() => onLeave(first.href)}>
                {first.label}
              </Button>
              {first.href !== home && (
                <Button size="lg" variant="secondary" onClick={() => onLeave(home)}>
                  Look around first
                </Button>
              )}
            </div>
          </div>
        )}

        {!finale && (
          <div className="mt-6 flex items-center justify-between gap-3 border-t border-line pt-4">
            <Button variant="secondary" size="lg" disabled={index === 0} onClick={() => go(index - 1)}>
              Back
            </Button>
            <Button size="lg" onClick={() => go(index + 1)}>
              {index === cards.length - 1 ? "Finish" : "Next"}
            </Button>
          </div>
        )}
      </Card>
    </section>
  );
}
