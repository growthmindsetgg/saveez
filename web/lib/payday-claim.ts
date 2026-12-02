import { assetForUsdc } from "./format.ts";
import { afterPoolFee, isPoolFee, minOutAfterPoolFee } from "./pool-fee.ts";

/**
 * The invested part of a payday claim, line by line (WP-C, audit P-01 / P-02). Pure, tested in payday-claim.test.ts.
 *
 * Payroll._claim takes one minimum per line and uses it as given (only the emergency leg works its own out on
 * chain), so a line with money and a minimum of 0 is a buy with no protection. A line is therefore either
 * `ready` (price and pool fee read, minimum above zero) or it is waiting, and a claim with a waiting line is
 * never sent. Claiming it all as cash has no line at all and never waits.
 */

/** Slippage the claim allows on each invested line, in basis points (the same 1% as before). */
export const CLAIM_SLIPPAGE_BPS = 100;

export type ClaimLineInput = {
  usdc: bigint;
  /** Oracle price, 8 decimals. Undefined while it has not been read. */
  price: bigint | undefined;
  decimals: number;
  /** PriceGuard.poolFeeOf in millionths. Undefined while unread. */
  poolFee: number | undefined;
  /** SIP fee in basis points, taken only on the every-payday plan. */
  sipFeeBps: bigint;
  recurring: boolean;
  slippageBps?: number;
};

export type ClaimLineMath = {
  /** Cash put into this line, before the SaveEZ fee. */
  usdc: bigint;
  fee: bigint;
  /** What the line should deliver after the SaveEZ fee and the pool fee, at today's price. */
  est: bigint;
  /** The least the line may accept. 0n only when `ready` is false or `usdc` is 0. */
  min: bigint;
  /** Price and pool fee are known, so `min` can be trusted. */
  ready: boolean;
};

export function claimLineMath(i: ClaimLineInput): ClaimLineMath {
  const fee = i.recurring ? (i.usdc * i.sipFeeBps) / 10_000n : 0n;
  const net = i.usdc - fee;
  const ready = !!i.price && i.price > 0n && isPoolFee(i.poolFee);
  if (!ready || i.usdc === 0n) return { usdc: i.usdc, fee, est: 0n, min: 0n, ready };
  const quote = assetForUsdc(net, i.price!, i.decimals);
  return {
    usdc: i.usdc,
    fee,
    est: afterPoolFee(quote, i.poolFee!),
    min: minOutAfterPoolFee(quote, i.poolFee!, i.slippageBps ?? CLAIM_SLIPPAGE_BPS),
    ready,
  };
}

export type ClaimGate =
  /** The claim may be sent. `stale` names stocks whose reference price PriceGuard would not accept now (info only). */
  | { kind: "go"; stale: string[] }
  /** A line has money but no price or pool fee yet: wait, or claim it all as cash. */
  | { kind: "waiting-price" }
  /** The pool fee could not be read at all (not the same as still loading). */
  | { kind: "fee-failed" };

/**
 * Whether the invested part of a claim may be sent now. `lines` are the invested lines.
 * With the emergency rule on, Payroll works out that leg's minimum itself, so the chosen lines never wait.
 *
 * A stale reference price does NOT block (audit R2-C04): a payday claim line only uses the caller's own minimum
 * and never calls PriceGuard (only the emergency leg does), so a weekend claim works like a weekend one-time buy.
 * The minimum is worked out from the last price; if the pool is further off than the allowed 1%, the buy simply
 * does not fill and that part is paid as cash. The page says so in a note.
 */
export function claimGate(
  lines: readonly { symbol: string; usdc: bigint; ready: boolean; priceOk: boolean | undefined }[],
  emergency: boolean,
  feeFailed = false,
): ClaimGate {
  if (emergency) return { kind: "go", stale: [] };
  const money = lines.filter((l) => l.usdc > 0n);
  if (money.some((l) => !l.ready)) return feeFailed ? { kind: "fee-failed" } : { kind: "waiting-price" };
  return { kind: "go", stale: money.filter((l) => l.priceOk === false).map((l) => l.symbol) };
}

/** Sentence for a gate that blocks, or undefined. */
export function claimGateReason(g: ClaimGate): string | undefined {
  if (g.kind === "waiting-price") return "Waiting for the price of the stocks you chose. You can claim it all as cash instead.";
  if (g.kind === "fee-failed") return "Could not read the exchange fee, so the invested part cannot be sent. Reload the page, or claim it all as cash.";
  return undefined;
}

/** A note (not a block) for a claim whose reference price is old, or undefined. */
export function claimStaleNote(g: ClaimGate): string | undefined {
  if (g.kind !== "go" || g.stale.length === 0) return undefined;
  return `The reference price for ${g.stale.join(", ")} is old (usually the market is closed). Your minimum uses the last price. If the pool is further off than that, that part is paid to you as cash instead.`;
}

/** What a claim receipt says about one invested line (from the Payroll SipBought / SipSkipped logs). */
export type ClaimOutcome = { bought: number; skipped: number };

/** One sentence for the person after a claim, or undefined when nothing was skipped. */
export function claimOutcomeNote(o: ClaimOutcome, cash: string): string | undefined {
  if (o.skipped === 0) return undefined;
  return o.bought === 0
    ? `Your share was paid as ${cash} because the price moved. Nothing was bought.`
    : `Part of your share was paid as ${cash} because the price moved. The rest was bought.`;
}

/** The decoded Payroll events of one claim transaction, as the summary needs them. */
export type ClaimEvent =
  | { eventName: "Claimed"; args: { runId: bigint; recipient: string; usdcPaid: bigint; sipUsdc: bigint; emergencyTriggered: boolean } }
  | { eventName: "SipBought"; args: { runId: bigint; asset: string; usdcIn: bigint; assetOut: bigint } }
  | { eventName: "SipSkipped"; args: { runId: bigint; asset: string; sipUsdc: bigint } };

export type ClaimSummary = {
  /** Cash that went to the recipient (the cash part plus any share that could not be bought). */
  cashPaid: bigint;
  recipient?: string;
  /** What the buys took in, before the SaveEZ fee. */
  invested: bigint;
  bought: { asset: string; usdcIn: bigint; assetOut: bigint }[];
  /** Shares whose buy did not fill, so they were paid as cash. */
  skipped: { asset: string; usdc: bigint }[];
  skippedTotal: bigint;
  emergency: boolean;
  /** The Claimed event was found: the numbers come from the chain, not from the page. */
  confirmed: boolean;
};

/** Builds the "Pay claimed" summary of run `runId` from its receipt events. Pure. */
export function summarizeClaim(runId: bigint, events: readonly ClaimEvent[]): ClaimSummary {
  const mine = events.filter((e) => e.args.runId === runId);
  const claimed = mine.find((e): e is Extract<ClaimEvent, { eventName: "Claimed" }> => e.eventName === "Claimed");
  const bought = mine.flatMap((e) => (e.eventName === "SipBought" ? [{ asset: e.args.asset, usdcIn: e.args.usdcIn, assetOut: e.args.assetOut }] : []));
  const skipped = mine.flatMap((e) => (e.eventName === "SipSkipped" ? [{ asset: e.args.asset, usdc: e.args.sipUsdc }] : []));
  return {
    cashPaid: claimed?.args.usdcPaid ?? 0n,
    recipient: claimed?.args.recipient,
    invested: bought.reduce((a, b) => a + b.usdcIn, 0n),
    bought,
    skipped,
    skippedTotal: skipped.reduce((a, b) => a + b.usdc, 0n),
    emergency: claimed?.args.emergencyTriggered ?? false,
    confirmed: !!claimed,
  };
}
