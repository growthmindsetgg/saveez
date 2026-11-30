import type { CreateFn } from "../chat/agent.ts";

/**
 * Daily spending ceiling for the chat assistant's model calls (docs/audit/WEB.md, W-03).
 *
 * Before EVERY model call (not once per message) the expected worst-case cost of that call is
 * reserved against three daily budgets: the signed-in wallet, the visitor's address, and the whole
 * site. A reservation is one atomic add on a shared counter, so parallel requests cannot all slip
 * under the limit. After the call the real cost (from the API's usage numbers) replaces the
 * reservation. A call that throws keeps its reservation: the API may still bill a timed-out call.
 *
 * Amounts are whole micro-dollars (1 USD = 1,000,000) so they fit the integer counter in the
 * database (supabase/schema.sql, spend_add). No framework code in here, so it is unit tested
 * (lib/audit/chat-cost.test.ts).
 */

export const MICRO = 1_000_000;
export const DAY_SECONDS = 86_400;

/** Price per million tokens, in USD. Cache writes use the 5-minute TTL rate (1.25x input). */
export type Price = { input: number; cacheWrite: number; cacheRead: number; output: number };

/**
 * Anthropic list prices (first-party API). Sonnet 5.5 is the chat model. A server-side fallback may
 * answer with another model, billed at that model's rates, so every family is listed. An unknown
 * model is priced as the most expensive family, so a surprise never makes the budget too generous.
 */
export const PRICES: { prefix: string; price: Price }[] = [
  { prefix: "claude-sonnet-5-5", price: { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 } },
  { prefix: "claude-sonnet", price: { input: 3, cacheWrite: 3.75, cacheRead: 0.3, output: 15 } },
  { prefix: "claude-haiku", price: { input: 1, cacheWrite: 1.25, cacheRead: 0.1, output: 5 } },
  { prefix: "claude-opus", price: { input: 5, cacheWrite: 6.25, cacheRead: 0.5, output: 25 } },
];
export const UNKNOWN_MODEL_PRICE: Price = { input: 10, cacheWrite: 12.5, cacheRead: 1, output: 50 };

export const priceOf = (model: string | undefined): Price => PRICES.find((p) => model?.startsWith(p.prefix))?.price ?? UNKNOWN_MODEL_PRICE;

type Usage = {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
};
type UsageWithIterations = Usage & { iterations?: ({ model?: string } & Usage)[] | null };

const n = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

function usageMicro(u: Usage, price: Price): number {
  const usd =
    (n(u.input_tokens) * price.input + n(u.cache_creation_input_tokens) * price.cacheWrite + n(u.cache_read_input_tokens) * price.cacheRead + n(u.output_tokens) * price.output) /
    1_000_000;
  return Math.ceil(usd * MICRO);
}

/**
 * What one response cost. With a server-side fallback, `usage.iterations` lists every attempt (each
 * billed at its own model's rate); otherwise the top-level usage covers the one attempt.
 */
export function responseCostMicro(res: { model?: string; usage?: UsageWithIterations | null }): number {
  const u = res.usage;
  if (!u) return 0;
  const top = usageMicro(u, priceOf(res.model));
  // Entries are flat token counts (SDK type BetaIterationsUsage). Never settle below the top-level
  // figure, so an unexpected shape can only over-count, never let the ceiling go unfilled.
  if (Array.isArray(u.iterations) && u.iterations.length) return Math.max(top, u.iterations.reduce((sum, it) => sum + usageMicro(it, priceOf(it.model ?? res.model)), 0));
  return top;
}

/**
 * Worst case for one call before it runs: every prompt character counted as a full-price input
 * token at a pessimistic 3 characters per token (JSON overhead makes that an overestimate), plus
 * max_tokens of output, at the requested model's price.
 */
export function estimateCallMicro(params: { model: string; max_tokens: number; system?: unknown; tools?: unknown; messages: unknown }): number {
  const price = priceOf(params.model);
  const chars = JSON.stringify([params.system ?? null, params.tools ?? null, params.messages]).length;
  const inputTokens = Math.ceil(chars / 3);
  return Math.ceil(((inputTokens * price.input + params.max_tokens * price.output) / 1_000_000) * MICRO);
}

/** A counter that adds an amount (negative to give back) for the current window and returns the new total. */
export interface SpendStore {
  add(key: string, amount: number, windowSeconds: number, now: Date): Promise<number>;
}

/** Fixed windows kept in memory. Tests, and a development fallback; not shared between serverless instances. */
export function memorySpendStore(): SpendStore {
  const totals = new Map<string, number>();
  return {
    async add(key, amount, windowSeconds, now) {
      const k = `${key}@${Math.floor(now.getTime() / 1000 / windowSeconds)}`;
      const total = (totals.get(k) ?? 0) + amount;
      totals.set(k, total);
      return total;
    },
  };
}

/**
 * The shared counter, with the failure rule: in production an error reaches `reserve`, which then
 * refuses the call (fail closed). In development a broken or missing database falls back to the
 * in-memory counter, so the ceiling still holds per instance while you work.
 */
