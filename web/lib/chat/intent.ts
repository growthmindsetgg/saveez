import { z } from "zod";
import { DEPLOYMENT as deployment } from "../contracts.ts";
import { CASH } from "../network.ts";

/**
 * The only things the chat model can ask for (docs/features/CHAT-AND-GIFTS.md, section 1.3).
 *
 * Read tools are answered on the server. Action intents become a confirmation card in the browser;
 * they are never a transaction by themselves. Every schema is strict: an unknown field such as
 * "to", "receiver" or "address" makes the whole intent invalid instead of being dropped silently.
 *
 * No intent carries an address. Most actions pay the connected wallet or its own vault, set in code.
 * The two that go to someone else (gift, send) name a SaveEZ ID or username the person typed, or
 * (send only) say "the 0x address the person typed in this message" (kind typed_address): the browser
 * reads that address from the person's own text, never from the model.
 *
 * Assets are only the 22 Robinhood stock and ETF tickers in the deployment file
 * (web/lib/deployments/robinhood.json, `assetSymbols`), matched exactly (no Unicode tricks), so a
 * look-alike name, an address or any other Robinhood token is refused. Before the check, amounts
 * written like "$1,000 USDG" and tickers in lower case like "nvda" are normalized (normalizeAmount,
 * normalizeAsset).
 *
 * The cash token is USDG (lib/network.ts CASH, 6 decimals). The `usdc` field names below are kept from
 * the first version so stored intents and the agent API keep working: they hold USDG amounts.
 */

/** Most cash (USDG) one chat card may move (guardrail 5). Repay, unlock, withdraw and stop earning are exempt. */
export const CARD_CAP_USDC = 500;
export const CARD_CAP_UNITS = BigInt(CARD_CAP_USDC) * 1_000_000n;
/** Most cash (USDG) value one send card may move to someone else. */
export const SEND_CAP_USDC = 100;
export const SEND_CAP_UNITS = BigInt(SEND_CAP_USDC) * 1_000_000n;

/** The cash token's symbol ("USDG"): the one non-asset value withdraw and send accept as `asset`. */
export const CASH_SYMBOL = CASH.symbol;

const SYMBOLS = (deployment as { assetSymbols: string[] }).assetSymbols;
export const ASSET_SYMBOLS = SYMBOLS as [string, ...string[]];
export const assetSchema = z.enum(ASSET_SYMBOLS);
/** The cash token itself (USDG), where an action can move it as well as the assets (withdraw, send). */
export const assetOrCashSchema = z.union([z.literal(CASH_SYMBOL), assetSchema]);
/** @deprecated Old name of assetOrCashSchema (the cash token is USDG, not USDC). */
export const assetOrUsdcSchema = assetOrCashSchema;

/** A plain decimal number as text, up to 18 decimals. Text, not a float, so 0.1 stays 0.1. */
const decimal = z.string().regex(/^\d{1,9}(\.\d{1,18})?$/, "a plain decimal number like 0.5 (use a dot for decimals; commas only separate thousands)");
/** A cash (USDG) amount: up to 6 decimals, above zero, no cap (repay and stop earning only lower risk). */
export const anyUsdcSchema = z
  .string()
  .regex(/^\d{1,9}(\.\d{1,6})?$/, `a ${CASH_SYMBOL} amount with at most 6 decimals`)
  .refine((s) => Number(s) > 0, "above zero");
/** A cash (USDG) amount: up to 6 decimals, above zero, at most the card cap. */
export const usdcSchema = z
  .string()
  .regex(/^\d{1,7}(\.\d{1,6})?$/, `a ${CASH_SYMBOL} amount with at most 6 decimals`)
  .refine((s) => Number(s) > 0, "above zero")
  .refine((s) => Number(s) <= CARD_CAP_USDC, `at most ${CARD_CAP_USDC} ${CASH_SYMBOL} per card`);

