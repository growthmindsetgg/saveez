import { randomUUID } from "node:crypto";
import { logAgentPrepare } from "../points/prepares.ts";
import { CASH_SYMBOL, NETWORK_INFO } from "./env.ts";
import { RPC, rpcError, type RpcResponse } from "./mcp.ts";
import { buysFor } from "../../actions.ts";
import { EVERY_DAYS, MAX_CASH, MAX_PLAN_BUYS, WALLET_PLACEHOLDER, longestBuysWithinCap, normalizeCash, normalizeEvery, resolveAsset, type Every } from "./normalize.ts";
import { tooManyMessage } from "./http.ts";
import { trackAgentToolCall } from "../analytics/record.ts";
import { normalizePercent, normalizeShares } from "./sell.ts";
import { TOOL_META, TOOL_NAMES, isExitTool, isPrepareTool, restrictedError, runTool, unknownToolError, type AgentDeps, type RunOptions, type ToolName, type ToolResult } from "./tools.ts";

/**
 * A minimal A2A server (JSON-RPC binding). Answers market questions from text, and runs one of the
 * agent tools when sent a data part {"tool": name, "arguments": {...}}: prepare_* then return
 * UNSIGNED transactions, exactly as over MCP. Stateless: every reply is a Message, no tasks.
 * Accepts the v0.3 method name (message/send) and the v1.0 one (SendMessage).
 *
 * Text that asks to buy, set up a SIP or earn is never turned into transactions directly (free text
 * is too easy to misread for money). Instead the reply carries a pre-filled `suggestedCall` data part
 * built from the text, which the caller checks and sends back. A request from a blocked country gets
 * no suggestedCall (and a prepare_* data part is refused by runTool), only the reason.
 */

const A2A_ERR = { TASK_NOT_FOUND: -32001, UNSUPPORTED: -32004 } as const;

/**
 * A caller's contextId is echoed only when it looks like an id (letters, digits, "-", "_", ".", ":"),
 * so a reply never starts with caller-chosen prose (audit A-11). Anything else gets a fresh UUID.
 */
export function safeContextId(v: unknown): string {
  return typeof v === "string" && /^[A-Za-z0-9._:-]{1,64}$/.test(v) ? v : randomUUID();
}

type Part = { kind?: string; text?: unknown; data?: unknown };

function partsOf(params: Record<string, unknown>): Part[] | null {
  const msg = params.message as { parts?: unknown } | undefined;
  if (!msg || typeof msg !== "object" || !Array.isArray(msg.parts) || msg.parts.length === 0 || msg.parts.length > 10) return null;
  return msg.parts.filter((p): p is Part => !!p && typeof p === "object");
}

/** XP, levels, streaks and badges ("what level am I", "how does XP work"). */
const XP_WORDS = /\bxp\b|experience points|\blevel( up|s)?\b|\bbadges?\b|\bstreaks?\b/i;

const TOPIC_WORDS: [RegExp, string][] = [
  [/\bfees?\b|\bcost/i, "fees"],
  [/\bsip\b|recurring|schedule|every (week|month)/i, "recurring_buys"],
  [/\bvault\b/i, "vault"],
  [/borrow|loan|collateral/i, "borrowing"],
  [/\bearn|interest|yield/i, "earn"],
  [/\bgift/i, "gifts"],
  [/\bsell/i, "selling"],
  [/robinhood chain|which (chain|network)|\bnetwork\b|\busdg\b|testnet|test network|launch|deployed|who can (buy|use)|countr(y|ies)|jurisdiction|us person/i, "network"],
  [XP_WORDS, "xp"],
];

/** SaveEZ tickers that are also everyday English words: in lower case they are read as words. */
const WORD_TICKERS = new Set(["coin", "spy", "meta", "dell", "mu"]);

const STOP = new Set(["I", "A", "SIP", "ETF", "ETFS", "USD", "USDC", "USDG", "AI", "OK", "THE", "AND", "API", "MCP", "BEST", "WHAT", "BUY", "SELL", "LIMIT", "ALL", "MY", "HALF"]);

