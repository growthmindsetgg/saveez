import { erc20Abi } from "viem";
import { sellRouterAbi, vaultAbi } from "./abis.ts";
import { SELL_ROUTER, type Address, type Asset } from "./contracts.ts";
import { CASH } from "./network.ts";
import type { Call } from "./useTx.ts";

/**
 * Selling (src/SellRouter.sol): sell now at market, or a limit sell order filled later. The calls and
 * the maths here are shared by the Sell page, the chat assistant (lib/chat/buildCalls.ts) and the agent
 * API (lib/server/agent/prepare.ts), so a sale prepared anywhere is exactly what the page would send.
 * Pure functions, no hooks, unit tested in sell.test.ts.
 *
 * Safety: EmployeeVault.setSellRouter is a standing permission (an approved router can release any free
 * stock of the vault for a sale until it is switched off). The router address is therefore NEVER a
 * parameter: every builder reads SELL_ROUTER from the deployment record (lib/contracts.ts) and throws
 * before the deployment. No page, chat card or agent tool may take a router address from input.
 */

/** Where a sale's tokens come from, or where its cash goes (SellRouter.Account). */
export type SellAccount = "vault" | "wallet";
export const ACCOUNT_INDEX: Readonly<Record<SellAccount, number>> = { vault: 0, wallet: 1 };
export const accountOf = (i: number | bigint): SellAccount => (Number(i) === 1 ? "wallet" : "vault");

/** SellRouter.Status, by index. */
export const ORDER_STATUS = ["None", "Open", "Filled", "Cancelled", "Expired"] as const;
export type OrderStatus = (typeof ORDER_STATUS)[number];
export const statusOf = (i: number | bigint): OrderStatus => ORDER_STATUS[Number(i)] ?? "None";

/** SellRouter.FillCheck, by index. */
export const FILL_CHECK = [
  "Ok",
  "NoOrder",
  "NotOpen",
  "Expired",
  "NotAllowed",
  "PriceUnavailable",
  "LimitNotReached",
  "NoVault",
  "RouterNotApproved",
  "InsufficientBalance",
  "InsufficientAllowance",
] as const;
export type FillCheck = (typeof FILL_CHECK)[number];
export const fillCheckOf = (i: number | bigint): FillCheck => FILL_CHECK[Number(i)] ?? "NoOrder";

/** Why an order is not filling, in plain words (SellRouter.canFill / canFillBy reasons). */
export const FILL_CHECK_TEXT: Readonly<Record<FillCheck, string>> = {
  Ok: "Your price is reached. The keeper fills it on its next check if the exchange pays at least your minimum, or press Fill now.",
  NoOrder: "This order does not exist.",
  NotOpen: "This order is closed.",
  Expired: "This order has expired. Clean it up to close it.",
  NotAllowed: "The SaveEZ keeper is switched off for your orders, so only you or an executor you approved can fill it.",
  PriceUnavailable: "Waiting for the market. Selling pauses when the market is closed or the issuer pauses the price.",
  LimitNotReached: "Waiting for the price to reach yours.",
  NoVault: "You have no vault, so this vault order cannot fill.",
  RouterNotApproved: "Selling is switched off for your vault, so this order cannot fill. Switch it on again or cancel the order.",
  InsufficientBalance: "Not enough free tokens where this order sells from. Keep them there (stock locked for a loan does not count).",
  InsufficientAllowance: "Your wallet approval for selling is lower than this order. Place it again to fix the approval, or cancel it.",
};

/** Default price limit of a sale: at most 1% below the reference price after the exchange fee. */
export const DEFAULT_SELL_SLIPPAGE_BPS = 100;
/** Most a sale may fill below the reference price after the exchange fee (SellRouter.MAX_SLIPPAGE_BPS, 10%). */
export const MAX_SELL_SLIPPAGE_BPS = 1000;
/** Most open orders one person may have (SellRouter.MAX_OPEN_ORDERS). */
export const MAX_OPEN_ORDERS = 50;
/** Latest expiry an order can have, in days from now (SellRouter.MAX_EXPIRY). */
export const MAX_ORDER_EXPIRY_DAYS = 365;
const DAY = 86_400;
/**
 * Kept off the 365-day maximum so a wallet clock a little ahead of the chain, or a slow block, cannot
 * make placeOrder revert BadExpiry.
 */
