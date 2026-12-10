import { MAX_BUY_SLIPPAGE_BPS, investCall, oneTimeBuyApproval, type PlanBudget } from "./actions";
import type { Asset } from "./contracts";
import { oneTimeMinOut } from "./pool-fee";
import type { Call } from "./useTx";

/**
 * The SaveEZ pool route for a one-time buy (SipRouter.invest from the asset's fixed Uniswap v3 pool into
 * the person's vault), shared by the Invest page and the Markets buy panel so both build the same
 * transaction. Moved, not rewritten, from app/(app)/invest/page.tsx.
 *
 * Manual buys work at any hour. The estimate comes from the oracle price; the buy itself refuses to
 * fill below `min` (the minimum output is checked in the contract). The review row and the call use
 * this one value, so what the person reads is what is sent. The minimum counts the exchange pool's fee,
 * as PriceGuard does (audit P-02). It is read from the oracle quote, not from PriceGuard.minOut, so a
 * weekend one-time buy still works. No price or no fee read: no minimum, no buy.
 */
export function saveezOnceQuote(amount: bigint, price: bigint | undefined, decimals: number, poolFee: number | undefined) {
  return amount > 0n ? oneTimeMinOut(amount, price, decimals, poolFee, MAX_BUY_SLIPPAGE_BPS) : undefined;
}

/** Why the SaveEZ pool route cannot be sent right now (after the wallet, amount and balance checks), if anything. */
export function saveezOnceProblem(o: { symbol: string; transfersPaused?: boolean; price: bigint | undefined; poolFee: number | undefined; feesFailed: boolean; minOut: bigint }): string | undefined {
  if (o.transfersPaused) return `${o.symbol} is paused by its issuer`;
  if (!o.price) return "Waiting for the price…";
  if (o.poolFee === undefined) return o.feesFailed ? "Could not read the exchange fee. Reload the page." : "Waiting for the exchange fee…";
  if (o.minOut === 0n) return "Enter a larger amount";
  return undefined;
}

/**
 * The calls for a SaveEZ pool buy. Recurring plans spend the same router allowance: the approval covers
 * exactly what the plans still need plus this buy (lib/actions.ts, the same rule as the chat card), so a
 * buy never eats plan budget.
 */
export function saveezOnceCalls(asset: Asset, amount: bigint, minOut: bigint, budgets: readonly PlanBudget[], routerAllowance: bigint, approvalLabel: string): Call[] {
  return [...oneTimeBuyApproval(amount, budgets, routerAllowance, approvalLabel), investCall(asset, amount, minOut)];
}
