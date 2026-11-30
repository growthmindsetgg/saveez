import { AggregatorError, getStockAggregate, listMarkets, searchMarkets } from "@/lib/server/aggregator";
import { configured } from "@/lib/server/backend";
import { dbRateLimitStore } from "@/lib/server/rate-limit-store";
import { viemChainReader } from "./chain.ts";
import { AGENT_RULES, limitAgent } from "./limit.ts";
import type { Rule } from "../rate-limit.ts";
import { MarketDataUnavailable, MarketQueryError, type MarketsProvider } from "./markets.ts";
import type { AgentDeps, Limiter } from "./tools.ts";

/**
 * Production wiring for the agent routes: the real chain reader, the Robinhood Chain market aggregator and
 * the shared rate-limit counter. Kept out of the unit-tested modules (they take these as arguments).
 */

const wrap =
  <A extends unknown[], T>(fn: (...a: A) => Promise<T>) =>
  async (...a: A): Promise<T> => {
    try {
      return await fn(...a);
    } catch (e) {
      // The aggregator's own refusals (bad or unknown ticker) are written for people: pass them on.
      if (e instanceof AggregatorError && e.status < 500) throw new MarketQueryError(e.message);
      // Never pass the provider's error text on (it can contain an RPC address with a key).
      console.error("agent market data failed:", e instanceof Error ? e.name : "error");
      throw new MarketDataUnavailable();
    }
  };

const aggregatorMarkets: MarketsProvider = {
  list: wrap(() => listMarkets()),
  search: wrap((q: string) => searchMarkets(q)),
  aggregate: wrap((ticker: string, sizes?: number[]) => getStockAggregate(ticker, sizes)),
};

let deps: AgentDeps | undefined;
export function agentDeps(): AgentDeps {
  deps ??= { chain: viemChainReader(), markets: aggregatorMarkets };
  return deps;
}

/**
 * Rate limit one agent request. `underApi`: proxy.ts already limits /api routes when the account
 * database is configured, so those are only limited here when it is not (no double counting).
 * prepare_* is never skipped (pass underApi false): its 20 a minute is stricter than the proxy's
 * generic write limit and must be the same bucket on REST, MCP and A2A (audit A-04).
 */
export async function agentLimit(request: Request, rule: Rule, underApi: boolean) {
  const shared = configured();
  if (underApi && shared) return { limited: false as const };
  return limitAgent({ rule, headers: request.headers, store: shared ? dbRateLimitStore : undefined });
}

/**
 * The per-message limiter handed to the MCP and A2A handlers: "message" counts one JSON-RPC message
 * against the MCP/A2A rule, "prepare" one prepare_* call against the shared prepare rule. Returns
 * the seconds to wait when limited, else null.
 */
export function requestLimiter(request: Request): Limiter {
  return async (kind) => {
    const d = await agentLimit(request, kind === "prepare" ? AGENT_RULES.prepare : AGENT_RULES.rpc, false);
    return d.limited ? d.retryAfter : null;
  };
}
