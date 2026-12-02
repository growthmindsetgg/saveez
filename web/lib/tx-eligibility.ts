import { decodeFunctionData, encodeFunctionData, erc20Abi, toFunctionSelector, toFunctionSignature, type Abi, type AbiFunction, type Hex } from "viem";
import { factoryAbi, giftBoxAbi, lendingAdapterAbi, payrollAbi, priceGuardAbi, routerAbi, sellRouterAbi, vaultAbi } from "./abis.ts";
import { ADDR, ASSETS, GIFT_BOX } from "./contracts.ts";
import { testUsdgFaucetAbi } from "./testnet-faucet.ts";
import type { Call } from "./useTx.ts";

/**
 * THE jurisdiction gate for every transaction the browser sends (useTx in lib/useTx.ts and the raw
 * Markets steps in components/markets/use-send-steps.ts call it right before the wallet opens), so no
 * page, chat card or new feature has to remember its own check.
 *
 * Each call is classified by its function selector (the signature `name(types)`), never by the page
 * it came from:
 * - "exit": takes money out, closes or switches something off (withdraw to your own wallet, repay,
 *   unlock, stop earning, cancel a plan, take a gift back, lower an approval, keeper opt-out, salary as
 *   cash). Selling is an exit too: a sale now, a limit sell order, filling one, cancelling or cleaning
 *   up orders, switching selling on or off for the vault (deployed SellRouter only) and the exact stock
 *   approval to SellRouter for a sale from the wallet. Never blocked, whatever the attestation or the
 *   country says (CLAUDE.md, Safety rules: "never block exits").
 * - "neutral": adds no stock exposure for the person signing (fee payouts, releasing a salary that is
 *   already funded and scheduled, the testnet tUSDG faucet). Never blocked.
 * - "entry": adds exposure or opens use of SaveEZ (buys, plans, approvals for them, deposits, earning,
 *   locking, borrowing, gifts sent or opened, sends to someone else, employer funding). Needs the
 *   self-attestation for the connected wallet (lib/attestation.ts) and a non-blocked /api/geo answer.
 * - Anything not in EXIT_RULES below, or that cannot be decoded, is an "entry": unknown calls fail closed.
 *
 * Employer payroll (decision): funding the treasury, creating a payday or a schedule, and switching a
 * schedule back on are "entry". They are business actions, but Payroll exists to run stock SIPs for the
 * team, and the business owner gives the same attestation on /start before choosing a Business
 * account, so the normal flow is unchanged. Pausing a schedule, withdrawing unallocated cash and
 * reclaiming unclaimed pay are exits. `runSchedule` (release a due payday) is neutral: it only moves
 * cash the employer already deposited for a schedule already set up, the keeper runs it anyway, and
 * employees press it on the Payday page to get paid.
 *
 * Selling (decision by the lead): a sale only reduces stock exposure, and SellRouter has no owner and
 * pays the cash only to the person's own vault or wallet, so selling is treated like withdraw and repay.
 * Switching the SellRouter keeper back on or approving a sell executor shares its selector with the
 * SipRouter (setKeeperAllowed(true), setExecutor(address,true)), so it stays an "entry".
 *
 * Salary claims: a claim with no SIP lines (or every line at 0) is an exit, so pay can always be taken
 * as cash. If the person's own emergency rule is active, Payroll still buys its share into loan
 * collateral; that rule was set while eligible, it only protects an existing loan, and switching it
 * off is itself an exit.
 *
 * Pure and free of React, so the rules are unit tested (lib/tx-eligibility.test.ts). It is a
 * safeguard, not proof: the attestation is a self-declaration and the country check reads an IP.
 *
 * Testnet (lib/network.ts JURISDICTION_ENFORCED false): Robinhood Chain testnet runs SaveEZ's own test
 * tokens, which are not securities, so the gate is kept but passes everything (`enforced: false`).
 * Mainnet is unchanged.
 */

