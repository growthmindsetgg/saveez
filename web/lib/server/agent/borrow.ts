import type { Asset } from "../../contracts.ts";
import type { Norm } from "./normalize.ts";
import { resolveAsset, normalizeCash } from "./normalize.ts";
import { normalizePercent, normalizeShares } from "./sell.ts";

/**
 * The agent's loan tools (docs/BORROW-BASKET.md): prepare_borrow, prepare_repay, prepare_lock and
 * prepare_rebalance. Each builds the chat assistant's own intent and goes through the SAME builder
 * (lib/chat/buildCalls.ts, which uses lib/borrow-legs.ts like the Borrow page) and prepare() in
 * prepare.ts: unsigned transactions only, no keys, no signing, no broadcasting. No input takes a receiver
 * address: borrowed USDG goes only to the wallet itself, collateral stays in its own vault.
 *
 * Gating: prepare_repay is an exit (EXIT_TOOLS): never refused for the country check or the
 * attestation, even while a price is paused. prepare_borrow, prepare_lock and prepare_rebalance add
 * exposure or contain a borrow, so they follow prepare_buy's convention: refused for blocked countries,
 * built but marked not confirmed without `attested: true`, nothing prepared with `attested: false`.
 * Free stock is locked only when the request says so (`lockFreeStock: true`), never by itself.
 */

export const LOAN_TOOLS = ["prepare_borrow", "prepare_repay", "prepare_lock", "prepare_rebalance"] as const;
export type LoanTool = (typeof LOAN_TOOLS)[number];
export const isLoanTool = (t: string): t is LoanTool => (LOAN_TOOLS as readonly string[]).includes(t);

type Take = <T>(field: string, r: Norm<T>, show?: (v: T) => unknown) => void;
const ALL_WORDS = /^(all|all_collateral|every|every_loan|all loans|everything|basket)$/i;
const RISKS = ["low", "mid", "high"] as const;

/** One lock entry as validated: a SaveEZ asset (or the weakest loan's stock) and tokens or a percent. */
export type LockEntry = { asset?: Asset; weakest?: boolean; ticker: string; amount?: string; percent?: number };

function normalizeRisk(v: unknown): Norm<(typeof RISKS)[number]> {
  if (v === undefined || v === null || v === "") return { ok: true, value: "mid", interpreted: 'not given -> "mid"' };
  const s = String(v).trim().toLowerCase();
  const m = s === "medium" ? "mid" : s;
  if ((RISKS as readonly string[]).includes(m)) return { ok: true, value: m as (typeof RISKS)[number], ...(m !== s ? { interpreted: `${s} -> ${m}` } : {}) };
  return { ok: false, problem: 'must be "low" (up to 30% of the liquidation limit), "mid" (50%) or "high" (65%)' };
}

function normalizeLockEntries(v: unknown): Norm<LockEntry[]> {
  const list = Array.isArray(v) ? v : [];
  if (list.length < 1 || list.length > 5) return { ok: false, problem: 'required: 1 to 5 entries such as [{ "ticker": "NVDA", "percent": 50 }] (ticker "weakest" means the stock behind the weakest loan)' };
  const out: LockEntry[] = [];
  for (const [i, e] of list.entries()) {
    if (!e || typeof e !== "object") return { ok: false, problem: `entry ${i + 1}: an object with ticker and amount or percent` };
    const o = e as Record<string, unknown>;
    const has = (k: string) => o[k] !== undefined && o[k] !== null && o[k] !== "";
    const entry: LockEntry = { ticker: "" };
    if (typeof o.ticker === "string" && o.ticker.trim().toLowerCase() === "weakest") {
      entry.weakest = true;
      entry.ticker = "weakest";
    } else {
      const r = resolveAsset(o.ticker);
      if (!r.ok) return { ok: false, problem: `entry ${i + 1} ticker: ${r.problem}` };
      if (!r.value.asset.borrowable) return { ok: false, problem: `entry ${i + 1} ticker: ${r.value.ticker} is invest only and cannot be locked` };
      entry.asset = r.value.asset;
      entry.ticker = r.value.ticker;
    }
    if (has("amount") && has("percent")) return { ok: false, problem: `entry ${i + 1}: send amount (tokens) or percent, not both` };
    if (has("amount")) {
      const r = normalizeShares(o.amount);
      if (!r.ok) return { ok: false, problem: `entry ${i + 1} amount: ${r.problem}` };
      entry.amount = r.value;
    } else if (has("percent")) {
      const r = normalizePercent(o.percent);
      if (!r.ok) return { ok: false, problem: `entry ${i + 1} percent: ${r.problem}` };
      entry.percent = r.value;
    } else return { ok: false, problem: `entry ${i + 1}: amount (tokens) or percent of the free stock in the vault is required` };
    out.push(entry);
  }
  return { ok: true, value: out };
}