export const buySchema = z.strictObject({ asset: assetSchema, usdc: usdcSchema });
export const recurringBuySchema = z.strictObject({
  asset: assetSchema,
  usdc: usdcSchema,
  every: z.enum(["weekly", "every_2_weeks", "every_4_weeks"]),
  /** How many buys the plan runs, then it ends by itself (SipRouter v2 buysLeft, 1 to 520). */
  buys: z.number().int().min(1).max(520),
});
export const cancelPlanSchema = z.strictObject({ asset: assetSchema });
/** Amount of an asset: a percent of what is free in the vault, a number of tokens, or a cash (USDG) value. */
const assetAmount = { asset: assetSchema, amount: decimal, unit: z.enum(["percent", "tokens", "usdc"]) };
/** Where a sale's tokens come from, or where its cash goes: always the person's own vault or wallet. */
export const sellAccountSchema = z.enum(["vault", "wallet"]);
/**
 * Sell now at market (SellRouter.sell). The amount is a percent of what is free where the tokens are
 * (vault: free stock only, never collateral; wallet: the wallet balance), a number of tokens, or a cash
 * (USDG) value. `from` defaults to the vault and `cash_to` to the same place as `from`. There is no
 * address field: the cash can only go to the person's own vault or wallet.
 */
export const sellSchema = z.strictObject({ ...assetAmount, from: sellAccountSchema.optional(), cash_to: sellAccountSchema.optional() });
/** A limit price: cash (USDG) per whole share, up to 6 decimals, above zero. */
const priceSchema = z
  .string()
  .regex(/^\d{1,9}(\.\d{1,6})?$/, `a ${CASH.symbol} price with at most 6 decimals`)
  .refine((s) => Number(s) > 0, "above zero");
/**
 * A limit sell order (SellRouter.placeOrder): sell all of the amount once it gets at least `price` per
 * share. Amount as a percent of what is free where the tokens are, or a number of tokens. `expires_days`
 * 0 or missing = no expiry (until cancelled), otherwise 1 to 365 days.
 */
export const limitSellSchema = z.strictObject({
  asset: assetSchema,
  amount: decimal,
  unit: z.enum(["percent", "tokens"]),
  price: priceSchema,
  from: sellAccountSchema.optional(),
  cash_to: sellAccountSchema.optional(),
  expires_days: z.number().int().min(0).max(365).optional(),
});
/** Cancel the person's open limit sell orders for one asset, or all of them. */
export const cancelOrderSchema = z.strictObject({ asset: z.union([assetSchema, z.literal("all")]) });
/** Withdraw an asset, or idle cash in the vault (CASH_SYMBOL, "USDG"), to the connected wallet. */
export const withdrawSchema = z.strictObject({ ...assetAmount, asset: assetOrCashSchema });
/**
 * Borrow cash (USDG) against locked collateral (docs/BORROW-BASKET.md). `asset` is one stock, or
 * "all_collateral" (the default when the person names none): one amount split across every locked stock
 * so each loan has the same safety, in one signature. `lock_free_stock` true locks just enough free stock
 * in the same step when the locked collateral is not enough: only when the person asked for it, never
 * implied (new buys are never locked automatically).
 */
export const borrowSchema = z.strictObject({
  asset: z.union([assetSchema, z.literal("all_collateral")]),
  usdc: usdcSchema,
  risk: z.enum(["low", "mid", "high"]),
  lock_free_stock: z.boolean().optional(),
});
/**
 * Lock free assets in the vault as collateral (same amount forms as sell): one asset, or "weakest" (the
 * stock whose loan is weakest), plus up to 4 more in `more` to lock several in one signature.
 */
export const lockSchema = z.strictObject({
  ...assetAmount,
  asset: z.union([assetSchema, z.literal("weakest")]),
  more: z.array(z.strictObject(assetAmount)).max(4).optional(),
});
/** Unlock locked collateral back to free in the vault, as far as the loan allows. */
export const unlockSchema = z.strictObject(assetAmount);
/**
 * Move debt from the weakest loan to the loans with room, in one signature: borrow on the others to the
 * person's own wallet, then repay the weakest. `usdc` is how much to move (optional: sized to even out
 * the loans). It contains a borrow, so it is NOT an exit and is checked like a borrow.
 */