export type TxKind = "exit" | "neutral" | "entry";
export type RawCall = { to: string; data: Hex; value?: bigint };
export type ClassifyContext = {
  /** The connected wallet. Withdrawals are exits only when they go back to it. */
  account?: string;
  /** Known current allowances, keyed by allowanceKey(token, spender). Lets a lowered approval count as an exit. */
  allowances?: ReadonlyMap<string, bigint>;
};
export type Verdict = { kind: TxKind; why: string };
export type Classified = Verdict & {
  /** The function signature, or "unknown". */
  fn: string;
  /** For an ERC-20 approve: what it approves (used for the batch rule and the allowance read). */
  approval?: { token: string; spender: string; amount: bigint };
};

type Rule = Verdict | ((args: readonly unknown[], ctx: ClassifyContext) => Verdict);

const same = (a: unknown, b: unknown) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
export const allowanceKey = (token: string, spender: string) => `${token.toLowerCase()}:${spender.toLowerCase()}`;

const exit = (why: string): Verdict => ({ kind: "exit", why });
const neutral = (why: string): Verdict => ({ kind: "neutral", why });
const entry = (why: string): Verdict => ({ kind: "entry", why });

/** The deployed SaveEZ SellRouter (never matches before it is deployed: the zero address is not a router). */
const isDeployedSellRouter = (a: unknown) => !/^0x0{40}$/i.test(ADDR.sellRouter) &&same(a, ADDR.sellRouter);
/** A listed stock token (the only tokens SellRouter sells). */
const isStockToken = (a: unknown) => ASSETS.some((x) => same(x.token, a));

/** Exit when `to` is the connected wallet; anything going to someone else is treated like a gift. */
const toSelf = (to: unknown, ctx: ClassifyContext, what: string): Verdict =>
  ctx.account && same(to, ctx.account) ? exit(`${what} to your own wallet`) : entry(`${what} to someone else (treated like a gift)`);

const allZero = (bps: unknown) => Array.isArray(bps) && bps.every((b) => Number(b) === 0);

/**
 * Every SaveEZ contract write (plus the ERC-20 calls the app sends), keyed by signature. Rows marked
 * "entry" are listed so the table is complete and reviewed; leaving one out would also mean "entry".
 * Same signature on two contracts (claimFees()) means the same thing on both.
 */
