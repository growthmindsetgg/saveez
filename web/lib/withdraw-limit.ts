/**
 * How much of one asset can come out of the vault right now (audit B-01). Pure bigint, no imports,
 * unit tested in withdraw-limit.test.ts.
 *
 * EmployeeVault.withdraw takes free (idle) stock first and only the rest out of the loan collateral
 * (src/EmployeeVault.sol withdraw -> _removeCollateral). _removeCollateral then runs _checkCap: with a loan
 * open it reverts BorrowCapExceeded unless `debt <= maxDebt * borrowCapBps / 10000` (EmployeeVault.sol
 * _checkCap), and Morpho's own health check is looser than that cap. So the most that can come out is:
 *
 *   withdrawable = idle + unlockable
 *   unlockable   = collateral                          (no loan)
 *                = 0                                   (loan open, liquidation limit unknown or 0)
 *                = max(0, collateral - minLocked)      (otherwise)
 *   minLocked    = ceil(collateral * (debt + fee) * (1 + margin) * 10000 / (maxDebt * capBps))
 *
 * maxDebt is linear in the collateral (price x lltv x amount), so keeping `minLocked` of `collateral`
 * keeps `maxDebt * minLocked / collateral` of the limit. The SaveEZ fee is counted with the debt and a
 * 1% margin is added on top (interest keeps building until the transaction lands), so a withdrawal of
 * `withdrawable` never trips the cap. `maxDebt` should be the adapter's figure with the D-C-10 margin
 * (usePortfolio Position.maxDebt), which is at or below the vault's own figure, so it errs safe.
 */

/** The interest margin on top of the loan (1%), in basis points. */
export const WITHDRAW_MARGIN_BPS = 100n;

export type WithdrawInput = {
  /** Free tokens in the vault (EmployeeVault.idleOf). */
  idle: bigint;
  /** Tokens locked as collateral in this asset's market. */
  collateral: bigint;
  /** Cash owed on this asset's loan (6 decimals). */
  debt: bigint;
  /** SaveEZ borrow fee built up on this loan (6 decimals). */
  fee?: bigint;
  /** Debt at which this loan is liquidated (6 decimals); 0 or undefined while unknown. */
  maxDebt?: bigint;
  /** The vault's borrow cap, basis points of maxDebt. */
  capBps: bigint;
};

export type WithdrawLimit = {
  /** The most that can be withdrawn now: free stock plus what can be unlocked. */
  withdrawable: bigint;
  /** Locked stock that can come out now. */
  unlockable: bigint;
  /** Locked stock that must stay for the loan. */
  stays: bigint;
  /** True when a loan is open and limits what comes out of the collateral. */
  limitedByLoan: boolean;
  /** True when a loan is open but its limit is unknown (price paused or not read): nothing locked comes out. */
  limitUnknown: boolean;
};

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

export function withdrawLimit(x: WithdrawInput): WithdrawLimit {
  const idle = x.idle > 0n ? x.idle : 0n;
  const collateral = x.collateral > 0n ? x.collateral : 0n;
  const owed = (x.debt > 0n ? x.debt : 0n) + (x.fee && x.fee > 0n ? x.fee : 0n);
  if (x.debt <= 0n || collateral === 0n) {
    return { withdrawable: idle + collateral, unlockable: collateral, stays: 0n, limitedByLoan: false, limitUnknown: false };
  }
  const maxDebt = x.maxDebt ?? 0n;
  if (maxDebt <= 0n || x.capBps <= 0n) {
    return { withdrawable: idle, unlockable: 0n, stays: collateral, limitedByLoan: true, limitUnknown: true };
  }
  const minLocked = ceilDiv(collateral * owed * (10_000n + WITHDRAW_MARGIN_BPS), maxDebt * x.capBps);
  const stays = minLocked >= collateral ? collateral : minLocked;
  const unlockable = collateral - stays;
  return { withdrawable: idle + unlockable, unlockable, stays, limitedByLoan: true, limitUnknown: false };
}

/** Of a withdrawal of `amount`, the part that comes out of the collateral (idle goes first). */
export const fromCollateral = (amount: bigint, idle: bigint) => (amount > idle ? amount - (idle > 0n ? idle : 0n) : 0n);
