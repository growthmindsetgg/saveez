import { z } from "zod";
import { MAX_HISTORY_TURNS, MAX_TURN_CHARS, runChat, type ChatTurn } from "@/lib/chat/agent";
import { readSnapshot } from "@/lib/chat/chain";
import { geoBlocksAction } from "@/lib/chat/intent";
import { chatError, createMessage } from "@/lib/chat/model";
import { loanText, portfolioText, pricesText, weeklyAnswer, type Snapshot } from "@/lib/chat/summary";
import { EXPLANATIONS, READ_TOOL_NAMES } from "@/lib/chat/tools";
import type { Address } from "@/lib/contracts";
import { researchFlags } from "@/lib/research/flags";
import { supabaseStore } from "@/lib/research/engine/store";
import { configured, db, json, needSignIn, notConfigured, sessionSecret, sessionWallet } from "@/lib/server/backend";
import { BUDGET_MESSAGES, ChatBudgetError, budgetConfig, budgetedCreate, failClosedSpendStore, memorySpendStore, type SpendStore } from "@/lib/server/chat-budget";
import { geoGuard } from "@/lib/server/geo";
import { bucketKey, clientIp, limitWallet } from "@/lib/server/rate-limit";
import { dbRateLimitStore, dbSpendStore } from "@/lib/server/rate-limit-store";

/**
 * POST /api/chat { messages: [{ role, text, untrusted? }] } -> { text, intent?, untrusted, research, tools, wallet }
 *
 * The chat assistant (docs/features/CHAT-AND-GIFTS.md, section 1). Needs the wallet sign-in session
 * and is limited per wallet. The model gets read tools for the signed-in wallet's own data and can
 * return at most one action intent, checked against strict schemas (lib/chat/intent.ts). The intent
 * is only a proposal: the browser rebuilds the calls in code for the connected wallet and the person
 * signs them in their own wallet. Nothing here signs, sends or holds a key.
 *
 * Model spend has a daily ceiling (audit W-03): every model call is reserved against the wallet's,
 * the visitor address's and the whole site's daily budget first (lib/server/chat-budget.ts).
 * CHAT_DAILY_BUDGET_USD (default 20), CHAT_WALLET_DAILY_BUDGET_USD (default 1) and
 * CHAT_IP_DAILY_BUDGET_USD (default 5) set them. In production the ceiling fails closed.
 *
 * Jurisdiction (lib/server/geo.ts): Robinhood stock tokens may not be offered in some countries.
 * Choice: read-only Q&A (balances, prices, how things work, research) keeps working for everyone, and
 * only a turn that would PREPARE a transaction (one that returns an intent for a card) is refused with
 * the standard 451 response when the visitor's country is blocked. Exits are never refused (geo.ts:
 * "it never blocks exits"): withdraw, repay, unlock, stop earning, cancel plan, sell, limit sell and
 * cancel order cards still come back (lib/chat/intent.ts EXIT_ACTIONS; selling is an exit). Which turns prepare a transaction is only known after the model
 * answers, so the country is read before the turn (headers only) and applied after it. In production
 * this fails closed like every transaction route (audit D-W-01): an unknown country (Tor, pseudo
 * codes) gets the 451 unless GEO_ALLOW_UNKNOWN=1, and a deployment off Vercel without
 * GEO_COUNTRY_HEADER and TRUSTED_IP_HEADER gets a 503 configuration error, again only for card turns.
 * Limits: this covers the model's cards only. Slash commands such as /buy build their card in the
 * browser without calling this route; they rely on the site-wide country notice and the
 * self-attestation on /start, not on this check. It is an IP check, see geo.ts for what that misses.
 */
export const maxDuration = 60;

/** Largest request body read, in bytes: 16 turns of 2,000 characters plus JSON overhead. */
const MAX_BODY_BYTES = 48_000;

// Longer conversations are refused, not trimmed: the browser only ever sends the last 16 turns.
const body = z.strictObject({
  messages: z
    .array(z.strictObject({ role: z.enum(["user", "assistant"]), text: z.string().max(MAX_TURN_CHARS), untrusted: z.boolean().optional() }))
    .min(1)
    .max(MAX_HISTORY_TURNS),
});

/** In-memory fallback for development only (one per server instance). */
let devSpend: SpendStore | undefined;

