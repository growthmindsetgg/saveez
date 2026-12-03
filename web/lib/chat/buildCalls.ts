import { erc20Abi } from "viem";
import { vaultAbi } from "../abis.ts";
import {
  KEEPER_NOTE,
  LEVELS,
  MAX_BUY_SLIPPAGE_BPS,
  MAX_PLAN_BUYS,
  MIN_PLAN_USDC,
  PLAN_APPROVAL_NOTE,
  PLAN_END_NOTE,
  PLAN_SLIPPAGE_BPS,
  approvalIfNeeded,
  cancelPlanCalls,
  createVaultCall,
  investCall,
  isUnlimited,
  lastBuyDue,
  oneTimeBuyApproval,
  planSetupCalls,
  plansOf,
  raiseCapCall,
  repayCalls,
  validBuyCount,
  withdrawCall,
} from "../actions.ts";
import { addValue, healthOf, liquidationCost, loanReduction, splitRebalance, splitRepay, summarize, type Leg } from "../basket.ts";
import { basketLeg, basketOf, borrowPartCalls, legStatus, liquidationPrice, lockPartCalls, maxBorrowOf, needsRepayToUnlock, planBorrow, rebalanceCalls, repayAllApproval, repayAllPlan, repayAndUnlockCalls, type Basket, type BorrowPos } from "../borrow-legs.ts";
import { isPoolFee, minOutAfterPoolFee } from "../pool-fee.ts";
import { withdrawLimit } from "../withdraw-limit.ts";
import { vaultBatch } from "../batch.ts";
import { BRAND } from "../brand.ts";
import { ADDR, ASSETS, BORROW_FEE_BPS, EARN_FEE_BPS, GIFT_BOX, MAX_UINT, SELL_ROUTER, SIP_FEE_BPS, ZERO, type Address, type Asset } from "../contracts.ts";
import { assetForUsdc, assetValue, fmtAsset, fmtHealth, fmtPct, fmtPrice, fmtUsdc, parseAmount, parseUsdc, shortAddr, WAD } from "../format.ts";
import { buildCreateCalls } from "../gifts/calls.ts";
import { amountProblem, expiryFrom, oneStockMix, ratiosToBps, type MixLeg } from "../gifts/mix.ts";
import { CASH, NETWORK_NAME } from "../network.ts";
import {
  DEFAULT_SELL_SLIPPAGE_BPS,
  LIMIT_NOTE,
  MARKET_CLOSED_NOTE,
  MAX_OPEN_ORDERS,
  keeperSkips,
  SELL_SWITCH_ON_NOTE,
  accountOf,
  cancelOrdersCalls,
  expireOrdersCall,
  expiresAtFor,
  isExpired,
  limitOrderCalls,
  limitPriceLabel,
  limitUsdcOut,
  limitVsPriceBps,
  marketSellCalls,
  holdingOf,
  lockReservedBlock,
  overAvailableText,
  reservedBlock,
  vsPriceLabel,
  walletOrderNeed,
  type OpenOrder,
  type SellAccount,
} from "../sell.ts";
import { DEFAULT_SLOT, MARKET_TZ, nextSlot, slotLabel } from "../slots.ts";
import type { Position } from "../usePortfolio.ts";
import type { Call } from "../useTx.ts";
import { CARD_CAP_UNITS, SEND_CAP_UNITS, type Intent } from "./intent.ts";
import { confirmSuffixOf } from "./recipient.ts";

/**
 * Turns a validated intent into the exact calls the Invest and Borrow pages make (shared helpers in
 * lib/actions.ts), plus the card that shows them. Pure: every input is passed in, nothing is read here.
 *
 * - The card rows and the calls come from the same numbers in one function, so they cannot disagree.
 * - The receiver is the connected wallet (`ctx.me`) or its own vault, except for a gift or a send,
 *   whose one recipient address was resolved in the browser (usePlan: a SaveEZ ID with exactly one
 *   match, or the one address the person typed) and is the only extra address the allowlist accepts.
 * - minOut comes from the on-chain oracle quote and the slippage setting, never from the model.
 * - Each asset's own decimals are used everywhere; nothing assumes 8.
 * - checkCalls() refuses any call to, or address argument for, anything outside the allowlist.
 * - Cash is USDG (lib/network.ts CASH, 6 decimals); every amount on a card is labelled with CASH.symbol.
 * - Sells and limit sell orders use the Sell page's own builders (lib/sell.ts). The cash only goes to the
 *   person's own vault or wallet, and the vault's sell switch only ever names the deployed SellRouter.
 */

export const CARD_TTL_SEC = 120;
export const CARD_CAP_LABEL = `${fmtUsdc(CARD_CAP_UNITS, 0)} ${CASH.symbol}`;
export const SEND_CAP_LABEL = `${fmtUsdc(SEND_CAP_UNITS, 0)} ${CASH.symbol}`;

/** Before SellRouter is deployed on this network: selling from chat (and anywhere) opens at launch. */
export const SELLING_NOT_LIVE = `Selling opens once ${BRAND.name}'s sell contract is live on ${NETWORK_NAME}. Until then you can withdraw an asset to your wallet.`;

export type PositionLike = Pick<Position, "asset" | "price" | "idle" | "wallet" | "collateral" | "debt" | "fee" | "liquidity" | "transfersPaused" | "recurring"> & {
  /** Lending adapter's liquidation limit with the D-C-10 margin (0 or undefined while unknown): the borrow basket's one health source. */
  maxDebt?: bigint;
  /** When the feed price was last updated (unix seconds): older than 26 hours is the weekend Mid cap. */
  priceUpdatedAt?: bigint;
  /** False when the SaveEZ borrow fee could not be read (usePortfolio Position.feeKnown): `fee` then shows 0 but is unknown. */
  feeKnown?: boolean;
};

/** Who a gift or send goes to, resolved in the browser (lib/chat/usePlan.ts). */
export type RecipientInfo =
  | {
      ok: true;
      /** True for a raw address the person typed; false for a SaveEZ ID or username. */
      typed: boolean;
      wallet: Address;
      uid?: string | null;
      username?: string | null;
      /** The recipient's own SaveEZ vault (factory.vaultOf), if they have one. */
      vault?: Address;
    }
  | { ok: false; reason: string };

export type BuildContext = {
  /** The connected wallet. The only receiver most calls may name. */
  me: Address;
  vault?: Address;
  /** The vault's address before it exists (factory.predictVault). */
  predictedVault?: Address;
  positions: PositionLike[];
  borrowCapBps: bigint;
  /** Cash (USDG) in the connected wallet. */
  walletUsdc: bigint;
  /** Cash (USDG) the person allowed the SipRouter to take. */
  routerAllowance: bigint;
  /** Cash (USDG) the person allowed their vault to take (repayments, earning). */
  vaultUsdcAllowance: bigint;
  /**
   * Allowance of the intent's asset to the vault (lock from the wallet). `toDesk` is no longer read:
   * there is no sell desk on Robinhood Chain. It stays optional so older callers compile.
   */
  assetAllowance: { toVault: bigint; toDesk?: bigint };
  /** On-chain reads: SipRouter.quoteAtOracle for a buy, and PriceGuard.poolFeeOf (millionths) for its minimum. */
  quotes: { oracleOut?: bigint; poolFee?: number };
  nowSec: number;
  /** Idle cash (USDG) in the vault (not earning). */
  vaultUsdc?: bigint;
  /** Cash (USDG) earning interest: balance with interest, principal put in, SaveEZ earn fee owed now. */
  earning?: { balance: bigint; principal: bigint; feeOwed: bigint };
  /** factory.yieldAdapter(). Zero or unknown means earning is not available. */
  yieldAdapter?: Address;
  /** Gift or send recipient, resolved in the browser. */
  recipient?: RecipientInfo;
  /** Gift reads: cash (USDG) allowance to the GiftBox, the surprise mix picked in the browser, research ready. */
  gift?: { allowance: bigint; surprise?: MixLeg[]; researchReady?: boolean };
  /** Selling reads (SellRouter, PriceGuard) for sell, limit_sell and cancel_order. */
  sell?: SellContext;
  /** Each borrowable token's oraclePaused() flag, keyed by lower-case token address (borrow, lock, rebalance). Missing: unknown. */
  oraclePaused?: Record<string, boolean>;
  /** Each borrowable token's allowance to the vault, keyed by lower-case token (multi-asset lock from the wallet). Missing: 0. */
  assetAllowances?: Record<string, bigint>;
  /**
   * False when the balances could not be read (an RPC outage, audit C-03): every card is refused rather
   * than built on balances that read as zero. Undefined counts as known (older callers, tests).
   */
  balancesKnown?: boolean;
};

/** What a sell, limit sell or cancel card needs from the chain (lib/chat/usePlan.ts reads it). */
export type SellContext = {
  /** EmployeeVault.isSellRouter(SELL_ROUTER) for the person's vault (false without a vault). */
  vaultSellOn: boolean;
  /** Wallet allowance of each token to SellRouter, keyed by lower-case token address. A missing token reads as 0. */
  walletAllowances: Record<string, bigint>;
  /** The person's open orders (SellRouter.openOrdersOf). */
  openOrders: OpenOrder[];
  /** SellRouter.keeperAllowed(person). */
  keeperAllowed?: boolean;
  /**
   * For a market sale: PriceGuard reads for exactly `amount` tokens. `minUsdcOut` is PriceGuard.minUsdcOut
   * at the default 1% price limit, undefined when PriceGuard refused the price (market closed, oracle
   * paused). `valueUsdc` is PriceGuard.quoteUsdc (the value at the reference price, display only).
   */
  quote?: { amount: bigint; minUsdcOut?: bigint; valueUsdc?: bigint; /** The network did not answer (not a price refusal). */ readFailed?: boolean };
};

export type Row = { label: string; value: string };

/** Where the money on a card ends up. */
export type Destination = {
  kind: "own_vault" | "own_wallet" | "recipient" | "none";
  address?: Address;
  name?: string;
  id?: string;
  /** Raw-address sends only: the last 6 hex chars the person must type before Confirm is enabled (compare without case). */
  confirmSuffix?: string;
};

export type Plan = {
  ok: true;
  action: Intent["action"];
  title: string;
  /** One plain sentence, for example "You buy $5.00 of NVIDIA at $182.40 each". */
  headline: string;
  /** Where the money ends up. */
  destination: Destination;
  /** Loan health factor before and after, for borrow, repay, lock and unlock (null = no loan). */
  health?: { before: number | null; after: number | null };
  rows: Row[];
  /** SaveEZ fee line, always shown. */
  fee: string;
  /** The connected wallet (kept for compatibility; see destination for where money goes). */
  receiver: Address;
  receiverLabel: string;
  notes: string[];
  calls: Call[];
  /** Cash (USDG) moved or valued by this card, checked against the cap. */
  usdcValue: bigint;
  doneMessage: string;
  expiresAt: number;
  /** After a recurring plan is saved, let the trigger bot know (as the Invest page does). */
  registerKeeper?: Address;
  /** Set when the action cannot be signed from chat yet; the card shows this instead of a button. */
  handoff?: string;
  /** Page that can finish a handed-off action. */
  link?: { href: string; label: string };
  /**
   * On a sell from the vault of an asset that can back a loan: the sale's value (`usdc`), and `offer`,
   * the largest amount a Mid risk borrow card accepts right now (0 if none). Only used for the "Borrow
   * instead" option chip.
   */
  borrowInstead?: { asset: string; usdc: bigint; offer: bigint };
  /** On a gift: the recipient's SaveEZ ID or username as asked, so the card can show their name. */
  giftRecipient?: string;
};
/**
 * Why an amount was refused because open sell orders hold the tokens (lib/sell.ts reservedBlock): per asset,
 * Total, In open orders and Available in token units, and the open orders whose cancel frees enough. The chat
 * shows only `reason`; the agent API returns these as `available` and `ordersToCancel`, like prepare_sell.
 */
export type HeldBy = { symbol: string; decimals: number; total: bigint; reserved: bigint; available: bigint; ids: bigint[] };
export type Refusal = { ok: false; reason: string; held?: HeldBy[] };
export type BuildResult = Plan | Refusal;

const refuse = (reason: string, held?: HeldBy[]): Refusal => ({ ok: false, reason, ...(held?.length ? { held } : {}) });
/** A cash amount with its token label, for example "5.00 USDG". */
const usd = (v: bigint) => `${fmtUsdc(v)} ${CASH.symbol}`;
const CASH_SYM = CASH.symbol;
const amt = (v: bigint, a: Asset) => `${fmtAsset(v, a.decimals)} ${a.symbol}`;
/** Dollars for a cash amount (6 decimals), for plain-language card lines, for example "$5.00". */
const dollars = (v: bigint) => "$" + fmtUsdc(v);
/** Price of one whole token in cash units, from a cash amount and the tokens it buys or sells for. */
const perToken = (usdcUnits: bigint, tokenUnits: bigint, a: Asset) => (tokenUnits > 0n ? (usdcUnits * 10n ** BigInt(a.decimals)) / tokenUnits : 0n);
const RISK_LABEL = { low: "Low", mid: "Mid", high: "High" } as const;
const ownVault = (ctx: BuildContext): Destination => ({ kind: "own_vault", address: ctx.vault ?? ctx.predictedVault });
const ownWallet = (ctx: BuildContext): Destination => ({ kind: "own_wallet", address: ctx.me });