export const RULES: Readonly<Record<string, Rule>> = {
  // ---- ERC-20 (USDG and the stock tokens)
  // Special: amount 0 or not above the current allowance is an exit, and so is an approval that only
  // pays for repayments later in the same batch (amount <= what those repays take), and so is a stock
  // token approved to the deployed SellRouter (it only sells into the owner's own vault or wallet, and a
  // sale is an exit). Otherwise it is an approval for a buy, deposit or gift. (classifyRaw applies the
  // allowance and SellRouter rules and classifyCalls the repay rule: they know the token address.)
  "approve(address,uint256)": (args) => (args[1] === 0n ? exit("removes an approval") : entry("approval for a buy, deposit or gift")),
  "transfer(address,uint256)": entry("sends tokens to someone else (treated like a gift)"),
  "transferFrom(address,address,uint256)": entry("moves tokens to someone else"),

  // ---- VaultFactory
  "createVault(address)": entry("opens a vault, the first step to holding stock tokens"),

  // ---- SipRouter
  "invest(address,uint256,uint256)": entry("buys a stock token"),
  "setPlan(address,uint96,uint32,uint16,uint40,uint16)": entry("starts or changes a recurring plan"),
  "executePlan(address,address)": entry("runs a due recurring buy"),
  "cancelPlan(address)": exit("cancels a recurring plan"),
  // Same signatures on SellRouter (who may fill sell orders): switching off is an exit on both.
  "setKeeperAllowed(bool)": (a) => (a[0] === false ? exit("switches the keeper off (keeper opt-out)") : entry("lets the keeper run buys or fill orders again")),
  "setExecutor(address,bool)": (a) => (a[1] === false ? exit("removes an executor") : entry("approves an executor to run buys or fill orders")),
  "claimFees()": neutral("pays out fees already owed to the fee recipient"),

  // ---- EmployeeVault
  "withdraw(address,uint256,address)": (a, ctx) => toSelf(a[2], ctx, "withdraws from the vault"),
  "stopEarning(uint256,address)": (a, ctx) => toSelf(a[1], ctx, "stops earning and sends the cash"),
  "repay(address,uint256)": exit("repays a loan"),
  "removeCollateral(address,uint256)": exit("unlocks collateral"),
  "addCollateral(address,uint256)": entry("locks an asset as collateral to borrow against"),
  "borrow(address,uint256,uint256,address)": entry("borrows against stock tokens"),
  "depositStock(address,uint256)": entry("deposits stock tokens into the vault"),
  "depositStockAsCollateral(address,uint256)": entry("deposits stock tokens as collateral"),
  "earn(uint256)": entry("puts cash to work earning interest"),
  "setBorrowCapBps(uint16)": entry("changes how much can be borrowed"),
  "initialize(address)": entry("sets up a vault (factory only)"),
  "claimFees(address)": neutral("pays out fees already owed to the fee recipient"),
  // Selling: a standing permission for a sell router. Switching it off is always an exit. Switching it on is
  // an exit only for the deployed SaveEZ SellRouter, which can take free vault stock only for a sale the
  // owner set up and pays the cash only into the owner's own vault or wallet. Any other address could take
  // vault stock anywhere, so it is treated like a gift (entry).
  "setSellRouter(address,bool)": (a) =>
    a[1] === false
      ? exit("switches selling off for the vault")
      : isDeployedSellRouter(a[0])
        ? exit("switches selling on for the vault (the deployed SellRouter only: a sale is an exit)")
        : entry("lets another contract take vault stock (treated like a gift)"),
  // Called by the sell router itself in the middle of the person's own sale; the browser never sends it.
  "releaseForSale(address,uint256)": exit("releases free vault stock for the person's own sale (sell router only)"),

  // ---- SellRouter (no owner, no fee). Selling is an exit (decision by the lead): a sale reduces stock
  // exposure and the cash only ever goes to the person's own vault or wallet, like withdraw and repay.
  "sell(address,uint256,uint16,uint256,uint8,uint8)": exit("sells a stock token now (a sale is an exit; the cash goes only to your own vault or wallet)"),
  "placeOrder(address,uint128,uint128,uint16,uint40,uint8,uint8)": exit("places a limit sell order (a sale is an exit)"),
  // Sent by the person, the keeper or an executor they approved, to complete the person's own sale.
  "fillOrder(uint256)": exit("fills a limit sell order (the person's own sale, an exit)"),
  "cancelOrder(uint256)": exit("cancels a sell order"),
  "cancelOrders(uint256[])": exit("cancels sell orders"),
  "expireOrder(uint256)": exit("closes an expired sell order (moves nothing)"),
  "expireOrders(uint256[])": exit("closes expired sell orders (moves nothing)"),

  // ---- Test USDG (testnet only; TestnetUSDG in src/mocks/TestnetMocks.sol, ABI in lib/testnet-faucet.ts)
  "faucet()": neutral("mints free test cash to your own wallet; buys nothing and has no real value"),
  // Special: classified by its inner calls (classifyRaw).
  "multicall(bytes[])": entry("vault batch"),

  // ---- Payroll (employee side)
  "claim(uint256,address,uint256)": entry("claims salary with the saved every-payday plan, which may buy"),
  "claimMany(uint256,address,uint256[])": (a) =>
    Array.isArray(a[2]) && a[2].length === 0 ? exit("claims salary as cash (no plan lines)") : entry("claims salary and buys with the saved plan"),
  "claimWithSip(uint256,address,address,uint16,uint256)": (a) => (Number(a[3]) === 0 ? exit("claims salary as cash") : entry("claims salary and buys a stock token")),
  "claimWithSipMany(uint256,address,address[],uint16[],uint256[])": (a) =>
    allZero(a[3]) ? exit("claims salary as cash") : entry("claims salary and buys stock tokens"),
  "setSipPlan(address,uint16)": (a) => (Number(a[1]) === 0 ? exit("turns off the every-payday plan") : entry("saves an every-payday plan")),
  "setSipPlanMany(address[],uint16[])": (a) => (allZero(a[1]) ? exit("turns off the every-payday plan") : entry("saves an every-payday plan")),
  "setEmergencyRule(address,uint16,uint256,uint16)": (a) => (Number(a[1]) === 0 ? exit("turns off the emergency rule") : entry("saves an emergency rule that buys collateral")),
  "runSchedule(uint256)": neutral("releases a salary that is already funded and scheduled; buys nothing"),
  "executeSip(address,address,uint256,uint256,bool,bool)": entry("payroll buy (contract only)"),

  // ---- Payroll (employer side, see the decision above)
  "deposit(uint256)": entry("funds the payroll treasury (business action)"),
  "depositAndCreateRun(uint256,address[],uint256[])": entry("funds and creates a payday (business action)"),
  "createRun(address[],uint256[])": entry("creates a payday (business action)"),
  "createSchedule(address[],uint256[],uint32,uint40)": entry("sets up recurring pay (business action)"),
  "setScheduleActive(uint256,bool)": (a) => (a[1] === false ? exit("pauses recurring pay") : entry("switches recurring pay back on (business action)")),
  "withdrawUnallocated(uint256)": exit("takes unallocated treasury cash back"),
  "reclaim(uint256,address)": exit("takes unclaimed pay back"),

  // ---- GiftBox
  "create(address,uint96,uint40,uint8,address[],uint16[])": entry("sends a gift box of stock tokens"),
  "open(uint256,uint16,address[],uint16[])": entry("opens a gift: buys stock tokens into your vault"),
  "decline(uint256)": exit("declines a gift (the cash goes back)"),
  "revoke(uint256)": exit("takes a gift back"),
  "refundExpired(uint256)": exit("refunds an expired gift to its sender"),

  // ---- MorphoLendingAdapter (vaults call it, the browser does not; listed so the table is complete)
  "accrue()": neutral("updates loan interest"),
  "borrow(uint256,address)": entry("borrows"),
  "supplyCollateral(uint256)": entry("supplies collateral"),
  "repay(uint256)": exit("repays a loan"),
  "repayAll()": exit("repays a loan in full"),
  "withdrawCollateral(uint256,address)": exit("withdraws collateral"),
};

