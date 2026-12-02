import { encodeFunctionData, parseUnits, type Abi } from "viem";
import { ADDR, ASSETS, type Address, type Asset } from "../../contracts.ts";
import { assetValue, fmtAsset, fmtUsdc } from "../../format.ts";
import {
  DEFAULT_SELL_SLIPPAGE_BPS,
  FILL_CHECK_TEXT,
  LIMIT_NOTE,
  MARKET_CLOSED_NOTE,
  MAX_OPEN_ORDERS,
  MAX_ORDER_EXPIRY_DAYS,
  MAX_SELL_SLIPPAGE_BPS,
  accountOf,
  amountOfPercent,
  cancelOrdersCalls,
  expireOrdersCall,
  expiresAtFor,
  fillCheckOf,
  isExpired,
  limitOrderCalls,
  limitUsdcOut,
  limitVsPriceBps,
  marketSellCalls,
  MIN_KEEPER_ORDER_USDC,
  holdingOf,
  orderFunding,
  ordersToFree,
  overAvailableText,
  statusOf,
  vsPriceLabel,
  walletOrderNeed,
  type OpenOrder,
  type SellAccount,
} from "../../sell.ts";
import type { Call } from "../../useTx.ts";
import type { AgentPosition, ChainReader, SellState, WalletState } from "./chain.ts";
import { CASH_SYMBOL, NETWORK_INFO, SIGN_WARNING } from "./env.ts";
import { baseTicker, normalizeCash, type Norm } from "./normalize.ts";
import { normalizeWallet } from "./prepare.ts";
import { buildSteps, walletSendCalls, type Step } from "./steps.ts";
import type { ToolError, ToolResult } from "./tools.ts";

/**
 * The agent's selling tools (src/SellRouter.sol): prepare_sell (sell now at market), prepare_limit_sell
 * (a limit sell order), prepare_cancel_order and get_orders (read only).
 *
 * Selling is an exit (decision by the lead, CLAUDE.md Safety rules "never block exits"): a sale reduces
 * stock exposure and the cash only ever goes to the person's own vault or wallet, so prepare_sell,
 * prepare_limit_sell and prepare_cancel_order are never blocked by the country check or the
 * attestation. `attested` is still accepted on the two sale tools so older callers do not break, and
 * ignored (false does not stop a sale).
 *
 * The calls come from the SAME builders the Sell page and the chat card use (lib/sell.ts), so an
 * agent gets exactly what the page would send. Callers give a wallet, a ticker, an amount and where
 * the tokens are and where the cash goes (the wallet's own vault or the wallet itself): never an
 * address, a router or calldata. The SellRouter address comes from the deployment record only, and
 * EmployeeVault.setSellRouter (a standing permission) is only ever prepared for that address.
 *
 * Every encoded step is checked against a narrow allowlist: SellRouter, the wallet's own vault and,
 * for a sale from the wallet, the stock token itself (an exact approval to SellRouter).
 *
 * tools.ts runTool has already refused requests before SaveEZ or SellRouter is deployed. It never
 * refuses these tools for the country (they are in EXIT_TOOLS).
 */

const NAME = NETWORK_INFO.name;
const NET = `${NAME} (chain id ${NETWORK_INFO.chainId})`;
const usd = (v: bigint) => fmtUsdc(v).replace(/,/g, "");

// ---- input normalization ----------------------------------------------------------------------------

const bad = (problem: string): Norm<never> => ({ ok: false, problem });

/** A token amount (18 decimals): 2, "2", "0.5", "2 NVDA", "2 shares". Canonical decimal string. */
export function normalizeShares(v: unknown, decimals = 18): Norm<string> {
  const accepted = 'a number of tokens (shares) such as 2, "2" or "0.5" (above 0, at most 18 decimals)';
  if (v === undefined || v === null || v === "") return bad(`required: ${accepted}`);
  let s: string;
  if (typeof v === "number") {
    if (!Number.isFinite(v) || v <= 0) return bad(`must be ${accepted}`);
    s = String(v);
    if (/e/i.test(s)) return bad('write the number as a plain decimal such as "0.5", not in exponent form');
  } else if (typeof v === "string") {
    if (v.length > 40) return bad(`must be ${accepted}`);
    s = v
      .trim()
      .replace(/\s*(shares?|tokens?|units?)$/i, "")
      .replace(/\s+[A-Za-z]{1,6}$/, "")
      .trim();
  } else return bad(`must be ${accepted}, not ${Array.isArray(v) ? "an array" : typeof v}`);
  if (s.includes(",")) return bad('commas are not accepted. Send "1000" or "2.5"');
  if (!/^\d+(\.\d+)?$/.test(s) && !/^\.\d+$/.test(s)) return bad(`must be ${accepted}`);
  const [whole, frac = ""] = (s.startsWith(".") ? `0${s}` : s).split(".");
  if (frac.length > decimals) return bad(`at most ${decimals} digits after the point`);
  const w = whole.replace(/^0+(?=\d)/, "");
  const f = frac.replace(/0+$/, "");
  const canonical = f ? `${w}.${f}` : w;
  if (parseUnits(canonical, decimals) <= 0n) return bad("must be above 0");
  const original = typeof v === "number" ? String(v) : v.trim();
  return { ok: true, value: canonical, ...(original !== canonical ? { interpreted: `${JSON.stringify(original)} -> ${canonical} tokens` } : {}) };
}

