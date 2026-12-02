import { BaseError, ContractFunctionRevertedError, decodeErrorResult, ExecutionRevertedError, parseAbi, type Abi } from "viem";
import { giftBoxAbi, payrollAbi, priceGuardAbi, routerAbi, sellRouterAbi, vaultAbi } from "./abis.ts";

/**
 * Plain words for a failed or refused transaction. Shared by useTx (when a step fails) and the chat
 * card's pre-check (lib/chat/precheck.ts), so both say the same thing for the same failure.
 */

const KNOWN: Record<string, string> = {
  BorrowCapExceeded: "That is more than your borrow limit allows.",
  NothingToClaim: "There is nothing to claim for this payday.",
  InsufficientBalance: "The employer treasury does not hold enough USDC for this.",
  ScheduleNotActive: "This schedule is paused.",
  NotEmployer: "Only the employer who set this up can do that.",
  BadInterval: "That payday rhythm is shorter than this network allows.",
  BpsTooHigh: "The shares add up to more than 100%.",
  TooManyAllocations: "You can split a salary across at most 6 assets.",
  // Testnet tUSDG faucet (lib/testnet-faucet.ts): one claim per wallet per day.
  FaucetCooldown: "This wallet already got free test USDG today. You can ask again once a day.",
  // Price guard (recurring buys and the payroll emergency buy, audit L-06). Calm on purpose: nothing is lost.
  StalePrice: "The reference price for this asset is older than allowed right now, usually because its market is closed. Nothing was bought and nothing is lost: the buy can run once a fresh price arrives.",
  SequencerDown: "The network is paused for a moment. Buys wait until it is running again. Nothing was bought and nothing is lost.",
  SequencerGracePeriod: "The network just came back from a pause, and buys wait an hour after a restart to be safe. Nothing was bought and nothing is lost: try again a little later.",
  NoMaxPriceAge: "Recurring buys are not set up for this asset on this network yet.",
  // Delta audit D-C-01: the token's issuer flagged its price feed during a corporate action (split, multiplier update).
  OraclePaused: "The issuer has paused this asset's price feed for a corporate action, such as a stock split. Nothing was bought and nothing is lost: the buy can run once the pause ends.",
  BadPoolFee: "This asset's exchange fee is above what SaveEZ allows. Nothing was bought.",
  // Delta audit D-C-06: an emergency rule needs room to fill.
  EmergencySlippageTooLow: "The emergency rule needs a price limit of at least 0.5%, or the buy could never go through.",
  // SipRouter v2
  NotExecutor: "Only you, the SaveEZ keeper (if you allow it) or an executor you approved can run this buy or fill this order.",
  BadBuyCount: "Choose between 1 and 520 buys.",
  BadSlippage: "The price limit can be at most 10%.",
  BadFirstBuy: "The first buy can be at most 31 days away.",
  NotFeeRecipient: "Only the SaveEZ fee address can collect fees.",
  // Payroll v2
  UseClaimMany: "Your payday plan has more than one asset, so each one needs its own price limit. Refresh the page and claim again.",
  LengthMismatch: "Each part of this request needs its own value. Refresh the page and try again.",
  // EmployeeVault v2
  UseStopEarning: "Money that is earning interest comes out with \"Take it all back\", which takes the fee only from the interest.",
  ExceedsFreeBalance: "That is more than is free in your vault right now.",
  NotDueYet: "That is not due yet.",
  NoPlan: "There is no recurring plan to run.",
  TransfersPaused: "Transfers of this asset are paused by its issuer right now. Nothing is lost: it is still yours, and this works again once the pause ends.",
  SlippageExceeded: "The price moved too much. Try again.",
  BadThreshold: "The health threshold must be between 1.0 and 10.",
  UnsupportedStock: "This asset is not supported.",
  ZeroAmount: "Enter an amount above zero.",
  YieldNotAvailable: "Earning interest is not available on this network right now.",
  // GiftBox
  SelfGift: "You cannot send a gift to yourself.",
  TooSmall: "A gift is at least 1 USDC.",
  BadExpiry: "Pick an expiry between 1 and 365 days.",
  BadMix: "The mix is not valid: up to 6 different assets whose shares add up to 100%.",
  UnsupportedAsset: "One of the assets cannot go in a gift box.",
  NotPending: "This gift was already opened, declined, taken back or refunded.",
  NotRecipient: "Only the person the gift is for can do that.",
  NotSender: "Only the sender can take this gift back.",
  Expired: "This gift has expired. It goes back to the sender.",
  NotExpired: "This has not expired yet.",
  BuyFailed: "One part of the gift could not be bought right now. Try again later.",
  // SellRouter (market sells and limit sell orders) and the vault's sell switch
  NoVault: "You have no vault yet, so there is nothing in it to sell.",
  RouterNotApproved: "Selling is switched off for your vault. Switch it on first, then try again.",
  NotSellRouter: "Selling is switched off for this vault, so nothing was sold.",
  TooManyOpenOrders: "You have 50 open orders, the most allowed. Cancel one first.",
  NotOrderOwner: "Only the person who placed this order can cancel it.",
  NotOpen: "This order is already filled, cancelled or expired.",
  OrderHasExpired: "This order has expired. Clean it up to close it.",
  BelowMinimum: "The exchange would pay less than your minimum, so nothing was sold. Try again, or allow a slightly lower price.",
  BadTransfer: "The token did not move as expected, so nothing was sold.",
  PartialFill: "The exchange could not take the whole amount, so nothing was sold. Try a smaller amount.",
  PageTooLarge: "That list is too long to read at once.",
};