export function failClosedSpendStore(primary: SpendStore, opts: { production: boolean; fallback?: SpendStore; onError?: (e: unknown) => void }): SpendStore {
  const fallback = opts.fallback ?? memorySpendStore();
  return {
    async add(key, amount, windowSeconds, now) {
      try {
        return await primary.add(key, amount, windowSeconds, now);
      } catch (e) {
        opts.onError?.(e);
        if (opts.production) throw e;
        return fallback.add(key, amount, windowSeconds, now);
      }
    },
  };
}

export type BudgetScope = "wallet" | "address" | "site";

export type BudgetConfig = {
  /** Whole-site daily ceiling, micro-dollars. */
  siteMicro: number;
  walletMicro: number;
  addressMicro: number;
};

/** Safe defaults: 20 USD a day for the whole site, 1 USD per wallet, 5 USD per visitor address. */
export const DEFAULT_BUDGET_USD = { site: 20, wallet: 1, address: 5 } as const;

function usdEnv(raw: string | undefined, fallback: number): number {
  const v = Number(raw);
  // A missing, malformed, zero or negative value never removes the ceiling: the default applies.
  return Math.round((raw !== undefined && raw.trim() !== "" && Number.isFinite(v) && v > 0 ? v : fallback) * MICRO);
}

export function budgetConfig(env: Record<string, string | undefined>): BudgetConfig {
  return {
    siteMicro: usdEnv(env.CHAT_DAILY_BUDGET_USD, DEFAULT_BUDGET_USD.site),
    walletMicro: usdEnv(env.CHAT_WALLET_DAILY_BUDGET_USD, DEFAULT_BUDGET_USD.wallet),
    addressMicro: usdEnv(env.CHAT_IP_DAILY_BUDGET_USD, DEFAULT_BUDGET_USD.address),
  };
}

/** Why a model call was refused. `unavailable`: the counter could not be reached, so nothing was spent. */
export class ChatBudgetError extends Error {
  scope: BudgetScope | "unavailable";
  constructor(scope: BudgetScope | "unavailable") {
    super(`chat budget: ${scope}`);
    this.scope = scope;
    this.name = "ChatBudgetError";
  }
}

/** Plain words for the person, by scope. */
export const BUDGET_MESSAGES: Record<BudgetScope | "unavailable", string> = {
  wallet: "You have used today's assistant allowance for this wallet. It resets at midnight UTC. Every page in SaveEZ still works without the assistant.",
  address: "Today's assistant allowance for your network is used up. It resets at midnight UTC. Every page in SaveEZ still works without the assistant.",
  site: "The assistant has reached its daily limit for everyone. It resets at midnight UTC. Every page in SaveEZ still works without the assistant.",
  unavailable: "The assistant is paused for a moment because today's budget could not be checked. Try again in a minute.",
};

export type BudgetKeys = { wallet: string; address: string; site: string };

/**
 * Reserves `amount` against each budget in turn. If any budget would go over, everything reserved so
 * far is given back and the call is refused. If the counter fails, what was reserved is given back
 * (best effort) and the call is refused: the ceiling fails closed.
 */
export async function reserve(p: { store: SpendStore; keys: BudgetKeys; config: BudgetConfig; amount: number; now: Date }): Promise<void> {
  const order: [BudgetScope, string, number][] = [
    ["wallet", p.keys.wallet, p.config.walletMicro],
    ["address", p.keys.address, p.config.addressMicro],
    ["site", p.keys.site, p.config.siteMicro],
  ];
  const taken: string[] = [];
  const giveBack = async () => {
    for (const key of taken) await p.store.add(key, -p.amount, DAY_SECONDS, p.now).catch(() => 0);
  };
  for (const [scope, key, cap] of order) {
    let total: number;
    try {
      total = await p.store.add(key, p.amount, DAY_SECONDS, p.now);
    } catch {
      await giveBack();
      throw new ChatBudgetError("unavailable");
    }
    taken.push(key);
    if (total > cap) {
      await giveBack();
      throw new ChatBudgetError(scope);
    }
  }
}

/** Replaces a reservation with the real cost on every budget (best effort; a failure is only logged). */
export async function settle(p: { store: SpendStore; keys: BudgetKeys; reserved: number; actual: number; now: Date; onError?: (e: unknown) => void }): Promise<void> {
  const diff = p.actual - p.reserved;
  if (diff === 0) return;
  for (const key of [p.keys.wallet, p.keys.address, p.keys.site]) {
    try {
      await p.store.add(key, diff, DAY_SECONDS, p.now);
    } catch (e) {
      p.onError?.(e);
    }
  }
}

/**
 * Wraps the model call so each call is reserved before it starts and settled after it returns.
 * runChat (lib/chat/agent.ts) calls it once per step, so the ceiling holds inside a turn too.
 */
export function budgetedCreate(create: CreateFn, p: { store: SpendStore; keys: BudgetKeys; config: BudgetConfig; now?: () => Date; onError?: (e: unknown) => void }): CreateFn {
  const now = p.now ?? (() => new Date());
  return async (params, opts) => {
    const reserved = estimateCallMicro(params as Parameters<typeof estimateCallMicro>[0]);
    await reserve({ store: p.store, keys: p.keys, config: p.config, amount: reserved, now: now() });
    const res = await create(params, opts); // on a throw the reservation stays: the call may still be billed
    const actual = responseCostMicro(res as unknown as { model?: string; usage?: UsageWithIterations });
    await settle({ store: p.store, keys: p.keys, reserved, actual, now: now(), onError: p.onError });
    return res;
  };
}