/** Share of the holding: 50, "50", "50%", "all" (100). Above 0, at most 100, at most 2 decimals. */
export function normalizePercent(v: unknown): Norm<number> {
  const accepted = 'a share of the holding from 0.01 to 100, such as 50, "50%" or "all"';
  if (v === undefined || v === null || v === "") return bad(`required: ${accepted}`);
  if (typeof v === "string" && /^(all|everything|max)$/i.test(v.trim())) return { ok: true, value: 100, interpreted: `${JSON.stringify(v.trim())} -> 100%` };
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim().replace(/\s*%$/, "") : "";
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return bad(`must be ${accepted}`);
  const n = Number(s);
  if (n <= 0 || n > 100) return bad(`must be ${accepted}`);
  return { ok: true, value: n, ...(typeof v === "string" && v.trim() !== s ? { interpreted: `${JSON.stringify(v.trim())} -> ${n}%` } : {}) };
}

/** "vault" or "wallet" (the wallet's own SaveEZ vault, or the wallet itself). */
export function normalizeAccount(v: unknown, field: string): Norm<SellAccount> {
  const accepted = `"vault" (the wallet's own SaveEZ vault) or "wallet" (the wallet itself)`;
  if (typeof v !== "string") return bad(`must be ${accepted}`);
  const s = v.trim().toLowerCase().replace(/^(my|own|the)\s+/, "").replace(/^saveez\s+/, "");
  if (s === "vault" || s === "wallet") return { ok: true, value: s, ...(s !== v ? { interpreted: `${JSON.stringify(v.slice(0, 20))} -> ${s}` } : {}) };
  return bad(`${field} must be ${accepted}. An address cannot be given: the cash only ever goes to this wallet or its own vault`);
}

/** Price limit in basis points: 0 to 1000 (10%), a whole number. "1%" is read as 100. */
export function normalizeSlippage(v: unknown): Norm<number> {
  const accepted = `a whole number of basis points from 0 to ${MAX_SELL_SLIPPAGE_BPS} (100 = 1%, the default)`;
  if (typeof v === "string" && /^\d+(\.\d{1,2})?\s*%$/.test(v.trim())) {
    const bps = Math.round(Number(v.trim().replace(/\s*%$/, "")) * 100);
    if (bps <= MAX_SELL_SLIPPAGE_BPS) return { ok: true, value: bps, interpreted: `${JSON.stringify(v.trim())} -> ${bps} bps` };
    return bad(`must be ${accepted}`);
  }
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v.trim()) : NaN;
  if (!Number.isInteger(n) || n < 0 || n > MAX_SELL_SLIPPAGE_BPS) return bad(`must be ${accepted}`);
  return { ok: true, value: n };
}

/** USDG per whole token (6 decimals), such as 400, "400" or "$400.50". */
export const normalizeLimitPrice = (v: unknown): Norm<string> => normalizeCash(v, { max: 10_000_000 });

/** Expiry in whole days, 0 to 365 (0 or left out = until cancelled). */
export function normalizeDays(v: unknown): Norm<number> {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v.trim()) : NaN;
  if (!Number.isInteger(n) || n < 0 || n > MAX_ORDER_EXPIRY_DAYS) return bad(`must be a whole number of days from 0 to ${MAX_ORDER_EXPIRY_DAYS} (0 or left out: until cancelled)`);
  return { ok: true, value: n };
}

