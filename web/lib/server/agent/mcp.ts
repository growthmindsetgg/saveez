import { BRAND } from "../../brand.ts";
import { logAgentPrepare } from "../points/prepares.ts";
import { CASH_SYMBOL, NETWORK_INFO, SERVICE_VERSION, TESTNET_NOTE, launchStatus } from "./env.ts";
import { ATTESTATION_RULE, JURISDICTION_RULE } from "./jurisdiction.ts";
import { tooManyMessage } from "./http.ts";
import { MAX_BATCH } from "./limit.ts";
import { trackAgentToolCall } from "../analytics/record.ts";
import { THIRD_PARTY_NOTE, TOOL_META, TOOL_NAMES, inputJsonSchema, isPrepareTool, runTool, unknownToolError, type AgentDeps, type RunOptions, type ToolName } from "./tools.ts";

/**
 * A small, hand-rolled MCP server (streamable HTTP transport, JSON responses, stateless).
 * Methods: initialize, notifications/*, ping, tools/list, tools/call. No resources, no prompts,
 * no sampling, no sessions. Tool failures come back as results with isError: true; protocol
 * problems as JSON-RPC errors.
 *
 * Rate limits are counted per message, not per HTTP request (audit A-04): every message in a batch
 * counts against the MCP limit, every prepare_* call also against the shared prepare_* limit, and a
 * batch holds at most MAX_BATCH messages. A limited message gets its own -32029 error. One bad
 * message never fails the rest of a batch.
 */

export const MCP_PROTOCOL_VERSION = "2025-06-18";
export const MCP_SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export const RPC = { PARSE: -32700, INVALID_REQUEST: -32600, METHOD_NOT_FOUND: -32601, INVALID_PARAMS: -32602, INTERNAL: -32603, RATE_LIMITED: -32029 } as const;

type Id = string | number | null;
export type RpcResponse = { jsonrpc: "2.0"; id: Id; result?: unknown; error?: { code: number; message: string; data?: unknown } };

export const rpcError = (id: Id, code: number, message: string, data?: unknown): RpcResponse => ({ jsonrpc: "2.0", id, error: { code, message, ...(data === undefined ? {} : { data }) } });
const rpcResult = (id: Id, result: unknown): RpcResponse => ({ jsonrpc: "2.0", id, result });

const READ_TOOLS = TOOL_NAMES.filter((n) => TOOL_META[n].readOnly);
const PREPARE_TOOLS = TOOL_NAMES.filter((n) => !TOOL_META[n].readOnly);

