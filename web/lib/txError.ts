import { BaseError, ContractFunctionRevertedError, decodeErrorResult, ExecutionRevertedError, parseAbi, type Abi } from "viem";
import { giftBoxAbi, payrollAbi, priceGuardAbi, routerAbi, sellRouterAbi, vaultAbi } from "./abis.ts";
import { isWaitTimeout, STILL_WAITING } from "./tx-timeouts.ts";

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
  // viem files a node's -32603 "internal error" (no revert data) as a revert whose reason is the node's text:
  // that is the network failing, not a contract refusing, so there is no revert text (explainTxError says so).
  if (!hasRevertData(e) && txFailureKind(e) === "network") return undefined;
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

// ---- one shared mapping for every failed send (useTx, the Markets buy, the chat card's Confirm)
//
// Why (red audit, owner report): viem turns a node's -32603 "internal error" (also "historical state is not
// available", "header not found", a timeout behind a gateway) into a ContractFunctionRevertedError whose reason
// is the node's text and whose data is empty (viem getContractError). That looked like a revert, so a flaky RPC
// said "The contract refused this transaction. Nothing changed." Infrastructure failures now get their own
// words, real reverts keep their decoded reason, and no message says "nothing was sent" once a transaction
// hash exists.

/** What kind of failure a send hit. */
export type TxFailureKind = "rejected" | "revert" | "network" | "gas" | "other";

/** What was already sent when the failure happened (useTx and the Markets buy know this, the error does not). */
export type TxSendContext = {
  /** Transaction hashes already sent in this run (earlier steps, or the failing step itself). */
  hashes?: readonly string[];
  /** True once the failing step itself reached the network: its hash exists, or the wallet accepted the batch. */
  inFlight?: boolean;
  /**
   * True while the wallet itself was asked to send (eth_sendTransaction / wallet_sendCalls) and had not answered
   * yet. A network failure then may come after the wallet broadcast (a phone wallet over WalletConnect, for
   * example), so the message never says that nothing was sent.
   */
  submitting?: boolean;
};

/** The person closed or refused the wallet request. */
export const REJECTED = "You closed the request in your wallet. Nothing was sent.";
/** Same, after earlier steps of the run were already sent. */
export const REJECTED_AFTER_EARLIER = "You closed the request in your wallet. The steps before it were already sent: see the transaction links.";
/** The network did not answer and nothing reached it. */
export const NETWORK_NOT_SENT = "Network problem: the network did not answer. Nothing was sent. Try again.";
/** The network stopped answering after this step was sent. It may still confirm. */
export const NETWORK_AFTER_SEND =
  "Network problem: the network stopped answering after your transaction was sent. It may still confirm: check it with the transaction link before you try again.";
/** The network stopped answering after the wallet accepted a batch whose hash is not known yet. */
export const NETWORK_AFTER_WALLET =
  "Network problem: the network stopped answering after your wallet accepted the request. It may still go through: check your wallet's activity before you try again.";
/** The network did not answer for this step; earlier steps of the run were already sent. */
export const NETWORK_AFTER_EARLIER =
  "Network problem: the network did not answer, so this step was not sent. The steps before it were already sent: see the transaction links. Try again.";
/** The network failed while the wallet was sending: it may or may not have gone out. */
export const NETWORK_WHILE_SENDING =
  "Network problem: the connection dropped while your wallet was sending. It may still have gone through: check your wallet's activity before you try again.";
/** The wallet has too little ETH for gas. */
export const NO_GAS = "Your wallet does not have enough ETH to pay the network fee. Nothing was sent.";
const NO_GAS_AFTER_EARLIER = "Your wallet does not have enough ETH to pay the network fee for this step. The steps before it were already sent: see the transaction links.";

type ErrNode = { name?: unknown; code?: unknown; status?: unknown; message?: unknown; shortMessage?: unknown; details?: unknown; reason?: unknown; cause?: unknown };

/** Every error in a cause chain (viem and wagmi wrap the node's or wallet's own error), at most 10 deep. */
function causeChain(e: unknown): ErrNode[] {
  const out: ErrNode[] = [];
  let cur: unknown = e;
  for (let i = 0; i < 10 && cur && typeof cur === "object" && !out.includes(cur as ErrNode); i++) {
    out.push(cur as ErrNode);
    cur = (cur as ErrNode).cause;
  }
  return out;
}

/** Wrappers whose message only repeats their causes' (a contract error says "reverted" whatever the cause was). */
const WRAPPERS = new Set(["ContractFunctionExecutionError", "CallExecutionError", "EstimateGasExecutionError", "TransactionExecutionError"]);

/** The words a node or wallet put in one error (never a wrapper's own sentence). */
function wordsOf(x: ErrNode): string {
  const name = typeof x.name === "string" ? x.name : "";
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  if (name === "ContractFunctionRevertedError") return str(x.reason);
  if (WRAPPERS.has(name)) return "";
  if (x instanceof BaseError) return `${x.shortMessage} ${str(x.details)}`;
  return `${str(x.shortMessage)} ${str(x.message)} ${str(x.details)}`;
}

