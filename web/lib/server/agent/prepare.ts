import { encodeFunctionData, getAddress, isAddress, type Abi } from "viem";
import { buildPlan, type BuildContext } from "../../chat/buildCalls.ts";
import type { Intent } from "../../chat/intent.ts";
import { ADDR, ASSETS, BORROWABLE, BORROW_FEE_BPS, EARN_FEE_BPS, SELL_ROUTER, SIP_FEE_BPS, feeLabel, type Address } from "../../contracts.ts";
import { JURISDICTION_ENFORCED } from "../../network.ts";
import { fmtAsset, fmtUsdc, parseUsdc } from "../../format.ts";
import type { ChainReader, WalletState } from "./chain.ts";
import { CASH_SYMBOL, NETWORK_INFO, SIGN_WARNING, SITE, TESTNET_NOTE, contractsDeployed } from "./env.ts";
import { ATTESTATION_RULE, AGENT_IP_NOTE, jurisdictionBlock } from "./jurisdiction.ts";
import { plansOf, stillToSpend } from "../../actions.ts";
import { baseTicker } from "./normalize.ts";
import { buildSteps, walletSendCalls, type Step, type WalletSendCalls } from "./steps.ts";

/**
 * Unsigned transactions for agents, built by the SAME code path as the chat assistant's cards
 * (lib/chat/buildCalls.ts buildPlan: card caps, exact approvals, the checkCalls allowlist, the
 * receiver fixed to the wallet or its own vault), which uses the same recurring-plan builder as the
 * Invest page (lib/actions.ts planSetupCalls). Callers only ever give a wallet, an asset and an
 * amount: never a recipient, a contract address or calldata.
 *
 * After encoding, every step's `to` is checked again against a narrow allowlist here (the cash token
 * USDG, the SipRouter, the VaultFactory, and this wallet's own vault as the factory reports it).
 *
 * The caller (tools.ts runTool) has already refused requests from blocked countries and checked that
 * the SaveEZ contracts are deployed; prepare() checks the deployment again as a last line of defence.
 *
 * The answer is written for an agent that has to explain it to a person: ordered `steps` with a
 * plain description and the exact approval of each, an EIP-5792 `walletSendCalls` payload built from
 * the same steps, `fees`, `risks`, `nextActions` and a `review` link into the SaveEZ app.
 */

/** Kept for older clients: the same steps without the descriptions. */
export type UnsignedTx = {
  step: number;
  label: string;
  chainId: number;
  from: Address;
  to: Address;
  data: `0x${string}`;
  /** Wei, as a decimal string. Always "0": no step sends ETH. */
  value: string;
};

export type PrepareOk = {
  ok: true;
  network: typeof NETWORK_INFO;
  action: Intent["action"];
  title: string;
  summary: string;
  interpreted?: string[];
  destination: { kind: string; address?: Address };
  rows: { label: string; value: string }[];
  steps: Step[];
  walletSendCalls: WalletSendCalls;
  fees: Record<string, string>;
  risks: string[];
  nextActions: string[];
  review: { url: string; prefilled: false; howTo: string; portfolioUrl: string };
  /** Same as `fees.saveez`, kept for older clients. */
  fee: string;
  notes: string[];
  /** Same calls as `steps`, kept for older clients. */
  transactions: UnsignedTx[];
  expiresAt: string;
  expiresNote: string;
  warning: string;
  /**
   * Who may buy: the attestation the person must confirm before signing (Robinhood stock tokens are
   * Reg S securities), whether this request said they did (`attested`), and `attestationRequired`
   * when it did not (the steps must not be signed until they confirm).
   */
  jurisdiction: ReturnType<typeof jurisdictionBlock> & { /** Set for an exit (repay): no attestation needed. */ exit?: string };
  followUp?: { description: string; method: "POST"; url: string; body: Record<string, string> };
};
/** Per stock, when open sell orders hold what a lock needs: tokens in total, in open orders and available (token units). */
export type HeldAmounts = { ticker: string; total: string; inOpenOrders: string; available: string };
export type PrepareErr = {
  ok: false;
  network: typeof NETWORK_INFO;
  error: string;
  code: string;
  hint?: string;
  /** Set when open sell orders hold the tokens (the Sell page's exchange model, lib/sell.ts). */
  available?: HeldAmounts[];
  /** The open orders whose cancel (prepare_cancel_order) frees enough, as decimal strings. */
  ordersToCancel?: string[];
};
export type PrepareResult = PrepareOk | PrepareErr;