/** The ABIs SaveEZ sends from the browser (mocks are fork-only and never deployed, so they are left out: unknown = entry). */
export const PRODUCTION_ABIS: Readonly<Record<string, Abi>> = {
  erc20: erc20Abi as Abi,
  factory: factoryAbi as Abi,
  router: routerAbi as Abi,
  vault: vaultAbi as Abi,
  payroll: payrollAbi as Abi,
  giftBox: giftBoxAbi as Abi,
  lendingAdapter: lendingAdapterAbi as Abi,
  priceGuard: priceGuardAbi as Abi,
  // Testnet only: the tUSDG faucet. No mainnet contract has it; listed so the faucet button is "neutral".
  testUsdgFaucet: testUsdgFaucetAbi as Abi,
  sellRouter: sellRouterAbi as Abi,
};

/** Every state-changing function of an ABI. */
export const writeFunctions = (abi: Abi): AbiFunction[] =>
  abi.filter((x): x is AbiFunction => x.type === "function" && x.stateMutability !== "view" && x.stateMutability !== "pure");

/** selector -> { signature, ABI item }, built from the production ABIs. */
const BY_SELECTOR: ReadonlyMap<string, { sig: string; item: AbiFunction }> = (() => {
  const m = new Map<string, { sig: string; item: AbiFunction }>();
  for (const abi of Object.values(PRODUCTION_ABIS))
    for (const item of writeFunctions(abi)) {
      const sig = toFunctionSignature(item);
      m.set(toFunctionSelector(item).toLowerCase(), { sig, item });
    }
  return m;
})();

const UNKNOWN: Classified = { kind: "entry", why: "unknown call: needs eligibility", fn: "unknown" };