/** The first SaveEZ asset named in the text: a ticker in any case, or a capitalized name ("Apple"). */
function assetInText(t: string): string | undefined {
  const words = t.match(/(?<![A-Za-z0-9])\$?[A-Za-z][A-Za-z&]{1,12}(?![A-Za-z0-9])/g) ?? [];
  for (const w of words) {
    const bare = w.replace(/^\$/, "");
    if (STOP.has(bare.toUpperCase())) continue;
    const r = resolveAsset(bare);
    // A lower-case word only counts when it is the ticker itself ("aapl"), not a name ("strategy"), and
    // not when that ticker is also an everyday word ("coin", "spy", "meta"): those need "$" or capitals.
    const lowerOk = r.ok && r.value.ticker.toLowerCase() === bare.toLowerCase() && !WORD_TICKERS.has(bare.toLowerCase());
    if (r.ok && (/^[A-Z$]/.test(w) || lowerOk)) return r.value.ticker;
  }
  return undefined;
}

/** Picks a read tool for a free-text question. */
export function routeText(text: string): { tool: string; args: Record<string, unknown> } {
  const t = text.slice(0, 500);
  // "What level is 0xabc...?": that wallet's XP, level, streak and badges.
  const wallet = t.match(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/)?.[0];
  if (wallet && XP_WORDS.test(t)) return { tool: "get_progress", args: { wallet } };
  const asset = assetInText(t);
  if (asset) return { tool: "get_quote", args: { ticker: asset } };
  if (/what can i (buy|invest)|which (assets|stocks)|list (assets|stocks)|what (assets|stocks)/i.test(t)) return { tool: "list_assets", args: {} };
  for (const [re, topic] of TOPIC_WORDS) if (re.test(t)) return { tool: "explain", args: { topic } };
  const words = t.match(/(?<![A-Za-z0-9])\$?[A-Za-z]{2,6}(?![A-Za-z0-9])/g) ?? [];
  const upper = words.map((w) => w.replace(/^\$/, "")).find((w) => w === w.toUpperCase() && !STOP.has(w));
  if (upper) return { tool: "get_stock_aggregate", args: { ticker: upper } };
  return { tool: "list_assets", args: {} };
}

/**
 * A prepare_* call pre-filled from text such as "set up a $25 weekly SIP into Apple for 0xabc...".
 * Null when the text does not ask to buy, plan or earn. Values the text does not give are left out
 * and listed in `missing` (the wallet gets an obvious placeholder).
 */
export function suggestFromText(text: string): { tool: ToolName; arguments: Record<string, unknown>; missing: string[] } | null {
  const t = text.slice(0, 500);
  const sell = sellFromText(t);
  if (sell) return sell;
  const wantsEarn = /\bearn|interest|yield|put .* to work|deposit/i.test(t);
  const wantsPlan = /\bsip\b|recurring|every|weekly|bi-?weekly|fortnight|schedule|each week/i.test(t);
  const wantsBuy = /\bbuy\b|\binvest\b|purchase/i.test(t);
  if (!wantsEarn && !wantsPlan && !wantsBuy) return null;
  const wallet = t.match(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/)?.[0];
  // A number next to a comma or more digits ("$1,000") is never cut short: it is left for the caller.
  const amountMatch = t.match(/\$\s?(\d+(?:\.\d{1,6})?)(?![\d,]|\.\d)|(?<![\d,.])(\d+(?:\.\d{1,6})?)(?![\d,]|\.\d)\s?(?:usdg|usdc|usd|dollars?)\b/i);
  const amount = amountMatch ? normalizeCash(amountMatch[1] ?? amountMatch[2]) : undefined;
  const ticker = assetInText(t);
  const missing: string[] = [];
  const args: Record<string, unknown> = { wallet: wallet ?? WALLET_PLACEHOLDER };
  if (!wallet) missing.push("wallet");
  let tool: ToolName;
  if (wantsEarn && !ticker) tool = "prepare_deposit";
  else if (wantsPlan) tool = "prepare_sip_plan";
  else tool = "prepare_buy";
  // Values the text did not give are left out (and listed in `missing`), never filled with a guess.
  if (tool !== "prepare_deposit") {
    if (ticker) args.ticker = ticker;
    else missing.push("ticker");
  }
  if (amount?.ok) args.usdg = amount.value;
  else missing.push("usdg");
  if (tool === "prepare_sip_plan") {
    const every = /every\s*(2|two)\s*weeks|bi-?weekly|fortnight/i.test(t) ? "every_2_weeks" : /every\s*(4|four)\s*weeks/i.test(t) ? "every_4_weeks" : /weekly|every week|each week/i.test(t) ? "weekly" : undefined;
    if (every && normalizeEvery(every).ok) args.every = every;
    else missing.push("every");
    // A number of buys ("12 buys", "12 times"), or weeks turned into buys when the rhythm is known.
    const buys = Number(t.match(/\b(\d{1,3})\s*(buys?|times)\b/i)?.[1] ?? NaN);
    // "every 2 weeks" is the rhythm, not a length: only a length such as "for 12 weeks" counts.
    const weeks = Number(t.replace(/every\s*(\d{1,3}|two|four)\s*weeks?/gi, " ").match(/\b(\d{1,3})\s*weeks?\b/i)?.[1] ?? NaN);
    const n = Number.isInteger(buys) ? buys : Number.isInteger(weeks) && every ? buysFor(weeks, EVERY_DAYS[every as Every]) : NaN;
    if (Number.isInteger(n) && n >= 1 && n <= MAX_PLAN_BUYS) args.buys = n;
    else missing.push("buys");
  }
  return { tool, arguments: args, missing };
}

