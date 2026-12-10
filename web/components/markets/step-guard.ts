import { decodeFunctionData, erc20Abi, parseAbi, type Hex } from "viem";

/**
 * Last check in the browser before a prepared best-price buy goes to the wallet (audit A-02, D-W-03):
 * the server already decodes and simulates every swap, and this refuses anything that is not exactly
 * "approve exactly the amount the person typed in USDG to a pinned router, then call that router's
 * pinned swap function for that amount" with no ETH attached. The expected amount comes from the
 * person's own input, never only from the server's answer. Kept free of server imports so it can run
 * in the browser; lib/audit tests keep the addresses and selectors equal to
 * lib/server/aggregator/routers.ts.
 */

/** USDG (Global Dollar) on Robinhood Chain. */
export const BUY_USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
/** KyberSwap MetaAggregationRouterV2 and Velora Augustus v6.2 on Robinhood Chain. */
export const BUY_ROUTERS = ["0x6131B5fae19EA4f9D964eAc0408E4408b66337b5", "0x6A000F20005980200259B80c5102003040001068"] as const;
/** Robinhood Chain mainnet. */
export const BUY_CHAIN_ID = 4663;

/**
 * The only router functions a buy may call, per router: KyberSwap `swap(SwapExecutionParams)` and
 * Velora `swapExactAmountIn(...)`. Same shapes as KYBER_ABI and PARASWAP_ABI in routers.ts.
 */
const KYBER_SWAP_ABI = parseAbi([
  "struct SwapDescriptionV2 { address srcToken; address dstToken; address[] srcReceivers; uint256[] srcAmounts; address[] feeReceivers; uint256[] feeAmounts; address dstReceiver; uint256 amount; uint256 minReturnAmount; uint256 flags; bytes permit; }",
  "struct SwapExecutionParams { address callTarget; address approveTarget; bytes targetData; SwapDescriptionV2 desc; bytes clientData; }",
  "function swap(SwapExecutionParams execution) payable returns (uint256 returnAmount, uint256 gasUsed)",
]);
const VELORA_SWAP_ABI = parseAbi([
  "struct GenericData { address srcToken; address destToken; uint256 fromAmount; uint256 toAmount; uint256 quotedAmount; bytes32 metadata; address beneficiary; }",
  "function swapExactAmountIn(address executor, GenericData swapData, uint256 partnerAndFee, bytes permit, bytes executorData) payable returns (uint256 receivedAmount, uint256 paraswapShare, uint256 partnerShare)",
]);

/** router (lower case) -> its one allowed swap selector. */
export const BUY_ROUTER_SELECTORS: Readonly<Record<string, Hex>> = {
  [BUY_ROUTERS[0].toLowerCase()]: "0xe21fd0e9", // KyberSwap swap(...)
  [BUY_ROUTERS[1].toLowerCase()]: "0xe3ead59e", // Velora swapExactAmountIn(...)
};

type Step = { to: string; data: string; value: string };

/** What the person asked for, from their own input in the buy panel. */
export type BuyExpectation = {
  /** The USDG amount the person typed, in base units (6 decimals). */
  usdgIn: bigint;
  /** Where the tokens must go, when the browser knows it independently (the connected wallet for "My wallet"). */
  recipient?: string;
  /** The connected wallet sending the steps (lets Velora's zero beneficiary, meaning "the sender", pass only for a wallet buy). */
  sender?: string;
  /** The route the person picked, when they picked one: the approval and the swap must be for that router only. */
  router?: BuyRouterId;
};

/** The routes a buy can be built through, by id (the same ids as lib/server/aggregator BUILDABLE_ROUTERS). */
export type BuyRouterId = "kyberswap" | "paraswap";
export const BUY_ROUTER_BY_ID: Readonly<Record<BuyRouterId, string>> = { kyberswap: BUY_ROUTERS[0], paraswap: BUY_ROUTERS[1] };

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const ZERO = /^0x0{40}$/i;

/** Null when the steps have the expected shape, else the reason they are refused. */
export function buyStepsProblem(steps: readonly Step[], expect: BuyExpectation): string | null {
  if (steps.length !== 2) return "The prepared buy does not have the expected two steps.";
  const [approve, swap] = steps;
  if (steps.some((s) => s.value !== "0")) return "The prepared buy asks for ETH.";
  if (!same(approve.to, BUY_USDG)) return "The first step is not a USDG approval.";
  let spender: string;
  let amount: bigint;
  try {
    const d = decodeFunctionData({ abi: erc20Abi, data: approve.data as Hex });
    if (d.functionName !== "approve") return "The first step is not a USDG approval.";
    [spender, amount] = d.args;
  } catch {
    return "The first step is not a USDG approval.";
  }
  if (!BUY_ROUTERS.some((r) => same(r, spender))) return "The approval is for an unknown contract.";
  if (expect.router !== undefined && !(Object.hasOwn(BUY_ROUTER_BY_ID, expect.router) && same(BUY_ROUTER_BY_ID[expect.router], spender))) return "The prepared buy is not for the route you picked.";
  if (!(expect.usdgIn > 0n) || amount !== expect.usdgIn) return "The approval is not for exactly the amount you entered.";
  if (!same(swap.to, spender)) return "The swap does not go to the approved router.";
  const selector = BUY_ROUTER_SELECTORS[spender.toLowerCase()];
  if (typeof swap.data !== "string" || swap.data.slice(0, 10).toLowerCase() !== selector) return "The swap is not the router's known swap function.";

  // Decode the swap itself: it must pay with USDG, spend exactly the approved amount and, when known, pay the right address.
  try {
    if (selector === BUY_ROUTER_SELECTORS[BUY_ROUTERS[0].toLowerCase()]) {
      const d = decodeFunctionData({ abi: KYBER_SWAP_ABI, data: swap.data as Hex });
      const desc = d.args[0].desc;
      if (!same(desc.srcToken, BUY_USDG)) return "The swap does not pay with USDG.";
      if (desc.amount !== expect.usdgIn) return "The swap spends a different amount than you entered.";
      if (expect.recipient && !same(desc.dstReceiver, expect.recipient)) return "The swap sends the tokens somewhere else.";
    } else {
      const d = decodeFunctionData({ abi: VELORA_SWAP_ABI, data: swap.data as Hex });
      const s = d.args[1];
      if (!same(s.srcToken, BUY_USDG)) return "The swap does not pay with USDG.";
      if (s.fromAmount !== expect.usdgIn) return "The swap spends a different amount than you entered.";
      // Velora reads a zero beneficiary as "the sender": accepted only when the expected recipient IS the
      // sender (receive in my wallet), never when the tokens must reach the vault.
      const zeroOk = ZERO.test(s.beneficiary) && !!expect.sender && !!expect.recipient && same(expect.sender, expect.recipient);
      if (expect.recipient && !same(s.beneficiary, expect.recipient) && !zeroOk) return "The swap sends the tokens somewhere else.";
    }
  } catch {
    return "The swap could not be read.";
  }
  return null;
}
