"use client";

import { useEffect, useRef, useState, type AnimationEvent } from "react";
import { erc20Abi } from "viem";
import { usePublicClient } from "wagmi";
import { AssetSelect } from "@/components/asset-select";
import { AssetIcon, Button, Card, Chip, Field, FieldLabel, Notice, ReviewPanel, Segmented, TxStatus, cx, INPUT_TEXT } from "@/components/ui";
import { SuccessCheck } from "@/components/fx/game-ui";
import { BRAND } from "@/lib/brand";
import { CASH, NETWORK_NAME } from "@/lib/network";
import { ASSETS, ADDR, GIFT_BOX, type Address } from "@/lib/contracts";
import { fmtUsdc, shortAddr } from "@/lib/format";
import { readMoney } from "@/lib/money-input";
import { buildCreateCalls, createdGiftId } from "@/lib/gifts/calls";
import {
  BOX_LABEL,
  EXPIRY_DAYS,
  MAX_LEGS,
  MESSAGE_MAX,
  amountProblem,
  expiryFrom,
  mixProblem,
  oneStockMix,
  ratiosToBps,
  recipientQuery,
  surpriseMix,
  type BoxType,
  type ExpiryDays,
  type MixLeg,
} from "@/lib/gifts/mix";
import { searchPeople, useNames, useSession, type Person } from "@/lib/useAccount";
import { useTx } from "@/lib/useTx";
import { GiftNotices } from "./gift-box";

type Recipient = { wallet: Address; uid: string | null; username: string | null };

/** The cash token's name in the copy (USDG). */
const USDC_WORD = CASH.symbol;

/** Text inputs on this form match Field: Flat, 1px functional edge, ink edge on focus (the global focus ring stays). */
const INPUT_CLASS = "rounded-md border border-line-strong bg-surface text-ink transition-colors duration-150 placeholder:text-faint hover:border-ink-soft focus:border-ink";

/** Wobbles an element once (not enough in the wallet). Called from the person's own edit only. */
function shake(el: HTMLElement | null) {
  if (!el) return;
  el.classList.remove("fx-shake");
  void el.offsetWidth;
  el.classList.add("fx-shake");
}
const endShake = (e: AnimationEvent<HTMLDivElement>) => {
  if (e.target === e.currentTarget) e.currentTarget.classList.remove("fx-shake");
};

/** "@name" when the recipient has a SaveEZ name, else the short wallet address. */
function recipientLabel(r: Recipient): string {
  return r.username ? `@${r.username}` : shortAddr(r.wallet);
}