export const rebalanceSchema = z.strictObject({ usdc: usdcSchema.optional() });
export const repaySchema = z.strictObject({
  /** One loan, or every loan split the way the Borrow page splits it. */
  asset: z.union([assetSchema, z.literal("every_loan")]),
  /** Cash (USDG) to repay; ignored when `all` is true. Not capped: repaying only lowers risk. */
  usdc: z.union([anyUsdcSchema, z.literal("0")]),
  all: z.boolean(),
});
/** Characters of a SaveEZ ID after "EZ-" (lib/server/backend.ts newUid: no 0, 1, I or O). */
export const UID_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const UID_RE = new RegExp(`^EZ-[${UID_ALPHABET}]{8}$`);
/** A SaveEZ profile ID (EZ-XXXXXXXX) or a username (lib/signin.ts USERNAME_RULE). Never a wallet address. */
export const recipientSchema = z
  .string()
  .regex(new RegExp(`^(EZ-[${UID_ALPHABET}]{8}|[a-z0-9_]{3,20})$`), "a SaveEZ ID or username")
  .refine((s) => !/^0x/i.test(s), "not an address");
export const GIFT_BOXES = ["one_stock", "my_mix", "surprise", "research_pick"] as const;
export const giftSchema = z.strictObject({
  recipient_id: recipientSchema,
  usdc: usdcSchema,
  box: z.enum(GIFT_BOXES),
  /** The stock in a one_stock box. */
  asset: assetSchema.optional(),
});
/** Put idle cash to work earning interest (cash already in the vault first, the rest from the wallet). */
export const earnSchema = z.strictObject({ usdc: usdcSchema });
/** Take earning cash back to the connected wallet: an amount, or "all" (everything with its interest). */
export const stopEarningSchema = z.strictObject({ usdc: z.union([z.literal("all"), anyUsdcSchema]) });
/**
 * Send cash (USDG) or an asset to someone else. `to` is a SaveEZ ID or username the person typed, or
 * "the one 0x address the person typed in this message" (typed_address). The model never writes an
 * address: the browser reads it from the person's own text (lib/chat/recipient.ts typedAddress).
 */
export const sendToSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("id"), id: recipientSchema }),
  z.strictObject({ kind: z.literal("typed_address") }),
]);
export const sendSchema = z.strictObject({
  to: sendToSchema,
  asset: assetOrCashSchema,
  amount: decimal,
  unit: z.enum(["tokens", "usdc"]),
  from: z.enum(["wallet", "vault"]),
});

export const ACTION_SCHEMAS = {
  buy: buySchema,
  recurring_buy: recurringBuySchema,
  cancel_plan: cancelPlanSchema,
  sell: sellSchema,
  limit_sell: limitSellSchema,
  cancel_order: cancelOrderSchema,
  withdraw: withdrawSchema,
  borrow: borrowSchema,
  repay: repaySchema,
  lock: lockSchema,
  unlock: unlockSchema,
  rebalance: rebalanceSchema,
  gift: giftSchema,
  earn: earnSchema,
  stop_earning: stopEarningSchema,
  send: sendSchema,
} as const;
export type ActionName = keyof typeof ACTION_SCHEMAS;
export const ACTION_NAMES = Object.keys(ACTION_SCHEMAS) as ActionName[];

/**
 * Exits: actions that only bring the person's own money home, lower a risk or stop something. The
 * jurisdiction check (lib/server/geo.ts) never blocks these, so a person in a blocked country can
 * always get out. Selling is an exit too (a sale reduces stock exposure and the cash only goes to the
 * person's own vault or wallet): sell, limit sell and cancelling orders are never refused, the same
 * decision as lib/tx-eligibility.ts (sell, placeOrder and fillOrder are "exit" there). Every other
 * action (buy, plan, borrow, lock, earn, gift, send) is refused for them.
 */
export const EXIT_ACTIONS: ReadonlySet<ActionName> = new Set(["withdraw", "repay", "unlock", "stop_earning", "cancel_plan", "sell", "limit_sell", "cancel_order"]);

/** True when a visitor from a blocked country may not be given a card for this action. */
export const geoBlocksAction = (action: ActionName) => !EXIT_ACTIONS.has(action);