export const assetBySymbol = (symbol: string) => ASSETS.find((a) => a.symbol === symbol);

/** Health (WAD) a level keeps: borrowing pct% of the liquidation limit leaves health 100 / pct. */
export const minHealthFor = (risk: keyof typeof RISK_LABEL) => (100n * WAD) / LEVELS.find((l) => l.key === risk)!.pct;

/** Health factor as a number (2 decimals of precision kept), or null when there is no loan. */
export function healthNumber(pos: Pick<PositionLike, "asset" | "price">, collateral: bigint, debt: bigint): number | null {
  if (debt <= 0n || !pos.price) return null;
  const maxDebt = (assetValue(collateral, pos.price, pos.asset.decimals) * pos.asset.lltv) / WAD;
  return Number((maxDebt * 10_000n) / debt) / 10_000;
}

/**
 * Earn fee owed right now: the stored amount plus what built up since it was last updated, the same
 * maths as EmployeeVault._accrueEarnFee.
 */
export function earnFeeNow(owed: bigint, principal: bigint, updatedAt: bigint, bps: bigint, nowSec: number): bigint {
  if (bps === 0n || principal === 0n || updatedAt === 0n || BigInt(nowSec) <= updatedAt) return owed;
  return owed + (principal * bps * (BigInt(nowSec) - updatedAt)) / (10_000n * 365n * 86_400n);
}

/** Assets free to sell from the vault: idle, plus locked only when there is no loan on it. */
const freeInVault = (p: PositionLike) => (p.debt > 0n ? p.idle : p.idle + p.collateral);

/**
 * The vault limit on one asset, the Borrow page's own maths (lib/withdraw-limit.ts, EmployeeVault._checkCap):
 * with a loan open, free stock plus the part of the collateral the loan can spare. The adapter's limit as read
 * (usePortfolio maxDebt); a caller that never read it falls back to the feed price.
 */
function vaultLimit(pos: PositionLike, ctx: BuildContext) {
  const feedMax = pos.price ? (assetValue(pos.collateral, pos.price, pos.asset.decimals) * pos.asset.lltv) / WAD : 0n;
  return withdrawLimit({ idle: pos.idle, collateral: pos.collateral, debt: pos.debt, fee: pos.fee, maxDebt: pos.maxDebt === undefined ? feedMax : pos.maxDebt, capBps: ctx.borrowCapBps });
}

function resolveAmount(params: { amount: string; unit: "percent" | "tokens" | "usdc" }, pos: PositionLike, freeNow: bigint = freeInVault(pos)): bigint | string {
  const a = pos.asset;
  const free = freeNow;
  let out: bigint;
  if (params.unit === "percent") {
    const bps = parseAmount(params.amount, 2); // "50" -> 5000, "12.5" -> 1250
    if (bps <= 0n || bps > 10_000n) return "The percent must be between 0 and 100.";
    out = (free * bps) / 10_000n;
  } else if (params.unit === "tokens") {
    out = parseAmount(params.amount, a.decimals);
  } else {
    if (!pos.price) return `There is no price for ${a.name} right now.`;
    const want = parseUsdc(params.amount);
    out = assetForUsdc(want, pos.price, a.decimals);
    if (assetValue(out, pos.price, a.decimals) < want) out += 1n;
  }
  if (out <= 0n) return `You have no free ${a.name} in your vault.`;
  if (out > free) {
    return pos.debt > 0n && pos.collateral > 0n
      ? `Only ${amt(free, a)} can come out now. The rest is locked for your loan: repay first, or take out less.`
      : `You have ${amt(free, a)} in your vault.`;
  }
  return out;
}

/**
 * Every address a chat card may call, and every address argument it may contain besides the wallet:
 * the cash token, the SipRouter, the vault factory, the GiftBox, the vault asset tokens and the person's
 * own vault. The zero address is never on it (a contract that is not deployed yet is ZERO).
 */
function allowlist(ctx: BuildContext) {
  const contracts = new Set(
    [ADDR.cash, ADDR.router, ADDR.factory, ...(GIFT_BOX ? [GIFT_BOX] : []), ...(SELL_ROUTER ? [SELL_ROUTER] : []), ...ASSETS.map((a) => a.token)].map((x) => x.toLowerCase()),
  );
  if (ctx.vault) contracts.add(ctx.vault.toLowerCase());
  if (ctx.predictedVault) contracts.add(ctx.predictedVault.toLowerCase());
  contracts.delete(ZERO.toLowerCase());
  return contracts;
}

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/**
 * Last check before a card is shown: each call goes to an allowlisted contract, and every address in
 * its arguments is an allowlisted contract, the connected wallet, or one of `extra` (the one resolved
 * recipient of a gift or send). Returns the first problem found.
 */
export function checkCalls(calls: Call[], ctx: BuildContext, extra: readonly Address[] = []): string | null {
  const ok = allowlist(ctx);
  const me = ctx.me.toLowerCase();
  const others = new Set(extra.map((x) => x.toLowerCase()));
  const walk = (v: unknown): string | null => {
    if (typeof v === "string" && ADDRESS_RE.test(v)) {
      const l = v.toLowerCase();
      return ok.has(l) || l === me || others.has(l) ? null : v;
    }
    if (Array.isArray(v)) {
      for (const x of v) {
        const bad = walk(x);
        if (bad) return bad;
      }
    }
    return null;
  };
  for (const c of calls) {
    if (!ok.has(c.address.toLowerCase())) return `call to an address outside the allowlist (${c.label})`;
    const bad = walk(c.args ?? []);
    if (bad) return `an address outside the allowlist in "${c.label}"`;
  }
  return null;
}

/** Actions with no card limit: they only lower risk or bring money back to the person's own wallet. */
const UNCAPPED: ReadonlySet<Intent["action"]> = new Set(["repay", "unlock", "withdraw", "stop_earning", "cancel_plan", "cancel_order"]);

/** The most a card of this action may move, or undefined for no limit. */
export const capFor = (action: Intent["action"]): bigint | undefined => (action === "send" ? SEND_CAP_UNITS : UNCAPPED.has(action) ? undefined : CARD_CAP_UNITS);

function finish(plan: Omit<Plan, "ok" | "expiresAt" | "receiver">, ctx: BuildContext, extra: readonly Address[] = []): BuildResult {
  const cap = capFor(plan.action);
  if (cap !== undefined && plan.usdcValue > cap)
    return refuse(plan.action === "send" ? `A send from chat can move at most ${SEND_CAP_LABEL}. Use a smaller amount.` : `A chat card can move at most ${CARD_CAP_LABEL}. Use a smaller amount, or the page itself.`);
  const problem = checkCalls(plan.calls, ctx, extra);
  if (problem) return refuse(`Stopped for safety: ${problem}.`);
  return { ok: true, receiver: ctx.me, expiresAt: ctx.nowSec + CARD_TTL_SEC, ...plan };
}

function buy(params: { asset: string; usdc: string }, ctx: BuildContext): BuildResult {
  const a = assetBySymbol(params.asset);
  if (!a) return refuse("That asset is not available.");
  const usdc = parseUsdc(params.usdc);
  if (usdc <= 0n) return refuse("Enter an amount above zero.");
  if (usdc > ctx.walletUsdc) return refuse(`Your wallet has ${usd(ctx.walletUsdc)}, less than ${usd(usdc)}.`);
  const quote = ctx.quotes.oracleOut;
  if (!quote || quote <= 0n) return refuse(`There is no oracle price for ${a.name} right now. Try again later.`);
  // Audit C-01: the minimum counts the exchange pool's fee, as PriceGuard does (1% pools would never fill otherwise).
  const poolFee = ctx.quotes.poolFee;
  if (!isPoolFee(poolFee)) return refuse(`Could not read the exchange fee for ${a.name} just now. Try again in a moment.`);
  const minOut = minOutAfterPoolFee(quote, poolFee, MAX_BUY_SLIPPAGE_BPS);
  const afterFee = (quote * (1_000_000n - BigInt(poolFee))) / 1_000_000n;
  // Recurring plans spend the same router allowance, so a one-time buy approves exactly what the plans
  // still need plus this buy (lib/actions.ts oneTimeBuyApproval), never just the buy amount.
  const plans = plansOf(ctx.positions);
  const hasPlans = plans.length > 0;
  const approve = oneTimeBuyApproval(usdc, plans, ctx.routerAllowance, `Allow ${BRAND.name} to take the ${CASH_SYM}`);
  const calls = [...approve, investCall(a, usdc, minOut)];
  const price = perToken(usdc, quote, a);
  return finish(
    {
      action: "buy",
      title: `Buy ${a.name}`,
      headline: `You buy ${dollars(usdc)} of ${a.name} at ${dollars(price)} each`,
      destination: ownVault(ctx),
      rows: [
        { label: "You buy", value: `${dollars(usdc)} of ${a.name} at ${dollars(price)} each` },
        { label: "You get about", value: `${amt(afterFee, a)} after the exchange's ${fmtPct(BigInt(poolFee) / 100n)} pool fee` },
        { label: "At least", value: `${amt(minOut, a)} (${fmtPct(MAX_BUY_SLIPPAGE_BPS)} slippage floor, after the pool fee)` },
        { label: "Paid from", value: `${usd(usdc)} in your wallet` },
      ],
      fee: "None: one-time buys are free.",
      receiverLabel: "Goes into your own vault, controlled only by your wallet",
      notes: [
        "Bought assets land in your vault as free, not locked.",
        ...(hasPlans && approve.length > 0 ? ["The approval covers this buy plus what your recurring plans still need, so they keep running."] : []),
      ],
      calls,
      usdcValue: usdc,
      doneMessage: `Bought. The ${a.name} is in your vault.`,
    },
    ctx,
  );
}

const INTERVAL_DAYS = { weekly: 7, every_2_weeks: 14, every_4_weeks: 28 } as const;
const INTERVAL_LABEL = { weekly: "every week", every_2_weeks: "every 2 weeks", every_4_weeks: "every 4 weeks" } as const;

/** "Mon, Dec 1, 2026" in New York time, the clock scheduled buys run on. */
const nyDay = (unix: number) => new Date(unix * 1000).toLocaleDateString("en-US", { timeZone: MARKET_TZ, weekday: "short", month: "short", day: "numeric", year: "numeric" });

function recurring(params: { asset: string; usdc: string; every: keyof typeof INTERVAL_DAYS; buys: number }, ctx: BuildContext): BuildResult {
  const a = assetBySymbol(params.asset);
  if (!a) return refuse("That asset is not available.");
  const perBuy = parseUsdc(params.usdc);
  if (perBuy <= 0n) return refuse("Enter an amount above zero.");
  // The trigger bot only runs buys of at least 1 USDG (audit W-02); a smaller plan would never run on its own.
  if (perBuy < MIN_PLAN_USDC) return refuse(`A recurring buy needs at least 1 ${CASH_SYM} per buy.`);
  const count = params.buys;
  if (!validBuyCount(count)) return refuse(`Choose how many buys the plan runs: 1 to ${MAX_PLAN_BUYS}.`);
  const days = INTERVAL_DAYS[params.every];
  const total = perBuy * BigInt(count);
  if (total > CARD_CAP_UNITS)
    return refuse(`That plan is ${usd(total)} in total (${count} buys). A chat card can set up at most ${CARD_CAP_LABEL}: use fewer buys, a smaller amount, or the Invest page.`);
  const feePerBuy = (perBuy * SIP_FEE_BPS) / 10_000n;
  const first = nextSlot(DEFAULT_SLOT.day, DEFAULT_SLOT.time, ctx.nowSec);
  const pos = ctx.positions.find((p) => p.asset.symbol === a.symbol);
  // The one shared builder (lib/actions.ts): the Invest page and the agent API make exactly these calls.
  // The approval is set to exactly what every plan needs, never unlimited (an unlimited one is lowered).
  const setup = planSetupCalls([{ asset: a, usdcPerBuy: perBuy, intervalSeconds: days * 86400, buys: count, firstBuyAt: first }], plansOf(ctx.positions), ctx.routerAllowance);
  const approvalText = !setup.approves
    ? `No change: it already allows exactly ${usd(setup.approval)}`
    : isUnlimited(setup.before)
      ? `Lowered from unlimited to exactly ${usd(setup.approval)}`
      : setup.others > 0n
        ? `Set to exactly ${usd(setup.approval)}: this plan's ${usd(setup.total)} plus ${usd(setup.others)} your other plans still need`
        : `Set to exactly ${usd(setup.approval)} for ${BRAND.name}'s plan contract`;
  return finish(
    {
      action: "recurring_buy",
      title: `Recurring buy: ${a.name}`,
      headline: `You buy ${dollars(perBuy)} of ${a.name} ${INTERVAL_LABEL[params.every]}, ${count} ${count === 1 ? "time" : "times"}`,
      destination: ownVault(ctx),
      rows: [
        { label: "Each buy", value: `${usd(perBuy)} from your wallet, ${INTERVAL_LABEL[params.every]}` },
        { label: "Buys", value: `${count}, ${usd(total)} in total` },
        { label: "First buy", value: `${nyDay(first)}, ${slotLabel(DEFAULT_SLOT.day, DEFAULT_SLOT.time)} New York time` },
        { label: "Last buy", value: `${nyDay(lastBuyDue(first, days * 86400, count))}, then the plan ends by itself` },
        { label: "Wallet approval", value: approvalText },
        { label: "Slippage limit", value: fmtPct(PLAN_SLIPPAGE_BPS) },
      ],
      fee: `${fmtPct(SIP_FEE_BPS)} on each buy: ${usd(feePerBuy)} per buy, ${usd(feePerBuy * BigInt(count))} in total.`,
      receiverLabel: "Each buy goes into your own vault, controlled only by your wallet",
      notes: [...(pos?.recurring ? [`This replaces your current ${a.name} plan.`] : []), PLAN_END_NOTE, PLAN_APPROVAL_NOTE, KEEPER_NOTE],
      calls: setup.calls,
      usdcValue: total,
      doneMessage: "Recurring plan saved.",
      registerKeeper: a.token,
    },
    ctx,
  );
}