/**
 * Plain `require` messages from the contracts SaveEZ calls (Morpho Blue, Uniswap, ERC-20), in our own
 * words. Any other revert string is someone else's text (a pool, token or router on a route could
 * write anything, including a phishing link), so it is never shown as is (audit D-W-11).
 */
const KNOWN_REASONS: Record<string, string> = {
  "insufficient liquidity": "The lending market does not have enough cash for this right now. Try a smaller amount or later.",
  "insufficient collateral": "That would leave too little collateral behind the loan.",
  "market not created": "This lending market is not available.",
  "zero assets": "Enter an amount above zero.",
  STF: "A token transfer failed. Check your balance and approval, then try again.",
  "ERC20: transfer amount exceeds balance": "The balance is too low for this.",
  "ERC20: insufficient allowance": "The approval is too low for this. Try again.",
};

/** Our fixed words for a revert whose text came from another contract. */
export const OTHER_CONTRACT_REFUSED = "The contract refused this transaction. Nothing changed.";

/**
 * Every custom error the SaveEZ contracts can revert with, in one ABI. A call is sent with its own
 * contract's ABI, but some errors come from a contract it calls: SipRouter.executePlan reverts with
 * PriceGuard's StalePrice / SequencerDown, which are not in routerAbi. useTx and the chat pre-check add
 * these to every call so viem can name them (see withKnownErrors), and revertName decodes raw data with them.
 */
const seen = new Set<string>();
/** Errors of the swap adapter a sale or buy goes through (not in any generated ABI the app imports). */
const ADAPTER_ERRORS_ABI = parseAbi(["error SlippageExceeded(uint256 out, uint256 minOut)", "error PartialFill()"]);

export const KNOWN_ERRORS_ABI = [priceGuardAbi, routerAbi, payrollAbi, vaultAbi, giftBoxAbi, sellRouterAbi, ADAPTER_ERRORS_ABI]
  .flatMap((abi) => (abi as readonly { type: string; name?: string; inputs?: readonly { type: string }[] }[]).filter((x) => x.type === "error"))
  .filter((x) => {
    const sig = `${x.name}(${(x.inputs ?? []).map((i) => i.type).join(",")})`;
    if (seen.has(sig)) return false;
    seen.add(sig);
    return true;
  }) as unknown as Abi;

