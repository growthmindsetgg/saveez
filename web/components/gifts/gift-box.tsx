"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { usePublicClient } from "wagmi";
import { AssetIcon, Button, Notice, Spinner, buttonClass, cx } from "@/components/ui";
import { BRAND } from "@/lib/brand";
import { ASSETS, EXPLORER, GIFT_BOX, assetByToken } from "@/lib/contracts";
import { fmtAsset, fmtUsdc } from "@/lib/format";
import { boughtParts, buildDeclineCall, buildOpenCall, type BoughtPart } from "@/lib/gifts/calls";
import { BOX_LABEL, KIND, pickToLegs, type MixLeg, type ResearchPick } from "@/lib/gifts/mix";
import type { Gift } from "@/lib/gifts/useGifts";
import { CASH, NETWORK_NAME } from "@/lib/network";
import { useTx } from "@/lib/useTx";
import { useSession } from "@/lib/useAccount";
import { GiftBurst } from "./gift-burst";

/** The three notices every gift screen carries. */
export function GiftNotices({ className = "" }: { className?: string }) {
  return (
    <ul className={cx("flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted", className)}>
      <li>{`On ${NETWORK_NAME}`}</li>
      <li>Only for people in eligible places outside the US</li>
      <li>Gifts may have tax rules where you live</li>
    </ul>
  );
}

/**
 * The box itself. Its motion comes from data-phase on the surrounding .gift-stage (globals.css).
 * Only the big box gets the confetti (seeded from the gift, so it is the same on every render); the
 * small one is a quiet icon in list rows and cards.
 */