/** Order ids: 1 to 50 whole numbers (numbers or decimal strings), no repeats. */
export function normalizeOrderIds(v: unknown): Norm<string[]> {
  const accepted = `a list of 1 to ${MAX_OPEN_ORDERS} order ids (whole numbers from get_orders), for example [12, 15]`;
  const list = Array.isArray(v) ? v : typeof v === "number" || typeof v === "string" ? [v] : null;
  if (!list || list.length === 0 || list.length > MAX_OPEN_ORDERS) return bad(`must be ${accepted}`);
  const out: string[] = [];
  for (const x of list) {
    const s = typeof x === "number" && Number.isSafeInteger(x) ? String(x) : typeof x === "string" ? x.trim().replace(/^#/, "") : "";
    if (!/^[1-9]\d{0,19}$/.test(s)) return bad(`must be ${accepted}`);
    if (!out.includes(s)) out.push(s);
  }
  return { ok: true, value: out };
}

/** The tools in this file that take sell fields (validated by validateSellFields). */
export const SELL_PREPARE_TOOLS = ["prepare_sell", "prepare_limit_sell"] as const;

type Take = <T>(field: string, r: Norm<T>, show?: (v: T) => unknown) => void;

/**
 * Checks the selling fields of one tool's arguments (wallet and ticker are checked by tools.ts
 * validate; `attested` is accepted there and ignored for selling). Writes into `input` / `good` through `take`; problems go to `issues`.
 */
export function validateSellFields(tool: string, a: Record<string, unknown>, take: Take, issues: string[], input: Record<string, unknown>, interpreted: string[]): void {
  const given = (k: string) => a[k] !== undefined && a[k] !== null && a[k] !== "";
  if (tool === "prepare_cancel_order") {
    if (given("orderIds") && given("all")) issues.push("orderIds: send either orderIds or all: true, not both");
    else if (given("orderIds")) take("orderIds", normalizeOrderIds(a.orderIds));
    else if (a.all === true || a.all === "true") input.all = true;
    else issues.push("orderIds: required: the ids of the orders to cancel (from get_orders), or all: true to cancel every open order");
    return;
  }
  if (given("amount") && given("percent")) issues.push("amount: send either amount (tokens) or percent (of the holding), not both");
  else if (given("amount")) take("amount", normalizeShares(a.amount));
  else if (given("percent")) take("percent", normalizePercent(a.percent));
  else issues.push('amount: required: the number of tokens to sell (for example "2"), or percent of the holding instead (for example 50 or "all")');
  const source = given("source") ? normalizeAccount(a.source, "source") : ({ ok: true, value: "vault", interpreted: 'not given -> "vault"' } as const);
  take("source", source);
  if (given("proceedsTo")) take("proceedsTo", normalizeAccount(a.proceedsTo, "proceedsTo"));
  else if (source.ok) {
    input.proceedsTo = source.value;
    interpreted.push(`proceedsTo: not given -> "${source.value}" (the same place the tokens come from)`);
  }
  if (given("slippageBps")) take("slippageBps", normalizeSlippage(a.slippageBps));
  else input.slippageBps = DEFAULT_SELL_SLIPPAGE_BPS;
  if (tool === "prepare_limit_sell") {
    take("limitPrice", normalizeLimitPrice(a.limitPrice));
    if (given("expiresInDays")) take("expiresInDays", normalizeDays(a.expiresInDays));
  }
}

// ---- results ------------------------------------------------------------------------------------------

const fail = (code: ToolError["code"], error: string, extra: Partial<Omit<ToolError, "ok" | "network" | "code" | "error">> = {}): ToolError => ({ ok: false, network: NETWORK_INFO, error, code, ...extra });
const chainDown = () => fail("chain_unavailable", `Could not read ${NAME} right now. Try again in a moment.`);

export type SellInput = {
  wallet: string;
  asset: Asset;
  ticker: string;
  amount?: string;
  percent?: number;
  source: SellAccount;
  proceedsTo: SellAccount;
  slippageBps: number;
  limitPrice?: string;
  expiresInDays?: number;
  /** Accepted for older callers and ignored: selling is an exit. */
  attested?: boolean;
};

/** The allowlist for selling steps: SellRouter, the wallet's own vault, and the stock token being sold. */
export function sellAllowlist(vault: Address | undefined, asset?: Asset): Set<string> {
  const set = new Set([ADDR.sellRouter.toLowerCase()]);
  if (vault) set.add(vault.toLowerCase());
  if (asset) set.add(asset.token.toLowerCase());
  return set;
}

function encodeChecked(calls: Call[], allow: Set<string>): `0x${string}`[] | ToolError {
  const out: `0x${string}`[] = [];
  for (const c of calls) {
    if (!allow.has(c.address.toLowerCase())) return fail("refused", `Stopped for safety: step "${c.label}" would call a contract outside the SaveEZ allowlist.`);
    try {
      out.push(encodeFunctionData({ abi: c.abi as Abi, functionName: c.functionName, args: (c.args ?? []) as readonly unknown[] }));
    } catch {
      return fail("refused", `Could not encode step "${c.label}".`);
    }
  }
  if (out.length === 0) return fail("refused", "Nothing to sign for that request.");
  return out;
}

function gasNote(n: number) {
  return `Network gas, paid in ETH by the signing wallet on ${NAME}: ${n} transaction${n === 1 ? "" : "s"} (one batch if the wallet supports wallet_sendCalls). Usually a few cents.`;
}

function signSteps(n: number, tool: string): string[] {
  return [
    "Show the person `summary`, `fees`, `risks` and every step (what it calls and what it approves) and get a clear yes.",
    `Make sure the wallet is on ${NET}.`,
    `Sign and send the ${n} step${n === 1 ? "" : "s"} in order, waiting for each to confirm, or send \`walletSendCalls\` as one EIP-5792 request if the wallet supports it.`,
    `If the person changes anything, or after expiresAt, call ${tool} again. Never edit a step's to, data, value or chainId.`,
  ];
}

function finish(o: {
  tool: string;
  action: string;
  title: string;
  headline: string;
  wallet: Address;
  vault?: Address;
  calls: Call[];
  encoded: `0x${string}`[];
  rows: { label: string; value: string }[];
  fees: Record<string, string>;
  risks: string[];
  nextActions: string[];
  notes: string[];
  interpreted: string[];
  site: string;
  nowSec: number;
  jurisdiction: Record<string, unknown>;
  extra?: Record<string, unknown>;
  /** Where the cash goes (audit S-10): the wallet's own vault or the wallet. Default: the wallet. */
  destination?: { kind: string; address?: Address };
}): ToolResult {
  const steps: Step[] = buildSteps(o.calls, o.encoded, { wallet: o.wallet, vault: o.vault });
  // Agents only ever get exact approvals (lib/sell.ts never asks for more than the orders need).
  if (steps.some((s) => s.approves && !s.approves.exact)) return fail("refused", "Stopped for safety: a step would approve an unlimited amount, and agents only prepare exact approvals.");
  const n = steps.length;
  return {
    ok: true,
    network: NETWORK_INFO,
    action: o.action,
    title: o.title,
    summary: `${o.headline} on ${NET}. ${n} step${n === 1 ? "" : "s"} to sign. SaveEZ fee: none.`,
    ...(o.interpreted.length ? { interpreted: o.interpreted } : {}),
    destination: o.destination ?? { kind: "own", address: o.wallet },
    rows: o.rows,
    steps,
    walletSendCalls: walletSendCalls(steps),
    fees: { saveez: "None: selling and cancelling are free.", saveezUsdg: "0", gas: gasNote(n), ...o.fees },
    risks: o.risks,
    nextActions: o.nextActions,
    review: { url: `${o.site}/sell`, prefilled: false, howTo: "Open the Sell page in the SaveEZ app, connect the same wallet and do the same there. The page builds the same transactions.", portfolioUrl: `${o.site}/dashboard?view=${o.wallet}` },
    fee: "None: selling and cancelling are free.",
    notes: o.notes,
    transactions: steps.map((s) => ({ step: s.step, label: s.label, chainId: s.chainId, from: s.from, to: s.to, data: s.data, value: s.value })),
    expiresAt: new Date((o.nowSec + 120) * 1000).toISOString(),
    expiresNote: "Amounts, approvals and the minimum were checked against the chain when prepared. After expiresAt (about two minutes), prepare again rather than sign a stale step.",
    warning: SIGN_WARNING,
    jurisdiction: o.jurisdiction,
    ...(o.extra ?? {}),
  };
}

async function readWallet(walletInput: string, chain: ChainReader): Promise<{ wallet: Address; state: WalletState } | ToolError> {
  const wallet = normalizeWallet(walletInput);
  if (!wallet) return fail("invalid_input", "That wallet address is not valid (bad checksum).");
  try {
    return { wallet, state: await chain.walletState(wallet) };
  } catch {
    return chainDown();
  }
}

/** The jurisdiction block of a sale or a limit order: selling is an exit, never blocked. */
const SELL_JURISDICTION = {
  exit: true,
  note: "Selling is an exit: never blocked by the country check or the attestation. It needs no attested flag, and one sent is ignored.",
};

/** prepare_sell and prepare_limit_sell. */
export async function prepareSellTool(tool: "prepare_sell" | "prepare_limit_sell", input: SellInput, chain: ChainReader, nowSec: number, site: string, interpreted: string[]): Promise<ToolResult> {
  const limit = tool === "prepare_limit_sell";
  const r = await readWallet(input.wallet, chain);
  if ("ok" in r) return r;
  const { wallet, state } = r;
  const asset = input.asset;
  const pos: AgentPosition | undefined = state.positions.find((p) => p.asset.token.toLowerCase() === asset.token.toLowerCase());
  if (!pos) return fail("unknown_ticker", "That asset is not available.");
  // Red audit R2-B07: a balance that could not be read is unknown, never 0.
  if (pos.known === false) return chainDown();
  const sym = baseTicker(asset);
  if (input.source === "vault" && !state.vault) {
    return fail("refused", `This wallet has no SaveEZ vault yet, so there is nothing in a vault to sell. To sell ${sym} held in the wallet itself, send source: "wallet".`);
  }
  if (pos.transfersPaused) return fail("refused", `Transfers of ${sym} are paused by its issuer right now, so it cannot be sold. Nothing is lost: it is still the person's, and selling works again once the pause ends.`);
  const balance = input.source === "vault" ? pos.idle : pos.wallet;
  const where = input.source === "vault" ? "free in the vault (stock locked as loan collateral never counts)" : "in the wallet";
  // The open orders first: what they hold is not available (the Sell page's exchange model, lib/sell.ts holdingOf).
  let sell: SellState;
  try {
    sell = await chain.sellState(wallet, state.vault, input.source === "wallet" ? [asset.token] : []);
  } catch {
    return chainDown();
  }
  if (limit && sell.orders.length >= MAX_OPEN_ORDERS) {
    return fail("refused", `This wallet already has ${MAX_OPEN_ORDERS} open sell orders, the most allowed. Cancel one first (prepare_cancel_order).`);
  }
  const holding = holdingOf(sell.orders, asset.token, input.source, balance, nowSec);
  const fmt = (v: bigint) => fmtAsset(v, asset.decimals).replace(/,/g, "");
  const amount = input.amount !== undefined ? parseUnits(input.amount, asset.decimals) : amountOfPercent(holding.available, input.percent ?? 0);
  if (input.percent !== undefined)
    interpreted.push(
      `percent: ${input.percent}% of the ${fmt(holding.available)} ${sym} available ${input.source === "vault" ? "in the vault" : "in the wallet"}${holding.reserved > 0n ? ` (${fmt(holding.reserved)} more is held by open orders)` : ""} -> ${fmt(amount)} ${sym}`,
    );
  // Above Available because open orders hold the rest: the Sell page's own sentence, and the orders to cancel.
  const held = overAvailableText(amount > 0n ? amount : 1n, holding, sym, asset.decimals);
  if (held) {
    // Nothing available at all (for example percent "all" with every token held): every order that holds tokens.
    const free = amount > 0n ? (ordersToFree(sell.orders, asset.token, input.source, balance, amount > balance ? balance : amount, nowSec) ?? holding.funded) : holding.funded;
    const ids = free.map((o) => o.id.toString());
    return fail("refused", held, {
      hint: `Sell at most ${fmt(holding.available)}, or ask the person whether to cancel first: prepare_cancel_order { "wallet": "${wallet}", "orderIds": ${JSON.stringify(ids)} } frees it. Cancelling is an exit and is never blocked.`,
      available: { total: fmt(holding.total), inOpenOrders: fmt(holding.reserved), available: fmt(holding.available) },
      ordersToCancel: ids,
    });
  }
  if (amount <= 0n) return fail("refused", `The wallet has no ${sym} ${where} to sell.`, { hint: "get_portfolio shows where the person's tokens are (inVault, inWallet, locked)." });
  if (amount > balance) {
    return fail("refused", `That is more ${sym} than is ${where}: ${fmt(balance)} ${sym}.`, { hint: `Sell at most ${fmt(balance)}, or use percent: 100.` });
  }
  if (limit && amount >= 1n << 128n) return fail("invalid_input", "That amount is too large for one order.");
  const setup = {
    source: input.source,
    vault: state.vault,
    vaultSellOn: sell.vaultSellOn,
    walletAllowance: sell.allowances[asset.token.toLowerCase()] ?? 0n,
    openOrders: sell.orders,
  };
  const amountText = `${fmtAsset(amount, asset.decimals)} ${sym}`;
  const value = pos.price ? assetValue(amount, pos.price, asset.decimals) : undefined;
  const rows: { label: string; value: string }[] = [
    { label: "Sell", value: amountText },
    { label: "From", value: input.source === "vault" ? "Your SaveEZ vault" : "Your wallet" },
    { label: `${CASH_SYMBOL} goes to`, value: input.proceedsTo === "vault" ? "Your SaveEZ vault" : "Your wallet" },
  ];
  if (value !== undefined) rows.push({ label: "Worth now (reference price)", value: `${usd(value)} ${CASH_SYMBOL}` });
  const risks: string[] = [];
  const notes: string[] = [];
  const fees: Record<string, string> = {};
  let calls: Call[];
  let headline: string;
  let title: string;
  const extra: Record<string, unknown> = {};

  if (!limit) {
    const min = await chain.sellMinimum(asset.token, amount, input.slippageBps);
    if (min === undefined || min <= 0n) {
      // Audit S-10: a refused price is a pause; a network that does not answer is not.
      const status = await chain.priceStatus(asset.token);
      if (status === undefined || status.ok) return chainDown();
      return fail("refused", `Selling ${sym} is paused right now. ${MARKET_CLOSED_NOTE}`, {
        hint: `Try again when the market is open, or place a limit order instead (prepare_limit_sell), which waits for the market and fills when the price reaches the person's limit.`,
      });
    }
    try {
      calls = marketSellCalls({ asset, amount, slippageBps: input.slippageBps, minUsdcOut: min, source: input.source, proceedsTo: input.proceedsTo }, setup);
    } catch (e) {
      return fail("refused", e instanceof Error ? e.message : "Could not prepare that sale.");
    }
    rows.push({ label: "You get at least", value: `${usd(min)} ${CASH_SYMBOL}` }, { label: "Price limit", value: `${input.slippageBps / 100}% below the reference price, after the exchange fee` });
    fees.slippage = `Up to ${input.slippageBps / 100}% below the reference price after the exchange fee: the sale reverts rather than get less than ${usd(min)} ${CASH_SYMBOL}.`;
    fees.exchange = "The exchange's own pool fee is inside the price (already counted in the minimum).";
    risks.push(`The price can move before the sale confirms. The sale reverts (only gas is lost) if it would get less than ${usd(min)} ${CASH_SYMBOL}.`, MARKET_CLOSED_NOTE);
    title = `Sell ${amountText} now`;
    headline = `Sell ${amountText} now for at least ${usd(min)} ${CASH_SYMBOL}`;
    extra.minimumUsdg = usd(min);
  } else {
    const limitPrice = parseUnits(input.limitPrice as string, 6);
    const expiresAt = expiresAtFor(input.expiresInDays ?? 0, nowSec);
    const total = limitUsdcOut(amount, limitPrice, asset.decimals);
    // Audit S-08: an order that would get less than one cent is refused (as in the chat card).
    if (total < 10_000n) return fail("refused", `That order is too small: it would get less than one cent (${usd(total)} ${CASH_SYMBOL}).`, { hint: "Sell more tokens or set a higher limit price." });
    const vs = limitVsPriceBps(limitPrice, pos.price);
    try {
      calls = limitOrderCalls({ asset, amount, limitPrice, slippageBps: input.slippageBps, expiresAt, source: input.source, proceedsTo: input.proceedsTo }, setup);
    } catch (e) {
      return fail("refused", e instanceof Error ? e.message : "Could not prepare that order.");
    }
    rows.push(
      { label: "Limit price", value: `${usd(limitPrice)} ${CASH_SYMBOL} per token${vs !== undefined ? ` (${vsPriceLabel(vs)})` : ""}` },
      { label: "You get at least", value: `${usd(total)} ${CASH_SYMBOL} when it fills` },
      { label: "Expires", value: expiresAt ? new Date(expiresAt * 1000).toISOString() : "Never (until you cancel it)" },
    );
    fees.slippage = `A fill never goes below the limit (${usd(total)} ${CASH_SYMBOL} in total), nor more than ${input.slippageBps / 100}% below the reference price after the exchange fee (the SaveEZ keeper is also held to its own fixed cap).`;
    risks.push(
      LIMIT_NOTE,
      "SaveEZ holds the amount for this order (the Sell page, chat and these tools keep it out of what is available to sell, withdraw or lock), but nothing locks it on chain: if the tokens leave the wallet another way before it fills, the fill fails and the order shows Can't fill until it is cancelled or expires.",
      MARKET_CLOSED_NOTE,
    );
    if (vs !== undefined && vs <= 0) risks.unshift(`The limit is at or below the price now (${vsPriceLabel(vs)}), so the order can fill right away at about the market price.`);
    // Audit S-08: the keeper skips orders under 1 USDG, and an unread keeper setting is "could not read", never "on".
    risks.push(
      total < MIN_KEEPER_ORDER_USDC
        ? `The order is worth less than 1 ${CASH_SYMBOL}, so the SaveEZ keeper will not fill it. Only the person can, with Fill now on the Sell page (or an executor they approved).`
        : sell.keeperAllowed === true
          ? "The SaveEZ keeper fills the order when the price is reached. It can only sell what the order says, with the cash going to this wallet or its vault. The person can switch it off on the Sell page and fill orders themselves."
          : sell.keeperAllowed === false
            ? "The SaveEZ keeper is switched off for this wallet, so the order only fills when the person (or an executor they approved) fills it, for example on the Sell page."
            : "Could not read whether the SaveEZ keeper may fill this wallet's orders. The person can always fill it themselves with Fill now on the Sell page.",
    );
    title = `Limit sell ${amountText} at ${usd(limitPrice)} ${CASH_SYMBOL}`;
    headline = `Place a limit sell order: ${amountText} at ${usd(limitPrice)} ${CASH_SYMBOL} or better (at least ${usd(total)} ${CASH_SYMBOL})`;
    extra.limit = { priceUsdg: usd(limitPrice), atLeastUsdg: usd(total), vsPriceNow: vs !== undefined ? vsPriceLabel(vs) : null, expiresAt: expiresAt ? new Date(expiresAt * 1000).toISOString() : null };
  }

  if (calls.some((c) => c.functionName === "setSellRouter")) {
    notes.push("First sale from this vault: step 1 switches selling on for the vault (EmployeeVault.setSellRouter with the deployed SellRouter). It stays on until the person switches it off on the Sell page; while on, SellRouter can take free vault stock only for sales the person asked for or orders they placed. Collateral, cash and the earning position are never reachable.");
    risks.push("Switching selling on is a standing permission for the deployed SaveEZ SellRouter only. Switch it off on the Sell page when no longer selling from the vault.");
  }
  // The exchange model: the amount never exceeds Available, so every open order keeps the tokens it holds.
  extra.available = { total: fmt(holding.total), inOpenOrders: fmt(holding.reserved), available: fmt(holding.available), afterThis: fmt(holding.available - amount) };
  if (input.source === "wallet") {
    const need = walletOrderNeed(sell.orders, asset.token);
    if (need > 0n) notes.push(`The approval also covers ${fmtAsset(need, asset.decimals)} ${sym} for the wallet's other open wallet orders, so they can still fill.`);
  }
  if (input.proceedsTo === "vault" && !state.vault) notes.push("The wallet has no vault yet: SellRouter creates it in the same transaction and the cash lands there.");
  risks.push("Robinhood stock tokens carry issuer controls: the issuer can pause a token, block an address or burn tokens from any address.", "Nothing here is investment advice.");

  const enc = encodeChecked(calls, sellAllowlist(state.vault, asset));
  if (!Array.isArray(enc)) return enc;
  const nextActions = [
    "Selling is an exit: it is never blocked by the country check or the attestation, and needs no attested flag.",
    ...signSteps(calls.length, tool),
    limit ? `Then get_orders { "wallet": "${wallet}" } shows the order and why it is not filled yet.` : `Then get_portfolio { "wallet": "${wallet}" } shows the ${CASH_SYMBOL}.`,
  ];
  return finish({
    tool,
    action: limit ? "limit_sell" : "sell",
    title,
    headline,
    wallet,
    vault: state.vault,
    calls,
    encoded: enc,
    rows,
    fees,
    risks,
    nextActions,
    notes,
    interpreted,
    site,
    nowSec,
    jurisdiction: SELL_JURISDICTION,
    destination: input.proceedsTo === "vault" ? { kind: "own_vault", ...(state.vault ?? state.predictedVault ? { address: (state.vault ?? state.predictedVault)! } : {}) } : { kind: "own_wallet", address: wallet },
    extra: { asset: { ticker: sym, name: asset.name, token: asset.token }, amount: fmtAsset(amount, asset.decimals, 18).replace(/,/g, ""), amountUnits: amount.toString(), ...extra },
  });
}

/** The answer's jurisdiction block for an exit: never blocked. */
const EXIT_JURISDICTION = {
  exit: true,
  note: "Cancelling orders is an exit: it is never blocked by the country check or the attestation, and needs no attested flag.",
};

/** prepare_cancel_order: cancel some or all open orders, and lower wallet approvals that are no longer needed. */
export async function prepareCancelTool(input: { wallet: string; orderIds?: string[]; all?: boolean }, chain: ChainReader, nowSec: number, site: string, interpreted: string[]): Promise<ToolResult> {
  const wallet = normalizeWallet(input.wallet);
  if (!wallet) return fail("invalid_input", "That wallet address is not valid (bad checksum).");
  let sell: SellState;
  try {
    sell = await chain.sellState(wallet, undefined, ASSETS.map((a) => a.token));
  } catch {
    return chainDown();
  }
  if (sell.orders.length === 0) return fail("refused", "This wallet has no open sell orders, so there is nothing to cancel.", { hint: `get_orders { "wallet": "${wallet}" } lists open orders.` });
  const open = new Map(sell.orders.map((o) => [o.id.toString(), o]));
  let ids: bigint[];
  if (input.all) ids = sell.orders.map((o) => o.id);
  else {
    const missing = (input.orderIds ?? []).filter((id) => !open.has(id));
    if (missing.length) {
      return fail("refused", `Not an open order of this wallet: #${missing.join(", #")}. It may be filled, cancelled, expired or belong to someone else.`, {
        hint: `get_orders { "wallet": "${wallet}" } lists the open orders and their ids.`,
      });
    }
    ids = (input.orderIds ?? []).map((id) => BigInt(id));
  }
  // Audit S-09: cancelOrders reverts as a whole on an order that is no longer open, so expired orders are
  // closed with expireOrders instead (it skips anything not open).
  const expiredIds = ids.filter((id) => isExpired({ expiresAt: Number(open.get(id.toString())!.expiresAt) }, nowSec));
  const liveIds = ids.filter((id) => !expiredIds.includes(id));
  const calls = [...(liveIds.length ? cancelOrdersCalls(liveIds, sell.orders, (t) => sell.allowances[t.toLowerCase()]) : []), ...(expiredIds.length ? [expireOrdersCall(expiredIds)] : [])];
  const tokens = new Set(calls.filter((c) => c.functionName === "approve").map((c) => c.address.toLowerCase()));
  const allow = new Set([ADDR.sellRouter.toLowerCase(), ...tokens].filter((t) => ASSETS.some((a) => a.token.toLowerCase() === t) || t === ADDR.sellRouter.toLowerCase()));
  const enc = encodeChecked(calls, allow);
  if (!Array.isArray(enc)) return enc;
  const lines = ids.map((id) => orderLine(open.get(id.toString())!));
  const n = ids.length;
  return finish({
    tool: "prepare_cancel_order",
    action: "cancel_order",
    title: n === 1 ? "Cancel 1 sell order" : `Cancel ${n} sell orders`,
    headline: n === 1 ? `Cancel sell order #${ids[0]}` : `Cancel ${n} sell orders`,
    wallet,
    calls,
    encoded: enc,
    rows: lines.map((l) => ({ label: `Order #${l.id}`, value: `${l.amount} ${l.ticker} at ${l.limitPriceUsdg} ${CASH_SYMBOL}` })),
    fees: {},
    risks: ["Cancelling moves nothing: the tokens never left the vault or the wallet.", ...(tokens.size ? ["The extra step lowers the wallet's approval to SellRouter to what its remaining wallet orders still need."] : [])],
    nextActions: [...signSteps(calls.length, "prepare_cancel_order"), `Then get_orders { "wallet": "${wallet}" } to confirm.`],
    notes: ["Cancelling is an exit: it is never blocked by the country check or the attestation."],
    interpreted,
    site,
    nowSec,
    jurisdiction: EXIT_JURISDICTION,
    extra: { cancelled: lines },
  });
}

type OrderLine = {
  id: string;
  ticker: string;
  name: string;
  amount: string;
  limitPriceUsdg: string;
  atLeastUsdg: string;
  source: SellAccount;
  proceedsTo: SellAccount;
  status: string;
  createdAt: string;
  expiresAt: string | null;
  expired: boolean;
  maxSlippageBps: number;
};

function orderLine(o: OpenOrder, nowSec?: number): OrderLine {
  const a = ASSETS.find((x) => x.token.toLowerCase() === o.stock.toLowerCase());
  const dec = a?.decimals ?? 18;
  return {
    id: o.id.toString(),
    ticker: a ? baseTicker(a) : o.stock,
    name: a?.name ?? "Unknown asset",
    amount: fmtAsset(o.amount, dec, 18).replace(/,/g, ""),
    limitPriceUsdg: usd(o.limitPrice),
    atLeastUsdg: usd(limitUsdcOut(o.amount, o.limitPrice, dec)),
    source: accountOf(o.source),
    proceedsTo: accountOf(o.proceedsTo),
    status: statusOf(o.status),
    createdAt: new Date(Number(o.createdAt) * 1000).toISOString(),
    expiresAt: o.expiresAt ? new Date(Number(o.expiresAt) * 1000).toISOString() : null,
    expired: nowSec !== undefined ? isExpired({ expiresAt: Number(o.expiresAt) }, nowSec) : false,
    maxSlippageBps: Number(o.maxSlippageBps),
  };
}

/** get_orders: the wallet's open sell orders, each with why it is not filled yet, in plain words. */
export async function getOrdersTool(walletInput: string, chain: ChainReader, nowSec: number, site: string): Promise<ToolResult> {
  const r = await readWallet(walletInput, chain);
  if ("ok" in r) return r;
  const { wallet, state } = r;
  let sell: SellState;
  try {
    sell = await chain.sellState(wallet, state.vault, []);
  } catch {
    return chainDown();
  }
  // Audit S-02: SellRouter.canFill reports a price or limit problem before the balance, so an order whose
  // tokens are gone can read "waiting for the price". The shared allocation decides "can't fill" here
  // (lib/sell.ts: the free balance goes to the oldest orders first; the keeper skips exactly the same ones).
  const funding = orderFunding(
    sell.orders,
    (token, src) => {
      const p = state.positions.find((x) => x.asset.token.toLowerCase() === token.toLowerCase());
      // A failed read is unknown (red audit R2-B07): no "Can't fill" verdict is drawn from it.
      return p && p.known !== false ? (src === "vault" ? p.idle : p.wallet) : undefined;
    },
    nowSec,
  );
  const orders = sell.orders.map((o) => {
    const line = orderLine(o, nowSec);
    const c = sell.checks[o.id.toString()];
    const f = line.expired ? undefined : funding.get(o.id.toString());
    const code = line.expired ? "Expired" : f?.state === "short" ? "InsufficientBalance" : c ? fillCheckOf(c.reason) : undefined;
    const a = ASSETS.find((x) => x.token.toLowerCase() === o.stock.toLowerCase());
    const sym = a ? baseTicker(a) : "tokens";
    const text =
      f?.state === "short"
        ? f.free >= o.amount
          ? `Can't fill: older orders already hold the ${sym} in the ${accountOf(o.source)}. Cancel this one, or one of them.`
          : `Can't fill: not enough ${sym} in the ${accountOf(o.source)} (it has ${a ? fmtAsset(f.free, a.decimals) : f.free.toString()}, this order sells ${a ? fmtAsset(o.amount, a.decimals) : o.amount.toString()}). Cancel it, or move tokens back.`
        : code
          ? FILL_CHECK_TEXT[code]
          : "Could not check this order right now.";
    return {
      ...line,
      canFill: f ? f.state === "ok" : null,
      // "Reserved for this order" on the Sell page: true when the free balance covers it under the shared allocation.
      reservedForThisOrder: f ? f.state === "ok" : null,
      fillCheck: code
        ? { code, text, ...(c && c.minUsdcOut > 0n ? { minimumUsdg: usd(c.minUsdcOut) } : {}), checkedFor: sell.keeperAllowed === true ? "the SaveEZ keeper" : "the wallet owner" }
        : { code: "Unknown", text },
    };
  });
  const expired = orders.filter((o) => o.expired).length;
  const n = orders.length;
  return {
    ok: true,
    network: NETWORK_INFO,
    wallet,
    count: n,
    maxOpenOrders: MAX_OPEN_ORDERS,
    keeperAllowed: sell.keeperAllowed,
    vaultSellingOn: sell.vaultSellOn,
    summary: n
      ? `${wallet} has ${n} open sell order${n === 1 ? "" : "s"} on ${NAME}${expired ? ` (${expired} expired, to cancel)` : ""}. ${sell.keeperAllowed === undefined ? "Could not read whether the SaveEZ keeper may fill them." : `The SaveEZ keeper is ${sell.keeperAllowed ? "allowed" : "switched off"} to fill them.`} Selling from the vault is ${sell.vaultSellOn ? "switched on" : "switched off"}.`
      : `${wallet} has no open sell orders on ${NAME}. Selling from the vault is ${sell.vaultSellOn ? "switched on" : "switched off"}.`,
    orders,
    note: `Limit prices and amounts are in ${CASH_SYMBOL} per token and tokens. Orders are all or nothing and fill only when the price reaches the limit. Until then the tokens stay where they are, and SaveEZ holds each order's amount out of what is available to sell, withdraw or lock (reservedForThisOrder). Public on-chain data, read only.`,
    viewUrl: `${site}/sell`,
    nextActions: n
      ? [`prepare_cancel_order { "wallet": "${wallet}", "orderIds": ["${orders[0].id}"] } cancels one order, or { "all": true } cancels all (an exit, never blocked).`]
      : [`prepare_limit_sell { wallet, ticker, amount, limitPrice } places a limit sell order.`],
  };
}