/** Pick the recipient by SaveEZ ID (or name) through /api/people, or paste a wallet address. */
function RecipientPicker({ me, value, onChange }: { me?: string; value: Recipient | null; onChange: (r: Recipient | null) => void }) {
  const session = useSession();
  const [q, setQ] = useState("");
  const [people, setPeople] = useState<Person[]>([]);
  const [hint, setHint] = useState<string>();
  const [busy, setBusy] = useState(false);
  const names = useNames([value?.wallet]);
  const parsed = recipientQuery(q);
  const canSearch = session.configured && session.signedIn;

  async function find() {
    setHint(undefined);
    setPeople([]);
    if (parsed.kind === "wallet" && !canSearch) {
      if (me && parsed.q === me.toLowerCase()) return setHint("That is your own wallet. Gifts go to someone else.");
      return onChange({ wallet: parsed.q as Address, uid: null, username: null });
    }
    if (parsed.kind === "none") return setHint("Type a SaveEZ ID like EZ-7K3F9Q2M, a name, or a wallet address.");
    setBusy(true);
    try {
      const r = await searchPeople(parsed.q);
      setPeople(r.people);
      if (r.hint) setHint(r.hint);
      else if (r.people.length === 0) setHint(parsed.kind === "wallet" ? "No SaveEZ profile for that wallet. You can still send to it." : "Nobody found with that ID or name.");
    } catch (e) {
      setHint(e instanceof Error ? e.message : "Search failed.");
    } finally {
      setBusy(false);
    }
  }

  if (value) {
    const name = value.username ? `@${value.username}` : names.nameOf(value.wallet) ? `@${names.nameOf(value.wallet)}` : null;
    const uid = value.uid ?? names.idOf(value.wallet);
    return (
      <div>
        <FieldLabel htmlFor="gift-recipient-done" label="To" />
        <div id="gift-recipient-done" className="mt-1.5 flex items-center justify-between gap-3 rounded-md border border-line bg-sunken px-3.5 py-2.5">
          <div className="min-w-0">
            <div className="truncate text-small font-semibold text-ink">{name ?? "Wallet without a SaveEZ name"}</div>
            <div className="truncate text-caption text-muted">
              {uid ? <span className="font-mono">{uid} · </span> : null}
              <span className="font-mono">{value.wallet}</span>
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={() => onChange(null)}>
            Change
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <FieldLabel htmlFor="gift-recipient" label="To" tip={`Their ${BRAND.name} ID is in their account menu. A wallet address works too.`} />
      <div className="mt-1.5 flex gap-2">
        <input
          id="gift-recipient"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), find())}
          placeholder={canSearch ? "EZ-7K3F9Q2M, @name or 0x..." : "0x... wallet address"}
          autoComplete="off"
          spellCheck={false}
          className={cx("min-h-12 w-full min-w-0 px-3.5", INPUT_CLASS, INPUT_TEXT)}
        />
        <Button variant="secondary" className="min-h-12" onClick={find} disabled={busy || !q.trim()}>
          {busy ? "Finding…" : "Find"}
        </Button>
      </div>
      {!session.loading && session.configured && !session.signedIn && (
        <p className="mt-1.5 text-caption text-muted">
          To look someone up by {BRAND.name} ID,{" "}
          <button type="button" className="font-semibold text-ink underline" onClick={() => session.signIn()} disabled={session.busy}>
            sign in with your wallet
          </button>{" "}
          (a free signature). A wallet address works without it.
        </p>
      )}
      {!session.loading && !session.configured && (
        <p className="mt-1.5 text-caption text-muted">Paste the recipient&apos;s wallet address.</p>
      )}
      {hint && (
        <p className="mt-1.5 text-caption text-muted" aria-live="polite">
          {hint}
        </p>
      )}
      {people.length > 0 && (
        <ul className="mt-2 divide-y divide-line-soft overflow-hidden rounded-md border border-line bg-surface">
          {people.map((p) => (
            <li key={p.wallet}>
              <button
                type="button"
                className="flex min-h-11 w-full items-center justify-between gap-3 px-3.5 py-2 text-left hover:bg-hover"
                onClick={() => onChange({ wallet: p.wallet as Address, uid: p.uid, username: p.username })}
              >
                <span className="min-w-0">
                  <span className="block truncate text-small font-medium">{p.username ? `@${p.username}` : "No name yet"}</span>
                  <span className="block truncate font-mono text-caption text-muted">
                    {p.uid ?? ""} · {shortAddr(p.wallet)}
                  </span>
                </span>
                <span className="text-caption font-semibold text-brand-ink">Choose</span>
              </button>
            </li>
          ))}
          {parsed.kind === "wallet" && !people.some((p) => p.wallet.toLowerCase() === parsed.q) && (
            <li>
              <button type="button" className="min-h-11 w-full px-3.5 py-2 text-left text-small hover:bg-hover" onClick={() => onChange({ wallet: parsed.q as Address, uid: null, username: null })}>
                Send to {shortAddr(parsed.q)} anyway
              </button>
            </li>
          )}
        </ul>
      )}
      {people.length === 0 && parsed.kind === "wallet" && canSearch && hint && (
        <Button variant="ghost" size="sm" className="mt-1" onClick={() => onChange({ wallet: parsed.q as Address, uid: null, username: null })}>
          Send to {shortAddr(parsed.q)}
        </Button>
      )}
    </div>
  );
}