function cancel(params: { asset: string }, ctx: BuildContext): BuildResult {
  const a = assetBySymbol(params.asset);
  if (!a) return refuse("That asset is not available.");
  const pos = ctx.positions.find((p) => p.asset.symbol === a.symbol);
  if (!pos?.recurring) return refuse(`You have no recurring plan for ${a.name}.`);
  const cancelCalls = cancelPlanCalls(a, plansOf(ctx.positions), ctx.routerAllowance);
  return finish(
    {
      action: "cancel_plan",
      title: `Stop the ${a.name} plan`,
      headline: `You stop the ${a.name} recurring buy`,
      destination: { kind: "none" },
      rows: [{ label: "Plan", value: `${usd(pos.recurring.usdcPerBuy)} per buy into ${a.name}, ${pos.recurring.buysLeft} ${pos.recurring.buysLeft === 1 ? "buy" : "buys"} left` }],
      fee: "None.",
      receiverLabel: "Nothing is sent anywhere",
      notes: [
        "No more buys run for this plan. What you already bought stays in your vault.",
        ...(cancelCalls.length > 1 ? ["Your wallet approval is lowered to what your other plans still need."] : []),
      ],
      calls: cancelCalls,
      usdcValue: 0n,
      doneMessage: "Recurring plan cancelled.",
    },
    ctx,
  );
}

/** A cash amount (6 decimals) floored to cents, as the plain decimal text an intent carries: 3.5 -> "3.50". */
export function usdcText(units: bigint): string {
  const c = units / 10_000n;
  return `${c / 100n}.${String(c % 100n).padStart(2, "0")}`;
}

/**
 * The largest cash (USDG) amount, to the cent and at most one card, that a borrow card against this asset at
 * `risk` accepts right now (lib/borrow-legs.ts maxBorrowOf: the level's share of the liquidation limit, the
 * 1% headroom, the weekend Mid cap, what the market can lend). `withFree` counts the asset's free stock too,
 * which the card then locks only when the person asks for it (lock_free_stock). The same borrow() below
 * decides. 0 when none does (no price, nothing held, invest only, price paused).
 */
export function maxBorrowAt(pos: PositionLike, ctx: BuildContext, risk: "low" | "mid" | "high", withFree = true): bigint {
  const a = pos.asset;
  if (!a.borrowable || !pos.price) return 0n;
  const b = basketOf(basketPositions({ ...ctx, positions: [pos] }), ctx.nowSec);
  let usdc = maxBorrowOf(b, ctx.borrowCapBps, risk, withFree);
  if (usdc > CARD_CAP_UNITS) usdc = CARD_CAP_UNITS;
  usdc = (usdc / 10_000n) * 10_000n;
  // Rounding of the collateral can make the estimate a hair too high: step down until borrow() accepts it.
  for (let i = 0; i < 8 && usdc >= 10_000n; i++) {
    if (borrow({ asset: a.symbol, usdc: usdcText(usdc), risk, lock_free_stock: withFree }, { ...ctx, positions: [pos] }).ok) return usdc;
    usdc = ((usdc * 98n) / 100n / 10_000n) * 10_000n;
  }
  return 0n;
}

/** Idle cash (USDG) in the vault to the connected wallet. Not capped: it is the person's own money coming home. */
function withdrawCash(params: { amount: string; unit: "percent" | "tokens" | "usdc" }, ctx: BuildContext): BuildResult {
  if (!ctx.vault) return refuse(`You have no vault yet, so there is no ${CASH_SYM} in it to take out.`);
  const idle = ctx.vaultUsdc ?? 0n;
  if (idle <= 0n) return refuse(`There is no idle ${CASH_SYM} in your vault. ${CASH_SYM} that is earning interest comes back with stop earning.`);
  let amount: bigint;
  if (params.unit === "percent") {
    const bps = parseAmount(params.amount, 2);
    if (bps <= 0n || bps > 10_000n) return refuse("The percent must be between 0 and 100.");
    amount = (idle * bps) / 10_000n;
  } else amount = parseUsdc(params.amount);
  if (amount <= 0n) return refuse("Enter an amount above zero.");
  if (amount > idle) return refuse(`Your vault has ${usd(idle)} idle.`);
  return finish(
    {
      action: "withdraw",
      title: `Withdraw ${CASH_SYM}`,
      headline: `You take ${usd(amount)} out of your vault to your wallet`,
      destination: ownWallet(ctx),
      rows: [
        { label: "Take out", value: usd(amount) },
        { label: "Idle in your vault after", value: usd(idle - amount) },
      ],
      fee: "None.",
      receiverLabel: "Goes to your wallet",
      notes: [],
      calls: [{ label: `Withdraw ${CASH_SYM} to your wallet`, address: ctx.vault, abi: vaultAbi, functionName: "withdraw", args: [ADDR.cash, amount, ctx.me] }],
      usdcValue: amount,
      doneMessage: `${CASH_SYM} sent to your wallet.`,
    },
    ctx,
  );
}

const PLACE: Record<SellAccount, string> = { vault: "your vault", wallet: "your wallet" };

/** The hint after the shared "Only X is available" sentence (lib/sell.ts overAvailableText). */
const freeItHint = (a: Asset) => ` To free it, say "cancel my ${a.symbol} orders".`;

/** One asset's held amounts for a refusal (Refusal.held). */
const heldBy = (a: Asset, h: { total: bigint; reserved: bigint; available: bigint; funded: OpenOrder[] }, ids?: bigint[]): HeldBy => ({
  symbol: a.symbol,
  decimals: a.decimals,
  total: h.total,
  reserved: h.reserved,
  available: h.available,
  ids: ids ?? h.funded.map((o) => o.id),
});

/**
 * Tokens a sale of `params` takes from `from`: a percent of what is AVAILABLE there (vault: free stock only,
 * never collateral, which SellRouter cannot sell; wallet: the wallet balance; in both, minus what open
 * orders hold, lib/sell.ts holdingOf), a number of tokens, or a cash value at the reference price
 * (rounded up). Plain words when it does not fit, with the Sell page's own sentence when open orders hold
 * the rest. Exported so the card's chain reads (usePlan) quote exactly the amount the card then sells:
 * both pass the same orders and clock.
 */
export function sellAmount(
  params: { amount: string; unit: "percent" | "tokens" | "usdc" },
  pos: PositionLike,
  from: SellAccount,
  orders?: { openOrders: readonly OpenOrder[]; nowSec: number },
): bigint | string {
  const a = pos.asset;
  const total = from === "vault" ? pos.idle : pos.wallet;
  const holding = orders ? holdingOf(orders.openOrders, a.token, from, total, orders.nowSec) : undefined;
  const free = holding ? holding.available : total;
  let out: bigint;
  if (params.unit === "percent") {
    const bps = parseAmount(params.amount, 2);
    if (bps <= 0n || bps > 10_000n) return "The percent must be between 0 and 100.";
    out = bps === 10_000n ? free : (free * bps) / 10_000n;
  } else if (params.unit === "tokens") {
    out = parseAmount(params.amount, a.decimals);
  } else {
    if (!pos.price) return `There is no price for ${a.name} right now.`;
    const want = parseUsdc(params.amount);
    out = assetForUsdc(want, pos.price, a.decimals);
    if (assetValue(out, pos.price, a.decimals) < want) out += 1n;
  }
  const held = holding ? overAvailableText(out > 0n ? out : 1n, holding, a.symbol, a.decimals) : undefined;
  if (held) return held + freeItHint(a);
  if (free <= 0n) {
    if (from === "vault" && pos.collateral > 0n) return `All your ${a.name} in your vault is locked for borrowing. Locked stock is never sold: unlock it first.`;
    return `You have no ${a.name} in ${PLACE[from]}.`;
  }
  if (out <= 0n) return "Enter an amount above zero.";
  if (out > free) {
    return from === "vault" && pos.collateral > 0n
      ? `Only ${amt(free, a)} in your vault is free. The rest is locked for borrowing and is never sold.`
      : `You have ${amt(free, a)} in ${PLACE[from]}.`;
  }
  return out;
}

/** Shared checks of a sale or an order: the asset, its position, the source and the selling reads. */
function sellBasics(asset: string, from: SellAccount, ctx: BuildContext): { a: Asset; pos: PositionLike; sell: SellContext } | string {
  if (!SELL_ROUTER) return SELLING_NOT_LIVE;
  const a = assetBySymbol(asset);
  if (!a) return "That asset is not available.";
  const pos = ctx.positions.find((p) => p.asset.symbol === a.symbol);
  if (!pos) return "That asset is not available.";
  if (pos.transfersPaused) return `Transfers of ${a.name} are paused by the issuer right now, so it cannot be sold. Nothing is lost: it is still yours.`;
  if (from === "vault" && !ctx.vault) return "You have no vault yet, so there is nothing in it to sell.";
  if (!ctx.sell) return "Could not read your selling settings just now. Try again in a moment.";
  return { a, pos, sell: ctx.sell };
}

const allowanceOf = (sell: SellContext, token: Address) => sell.walletAllowances[token.toLowerCase()] ?? 0n;

/** Rows and notes about the steps before a sale: the vault switch, or the exact wallet approval. */
function prereqLines(a: Asset, amount: bigint, from: SellAccount, sell: SellContext): { rows: Row[]; notes: string[] } {
  if (from === "vault") {
    return sell.vaultSellOn
      ? { rows: [], notes: [] }
      : { rows: [{ label: "Selling for your vault", value: "Switched on by this card. It stays on until you switch it off on the Sell page" }], notes: [SELL_SWITCH_ON_NOTE] };
  }
  const need = walletOrderNeed(sell.openOrders, a.token) + amount;
  if (allowanceOf(sell, a.token) >= need) return { rows: [], notes: [] };
  return {
    rows: [{ label: "Wallet approval", value: `Set to exactly ${amt(need, a)} for ${BRAND.name}'s sell contract` }],
    notes: need > amount ? ["The approval also covers your other open wallet orders, so they can still fill."] : [],
  };
}

type SellParams = { asset: string; amount: string; unit: "percent" | "tokens" | "usdc"; from?: SellAccount; cash_to?: SellAccount };

