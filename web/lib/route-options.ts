import type { RouterId, RouterQuote } from "./server/aggregator/types.ts";
import { rateLabel } from "../components/markets/format.ts";

/**
 * The route picker's model (components/markets/route-picker.tsx), pure so it is tested
 * (route-options.test.ts). It turns one size's venue quotes into route cards for the amount the person
 * typed, best return first, and decides which routes can be picked.
 *
 * Selectable routes are only the ones SaveEZ builds itself:
 * - "saveez": SipRouter into the person's vault from the asset's fixed Uniswap v3 pool. On mainnet that
 *   pool is the pinned v3 pool the aggregator quotes on chain (`uniswap-v3`, the same address for every
 *   SaveEZ asset, checked in route-options.test.ts), so its live quote is this route's estimate.
 *   Without a live quote (testnet, or the pool quote failed) the estimate comes from the oracle price.
 * - "kyberswap" and "paraswap" (Velora): only while Markets buying is on, the token has a recent
 *   Chainlink reference, and nothing else blocks it (for example: Invest needs an existing vault).
 * Everything else (LI.FI, Relay, OpenOcean, 0x, 1inch, the direct v4 pool) is shown to compare only.
 *
 * Quotes are asked at a fixed ladder size (lib/server/aggregator/sizes.ts, audit A-04), so each
 * estimate is scaled to the typed amount. That is why every figure is labelled "Estimated"; the
 * minimum the buy accepts is set when the transaction is built.
 */

export type RouteId = "saveez" | RouterId;
export type RouteRole = "saveez" | "buildable" | "compare";

export type RouteQuote = Pick<RouterQuote, "router" | "routerName" | "ok" | "reason" | "usdgIn" | "amountOut" | "buildable" | "feeNote" | "gasUsd">;

export type RouteOption = {
  id: RouteId;
  name: string;
  role: RouteRole;
  /** Estimated tokens out for the typed amount, base units. */
  amountOut: bigint;
  /** "live": a venue's quote, scaled to the amount. "price": from the oracle price (no live quote). */
  basis: "live" | "price";
  /** amountOut at the token's reference price, in USD. */
  usdValue: number | null;
  /** "1 USDG ≈ 0.0066 NVDA". */
  rate: string | null;
  gasUsd?: number;
  feeNote?: string;
  selectable: boolean;
  /** Why it is compare only or cannot be picked right now. Shown behind an (i). */
  note?: string;
  best: boolean;
};

/** A venue that gave no price for this size, folded into one quiet line. */
export type UnquotedRoute = { id: RouteId; name: string; label: string };

export type RouteList = { options: RouteOption[]; unquoted: UnquotedRoute[]; defaultId: RouteId | null };

export type SaveezRoute = {
  /** False when the asset is not a SaveEZ vault asset on this network: no SaveEZ route at all. */
  available: boolean;
  /** Oracle-price estimate for the typed amount (after the pool fee), used without a live pool quote. */
  priceOut?: bigint;
};

export type RouteInput = {
  /** Venue quotes at one ladder size, or null (testnet, or not loaded yet). */
  quotes: readonly RouteQuote[] | null;
  /** The typed USDG amount, base units (6 decimals). */
  typedUnits: bigint;
  decimals: number;
  ticker: string;
  /** USD per whole token, for the value line (the Chainlink reference, else the DEX price). */
  tokenPriceUsd: number | null;
  /** NEXT_PUBLIC_MARKETS_BUY is on for this deployment (from the API). */
  buyEnabled: boolean;
  /** The token is on the buy allowlist with a recent Chainlink reference (from the API). */
  tokenBuyable: boolean;
  /** Set when KyberSwap and Velora cannot be picked here for another reason. */
  aggregatorBlocked?: string;
  saveez: SaveezRoute | null;
  /** The cash token's symbol for the rate line (test USDG on testnet). Default "USDG". */
  cash?: string;
};

export const SAVEEZ_ROUTE_NAME = "SaveEZ pool";

const COMPARE_ONLY = (name: string) => `Shown to compare. SaveEZ only builds buys it can check end to end, and it does not build them through ${name}.`;
const POOL_COMPARE = (v: string) => `The direct Uniswap ${v} pool, quoted on chain. Shown to compare.`;

function noteFor(q: RouteQuote, inp: RouteInput): string | undefined {
  if (q.router === "kyberswap" || q.router === "paraswap") {
    if (!inp.buyEnabled) return `Buying through ${q.routerName} is not switched on yet. Shown to compare.`;
    if (!inp.tokenBuyable || !q.buildable) return `SaveEZ builds this route only when it can check the price against a recent Chainlink price. Shown to compare for now.`;
    return inp.aggregatorBlocked;
  }
  if (q.router === "uniswap-v3") return POOL_COMPARE("v3");
  if (q.router === "uniswap-v4") return POOL_COMPARE("v4");
  return COMPARE_ONLY(q.routerName);
}