const REJECT_RE = /user (rejected|denied|cancel)|rejected the request|request rejected|denied transaction|connection request reset/i;
const REVERT_RE = /revert/i;
const GAS_RE = /insufficient funds/i;
/** Node, gateway and browser words for "the network did not answer" (never a contract's). */
const INFRA_RE =
  /internal (json-rpc )?error|historical state|header not found|missing trie node|state (is )?not available|timed? ?out|timeout|took too long|rate.?limit|too many requests|request limit|capacity exceeded|failed to fetch|fetch failed|networkerror|network error|load failed|econn(refused|reset)|socket (hang up|closed|has been closed)|service unavailable|bad gateway|gateway timeout|disconnected|could not coalesce|unknown block|block not found|upstream|server error/i;
/** viem errors that only ever mean the request did not get through (the request, not the contract). */
const INFRA_NAMES = new Set([
  "HttpRequestError",
  "TimeoutError",
  "WebSocketRequestError",
  "SocketClosedError",
  "ChainDisconnectedError",
  "ProviderDisconnectedError",
  "InternalRpcError",
  "LimitExceededRpcError",
  "ResourceUnavailableRpcError",
]);
/** JSON-RPC and HTTP codes for the same: internal error, limit exceeded, resource unavailable, too many requests, disconnected. */
const INFRA_CODES = new Set([-32603, -32005, -32002, 429, 4900, 4901]);

/** True when a revert came with data a contract wrote (a custom error, a require message or a panic). */
function hasRevertData(e: unknown): boolean {
  const revert = revertOf(e);
  if (!revert) return false;
  if (revert.data?.errorName) return true;
  const raw = revert.raw;
  return typeof raw === "string" && raw.length > 2;
}

/**
 * What kind of failure this was, read from viem's error classes, JSON-RPC codes and the node's words, in
 * this order: the person said no; a revert that carries a contract's own data; no ETH for gas; a revert in
 * words ("execution reverted"); the network did not answer; a bare revert; anything else.
 */
export function txFailureKind(e: unknown): TxFailureKind {
  const errs = causeChain(e);
  if (errs.some((x) => x.code === 4001 || x.code === 5000 || x.name === "UserRejectedRequestError" || REJECT_RE.test(wordsOf(x)))) return "rejected";
  if (hasRevertData(e)) return "revert";
  if (errs.some((x) => x.name === "InsufficientFundsError" || GAS_RE.test(wordsOf(x)))) return "gas";
  if (errs.some((x) => x.name === "ExecutionRevertedError" || x.code === 3 || REVERT_RE.test(wordsOf(x)))) return "revert";
  if (
    errs.some(
      (x) =>
        (typeof x.name === "string" && INFRA_NAMES.has(x.name)) ||
        (typeof x.code === "number" && INFRA_CODES.has(x.code)) ||
        (typeof x.status === "number" && (x.status === 429 || x.status >= 500)) ||
        // -32000 is the catch-all server error: a revert or "insufficient funds" were taken above, the rest is the node.
        x.code === -32000 ||
        INFRA_RE.test(wordsOf(x)),
    )
  )
    return "network";
  if (isRevert(e)) return "revert";
  return "other";
}

/**
 * Plain words for any failure while sending. Real reverts keep their decoded reason; a refusal in the wallet,
 * a network failure and missing gas get fixed words (never the node's or a contract's free text). `ctx` says
 * what was already sent: once a hash exists, the message never says that nothing was sent.
 */
export function explainTxError(e: unknown, ctx: TxSendContext = {}): string {
  const earlier = (ctx.hashes?.length ?? 0) > 0;
  // Sent, then the receipt (or the batch status) did not come in time: it may still land.
  if (ctx.inFlight && isWaitTimeout(e)) return STILL_WAITING;
  switch (txFailureKind(e)) {
    case "rejected":
      return earlier ? REJECTED_AFTER_EARLIER : REJECTED;
    case "network":
      if (ctx.inFlight) return earlier ? NETWORK_AFTER_SEND : NETWORK_AFTER_WALLET;
      if (ctx.submitting) return NETWORK_WHILE_SENDING;
      return earlier ? NETWORK_AFTER_EARLIER : NETWORK_NOT_SENT;
    case "gas":
      return earlier ? NO_GAS_AFTER_EARLIER : NO_GAS;
    case "revert":
      // viem writes a revert's reason into its own message ("Execution reverted with reason: ..."): never pass that text on.
      return revertText(e) ?? OTHER_CONTRACT_REFUSED;
    default:
      if (e instanceof BaseError) return e.shortMessage || e.message;
      return e instanceof Error ? e.message : String(e);
  }
}