/** The MCP `instructions`. `deployed` defaults to the live deployment state (tests pass both). */
export function mcpInstructions(deployed?: boolean): string {
  return [
    `${BRAND.name}: recurring and one-time buys of Robinhood stock and ETF tokens on ${NETWORK_INFO.name} (chain id ${NETWORK_INFO.chainId}), paid in ${CASH_SYMBOL}, into a vault only the person controls.`,
    ...(TESTNET_NOTE ? [TESTNET_NOTE] : []),
    launchStatus(deployed),
    `Read tools: ${READ_TOOLS.join(", ")}. Prepare tools: ${PREPARE_TOOLS.join(", ")}: they return UNSIGNED transactions only; ${BRAND.name} never signs, holds keys or broadcasts.`,
    "Typical flow: list_assets (valid tickers and limits) or get_quote { ticker, usdg } -> confirm the person may buy -> prepare_buy / prepare_sip_plan / prepare_deposit with the person's wallet -> show `summary`, `fees`, `risks` and every step -> the person signs `steps` in order (or `walletSendCalls` in one EIP-5792 request) -> get_portfolio to confirm.",
    "Selling: prepare_sell { wallet, ticker, amount | percent } sells now (minimum checked on chain; selling pauses while the market is closed), prepare_limit_sell { wallet, ticker, amount | percent, limitPrice, expiresInDays? } places an all-or-nothing limit order, get_orders { wallet } lists open orders and why they have not filled, prepare_cancel_order { wallet, orderIds | all } cancels them. The cash only ever goes to the wallet or its own vault. Selling is an exit: selling, limit orders and cancelling are never refused for the country or the attestation (no attested flag needed).",
    "Loans: prepare_borrow { wallet, ticker?, usdg, risk?, lockFreeStock? } borrows to the wallet itself (left without ticker it splits one amount across every locked stock; each stock is its own isolated loan), prepare_lock { wallet, locks } locks free vault stock, prepare_rebalance { wallet, usdg? } moves part of the weakest loan to the others, prepare_repay { wallet, ticker?, usdg | all } repays (an exit: never refused). Borrow, lock and rebalance follow the buy rules (attested: true).",
    `Who may buy: ${JURISDICTION_RULE} ${ATTESTATION_RULE}`,
    'XP, levels, streaks and badges: explain { "topic": "xp" } returns the rules (also as data in `xp`), get_progress { wallet } works them out for one wallet from public on-chain data. XP only ever comes from on-chain actions.',
    `Inputs are forgiving: tickers in any case ("aapl", "$AAPL", "Apple"), amounts in usdg as 25, "25" or "$25" (the old field name usdc still works). Crypto is not offered. Every reinterpretation is listed in \`interpreted\`. Errors list what is accepted and a corrected \`example\` call.`,
    "Never ask for a private key or seed phrase. Never edit a prepared step; prepare again instead.",
    THIRD_PARTY_NOTE,
  ].join(" ");
}

export const INSTRUCTIONS = mcpInstructions();

export function toolList() {
  return TOOL_NAMES.map((name: ToolName) => {
    const m = TOOL_META[name];
    const ro = m.readOnly;
    return {
      name,
      title: m.title,
      description: m.description,
      inputSchema: inputJsonSchema(name),
      annotations: { title: m.title, readOnlyHint: ro, destructiveHint: false, idempotentHint: true, openWorldHint: name !== "explain" },
    };
  });
}

const validId = (id: unknown): id is string | number => (typeof id === "string" && id.length <= 200) || (typeof id === "number" && Number.isFinite(id));

const rateLimited = (id: Id, retryAfter: number) => rpcError(id, RPC.RATE_LIMITED, tooManyMessage(retryAfter), { retryAfterSeconds: retryAfter });

/** One JSON-RPC message. Returns null for a notification (no response is sent). */
export async function handleRpc(msg: unknown, deps: AgentDeps, opts: RunOptions = {}): Promise<RpcResponse | null> {
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) return rpcError(null, RPC.INVALID_REQUEST, "Invalid Request");
  const m = msg as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
  if (m.jsonrpc !== "2.0" || typeof m.method !== "string") return rpcError(validId(m.id) ? m.id : null, RPC.INVALID_REQUEST, "Invalid Request");
  const isNotification = !("id" in m);
  if (isNotification) return null; // notifications/initialized, notifications/cancelled, ...: nothing to answer
  if (!validId(m.id)) return rpcError(null, RPC.INVALID_REQUEST, "Invalid Request: id must be a string or number");
  const id = m.id;
  const params = (m.params && typeof m.params === "object" ? m.params : {}) as Record<string, unknown>;

  switch (m.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return rpcResult(id, {
        protocolVersion: MCP_SUPPORTED_VERSIONS.includes(asked) ? asked : MCP_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: BRAND.name, title: `${BRAND.name}: ${BRAND.tagline}`, version: SERVICE_VERSION },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return rpcResult(id, {});
    case "tools/list":
      return rpcResult(id, { tools: toolList() });
    case "tools/call": {
      const name = params.name;
      if (typeof name !== "string" || !(TOOL_NAMES as string[]).includes(name)) {
        const e = unknownToolError(name);
        return rpcError(id, RPC.INVALID_PARAMS, e.error, e);
      }
      const args = params.arguments ?? {};
      if (typeof args !== "object" || Array.isArray(args) || args === null) {
        return rpcError(id, RPC.INVALID_PARAMS, `params.arguments must be a JSON object, for example ${JSON.stringify({ name, arguments: TOOL_META[name as ToolName].example })}`);
      }
      if (isPrepareTool(name) && opts.limit) {
        const wait = await opts.limit("prepare");
        if (wait !== null) return rateLimited(id, wait);
      }
      try {
        const result = await runTool(name, args, deps, opts);
        void trackAgentToolCall(name, "mcp");
        logAgentPrepare(result, { surface: "mcp", tool: name });
        return rpcResult(id, {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          structuredContent: result,
          isError: !result.ok,
        });
      } catch {
        return rpcResult(id, { content: [{ type: "text", text: JSON.stringify({ ok: false, network: NETWORK_INFO, error: "The tool failed. Try again." }) }], isError: true });
      }
    }
    case "resources/list":
      return rpcResult(id, { resources: [] });
    case "prompts/list":
      return rpcResult(id, { prompts: [] });
    default:
      return rpcError(id, RPC.METHOD_NOT_FOUND, "Method not found. Supported: initialize, ping, tools/list, tools/call (and empty resources/list, prompts/list).");
  }
}