const fail = (error: string, code = "refused", hint?: string, extra: Pick<PrepareErr, "available" | "ordersToCancel"> = {}): PrepareErr => ({
  ok: false,
  network: NETWORK_INFO,
  error,
  code,
  ...(hint ? { hint } : {}),
  ...extra,
});

/** A wallet address in checksum form, or null. A mixed-case address must carry a valid EIP-55 checksum. */
export function normalizeWallet(s: string): Address | null {
  if (!/^0x[0-9a-fA-F]{40}$/.test(s)) return null;
  const mixed = s.slice(2) !== s.slice(2).toLowerCase() && s.slice(2) !== s.slice(2).toUpperCase();
  if (mixed && !isAddress(s, { strict: true })) return null;
  return getAddress(s);
}

/**
 * Contracts a prepared step may call for this wallet. Asset tokens are not needed by buy, plan or deposit;
 * a borrow that locks free stock from the wallet (`withStockTokens`) adds an exact approval on the
 * borrowable stock tokens, to the wallet's own vault only (the shared builder's checkCalls enforces that).
 */
export function agentAllowlist(state: Pick<WalletState, "vault" | "predictedVault">, withStockTokens = false): Set<string> {
  const set = new Set([ADDR.cash, ADDR.router, ADDR.factory].map((a) => a.toLowerCase()));
  if (state.vault) set.add(state.vault.toLowerCase());
  if (state.predictedVault) set.add(state.predictedVault.toLowerCase());
  if (withStockTokens) for (const a of BORROWABLE) set.add(a.token.toLowerCase());
  return set;
}

export function contextFor(wallet: Address, state: WalletState, quotes: BuildContext["quotes"], nowSec: number): BuildContext {
  return {
    me: wallet,
    vault: state.vault,
    predictedVault: state.predictedVault,
    positions: state.positions,
    borrowCapBps: state.borrowCapBps,
    walletUsdc: state.walletUsdc,
    routerAllowance: state.routerAllowance,
    vaultUsdcAllowance: state.vaultUsdcAllowance,
    assetAllowance: { toVault: 0n, toDesk: 0n },
    quotes,
    nowSec,
    vaultUsdc: state.vaultUsdc,
    earning: state.earning,
    yieldAdapter: state.yieldAdapter,
  };
}

/** Only these intents can be prepared for an agent. */
export type AgentIntent = Extract<Intent, { action: "buy" | "recurring_buy" | "earn" | "borrow" | "repay" | "lock" | "rebalance" }>;
/** The loan intents (docs/BORROW-BASKET.md); repay is an exit. */
const LOAN_ACTIONS: ReadonlySet<string> = new Set(["borrow", "repay", "lock", "rebalance"]);

export type PrepareOptions = {
  site?: string;
  interpreted?: string[];
  tool?: string;
  /** The agent sent `attested: true`: the person confirmed the attestation (audit D-W-01). */
  attested?: boolean;
  /** An exit (repay): never needs the attestation, so the answer does not ask for it. */
  exit?: boolean;
};

/** A cash amount (6 decimals) as plain text without thousands separators: "25.00". */
const usd = (v: bigint) => fmtUsdc(v).replace(/,/g, "");

/**
 * The shared builder (lib/chat) names the cash token in its own text. On Robinhood Chain the cash
 * token is USDG, so any older "USDC" or "test USDC" wording is relabelled before it reaches an agent.
 */
export const cashLabel = (s: string) => s.replace(/\btest USDC\b/g, CASH_SYMBOL).replace(/\bUSDC\b/g, CASH_SYMBOL);

/** The shared builder's refusals are written for the chat card; reword the few chat-only phrases. */
function agentReason(reason: string): { error: string; hint?: string } {
  const error = cashLabel(reason)
    .replace(/A chat card can set up at most/g, "One agent request can set up at most")
    .replace(/A chat card can move at most/g, "One agent request can move at most")
    .replace(/, or the (Borrow|Invest) page/g, "")
    .replace(/Say "and lock what is needed" to lock/g, "Send lockFreeStock: true (only if the person asked for it) to lock")
    .replace(/ To free it, say "cancel my [^"]*orders"\./g, " Cancelling the orders in ordersToCancel frees it.")
    .replace(/per card/g, "per agent request")
    .replace(/, or the Invest page/g, "");
  let hint: string | undefined;
  if (/wallet has|needs .* from your wallet/i.test(reason)) {
    hint = `The wallet needs more ${CASH_SYMBOL} on ${NETWORK_INFO.name}. Add ${CASH_SYMBOL} to the wallet, or prepare a smaller amount.`;
  } else if (/oracle price/i.test(reason)) hint = "Try again in a minute; get_quote shows whether a price is available.";
  return { error, hint };
}