export const EXPIRY_MARGIN_SECONDS = 3_600;
/** Largest page SellRouter's list views return (MAX_PAGE). */
export const ORDER_PAGE = 100;

/** Plain words for the vault permission, shown next to its switch on the Sell page. */
export const SELL_PERMISSION_NOTE =
  "Selling is switched on for your vault. This lets the SaveEZ sell contract take free stock out of your vault only to sell it, when you sell or when one of your orders fills. The cash always goes to your own vault or wallet, nowhere else. Stock locked for a loan is never touched. Switch it off any time: your open vault orders then stop filling.";
/** Shown before the first sale from a vault: what the extra step does. */
export const SELL_SWITCH_ON_NOTE =
  "Your first sale from your vault has one extra step: switching selling on for your vault. It stays on until you switch it off on this page.";
/** How a limit order works, in plain words. */
export const LIMIT_NOTE =
  "We sell only when the price reaches yours. Fills are all or nothing. Your tokens stay where they are until it fills, so keep them there.";
/** Weekend and corporate-action pauses. */
export const MARKET_CLOSED_NOTE =
  "Selling pauses when the market is closed (weekends and holidays) or while the issuer pauses the price for a corporate action. Withdrawing always works.";
/** Who may fill an order. */
export const SELL_KEEPER_NOTE =
  "The SaveEZ keeper checks open orders on a schedule (once each US trading day for now) and fills those whose price is reached. If the price is only reached between checks, press Fill now yourself. The keeper can only sell what the order says, with the cash going to you, and never more than its own fixed limit below the reference price (1% by default, after the exchange fee). It skips orders worth less than 1 USDG. This setting is separate from the one for recurring buys.";
/** Smallest order the keeper fills (lib/server/keeper.ts MIN_BOT_ORDER_USDC); smaller ones only fill with Fill now. */
export const MIN_KEEPER_ORDER_USDC = 1_000_000n;

/** SellRouter's address from the deployment record. Throws before the deployment (nothing to send to). */
export function requireSellRouter(): Address {
  if (!SELL_ROUTER) throw new Error("Selling is not live on this network yet.");
  return SELL_ROUTER;
}

const isAddress = (v: unknown): v is Address => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v) && !/^0x0{40}$/i.test(v);

/**
 * Switch selling on or off for the person's own vault (EmployeeVault.setSellRouter, owner only). The
 * router is always the deployed SellRouter: there is deliberately no parameter for it.
 */
export function setSellRouterCall(vault: Address, allowed: boolean): Call {
  if (!isAddress(vault)) throw new Error("vault must be a non-zero address");
  return {
    label: allowed ? "Switch selling on for your vault" : "Switch selling off for your vault",
    address: vault,
    abi: vaultAbi,
    functionName: "setSellRouter",
    args: [requireSellRouter(), allowed],
  };
}

function checkSlippage(bps: number) {
  if (!Number.isInteger(bps) || bps < 0 || bps > MAX_SELL_SLIPPAGE_BPS) throw new Error("price limit must be 0% to 10%");
}

export type MarketSell = {
  asset: Asset;
  /** Token units (18 decimals). */
  amount: bigint;
  slippageBps: number;
  /** The caller's own minimum in cash units; the contract also applies the oracle floor. */
  minUsdcOut: bigint;
  source: SellAccount;
  proceedsTo: SellAccount;
};

