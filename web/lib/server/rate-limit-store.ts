import { db } from "./backend";
import type { SpendStore } from "./chat-budget";
import type { RateLimitStore } from "./rate-limit";

/**
 * Counter in the account database: the `rate_limit_hit` function in supabase/schema.sql adds one
 * to the current window for a key in a single statement and returns the new count, so all
 * serverless instances share the same count.
 */
export const dbRateLimitStore: RateLimitStore = {
  async hit(key, windowSeconds) {
    const { data, error } = await db().rpc("rate_limit_hit", { p_key: key, p_window_seconds: windowSeconds });
    if (error) throw new Error(`rate limit counter: ${error.message}`);
    return Number(data);
  },
};

/**
 * Amount counter for the chat assistant's daily model budget (lib/server/chat-budget.ts): the
 * `spend_add` function in supabase/schema.sql adds an amount (micro-dollars, negative to give back)
 * to the current window for a key in one statement and returns the new total. Errors are thrown, so
 * the budget fails closed in production.
 */
export const dbSpendStore: SpendStore = {
  async add(key, amount, windowSeconds) {
    const { data, error } = await db().rpc("spend_add", { p_key: key, p_window_seconds: windowSeconds, p_amount: Math.trunc(amount) });
    if (error) throw new Error(`spend counter: ${error.message}`);
    const total = Number(data);
    if (!Number.isFinite(total)) throw new Error("spend counter: bad reply");
    return total;
  },
};
