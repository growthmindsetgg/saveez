import { erc20Abi } from "viem";
import { factoryAbi, payrollAbi, routerAbi, vaultAbi } from "./abis.ts";
import { ADDR, MAX_UINT, ZERO, type Address, type Asset } from "./contracts.ts";
import type { Leg } from "./basket.ts";
import { assetValue, fmtUsdc } from "./format.ts";
import type { Position } from "./usePortfolio.ts";
import type { Call } from "./useTx.ts";

/**
 * The calls behind Invest, Borrow, Pay and Themes, shared by those pages, the chat assistant
 * (lib/chat/buildCalls.ts) and the agent API (lib/server/agent/prepare.ts), so a buy, plan, borrow or
 * repay prepared anywhere is exactly what the page would send. Pure functions, no hooks, unit tested in
 * actions.test.ts. Allowances are passed in (the caller reads them).
 *
 * The settlement token's label is CASH.symbol (lib/network.ts, re-exported by lib/contracts.ts); the
 * notes below say "cash" so they read the same whatever that token is.
 */

/** A manual buy refuses to fill more than 1% below the oracle price (Invest page and chat). */
export const MAX_BUY_SLIPPAGE_BPS = 100n;
/** Slippage allowed on each recurring buy, in basis points (SipRouter.setPlan). */
export const PLAN_SLIPPAGE_BPS = 100;
/** The ERC-20 "unlimited" amount. The app and chat never ask for it (audit W-01, W-15). */
export const MAX_APPROVAL = 2n ** 256n - 1n;
/** Any allowance above this is treated as unlimited (wallets and tokens may decrement 2^256-1 slightly). */
export const UNLIMITED_THRESHOLD = 2n ** 200n;
export const isUnlimited = (allowance: bigint) => allowance > UNLIMITED_THRESHOLD;

/** Most buys one plan can be set up for (SipRouter.MAX_BUYS). There is no "until I stop" plan. */
export const MAX_PLAN_BUYS = 520;
/** "How many buys?" presets on the Invest page; any whole number from 1 to MAX_PLAN_BUYS also works. */
export const BUY_PRESETS = [4, 12, 26, 52] as const;
/** Smallest buy the SaveEZ keeper runs (audit W-02). Smaller plans would never run on their own. */
export const MIN_PLAN_USDC = 1_000_000n;
/** Most slippage a recurring buy or the payroll emergency buy may allow (SipRouter / Payroll MAX_SLIPPAGE_BPS). */
export const MAX_PLAN_SLIPPAGE_BPS = 1000;

/** How plans end since SipRouter v2 (audit W-01 fixed on chain). Shown on the Invest page and every chat plan card. */
export const PLAN_END_NOTE = "A plan stops by itself after its last buy. You can cancel it any time.";
/** What the wallet approval covers, in plain words. */
export const PLAN_APPROVAL_NOTE = "Your wallet approves exactly what your plans still need: each plan's amount times its buys left, all plans together.";
/** Who may press the button on a due buy (SipRouter.canExecute), in plain words. */
export const KEEPER_NOTE =
  "The SaveEZ keeper runs each buy when it is due. It can only buy what the plan says, into your own vault, and never more than its own fixed price limit below the reference price (1% by default, after the exchange fee), even if your plan allows more. A buy that cannot run within half an interval of its slot is skipped, not caught up. You can switch the keeper off on the Invest page and run buys yourself, or let an executor you approve run them.";

/** True when `n` is a buy count SipRouter accepts: a whole number from 1 to 520. */
export const validBuyCount = (n: number) => Number.isInteger(n) && n >= 1 && n <= MAX_PLAN_BUYS;

/** The least an order may return: the oracle quote less the allowed slippage. */
export const minOutAfterSlippage = (quote: bigint, slippageBps: bigint) => (quote * (10_000n - slippageBps)) / 10_000n;