export type McpHttpResult = { status: number; body?: unknown; retryAfter?: number };

/**
 * One message of a POST /mcp body: counted against the MCP message limit first, then handled. Never
 * throws, so one bad message cannot take the rest of a batch down with it.
 */
async function handleOne(msg: unknown, deps: AgentDeps, opts: RunOptions): Promise<{ res: RpcResponse | null; retryAfter?: number }> {
  const rawId = msg && typeof msg === "object" && !Array.isArray(msg) ? (msg as { id?: unknown }).id : undefined;
  const id = validId(rawId) ? rawId : null;
  try {
    if (opts.limit) {
      const wait = await opts.limit("message");
      if (wait !== null) return { res: rateLimited(id, wait), retryAfter: wait };
    }
    const res = await handleRpc(msg, deps, opts);
    // A prepare_* call over the prepare limit is refused inside handleRpc: report its wait too.
    if (res?.error?.code === RPC.RATE_LIMITED) {
      const wait = (res.error.data as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds;
      return { res, retryAfter: typeof wait === "number" ? wait : 60 };
    }
    return { res };
  } catch {
    return { res: rpcError(id, RPC.INTERNAL, "Internal error while handling this message. Try again.") };
  }
}

/** The body of one POST /mcp: a single message or (older clients) a batch of at most MAX_BATCH. */
export async function handleMcpBody(text: string, deps: AgentDeps, opts: RunOptions = {}): Promise<McpHttpResult> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { status: 400, body: rpcError(null, RPC.PARSE, "Parse error") };
  }
  if (Array.isArray(parsed)) {
    if (parsed.length === 0 || parsed.length > MAX_BATCH) {
      return { status: 400, body: rpcError(null, RPC.INVALID_REQUEST, `Invalid Request: a batch must have 1 to ${MAX_BATCH} messages (each one counts against the rate limit)`) };
    }
    const results = await Promise.all(parsed.map((p) => handleOne(p, deps, opts)));
    const out = results.map((r) => r.res).filter((r): r is RpcResponse => r !== null);
    const waits = results.map((r) => r.retryAfter).filter((w): w is number => w !== undefined);
    // Every message refused by the limiter: answer 429 so clients back off.
    if (waits.length === parsed.length) return { status: 429, body: out, retryAfter: Math.max(...waits) };
    return out.length ? { status: 200, body: out } : { status: 202 };
  }
  const one = await handleOne(parsed, deps, opts);
  if (one.retryAfter !== undefined) return { status: 429, body: one.res, retryAfter: one.retryAfter };
  return one.res ? { status: 200, body: one.res } : { status: 202 };
}