/** Classifies one raw call ({ to, data, value }) by its selector. */
export function classifyRaw(call: RawCall, ctx: ClassifyContext = {}): Classified {
  if (call.value && call.value > 0n) return { ...UNKNOWN, why: "sends ETH" };
  const data = typeof call.data === "string" ? call.data : "0x";
  const hit = BY_SELECTOR.get(data.slice(0, 10).toLowerCase());
  if (!hit) return UNKNOWN;
  let args: readonly unknown[];
  try {
    args = (decodeFunctionData({ abi: [hit.item], data }).args ?? []) as readonly unknown[];
  } catch {
    return { ...UNKNOWN, fn: hit.sig, why: "could not read the call" };
  }
  if (hit.sig === "multicall(bytes[])") {
    const inner = Array.isArray(args[0]) ? (args[0] as Hex[]) : [];
    if (inner.length === 0) return { kind: "entry", why: "empty vault batch", fn: hit.sig };
    // The vault runs each inner call on itself: classify each; the batch is an exit only if all are.
    const parts = inner.map((d) => classifyRaw({ to: call.to, data: d }, ctx));
    const worst = parts.find((p) => p.kind === "entry") ?? parts.find((p) => p.kind === "neutral") ?? parts[0];
    return { kind: worst.kind, why: `vault batch: ${parts.map((p) => p.why).join("; ")}`, fn: hit.sig };
  }
  const rule = RULES[hit.sig];
  if (!rule) return { ...UNKNOWN, fn: hit.sig };
  const verdict = typeof rule === "function" ? rule(args, ctx) : rule;
  if (hit.sig === "approve(address,uint256)") {
    const approval = { token: call.to, spender: String(args[0]), amount: args[1] as bigint };
    if (verdict.kind === "entry" && isDeployedSellRouter(approval.spender) && isStockToken(approval.token)) {
      return { kind: "exit", why: "approves a stock token to SellRouter for your own sale (a sale is an exit)", fn: hit.sig, approval };
    }
    if (verdict.kind === "entry") {
      const current = ctx.allowances?.get(allowanceKey(approval.token, approval.spender));
      if (current !== undefined && approval.amount <= current) return { kind: "exit", why: "lowers an approval", fn: hit.sig, approval };
    }
    return { ...verdict, fn: hit.sig, approval };
  }
  return { ...verdict, fn: hit.sig };
}

/** A useTx call as raw calldata. A call that cannot be encoded becomes an unknown call (entry). */
export function toRaw(call: Pick<Call, "address" | "abi" | "functionName" | "args">): RawCall {
  try {
    return { to: call.address, data: encodeFunctionData({ abi: call.abi as Abi, functionName: call.functionName, args: call.args ?? [] }) };
  } catch {
    return { to: call.address, data: "0x" };
  }
}

/** The repay function an approval may pay for (EmployeeVault.repay), and the argument that holds the amount. */
const REPAY_AMOUNT_ARG: Readonly<Record<string, number>> = { "repay(address,uint256)": 1 };

/**
 * Vault calls that may sit next to repayments in the same vault batch without changing what an approval pays
 * for: they pull nothing from the caller, so the approved USDG can still only go to the repayments. Only
 * unlocking ("Repay this loan and unlock", lib/borrow-legs.ts repayAndUnlockCalls) and a withdrawal to the
 * person's own wallet (an exit by the withdraw rule). Anything else (a borrow, earn, a deposit) keeps the
 * approval an entry.
 */
const PULLS_NOTHING = new Set(["removeCollateral(address,uint256)", "withdraw(address,uint256,address)"]);

/**
 * SaveEZ and token contracts that are never a person's vault. The repay rule never applies to them:
 * a vault repay selector sent to, say, the SipRouter would revert there, while the approval before
 * it would already be granted on a wallet that sends steps one by one (audit D-W-04).
 */
const NOT_A_VAULT: ReadonlySet<string> = new Set(
  [ADDR.cash, ADDR.router, ADDR.payroll, ADDR.factory, ADDR.morpho, ADDR.swap, ADDR.sellRouter, ADDR.priceGuard, GIFT_BOX, ...ASSETS.flatMap((a) => [a.token, a.adapter, a.feed])]
    .filter((a): a is `0x${string}` => typeof a === "string" && !/^0x0{40}$/i.test(a))
    .map((a) => a.toLowerCase()),
);

/**
 * What the repayments in one call to `spender` take at most, or null when the call is anything else.
 * Looks inside a vault batch (multicall(bytes[])): every inner call must be a repay. Static: no
 * network, decoded from the calldata only.
 */