/** Sell now at market (SellRouter.sell), with the Sell page's own builder. */
function sell(params: SellParams, ctx: BuildContext): BuildResult {
  const from = params.from ?? "vault";
  const cashTo = params.cash_to ?? from;
  const base = sellBasics(params.asset, from, ctx);
  if (typeof base === "string") return refuse(base);
  const { a, pos, sell: s } = base;
  const amount = sellAmount(params, pos, from, { openOrders: s.openOrders, nowSec: ctx.nowSec });
  if (typeof amount === "string") return refuse(amount);
  if (!s.quote || s.quote.amount !== amount) return refuse("Your balances changed while the card was made. Ask again.");
  if (s.quote.readFailed) return refuse(`Could not read the price of ${a.name} just now. Try again in a moment.`);
  const min = s.quote.minUsdcOut;
  if (min === undefined || min <= 0n) return refuse(`${MARKET_CLOSED_NOTE} Nothing was prepared. You can place a limit sell order instead, which waits for your price.`);
  const value = s.quote.valueUsdc ?? (pos.price ? assetValue(amount, pos.price, a.decimals) : min);
  const calls = marketSellCalls(
    { asset: a, amount, slippageBps: DEFAULT_SELL_SLIPPAGE_BPS, minUsdcOut: min, source: from, proceedsTo: cashTo },
    { source: from, vault: ctx.vault, vaultSellOn: s.vaultSellOn, walletAllowance: allowanceOf(s, a.token), openOrders: s.openOrders },
  );
  const pre = prereqLines(a, amount, from, s);
  const offer = from === "vault" && a.borrowable ? maxBorrowAt(pos, ctx, "mid") : 0n;
  return finish(
    {
      action: "sell",
      title: `Sell ${a.name}`,
      headline: `You sell ${amt(amount, a)} (${a.name}) for at least ${usd(min)}`,
      destination: cashTo === "vault" ? ownVault(ctx) : ownWallet(ctx),
      rows: [
        { label: "You sell", value: `${amt(amount, a)} from ${PLACE[from]}` },
        { label: "Worth about", value: `${usd(value)} at the reference price${pos.price ? ` (${dollars(pos.price / 100n)} each)` : ""}` },
        { label: "You get at least", value: `${usd(min)}, after the exchange fee and a ${fmtPct(DEFAULT_SELL_SLIPPAGE_BPS)} price limit` },
        { label: `${CASH_SYM} goes to`, value: PLACE[cashTo] },
        ...pre.rows,
      ],
      fee: "None: selling is free. The exchange's own pool fee is already inside the minimum.",
      receiverLabel: cashTo === "vault" ? "The cash goes into your own vault, controlled only by your wallet" : "The cash goes to your wallet",
      notes: [...pre.notes, ...(from === "vault" ? ["Stock locked for borrowing is never sold."] : []), "If the exchange would pay less than the minimum, nothing is sold."],
      calls,
      usdcValue: value,
      doneMessage: `Sold. The ${CASH_SYM} is in ${PLACE[cashTo]}.`,
      ...(offer > 0n ? { borrowInstead: { asset: a.symbol, usdc: value, offer } } : {}),
    },
    ctx,
  );
}

type LimitParams = { asset: string; amount: string; unit: "percent" | "tokens"; price: string; from?: SellAccount; cash_to?: SellAccount; expires_days?: number };

/** A limit sell order (SellRouter.placeOrder), with the Sell page's own builder. */
function limitSell(params: LimitParams, ctx: BuildContext): BuildResult {
  const from = params.from ?? "vault";
  const cashTo = params.cash_to ?? from;
  const base = sellBasics(params.asset, from, ctx);
  if (typeof base === "string") return refuse(base);
  const { a, pos, sell: s } = base;
  const limitPrice = parseUsdc(params.price);
  if (limitPrice <= 0n) return refuse("Enter a price above zero.");
  const amount = sellAmount(params, pos, from, { openOrders: s.openOrders, nowSec: ctx.nowSec });
  if (typeof amount === "string") return refuse(amount);
  if (s.openOrders.length >= MAX_OPEN_ORDERS) return refuse(`You have ${MAX_OPEN_ORDERS} open orders, the most allowed. Cancel one first.`);
  const total = limitUsdcOut(amount, limitPrice, a.decimals);
  if (total < 10_000n) return refuse("That order is too small: it would get less than one cent.");
  // Audit S-07: an order priced below the market fills at once at about the market value, so the card cap
  // is checked against the larger of the limit value and the market value. No price, no card.
  if (!pos.price) return refuse(`There is no price for ${a.name} right now, so a limit order cannot be checked. Try again later.`);
  const marketValue = assetValue(amount, pos.price, a.decimals);
  const capValue = marketValue > total ? marketValue : total;
  const days = Math.min(Math.max(0, Math.floor(params.expires_days ?? 0)), 365);
  const expiresAt = expiresAtFor(days, ctx.nowSec);
  const vs = limitVsPriceBps(limitPrice, pos.price);
  const calls = limitOrderCalls(
    { asset: a, amount, limitPrice, slippageBps: DEFAULT_SELL_SLIPPAGE_BPS, expiresAt, source: from, proceedsTo: cashTo },
    { source: from, vault: ctx.vault, vaultSellOn: s.vaultSellOn, walletAllowance: allowanceOf(s, a.token), openOrders: s.openOrders },
  );
  const pre = prereqLines(a, amount, from, s);
  // Audit S-08: the keeper skips orders under 1 USDG, and an unread keeper setting is not "on".
  // The keeper judges the larger of the limit value and the oracle floor (red audit R2-B14).
  const dust = keeperSkips(total, marketValue);
  const whoFills = dust
    ? `Only you, with Fill now on the Sell page (the ${BRAND.name} keeper skips orders under 1 ${CASH_SYM})`
    : s.keeperAllowed === true
      ? `The ${BRAND.name} keeper, or you`
      : s.keeperAllowed === false
        ? "You, or an executor you approved (the keeper is switched off)"
        : `You with Fill now. Could not read whether the ${BRAND.name} keeper may fill it`;
  // Far below the price now: it fills at once, at about the market price (never below the limit).
  const farBelow = vs !== undefined && vs <= -500;
  return finish(
    {
      action: "limit_sell",
      title: `Limit sell: ${a.name}`,
      headline: `You sell ${amt(amount, a)} (${a.name}) once it reaches ${limitPriceLabel(limitPrice)} each`,
      destination: cashTo === "vault" ? ownVault(ctx) : ownWallet(ctx),
      rows: [
        { label: "Sell", value: `${amt(amount, a)} from ${PLACE[from]}, all at once` },
        { label: "Your price", value: `${limitPriceLabel(limitPrice)} per share` },
        ...(pos.price ? [{ label: "Price now", value: `${dollars(pos.price / 100n)}${vs !== undefined ? `, so yours is ${vsPriceLabel(vs)}` : ""}` }] : []),
        { label: "You get at least", value: `${usd(total)} when it fills` },
        { label: "Expires", value: expiresAt === 0 ? "Never: it stays open until it fills or you cancel it" : `${nyDay(expiresAt)} (in ${days} ${days === 1 ? "day" : "days"})` },
        { label: `${CASH_SYM} goes to`, value: PLACE[cashTo] },
        { label: "Who fills it", value: whoFills },
        ...(farBelow ? [{ label: "Far below the price now", value: `${vsPriceLabel(vs)}: it can fill right away, worth about ${usd(marketValue)} now` }] : []),
        ...pre.rows,
        { label: "Held for this order", value: `${amt(amount, a)} in ${PLACE[from]}, not available to sell, withdraw or lock until it fills or you cancel` },
      ],
      fee: "None: selling is free. The exchange's own pool fee is paid from the sale.",
      receiverLabel: cashTo === "vault" ? "When it fills, the cash goes into your own vault" : "When it fills, the cash goes to your wallet",
      notes: [
        LIMIT_NOTE,
        ...(vs !== undefined && vs <= 0 ? ["Your price is at or below the price now, so it can fill right away at about the market price (never below your price)."] : []),
        ...pre.notes,
        "Nothing is sold while the market is closed. You can cancel the order any time.",
      ],
      calls,
      usdcValue: capValue,
      doneMessage: "Limit sell order placed.",
    },
    ctx,
  );
}

/** Cancel open limit sell orders for one asset or all of them, lowering wallet approvals they no longer need. */
function cancelOrder(params: { asset: string }, ctx: BuildContext): BuildResult {
  if (!SELL_ROUTER) return refuse(SELLING_NOT_LIVE);
  if (!ctx.sell) return refuse("Could not read your orders just now. Try again in a moment.");
  const s = ctx.sell;
  const a = params.asset === "all" ? undefined : assetBySymbol(params.asset);
  if (params.asset !== "all" && !a) return refuse("That asset is not available.");
  const orders = s.openOrders.filter((o) => !a || o.stock.toLowerCase() === a.token.toLowerCase());
  if (orders.length === 0) return refuse(a ? `You have no open sell orders for ${a.name}.` : "You have no open sell orders.");
  // Audit S-09: cancelOrders reverts as a whole on an order that is no longer open (an expired one), so
  // expired orders are closed with expireOrders instead, which skips anything not open.
  const live = orders.filter((o) => !isExpired(o, ctx.nowSec));
  const expired = orders.filter((o) => isExpired(o, ctx.nowSec));
  const calls = [
    ...(live.length
      ? cancelOrdersCalls(
          live.map((o) => o.id),
          s.openOrders,
          (token) => s.walletAllowances[token.toLowerCase()],
        )
      : []),
    ...(expired.length ? [expireOrdersCall(expired.map((o) => o.id))] : []),
  ];
  const shown = orders.slice(0, 5).map((o) => {
    const asset = ASSETS.find((x) => x.token.toLowerCase() === o.stock.toLowerCase());
    const what = asset ? amt(o.amount, asset) : "an asset";
    return { label: `Order ${o.id}`, value: `Sell ${what} at ${limitPriceLabel(o.limitPrice)} each, from ${PLACE[accountOf(o.source)]}${isExpired(o, ctx.nowSec) ? " (expired)" : ""}` };
  });
  const n = orders.length;
  return finish(
    {
      action: "cancel_order",
      title: n === 1 ? "Cancel a sell order" : `Cancel ${n} sell orders`,
      headline: `You cancel ${n === 1 ? "one open sell order" : `${n} open sell orders`}${a ? ` for ${a.name}` : ""}`,
      destination: { kind: "none" },
      rows: [...shown, ...(n > shown.length ? [{ label: "And", value: `${n - shown.length} more` }] : [])],
      fee: "None.",
      receiverLabel: "Nothing is sent anywhere",
      notes: [
        "Nothing is sold. Your tokens stay where they are.",
        ...(calls.some((c) => c.functionName === "approve") ? ["Your wallet approval for selling is lowered to what your other open orders still need."] : []),
        ...(expired.length ? [`${expired.length === 1 ? "One order has" : `${expired.length} orders have`} expired already: ${expired.length === 1 ? "it is" : "they are"} cleaned up in the same step.`] : []),
      ],
      calls,
      usdcValue: 0n,
      doneMessage: n === 1 ? "Order cancelled." : "Orders cancelled.",
    },
    ctx,
  );
}

/** The Borrow page's "needs repay to unlock" test (lib/borrow-legs.ts), also true while the token's oracle flag is on. */
function repayUnlockNeeded(pos: PositionLike, limitUnknown: boolean, ctx: BuildContext): boolean {
  const flagged = ctx.oraclePaused?.[pos.asset.token.toLowerCase()] === true;
  return needsRepayToUnlock(pos as BorrowPos, limitUnknown || flagged);
}

/**
 * "Repay this loan and unlock" as a chat card: the Borrow page's own batch (lib/borrow-legs.ts
 * repayAndUnlockCalls), with the same approval rule (exact amount, only when the allowance is too small). An exit:
 * a full repayment and an unlock never need a price, the attestation or the country check (lib/tx-eligibility.ts).
 */
function repayAndUnlock(pos: PositionLike, ctx: BuildContext): BuildResult {
  if (!ctx.vault) return refuse("You have no vault yet.");
  const a = pos.asset;
  const bp = basketPositions(ctx).find((x) => x.asset.symbol === a.symbol) ?? (pos as BorrowPos);
  const { approve, calls } = repayAndUnlockCalls(ctx.vault, bp, ctx.nowSec);
  if (calls.length === 0) return refuse(`You have no ${a.symbol} loan with ${a.symbol} locked.`);
  const rp = repayAllPlan([bp], ctx.nowSec);
  if (repayAllApproval(rp.owed) > ctx.walletUsdc) return refuse(`Not enough ${CASH_SYM} in your wallet: closing your ${a.symbol} loan takes about ${usd(rp.owed)}, and your wallet has ${usd(ctx.walletUsdc)}.`);
  const steps = [...approvalIfNeeded(ADDR.cash, ctx.vault, approve, ctx.vaultUsdcAllowance, `Allow your vault to take the ${CASH_SYM}`), ...calls];
  const problem = checkCalls(steps, ctx);
  if (problem) return refuse(`Stopped for safety: ${problem}.`);
  return finish(
    {
      action: "unlock",
      title: `Repay your ${a.symbol} loan and unlock`,
      headline: `You repay your ${a.symbol} loan in full, about ${dollars(rp.owed)}, and unlock all your ${a.symbol}`,
      destination: ownVault(ctx),
      rows: [
        { label: "You pay", value: `about ${usd(rp.owed)} from your wallet` },
        { label: "You unlock", value: amt(bp.collateral, a) },
        { label: `${BRAND.name} fee owed`, value: rp.feeUnknown.length ? `could not be read, so the approval allows up to ${usd(rp.feeRoom)} for it (your vault takes only what is owed)` : `${usd(bp.fee ?? 0n)} (paid first)` },
        { label: "Owed after", value: `0 ${CASH_SYM}` },
      ],
      fee: `${fmtPct(BORROW_FEE_BPS)} a year on the loan, built up so far and paid first. Included above.`,
      receiverLabel: "Paid from your wallet into your own vault's loan",
      notes: [
        `The price for ${a.symbol} is not available right now, so locked ${a.symbol} can only come out once the loan is repaid. This does both in one step.`,
        "Repaying all also covers interest that builds up until the transaction lands. Your vault takes only what is owed.",
        `Afterwards all your ${a.symbol} is free in your vault: you can withdraw it.`,
      ],
      calls: vaultBatch(ctx.vault, steps, `Repay your ${a.symbol} loan and unlock`),
      usdcValue: rp.owed,
      doneMessage: `${a.symbol} loan repaid. All your ${a.symbol} is free: you can withdraw it now.`,
    },
    ctx,
  );
}