/** SellRouter.sell: sell your own tokens now, for at least the larger of minUsdcOut and the oracle floor. */
export function sellCall(s: MarketSell): Call {
  if (s.amount <= 0n) throw new Error("amount must be above zero");
  checkSlippage(s.slippageBps);
  return {
    label: `Sell ${s.asset.name} now`,
    address: requireSellRouter(),
    abi: sellRouterAbi,
    functionName: "sell",
    args: [s.asset.token, s.amount, s.slippageBps, s.minUsdcOut, ACCOUNT_INDEX[s.source], ACCOUNT_INDEX[s.proceedsTo]],
  };
}

export type LimitOrder = {
  asset: Asset;
  /** Token units (18 decimals). */
  amount: bigint;
  /** Cash base units (6 decimals) per whole token. */
  limitPrice: bigint;
  slippageBps: number;
  /** Unix seconds, or 0 for no expiry. */
  expiresAt: number;
  source: SellAccount;
  proceedsTo: SellAccount;
};

const UINT128 = (1n << 128n) - 1n;

/** SellRouter.placeOrder: sell all of `amount` once it gets at least `limitPrice` per token. */
export function placeOrderCall(o: LimitOrder): Call {
  if (o.amount <= 0n || o.amount > UINT128) throw new Error("amount must be above zero");
  if (o.limitPrice <= 0n || o.limitPrice > UINT128) throw new Error("limit price must be above zero");
  checkSlippage(o.slippageBps);
  if (!Number.isInteger(o.expiresAt) || o.expiresAt < 0 || o.expiresAt >= 2 ** 40) throw new Error("bad expiry");
  return {
    label: `Place a limit sell order for ${o.asset.name}`,
    address: requireSellRouter(),
    abi: sellRouterAbi,
    functionName: "placeOrder",
    args: [o.asset.token, o.amount, o.limitPrice, o.slippageBps, o.expiresAt, ACCOUNT_INDEX[o.source], ACCOUNT_INDEX[o.proceedsTo]],
  };
}

/** Cancel one or several of your open orders (one transaction). */
export function cancelOrdersCall(ids: readonly bigint[]): Call {
  if (ids.length === 0) throw new Error("no order to cancel");
  return ids.length === 1
    ? { label: "Cancel the order", address: requireSellRouter(), abi: sellRouterAbi, functionName: "cancelOrder", args: [ids[0]] }
    : { label: `Cancel ${ids.length} orders`, address: requireSellRouter(), abi: sellRouterAbi, functionName: "cancelOrders", args: [[...ids]] };
}

/** Close orders whose expiry passed (anyone may; it moves nothing). Ids that are not expired are skipped on chain. */
export function expireOrdersCall(ids: readonly bigint[]): Call {
  if (ids.length === 0) throw new Error("no order to clean up");
  return { label: ids.length === 1 ? "Clean up an expired order" : `Clean up ${ids.length} expired orders`, address: requireSellRouter(), abi: sellRouterAbi, functionName: "expireOrders", args: [[...ids]] };
}

/** Fill one of your own orders yourself (the owner may always fill, with the order's own price limit). */
export const fillOrderCall = (id: bigint): Call => ({ label: "Fill the order now", address: requireSellRouter(), abi: sellRouterAbi, functionName: "fillOrder", args: [id] });

/** Let the SaveEZ keeper fill your sell orders (the default), or not. Separate from SipRouter's setting. */
export const setSellKeeperAllowedCall = (allowed: boolean): Call => ({
  label: allowed ? "Let the SaveEZ keeper fill your sell orders" : "Stop the SaveEZ keeper filling your sell orders",
  address: requireSellRouter(),
  abi: sellRouterAbi,
  functionName: "setKeeperAllowed",
  args: [allowed],
});

/** Approve or remove an extra executor (for example your own bot) for your sell orders. */
export function setSellExecutorCall(executor: Address, allowed: boolean): Call {
  if (!isAddress(executor)) throw new Error("executor must be a non-zero address");
  return {
    label: allowed ? "Approve an executor for your sell orders" : "Remove a sell order executor",
    address: requireSellRouter(),
    abi: sellRouterAbi,
    functionName: "setExecutor",
    args: [executor, allowed],
  };
}