/** The selling tools a text can ask for. */
const SELL_SUGGESTIONS: readonly string[] = ["prepare_sell", "prepare_limit_sell", "prepare_cancel_order"];

/**
 * prepare_sell, prepare_limit_sell or prepare_cancel_order pre-filled from text such as "sell 2 NVDA",
 * "sell half my Apple", "limit sell AAPL at 400" or "cancel my orders". Null when the text does not
 * ask to sell or cancel orders. Nothing is guessed: values the text does not give are listed in `missing`.
 */
export function sellFromText(t: string): { tool: ToolName; arguments: Record<string, unknown>; missing: string[] } | null {
  const wallet = t.match(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/)?.[0];
  const missing: string[] = [];
  const args: Record<string, unknown> = { wallet: wallet ?? WALLET_PLACEHOLDER };
  if (!wallet) missing.push("wallet");
  if (/\bcancel\b[^.]*\borders?\b/i.test(t)) {
    const ids = [...t.replace(/0x[0-9a-fA-F]+/g, " ").matchAll(/#\s?(\d{1,12})\b/g)].map((m) => m[1]);
    if (ids.length) args.orderIds = ids;
    else args.all = true;
    return { tool: "prepare_cancel_order", arguments: args, missing };
  }
  if (!/\bsell\b/i.test(t)) return null;
  const rest = t.replace(/0x[0-9a-fA-F]{40}/g, " ");
  const limitMatch = rest.match(/\b(?:at|reaches|hits|gets to|above)\s+\$?\s?(\d+(?:\.\d{1,6})?)(?![\d,]|\.\d)/i);
  const isLimit = /\blimit\b/i.test(rest) || !!limitMatch;
  const tool: ToolName = isLimit ? "prepare_limit_sell" : "prepare_sell";
  const ticker = assetInText(rest);
  if (ticker) args.ticker = ticker;
  else missing.push("ticker");
  const noPrice = limitMatch ? rest.replace(limitMatch[0], " ") : rest;
  const pct = noPrice.match(/(\d{1,3}(?:\.\d{1,2})?)\s?%/);
  if (pct && normalizePercent(pct[1]).ok) args.percent = Number(pct[1]);
  else if (/\b(all|everything)\b/i.test(noPrice)) args.percent = 100;
  else if (/\bhalf\b/i.test(noPrice)) args.percent = 50;
  else {
    const n = noPrice.match(/(?<![\d.$])(\d+(?:\.\d{1,18})?)(?![\d,%]|\.\d)/)?.[1];
    if (n && normalizeShares(n).ok) args.amount = n;
    else missing.push("amount");
  }
  if (isLimit) {
    if (limitMatch) args.limitPrice = limitMatch[1];
    else missing.push("limitPrice");
  }
  return { tool, arguments: args, missing };
}

/** One plain-language line for a tool result. */
export function describe(tool: string, r: ToolResult): string {
  const net = `${NETWORK_INFO.name} (chain id ${NETWORK_INFO.chainId})`;
  if (!r.ok) return `${r.error}${r.example ? ` Corrected call: ${JSON.stringify(r.example)}.` : ""} Network: ${net}.`;
  const d = r as Record<string, unknown>;
  switch (tool) {
    case "explain":
      return String(d.text);
    case "list_assets":
    case "search_markets": {
      const assets = ((d.assets ?? d.saveezAssets) as { ticker: string; name: string }[]) ?? [];
      return `SaveEZ can buy ${assets.length} assets on ${net}: ${assets.map((a) => `${a.ticker} (${a.name})`).join(", ")}. Ask for a ticker to get a quote.`;
    }
    case "get_quote":
      return String(d.answer);
    case "get_stock_aggregate":
      return `${String((d.summary as { answer?: string } | undefined)?.answer ?? `Market view for ${String(d.ticker)} attached as data.`)} ${d.saveez ? "SaveEZ can buy it." : "SaveEZ does not buy this one (compare only)."}`;
    case "get_portfolio":
      return String(d.summary ?? `Portfolio of ${String(d.wallet)} on ${net} attached as data.`);
    case "get_progress":
      return `${String(d.summary ?? `XP and badges of ${String(d.wallet)} on ${net} attached as data.`)} How XP works: ${String(d.rulesUrl ?? 'explain { "topic": "xp" }')}.`;
    default:
      return `${String(d.summary ?? "Prepared.")} ${d.steps ? `${(d.steps as unknown[]).length} unsigned step(s) attached. The wallet owner must review and sign each one, in order, in their own wallet.` : ""}`.trim();
  }
}

export async function handleA2a(msg: unknown, deps: AgentDeps, opts: RunOptions = {}): Promise<RpcResponse> {
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) return rpcError(null, RPC.INVALID_REQUEST, "Invalid Request");
  const m = msg as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
  const id = typeof m.id === "string" || typeof m.id === "number" ? m.id : null;
  if (m.jsonrpc !== "2.0" || typeof m.method !== "string" || id === null) return rpcError(id, RPC.INVALID_REQUEST, "Invalid Request: send JSON-RPC 2.0 with an id and method message/send (or SendMessage).");
  const params = (m.params && typeof m.params === "object" ? m.params : {}) as Record<string, unknown>;

  const v1 = m.method === "SendMessage";
  if (m.method === "message/send" || v1) {
    const parts = partsOf(params);
    if (!parts) return rpcError(id, RPC.INVALID_PARAMS, 'params.message.parts must be a non-empty array (at most 10 parts), for example [{"kind":"text","text":"price of AAPL"}] or [{"kind":"data","data":{"tool":"get_quote","arguments":{"ticker":"AAPL"}}}]');
    const data = parts.map((p) => p.data).find((d) => d && typeof d === "object" && typeof (d as { tool?: unknown }).tool === "string") as { tool: string; arguments?: unknown } | undefined;
    const text = parts
      .map((p) => (typeof p.text === "string" ? p.text : ""))
      .join(" ")
      .trim();
    let tool: string;
    let args: unknown;
    let suggestion: ReturnType<typeof suggestFromText> = null;
    if (data) {
      if (!(TOOL_NAMES as string[]).includes(data.tool)) {
        const e = unknownToolError(data.tool);
        return rpcError(id, RPC.INVALID_PARAMS, e.error, e);
      }
      tool = data.tool;
      args = data.arguments ?? {};
    } else if (text) {
      suggestion = suggestFromText(text);
      // Too vague to pre-fill ("what can I buy?"): answer as a question instead.
      if (suggestion && suggestion.missing.filter((f) => f !== "buys" && f !== "every").length >= 3) suggestion = null;
      const named = suggestion && !suggestion.missing.includes("ticker") ? suggestion.arguments.ticker : undefined;
      const selling = !!suggestion && SELL_SUGGESTIONS.includes(suggestion.tool);
      if (suggestion?.tool === "prepare_cancel_order") ({ tool, args } = suggestion.missing.includes("wallet") ? { tool: "explain", args: { topic: "selling" } } : { tool: "get_orders", args: { wallet: suggestion.arguments.wallet } });
      else if (named && suggestion) ({ tool, args } = { tool: "get_quote", args: { ticker: named, ...(selling || suggestion.missing.includes("usdg") ? {} : { usdg: suggestion.arguments.usdg }) } });
      else if (suggestion) ({ tool, args } = { tool: "explain", args: { topic: selling ? "selling" : suggestion.tool === "prepare_deposit" ? "earn" : "recurring_buys" } });
      else ({ tool, args } = routeText(text));
    } else {
      return rpcError(id, RPC.INVALID_PARAMS, "Send a text part with a question, or a data part {tool, arguments}.");
    }
    // prepare_* counts against the same limit as over REST and MCP (A-04).
    if (isPrepareTool(tool) && opts.limit) {
      const wait = await opts.limit("prepare");
      if (wait !== null) return rpcError(id, RPC.RATE_LIMITED, tooManyMessage(wait), { retryAfterSeconds: wait });
    }
    const result = await runTool(tool, args, deps, opts);
    void trackAgentToolCall(tool, "a2a");
    logAgentPrepare(result, { surface: "a2a", tool });
    let reply = describe(tool, result);
    // A blocked country gets the reason instead of a pre-filled transaction call.
    // Selling and cancelling orders are exits: their suggestion stays, whatever the country.
    const blocked = suggestion && opts.geo?.blocked && !isExitTool(suggestion.tool) ? restrictedError(opts.geo) : null;
    if (blocked) {
      reply += ` ${blocked.error}`;
      suggestion = null;
    }
    if (suggestion) {
      const call = { tool: suggestion.tool, arguments: suggestion.arguments };
      const fit = suggestion.missing.includes("buys") ? longestBuysWithinCap(suggestion.arguments.usdg as string | undefined) : null;
      const first = isExitTool(suggestion.tool)
        ? `${suggestion.tool === "prepare_cancel_order" ? "Cancelling" : "Selling"} is an exit and is never blocked, so`
        : "first make sure the person may buy (not a US person, not in a restricted country), then";
      reply += ` To prepare the unsigned transactions, ${first} send this data part${suggestion.missing.length ? ` after filling in ${suggestion.missing.join(", ")}` : ""}: ${JSON.stringify(call)}.${fit ? ` Ask the person how many buys the plan should run (1 to ${MAX_PLAN_BUYS}; it ends by itself after the last one); at this amount at most ${fit} buys fit the ${MAX_CASH} ${CASH_SYMBOL} cap.` : ""} ${TOOL_META[suggestion.tool].title}: nothing is signed or sent.`;
    }
    const contextId = safeContextId((params.message as { contextId?: unknown }).contextId);
    const messageId = randomUUID();
    const payload = { tool, ...result, ...(suggestion ? { suggestedCall: { tool: suggestion.tool, arguments: suggestion.arguments, missing: suggestion.missing } } : {}), ...(blocked ? { restricted: { code: blocked.code, error: blocked.error, jurisdiction: blocked.jurisdiction } } : {}) };
    if (v1) {
      return { jsonrpc: "2.0", id, result: { message: { messageId, contextId, role: "ROLE_AGENT", parts: [{ text: reply }, { data: payload }] } } };
    }
    return { jsonrpc: "2.0", id, result: { kind: "message", messageId, contextId, role: "agent", parts: [{ kind: "text", text: reply }, { kind: "data", data: payload }] } };
  }
  if (m.method === "tasks/get" || m.method === "GetTask" || m.method === "tasks/cancel" || m.method === "CancelTask") {
    return rpcError(id, A2A_ERR.TASK_NOT_FOUND, "Task not found: this agent answers with messages and keeps no tasks.");
  }
  if (m.method === "message/stream" || m.method === "SendStreamingMessage" || m.method.startsWith("tasks/") || m.method.endsWith("PushNotificationConfig")) {
    return rpcError(id, A2A_ERR.UNSUPPORTED, "This operation is not supported (no streaming, no push notifications). Use message/send.");
  }
  return rpcError(id, RPC.METHOD_NOT_FOUND, "Method not found. Supported: message/send (v0.3) and SendMessage (v1.0).");
}
