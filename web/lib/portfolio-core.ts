/**
 * When usePortfolio's numbers can be trusted (red audit I-03, R2-A04, R2-B01). Pure, so it is unit
 * tested (lib/portfolio-core.test.ts).
 *
 * wagmi's multicall reads report each call on its own: the query succeeds even when single calls
 * failed, and usePortfolio then reads a failed call as 0. Two levels:
 *
 * - `coreReadsOk` (usePortfolio `ready`): the shared reads every money action depends on: vaultOf (0),
 *   the wallet's cash (6), the employer treasury (7), the plan approval (10), the plans (11), and, with a
 *   vault, its earning cash (vaultOffset + 1) and free cash (vaultOffset + 2). Without these an approval
 *   could be built from a 0 allowance and empty plan budgets.
 * - `assetReads` (Position `known`, `limitKnown`): one asset's own reads. `known` needs the wallet
 *   balance (offset 4), the free vault balance (3, with a vault) and, for assets that can be borrowed
 *   against, the locked amount (5) and the loan (6). That is all an exit needs (sell, repay, unlock,
 *   withdraw). The loan limit (maxDebt, 7) is separate (`limitKnown`): MorphoLendingAdapter.maxDebt
 *   asks the market oracle for a price even with no collateral, so one paused or stale oracle must only
 *   turn off borrowing on that market, never repay, unlock or withdraw anywhere (R2-B01).
 * - `feeKnown`: the SaveEZ borrow fee built up on the loan (EmployeeVault.borrowFeeOf, 13). Also kept out
 *   of `known`: a failed fee read must never take a loan out of Repay all or Unlock. Repay all then
 *   approves a safe upper bound for the fee instead (lib/borrow-legs.ts repayAllPlan); the vault only
 *   pulls what is owed.
 *
 * One asset failing never turns `ready` off for the others (R2-A04): that asset is marked unknown, the
 * page says so with a retry, and every other asset keeps working.
 * Calls that can fail for good reasons are never required: invest-only assets have no lending adapter,
 * `frozen` exists only on test feeds, and `tokenPaused` / `uiMultiplier` are not on every token.
 */

type Results = readonly { status?: string }[] | undefined;

export type CoreReadsInput = {
  base: Results;
  detail: Results;
  hasUser: boolean;
  hasVault: boolean;
  /** One entry per asset, in ASSETS order. */
  borrowable: readonly boolean[];
  /** Calls per asset in the detail read. */
  per: number;
  /** Index of the first vault call in the detail read. */
  vaultOffset: number;
};

export const BASE_CORE = [0, 6, 7, 10, 11] as const;
export const ASSET_CORE = { wallet: 4, idle: 3, collateral: 5, debt: 6, maxDebt: 7, fee: 13 } as const;

const okAt = (data: Results, i: number) => data?.[i]?.status === "success";

/** The indexes of every shared core call that failed (empty when all came back). */
export function failedCoreReads(input: CoreReadsInput): { base: number[]; detail: number[] } {
  const { base, detail, hasUser, hasVault, vaultOffset } = input;
  if (!hasUser) return { base: [], detail: [] };
  const badBase = BASE_CORE.filter((i) => !okAt(base, i));
  const badDetail: number[] = [];
  if (hasVault) for (const i of [vaultOffset + 1, vaultOffset + 2]) if (!okAt(detail, i)) badDetail.push(i);
  return { base: [...badBase], detail: badDetail };
}

/** True when every shared core read came back (usePortfolio `ready`). */
export function coreReadsOk(input: CoreReadsInput): boolean {
  const f = failedCoreReads(input);
  return f.base.length === 0 && f.detail.length === 0;
}

/**
 * One asset's own reads: `known` when everything an exit needs came back, `limitKnown` when the loan
 * limit did too (only matters for borrowing), `feeKnown` when the SaveEZ borrow fee did (only matters
 * for the exact repay amount; Repay all works without it).
 */
export function assetReads(
  input: Pick<CoreReadsInput, "detail" | "hasUser" | "hasVault" | "per">,
  n: number,
  borrowable: boolean,
): { known: boolean; limitKnown: boolean; feeKnown: boolean } {
  const { detail, hasUser, hasVault, per } = input;
  const o = n * per;
  if (!detail) return { known: false, limitKnown: false, feeKnown: false };
  const need: number[] = [];
  if (hasUser) need.push(o + ASSET_CORE.wallet);
  if (hasUser && hasVault) need.push(o + ASSET_CORE.idle);
  if (borrowable && hasVault) need.push(o + ASSET_CORE.collateral, o + ASSET_CORE.debt);
  const known = need.every((i) => okAt(detail, i));
  const limitKnown = !borrowable || !hasVault || okAt(detail, o + ASSET_CORE.maxDebt);
  const feeKnown = !borrowable || !hasVault || okAt(detail, o + ASSET_CORE.fee);
  return { known, limitKnown, feeKnown };
}