function unquotedLabel(reason: string | undefined): string {
  if (reason === "Needs key") return "needs a key";
  if (reason === "Not checked") return "not checked";
  if (reason === "Rate limited" || reason === "Router busy") return "rate limited";
  return "no quote";
}

/** Scales a quote taken at `usdgIn` to the typed amount. */
export function scaleOut(amountOut: bigint, usdgIn: bigint, typedUnits: bigint): bigint {
  if (usdgIn <= 0n || typedUnits <= 0n) return 0n;
  return (amountOut * typedUnits) / usdgIn;
}

export function buildRouteList(inp: RouteInput): RouteList {
  const options: RouteOption[] = [];
  const unquoted: UnquotedRoute[] = [];
  const value = (out: bigint) => (inp.tokenPriceUsd && inp.tokenPriceUsd > 0 ? (Number(out) / 10 ** inp.decimals) * inp.tokenPriceUsd : null);
  const saveezOn = !!inp.saveez?.available;

  for (const q of inp.quotes ?? []) {
    // The pinned v3 pool is the SaveEZ route's own pool: shown once, as the SaveEZ route.
    if (q.router === "uniswap-v3" && saveezOn) continue;
    if (!q.ok || !q.amountOut || BigInt(q.amountOut) <= 0n) {
      unquoted.push({ id: q.router, name: q.routerName, label: unquotedLabel(q.reason) });
      continue;
    }
    const role: RouteRole = q.router === "kyberswap" || q.router === "paraswap" ? "buildable" : "compare";
    const note = noteFor(q, inp);
    const amountOut = scaleOut(BigInt(q.amountOut), BigInt(q.usdgIn), inp.typedUnits);
    options.push({
      id: q.router,
      name: q.routerName,
      role,
      amountOut,
      basis: "live",
      usdValue: value(amountOut),
      rate: rateLabel(q, inp.decimals, inp.ticker),
      gasUsd: q.gasUsd,
      feeNote: q.feeNote,
      selectable: role === "buildable" && note === undefined,
      note,
      best: false,
    });
  }

  if (saveezOn) {
    const pool = inp.quotes?.find((q) => q.router === "uniswap-v3" && q.ok && q.amountOut && BigInt(q.amountOut) > 0n);
    const amountOut = pool ? scaleOut(BigInt(pool.amountOut!), BigInt(pool.usdgIn), inp.typedUnits) : (inp.saveez!.priceOut ?? 0n);
    const rate = pool ? rateLabel(pool, inp.decimals, inp.ticker) : inp.typedUnits > 0n && amountOut > 0n ? rateLabel({ usdgIn: inp.typedUnits.toString(), amountOut: amountOut.toString() }, inp.decimals, inp.ticker) : null;
    options.push({
      id: "saveez",
      name: SAVEEZ_ROUTE_NAME,
      role: "saveez",
      amountOut,
      basis: pool ? "live" : "price",
      usdValue: amountOut > 0n ? value(amountOut) : null,
      rate,
      gasUsd: pool?.gasUsd,
      feeNote: "No SaveEZ fee. The pool's own fee is in the price.",
      selectable: true,
      best: false,
    });
  }

  // Best return first. Only live quotes rank: an estimate from the oracle price leaves out price impact,
  // so it never sits above, or is called better than, a real quote.
  const live = (o: RouteOption) => o.basis === "live" && o.amountOut > 0n;
  options.sort((a, b) => Number(live(b)) - Number(live(a)) || (b.amountOut > a.amountOut ? 1 : b.amountOut < a.amountOut ? -1 : 0));
  const liveCount = options.filter(live).length;
  if (liveCount >= 2) options[0].best = true;

  const pickable = options.filter((o) => o.selectable);
  const defaultId = (pickable.find(live) ?? pickable[0])?.id ?? null;
  if (inp.cash && inp.cash !== "USDG") for (const o of options) if (o.rate) o.rate = o.rate.replace(/^1 USDG /, `1 ${inp.cash} `);
  return { options, unquoted, defaultId };
}

/** The route in use: the person's pick while it can still be picked, else the default (best buildable). */
export function resolveRoute(list: RouteList, picked: RouteId | null): RouteOption | null {
  const mine = picked ? list.options.find((o) => o.id === picked && o.selectable) : undefined;
  return mine ?? list.options.find((o) => o.id === list.defaultId) ?? null;
}