// ---- maths

/** Cash (6 decimals) the limit alone requires: amount * limitPrice / 1 token, rounded up (SellRouter._limitOut). */
export function limitUsdcOut(amount: bigint, limitPrice: bigint, decimals = 18): bigint {
  if (amount <= 0n || limitPrice <= 0n) return 0n;
  const unit = 10n ** BigInt(decimals);
  return (amount * limitPrice + unit - 1n) / unit;
}

/** A feed price (8 decimals) as a limit price (cash base units, 6 decimals, per whole token). */
export const limitPriceOfFeed = (price8: bigint) => price8 / 100n;

/** How far a limit price sits above (+) or below (-) the reference price, in basis points. */
export function limitVsPriceBps(limitPrice: bigint, price8: bigint | undefined): number | undefined {
  if (!price8 || price8 <= 0n || limitPrice <= 0n) return undefined;
  return Number(((limitPrice * 100n - price8) * 10_000n) / price8);
}

/** "3.2% above the price now" style label. */
export function vsPriceLabel(bps: number | undefined): string {
  if (bps === undefined) return "";
  if (bps === 0) return "the same as the price now";
  const pct = (Math.abs(bps) / 100).toFixed(Math.abs(bps) < 1000 ? 1 : 0);
  return `${pct}% ${bps > 0 ? "above" : "below"} the price now`;
}

/** `pct` percent of a balance (100 gives exactly the balance, so nothing is left behind by rounding). */
export function amountOfPercent(balance: bigint, pct: number): bigint {
  if (!Number.isFinite(pct) || pct <= 0 || balance <= 0n) return 0n;
  if (pct >= 100) return balance;
  return (balance * BigInt(Math.round(pct * 100))) / 10_000n;
}

/**
 * Unix expiry for "expires in `days` days" (0 = no expiry). A full 365 days stays EXPIRY_MARGIN_SECONDS
 * inside SellRouter.MAX_EXPIRY.
 */
export function expiresAtFor(days: number, nowSeconds: number): number {
  if (!Number.isFinite(days) || days <= 0) return 0;
  const d = Math.min(Math.floor(days), MAX_ORDER_EXPIRY_DAYS);
  return Math.min(nowSeconds + d * DAY, nowSeconds + MAX_ORDER_EXPIRY_DAYS * DAY - EXPIRY_MARGIN_SECONDS);
}

/** Plain words when a price limit (slippage) is out of range, or undefined. */
export function sellSlippageError(bps: number): string | undefined {
  if (!Number.isInteger(bps) || bps < 0 || bps > MAX_SELL_SLIPPAGE_BPS) return "The price limit can be 0% to 10%.";
  return undefined;
}

// ---- orders and approvals

/** One SellRouter.Order as viem decodes it (getOrder / openOrdersOf). */
export type OrderData = {
  owner: Address;
  expiresAt: number;
  maxSlippageBps: number;
  source: number;
  proceedsTo: number;
  status: number;
  stock: Address;
  createdAt: number;
  amount: bigint;
  limitPrice: bigint;
};
export type OpenOrder = OrderData & { id: bigint };

/** Pairs the two arrays openOrdersOf / openOrders return. */
export function zipOrders(ids: readonly bigint[] | undefined, list: readonly OrderData[] | undefined): OpenOrder[] {
  if (!ids || !list) return [];
  return ids.map((id, i) => ({ ...list[i], id }));
}

const sameAddr = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** True when an open order's expiry has passed (SellRouter._isExpired). */
export const isExpired = (o: Pick<OrderData, "expiresAt">, nowSeconds: number) => o.expiresAt !== 0 && nowSeconds > o.expiresAt;