function withdraw(params: { asset: string; amount: string; unit: "percent" | "tokens" | "usdc" }, ctx: BuildContext): BuildResult {
  if (params.asset === CASH_SYM) return withdrawCash(params, ctx);
  const a = assetBySymbol(params.asset);
  if (!a) return refuse("That asset is not available.");
  if (!ctx.vault) return refuse("You have no vault yet, so there is nothing to take out.");
  const pos = ctx.positions.find((p) => p.asset.symbol === a.symbol);
  if (!pos) return refuse("That asset is not available.");
  if (pos.transfersPaused) return refuse(`Transfers of ${a.name} are paused by the issuer right now. Nothing is lost: it is still yours, and this works again once the pause ends.`);
  // With a loan open the page offers free stock plus what the loan can spare (the same maths). When the market's
  // price is refused, locked stock cannot come out on its own: offer the page's "Repay this loan and unlock".
  const lim = vaultLimit(pos, ctx);
  // What open vault sell orders hold is not available to take out (lib/sell.ts holdingOf). Free stock comes out
  // before locked stock, so with any order holding tokens the most is Available itself (the Borrow page's rule).
  const vh = ctx.sell ? holdingOf(ctx.sell.openOrders, a.token, "vault", pos.idle, ctx.nowSec) : undefined;
  const maxOut = vh && vh.reserved > 0n && vh.available < lim.withdrawable ? vh.available : lim.withdrawable;
  if (vh && vh.reserved > 0n) {
    const want = resolveAmount(params, pos, maxOut);
    const wanted = typeof want === "bigint" ? want : resolveAmount(params, pos, lim.withdrawable);
    const block = typeof wanted === "bigint" && wanted > maxOut ? reservedBlock(wanted, vh, ctx.sell!.openOrders, a.token, "vault", ctx.nowSec, a.symbol, a.decimals) : undefined;
    if (block) return refuse(block.text + freeItHint(a), [heldBy(a, vh, block.cancel?.ids)]);
  }
  const requested = resolveAmount(params, pos, maxOut);
  if (typeof requested === "string" && repayUnlockNeeded(pos, lim.limitUnknown, ctx) && typeof resolveAmount(params, pos, pos.idle + pos.collateral) === "bigint") return repayAndUnlock(pos, ctx);
  if (!pos.price) return refuse(`There is no price for ${a.name} right now.`);
  const amount = requested;
  if (typeof amount === "string") return refuse(amount);
  const value = assetValue(amount, pos.price, a.decimals);
  return finish(
    {
      action: "withdraw",
      title: `Withdraw ${a.name}`,
      headline: `You take ${amt(amount, a)} (${a.name}) out of your vault to your wallet`,
      destination: ownWallet(ctx),
      rows: [
        { label: "Take out", value: amt(amount, a) },
        { label: "Worth about", value: `${usd(value)} at the current price` },
      ],
      fee: "None.",
      receiverLabel: "Goes to your wallet",
      notes: vh && vh.reserved > 0n ? [`${amt(vh.reserved, a)} stays in your vault, held by your open sell orders.`] : [],
      calls: [withdrawCall(ctx.vault, a, amount, ctx.me)],
      usdcValue: value,
      doneMessage: `${a.name} sent to your wallet.`,
    },
    ctx,
  );
}

/** Positions with the oraclePaused flags read for this card (ctx.oraclePaused), for the basket rules. */
function basketPositions(ctx: BuildContext): BorrowPos[] {
  return ctx.positions.map((p) => {
    const flag = ctx.oraclePaused?.[p.asset.token.toLowerCase()];
    // A liquidation limit read as 0 with stock locked means the market's oracle did not answer (red audit
    // R2-B01): that market takes no new borrowing (the batch would revert), repay and unlock-to-limit still work.
    const limitFailed = p.asset.borrowable && p.maxDebt === 0n && p.collateral > 0n;
    // What open sell orders hold is never offered for a lock (lib/sell.ts holdingOf; the Borrow page does the same).
    const reserved = ctx.sell
      ? {
          reservedIdle: holdingOf(ctx.sell.openOrders, p.asset.token, "vault", p.idle, ctx.nowSec).reserved,
          reservedWallet: holdingOf(ctx.sell.openOrders, p.asset.token, "wallet", p.wallet, ctx.nowSec).reserved,
        }
      : {};
    return { ...p, ...(flag !== undefined ? { oraclePaused: flag } : {}), ...(limitFailed ? { limitFailed: true } : {}), ...reserved };
  });
}

/** A WAD health as a number with 4 decimals kept, or null with no loan. */
const healthNum = (h: bigint | undefined): number | null => (h === undefined ? null : Number((h * 10_000n) / WAD) / 10_000);

/** "tNVDA $3.00, tSPY $2.00": the split of an amount across legs, in plain words. */
function splitText(b: Basket, parts: readonly bigint[]): string {
  return b.positions
    .map((x, i) => ({ x, v: parts[i] ?? 0n }))
    .filter((p) => p.v > 0n)
    .map((p) => `${p.x.asset.symbol} ${dollars(p.v)}`)
    .join(", ");
}

/**
 * Borrow (docs/BORROW-BASKET.md): one amount split across the locked stocks (asset "all_collateral") or
 * against one stock, by the same planner as the Borrow page (lib/borrow-legs.ts planBorrow): each leg at
 * most the chosen level's share of its liquidation limit (so health never ends below the level), 1%
 * headroom, legs with a paused price left out, High off and Mid at most while prices are from the last
 * market close. Free stock is locked only when the person asked for it (`lock_free_stock`).
 */
function borrow(params: { asset: string; usdc: string; risk: "low" | "mid" | "high"; lock_free_stock?: boolean }, ctx: BuildContext): BuildResult {
  const all = params.asset === "all_collateral";
  const a = all ? undefined : assetBySymbol(params.asset);
  if (!all && !a) return refuse("That asset is not available.");
  if (a && !a.borrowable) return refuse(`${a.name} is invest only: there is no lending market to borrow against it.`);
  const vault = ctx.vault ?? ctx.predictedVault;
  if (!vault) return refuse("Could not find your vault address. Try again.");
  const usdc = parseUsdc(params.usdc);
  if (usdc <= 0n) return refuse("Enter an amount above zero.");
  if (usdc > CARD_CAP_UNITS) return refuse(`A chat card can move at most ${CARD_CAP_LABEL}. Use a smaller amount, or the Borrow page.`);
  const b = basketOf(
    basketPositions(ctx).filter((p) => p.asset.borrowable && (all || p.asset.symbol === a!.symbol)),
    ctx.nowSec,
  );
  if (b.positions.length === 0) return refuse("There is no lending market to borrow against right now.");
  if (a && !b.status[0].usable) return refuse(b.status[0].reason ?? `${a.symbol} cannot take a new loan right now. You can still repay.`);
  if (all && b.status.every((s) => !s.usable)) return refuse("None of your stocks can take a new loan right now: their prices are paused or missing. You can still repay.");
  const lock = params.lock_free_stock === true;
  const plan = planBorrow(b, usdc, ctx.borrowCapBps, { risk: params.risk, lock });
  // Locking free stock never takes what open sell orders hold (lib/sell.ts). When the free stock would be
  // enough without those holds, say so in the shared words, per stock, with the orders to cancel.
  if (!plan.ok && lock && ctx.sell && (plan.code === "collateral" || plan.code === "collateral_with_free")) {
    const unheld = basketOf(
      b.positions.map((p) => ({ ...p, reservedIdle: 0n, reservedWallet: 0n })),
      ctx.nowSec,
    );
    if (planBorrow(unheld, usdc, ctx.borrowCapBps, { risk: params.risk, lock: true }).ok) {
      const lines: string[] = [];
      const held: HeldBy[] = [];
      for (const p of b.positions) {
        if ((p.reservedIdle ?? 0n) + (p.reservedWallet ?? 0n) <= 0n) continue;
        const total = p.idle + p.wallet;
        const block = lockReservedBlock(total, ctx.sell.openOrders, p.asset.token, p.idle, p.wallet, ctx.nowSec, p.asset.symbol, p.asset.decimals);
        if (!block) continue;
        lines.push(block.text);
        const reserved = (p.reservedIdle ?? 0n) + (p.reservedWallet ?? 0n);
        held.push({ symbol: p.asset.symbol, decimals: p.asset.decimals, total, reserved, available: total - reserved, ids: block.cancel?.ids ?? [] });
      }
      if (lines.length)
        return refuse(
          `At ${RISK_LABEL[params.risk]} risk this needs more free stock than is available to lock. ${lines.join(" ")}${held.length === 1 ? freeItHint(b.positions.find((p) => p.asset.symbol === held[0].symbol)!.asset) : ' To free it, say "cancel my orders".'}`,
          held,
        );
    }
  }
  if (!plan.ok) {
    if (plan.code === "collateral") {
      const canLock = planBorrow(b, usdc, ctx.borrowCapBps, { risk: params.risk, lock: true }).ok;
      return refuse(
        canLock
          ? `At ${RISK_LABEL[params.risk]} risk your locked collateral covers up to ${usd(plan.room)}. Say "and lock what is needed" to lock just enough free stock in the same step.`
          : `At ${RISK_LABEL[params.risk]} risk you can borrow up to ${usd(plan.room)} against what is locked now, and your free stock is not enough for ${usd(usdc)}. Borrow less or add more stock.`,
      );
    }
    if (plan.code === "collateral_with_free") return refuse(`At ${RISK_LABEL[params.risk]} risk, even with your free stock locked, you can borrow about ${usd(plan.room)}. Borrow less or add more stock.`);
    return refuse(plan.reason);
  }
  const allowanceTo = (token: Address) => ctx.assetAllowances?.[token.toLowerCase()] ?? (a && token.toLowerCase() === a.token.toLowerCase() ? ctx.assetAllowance.toVault : 0n);
  const steps: Call[] = [];
  if (!ctx.vault) steps.push(createVaultCall(ctx.me));
  if (plan.raiseCap) steps.push(raiseCapCall(vault));
  steps.push(...lockPartCalls(vault, plan.locks, allowanceTo));
  steps.push(...borrowPartCalls(vault, b.positions, plan.parts, ctx.me));
  const problem = checkCalls(steps, ctx);
  if (problem) return refuse(`Stopped for safety: ${problem}.`);
  const before = summarize(b.legs, ctx.borrowCapBps);
  const after = summarize(plan.after, plan.capBps);
  const used = b.positions.map((x, i) => ({ x, i })).filter((u) => plan.parts[u.i] > 0n);
  const liq = used
    .map((u) => {
      const lp = liquidationPrice(u.x, plan.after[u.i]);
      return lp && u.x.price ? `${u.x.asset.symbol} at $${fmtPrice(lp)} (now $${fmtPrice(u.x.price)}, a ${100n - (lp * 100n) / u.x.price}% fall)` : undefined;
    })
    .filter((x): x is string => !!x);
  const cost = [...new Set(used.map((u) => `${(liquidationCost(u.x.asset.lltv).ofCollateralBps / 100).toFixed(1)}%`))];
  const what = used.length === 1 ? used[0].x.asset.symbol : "your locked stocks";
  return finish(
    {
      action: "borrow",
      title: used.length === 1 ? `Borrow against ${used[0].x.asset.symbol}` : "Borrow against your collateral",
      headline: `You borrow ${dollars(usdc)} ${CASH_SYM} against ${what}`,
      destination: ownWallet(ctx),
      health: { before: healthNum(before.weakest), after: healthNum(after.weakest) },
      rows: [
        { label: "Borrow", value: usd(usdc) },
        ...(used.length > 1 ? [{ label: "Split", value: `${splitText(b, plan.parts)}, so each loan has the same safety` }] : []),
        ...plan.locks.map((l) => ({
          label: "Lock first",
          value: `${amt(l.fromIdle + l.fromWallet, l.pos.asset)}${l.fromWallet > 0n ? ` (${amt(l.fromWallet, l.pos.asset)} from your wallet)` : " from your vault"}`,
        })),
        { label: "Loans after", value: `${usd(after.debt)} in total` },
        { label: "Weakest loan after", value: `${fmtHealth(after.weakest)} (${RISK_LABEL[params.risk]} risk keeps each loan at ${fmtHealth(minHealthFor(params.risk))} or more)` },
        ...(liq.length ? [{ label: liq.length === 1 ? "Liquidation price" : "Liquidation prices", value: liq.join("; ") }] : []),
        ...(plan.raiseCap ? [{ label: "Vault safety cap", value: "Raised to 65% (your High risk choice)" }] : []),
      ],
      fee: `${fmtPct(BORROW_FEE_BPS)} a year on the loan, paid when you repay. You receive the full amount. The lending market also charges variable interest.`,
      receiverLabel: `${CASH_SYM} goes to your wallet`,
      notes: [
        ...(used.length > 1 ? ["Each stock is its own loan at Morpho. If one stock falls a lot, only that loan can be liquidated."] : []),
        ...(b.weekend ? ["Prices are from the last market close and can jump when the market opens, so new borrowing is capped at Mid risk until then."] : []),
        ...b.status.filter((s) => !s.usable && s.reason).map((s) => s.reason!),
        `If prices fall far enough, part of the collateral can be sold to repay the loan (about ${cost.join(" or ")} of the collateral taken). Not investment advice.`,
      ],
      calls: vaultBatch(vault, steps, plan.locks.length ? `Lock and borrow ${usd(usdc)}` : `Borrow ${usd(usdc)}`),
      usdcValue: usdc,
      doneMessage: `Borrowed. The ${CASH_SYM} is in your wallet.`,
    },
    ctx,
  );
}

