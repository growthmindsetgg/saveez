import { erc20Abi } from "viem";
import { sellRouterAbi, vaultAbi } from "./abis.ts";
import { SELL_ROUTER, type Address, type Asset } from "./contracts.ts";
import { fmtAsset } from "./format.ts";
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
  InsufficientBalance: "Not enough free tokens where this order sells from (tokens moved out, or locked for a loan, do not count). Bring them back, or cancel the order.",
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
  "We sell only when the price reaches yours. Fills are all or nothing. Until it fills or you cancel, the amount is held for this order, so it is not available to sell, withdraw or lock.";
/** Weekend and corporate-action pauses. */
export const MARKET_CLOSED_NOTE =
  "Selling pauses when the market is closed (weekends and holidays) or while the issuer pauses the price for a corporate action. Withdrawing always works.";
/** Who may fill an order. */
export const SELL_KEEPER_NOTE =
  "The SaveEZ keeper checks open orders every 15 minutes on weekdays and fills those whose price is reached. If the price is only reached between checks, press Fill now yourself. The keeper can only sell what the order says, with the cash going to you, and never more than its own fixed limit below the reference price (1% by default, after the exchange fee). It skips orders worth less than 1 USDG. This setting is separate from the one for recurring buys.";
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

/**
 * Take-profit steps on the Limit sell form, in basis points above the price now (+1%, +2%, +5%, +10%, +20%).
 * Only steps above the price: SellRouter sells at or above a minimum price, so an order below the price now
 * can fill right away (at the next check) at about the market price. There is no stop loss (that would need
 * a contract change or a keeper-side trigger, an owner decision).
 */
export const TAKE_PROFIT_STEPS_BPS = [100, 200, 500, 1000, 2000] as const;

/**
 * The limit price `bps` above a feed price (8 decimals), in cash base units (6 decimals) per whole token,
 * rounded half up to whole cents so the price field shows exactly what is sent. Undefined without a price.
 */
export function limitPriceAbove(price8: bigint | undefined, bps: number): bigint | undefined {
  if (!price8 || price8 <= 0n || !Number.isInteger(bps) || bps < 0) return undefined;
  // price8 / 1e6 is cents; times (1 + bps / 10_000); then half up to whole cents.
  const scaled = price8 * BigInt(10_000 + bps); // cents * 1e10
  const cents = (scaled + 5_000_000_000n) / 10_000_000_000n;
  return cents * 10_000n;
}