export const investCall = (asset: Asset, usdc: bigint, minOut: bigint): Call => ({
  label: `Buy ${asset.name} into your vault`,
  address: ADDR.router,
  abi: routerAbi,
  functionName: "invest",
  args: [asset.token, usdc, minOut],
});

/** Set the router's cash allowance to exactly `amount` (also lowers an unlimited one, audit W-01). */
export function approveExactCall(amount: bigint, label: string): Call {
  if (amount < 0n || isUnlimited(amount)) throw new Error("approval amount out of range");
  return { label, address: ADDR.usdc, abi: erc20Abi, functionName: "approve", args: [ADDR.router, amount] };
}

/** Number of buys a plan of `weeks` makes at one buy every `intervalDays` (for callers that still say weeks). */
export const buysFor = (weeks: number, intervalDays: number) => (weeks <= 0 ? 0 : Math.max(1, Math.ceil((weeks * 7) / intervalDays)));

/** When the last of `buys` buys is due, if the first one is due at `firstBuyAt`. */
export const lastBuyDue = (firstBuyAt: number, intervalSeconds: number, buys: number) => firstBuyAt + Math.max(0, buys - 1) * intervalSeconds;

/** One active plan as the approval maths sees it. */
export type PlanBudget = { token: Address; usdcPerBuy: bigint; buysLeft: number };

/** The active plans of a portfolio (usePortfolio, chat and agent positions all fit). */
export const plansOf = (positions: readonly { asset: Asset; recurring?: { usdcPerBuy: bigint; buysLeft: number } }[]): PlanBudget[] =>
  positions
    .filter((p) => p.recurring && p.recurring.usdcPerBuy > 0n)
    .map((p) => ({ token: p.asset.token, usdcPerBuy: p.recurring!.usdcPerBuy, buysLeft: p.recurring!.buysLeft }));

const sameToken = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Cash the given plans can still take: each plan's amount times its buys left (SipRouter planView.usdcStillToSpend), leaving out `except`. */
export function stillToSpend(plans: readonly PlanBudget[], except: readonly Address[] = []): bigint {
  return plans
    .filter((p) => !except.some((t) => sameToken(t, p.token)))
    .reduce((sum, p) => sum + p.usdcPerBuy * BigInt(Math.max(0, p.buysLeft)), 0n);
}

/** A plan to start or replace. */
export type NewPlan = { asset: Asset; usdcPerBuy: bigint; intervalSeconds: number; buys: number; firstBuyAt: number; slippageBps?: number };

export const setPlanCall = (asset: Asset, usdcPerBuy: bigint, intervalSeconds: number, slippageBps: number, firstBuyAt: number, buys: number): Call => {
  if (!validBuyCount(buys)) throw new Error("number of buys must be 1 to 520");
  return {
    label: `Save your ${asset.name} plan (${buys} ${buys === 1 ? "buy" : "buys"})`,
    address: ADDR.router,
    abi: routerAbi,
    functionName: "setPlan",
    args: [asset.token, usdcPerBuy, intervalSeconds, slippageBps, firstBuyAt, buys],
  };
};

export type PlanSetup = {
  calls: Call[];
  /** The allowance after these calls: exactly what every plan still needs. */
  approval: bigint;
  /** Part of `approval` for the other plans that keep running (each amount x buys left). */
  others: bigint;
  /** Part of `approval` for the new plans (each amount x number of buys). */
  total: bigint;
  /** False when the allowance already equals what the plans need (no approval step). */
  approves: boolean;
  /** The allowance before, so a card can say "lowered from unlimited". */
  before: bigint;
};

/**
 * THE recurring-plan builder, shared by the Invest page, the Themes page, the chat card
 * (lib/chat/buildCalls.ts) and the agent API (lib/server/agent/prepare.ts), so all of them send the same
 * transactions. The wallet approval is set to exactly what the plans need: the new plans' amount x
 * buys plus every other active plan's amount x buys left (a plan for the same asset is replaced, so its
 * old budget is dropped). Never unlimited; an unlimited allowance is lowered to that exact amount.
 */