/** The call's ABI plus every SaveEZ error it does not already list, so a revert from a called contract is named. */
export function withKnownErrors(abi: Abi | readonly unknown[]): Abi {
  const own = abi as Abi;
  const has = new Set(own.filter((x) => x.type === "error").map((x) => `${(x as { name: string }).name}(${((x as { inputs?: readonly { type: string }[] }).inputs ?? []).map((i) => i.type).join(",")})`));
  const extra = (KNOWN_ERRORS_ABI as readonly { type: string; name: string; inputs?: readonly { type: string }[] }[]).filter((x) => !has.has(`${x.name}(${(x.inputs ?? []).map((i) => i.type).join(",")})`));
  return [...own, ...extra] as unknown as Abi;
}

function revertOf(e: unknown): ContractFunctionRevertedError | undefined {
  if (!(e instanceof BaseError)) return undefined;
  const revert = e.walk((err) => err instanceof ContractFunctionRevertedError);
  return revert instanceof ContractFunctionRevertedError ? revert : undefined;
}

/**
 * The contract's own error name, if the revert carried one. A plain `require` message comes back as
 * the built-in `Error(string)` and a panic as `Panic(uint256)`; those are not names, so undefined.
 */
export function revertName(e: unknown): string | undefined {
  const revert = revertOf(e);
  let name = revert?.data?.errorName;
  // Not in the ABI the call was made with: try every SaveEZ error (for example PriceGuard's, via SipRouter).
  if (!name && revert?.raw) {
    try {
      name = decodeErrorResult({ abi: KNOWN_ERRORS_ABI, data: revert.raw }).errorName;
    } catch {
      /* not a SaveEZ error */
    }
  }
  return name && name !== "Error" && name !== "Panic" ? name : undefined;
}

/** True for the calm "waiting for a fresh price / the network" cases: nothing is wrong with the plan. */
export const isPriceOrNetworkPause = (e: unknown) => ["StalePrice", "SequencerDown", "SequencerGracePeriod", "OraclePaused"].includes(revertName(e) ?? "");

/** What an arithmetic underflow or overflow (Panic 0x11) means here: a balance moved after the card was made. */
export const BALANCES_CHANGED = "Your balances changed since this card was made. Close it and ask again.";

/** True for Solidity's arithmetic underflow or overflow panic (Panic(0x11)). */
export function isArithmeticPanic(e: unknown): boolean {
  const data = revertOf(e)?.data;
  return data?.errorName === "Panic" && data.args?.[0] === 0x11n;
}

/** Plain words for a contract revert, or undefined when the failure says nothing readable. */
export function revertText(e: unknown): string | undefined {
  const revert = revertOf(e);
  if (!revert) return undefined;
  if (isArithmeticPanic(e)) return BALANCES_CHANGED;
  const name = revertName(e);
  if (name && KNOWN[name]) return KNOWN[name];
  // A name comes from decoding with SaveEZ's own ABIs, so it is ours to show.
  if (name) return `The contract refused: ${name}`;
  // A revert string is free text from whichever contract reverted: only known ones, in our words.
  if (revert.reason) return KNOWN_REASONS[revert.reason] ?? OTHER_CONTRACT_REFUSED;
  return undefined;
}

/** True when the failure is a revert of any kind (also from gas estimation, where viem puts the reason in its message). */
export function isRevert(e: unknown): boolean {
  return e instanceof BaseError && !!e.walk((x) => x instanceof ContractFunctionRevertedError || x instanceof ExecutionRevertedError);
}

/** Plain words for any failure while sending: the revert if there is one, else the error's own message. */
export function explainTxError(e: unknown): string {
  const text = revertText(e);
  if (text) return text;
  // viem writes a revert's reason into its own message ("Execution reverted with reason: ..."): never pass that text on.
  if (isRevert(e)) return OTHER_CONTRACT_REFUSED;
  if (e instanceof BaseError) return e.shortMessage || e.message;
  return e instanceof Error ? e.message : String(e);
}