/** The price field's text for a limit price: "1234.50" (no thousands commas, two decimals). */
export function limitPriceInput(limitPrice: bigint): string {
  if (limitPrice <= 0n) return "";
  const cents = (limitPrice + 5_000n) / 10_000n;
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, "0")}`;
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
  if (amount <= 0n) return [];
  const need = walletOrderNeed(openOrders, asset.token) + amount;
  if (allowance >= need) return [];
  return [{ label: `Allow the sale of ${asset.name} from your wallet`, address: asset.token, abi: erc20Abi, functionName: "approve", args: [requireSellRouter(), need] }];
}

// ---- reserved balances (the exchange model; audit S-01, S-02, S-06)
//
// SellRouter does not lock an order's tokens on chain: they stay in the vault or wallet until the fill. The
// app treats them the way an exchange does: an open order HOLDS its amount, and only the rest is Available.
// Every surface that offers an amount (Sell now, Limit sell, Take assets out, Lock as collateral, the chat
// cards and the agent tools) caps it at Available, and the keeper fills only the orders that hold their
// tokens. One allocation decides both, so the order list, the forms and the keeper always agree:
//
//   - the free balance of one owner's stock in one place (vault: free stock only, never collateral;
//     wallet: the balance) goes to that place's live orders, oldest first;
//   - an order that fits holds ("reserves") its amount; one that does not fit is skipped and the next one
//     is tried. A skipped order holds nothing and shows "Can't fill" (only legacy orders, or tokens that
//     left another way, end up there: new orders can never be above Available);
//   - Total = In open orders + Available, always.
//
// Expired orders are left out: they can never fill and only need cleaning up. Nothing here is enforced on
// chain: a wallet can still send tokens away outside the app, and the order then shows "Can't fill".

/** Open orders whose expiry has not passed (expiry unknown while `nowSeconds` is 0). */
export const liveOrders = (orders: readonly OpenOrder[], nowSeconds: number) =>
  orders.filter((o) => statusOf(o.status) === "Open" && !(nowSeconds > 0 && isExpired(o, nowSeconds)));

/** One owner's stock in one place: "owner:stock:source", lower case (the keeper's fundingKey). */
export const reserveKey = (o: Pick<OpenOrder, "owner" | "stock" | "source">) => `${String(o.owner).toLowerCase()}:${String(o.stock).toLowerCase()}:${Number(o.source)}`;

const byAge = (a: OpenOrder, b: OpenOrder) => (a.createdAt !== b.createdAt ? Number(a.createdAt) - Number(b.createdAt) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export type Allocation = {
  /** Orders that hold their tokens, oldest first. */
  funded: OpenOrder[];
  /** Orders the free balance cannot cover ("Can't fill"), oldest first. */
  unfunded: OpenOrder[];
  /** Tokens the funded orders hold (never above the free balance). */
  reserved: bigint;
};

/**
 * THE allocation (Sell page, Borrow page, chat, agent API and keeper): `free` goes to `orders` (one owner,
 * stock and place, already live) oldest first; an order that does not fit is skipped and the next one tried.
 */
export function allocateFree(orders: readonly OpenOrder[], free: bigint): Allocation {
  const funded: OpenOrder[] = [];
  const unfunded: OpenOrder[] = [];
  let reserved = 0n;
  for (const o of [...orders].sort(byAge)) {
    if (reserved + o.amount <= free) {
      funded.push(o);
      reserved += o.amount;
    } else unfunded.push(o);
  }
  return { funded, unfunded, reserved };
}

/** One asset in one place, the exchange way: Total = In open orders (reserved) + Available. */
export type Holding = Allocation & {
  /** The free balance there (vault: free stock only, never collateral; wallet: the balance). */
  total: bigint;
  /** What a sale, a new order, a withdrawal or a lock may use. */
  available: bigint;
};

/** Total, In open orders and Available of `token` in `source`, from the person's open orders. */
export function holdingOf(orders: readonly OpenOrder[], token: Address, source: SellAccount, free: bigint, nowSeconds: number): Holding {
  const mine = liveOrders(orders, nowSeconds).filter((o) => accountOf(o.source) === source && sameAddr(o.stock, token));
  const total = free > 0n ? free : 0n;
  const a = allocateFree(mine, total);
  return { ...a, total, available: total - a.reserved };
}

/** Only the Available amount. */
export const availableOf = (orders: readonly OpenOrder[], token: Address, source: SellAccount, free: bigint, nowSeconds: number) =>
  holdingOf(orders, token, source, free, nowSeconds).available;

/**
 * Ids of the live orders that hold nothing ("Can't fill"), across owners, stocks and places. `freeOf` gives
 * the free balance where an order sells from, or undefined while unknown: those orders get no verdict (never
 * guess from unread data). The keeper skips these; the Sell page and get_orders mark them.
 */
export function unfundedOrders(orders: readonly OpenOrder[], freeOf: (o: OpenOrder) => bigint | undefined, nowSeconds: number): Set<string> {
  const out = new Set<string>();
  const groups = new Map<string, OpenOrder[]>();
  for (const o of liveOrders(orders, nowSeconds)) groups.set(reserveKey(o), [...(groups.get(reserveKey(o)) ?? []), o]);
  for (const list of groups.values()) {
    const free = freeOf(list[0]);
    if (free === undefined) continue;
    for (const o of allocateFree(list, free).unfunded) out.add(o.id.toString());
  }
  return out;
}

/**
 * - "ok": the order holds its tokens ("Reserved for this order").
 * - "short": the free balance cannot cover it as things stand ("Can't fill").
 */
export type FundingState = "ok" | "short";
export type Funding = { state: FundingState; /** Free tokens where the order sells from. */ free: bigint };

/**
 * Funding of every live order of one person, keyed by the order id as a decimal string. `freeOf` gives the
 * free balance where an order sells from, or undefined while unknown: those orders get no entry.
 */
export function orderFunding(orders: readonly OpenOrder[], freeOf: (token: Address, source: SellAccount) => bigint | undefined, nowSeconds: number): Map<string, Funding> {
  const out = new Map<string, Funding>();
  const freeOfOrder = (o: OpenOrder) => freeOf(o.stock, accountOf(o.source));
  const short = unfundedOrders(orders, freeOfOrder, nowSeconds);
  for (const o of liveOrders(orders, nowSeconds)) {
    const free = freeOfOrder(o);
    if (free === undefined) continue;
    out.set(o.id.toString(), { state: short.has(o.id.toString()) ? "short" : "ok", free });
  }
  return out;
}

/**
 * The one sentence every surface shows when an amount is above Available because open orders hold the
 * rest (Sell page, Borrow page, chat, agent API): "Only 0.5 NVDA is available. 0.5 NVDA is held by your
 * open orders." Undefined when the amount fits, or when no order holds anything (then it is simply more
 * than the person has, which each surface words its own way).
 */
export function overAvailableText(amount: bigint, h: Pick<Holding, "available" | "reserved">, symbol: string, decimals: number): string | undefined {
  if (amount <= h.available || h.reserved <= 0n) return undefined;
  return `Only ${fmtAsset(h.available, decimals)} ${symbol} is available. ${fmtAsset(h.reserved, decimals)} ${symbol} is held by your open orders.`;
}

/** The one action next to that sentence. */
export const freeOrdersLabel = (n: number) => (n === 1 ? "Cancel the order to free it" : `Cancel ${n} orders to free it`);

/**
 * The open orders to cancel so that `want` tokens become Available, or undefined when even cancelling every
 * order would not be enough (more than the person has). Fewest orders first: the smallest single order
 * that is enough, else the largest ones. Checked again after each pick, since a cancel can let an older
 * "Can't fill" order hold the freed tokens.
 */
export function ordersToFree(orders: readonly OpenOrder[], token: Address, source: SellAccount, free: bigint, want: bigint, nowSeconds: number): OpenOrder[] | undefined {
  const picked: OpenOrder[] = [];
  let rest = [...orders];
  for (;;) {
    const h = holdingOf(rest, token, source, free, nowSeconds);
    if (h.available >= want) return picked;
    if (h.funded.length === 0) return undefined;
    const need = want - h.available;
    const enough = h.funded.filter((o) => o.amount >= need).sort((a, b) => (a.amount < b.amount ? -1 : a.amount > b.amount ? 1 : byAge(a, b)));
    const pick = enough[0] ?? [...h.funded].sort((a, b) => (a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : byAge(a, b)))[0];
    picked.push(pick);
    rest = rest.filter((o) => o.id !== pick.id);
  }
}

/** What the page shows when an amount is above Available: the sentence and the one-tap cancel that frees it. */
export type ReservedBlock = { text: string; cancel?: { ids: bigint[]; label: string } };

/**
 * The inline message under an amount (Sell now, Limit sell, Take assets out, Lock): undefined while the
 * amount fits. When open orders hold what is missing, the shared sentence plus the orders to cancel (the
 * fewest that free enough; every order that holds tokens when even that is not enough).
 */
export function reservedBlock(amount: bigint, h: Holding, orders: readonly OpenOrder[], token: Address, source: SellAccount, nowSeconds: number, symbol: string, decimals: number): ReservedBlock | undefined {
  const text = overAvailableText(amount, h, symbol, decimals);
  if (!text) return undefined;
  const pick = ordersToFree(orders, token, source, h.total, amount, nowSeconds) ?? h.funded;
  return { text, ...(pick.length ? { cancel: { ids: pick.map((o) => o.id), label: freeOrdersLabel(pick.length) } } : {}) };
}

/**
 * The same line for a lock, which takes free vault stock first and then the wallet (Lock as collateral on
 * Borrow, and "lock just enough" in the chat): Available is both places together, and the cancel frees
 * vault orders first, then wallet orders, as the lock would use the tokens.
 */
export function lockReservedBlock(amount: bigint, orders: readonly OpenOrder[], token: Address, idle: bigint, wallet: bigint, nowSeconds: number, symbol: string, decimals: number): ReservedBlock | undefined {
  const v = holdingOf(orders, token, "vault", idle, nowSeconds);
  const w = holdingOf(orders, token, "wallet", wallet, nowSeconds);
  const text = overAvailableText(amount, { available: v.available + w.available, reserved: v.reserved + w.reserved }, symbol, decimals);
  if (!text) return undefined;
  let need = amount - v.available - w.available;
  const ids: bigint[] = [];
  if (v.reserved > 0n) {
    const wantV = v.available + need < v.total ? v.available + need : v.total;
    const pick = ordersToFree(orders, token, "vault", idle, wantV, nowSeconds) ?? v.funded;
    ids.push(...pick.map((o) => o.id));
    const after = holdingOf(orders.filter((o) => !pick.includes(o)), token, "vault", idle, nowSeconds).available;
    need -= after - v.available;
  }
  if (need > 0n && w.reserved > 0n) {
    const wantW = w.available + need < w.total ? w.available + need : w.total;
    ids.push(...(ordersToFree(orders, token, "wallet", wallet, wantW, nowSeconds) ?? w.funded).map((o) => o.id));
  }
  return { text, ...(ids.length ? { cancel: { ids, label: freeOrdersLabel(ids.length) } } : {}) };
}

/** The quick amounts under an amount field: shares of Available (100% is exactly Available, labelled All). */
export const QUICK_PERCENTS = [25, 50, 75, 100] as const;
export const quickAmounts = (available: bigint) => QUICK_PERCENTS.map((pct) => ({ pct, label: pct === 100 ? "All" : `${pct}%`, amount: amountOfPercent(available, pct) }));

/** "1 open order" / "3 open orders". */
export const ordersWord = (n: number) => `${n} open ${n === 1 ? "order" : "orders"}`;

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
 * The steps before a sale or an order: for the vault, switching selling on once (only if it is off); for
 * the wallet, the exact token approval. Throws for a vault sale without a vault. Amounts above Available
 * are refused before this (holdingOf): a sale never takes tokens an open order holds, so no step here
 * cancels orders. Cancelling is its own action (cancelOrdersCalls), always one tap away.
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

/**
 * "123.45 USDG" style amount for display (cash base units). Rounded UP to the cent (audit S-04): it is
 * shown as a minimum ("At least ..."), and SellRouter._limitOut rounds up too, so the label never reads
 * a cent below what the order really requires.
 */
export const limitPriceLabel = (limitPrice: bigint) => `${centsUp(limitPrice)} ${CASH.symbol}`;

/** A cash amount (6 decimals) rounded UP to the cent, with thousands commas: "66.06" (red audit R2-B11: one rounding for every "at least"). */
export function centsUp(v: bigint): string {
  const cents = (v + 9_999n) / 10_000n;
  const whole = cents / 100n;
  const frac = (cents % 100n).toString().padStart(2, "0");
  return `${whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${frac}`;
}

/**
 * True when the SaveEZ keeper would skip an order as dust. The keeper judges the fill's minimum, which is the
 * larger of the limit value and the oracle floor (lib/server/keeper.ts, SellRouter.canFill), so an order with a
 * tiny limit but a real market value is still filled (red audit R2-B14). `marketValue` is the order's value at
 * the reference price (6 decimals); the floor is taken 2% below it (pool fee plus the keeper's price limit).
 */
export function keeperSkips(limitOut: bigint, marketValue?: bigint): boolean {
  const floor = marketValue === undefined ? 0n : (marketValue * 98n) / 100n;
  return (limitOut > floor ? limitOut : floor) < MIN_KEEPER_ORDER_USDC;
}
