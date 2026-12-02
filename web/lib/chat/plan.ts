import type { Address } from "../contracts.ts";
import { buildPlan, type BuildContext, type BuildResult } from "./buildCalls.ts";
import type { Intent } from "./intent.ts";

/**
 * The one path from an intent to a card. usePlan calls it when a card is first shown AND when the
 * person presses "Refresh numbers" on an expired card: same stored intent, fresh chain reads, a fresh
 * expiry, and buildPlan's own limits (the card caps, the checkCalls allowlist, the receiver set to the
 * connected wallet or the one resolved recipient). No model call and no /api/chat request is involved in a refresh.
 */

/** The parts of usePortfolio the card needs (a Portfolio fits). */
export type PortfolioForCard = Pick<BuildContext, "vault" | "predictedVault" | "positions" | "borrowCapBps" | "walletUsdc" | "routerAllowance"> & {
  /** Idle cash (USDG) in the vault. */
  vaultUsdc?: bigint;
};

/** What usePlan reads from the chain (and the people lookup) for one intent. */
export type CardReads = {
  quotes: BuildContext["quotes"];
  /** The intent's asset allowance to the vault. */
  toVault: bigint;
  /** @deprecated No sell desk on Robinhood Chain; ignored. Kept optional so older callers compile. */
  toDesk?: bigint;
  vaultUsdcAllowance: bigint;
  earning?: BuildContext["earning"];
  yieldAdapter?: Address;
  recipient?: BuildContext["recipient"];
  gift?: BuildContext["gift"];
  /** Sell, limit sell and cancel cards: SellRouter and PriceGuard reads (lib/chat/usePlan.ts). */
  sell?: BuildContext["sell"];
  /** Borrow, lock and rebalance cards: each borrowable token's oraclePaused() flag. */
  oraclePaused?: BuildContext["oraclePaused"];
  /** Borrow cards: each borrowable token's allowance to the vault (lock from the wallet). */
  assetAllowances?: BuildContext["assetAllowances"];
  /** False when the balances could not be read (audit C-03): every card is refused. */
  balancesKnown?: boolean;
};

/**
 * A recurring plan no longer needs a special case for an unlimited approval (audit W-01): SipRouter v2
 * ends each plan after its own number of buys, and the shared builder (lib/actions.ts planSetupCalls)
 * sets the approval to exactly what the plans need, lowering an unlimited one on the same card.
 */
export function makeCard(intent: Intent, p: PortfolioForCard, me: Address, reads: CardReads, nowSec: number): BuildResult {
  return buildPlan(intent, {
    me,
    vault: p.vault,
    predictedVault: p.predictedVault,
    positions: p.positions,
    borrowCapBps: p.borrowCapBps,
    walletUsdc: p.walletUsdc,
    routerAllowance: p.routerAllowance,
    vaultUsdc: p.vaultUsdc,
    vaultUsdcAllowance: reads.vaultUsdcAllowance,
    assetAllowance: { toVault: reads.toVault },
    quotes: reads.quotes,
    nowSec,
    earning: reads.earning,
    yieldAdapter: reads.yieldAdapter,
    recipient: reads.recipient,
    gift: reads.gift,
    sell: reads.sell,
    oraclePaused: reads.oraclePaused,
    assetAllowances: reads.assetAllowances,
    balancesKnown: reads.balancesKnown,
  });
}