function reviewFor(intent: AgentIntent, site: string, wallet: Address): PrepareOk["review"] {
  const portfolioUrl = `${site}/dashboard?view=${wallet}`;
  if (LOAN_ACTIONS.has(intent.action)) {
    const tab = intent.action === "repay" || intent.action === "rebalance" ? "repay" : intent.action === "lock" ? "collateral" : "borrow";
    const what =
      intent.action === "borrow"
        ? "the Borrow tab, enter the amount and risk level"
        : intent.action === "repay"
          ? "the Repay tab and enter the amount (or Repay all)"
          : intent.action === "lock"
            ? "the Lock tab and enter what to lock"
            : 'the Repay tab and use "Make my weakest loan safer"';
    return { url: `${site}/borrow?tab=${tab}`, prefilled: false, howTo: `Open the Borrow page, connect the same wallet, choose ${what}, and confirm. The page builds the same transactions.`, portfolioUrl };
  }
  const sym = intent.action === "earn" ? undefined : (intent.params as { asset: string }).asset;
  const a = sym ? ASSETS.find((x) => x.symbol === sym) : undefined;
  const name = a?.name ?? "the asset";
  if (intent.action === "buy") {
    const qs = new URLSearchParams({ asset: a ? baseTicker(a) : "", usdg: intent.params.usdc, mode: "once" });
    return { url: `${site}/invest?${qs}`, prefilled: false, howTo: `Open the Invest page, connect the same wallet, choose ${name}, pick "One time", enter ${intent.params.usdc} ${CASH_SYMBOL} and confirm. The page builds the same transactions.`, portfolioUrl };
  }
  if (intent.action === "recurring_buy") {
    const p = intent.params;
    const qs = new URLSearchParams({ asset: a ? baseTicker(a) : "", usdg: p.usdc, every: p.every, buys: String(p.buys), mode: "schedule" });
    return {
      url: `${site}/invest?${qs}`,
      prefilled: false,
      howTo: `Open the Invest page, connect the same wallet, choose ${name}, pick "Buy on a schedule", enter ${p.usdc} ${CASH_SYMBOL}, ${p.every.replace(/_/g, " ")}, ${p.buys} buys, and confirm. The page builds the same transactions.`,
      portfolioUrl,
    };
  }
  return { url: `${site}/dashboard`, prefilled: false, howTo: `Open the dashboard, connect the same wallet, find "Earn interest" and put ${(intent.params as { usdc: string }).usdc} ${CASH_SYMBOL} to work.`, portfolioUrl };
}