/**
 * Repay (an exit: never refused for a paused price, the attestation or the country). Split across loans
 * riskiest first, counting each loan's SaveEZ fee, which EmployeeVault.repay pays before the loan.
 */
function repay(params: { asset: string; usdc: string; all: boolean }, ctx: BuildContext): BuildResult {
  if (!ctx.vault) return refuse("You have no loan to repay.");
  const b = basketOf(basketPositions(ctx), ctx.nowSec);
  const loans = b.positions.filter((p) => p.debt > 0n);
  const scope = params.asset === "every_loan" ? loans : loans.filter((p) => p.asset.symbol === params.asset);
  if (!scope.length) return refuse(params.asset === "every_loan" ? "You have no loan to repay." : `You have no loan against ${assetBySymbol(params.asset)?.name ?? params.asset}.`);
  const owedOf = (p: BorrowPos) => p.debt + (p.fee ?? 0n);
  const owed = scope.reduce((s, p) => s + owedOf(p), 0n);
  if (owed === 0n) return refuse("You owe nothing on that loan, so there is nothing to repay.");
  const wanted = params.all ? owed : parseUsdc(params.usdc);
  if (wanted <= 0n) return refuse("Enter an amount above zero.");
  const all = params.all || wanted >= owed;
  const inScope = b.positions.map((p) => scope.includes(p));
  const split = all ? b.positions.map((p, i) => (inScope[i] ? owedOf(p) : 0n)) : splitRepay(wanted, b.legs.map((l, i) => (inScope[i] ? l : { ...l, debt: 0n, fee: 0n })), ctx.borrowCapBps);
  const parts = b.positions.map((p, i) => ({ asset: p.asset, usdc: split[i] }));
  const total = split.reduce((s, v) => s + v, 0n);
  if (total > ctx.walletUsdc) return refuse(`Your wallet has ${usd(ctx.walletUsdc)}; this repayment needs ${usd(total)}.`);
  // Repay all: the Borrow page's own plan (lib/borrow-legs.ts repayAllPlan): every loan plus its fee with a small
  // margin for interest until it lands (R2-B14), and a safe upper bound for a fee that could not be read, so the
  // vault's repay(MAX), which pulls debt + fee, never fails on a missing read. The vault takes only what is owed.
  const rp = all ? repayAllPlan(scope, ctx.nowSec) : undefined;
  const approve = rp ? rp.approve : total;
  const feeUnknown = scope.filter((p) => p.debt > 0n && p.feeKnown === false).map((p) => p.asset.symbol);
  const steps = [...approvalIfNeeded(ADDR.cash, ctx.vault, approve, ctx.vaultUsdcAllowance, `Allow your vault to take the ${CASH_SYM}`), ...repayCalls(ctx.vault, parts, all)];
  const problem = checkCalls(steps, ctx);
  if (problem) return refuse(`Stopped for safety: ${problem}.`);
  const fees = scope.reduce((s, p) => s + (p.fee ?? 0n), 0n);
  // Health after: the fee is paid first, then the rest lowers the loan.
  const afterLegs = b.legs.map((l, i) => ({ ...l, debt: all && inScope[i] ? 0n : l.debt - loanReduction(l, split[i]) }));
  const weakest = (legs: Leg[]) => {
    let w: bigint | undefined;
    legs.forEach((l, i) => {
      const h = inScope[i] ? healthOf(l) : undefined;
      if (h !== undefined && (w === undefined || h < w)) w = h;
    });
    return w;
  };
  const name = params.asset === "every_loan" ? "your loans" : `your ${scope[0].asset.symbol} loan`;
  return finish(
    {
      action: "repay",
      title: all ? "Repay in full" : "Repay part of your loan",
      headline: all ? `You repay ${name} in full, about ${dollars(total)} ${CASH_SYM}` : `You repay ${dollars(total)} ${CASH_SYM} of ${name}`,
      destination: ownVault(ctx),
      health: { before: healthNum(weakest(b.legs)), after: healthNum(weakest(afterLegs)) },
      rows: [
        { label: "You pay", value: `${all ? "about " : ""}${usd(total)} from your wallet` },
        ...(!all && scope.length > 1 ? [{ label: "Split", value: `${splitText(b, split)}, riskiest loan first` }] : []),
        { label: "Owed now", value: usd(owed) },
        {
          label: `${BRAND.name} fee owed`,
          value: feeUnknown.length
            ? `${usd(fees)} known; the fee on ${feeUnknown.join(", ")} could not be read${rp ? `, so the approval allows up to ${usd(rp.feeRoom)} for it (your vault takes only what is owed)` : ""}`
            : `${usd(fees)} (paid first on each loan)`,
        },
        { label: "Owed after", value: all ? `0 ${CASH_SYM}` : usd(owed > total ? owed - total : 0n) },
      ],
      fee: `${fmtPct(BORROW_FEE_BPS)} a year on the loan, built up so far and paid first. Included above.`,
      receiverLabel: "Paid from your wallet into your own vault's loan",
      notes: [
        ...(all ? ["Repaying all also covers interest that builds up until the transaction lands."] : []),
        ...(!all && feeUnknown.length ? [`The ${BRAND.name} fee on ${feeUnknown.join(", ")} could not be read. It is paid first, so that loan may fall by a little less than shown.`] : []),
      ],
      calls: vaultBatch(ctx.vault, steps, all ? "Repay every loan" : "Repay your loans"),
      usdcValue: total,
      doneMessage: all ? "Loan fully repaid." : "Repayment made.",
    },
    ctx,
  );
}

/**
 * Rebalance (design 2.5): move debt from the weakest loan to the loans with room, in one signature. The
 * borrows send USDG to the person's own wallet and the repay pulls it straight back, so the wallet ends
 * where it started. It contains a borrow: card cap, attestation and country check apply (not an exit).
 */
function rebalance(params: { usdc?: string }, ctx: BuildContext): BuildResult {
  if (!ctx.vault) return refuse("You have no loan to move.");
  const b = basketOf(basketPositions(ctx), ctx.nowSec);
  const loans = b.positions.filter((p) => p.debt > 0n);
  if (loans.length === 0) return refuse("You have no loan to move.");
  if (b.legs.filter((l) => l.value > 0n).length < 2) return refuse("Moving a loan needs collateral locked in at least two stocks. Lock some of another stock first.");
  const pausedLoan = b.positions.find((p, i) => p.debt > 0n && !b.status[i].usable);
  if (pausedLoan) return refuse(`${b.status[b.positions.indexOf(pausedLoan)].reason} A loan can only be moved while every loan's price is available.`);
  const amount = params.usdc !== undefined ? parseUsdc(params.usdc) : undefined;
  if (amount !== undefined && amount <= 0n) return refuse("Enter an amount above zero.");
  const r = splitRebalance(b.legs, ctx.borrowCapBps, amount);
  if (!r) return refuse("There is nothing useful to move right now: your loans are already about as safe as each other, or the other loans have no room.");
  const from = b.positions[r.from];
  const steps = rebalanceCalls(ctx.vault, b.positions, r.from, r.x, r.to, ctx.me, ctx.vaultUsdcAllowance);
  const problem = checkCalls(steps, ctx);
  if (problem) return refuse(`Stopped for safety: ${problem}.`);
  const before = summarize(b.legs, ctx.borrowCapBps).weakest;
  const afterWeakest = r.after.reduce<bigint | undefined>((m, h) => (h === undefined ? m : m === undefined || h < m ? h : m), undefined);
  const fee = from.fee ?? 0n;
  return finish(
    {
      action: "rebalance",
      title: "Make your weakest loan safer",
      headline: `You move ${dollars(r.x)} of your ${from.asset.symbol} loan to your other loans`,
      destination: ownVault(ctx),
      health: { before: healthNum(before), after: healthNum(afterWeakest) },
      rows: [
        { label: "Repay", value: `${usd(r.x)} of your ${from.asset.symbol} loan` },
        { label: "Borrow", value: splitText(b, r.to) },
        { label: "Weakest loan", value: `${fmtHealth(before)} now, ${fmtHealth(afterWeakest)} after` },
        ...(fee > 0n ? [{ label: `${BRAND.name} fee paid`, value: `${usd(fee)}, built up on the ${from.asset.symbol} loan` }] : []),
        { label: "Your wallet", value: "Ends where it started: the borrowed cash repays the loan in the same step" },
      ],
      fee: fee > 0n ? `The ${usd(fee)} fee already built up on the ${from.asset.symbol} loan is paid first. No other fee.` : "None.",
      receiverLabel: "Stays inside your own vault's loans",
      notes: ["Each stock is its own loan at Morpho. Moving debt to stocks with room makes the weakest loan safer; it does not lower what you owe."],
      calls: vaultBatch(ctx.vault, steps, "Move part of your weakest loan to your other loans"),
      usdcValue: r.x,
      doneMessage: "Moved. Your weakest loan is safer now.",
    },
    ctx,
  );
}

/** "@maria (EZ-7KQ2M9XA)", "EZ-7KQ2M9XA", or a short address with a name if the address has a profile. */
function whoLabel(r: Extract<RecipientInfo, { ok: true }>): string {
  const name = r.username ? `@${r.username}` : null;
  if (!r.typed) return name && r.uid ? `${name} (${r.uid})` : (name ?? r.uid ?? shortAddr(r.wallet));
  return name ? `${shortAddr(r.wallet)} (${name})` : shortAddr(r.wallet);
}

/** Gifts and sends never go to the person themselves or to a SaveEZ contract. */
function badDestination(dest: Address, ctx: BuildContext): string | null {
  const l = dest.toLowerCase();
  if (l === ZERO.toLowerCase()) return "That is the zero address. Nothing can be sent there.";
  if (l === ctx.me.toLowerCase() || l === ctx.vault?.toLowerCase() || l === ctx.predictedVault?.toLowerCase()) return "That is your own wallet or vault. Sends go to someone else.";
  if (allowlist(ctx).has(l)) return `That is a ${BRAND.name} contract, not a person. Sends go to a person's wallet.`;
  return null;
}

const BOX_TEXT = { one_stock: "one stock", my_mix: "your mix", surprise: "surprise", research_pick: "research pick" } as const;
const BOX_HEADLINE = { one_stock: "a one-stock gift box", my_mix: "a gift box of your mix", surprise: "a surprise gift box", research_pick: "a research pick gift box" } as const;

/** The person's own holdings by value (top 6), as a gift mix. */
function myMix(ctx: BuildContext): MixLeg[] | string {
  const held = ctx.positions
    .filter((p) => p.price && p.idle + p.collateral > 0n)
    .map((p) => ({ token: p.asset.token, value: assetValue(p.idle + p.collateral, p.price!, p.asset.decimals) }))
    .filter((x) => x.value > 0n)
    .sort((a, b) => (b.value > a.value ? 1 : b.value < a.value ? -1 : 0))
    .slice(0, 6);
  if (!held.length) return "You hold nothing yet to copy as your mix. Ask for one stock, a surprise or a research pick instead.";
  const r = ratiosToBps(held.map((x) => ({ token: x.token, ratio: Number(x.value) })));
  return r.ok ? r.value : r.error;
}