function repayTotal(call: RawCall, ctx: ClassifyContext = {}, inBatch = false): bigint | null {
  if (call.value && call.value > 0n) return null;
  const data = typeof call.data === "string" ? call.data : "0x";
  const hit = BY_SELECTOR.get(data.slice(0, 10).toLowerCase());
  if (!hit) return null;
  let args: readonly unknown[];
  try {
    args = (decodeFunctionData({ abi: [hit.item], data }).args ?? []) as readonly unknown[];
  } catch {
    return null;
  }
  if (hit.sig === "multicall(bytes[])") {
    const inner = Array.isArray(args[0]) ? (args[0] as Hex[]) : [];
    if (inner.length === 0) return null;
    let sum = 0n;
    let repays = 0;
    for (const d of inner) {
      const part = repayTotal({ to: call.to, data: d }, ctx, true);
      if (part === null) return null;
      if (part > 0n) repays++;
      sum += part;
    }
    // At least one repayment: an unlock alone is no reason to approve anything.
    return repays > 0 ? sum : null;
  }
  // Inside a vault batch, an unlock or a withdrawal to the person's own wallet pulls nothing (counts 0).
  if (inBatch && PULLS_NOTHING.has(hit.sig)) return classifyRaw(call, ctx).kind === "exit" ? 0n : null;
  const i = REPAY_AMOUNT_ARG[hit.sig];
  if (i === undefined || typeof args[i] !== "bigint") return null;
  return args[i] as bigint;
}

/**
 * Classifies a batch in order. Repay rule for approvals (audit D-W-04): an approval is an exit when
 * its spender is not a known non-vault contract, every later call to that spender is a vault
 * repayment (directly or inside a vault batch, where an unlock or a withdrawal to the person's own wallet may sit
 * next to the repayments: they pull nothing), and the approved amount is at most what those
 * repayments take (for example USDG approved to the vault, then vault.repay). Anything else paired with an approval (a cancel, a withdrawal) does not make it an
 * exit: it is an exit only if it does not raise the current allowance, which checkTxEligibility reads.
 */
export function classifyCalls(calls: readonly RawCall[], ctx: ClassifyContext = {}): Classified[] {
  const out = calls.map((c) => classifyRaw(c, ctx));
  return out.map((c, i) => {
    if (c.kind !== "entry" || !c.approval) return c;
    if (NOT_A_VAULT.has(c.approval.spender.toLowerCase())) return c;
    const uses = calls.slice(i + 1).filter((x) => same(x.to, c.approval!.spender));
    if (uses.length === 0) return c;
    let repaid = 0n;
    for (const u of uses) {
      const r = repayTotal(u, ctx);
      if (r === null) return c;
      repaid += r;
    }
    if (c.approval.amount <= repaid) return { ...c, kind: "exit", why: "approval that only pays for a repayment" };
    return c;
  });
}

export const needsEligibility = (calls: readonly RawCall[], ctx: ClassifyContext = {}) => classifyCalls(calls, ctx).some((c) => c.kind === "entry");

// ---- the gate

export type BlockReason = "attestation" | "country" | "country-unknown" | "country-undetermined" | "site-config" | "approval-unknown";
export type EligibilityBlock = { reason: BlockReason; message: string };

export const ELIGIBILITY_MESSAGES: Readonly<Record<BlockReason, string>> = {
  attestation:
    "Before you buy, start a plan, borrow, earn or send a gift, confirm you are not a US person and not in a restricted country. It takes a few seconds on the start page. Nothing was sent. Selling, withdrawing and repaying never need it.",
  country:
    "Buying, new plans, borrowing, earning and gifts are off in your country. Nothing was sent. You can still sell, withdraw, repay, unlock, stop earning, cancel plans and orders, and claim salary as cash.",
  "country-unknown":
    "We could not check your country just now, so nothing was sent. Try again in a moment. Selling, withdrawing, repaying and cancelling plans still work.",
  "country-undetermined":
    "SaveEZ could not tell which country you are in (a VPN, proxy or Tor hides it), so buying, new plans, borrowing, earning and gifts are off for now. Nothing was sent. You can still sell, withdraw, repay, unlock, stop earning, cancel plans and orders, and claim salary as cash.",
  "site-config":
    "This SaveEZ site is not set up to check visitors' country yet, so buying, new plans, borrowing, earning and gifts are off. Nothing was sent. Selling, withdrawing, repaying and cancelling plans still work.",
  "approval-unknown":
    "We could not read your current approval to confirm this only lowers it, so nothing was sent. Try again in a moment.",
};