/** My mix: tap assets (up to 6) and give each a share; the shares become whole percents adding to 100%. */
function MixPicker({ ratios, onChange }: { ratios: Record<string, string>; onChange: (r: Record<string, string>) => void }) {
  const chosen = Object.keys(ratios);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Assets in the mix">
        {ASSETS.map((a) => {
          const on = a.symbol in ratios;
          const full = !on && chosen.length >= MAX_LEGS;
          return (
            <Chip
              key={a.symbol}
              active={on}
              disabled={full}
              onClick={() => {
                const next = { ...ratios };
                if (on) delete next[a.symbol];
                else next[a.symbol] = "";
                onChange(next);
              }}
            >
              <AssetIcon asset={a} size={20} />
              {a.name}
            </Chip>
          );
        })}
      </div>
      <p className="text-caption text-muted">
        {chosen.length} of up to {MAX_LEGS}. Leave the shares empty to split evenly.
      </p>
      {chosen.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {chosen.map((symbol) => (
            <Field
              key={symbol}
              label={`${ASSETS.find((a) => a.symbol === symbol)?.name ?? symbol} share`}
              inputMode="decimal"
              placeholder="even"
              suffix="%"
              value={ratios[symbol]}
              onChange={(e) => onChange({ ...ratios, [symbol]: e.target.value.replace(/[^0-9.]/g, "") })}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function legsFromRatios(ratios: Record<string, string>) {
  const entries = Object.entries(ratios);
  if (entries.length === 0) return { legs: null, error: "Pick at least one asset." };
  const typed = entries.some(([, v]) => v.trim() !== "");
  const parts = entries.map(([symbol, v]) => ({
    token: ASSETS.find((a) => a.symbol === symbol)!.token,
    ratio: typed ? Number(v) : 1,
  }));
  if (typed && parts.some((p) => !(p.ratio > 0))) return { legs: null, error: "Give every chosen asset a share above zero, or leave them all empty." };
  const r = ratiosToBps(parts);
  return r.ok ? { legs: r.value, error: null } : { legs: null, error: r.error };
}

/** One summary line per part, with the cash each buys (rounded the way the contract splits it). */
function MixPreview({ legs, amount }: { legs: MixLeg[]; amount: bigint }) {
  return (
    <ul className="space-y-1">
      {legs.map((l) => {
        const a = ASSETS.find((x) => x.token.toLowerCase() === l.token.toLowerCase());
        return (
          <li key={l.token} className="flex items-center justify-between gap-3 text-small">
            <span className="flex items-center gap-2">
              <AssetIcon asset={a} size={20} />
              {a?.name}
            </span>
            <span className="tabular-nums text-muted">
              {l.weightBps / 100}%{amount > 0n ? ` · $${fmtUsdc((amount * BigInt(l.weightBps)) / 10_000n)}` : ""}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Send a gift: recipient, amount (1 to 500 USDG), box type, optional message and expiry, then
 * one signature flow (approve if needed, then GiftBox.create) through lib/useTx.ts.
 */
export function SendGift({
  me,
  walletUsdc,
  walletReady = true,
  onSent,
  initial = {},
}: {
  me?: Address;
  walletUsdc: bigint;
  /** False while the wallet's balance has not been read: an unread balance is never treated as zero. */
  walletReady?: boolean;
  onSent?: () => void;
  /** Amount and box type from a link (the chat's gift card), see giftLinkPrefill. */
  initial?: { usdc?: string; box?: BoxType };
}) {
  const tx = useTx();
  const publicClient = usePublicClient();
  const session = useSession();
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [amt, setAmt] = useState(initial.usdc ?? "5");
  const [type, setType] = useState<BoxType>(initial.box ?? "one");
  const [single, setSingle] = useState(ASSETS[0].symbol);
  const [ratios, setRatios] = useState<Record<string, string>>({});
  const [surprise, setSurprise] = useState<MixLeg[]>(() => (initial.box === "surprise" ? surpriseMix(ASSETS.map((a) => a.token)) : []));
  const [hideSurprise, setHideSurprise] = useState(false);
  const [message, setMessage] = useState("");
  const [days, setDays] = useState<ExpiryDays>(30);
  const [research, setResearch] = useState<{ ready: boolean; weekOf?: string; reason?: string } | null>(null);
  const [sent, setSent] = useState<{ id: bigint | null; note?: string } | null>(null);
  // True once the gift transaction is confirmed on chain (not on submit): drives the check mark.
  // No confetti here: sending is a routine money action; a first gift's badge gets its own toast.
  const [confirmed, setConfirmed] = useState(false);
  const sendingRef = useRef(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/gifts/research")
      .then((r) => r.json())
      .then((b) => live && setResearch({ ready: b?.ready === true, weekOf: typeof b?.weekOf === "string" ? b.weekOf : undefined, reason: typeof b?.reason === "string" ? b.reason : undefined }))
      .catch(() => live && setResearch({ ready: false, reason: "Could not read the research right now." }));
    return () => {
      live = false;
    };
  }, []);

  const amountIn = readMoney(amt);
  const amount = amountIn.value;
  const knownWallet = me && walletReady ? walletUsdc : undefined;
  const amountError = amountIn.error ?? (amt.trim() ? amountProblem(amount, knownWallet) : null);
  const amountShake = useRef<HTMLDivElement>(null);
  const mine = legsFromRatios(ratios);
  const legs: MixLeg[] | "research" | null =
    type === "one"
      ? oneStockMix(ASSETS.find((a) => a.symbol === single)!.token)
      : type === "mix"
        ? mine.legs
        : type === "surprise"
          ? surprise.length
            ? surprise
            : null
          : research?.ready
            ? "research"
            : null;
  const mixError = type === "mix" ? mine.error : type === "surprise" && !surprise.length ? "Shuffle to pick a surprise." : legs && legs !== "research" ? mixProblem(legs) : null;
  const messageNeedsSignIn = message.trim() !== "" && session.configured && !session.signedIn;
  const problem = !GIFT_BOX
    ? "Gift boxes are not deployed on this network."
    : !me
      ? "Connect your wallet first."
      : !walletReady
        ? "Loading your balances…"
        : !recipient
          ? "Choose who the gift is for."
          : (amountIn.error ?? amountProblem(amount, walletUsdc) ?? mixError ?? (legs ? null : (research?.reason ?? "There is no approved research to pick from yet.")));

  function pickType(t: BoxType) {
    setType(t);
    if (t === "surprise" && surprise.length === 0) setSurprise(surpriseMix(ASSETS.map((a) => a.token)));
  }

  async function send() {
    if (problem || !GIFT_BOX || !me || !recipient || !legs || !publicClient || tx.state.busy || sendingRef.current) return;
    // One gift at a time, from the click until the message is saved: a second click can never send a second gift.
    sendingRef.current = true;
    setSending(true);
    try {
      await sendOne(GIFT_BOX, me, recipient, legs, publicClient);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  async function sendOne(GIFT_BOX_ADDR: Address, me: Address, recipient: Recipient, legs: MixLeg[] | "research", publicClient: NonNullable<ReturnType<typeof usePublicClient>>) {
    const GIFT_BOX = GIFT_BOX_ADDR;
    // Read before the form is cleared below.
    const text = message.trim();
    setSent(null);
    setConfirmed(false);
    let calls;
    try {
      const allowance = await publicClient.readContract({ address: ADDR.usdc, abi: erc20Abi, functionName: "allowance", args: [me, GIFT_BOX] });
      calls = buildCreateCalls({
        giftBox: GIFT_BOX,
        usdc: ADDR.usdc,
        sender: me,
        recipient: recipient.wallet,
        amount,
        expiresAt: expiryFrom(Math.floor(Date.now() / 1000), days),
        mix: legs,
        allowance,
      });
    } catch (e) {
      tx.reset();
      setSent({ id: null, note: e instanceof Error ? e.message : "Could not prepare the gift." });
      return;
    }
    const hash = await tx.run(calls, "Gift sent. It waits in the gift box until they open it.");
    if (typeof hash !== "string") return;
    // The receipt is confirmed at this point: show the check before the (slower) message save.
    setConfirmed(true);
    // The gift is wrapped: clear the form now, before the slower receipt and message steps (audit R2-C10, I-11).
    setMessage("");
    setRecipient(null);
    setAmt("");
    let id: bigint | null = null;
    try {
      id = createdGiftId(GIFT_BOX, (await publicClient.getTransactionReceipt({ hash })).logs);
    } catch {
      /* the gift exists on chain either way; only the message needs the id */
    }
    let note: string | undefined;
    if (text && id !== null) {
      // The server reads the gift from the chain first. A node a block behind answers "does not exist",
      // so a 404 is tried again a few times before giving up.
      let res: Response | null = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt > 0) await new Promise((r) => setTimeout(r, 2000));
        res = await fetch("/api/gifts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: id.toString(), message: text }) }).catch(() => null);
        if (res && res.status !== 404) break;
      }
      if (!res || !res.ok) {
        const body = res ? ((await res.json().catch(() => ({}))) as { error?: string }) : {};
        note = `The gift is sent, but the message was not saved: ${body.error ?? "network error"}`;
      }
    }
    setSent({ id, note });
    onSent?.();
  }

  return (
    <Card title="Send a gift" tip={`Your ${CASH.symbol} waits in the gift box contract until they open it. Then it buys the mix straight into their own vault. Until then you can take it back.`}>
      <div className="space-y-5">
        <RecipientPicker me={me} value={recipient} onChange={setRecipient} />

        <div ref={amountShake} onAnimationEnd={endShake}>
          <Field
            label="Amount"
            inputMode="decimal"
            suffix={USDC_WORD}
            value={amt}
            onChange={(e) => {
              // Typed as it comes: a minus sign or a letter shows its own message instead of being silently dropped.
              const next = e.target.value;
              // Shake only when this edit crosses into "more than the wallet holds", never from a balance refresh.
              const over = (v: bigint) => !!me && walletReady && v > 0n && v > walletUsdc;
              if (over(readMoney(next).value) && !over(amount)) shake(amountShake.current);
              setAmt(next);
              setConfirmed(false);
            }}
            aria-invalid={!!amountError || undefined}
            hint={
              amountError ? (
                <span role="alert" className="text-danger">
                  {amountError}
                </span>
              ) : me ? (
                `1 to 500. In your wallet: ${walletReady ? `$${fmtUsdc(walletUsdc)}` : "…"}`
              ) : (
                `1 to 500 ${USDC_WORD}.`
              )
            }
          />
        </div>

        <div>
          {/* Chips in a 2 by 2 grid on phones, so the four labels never get cut off. */}
          <span className="text-small font-medium text-ink-soft" id="gift-box-type">
            Box
          </span>
          <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-labelledby="gift-box-type">
            {(["one", "mix", "surprise", "research"] as BoxType[]).map((t) => (
              <Chip key={t} active={type === t} onClick={() => pickType(t)}>
                <span className="w-full text-center">{BOX_LABEL[t]}</span>
              </Chip>
            ))}
          </div>
          <div className="mt-3">
            {type === "one" && <AssetSelect label="Stock" assets={ASSETS} value={single} onChange={setSingle} />}
            {type === "mix" && <MixPicker ratios={ratios} onChange={setRatios} />}
            {type === "surprise" && (
              <div className="space-y-3 rounded-lg bg-sunken p-4">
                <p className="text-small text-ink-soft">A random mix of 2 to 4 assets with random shares, picked now in your browser.</p>
                {hideSurprise ? <p className="text-small text-muted">Hidden: a surprise for you too.</p> : <MixPreview legs={surprise} amount={amount} />}
                <div className="flex flex-wrap items-center gap-2">
                  <Chip onClick={() => setSurprise(surpriseMix(ASSETS.map((a) => a.token)))}>Shuffle</Chip>
                  <Chip active={hideSurprise} onClick={() => setHideSurprise((h) => !h)}>
                    {hideSurprise ? "Show me the mix" : "Keep it a surprise for me too"}
                  </Chip>
                </div>
              </div>
            )}
            {type === "research" && (
              <div className="rounded-lg bg-sunken p-4 text-small text-ink-soft">
                {research?.ready ? (
                  <>
                    The mix is picked from the newest approved {BRAND.name} weekly research at the moment they open it, from the researched assets. They see the
                    mix when they open it.
                    <p className="mt-2 text-caption text-muted">
                      Research ready{research.weekOf ? ` (week of ${research.weekOf})` : ""}. General research, not advice.
                    </p>
                  </>
                ) : research ? (
                  (research.reason ?? "There is no approved research yet.")
                ) : (
                  "Reading the latest approved research…"
                )}
              </div>
            )}
            {type === "mix" && mixError && Object.keys(ratios).length > 0 && (
              <p className="mt-2 text-caption text-danger" role="alert">
                {mixError}
              </p>
            )}
            {type === "mix" && mine.legs && (
              <div className="mt-3 rounded-lg bg-sunken p-4">
                <MixPreview legs={mine.legs} amount={amount} />
              </div>
            )}
          </div>
        </div>

        <div>
          <FieldLabel htmlFor="gift-message" label="Message (optional)" />
          <textarea
            id="gift-message"
            maxLength={MESSAGE_MAX}
            rows={2}
            value={message}
            disabled={!session.configured}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={session.configured ? "Happy birthday" : "Messages are not available right now"}
            className={cx("mt-1.5 w-full resize-none px-3.5 py-3 disabled:opacity-60", INPUT_CLASS, INPUT_TEXT)}
          />
          <div className="mt-1.5 flex justify-between text-caption text-muted">
            <span>{session.configured ? "Only you and the recipient can read it." : ""}</span>
            <span className="tabular-nums">
              {message.length}/{MESSAGE_MAX}
            </span>
          </div>
        </div>

        <Segmented<string>
          label="If it is not opened, it comes back to you after"
          value={String(days)}
          onChange={(v) => setDays(Number(v) as ExpiryDays)}
          options={EXPIRY_DAYS.map((d) => ({ value: String(d), label: `${d} days` }))}
        />

        {/* The commit pattern (DECISIONS 3): what you send, to whom, the fee, then ONE primary button. */}
        <ReviewPanel
          title="Review"
          items={[
            { label: "You send", value: amount > 0n ? `$${fmtUsdc(amount)} ${USDC_WORD}` : "Enter an amount", emphasis: true },
            { label: "To", value: recipient ? recipientLabel(recipient) : "Choose who it is for" },
            {
              label: "They receive",
              value:
                amount > 0n
                  ? `$${fmtUsdc(amount)} of ${type === "research" ? "research-picked assets" : "assets"}`
                  : type === "research"
                    ? "Research-picked assets"
                    : "Assets in this box",
              hint: "Bought into their own vault when they open it",
            },
            { label: "Fee", value: "Free", tip: `No ${BRAND.name} fee. Network gas is paid in ETH.` },
            { label: "If not opened", value: `Back to you after ${days} days`, hint: "You can take it back any time before then" },
            { label: "Network", value: NETWORK_NAME },
          ]}
        />

        {messageNeedsSignIn ? (
          <Button className="w-full" size="lg" onClick={() => session.signIn()} disabled={session.busy}>
            {session.busy ? "Signing in…" : "Sign in to attach the message"}
          </Button>
        ) : (
          <Button className="w-full" size="lg" onClick={send} disabled={!!problem || tx.state.busy || sending}>
            {tx.state.busy || sending ? "Sending…" : amount > 0n ? `Send $${fmtUsdc(amount)} gift` : "Send gift"}
          </Button>
        )}
        {problem && recipient && <p className="text-center text-caption text-muted">{problem}</p>}
        <TxStatus state={tx.state} />
        {sent?.note && <Notice tone="warn">{sent.note}</Notice>}
        {confirmed && !tx.state.busy && (
          <div className="flex items-center gap-3 rounded-lg border border-line bg-surface px-4 py-3" role="status">
            <SuccessCheck size={40} />
            <div className="text-small">
              <div className="font-semibold text-ink">Gift sent</div>
              <div className="text-muted">
                {sent?.id != null ? `Gift number ${sent.id.toString()} is wrapped. ` : ""}They will see it under Gifts and on their Portfolio.
              </div>
            </div>
          </div>
        )}
        <GiftNotices />
      </div>
    </Card>
  );
}