/**
 * Checks the loan tools' own fields (wallet is checked by tools.ts validate; `attested` too). Writes the
 * canonical values into `input` through `take`; problems go to `issues`.
 */
export function validateLoanFields(tool: LoanTool, a: Record<string, unknown>, take: Take, issues: string[], input: Record<string, unknown>, interpreted: string[]): void {
  const given = (k: string) => a[k] !== undefined && a[k] !== null && a[k] !== "";
  if (tool === "prepare_borrow" || tool === "prepare_repay") {
    // One stock, or every loan / all collateral when left out.
    if (!given("ticker") || (typeof a.ticker === "string" && ALL_WORDS.test(a.ticker.trim()))) {
      input.all = true;
      if (!given("ticker")) interpreted.push(`ticker: not given -> ${tool === "prepare_borrow" ? "all collateral (split across every locked stock)" : "every loan"}`);
    } else {
      const r = resolveAsset(a.ticker);
      if (!r.ok) issues.push(`ticker: ${r.problem}`);
      else if (!r.value.asset.borrowable) issues.push(`ticker: ${r.value.ticker} is invest only: it has no lending market`);
      else {
        input.asset = r.value.asset;
        input.ticker = r.value.ticker;
        if (r.interpreted) interpreted.push(`ticker: ${r.interpreted}`);
      }
    }
  }
  if (tool === "prepare_borrow") {
    take("usdg", normalizeCash(a.usdg ?? a.usdc));
    take("risk", normalizeRisk(a.risk));
    if (given("lockFreeStock")) {
      const v = a.lockFreeStock === true || a.lockFreeStock === "true" ? true : a.lockFreeStock === false || a.lockFreeStock === "false" ? false : undefined;
      if (v === undefined) issues.push("lockFreeStock: true or false (true only when the person asked to lock free stock as needed)");
      else input.lockFreeStock = v;
    }
  }
  if (tool === "prepare_repay") {
    const all = a.all === true || a.all === "true";
    if (all && given("usdg")) issues.push("usdg: send usdg or all: true, not both");
    else if (all) input.repayAll = true;
    else if (given("usdg") || given("usdc")) take("usdg", normalizeCash(a.usdg ?? a.usdc, { max: 1_000_000_000 }));
    else issues.push(`usdg: required: the amount to repay, or all: true to repay everything owed`);
  }
  if (tool === "prepare_lock") take("locks", normalizeLockEntries(a.locks));
  if (tool === "prepare_rebalance" && (given("usdg") || given("usdc"))) take("usdg", normalizeCash(a.usdg ?? a.usdc));
}

/** The chat intent (action and params) for one validated loan tool input. */
export function loanIntent(tool: LoanTool, input: Record<string, unknown>): { action: string; params: Record<string, unknown> } {
  const sym = (input.asset as Asset | undefined)?.symbol;
  switch (tool) {
    case "prepare_borrow":
      return {
        action: "borrow",
        params: { asset: input.all ? "all_collateral" : sym, usdc: input.usdg, risk: input.risk ?? "mid", ...(input.lockFreeStock === true ? { lock_free_stock: true } : {}) },
      };
    case "prepare_repay":
      return { action: "repay", params: { asset: input.all ? "every_loan" : sym, usdc: input.repayAll ? "0" : input.usdg, all: input.repayAll === true } };
    case "prepare_lock": {
      const entries = (input.locks as LockEntry[]).map((e) => ({
        asset: e.weakest ? "weakest" : e.asset!.symbol,
        amount: e.amount ?? String(e.percent),
        unit: e.amount ? "tokens" : "percent",
      }));
      const [first, ...more] = entries;
      return { action: "lock", params: { ...first, ...(more.length ? { more } : {}) } };
    }
    case "prepare_rebalance":
      return { action: "rebalance", params: input.usdg ? { usdc: input.usdg } : {} };
  }
}