/** The /api/geo answer. `reason` tells a listed country from an unknown one or a site that is not set up. */
export type GeoResult = { blocked: boolean; reason?: "country" | "unknown" | "config"; message?: string };
export type EligibilityDeps = {
  /** The connected wallet. */
  account: string | undefined;
  /** hasAttested from lib/attestation.ts, read at click time. */
  attested: (account: string) => boolean;
  /** The /api/geo answer. A failure counts as "could not check" (fail closed for entries only). */
  geo: () => Promise<GeoResult>;
  /** Reads an ERC-20 allowance of `account`, so a lowered approval can pass as an exit. Optional. */
  allowance?: (token: string, spender: string) => Promise<bigint>;
  /**
   * Whether the gate may block at all. useTxEligibility passes lib/network.ts JURISDICTION_ENFORCED:
   * false only on the Robinhood Chain testnet (test tokens are not securities), true on mainnet.
   * Missing means true (fail closed), so a caller that forgets it keeps the mainnet rules.
   */
  enforced?: boolean;
};

/**
 * Null when the calls may be sent; otherwise why not. Exits and neutral calls never wait for anything:
 * a batch of only those returns null before storage or the network is touched.
 */
export async function checkTxEligibility(calls: readonly RawCall[], deps: EligibilityDeps): Promise<EligibilityBlock | null> {
  // Testnet: the rules stay in place but block nothing (deps.enforced === false, see EligibilityDeps).
  if (deps.enforced === false) return null;
  const ctx: ClassifyContext = { account: deps.account };
  let classified = classifyCalls(calls, ctx);
  if (!classified.some((c) => c.kind === "entry")) return null;

  const attested = !!deps.account && deps.attested(deps.account);
  let geo: GeoResult | "unknown";
  try {
    geo = await deps.geo();
  } catch {
    geo = "unknown";
  }
  let block: EligibilityBlock | null = null;
  if (geo !== "unknown" && geo.blocked) {
    const reason: BlockReason = geo.reason === "config" ? "site-config" : geo.reason === "unknown" ? "country-undetermined" : "country";
    block = { reason, message: ELIGIBILITY_MESSAGES[reason] };
  }
  else if (!attested) block = { reason: "attestation", message: ELIGIBILITY_MESSAGES.attestation };
  else if (geo === "unknown") block = { reason: "country-unknown", message: ELIGIBILITY_MESSAGES["country-unknown"] };
  if (!block) return null;

  // Not eligible: an approval may still be an exit if it lowers what is already approved.
  const pending = classified.filter((c) => c.kind === "entry" && c.approval).map((c) => c.approval!);
  if (pending.length > 0 && deps.allowance && pending.length === classified.filter((c) => c.kind === "entry").length) {
    const allowances = new Map<string, bigint>();
    const unread = new Set<string>();
    for (const a of pending) {
      try {
        allowances.set(allowanceKey(a.token, a.spender), await deps.allowance(a.token, a.spender));
      } catch {
        unread.add(allowanceKey(a.token, a.spender)); // unknown allowance: the approval stays an entry
      }
    }
    classified = classifyCalls(calls, { ...ctx, allowances });
    if (!classified.some((c) => c.kind === "entry")) return null;
    // Only approvals are left and one could not be read (for example "cancel a plan, then lower the
    // approval" while the RPC is down): say so instead of claiming the person is not eligible.
    const left = classified.filter((c) => c.kind === "entry");
    if (left.every((c) => c.approval && unread.has(allowanceKey(c.approval.token, c.approval.spender))))
      return { reason: "approval-unknown", message: ELIGIBILITY_MESSAGES["approval-unknown"] };
  }
  return block;
}