/** Tokens the open wallet-sourced orders for `token` may still take (each needs its own allowance), leaving out `except` ids. */
export function walletOrderNeed(orders: readonly OpenOrder[], token: Address, except: readonly bigint[] = []): bigint {
  return orders
    .filter((o) => statusOf(o.status) === "Open" && accountOf(o.source) === "wallet" && sameAddr(o.stock, token) && !except.includes(o.id))
    .reduce((s, o) => s + o.amount, 0n);
}

/**
 * The wallet approval of `token` to SellRouter for a new wallet sale of `amount`. ERC-20 approve SETS
 * the allowance, so it is set to every open wallet order of that token plus this sale, or the earlier
 * orders would stop filling. No step when the allowance already covers it. Never unlimited.
 */
export function walletSellApproval(asset: Asset, amount: bigint, openOrders: readonly OpenOrder[], allowance: bigint): Call[] {
  const need = walletOrderNeed(openOrders, asset.token) + amount;
  if (amount <= 0n || allowance >= need) return [];
  return [{ label: `Allow the sale of ${asset.name} from your wallet`, address: asset.token, abi: erc20Abi, functionName: "approve", args: [requireSellRouter(), need] }];
}

export type SellSetup = {
  /** Where the tokens are. */
  source: SellAccount;
  /** The person's vault (ZERO or undefined when they have none). */
  vault?: Address;
  /** EmployeeVault.isSellRouter(SELL_ROUTER) for that vault. */
  vaultSellOn: boolean;
  /** The wallet's current allowance of the token to SellRouter (wallet sales). */
  walletAllowance: bigint;
  /** The person's open orders (for the wallet approval maths). */
  openOrders: readonly OpenOrder[];
};

/**
 * The steps before a sale or an order: for the vault, switching selling on once (only if it is off);
 * for the wallet, the exact token approval. Throws for a vault sale without a vault.
 */
export function sellPrereqCalls(asset: Asset, amount: bigint, s: SellSetup): Call[] {
  if (s.source === "vault") {
    if (!s.vault || !isAddress(s.vault)) throw new Error("You have no vault yet, so there is nothing in it to sell.");
    return s.vaultSellOn ? [] : [setSellRouterCall(s.vault, true)];
  }
  return walletSellApproval(asset, amount, s.openOrders, s.walletAllowance);
}

/** Every step of a market sale, in order. */
export const marketSellCalls = (sale: MarketSell, s: SellSetup): Call[] => [...sellPrereqCalls(sale.asset, sale.amount, { ...s, source: sale.source }), sellCall(sale)];

/** Every step of a limit order, in order. */
export const limitOrderCalls = (order: LimitOrder, s: SellSetup): Call[] => [...sellPrereqCalls(order.asset, order.amount, { ...s, source: order.source }), placeOrderCall(order)];

/**
 * Cancel orders, then lower each wallet approval to what that token's remaining wallet orders need
 * (never raises it; only when the current allowance is known and above that).
 */
export function cancelOrdersCalls(ids: readonly bigint[], openOrders: readonly OpenOrder[], allowanceOf: (token: Address) => bigint | undefined = () => undefined): Call[] {
  const calls: Call[] = [cancelOrdersCall(ids)];
  const tokens = new Map<string, Address>();
  for (const o of openOrders) if (ids.includes(o.id) && accountOf(o.source) === "wallet") tokens.set(o.stock.toLowerCase(), o.stock);
  for (const token of tokens.values()) {
    const current = allowanceOf(token);
    const rest = walletOrderNeed(openOrders, token, ids);
    if (current !== undefined && current > rest)
      calls.push({ label: rest === 0n ? "Remove the wallet approval for selling" : "Lower the wallet approval for selling", address: token, abi: erc20Abi, functionName: "approve", args: [requireSellRouter(), rest] });
  }
  return calls;
}

/** "$123.45" style limit price for display (cash base units per token). */
export const limitPriceLabel = (limitPrice: bigint) => {
  const whole = limitPrice / 1_000_000n;
  const frac = (limitPrice % 1_000_000n).toString().padStart(6, "0").slice(0, 2);
  return `${whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${frac} ${CASH.symbol}`;
};