function gift(params: { recipient_id: string; usdc: string; box: keyof typeof BOX_TEXT; asset?: string }, ctx: BuildContext): BuildResult {
  if (!GIFT_BOX) return refuse("Gift boxes are not deployed on this network.");
  const r = ctx.recipient;
  if (!r) return refuse("Could not look up who the gift is for. Try again.");
  if (!r.ok) return refuse(r.reason);
  if (r.typed) return refuse("A gift box goes to a SaveEZ ID or username.");
  const bad = badDestination(r.wallet, ctx);
  if (bad) return refuse(bad);
  const amount = parseUsdc(params.usdc);
  const problem = amountProblem(amount, ctx.walletUsdc);
  if (problem) return refuse(problem);
  let mix: MixLeg[] | "research";
  let what: string;
  if (params.box === "one_stock") {
    const a = params.asset ? assetBySymbol(params.asset) : undefined;
    if (!a) return refuse("Which stock should the box hold? Say the asset too.");
    mix = oneStockMix(a.token);
    what = a.name;
  } else if (params.box === "my_mix") {
    const m = myMix(ctx);
    if (typeof m === "string") return refuse(m);
    mix = m;
    what = m.map((l) => `${ASSETS.find((a) => a.token.toLowerCase() === l.token.toLowerCase())?.name ?? "?"} ${l.weightBps / 100}%`).join(", ");
  } else if (params.box === "surprise") {
    if (!ctx.gift?.surprise?.length) return refuse("Could not pick a surprise mix right now. Try again.");
    mix = ctx.gift.surprise;
    what = "A surprise mix of 2 to 4 assets, picked in your browser";
  } else {
    if (!ctx.gift?.researchReady) return refuse("There is no approved research to pick from yet. Ask for another box.");
    mix = "research";
    what = `Picked from the newest approved ${BRAND.name} research when they open it`;
  }
  let calls: Call[];
  try {
    calls = buildCreateCalls({ giftBox: GIFT_BOX, usdc: ADDR.cash, sender: ctx.me, recipient: r.wallet, amount, expiresAt: expiryFrom(ctx.nowSec, 30), mix, allowance: ctx.gift?.allowance ?? 0n }) as Call[];
  } catch (e) {
    return refuse(e instanceof Error ? e.message : "Could not prepare the gift.");
  }
  const who = whoLabel(r);
  return finish(
    {
      action: "gift",
      title: "Send a gift box",
      headline: `You send ${BOX_HEADLINE[params.box]} of ${usd(amount)} to ${who}`,
      destination: { kind: "recipient", address: r.wallet, ...(r.username ? { name: `@${r.username}` } : {}), ...(r.uid ? { id: r.uid } : {}) },
      rows: [
        { label: "To", value: who },
        { label: "Amount", value: `${usd(amount)} from your wallet` },
        { label: "Box", value: BOX_TEXT[params.box] },
        { label: "Holds", value: what },
        { label: "Expires", value: "In 30 days, then it goes back to you" },
      ],
      fee: "None: gifts have no fee.",
      receiverLabel: "Waits in the gift box until they open it, then buys into their own vault",
      notes: ["You can take the gift back until it is opened. Add a message from the Gifts page if you like."],
      calls,
      usdcValue: amount,
      doneMessage: "Gift sent. It waits in the gift box until they open it.",
      giftRecipient: params.recipient_id,
    },
    ctx,
    [r.wallet],
  );
}

function send(
  params: { to: { kind: "id"; id: string } | { kind: "typed_address" }; asset: string; amount: string; unit: "tokens" | "usdc"; from: "wallet" | "vault" },
  ctx: BuildContext,
): BuildResult {
  const r = ctx.recipient;
  if (!r) return refuse("Could not look up who this is for. Try again.");
  if (!r.ok) return refuse(r.reason);
  if ((params.to.kind === "typed_address") !== r.typed) return refuse("Who this is for changed. Ask again.");
  const who = whoLabel(r);
  const isUsdc = params.asset === CASH_SYM;
  const a = isUsdc ? undefined : assetBySymbol(params.asset);
  if (!isUsdc && !a) return refuse("That asset is not available.");
  // Cash goes to the person's wallet; an asset goes into their own SaveEZ vault, or straight to a typed address.
  let dest: Address;
  if (isUsdc || r.typed) dest = r.wallet;
  else if (r.vault && r.vault !== ZERO) dest = r.vault;
  else return refuse(`${who} has no ${BRAND.name} vault yet, so an asset cannot be sent to them. You can send ${CASH_SYM} or a gift box instead.`);
  const bad = badDestination(dest, ctx);
  if (bad) return refuse(bad);
  if (params.from === "vault" && !ctx.vault) return refuse("You have no vault yet. Send from your wallet instead.");

  let units: bigint;
  let value: bigint;
  let call: Call;
  let what: string;
  if (isUsdc) {
    units = parseUsdc(params.amount);
    if (units <= 0n) return refuse("Enter an amount above zero.");
    const have = params.from === "wallet" ? ctx.walletUsdc : (ctx.vaultUsdc ?? 0n);
    if (units > SEND_CAP_UNITS) return refuse(`A send from chat can move at most ${SEND_CAP_LABEL}. Use a smaller amount.`);
    if (units > have) return refuse(`Your ${params.from} has ${usd(have)}${params.from === "vault" ? " idle" : ""}.`);
    value = units;
    what = usd(units);
    call =
      params.from === "wallet"
        ? { label: `Send ${CASH_SYM} to ${who}`, address: ADDR.cash, abi: erc20Abi, functionName: "transfer", args: [dest, units] }
        : { label: `Send ${CASH_SYM} from your vault to ${who}`, address: ctx.vault!, abi: vaultAbi, functionName: "withdraw", args: [ADDR.cash, units, dest] };
  } else {
    const asset = a!;
    const pos = ctx.positions.find((p) => p.asset.symbol === asset.symbol);
    if (!pos?.price) return refuse(`There is no price for ${asset.name} right now.`);
    if (pos.transfersPaused) return refuse(`Transfers of ${asset.name} are paused by the issuer right now. Nothing is lost: it is still yours, and this works again once the pause ends.`);
    if (params.unit === "tokens") units = parseAmount(params.amount, asset.decimals);
    else {
      const want = parseUsdc(params.amount);
      units = assetForUsdc(want, pos.price, asset.decimals);
      if (units > 0n && assetValue(units, pos.price, asset.decimals) < want) units += 1n;
    }
    if (units <= 0n) return refuse("Enter an amount above zero.");
    if (assetValue(units, pos.price, asset.decimals) > SEND_CAP_UNITS) return refuse(`A send from chat can move at most ${SEND_CAP_LABEL}. Use a smaller amount.`);
    // What open sell orders hold is not available to send (lib/sell.ts holdingOf), as on the Sell and Borrow
    // pages. From the vault free stock goes first, so with any order holding tokens the most is Available itself.
    const sh = ctx.sell ? holdingOf(ctx.sell.openOrders, asset.token, params.from, params.from === "wallet" ? pos.wallet : pos.idle, ctx.nowSec) : undefined;
    const base = params.from === "wallet" ? pos.wallet : freeInVault(pos);
    const have = sh && sh.reserved > 0n && sh.available < base ? sh.available : base;
    if (sh && units > have) {
      const block = reservedBlock(units, sh, ctx.sell!.openOrders, asset.token, params.from, ctx.nowSec, asset.symbol, asset.decimals);
      if (block) return refuse(block.text + freeItHint(asset), [heldBy(asset, sh, block.cancel?.ids)]);
    }
    if (units > have)
      return refuse(
        params.from === "vault" && pos.debt > 0n && pos.collateral > 0n
          ? `Only ${amt(have, asset)} is free. The rest is locked for your loan.`
          : have === 0n
            ? `Your ${params.from} has no ${asset.name}. Buy some first, for example: /buy $${asset.symbol} 5$`
            : `Your ${params.from} has ${amt(have, asset)}.`,
      );
    value = assetValue(units, pos.price, asset.decimals);
    what = `${amt(units, asset)} (${asset.name})`;
    call =
      params.from === "wallet"
        ? { label: `Send ${asset.name} to ${who}`, address: asset.token, abi: erc20Abi, functionName: "transfer", args: [dest, units] }
        : { label: `Send ${asset.name} from your vault to ${who}`, address: ctx.vault!, abi: vaultAbi, functionName: "withdraw", args: [asset.token, units, dest] };
  }
  const notes = r.typed
    ? [
        "Sends cannot be undone. Check the full address.",
        ...(isUsdc ? [] : [`The tokens go straight to that address and leave ${BRAND.name}: they do not land in a ${BRAND.name} vault.`]),
      ]
    : ["Sends cannot be undone.", ...(isUsdc ? [] : ["It lands in their own vault as free, not locked."])];
  return finish(
    {
      action: "send",
      title: isUsdc ? `Send ${CASH_SYM}` : `Send ${a!.name}`,
      headline: `You send ${what} to ${who}`,
      destination: {
        kind: "recipient",
        address: dest,
        ...(r.username ? { name: `@${r.username}` } : {}),
        ...(r.uid ? { id: r.uid } : {}),
        ...(r.typed ? { confirmSuffix: confirmSuffixOf(dest) } : {}),
      },
      rows: [
        { label: "To", value: r.typed ? dest : who },
        { label: "Amount", value: what },
        ...(isUsdc ? [] : [{ label: "Worth about", value: `${usd(value)} at the current price` }]),
        { label: "From", value: params.from === "wallet" ? "Your wallet" : "Your vault" },
      ],
      fee: "None.",
      receiverLabel: r.typed ? "Goes to the address you typed" : isUsdc ? `Goes to ${who}'s wallet` : `Goes into ${who}'s own vault`,
      notes,
      calls: [call],
      usdcValue: value,
      doneMessage: `Sent to ${who}.`,
    },
    ctx,
    [dest],
  );
}

function earn(params: { usdc: string }, ctx: BuildContext): BuildResult {
  // Undefined: the factory read failed (usePlan); ZERO: earning is switched off on this network.
  if (!ctx.yieldAdapter) return refuse("Could not check whether earning is available just now, so nothing was prepared. Try again in a moment.");
  if (ctx.yieldAdapter.toLowerCase() === ZERO.toLowerCase()) return refuse("Earning interest is not available on this network right now.");
  const vault = ctx.vault ?? ctx.predictedVault;
  if (!vault) return refuse("Could not find your vault address. Try again.");
  const amount = parseUsdc(params.usdc);
  if (amount <= 0n) return refuse("Enter an amount above zero.");
  const idle = ctx.vault ? (ctx.vaultUsdc ?? 0n) : 0n;
  const fromVault = amount < idle ? amount : idle;
  const fromWallet = amount - fromVault;
  if (fromWallet > ctx.walletUsdc) return refuse(`That needs ${usd(fromWallet)} from your wallet, which has ${usd(ctx.walletUsdc)}.`);
  const calls: Call[] = [];
  if (!ctx.vault) calls.push(createVaultCall(ctx.me));
  calls.push(...approvalIfNeeded(ADDR.cash, vault, fromWallet, ctx.vaultUsdcAllowance, `Allow your vault to take the ${CASH_SYM}`));
  calls.push({ label: "Start earning interest", address: vault, abi: vaultAbi, functionName: "earn", args: [amount] });
  const now = ctx.earning?.balance ?? 0n;
  return finish(
    {
      action: "earn",
      title: `Earn interest on ${CASH_SYM}`,
      headline: `You put ${usd(amount)} to work earning interest`,
      destination: ownVault(ctx),
      rows: [
        { label: "Put to work", value: usd(amount) },
        ...(fromVault > 0n ? [{ label: "From your vault", value: usd(fromVault) }] : []),
        ...(fromWallet > 0n ? [{ label: "From your wallet", value: usd(fromWallet) }] : []),
        { label: "Earning after", value: `about ${usd(now + amount)}` },
      ],
      fee: `${fmtPct(EARN_FEE_BPS)} a year of the amount earning, taken only out of the interest.`,
      receiverLabel: "Stays in your own vault's name, controlled only by your wallet",
      notes: ["Interest comes from an outside lending vault, so it is variable and not guaranteed. You can take it back any time."],
      calls,
      usdcValue: amount,
      doneMessage: `Your ${CASH_SYM} is now earning interest.`,
    },
    ctx,
  );
}