export function planSetupCalls(plans: readonly NewPlan[], existing: readonly PlanBudget[], currentAllowance: bigint, label?: string): PlanSetup {
  if (plans.length === 0) throw new Error("no plan to set up");
  for (const p of plans) {
    if (p.usdcPerBuy <= 0n) throw new Error("amount per buy must be above zero");
    if (!validBuyCount(p.buys)) throw new Error("number of buys must be 1 to 520");
  }
  const others = stillToSpend(
    existing,
    plans.map((p) => p.asset.token),
  );
  const total = plans.reduce((sum, p) => sum + p.usdcPerBuy * BigInt(p.buys), 0n);
  const approval = others + total;
  const approves = currentAllowance !== approval;
  const buys = plans.reduce((n, p) => n + p.buys, 0);
  const defaultLabel = isUnlimited(currentAllowance)
    ? "Lower your unlimited approval to what your plans need"
    : `Approve ${buys} recurring ${buys === 1 ? "buy" : "buys"}${others > 0n ? " plus your other plans" : ""}`;
  const calls: Call[] = [
    ...(approves ? [approveExactCall(approval, label ?? defaultLabel)] : []),
    ...plans.map((p) => setPlanCall(p.asset, p.usdcPerBuy, p.intervalSeconds, p.slippageBps ?? PLAN_SLIPPAGE_BPS, p.firstBuyAt, p.buys)),
  ];
  return { calls, approval, others, total, approves, before: currentAllowance };
}

/**
 * The approval for a one-time buy while plans run: the buy is paid from the same router allowance, so
 * the allowance is set to exactly the plans' remaining need plus this buy (the buy takes its part and
 * the plans keep theirs). No step when the allowance already covers both.
 */
export function oneTimeBuyApproval(usdc: bigint, existing: readonly PlanBudget[], currentAllowance: bigint, label: string): Call[] {
  const need = stillToSpend(existing) + usdc;
  if (usdc === 0n || currentAllowance >= need) return [];
  return [approveExactCall(need, label)];
}

export const cancelPlanCall = (asset: Asset): Call => ({
  label: `Cancel the ${asset.name} plan`,
  address: ADDR.router,
  abi: routerAbi,
  functionName: "cancelPlan",
  args: [asset.token],
});

/** Cancel a plan and lower the approval to what the other plans still need (never raises it). */
export function cancelPlanCalls(asset: Asset, existing: readonly PlanBudget[], currentAllowance: bigint): Call[] {
  const rest = stillToSpend(existing, [asset.token]);
  if (currentAllowance <= rest) return [cancelPlanCall(asset)];
  return [cancelPlanCall(asset), approveExactCall(rest, rest === 0n ? "Remove the plan approval" : "Lower the approval to what your other plans need")];
}

/** Run a due buy yourself (SipRouter lets the plan's owner run it). */
export const executePlanCall = (user: Address, asset: Asset): Call => ({
  label: `Run the ${asset.name} buy`,
  address: ADDR.router,
  abi: routerAbi,
  functionName: "executePlan",
  args: [user, asset.token],
});

/** Let the SaveEZ keeper run your due buys (the default), or not. */
export const setKeeperAllowedCall = (allowed: boolean): Call => ({
  label: allowed ? "Let the SaveEZ keeper run your buys" : "Stop the SaveEZ keeper running your buys",
  address: ADDR.router,
  abi: routerAbi,
  functionName: "setKeeperAllowed",
  args: [allowed],
});

/** Approve or remove an extra executor (for example your own bot) for your due buys. */
export function setExecutorCall(executor: Address, allowed: boolean): Call {
  if (!/^0x[0-9a-fA-F]{40}$/.test(executor) || /^0x0{40}$/i.test(executor)) throw new Error("executor must be a non-zero address");
  return {
    label: allowed ? "Approve an executor for your buys" : "Remove an executor",
    address: ADDR.router,
    abi: routerAbi,
    functionName: "setExecutor",
    args: [executor, allowed],
  };
}