export async function prepare(intent: AgentIntent, walletInput: string, chain: ChainReader, nowSec: number, opts: PrepareOptions = {}): Promise<PrepareResult> {
  const deployed = contractsDeployed();
  if (!deployed.ok) return fail(deployed.reason, "not_deployed");
  const wallet = normalizeWallet(walletInput);
  if (!wallet) return fail("That wallet address is not valid (bad checksum).", "invalid_input");
  const site = opts.site ?? SITE;

  let state: WalletState;
  try {
    state = await chain.walletState(wallet);
  } catch {
    return fail(`Could not read ${NETWORK_INFO.name} right now. Try again in a moment.`, "chain_unavailable");
  }

  const quotes: BuildContext["quotes"] = {};
  if (intent.action === "buy") {
    const pos = state.positions.find((p) => p.asset.symbol === intent.params.asset);
    if (!pos) return fail("That asset is not available.", "unknown_ticker");
    // Audit C-01: the minimum counts the exchange pool's fee (PriceGuard's own formula).
    const [out, poolFee] = await Promise.all([chain.quoteAtOracle(pos.asset.token, parseUsdc(intent.params.usdc)), chain.poolFee(pos.asset.token)]);
    quotes.oracleOut = out;
    if (poolFee !== undefined) quotes.poolFee = poolFee;
  }
  const ctx = contextFor(wallet, state, quotes, nowSec);
  // Loan tools: a stock whose price is paused by the issuer is left out of new borrowing (repay never reads it).
  if (intent.action === "borrow" || intent.action === "lock" || intent.action === "rebalance") ctx.oraclePaused = await chain.oraclePaused(BORROWABLE.map((a) => a.token));
  // A lock, or a borrow that locks free stock, never takes what open sell orders hold (the Sell page's exchange
  // model, lib/sell.ts holdingOf; the chat's own builder applies it). These add exposure, so an unread order
  // list is never taken as "nothing held": the answer is chain_unavailable.
  if (SELL_ROUTER && (intent.action === "lock" || (intent.action === "borrow" && intent.params.lock_free_stock === true))) {
    try {
      const s = await chain.sellState(wallet, state.vault, []);
      ctx.sell = { vaultSellOn: s.vaultSellOn, walletAllowances: {}, openOrders: s.orders };
    } catch {
      return fail(`Could not read this wallet's open sell orders on ${NETWORK_INFO.name} right now, so what they hold is unknown. Try again in a moment.`, "chain_unavailable");
    }
  }

  // Red audit R2-B07: a failed balance read is unknown, never 0. Repay only needs the loans' own reads.
  if (state.incomplete) {
    const loansKnown = state.positions.every((p) => !p.asset.borrowable || p.known !== false);
    if (!(intent.action === "repay" && loansKnown)) return fail(`Could not read this wallet's balances on ${NETWORK_INFO.name} right now. Try again in a moment.`, "chain_unavailable");
  }
  const plan = buildPlan(intent, ctx);
  if (!plan.ok) {
    const r = agentReason(plan.reason);
    if (plan.held?.length) {
      // Open sell orders hold the tokens: the shared sentence, the amounts per stock and the orders to cancel (as prepare_sell).
      const ids = [...new Set(plan.held.flatMap((h) => h.ids.map(String)))];
      const fmt = (v: bigint, d: number) => fmtAsset(v, d).replace(/,/g, "");
      return fail(
        r.error,
        "refused",
        `Lock at most what is available, or ask the person whether to cancel first: prepare_cancel_order { "wallet": "${wallet}", "orderIds": ${JSON.stringify(ids)} } frees it. Cancelling is an exit and is never blocked.`,
        {
          available: plan.held.map((h) => ({ ticker: baseTicker(ASSETS.find((a) => a.symbol === h.symbol)!), total: fmt(h.total, h.decimals), inOpenOrders: fmt(h.reserved, h.decimals), available: fmt(h.available, h.decimals) })),
          ordersToCancel: ids,
        },
      );
    }
    return fail(r.error, "refused", r.hint);
  }
  if (plan.handoff) return fail(cashLabel(plan.handoff), "refused");

  const allow = agentAllowlist(state, intent.action === "borrow");
  const encoded: `0x${string}`[] = [];
  for (const c of plan.calls) {
    if (!allow.has(c.address.toLowerCase())) return fail(`Stopped for safety: step "${c.label}" would call a contract outside the SaveEZ allowlist.`);
    try {
      encoded.push(encodeFunctionData({ abi: c.abi as Abi, functionName: c.functionName, args: (c.args ?? []) as readonly unknown[] }));
    } catch {
      return fail(`Could not encode step "${c.label}".`);
    }
  }
  if (encoded.length === 0) return fail("Nothing to sign for that request.");

  const steps = buildSteps(plan.calls, encoded, { wallet, vault: state.vault, predictedVault: state.predictedVault }).map((st) => ({ ...st, label: cashLabel(st.label) }));
  // Agents only ever get exact approvals. The shared builders never ask for "unlimited" (an existing
  // unlimited allowance is lowered to the exact amount), so this is a last line of defence.
  if (steps.some((st) => st.approves && !st.approves.exact)) {
    return fail("Stopped for safety: a step would approve an unlimited amount, and agents only prepare exact approvals.", "refused", "Set this up on the Invest page in the SaveEZ app.");
  }
  const transactions: UnsignedTx[] = steps.map((s) => ({ step: s.step, label: s.label, chainId: s.chainId, from: s.from, to: s.to, data: s.data, value: s.value }));
  const n = steps.length;
  const net = `${NETWORK_INFO.name} (chain id ${NETWORK_INFO.chainId})`;
  const gas = `Network gas, paid in ETH by the signing wallet on ${NETWORK_INFO.name}: ${n} transaction${n === 1 ? "" : "s"} (one batch if the wallet supports wallet_sendCalls). Usually a few cents.`;
  const saveezFee = cashLabel(plan.fee);

  const fees: Record<string, string> = { saveez: saveezFee, gas };
  const risks: string[] = [];
  const attested = opts.attested === true;
  // Audit C-05: on testnet the test tokens are not securities, so a missing attested flag does not stop signing.
  const confirmed = attested || !JURISDICTION_ENFORCED;
  const nextActions: string[] = [
    ...(opts.exit
      ? []
      : [
          confirmed
            ? `Check who is buying first. ${ATTESTATION_RULE}`
            : `Check who is buying first. This request did not include attested: true, so do not let the person sign yet. ${ATTESTATION_RULE} ${AGENT_IP_NOTE} If they confirm, call ${opts.tool ?? "this tool"} again with attested: true.`,
        ]),
    "Show the person `summary`, `fees`, `risks` and every step (what it calls and what it approves) and get a clear yes.",
    `Make sure the wallet is on ${net}.`,
    `Sign and send the ${n} step${n === 1 ? "" : "s"} in order, waiting for each to confirm, or send \`walletSendCalls\` as one EIP-5792 request if the wallet supports it.`,
  ];

  if (intent.action === "buy") {
    fees.saveezUsdg = "0";
    fees.saveezUsdc = "0"; // deprecated name of saveezUsdg
    fees.slippage = "Up to 1%: the buy reverts rather than fill below the minimum shown in the buy step.";
    risks.push("The price can move before the buy confirms. The buy reverts (only gas is lost) if it would return less than the minimum in the buy step.");
  } else if (intent.action === "recurring_buy") {
    const p = intent.params;
    const per = parseUsdc(p.usdc);
    const count = BigInt(p.buys);
    const total = per * count;
    const feePer = (per * SIP_FEE_BPS) / 10_000n;
    fees.saveezPerBuyUsdg = usd(feePer);
    fees.saveezTotalUsdg = usd(feePer * count);
    // Deprecated names of the two fields above, kept for older clients.
    fees.saveezPerBuyUsdc = fees.saveezPerBuyUsdg;
    fees.saveezTotalUsdc = fees.saveezTotalUsdg;
    fees.slippage = "Up to 1% below a fresh oracle price on each buy (set in the plan, checked on chain).";
    const asset = ASSETS.find((x) => x.symbol === p.asset);
    const others = stillToSpend(plansOf(state.positions), asset ? [asset.token] : []);
    const approval = steps.find((st) => st.approves)?.approves;
    const allowed = approval ? BigInt(approval.amountUnits) : total + others;
    risks.push(
      `The approval is set to exactly ${usd(allowed)} ${CASH_SYMBOL}: this plan's ${usd(per)} ${CASH_SYMBOL} x ${count} buys = ${usd(total)} ${CASH_SYMBOL}${others > 0n ? `, plus ${usd(others)} ${CASH_SYMBOL} that the wallet's other active plans still need (each per-buy amount x buys left)` : ""}. SaveEZ never asks for more than the plans need.${approval ? "" : " The wallet already allows exactly that, so there is no approval step."}`,
      `The plan ends by itself after its last buy (${count} in total). Cancel it any time to stop it sooner.`,
      state.keeperAllowed === false
        ? "The SaveEZ keeper is switched off for this wallet, so buys only run when the wallet owner (or an executor they approved) runs them, for example with Run now on the Invest page."
        : "The SaveEZ keeper runs each buy when it is due. It can only buy what the plan says, into the wallet's own vault. To opt out, switch it off in the SaveEZ app (Invest page, \"Who can run my buys\", SipRouter.setKeeperAllowed(false)); the owner or an approved executor can then run the buys.",
      `Each buy needs ${usd(per)} ${CASH_SYMBOL} in the wallet when it runs; a buy cannot run without it.`,
      "While the asset's price is too old (Robinhood stock prices hold still over weekends and market holidays) or the network is paused, a buy waits up to half an interval. After that this buy is skipped and the plan goes on with the next one.",
      "Prices move: buys at different prices is the point of a SIP, but the value can go down as well as up.",
    );
    if (state.walletUsdc < per) risks.unshift(`Right now the wallet holds ${usd(state.walletUsdc)} ${CASH_SYMBOL}, less than one buy (${usd(per)} ${CASH_SYMBOL}). Add ${CASH_SYMBOL} before the first buy.`);
  } else if (intent.action === "earn") {
    fees.saveezYearly = `${feeLabel(EARN_FEE_BPS)} a year of the amount earning, taken only from the interest`;
    risks.push("Interest is variable and not guaranteed.", `The ${CASH_SYMBOL} stays in the wallet's own vault and can be taken back any time.`, TESTNET_NOTE ? `${CASH_SYMBOL} is the SaveEZ test cash token, with no real value.` : `${CASH_SYMBOL} is issued by Paxos; its token contract has admin, pause and supply controls.`);
  } else {
    // Loan tools (docs/BORROW-BASKET.md).
    fees.saveezYearly = `${feeLabel(BORROW_FEE_BPS)} a year on the amount owed, built up per loan and paid first when that loan is repaid. No other SaveEZ fee.`;
    fees.interest = "Morpho interest, variable, paid to lenders; each stock's market has its own rate.";
    if (intent.action === "repay") {
      risks.push("Repaying is an exit: it is never blocked, even while a stock's price is paused. Each loan's SaveEZ fee is paid first, then the loan.");
    } else {
      risks.push(
        "Each stock is its own loan at Morpho (isolated markets). Collateral in one stock never protects a loan against another; the weakest loan is liquidated first if its stock falls far.",
        "If a loan is liquidated, part of that stock's collateral is sold to repay it, at a loss of roughly 7% to 11% of the collateral taken, depending on the market.",
        "Stocks do not trade at weekends: prices can jump at the Monday open. While prices are from the last market close, new borrowing is capped at Mid risk.",
        "No repayment date and no forced repayment. Repay any amount, any time.",
      );
      if (intent.action === "rebalance") risks.push("Moving a loan borrows on the other stocks to the wallet and repays the weakest loan from it in the same transaction: the wallet ends where it started, total debt rises only by the fee paid on the weakest loan.");
    }
  }
  if (intent.action !== "earn" && intent.action !== "repay") {
    risks.push("Robinhood stock tokens carry issuer controls: the issuer can pause a token, block an address or burn tokens from any address, including tokens held in a SaveEZ vault.");
  }
  risks.push("Nothing here is investment advice.");

  const followUp = plan.registerKeeper
    ? {
        description: "After the plan transaction confirms, tell the SaveEZ keeper about it so each buy runs on time. No signature or key is needed: the keeper re-checks the plan on the chain before every buy, and skips wallets that switched it off. Safe to repeat.",
        method: "POST" as const,
        url: `${site}/api/keeper/register`,
        body: { wallet, asset: plan.registerKeeper },
      }
    : undefined;
  if (followUp) nextActions.push(`After the last step confirms, POST ${followUp.url} with ${JSON.stringify(followUp.body)} so the buys run on time.`);
  nextActions.push(
    `Confirm with get_portfolio { "wallet": "${wallet}" }.`,
    `If the person changes anything, or after expiresAt, call ${opts.tool ?? "this tool"} again. Never edit a step's to, data, value or chainId.`,
  );

  return {
    ok: true,
    network: NETWORK_INFO,
    action: plan.action,
    title: cashLabel(plan.title),
    summary: `${cashLabel(plan.headline)} on ${net}. ${n} step${n === 1 ? "" : "s"} to sign. SaveEZ fee: ${saveezFee.replace(/^None: /, "none, ")}`,
    ...(opts.interpreted?.length ? { interpreted: opts.interpreted } : {}),
    destination: { kind: plan.destination.kind, ...(plan.destination.address ? { address: plan.destination.address } : {}) },
    rows: plan.rows.map((r) => ({ label: cashLabel(r.label), value: cashLabel(r.value) })),
    steps,
    walletSendCalls: walletSendCalls(steps),
    fees,
    risks,
    nextActions,
    review: reviewFor(intent, site, wallet),
    fee: saveezFee,
    notes: plan.notes.map(cashLabel),
    transactions,
    expiresAt: new Date(plan.expiresAt * 1000).toISOString(),
    expiresNote: "Amounts, approvals and the minimum price were checked against the chain when prepared. After expiresAt (about two minutes), prepare again rather than sign a stale step.",
    warning: SIGN_WARNING,
    jurisdiction: opts.exit
      ? { ...jurisdictionBlock(true), attested, exit: "Repaying is an exit: it never needs the attestation and is never blocked by the country check." }
      : jurisdictionBlock(attested),
    ...(followUp ? { followUp } : {}),
  };
}