function stopEarning(params: { usdc: string }, ctx: BuildContext): BuildResult {
  if (!ctx.vault) return refuse("You have nothing earning interest.");
  if (!ctx.yieldAdapter) return refuse("Could not check your earning settings just now, so nothing was prepared. Try again in a moment.");
  if (ctx.yieldAdapter.toLowerCase() === ZERO.toLowerCase()) return refuse("Earning interest is not available on this network right now.");
  const e = ctx.earning;
  // usePlan leaves `earning` undefined when its reads failed (red audit C-03): never say "nothing earning" then.
  if (!e) return refuse("Could not read your earning balance just now, so nothing was prepared. Try again in a moment.");
  if (e.balance === 0n) return refuse("You have nothing earning interest.");
  const interest = e.balance > e.principal ? e.balance - e.principal : 0n;
  const fee = e.feeOwed < interest ? e.feeOwed : interest;
  const available = e.balance - fee;
  const all = params.usdc === "all";
  let amount: bigint;
  if (all) amount = available;
  else {
    amount = parseUsdc(params.usdc);
    if (amount <= 0n) return refuse("Enter an amount above zero.");
    if (amount > available) return refuse(`You can take back up to ${usd(available)} right now (after the ${BRAND.name} fee on the interest). Say "all" to take everything.`);
  }
  return finish(
    {
      action: "stop_earning",
      title: all ? `Take all earning ${CASH_SYM} back` : `Take earning ${CASH_SYM} back`,
      headline: all ? `You take all your earning ${CASH_SYM} back to your wallet, about ${usd(available)} with its interest` : `You take ${usd(amount)} back from earning to your wallet`,
      destination: ownWallet(ctx),
      rows: [
        { label: "You get", value: `${all ? "about " : ""}${usd(amount)} to your wallet` },
        { label: "Earning now", value: usd(e.balance) },
        { label: "Interest so far", value: usd(interest) },
        { label: `${BRAND.name} fee`, value: `${usd(fee)}, only out of the interest` },
        ...(all ? [] : [{ label: "Still earning after", value: `about ${usd(available - amount)}` }]),
      ],
      fee: `${fmtPct(EARN_FEE_BPS)} a year of the amount earning, taken only out of the interest. Included above.`,
      receiverLabel: "Goes to your wallet",
      notes: all ? ["Interest keeps building until the transaction lands, so you may get a little more."] : [],
      calls: [{ label: all ? `Take all earning ${CASH_SYM} back` : `Take earning ${CASH_SYM} back`, address: ctx.vault, abi: vaultAbi, functionName: "stopEarning", args: [all ? MAX_UINT : amount, ctx.me] }],
      usdcValue: amount,
      doneMessage: `${CASH_SYM} is back in your wallet.`,
    },
    ctx,
  );
}

type AssetAmountParams = { asset: string; amount: string; unit: "percent" | "tokens" | "usdc" };
type LockParams = AssetAmountParams & { more?: AssetAmountParams[] };

/** Tokens of `params` out of `base` (percent of base, a number of tokens, or a cash value rounded up). */
function amountOf(params: AssetAmountParams, pos: PositionLike, base: bigint): bigint | string {
  const a = pos.asset;
  if (params.unit === "percent") {
    const bps = parseAmount(params.amount, 2);
    if (bps <= 0n || bps > 10_000n) return "The percent must be between 0 and 100.";
    return bps === 10_000n ? base : (base * bps) / 10_000n;
  }
  if (params.unit === "tokens") return parseAmount(params.amount, a.decimals);
  if (!pos.price) return `There is no price for ${a.name} right now.`;
  const want = parseUsdc(params.amount);
  let out = assetForUsdc(want, pos.price, a.decimals);
  if (assetValue(out, pos.price, a.decimals) < want) out += 1n;
  return out;
}

/**
 * Lock free assets in the vault as collateral: one asset, several at once, or the stock whose loan is
 * weakest. One signature (a vault batch). Only borrowable assets, only stock already free in the vault.
 */
function lock(params: LockParams, ctx: BuildContext): BuildResult {
  if (!ctx.vault) return refuse("You have no vault yet. Buy something first, then lock it.");
  const b = basketOf(basketPositions(ctx), ctx.nowSec);
  const entries: AssetAmountParams[] = [{ asset: params.asset, amount: params.amount, unit: params.unit }, ...(params.more ?? [])];
  const picks: { pos: PositionLike; amount: bigint; i: number }[] = [];
  for (const e of entries) {
    let sym = e.asset;
    if (sym === "weakest") {
      const w = summarize(b.legs, ctx.borrowCapBps).weakestIndex;
      if (w === undefined) return refuse("You have no loan yet, so there is no weakest loan. Name the stock to lock.");
      sym = b.positions[w].asset.symbol;
    }
    const a = assetBySymbol(sym);
    if (!a) return refuse("That asset is not available.");
    if (!a.borrowable) return refuse(`${a.name} is invest only: it cannot be locked as collateral.`);
    if (picks.some((p) => p.pos.asset.symbol === a.symbol)) return refuse(`${a.symbol} is named twice. Name each stock once.`);
    const pos = ctx.positions.find((p) => p.asset.symbol === a.symbol);
    if (!pos?.price) return refuse(`There is no price for ${a.name} right now.`);
    if (pos.idle <= 0n) return refuse(`You have no free ${a.symbol} in your vault to lock.`);
    // What open vault sell orders hold is not available to lock (lib/sell.ts holdingOf), as on the Borrow page.
    const vh = ctx.sell ? holdingOf(ctx.sell.openOrders, a.token, "vault", pos.idle, ctx.nowSec) : undefined;
    const lockable = vh ? vh.available : pos.idle;
    const amount = amountOf(e, pos, lockable);
    if (typeof amount === "string") return refuse(amount);
    const block = vh ? reservedBlock(amount > 0n ? amount : 1n, vh, ctx.sell!.openOrders, a.token, "vault", ctx.nowSec, a.symbol, a.decimals) : undefined;
    if (block) return refuse(block.text + freeItHint(a), [heldBy(a, vh!, block.cancel?.ids)]);
    if (amount <= 0n) return refuse("Enter an amount above zero.");
    if (amount > lockable) return refuse(`You have ${amt(lockable, a)} free in your vault.`);
    picks.push({ pos, amount, i: b.positions.findIndex((x) => x.asset.symbol === a.symbol) });
  }
  const value = picks.reduce((s, p) => s + assetValue(p.amount, p.pos.price!, p.pos.asset.decimals), 0n);
  const afterLegs = b.legs.map((l, i) => {
    const p = picks.find((x) => x.i === i);
    return p ? addValue(l, assetValue(p.amount, p.pos.price!, p.pos.asset.decimals)) : l;
  });
  const before = summarize(b.legs, ctx.borrowCapBps);
  const after = summarize(afterLegs, ctx.borrowCapBps);
  const calls: Call[] = picks.map((p) => ({ label: `Lock ${p.pos.asset.symbol} as collateral`, address: ctx.vault!, abi: vaultAbi, functionName: "addCollateral", args: [p.pos.asset.token, p.amount] }));
  const names = picks.map((p) => p.pos.asset.symbol).join(", ");
  return finish(
    {
      action: "lock",
      title: picks.length === 1 ? `Lock ${picks[0].pos.asset.symbol} as collateral` : "Lock collateral",
      headline: `You lock ${picks.map((p) => amt(p.amount, p.pos.asset)).join(" and ")}, worth about ${dollars(value)}`,
      destination: ownVault(ctx),
      health: { before: healthNum(before.weakest), after: healthNum(after.weakest) },
      rows: [
        ...picks.map((p) => ({ label: "You lock", value: `${amt(p.amount, p.pos.asset)}, worth about ${dollars(assetValue(p.amount, p.pos.price!, p.pos.asset.decimals))}` })),
        { label: "Available to borrow after", value: usd(after.available) },
        ...(after.weakest !== undefined ? [{ label: "Weakest loan after", value: fmtHealth(after.weakest) }] : []),
      ],
      fee: "None.",
      receiverLabel: "Stays in your own vault, controlled only by your wallet",
      notes: [`Locked ${names} backs only ${picks.length === 1 ? "its own loan" : "each stock's own loan"}. It stays yours and in your vault; unlock it any time the loan allows.`],
      calls: vaultBatch(ctx.vault, calls, `Lock ${names} as collateral`),
      usdcValue: value,
      doneMessage: `Locked. Your ${names} can now back a loan.`,
    },
    ctx,
  );
}

/**
 * Unlock locked collateral back to free in the vault (an exit: never refused for the attestation or the
 * country). Limited by the vault's own cap with the loan open (lib/withdraw-limit.ts, EmployeeVault._checkCap).
 */
function unlock(params: AssetAmountParams, ctx: BuildContext): BuildResult {
  const a = assetBySymbol(params.asset);
  if (!a) return refuse("That asset is not available.");
  if (!a.borrowable) return refuse(`${a.name} is invest only: it cannot be locked or unlocked.`);
  if (!ctx.vault) return refuse("You have no vault yet.");
  const pos = ctx.positions.find((p) => p.asset.symbol === a.symbol);
  if (!pos || pos.collateral <= 0n) return refuse(`You have no ${a.symbol} locked.`);
  const amount = amountOf(params, pos, pos.collateral);
  if (typeof amount === "string") return refuse(amount);
  if (amount <= 0n) return refuse("Enter an amount above zero.");
  if (amount > pos.collateral) return refuse(`You have ${amt(pos.collateral, a)} locked.`);
  // Red audit R2-B09: the same limit as the Borrow page. The adapter's limit (with the D-C-10 margin) as read;
  // a read that failed (0 with collateral locked) is "unknown", so nothing locked comes out with a loan open.
  // Only a caller that never read it (no field at all) falls back to the feed price.
  const feedMax = pos.price ? (assetValue(pos.collateral, pos.price, a.decimals) * a.lltv) / WAD : 0n;
  const lim = withdrawLimit({ idle: 0n, collateral: pos.collateral, debt: pos.debt, fee: pos.fee, maxDebt: pos.maxDebt === undefined ? feedMax : pos.maxDebt, capBps: ctx.borrowCapBps });
  // The market's price is refused with the loan open: the page offers "Repay this loan and unlock" (one batch).
  if (amount > lim.unlockable && repayUnlockNeeded(pos, lim.limitUnknown, ctx)) return repayAndUnlock(pos, ctx);
  if (amount > lim.unlockable)
    return refuse(
      lim.limitUnknown
        ? `The price for ${a.symbol} is not available, so locked ${a.symbol} can only come out once the ${a.symbol} loan is repaid. Repay it in full to unlock everything.`
        : `Your ${a.symbol} loan needs this collateral. You can unlock up to ${amt(lim.unlockable, a)} now. Repay first, or unlock less.`,
    );
  const collateralAfter = pos.collateral - amount;
  const value = pos.price ? assetValue(amount, pos.price, a.decimals) : 0n;
  // Health from the basket leg (the Borrow page's one source): the limit scales with what stays locked.
  const leg = basketLeg(pos, legStatus(pos, ctx.nowSec));
  const legAfter: Leg = { ...leg, value: (leg.value * collateralAfter) / pos.collateral, ...(leg.maxDebt !== undefined ? { maxDebt: (leg.maxDebt * collateralAfter) / pos.collateral } : {}) };
  const hAfter = healthNum(healthOf(legAfter));
  return finish(
    {
      action: "unlock",
      title: `Unlock ${a.symbol}`,
      headline: `You unlock ${amt(amount, a)}${value > 0n ? `, worth about ${dollars(value)}` : ""}`,
      destination: ownVault(ctx),
      health: { before: healthNum(healthOf(leg)), after: hAfter },
      rows: [
        { label: "You unlock", value: amt(amount, a) },
        { label: "Locked after", value: amt(collateralAfter, a) },
        ...(pos.debt > 0n && hAfter !== null ? [{ label: "Health after", value: hAfter.toFixed(2) }] : []),
      ],
      fee: "None.",
      receiverLabel: "Stays in your own vault, controlled only by your wallet",
      notes: ["Unlocked assets are free again: you can withdraw, send or gift them."],
      calls: [{ label: `Unlock ${a.symbol}`, address: ctx.vault, abi: vaultAbi, functionName: "removeCollateral", args: [a.token, amount] }],
      usdcValue: value,
      doneMessage: `Unlocked. Your ${a.symbol} is free again.`,
    },
    ctx,
  );
}

/** Intent to card and calls. Refuses instead of guessing. */
export function buildPlan(intent: Intent, ctx: BuildContext): BuildResult {
  // Audit C-03: never build a card on balances that could not be read (they would read as zero).
  // Cancelling orders needs no balances (red audit C-03): it is never refused for them.
  if (ctx.balancesKnown === false && intent.action !== "cancel_order") return refuse("Could not read your balances just now, so nothing was prepared. Try again in a moment.");
  switch (intent.action) {
    case "buy":
      return buy(intent.params, ctx);
    case "recurring_buy":
      return recurring(intent.params, ctx);
    case "cancel_plan":
      return cancel(intent.params, ctx);
    case "sell":
      return sell(intent.params, ctx);
    case "limit_sell":
      return limitSell(intent.params, ctx);
    case "cancel_order":
      return cancelOrder(intent.params, ctx);
    case "withdraw":
      return withdraw(intent.params, ctx);
    case "borrow":
      return borrow(intent.params, ctx);
    case "repay":
      return repay(intent.params, ctx);
    case "lock":
      return lock(intent.params, ctx);
    case "unlock":
      return unlock(intent.params, ctx);
    case "rebalance":
      return rebalance(intent.params, ctx);
    case "gift":
      return gift(intent.params, ctx);
    case "earn":
      return earn(intent.params, ctx);
    case "stop_earning":
      return stopEarning(intent.params, ctx);
    case "send":
      return send(intent.params, ctx);
  }
}