export type Intent = { [K in ActionName]: { action: K; params: z.infer<(typeof ACTION_SCHEMAS)[K]> } }[ActionName];

/**
 * What went wrong, safe to send back to the model: the field path (schema names only) and zod's issue
 * code. Never the input itself, so an injected address or instruction is not echoed.
 */
export type SafeIssue = { path: string; code: string };
export type ParseResult = { ok: true; intent: Intent } | { ok: false; error: string; issues: SafeIssue[] };

const CASH_SUFFIX = new RegExp(`\\s*(?:${CASH_SYMBOL}|usd)$`, "i");

/** An amount the way people and models write it: "$1,000.50 USDG" -> "1000.50". Anything else is left alone. */
export function normalizeAmount(v: unknown): unknown {
  if (typeof v !== "string") return v;
  const t = v.trim().replace(CASH_SUFFIX, "").trim().replace(/^\$\s*/, "");
  // Red audit R2-A03: commas are removed only as thousands groups ("1,000.50"). "0,5" is left as it is, so the
  // schema refuses it (never read as 5), with the reason amountProblem gives.
  return /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(t) ? t.replace(/,/g, "") : t;
}

/**
 * A ticker in any case to the listed symbol: "aapl" -> "AAPL", "usdg" -> "USDG". Only an exact match
 * of the whole ticker (no prefixes, no other Robinhood token), ASCII letters only, so look-alike
 * characters are never mapped. "USDC" is not the cash token on Robinhood Chain: it is left alone and
 * then refused by the schema.
 */
export function normalizeAsset(v: unknown): unknown {
  if (typeof v !== "string" || !/^[A-Za-z]{1,8}$/.test(v)) return v;
  const up = v.toUpperCase();
  // Compared upper-cased, returned as listed: the testnet tickers are "tUSDG", "tAAPL" and so on.
  if (up === CASH_SYMBOL.toUpperCase()) return CASH_SYMBOL;
  return (ASSET_SYMBOLS as readonly string[]).find((s) => s.toUpperCase() === up) ?? v;
}

function normalize(input: unknown): unknown {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const out: Record<string, unknown> = { ...(input as Record<string, unknown>) };
  for (const k of ["usdc", "amount", "price"]) if (k in out) out[k] = normalizeAmount(out[k]);
  if ("asset" in out) out.asset = normalizeAsset(out.asset);
  // Several assets at once (lock): each entry is normalized the same way.
  if (Array.isArray(out.more)) out.more = out.more.map((x) => normalize(x));
  return out;
}

const SAFE_SEGMENT = /^([a-z_]{1,24}|\d{1,3})$/;

/** Validates one action the model asked for. Formatting is normalized first; anything outside the schema is refused. */
export function parseAction(name: string, input: unknown): ParseResult {
  if (!(ACTION_NAMES as string[]).includes(name))
    return { ok: false, error: `unknown action ${JSON.stringify(name).slice(0, 40)}`, issues: [{ path: "action", code: "unknown_action" }] };
  const schema = ACTION_SCHEMAS[name as ActionName];
  const r = schema.safeParse(normalize(input));
  if (!r.success) {
    const issues = r.error.issues.slice(0, 6).map((i) => ({
      path: i.path.map(String).filter((p) => SAFE_SEGMENT.test(p)).join(".") || "input",
      code: SAFE_SEGMENT.test(i.code) ? i.code : "invalid",
    }));
    return { ok: false, error: r.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ").slice(0, 300), issues };
  }
  return { ok: true, intent: { action: name, params: r.data } as Intent };
}

/** Checks an intent received from the network (the browser side of the same rule). */
export function parseIntent(raw: unknown): ParseResult {
  const bad = (error: string): ParseResult => ({ ok: false, error, issues: [{ path: "input", code: "invalid" }] });
  if (!raw || typeof raw !== "object") return bad("no intent");
  const o = raw as { action?: unknown; params?: unknown };
  if (Object.keys(o).some((k) => k !== "action" && k !== "params")) return bad("unexpected field");
  return typeof o.action === "string" ? parseAction(o.action, o.params) : bad("no action");
}