export function GiftBoxArt({ small = false, seed }: { small?: boolean; seed?: string }) {
  return (
    <div className={cx("relative mx-auto", small ? "h-[60px] w-[66px]" : "h-[150px] w-[132px]")} aria-hidden>
      <div className={cx("absolute left-0 top-0 origin-top-left", small ? "scale-50" : "pt-[30px]")}>
        {/* Behind the box, so the pieces come up out of it rather than across its front. */}
        {!small && seed !== undefined && <GiftBurst seed={seed} />}
        <div className="gift-box">
          <div className="gift-body">
            <div className="gift-ribbon-v" />
          </div>
          <div className="gift-light" />
          <div className="gift-lid">
            <div className="gift-ribbon-v" />
            <div className="gift-bow" />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * When each revealed card starts (GF-1): 200ms after the confirmed open, then 50ms apart, so the
 * received amounts never wait for the show. Set as an inline animation-delay, which overrides any
 * delay in globals.css, so no CSS remap is needed. Under reduced motion every card fades in at once.
 * The transaction link has no delay at all.
 */
function cardDelay(i: number): number {
  return 200 + 50 * Math.max(0, i);
}

const delayStyle = (ms: number, reduced: boolean) => ({ animationDelay: reduced ? "0ms" : `${ms}ms` }) as CSSProperties;

const prefersReducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** "unknown": the gift was opened on chain but its receipt could not be read here, so no Retry is offered. */
type Phase = "idle" | "pending" | "opened" | "failed" | "unknown";

/** "One stock: Apple" style summary of a fixed mix. */
function MixList({ legs, usdc }: { legs: MixLeg[]; usdc?: bigint }) {
  return (
    <ul className="space-y-1.5">
      {legs.map((l) => {
        const a = assetByToken(l.token);
        return (
          <li key={l.token} className="flex items-center justify-between gap-3 text-small">
            <span className="flex min-w-0 items-center gap-2">
              <AssetIcon asset={a} size={24} />
              <span className="truncate">{a?.name ?? l.token}</span>
            </span>
            <span className="tabular-nums text-muted">
              {l.weightBps / 100}%{usdc !== undefined ? ` · $${fmtUsdc((usdc * BigInt(l.weightBps)) / 10_000n)}` : ""}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function boxTypeOf(g: Pick<Gift, "kind" | "legs">): string {
  if (g.kind === KIND.Research) return BOX_LABEL.research;
  return g.legs.length === 1 ? BOX_LABEL.one : "Mix";
}

/**
 * Opening a gift: a sheet (full height on phones) with the box. Tap Open, sign `open`, the box
 * wiggles calmly while the transaction runs, and only once it is confirmed the lid pops off, the
 * confetti bursts and one card per asset rises with the amount read from the confirmed receipt
 * (GiftPartBought logs). A failure settles the box with the reason and a Retry.
 */
export function OpenGiftSheet({ gift, from, message, onClose }: { gift: Gift; from: string; message?: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const tx = useTx();
  const publicClient = usePublicClient();
  const [phase, setPhase] = useState<Phase>("idle");
  const [parts, setParts] = useState<BoughtPart[]>([]);
  const [peek, setPeek] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [declineFailed, setDeclineFailed] = useState(false);
  const [error, setError] = useState<string>();
  const session = useSession();
  // Read once the receipt is in, right before the cards render.
  const [reduced, setReduced] = useState(false);
  const research = gift.kind === KIND.Research;
  const [pick, setPick] = useState<{ pick: ResearchPick | null; reason?: string; signIn?: boolean } | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  useEffect(() => {
    if (!research) return;
    let live = true;
    // The legs are given only to this gift's signed-in recipient (audit W-05).
    fetch(`/api/gifts/research?gift=${gift.id.toString()}`)
      .then(async (r) => {
        if (r.status === 401) return { pick: null, signIn: true, reason: "Sign in with your wallet first (the Sign in button at the top of the page) to see the research mix and open this gift." };
        const b = (await r.json()) as { pick?: ResearchPick | null; reason?: string };
        return { pick: b.pick ?? null, reason: b.reason };
      })
      .then((b) => live && setPick(b))
      .catch(() => live && setPick({ pick: null, reason: "Could not read the research right now." }));
    return () => {
      live = false;
    };
  }, [research, gift.id, session.signedIn]);

  const researchLegs = pick?.pick ? pickToLegs(pick.pick, (id) => ASSETS.find((a) => a.symbol === id)?.token) : null;
  const canOpen = !!GIFT_BOX && (!research || !!researchLegs);
  const busy = phase === "pending" || tx.state.busy;

  async function open() {
    if (!GIFT_BOX || !publicClient) return;
    setError(undefined);
    setDeclineFailed(false);
    setPhase("pending");
    let call;
    try {
      call = buildOpenCall(GIFT_BOX, gift.id, research ? (researchLegs ?? undefined) : undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : "This gift cannot be opened right now.");
      setPhase("failed");
      return;
    }
    const hash = await tx.run([call], "Opened into your vault.");
    if (typeof hash !== "string") {
      setPhase("failed");
      return;
    }
    try {
      const receipt = await publicClient.getTransactionReceipt({ hash });
      setParts(boughtParts(GIFT_BOX, gift.id, receipt.logs));
      setReduced(prefersReducedMotion());
      setPhase("opened");
    } catch {
      // The transaction is confirmed, so the gift IS opened. Never offer Retry: it would fail with "already opened".
      setPhase("unknown");
    }
  }

  async function decline() {
    if (!GIFT_BOX) return;
    setDeclineFailed(false);
    if (await tx.run([buildDeclineCall(GIFT_BOX, gift.id)], `Declined. The ${CASH.symbol} went back to the sender.`)) setDeclined(true);
    else setDeclineFailed(true);
  }

  // Close the dialog and tell the page at once, so the next gift always gets a fresh sheet.
  function close() {
    ref.current?.close();
    onClose();
  }

  const reason = error ?? tx.state.error;
  const announce =
    phase === "pending"
      ? "Opening into your vault. Confirm in your wallet."
      : phase === "opened"
        ? `Gift opened. ${parts.map((p) => `${fmtAsset(p.assetOut, assetByToken(p.asset)?.decimals ?? 18)} ${assetByToken(p.asset)?.name ?? "asset"}`).join(", ")} added to your vault.`
        : phase === "unknown"
          ? "The gift was opened. Its receipt could not be read here. Check your vault."
          : phase === "failed"
            ? `The gift did not open. ${reason ?? ""}`
            : declineFailed
              ? `The gift was not declined. ${reason ?? ""}`
              : declined
                ? "Gift declined."
                : "";

  return (
    <dialog
      ref={ref}
      className="gift-sheet"
      aria-labelledby="gift-sheet-title"
      onCancel={(e) => {
        // Escape never closes the sheet while the wallet or the transaction is still running.
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="flex min-h-full flex-col sm:min-h-0">
        <div className="flex items-center justify-between px-4 pb-1 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] sm:pt-3">
          <h2 id="gift-sheet-title" className="text-subhead font-semibold">
            A gift from {from}
          </h2>
          <Button variant="ghost" size="sm" onClick={close} disabled={busy}>
            Close
          </Button>
        </div>

        <div className="gift-stage flex-1 overflow-y-auto overflow-x-hidden px-5 pb-4 pt-2" data-phase={phase === "idle" || phase === "unknown" ? "still" : phase}>
          <div className="pt-6">
            <GiftBoxArt seed={String(gift.id)} />
          </div>
          <p className="figure mt-3 text-center text-display-2">${fmtUsdc(gift.usdc)}</p>
          <p className="mt-1 text-center text-caption text-muted">{boxTypeOf(gift)} · {CASH.symbol}, bought into your own vault when opened</p>
          {message && (
            <blockquote className="mx-auto mt-3 max-w-xs rounded-md bg-sunken px-3.5 py-2.5 text-center text-small italic text-ink">
              &ldquo;{message}&rdquo;
            </blockquote>
          )}

          {/* Before opening: what is inside. */}
          {phase !== "opened" && phase !== "unknown" && !declined && (
            <div className="mt-5 rounded-lg border border-line bg-surface p-4">
              {research ? (
                !pick ? (
                  <p className="flex items-center gap-2 text-small text-muted">
                    <Spinner /> Reading the latest approved research…
                  </p>
                ) : researchLegs && pick.pick ? (
                  <>
                    <MixList legs={researchLegs} usdc={gift.usdc} />
                    <p className="mt-3 text-caption text-muted">
                      Picked by {BRAND.name} research on {pick.pick.weekOf}, general research, not advice.
                    </p>
                  </>
                ) : (
                  <Notice tone="warn">
                    {pick.signIn
                      ? "Sign in with your wallet to see the research mix and open this gift. It is a free signature."
                      : `${pick.reason ?? "There is no approved research to pick from yet."} This box opens once an approved weekly report is available. You can also decline it.`}
                    {pick.signIn && (
                      <>
                        {" "}
                        <Button size="sm" variant="secondary" className="mt-2" disabled={session.busy} onClick={() => void session.signIn()}>
                          {session.busy ? "Check your wallet…" : "Sign in"}
                        </Button>
                        {session.error && (
                          <span role="alert" className="mt-1 block text-danger">
                            {session.error}
                          </span>
                        )}
                      </>
                    )}
                  </Notice>
                )
              ) : peek ? (
                <>
                  <MixList legs={gift.legs} usdc={gift.usdc} />
                  <p className="mt-2 text-caption text-muted">The mix is public on the chain; hiding it is only for the fun of opening.</p>
                </>
              ) : (
                <button type="button" className="min-h-11 w-full text-left text-small text-ink-soft" onClick={() => setPeek(true)}>
                  What is inside stays hidden until you open it. <span className="font-semibold text-ink underline">Peek anyway</span>
                </button>
              )}
            </div>
          )}

          {/* After the confirmed transaction: one card per asset, the real amounts from the receipt. */}
          {phase === "opened" && (
            <div className="mt-5 space-y-2">
              {parts.map((p, i) => {
                const a = assetByToken(p.asset);
                return (
                  <div
                    key={p.asset}
                    className="gift-card flex items-center justify-between gap-3 rounded-lg border border-line bg-surface p-4"
                    style={delayStyle(cardDelay(i), reduced)}
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <AssetIcon asset={a} size={32} />
                      <span className="min-w-0">
                        <span className="block truncate text-small font-semibold">{a?.name ?? p.asset}</span>
                        <span className="block text-caption text-muted">${fmtUsdc(p.usdcIn)} of {CASH.symbol}</span>
                      </span>
                    </span>
                    <span className="figure text-right text-subhead">
                      {fmtAsset(p.assetOut, a?.decimals ?? 18)} <span className="text-caption font-medium text-muted">{a?.symbol}</span>
                    </span>
                  </div>
                );
              })}
              {tx.state.hash && (
                <p className="gift-summary pt-1 text-center text-small">
                  <a className="font-semibold text-brand-ink underline underline-offset-2" href={`${EXPLORER}/tx/${tx.state.hash}`} target="_blank" rel="noreferrer">
                    View transaction
                  </a>
                </p>
              )}
            </div>
          )}

          {phase === "unknown" && <Notice tone="grow">The gift was opened. Its receipt could not be read here, so check your vault for the new assets.</Notice>}
          {(phase === "failed" || declineFailed) && reason && (
            <p className="mt-4 rounded-lg bg-danger-soft px-3.5 py-3 text-small text-danger" role="alert">
              {reason}
              {!error && tx.state.blocked === "attestation" && (
                <>
                  {" "}
                  <Link href="/start" className="font-semibold underline underline-offset-4">
                    Confirm on the start page
                  </Link>
                </>
              )}
            </p>
          )}
          {declined && <Notice tone="grow">Declined. The {CASH.symbol} went back to the sender.</Notice>}

          <p className="sr-only" role="status" aria-live="polite">
            {announce}
          </p>
        </div>

        {/* Actions in thumb reach. */}
        <div className="sticky bottom-0 border-t border-line bg-surface px-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-3">
          {phase === "opened" || phase === "unknown" ? (
            <div className="grid grid-cols-2 gap-2">
              <Link href="/dashboard" className={buttonClass("secondary", "md")}>
                View in my vault
              </Link>
              <Button onClick={close}>Done</Button>
            </div>
          ) : declined ? (
            <Button className="w-full" onClick={close}>
              Done
            </Button>
          ) : (
            <div className="grid grid-cols-[1fr_2fr] gap-2">
              <Button variant="secondary" onClick={decline} disabled={busy}>
                Decline
              </Button>
              <Button onClick={open} disabled={busy || !canOpen}>
                {busy ? (
                  <>
                    <Spinner /> Opening into your vault…
                  </>
                ) : phase === "failed" ? (
                  "Retry"
                ) : (
                  "Open"
                )}
              </Button>
            </div>
          )}
          <GiftNotices className="mt-3 justify-center" />
        </div>
      </div>
    </dialog>
  );
}