/** Payroll emergency rule: default slippage of the emergency buy (Payroll.setEmergencyRule maxSlippageBps). */
export const EMERGENCY_SLIPPAGE_BPS = 100;

/**
 * Least slippage an emergency rule may have (Payroll.MIN_EMERGENCY_SLIPPAGE_BPS, delta audit D-C-06): below
 * it the emergency buy could never fill, and the contract reverts EmergencySlippageTooLow(50).
 */
export const MIN_EMERGENCY_SLIPPAGE_BPS = 50;

/** Plain words when an emergency rule's price limit is out of range, or undefined when it is fine (0.5% to 10%). */
export function emergencySlippageError(bps: number): string | undefined {
  if (!Number.isInteger(bps) || bps < 0 || bps > MAX_PLAN_SLIPPAGE_BPS) return "The price limit can be 0.5% to 10%.";
  if (bps < MIN_EMERGENCY_SLIPPAGE_BPS) return "The emergency rule needs a price limit of at least 0.5%, or the buy could never go through.";
  return undefined;
}

/**
 * Payroll.setEmergencyRule. `thresholdWad` is the health factor in 18 decimals; `slippageBps` how far
 * below a fresh oracle price the emergency buy may fill (0.5% to 10%). `null` turns the rule off (all zeros:
 * the contract clears the rule before checking anything else).
 */
export function emergencyRuleCall(rule: { stock: Address; bps: number; thresholdWad: bigint; slippageBps: number } | null): Call {
  const bad = rule ? emergencySlippageError(rule.slippageBps) : undefined;
  if (bad) throw new Error(bad);
  return {
    label: rule ? "Save the emergency rule" : "Turn off the emergency rule",
    address: ADDR.payroll,
    abi: payrollAbi,
    functionName: "setEmergencyRule",
    args: rule ? [rule.stock, rule.bps, rule.thresholdWad, rule.slippageBps] : [ZERO, 0, 0n, 0],
  };
}

/** One payroll claim line: the asset, its share of the salary and its own minimum. */
export type ClaimLine = { token: Address; bps: number; minOut: bigint };

/**
 * The payroll claim with one minimum per line (Payroll requires minOuts.length == lines, audit L-05).
 * `standing` uses the saved every-payday plan (claimMany; the caller saves the plan first if it changed),
 * otherwise a one-time split (claimWithSipMany, free). With the emergency rule active the contract
 * computes the emergency leg's own minimum on chain; the per-line minimums are still sent, one per line.
 */
export function payrollClaimCall(runId: bigint, to: Address, lines: readonly ClaimLine[], standing: boolean): Call {
  const mins = lines.map((l) => l.minOut);
  return standing
    ? { label: "Claim salary", address: ADDR.payroll, abi: payrollAbi, functionName: "claimMany", args: [runId, to, mins] }
    : {
        label: "Claim salary",
        address: ADDR.payroll,
        abi: payrollAbi,
        functionName: "claimWithSipMany",
        args: [runId, to, lines.map((l) => l.token), lines.map((l) => l.bps), mins],
      };
}

/** Withdraw from the vault. `to` is always the connected wallet; callers never take it from user text. */
export const withdrawCall = (vault: Address, asset: Asset, amount: bigint, to: Address): Call => ({
  label: `Withdraw ${asset.name} to your wallet`,
  address: vault,
  abi: vaultAbi,
  functionName: "withdraw",
  args: [asset.token, amount, to],
});

export const createVaultCall = (owner: Address): Call => ({
  label: "Create your vault",
  address: ADDR.factory,
  abi: factoryAbi,
  functionName: "createVault",
  args: [owner],
});

/**
 * Lock one asset as collateral: tokens already idle in the vault first, then tokens from the wallet
 * (moved in with depositStock after `approval`). Deposits never lock themselves.
 */