export async function POST(request: Request) {
  if (!configured()) return notConfigured();
  const wallet = await sessionWallet(request);
  if (!wallet) return needSignIn();
  if (!process.env.ANTHROPIC_API_KEY) return json({ error: "The assistant is not switched on for this site yet." }, 503);
  // 451 for a blocked or unknown country (503 when the site is not set up), applied below only to a
  // turn that prepares a non-exit transaction.
  const geoBlocked = geoGuard(request);

  const secret = sessionSecret();
  const limited = await limitWallet({
    wallet,
    secret,
    store: dbRateLimitStore,
    now: new Date(),
    onError: (e) => console.error("chat rate limit unavailable:", e instanceof Error ? e.message : e),
  });
  if (limited.limited) return json({ error: "That is a lot of messages. Wait a moment and try again." }, 429, { "Retry-After": String(limited.retryAfter) });

  const raw = await request.text().catch(() => "");
  if (raw.length > MAX_BODY_BYTES) return json({ error: "That conversation is too long. Clear the chat and try again." }, 413);
  let data: unknown = null;
  try {
    data = JSON.parse(raw);
  } catch {
    /* refused below */
  }
  const parsed = body.safeParse(data);
  if (!parsed.success) return json({ error: "That message could not be read. Clear the chat and try again." }, 400);
  const history: ChatTurn[] = parsed.data.messages;

  // Daily model budget: keyed hashes only, never the wallet or address in the clear.
  const production = process.env.NODE_ENV === "production";
  devSpend ??= memorySpendStore();
  const spend = failClosedSpendStore(dbSpendStore, {
    production,
    fallback: devSpend,
    onError: (e) => console.error("chat budget counter unavailable:", e instanceof Error ? e.message : e),
  });
  const keys = {
    wallet: `spend:${bucketKey({ name: "w", limit: 0, windowSeconds: 86_400 }, wallet.toLowerCase(), secret)}`,
    address: `spend:${bucketKey({ name: "a", limit: 0, windowSeconds: 86_400 }, clientIp(request.headers, { VERCEL: process.env.VERCEL }), secret)}`,
    site: "spend:site",
  };
  const create = budgetedCreate(createMessage, {
    store: spend,
    keys,
    config: budgetConfig(process.env),
    onError: (e) => console.error("chat budget settle failed:", e instanceof Error ? e.message : e),
  });

  let snap: Snapshot | null = null;
  try {
    snap = await readSnapshot(wallet as Address);
  } catch (e) {
    console.error("chat chain read failed:", e instanceof Error ? e.message.slice(0, 120) : e);
  }
  const noChain = "Could not read the chain right now. Say so.";

  try {
    const result = await runChat({
      history,
      portfolio: snap ? portfolioText(snap) : undefined,
      create,
      read: {
        portfolio: async () => (snap ? portfolioText(snap) : noChain),
        loan: async (asset) => (snap ? loanText(snap, asset) : noChain),
        prices: async (assets) => (snap ? pricesText(snap, assets) : noChain),
        weekly: async (asset) => {
          if (researchFlags().paywallEnabled) return { text: "The weekly report is behind the research paywall. Point the person to the Research page.", notes: [] };
          // Approved reports only: never a draft, never the sample.
          const found = await supabaseStore(db()).latestWeekly(true);
          return weeklyAnswer(found?.approved ? found.report : null, asset);
        },
        explain: (topic) => EXPLANATIONS[topic],
      },
    });
    // Log: tool calls and the intent only. No wallet, no message text, no keys.
    console.info("chat turn", JSON.stringify({ tools: result.log, intent: result.intent ?? null, untrusted: result.untrusted }));
    if (geoBlocked && result.intent && geoBlocksAction(result.intent.action)) return geoBlocked;
    // Names of the read tools that ran (fixed list only), so the dock can pick follow-up chips in code.
    const tools = [...new Set(result.log.filter((l) => l.ok && (READ_TOOL_NAMES as readonly string[]).includes(l.tool)).map((l) => l.tool))];
    return json({ text: result.text, intent: result.intent ?? null, untrusted: result.untrusted, research: result.research, tools, wallet });
  } catch (e) {
    if (e instanceof ChatBudgetError) {
      console.warn("chat budget reached:", e.scope);
      return json({ error: BUDGET_MESSAGES[e.scope], budget: e.scope }, e.scope === "unavailable" ? 503 : 429);
    }
    const { status, message } = chatError(e);
    console.error("chat model call failed:", status, e instanceof Error ? e.name : "error");
    return json({ error: message }, status);
  }
}