export function lockCalls(vault: Address, asset: Asset, fromIdle: bigint, fromWallet: bigint, approval: Call[]): Call[] {
  const calls: Call[] = [];
  if (fromWallet > 0n) {
    calls.push(...approval);
    calls.push({ label: `Move ${asset.name} from your wallet into your vault`, address: vault, abi: vaultAbi, functionName: "depositStock", args: [asset.token, fromWallet] });
  }
  const toLock = fromIdle + fromWallet;
  if (toLock > 0n) calls.push({ label: `Lock ${asset.name} as collateral`, address: vault, abi: vaultAbi, functionName: "addCollateral", args: [asset.token, toLock] });
  return calls;
}

/**
 * Borrow presets as a share of the liquidation limit (the loan size at which Morpho liquidates).
 * Borrowing that share leaves the loan safe until prices fall by the rest: 30% survives a 70% drop.
 * Research behind the numbers is in components/collateral-basket.tsx. The vault default cap is 50%
 * (Mid); High raises it to 65% only when the amount needs it.
 */
export const LEVELS = [
  { key: "low", label: "Low risk", pct: 30n, tone: "text-grow" },
  { key: "mid", label: "Mid risk", pct: 50n, tone: "text-warn" },
  { key: "high", label: "High risk", pct: 65n, tone: "text-danger" },
] as const;
export type Level = (typeof LEVELS)[number]["key"];
export const HIGH_CAP_BPS = 6500n;

export const raiseCapCall = (vault: Address): Call => ({
  label: "Raise your vault's safety cap to 65%",
  address: vault,
  abi: vaultAbi,
  functionName: "setBorrowCapBps",
  args: [Number(HIGH_CAP_BPS)],
});

/** One borrow call per market with an amount. The USDC always goes to `to`, the connected wallet. */
export function borrowCalls(vault: Address, parts: { asset: Asset; usdc: bigint }[], to: Address, raiseCap: boolean): Call[] {
  const calls: Call[] = parts
    .filter((p) => p.usdc > 0n)
    .map((p) => ({ label: `Borrow $${fmtUsdc(p.usdc)} against your ${p.asset.name}`, address: vault, abi: vaultAbi, functionName: "borrow", args: [p.asset.token, 0n, p.usdc, to] }));
  // Owner-only setting of the person's own vault, within the contract's 85% maximum.
  if (raiseCap) calls.unshift(raiseCapCall(vault));
  return calls;
}

/**
 * USDC to approve for a repayment. Repaying all covers each loan plus its SaveEZ fee (paid first),
 * with room for interest that builds up until the transaction lands.
 */
export const repayApprovalAmount = (total: bigint, all: boolean) => (all ? total + total / 100n + 1000n : total);

/** One repay call per market with an amount; `all` sends the maximum so the contract closes the loan exactly. */
export function repayCalls(vault: Address, parts: { asset: Asset; usdc: bigint }[], all: boolean): Call[] {
  return parts
    .filter((p) => p.usdc > 0n)
    .map((p) => ({ label: `Repay the ${p.asset.name} part`, address: vault, abi: vaultAbi, functionName: "repay", args: [p.asset.token, all ? MAX_UINT : p.usdc] }));
}

/** One lending market as the basket maths sees it (lib/basket.ts): locked value, limit, debt and cash. */
export function legOf(pos: Pick<Position, "asset" | "price" | "collateral" | "debt" | "liquidity">, extraValue = 0n, extraDebt = 0n): Leg {
  const value = pos.price ? assetValue(pos.collateral, pos.price, pos.asset.decimals) : 0n;
  return { value: value + extraValue, lltv: pos.asset.lltv, debt: pos.debt + extraDebt, liquidity: pos.liquidity };
}

/** An approval step only when the current allowance is too small (same rule as useTx.withApproval). */
export function approvalIfNeeded(token: Address, spender: Address, amount: bigint, allowance: bigint, label: string): Call[] {
  if (amount === 0n || allowance >= amount) return [];
  return [{ label, address: token, abi: erc20Abi, functionName: "approve", args: [spender, amount] }];
}
