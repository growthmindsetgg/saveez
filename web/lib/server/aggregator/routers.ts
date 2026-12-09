import { decodeFunctionData, encodeFunctionData, erc20Abi, parseAbi } from "viem";
import { BodyTooLargeError, readCapped, THIRD_PARTY_FETCH } from "./body.ts";
import { ROBINHOOD, type FetchLike } from "./issuers.ts";
import { LIVE_MAX_AGE_HOURS } from "./prices.ts";
import { AggregatorError, type Address, type Hex, type RefPrice, type RobinhoodToken, type RouterId, type RouterQuote, type VenueKind } from "./types.ts";

/**
 * Trading venues for USDG -> Robinhood stock token on Robinhood Chain (4663).
 *
 * Build (checked transactions): KyberSwap (primary, path slug "robinhood") and Velora/ParaSwap
 * (fallback, network=4663). Every built transaction is decoded here and refused unless it goes to the
 * pinned router, pays from USDG, spends exactly the asked amount, sends to the asked recipient,
 * enforces our minimum output, and every other security-relevant field matches the values pinned
 * from real Robinhood Chain builds (executor, permit, flags, fee and partner fields, ETH value).
 * Compare only: OpenOcean, LI.FI and Relay (no key needed; a key raises their rate limits), 0x and
 * 1inch (need a key), and the pinned direct Uniswap v3 and v4 pools (quoted on-chain, see
 * onchain.ts). Compare-only venues never build a transaction: their route objects and calldata are
 * dropped. Venue error text is never passed on.
 */

export const CHAIN_ID = ROBINHOOD.chainId;
export const USDG: Address = ROBINHOOD.usdg;
export const USDG_DECIMALS = 6;

/**
 * KyberSwap MetaAggregationRouterV2 on Robinhood Chain: `routerAddress` in every recorded KyberSwap
 * answer (fixtures/kyber-*.json, 2026-11-29) and in docs/robinhood-assets.json. Code present on
 * chain (fixtures/router-code-check.json). Its bytecode differs from the Base deployment at the
 * same address; the verified source was not readable (explorer behind a Cloudflare check).
 */
export const KYBER_ROUTER: Address = "0x6131B5fae19EA4f9D964eAc0408E4408b66337b5";
/**
 * Velora/ParaSwap Augustus v6.2 on Robinhood Chain (`contractAddress` and `to` in every recorded
 * Velora answer, and docs/robinhood-assets.json). It is also the spender in v6. Code present.
 */
export const PARASWAP_AUGUSTUS: Address = "0x6A000F20005980200259B80c5102003040001068";
/** Placeholder taker for quote-only APIs that insist on an address. Never receives anything. */
const QUOTE_TAKER: Address = "0x000000000000000000000000000000000000dEaD";

export const ROUTER_NAMES: Record<RouterId, string> = {
  kyberswap: "KyberSwap",
  paraswap: "Velora (ParaSwap)",
  openocean: "OpenOcean",
  lifi: "LI.FI",
  relay: "Relay",
  "0x": "0x",
  "1inch": "1inch",
  "uniswap-v3": "Uniswap v3 pool",
  "uniswap-v4": "Uniswap v4 pool",
};
export const ROUTER_KIND: Record<RouterId, VenueKind> = {
  kyberswap: "aggregator",
  paraswap: "aggregator",
  openocean: "aggregator",
  lifi: "aggregator",
  relay: "aggregator",
  "0x": "aggregator",
  "1inch": "aggregator",
  "uniswap-v3": "pool",
  "uniswap-v4": "pool",
};

export type RouterEnv = {
  KYBERSWAP_CLIENT_ID?: string;
  LIFI_API_KEY?: string;
  RELAY_API_KEY?: string;
  ZEROX_API_KEY?: string;
  ONEINCH_API_KEY?: string;
};

/** A quote plus the venue's own route object, which the build call needs. Never sent to the browser. */
export type InternalQuote = RouterQuote & { route?: unknown };

export type QuoteRequest = { token: Address; decimals: number; usdgIn: bigint };

/**
 * Quotes the pinned direct pools for a token on-chain (Uniswap QuoterV2 and V4Quoter, eth_call).
 * undefined: the token has no such pool. null: the call reverted or failed.
 */
export type PoolQuoter = (p: { token: RobinhoodToken; usdgIn: bigint }) => Promise<{ v3?: bigint | null; v4?: bigint | null }>;

const eq = (a: unknown, b: string) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();
const TIMEOUT = 6000;

/**
 * A refusal or failure written by SaveEZ itself. Venue answers never reach users or agents as text
 * (audit A-05): every message that leaves this module is one of ours.
 */
export class RouterCheckError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RouterCheckError";
  }
}

/** USDG paid per whole token: usdgIn / tokensOut, with each side in its own decimals. */
export function effPrice(usdgIn: bigint, amountOut: bigint, decimals: number): number {
  if (amountOut <= 0n) return Number.POSITIVE_INFINITY;
  const e8 = (usdgIn * 10n ** BigInt(decimals) * 10n ** 8n) / (amountOut * 10n ** BigInt(USDG_DECIMALS));
  return Number(e8) / 1e8;
}

function fail(router: RouterId, usdgIn: bigint, reason: string, buildable = false): InternalQuote {
  return { router, routerName: ROUTER_NAMES[router], kind: ROUTER_KIND[router], ok: false, reason, usdgIn: usdgIn.toString(), buildable };
}

/** Highest network cost (USD) shown for one swap on Robinhood Chain; anything above is treated as unknown. */
export const MAX_GAS_USD = 50;

/**
 * A venue's network cost estimate in USD, display only: never used to rank routes or to set a
 * minimum. Plain numbers only (a venue's text is never read); anything else, or out of range, is unknown.
 */
export function gasUsdOf(v: unknown): number | undefined {
  if (typeof v !== "string" && typeof v !== "number") return undefined;
  if (typeof v === "string" && !/^\d{1,6}(\.\d{1,30})?$/.test(v)) return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= MAX_GAS_USD ? n : undefined;
}

function okQuote(router: RouterId, q: QuoteRequest, out: bigint, buildable: boolean, feeNote: string, route?: unknown, extra: { gasUsd?: number } = {}): InternalQuote {
  if (out <= 0n) return fail(router, q.usdgIn, "No route", buildable);
  return {
    router,
    routerName: ROUTER_NAMES[router],
    kind: ROUTER_KIND[router],
    ok: true,
    usdgIn: q.usdgIn.toString(),
    amountOut: out.toString(),
    effPrice: effPrice(q.usdgIn, out, q.decimals),
    buildable,
    feeNote,
    ...(extra.gasUsd !== undefined ? { gasUsd: extra.gasUsd } : {}),
    route,
  };
}

function toBig(v: unknown): bigint | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v);
  return /^\d{1,78}$/.test(s) ? BigInt(s) : null;
}

/** Largest venue answer read (recorded quotes and builds are about 10 KB). */
const MAX_ROUTER_BYTES = 1_000_000;

/** One venue call: never follows a redirect and never reads more than MAX_ROUTER_BYTES (audit D-W-08). */
async function getJson(fetchImpl: FetchLike, url: string, init?: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, { ...init, ...THIRD_PARTY_FETCH, signal: AbortSignal.timeout(TIMEOUT) });
  } catch {
    throw new RouterCheckError("Router did not answer");
  }
  let body: unknown = null;
  try {
    body = JSON.parse(await readCapped(res, MAX_ROUTER_BYTES));
  } catch (e) {
    if (e instanceof BodyTooLargeError) throw new RouterCheckError("Router answer too large");
    body = null;
  }
  // The venue's own error text is never passed on (A-05): it is third-party text.
  if (!res.ok) throw new RouterCheckError(res.status === 400 || res.status === 404 ? "No route" : res.status === 429 ? "Router busy" : "Router error");
  return body;
}

/** Only SaveEZ's own messages are shown; anything else becomes a fixed string. */
const errText = (e: unknown) => (e instanceof RouterCheckError ? e.message : "Router error");

/* ---------------------------------------------------------------------------------------------
   KyberSwap
--------------------------------------------------------------------------------------------- */

const KYBER = "https://aggregator-api.kyberswap.com/robinhood/api/v1";
const kyberHeaders = (env: RouterEnv) => ({ "x-client-id": env.KYBERSWAP_CLIENT_ID || "saveez", accept: "application/json" });

type KyberRouteSummary = { tokenIn: string; tokenOut: string; amountIn: string; amountOut: string; gasUsd?: string; extraFee?: { feeAmount?: string } };

export function parseKyberQuote(json: unknown, q: QuoteRequest): InternalQuote {
  const body = json as { code?: number; data?: { routeSummary?: KyberRouteSummary; routerAddress?: string } };
  const rs = body?.data?.routeSummary;
  if (body?.code !== 0 || !rs) return fail("kyberswap", q.usdgIn, "No route", true);
  if (!eq(rs.tokenIn, USDG) || !eq(rs.tokenOut, q.token) || toBig(rs.amountIn) !== q.usdgIn) return fail("kyberswap", q.usdgIn, "Route does not match the request", true);
  if (!eq(body.data?.routerAddress, KYBER_ROUTER)) return fail("kyberswap", q.usdgIn, "Unexpected router address", true);
  const out = toBig(rs.amountOut);
  if (out === null) return fail("kyberswap", q.usdgIn, "Bad amount", true);
  // A route that carries an extra fee is refused at build time anyway; the amount is never echoed.
  const fee = rs.extraFee?.feeAmount ? "The router reports an extra fee on this route." : "No router fee. Pool fees are in the price.";
  return okQuote("kyberswap", q, out, true, fee, rs, { gasUsd: gasUsdOf(rs.gasUsd) });
}

export async function kyberQuote(q: QuoteRequest, fetchImpl: FetchLike, env: RouterEnv): Promise<InternalQuote> {
  try {
    const url = `${KYBER}/routes?tokenIn=${USDG}&tokenOut=${q.token}&amountIn=${q.usdgIn}`;
    return parseKyberQuote(await getJson(fetchImpl, url, { headers: kyberHeaders(env) }), q);
  } catch (e) {
    return fail("kyberswap", q.usdgIn, errText(e), true);
  }
}

export const KYBER_ABI = parseAbi([
  "struct SwapDescriptionV2 { address srcToken; address dstToken; address[] srcReceivers; uint256[] srcAmounts; address[] feeReceivers; uint256[] feeAmounts; address dstReceiver; uint256 amount; uint256 minReturnAmount; uint256 flags; bytes permit; }",
  "struct SwapExecutionParams { address callTarget; address approveTarget; bytes targetData; SwapDescriptionV2 desc; bytes clientData; }",
  "function swap(SwapExecutionParams execution) payable returns (uint256 returnAmount, uint256 gasUsed)",
]);

export type BuildRequest = {
  token: Address;
  decimals: number;
  usdgIn: bigint;
  minOut: bigint;
  sender: Address;
  recipient: Address;
  /** The venue's own quoted output for this route, when known (checked against Velora's quotedAmount). */
  quoteOut?: bigint;
};
export type BuiltSwap = { to: Address; data: Hex; value: "0"; spender: Address; minReturn: bigint; expectedOut: bigint };

/**
 * Values pinned from real KyberSwap builds on Robinhood Chain (fixtures kyber-build-aapl-1000usdg,
 * kyber-build-aapl-100usdg and kyber-build-tsm-1000usdg, 2026-11-29: all three use this executor,
 * no approve target, flags 0x200, no permit, no fees). Anything else is refused (fails closed). Add
 * a new executor only after reading its verified source.
 */
export const KYBER_EXECUTORS: ReadonlySet<string> = new Set(["0x8f10b468b06c6fd214b65f87778827f7d113f996"]);
/** The only flag bit seen in real builds. Partial fill, extra ETH, fee and burn flags are refused. */
export const KYBER_ALLOWED_FLAGS = 0x200n;
const MAX_CLIENT_DATA_BYTES = 2048;

function decodeOrRefuse<T>(fn: () => T): T {
  try {
    return fn();
  } catch {
    throw new RouterCheckError("The swap calldata could not be decoded");
  }
}

/**
 * Checks KyberSwap build output against what was asked, field by field (audit A-02). Throws a
 * RouterCheckError on any mismatch. Pinned: router, executor (callTarget), no approve target, USDG
 * goes only to the executor and sums to exactly the amount, no fees, no permit, known flags only,
 * ETH value 0, token in/out, amount, recipient and our minimum.
 */
export function checkKyberBuild(json: unknown, b: BuildRequest): BuiltSwap {
  const body = json as { code?: number; data?: { data?: string; routerAddress?: string; transactionValue?: string; amountOut?: string } };
  const d = body?.data;
  if (body?.code !== 0 || !d?.data || !/^0x[0-9a-fA-F]*$/.test(d.data)) throw new RouterCheckError("KyberSwap could not build the swap");
  if (!eq(d.routerAddress, KYBER_ROUTER)) throw new RouterCheckError("KyberSwap answered with an unexpected router");
  if (toBig(d.transactionValue ?? "0") !== 0n) throw new RouterCheckError("KyberSwap asked for ETH with a USDG swap");
  const decoded = decodeOrRefuse(() => decodeFunctionData({ abi: KYBER_ABI, data: d.data as Hex }));
  if (decoded.functionName !== "swap") throw new RouterCheckError("KyberSwap built an unexpected function");
  const exec = decoded.args[0];
  const desc = exec.desc;
  if (!eq(desc.srcToken, USDG)) throw new RouterCheckError("Swap does not pay with USDG");
  if (!eq(desc.dstToken, b.token)) throw new RouterCheckError("Swap buys a different token");
  if (desc.amount !== b.usdgIn) throw new RouterCheckError("Swap spends a different amount");
  if (!eq(desc.dstReceiver, b.recipient)) throw new RouterCheckError("Swap sends to a different address");
  if (desc.feeReceivers.length > 0 || desc.feeAmounts.length > 0) throw new RouterCheckError("Swap carries an extra fee");
  if (!KYBER_EXECUTORS.has(exec.callTarget.toLowerCase())) throw new RouterCheckError("Swap uses an unknown executor");
  if (!/^0x0{40}$/i.test(exec.approveTarget)) throw new RouterCheckError("Swap asks the router to approve another contract");
  if (desc.srcReceivers.length === 0 || desc.srcReceivers.length !== desc.srcAmounts.length) throw new RouterCheckError("Swap pays USDG in an unexpected way");
  if (desc.srcReceivers.some((r) => !eq(r, exec.callTarget))) throw new RouterCheckError("Swap pays USDG to someone other than the executor");
  if (desc.srcAmounts.reduce((a, x) => a + x, 0n) !== desc.amount) throw new RouterCheckError("Swap pulls a different amount of USDG");
  if (desc.permit !== "0x") throw new RouterCheckError("Swap carries a permit");
  if ((desc.flags & ~KYBER_ALLOWED_FLAGS) !== 0n) throw new RouterCheckError("Swap carries unexpected flags");
  if ((exec.clientData.length - 2) / 2 > MAX_CLIENT_DATA_BYTES) throw new RouterCheckError("Swap carries unexpected data");
  if (desc.minReturnAmount < b.minOut) throw new RouterCheckError("Swap minimum is below the safe minimum");
  return { to: KYBER_ROUTER, data: d.data as Hex, value: "0", spender: KYBER_ROUTER, minReturn: desc.minReturnAmount, expectedOut: b.quoteOut ?? desc.minReturnAmount };
}

/** Slippage in bps that makes the router's own minimum at least `minOut` (rounded down). */
export function toleranceBps(quoteOut: bigint, minOut: bigint): number {
  if (quoteOut <= 0n || minOut >= quoteOut) return 0;
  return Number(((quoteOut - minOut) * 10_000n) / quoteOut);
}

export async function kyberBuild(route: unknown, quoteOut: bigint, b: BuildRequest, fetchImpl: FetchLike, env: RouterEnv): Promise<BuiltSwap> {
  const json = await getJson(fetchImpl, `${KYBER}/route/build`, {
    method: "POST",
    headers: { ...kyberHeaders(env), "content-type": "application/json" },
    body: JSON.stringify({
      routeSummary: route,
      sender: b.sender,
      recipient: b.recipient,
      // KyberSwap applies this to its refreshed amount, which can be a unit lower than the quote,
      // so keep 1 bps of margin above our minimum. checkKyberBuild still verifies the result.
      slippageTolerance: Math.max(0, toleranceBps(quoteOut, b.minOut) - 1),
      skipSimulateTx: true,
      source: env.KYBERSWAP_CLIENT_ID || "saveez",
    }),
  });
  return checkKyberBuild(json, b);
}

/* ---------------------------------------------------------------------------------------------
   Velora / ParaSwap (Augustus v6.2)
--------------------------------------------------------------------------------------------- */

const PARASWAP = "https://api.paraswap.io";
/**
 * Asked on every Velora quote and build (audit D-W-05): SaveEZ names itself as the partner with a
 * zero partner fee. Without it Velora uses its default partner word, which carries a 1 bps fee taken
 * AFTER Augustus checks `toAmount`, so delivery could land 1 bps under SaveEZ's minimum. Verified on
 * Robinhood Chain (network 4663) on 2026-11-29: /prices answers partnerFee 0, and /transactions
 * encodes partnerAndFee = 1 << 92 (no partner address, fee field 0); fixtures
 * paraswap-price-aapl-100usdg-nofee.json and paraswap-build-aapl-100usdg-nofee.json.
 */
export const PARASWAP_PARTNER = "saveez";

type PriceRoute = {
  network?: number;
  srcToken?: string;
  destToken?: string;
  srcAmount?: string;
  destAmount?: string;
  destAmountAfterFee?: string;
  contractAddress?: string;
  contractMethod?: string;
  partnerFee?: number;
  gasCostUSD?: string;
};

export function parseParaswapQuote(json: unknown, q: QuoteRequest): InternalQuote {
  const pr = (json as { priceRoute?: PriceRoute })?.priceRoute;
  if (!pr) return fail("paraswap", q.usdgIn, "No route", true);
  if (pr.network !== CHAIN_ID || !eq(pr.srcToken, USDG) || !eq(pr.destToken, q.token) || toBig(pr.srcAmount) !== q.usdgIn) {
    return fail("paraswap", q.usdgIn, "Route does not match the request", true);
  }
  if (!eq(pr.contractAddress, PARASWAP_AUGUSTUS)) return fail("paraswap", q.usdgIn, "Unexpected router address", true);
  const dest = toBig(pr.destAmount);
  const after = toBig(pr.destAmountAfterFee);
  if (dest === null) return fail("paraswap", q.usdgIn, "Bad amount", true);
  // Rank on the lower of the two until it is clear which one is delivered.
  const out = after !== null && after > 0n && after < dest ? after : dest;
  const buildable = pr.contractMethod === "swapExactAmountIn";
  const partnerFee = typeof pr.partnerFee === "number" && Number.isFinite(pr.partnerFee) && pr.partnerFee > 0 ? Math.min(pr.partnerFee, 100) : 0;
  const fee = partnerFee ? `Router partner fee ${partnerFee.toFixed(2)}% is in the price.` : "No router fee. Pool fees are in the price.";
  return okQuote("paraswap", q, out, buildable, buildable ? fee : `${fee} Compare only (this route type cannot be built here).`, pr, { gasUsd: gasUsdOf(pr.gasCostUSD) });
}

export async function paraswapQuote(q: QuoteRequest, fetchImpl: FetchLike): Promise<InternalQuote> {
  try {
    const url =
      `${PARASWAP}/prices?srcToken=${USDG}&destToken=${q.token}&amount=${q.usdgIn}` +
      `&srcDecimals=${USDG_DECIMALS}&destDecimals=${q.decimals}&side=SELL&network=${CHAIN_ID}&version=6.2&includeContractMethods=swapExactAmountIn` +
      `&partner=${PARASWAP_PARTNER}&partnerFeeBps=0`;
    return parseParaswapQuote(await getJson(fetchImpl, url, { headers: { accept: "application/json" } }), q);
  } catch (e) {
    return fail("paraswap", q.usdgIn, errText(e), true);
  }
}

export const PARASWAP_ABI = parseAbi([
  "struct GenericData { address srcToken; address destToken; uint256 fromAmount; uint256 toAmount; uint256 quotedAmount; bytes32 metadata; address beneficiary; }",
  "function swapExactAmountIn(address executor, GenericData swapData, uint256 partnerAndFee, bytes permit, bytes executorData) payable returns (uint256 receivedAmount, uint256 paraswapShare, uint256 partnerShare)",
]);

/**
 * Values pinned from real Velora builds on Robinhood Chain (fixtures paraswap-build-*, 2026-11-29):
 * the 1,000 USDG builds (AAPL, TSM) used executor 0x0827..2085 and the 100 USDG build used
 * 0x006D..B000, with no permit. Add a new executor or partner word only after checking Augustus
 * v6.2's verified source.
 *
 * Partner word (audit D-W-05): only words with NO partner address and a ZERO fee field (low 14 bits)
 * are accepted, so no partner fee can be taken after the `toAmount` check and SaveEZ's minimum holds
 * as delivered. Those are 0 and 1 << 92, the word Velora builds when asked for partner "saveez" with
 * partnerFeeBps 0 (fixture paraswap-build-aapl-100usdg-nofee.json). What bit 92 switches is not
 * verified against Augustus source; it carries no fee. Velora's default word
 * (0x45a6..4bfa partner, 1 bps fee) is refused.
 */
export const PARASWAP_EXECUTORS: ReadonlySet<string> = new Set(["0x082738d007001080a00099a000004f3006152085", "0x006d0e0d006109f0020f3050000a713780b7b000"]);
export const PARASWAP_ALLOWED_PARTNER_AND_FEE: ReadonlySet<bigint> = new Set([0n, 1n << 92n]);
/** The fee field of a partnerAndFee word, in bps (Augustus v6.2: the low 14 bits). */
export const partnerFeeBps = (partnerAndFee: bigint) => Number(partnerAndFee & 0x3fffn);
/** quotedAmount may sit at most this far (bps) under the venue's own quote. */
const QUOTED_AMOUNT_TOLERANCE_BPS = 50n;

/**
 * Checks a Velora/ParaSwap build field by field. Pinned: router, chain id (required), ETH value 0,
 * the function, executor, a partner/fee word with no fee, no permit, token in/out, amount,
 * recipient, our minimum, and a quotedAmount that is not lowered (surplus is measured against it).
 */
export function checkParaswapBuild(json: unknown, b: BuildRequest): BuiltSwap {
  const tx = json as { to?: string; data?: string; value?: string; chainId?: number };
  if (!tx?.data || !tx.to || !/^0x[0-9a-fA-F]*$/.test(tx.data)) throw new RouterCheckError("ParaSwap could not build the swap");
  if (!eq(tx.to, PARASWAP_AUGUSTUS)) throw new RouterCheckError("ParaSwap answered with an unexpected router");
  if (tx.chainId !== CHAIN_ID) throw new RouterCheckError("ParaSwap built for another network");
  if (toBig(tx.value ?? "0") !== 0n) throw new RouterCheckError("ParaSwap asked for ETH with a USDG swap");
  const decoded = decodeOrRefuse(() => decodeFunctionData({ abi: PARASWAP_ABI, data: tx.data as Hex }));
  if (decoded.functionName !== "swapExactAmountIn") throw new RouterCheckError("ParaSwap built an unexpected function");
  const [executor, s, partnerAndFee, permit] = decoded.args;
  if (!eq(s.srcToken, USDG)) throw new RouterCheckError("Swap does not pay with USDG");
  if (!eq(s.destToken, b.token)) throw new RouterCheckError("Swap buys a different token");
  if (s.fromAmount !== b.usdgIn) throw new RouterCheckError("Swap spends a different amount");
  // Augustus treats a zero beneficiary as "the sender", so zero is only fine when that is the recipient.
  const toSender = /^0x0{40}$/i.test(s.beneficiary) && eq(b.sender, b.recipient);
  if (!eq(s.beneficiary, b.recipient) && !toSender) throw new RouterCheckError("Swap sends to a different address");
  if (!PARASWAP_EXECUTORS.has(executor.toLowerCase())) throw new RouterCheckError("Swap uses an unknown executor");
  // A fee is taken after Augustus checks toAmount, so any fee could deliver less than our minimum (D-W-05).
  if (partnerFeeBps(partnerAndFee) !== 0) throw new RouterCheckError("Swap carries a partner fee");
  if (!PARASWAP_ALLOWED_PARTNER_AND_FEE.has(partnerAndFee)) throw new RouterCheckError("Swap names an unknown partner");
  if (permit !== "0x") throw new RouterCheckError("Swap carries a permit");
  if (s.toAmount < b.minOut) throw new RouterCheckError("Swap minimum is below the safe minimum");
  if (s.quotedAmount < s.toAmount) throw new RouterCheckError("Swap quoted amount is below its minimum");
  if (b.quoteOut !== undefined && s.quotedAmount * 10_000n < b.quoteOut * (10_000n - QUOTED_AMOUNT_TOLERANCE_BPS)) {
    throw new RouterCheckError("Swap quoted amount is lower than the quote");
  }
  return { to: PARASWAP_AUGUSTUS, data: tx.data as Hex, value: "0", spender: PARASWAP_AUGUSTUS, minReturn: s.toAmount, expectedOut: s.quotedAmount };
}

export async function paraswapBuild(route: unknown, b: BuildRequest, fetchImpl: FetchLike): Promise<BuiltSwap> {
  const json = await getJson(fetchImpl, `${PARASWAP}/transactions/${CHAIN_ID}?ignoreChecks=true&ignoreGasEstimate=true`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      srcToken: USDG,
      srcDecimals: USDG_DECIMALS,
      destToken: b.token,
      destDecimals: b.decimals,
      srcAmount: b.usdgIn.toString(),
      // For a SELL, destAmount is the minimum accepted output: our own minimum, not a slippage guess.
      // With no partner fee (below, checked in checkParaswapBuild) it is also what is delivered at least.
      destAmount: b.minOut.toString(),
      priceRoute: route,
      userAddress: b.sender,
      receiver: b.recipient,
      partner: PARASWAP_PARTNER,
      partnerFeeBps: "0",
    }),
  });
  return checkParaswapBuild(json, b);
}

/* ---------------------------------------------------------------------------------------------
   Compare-only aggregators
--------------------------------------------------------------------------------------------- */

/** OpenOcean asks for a gas price; a nominal Robinhood Chain value (0.02 gwei). It does not change the amount out. */
const OPENOCEAN_GAS_PRICE = "20000000";

export function parseOpenOceanQuote(json: unknown, q: QuoteRequest): InternalQuote {
  const body = json as { code?: number; data?: { inToken?: { address?: string }; outToken?: { address?: string }; inAmount?: string; outAmount?: string } };
  const d = body?.data;
  if (body?.code !== 200 || !d) return fail("openocean", q.usdgIn, "No route");
  if (!eq(d.inToken?.address, USDG) || !eq(d.outToken?.address, q.token) || toBig(d.inAmount) !== q.usdgIn) return fail("openocean", q.usdgIn, "Route does not match the request");
  const out = toBig(d.outAmount);
  if (out === null) return fail("openocean", q.usdgIn, "Bad amount");
  return okQuote("openocean", q, out, false, "Compare only. Pool fees are in the price.");
}

export async function openOceanQuote(q: QuoteRequest, fetchImpl: FetchLike): Promise<InternalQuote> {
  try {
    const url = `https://open-api.openocean.finance/v4/${CHAIN_ID}/quote?inTokenAddress=${USDG}&outTokenAddress=${q.token}&amountDecimals=${q.usdgIn}&gasPriceDecimals=${OPENOCEAN_GAS_PRICE}`;
    return parseOpenOceanQuote(await getJson(fetchImpl, url, { headers: { accept: "application/json" } }), q);
  } catch (e) {
    return fail("openocean", q.usdgIn, errText(e));
  }
}

export function parseLifiQuote(json: unknown, q: QuoteRequest): InternalQuote {
  const j = json as {
    action?: { fromChainId?: number; toChainId?: number; fromToken?: { address?: string }; toToken?: { address?: string }; fromAmount?: string };
    estimate?: { toAmount?: string; feeCosts?: { percentage?: unknown }[]; gasCosts?: { amountUSD?: unknown }[] };
  };
  const a = j?.action;
  if (!a || !j.estimate) return fail("lifi", q.usdgIn, "No route");
  if (a.fromChainId !== CHAIN_ID || a.toChainId !== CHAIN_ID || !eq(a.fromToken?.address, USDG) || !eq(a.toToken?.address, q.token) || toBig(a.fromAmount) !== q.usdgIn) {
    return fail("lifi", q.usdgIn, "Route does not match the request");
  }
  const out = toBig(j.estimate.toAmount);
  if (out === null) return fail("lifi", q.usdgIn, "Bad amount");
  // Numbers only from the fee list (never its text): the sum of the percentage fees.
  const pct = (j.estimate.feeCosts ?? []).map((f) => Number(f?.percentage)).filter((n) => Number.isFinite(n) && n > 0 && n < 0.1).reduce((s, n) => s + n, 0);
  // Network cost: the sum of the gas lines, only when every line is a plain number.
  const gas = (j.estimate.gasCosts ?? []).map((g) => gasUsdOf(g?.amountUSD));
  const gasUsd = gas.length && gas.every((g) => g !== undefined) ? gasUsdOf((gas as number[]).reduce((s, n) => s + n, 0)) : undefined;
  return okQuote("lifi", q, out, false, pct > 0 ? `LI.FI fee ${(pct * 100).toFixed(2)}% is in the price. Compare only.` : "Compare only.", undefined, { gasUsd });
}

export async function lifiQuote(q: QuoteRequest, fetchImpl: FetchLike, env: RouterEnv): Promise<InternalQuote> {
  try {
    const url =
      `https://li.quest/v1/quote?fromChain=${CHAIN_ID}&toChain=${CHAIN_ID}&fromToken=${USDG}&toToken=${q.token}` + `&fromAmount=${q.usdgIn}&fromAddress=${QUOTE_TAKER}&integrator=saveez`;
    const headers: Record<string, string> = { accept: "application/json" };
    if (env.LIFI_API_KEY) headers["x-lifi-api-key"] = env.LIFI_API_KEY;
    return parseLifiQuote(await getJson(fetchImpl, url, { headers }), q);
  } catch (e) {
    return fail("lifi", q.usdgIn, errText(e));
  }
}

/**
 * Relay's same-chain quote. Relay lists Robinhood Chain (id 4663, "tokenSupport": "All") in
 * GET https://api.relay.link/chains (checked 2026-12-09). POST /quote answers without a key but is
 * deprecated (rate limit reduced from 2027-01-09, retired 2027-02-23); with RELAY_API_KEY set the key
 * is sent and the limit is the key's. TODO: move to POST /quote/v3 (key required) before 2027-02-23.
 */
const RELAY_QUOTE = "https://api.relay.link/quote";

type RelayAmount = { currency?: { chainId?: number; address?: string }; amount?: string; amountUsd?: unknown };

/**
 * Relay answers with the amount the user receives after its relayer fee (details.currencyOut.amount;
 * the fee in fees.relayer is already taken). Compare only: the steps and calldata in the answer are
 * ignored, never built and never passed on.
 */
export function parseRelayQuote(json: unknown, q: QuoteRequest): InternalQuote {
  const j = json as { details?: { currencyIn?: RelayAmount; currencyOut?: RelayAmount }; fees?: { gas?: RelayAmount; relayer?: RelayAmount } };
  const d = j?.details;
  if (!d?.currencyIn || !d.currencyOut) return fail("relay", q.usdgIn, "No route");
  const i = d.currencyIn;
  const o = d.currencyOut;
  if (i.currency?.chainId !== CHAIN_ID || o.currency?.chainId !== CHAIN_ID || !eq(i.currency?.address, USDG) || !eq(o.currency?.address, q.token) || toBig(i.amount) !== q.usdgIn) {
    return fail("relay", q.usdgIn, "Route does not match the request");
  }
  const out = toBig(o.amount);
  if (out === null) return fail("relay", q.usdgIn, "Bad amount");
  // The relayer fee as a share of the input, from the two USDG amounts only, never from text.
  const r = j.fees?.relayer;
  const relayer = r && r.currency?.chainId === CHAIN_ID && eq(r.currency?.address, USDG) ? toBig(r.amount) : null;
  const pct = relayer !== null && relayer > 0n && relayer < q.usdgIn ? Number((relayer * 1_000_000n) / q.usdgIn) / 1_000_000 : 0;
  const feeNote = pct > 0 ? `Relay fee ${(pct * 100).toFixed(2)}% is in the price. Compare only.` : "Compare only.";
  return okQuote("relay", q, out, false, feeNote, undefined, { gasUsd: gasUsdOf(j.fees?.gas?.amountUsd) });
}

export async function relayQuote(q: QuoteRequest, fetchImpl: FetchLike, env: RouterEnv): Promise<InternalQuote> {
  try {
    const headers: Record<string, string> = { accept: "application/json", "content-type": "application/json" };
    if (env.RELAY_API_KEY) headers["x-api-key"] = env.RELAY_API_KEY;
    const body = JSON.stringify({
      user: QUOTE_TAKER,
      originChainId: CHAIN_ID,
      destinationChainId: CHAIN_ID,
      originCurrency: USDG,
      destinationCurrency: q.token,
      amount: q.usdgIn.toString(),
      tradeType: "EXACT_INPUT",
    });
    return parseRelayQuote(await getJson(fetchImpl, RELAY_QUOTE, { method: "POST", headers, body }), q);
  } catch (e) {
    return fail("relay", q.usdgIn, errText(e));
  }
}

export async function zeroExQuote(q: QuoteRequest, fetchImpl: FetchLike, env: RouterEnv): Promise<InternalQuote> {
  if (!env.ZEROX_API_KEY) return fail("0x", q.usdgIn, "Needs key");
  try {
    const url = `https://api.0x.org/swap/allowance-holder/price?chainId=${CHAIN_ID}&sellToken=${USDG}&buyToken=${q.token}&sellAmount=${q.usdgIn}`;
    const j = (await getJson(fetchImpl, url, { headers: { "0x-api-key": env.ZEROX_API_KEY, "0x-version": "v2" } })) as { buyAmount?: string; liquidityAvailable?: boolean };
    const out = toBig(j?.buyAmount);
    if (out === null || j.liquidityAvailable === false) return fail("0x", q.usdgIn, "No route");
    return okQuote("0x", q, out, false, "Compare only.");
  } catch (e) {
    return fail("0x", q.usdgIn, errText(e));
  }
}

export async function oneInchQuote(q: QuoteRequest, fetchImpl: FetchLike, env: RouterEnv): Promise<InternalQuote> {
  if (!env.ONEINCH_API_KEY) return fail("1inch", q.usdgIn, "Needs key");
  try {
    const url = `https://api.1inch.dev/swap/v6.0/${CHAIN_ID}/quote?src=${USDG}&dst=${q.token}&amount=${q.usdgIn}`;
    const j = (await getJson(fetchImpl, url, { headers: { Authorization: `Bearer ${env.ONEINCH_API_KEY}` } })) as { dstAmount?: string };
    const out = toBig(j?.dstAmount);
    if (out === null) return fail("1inch", q.usdgIn, "No route");
    return okQuote("1inch", q, out, false, "Compare only.");
  } catch (e) {
    return fail("1inch", q.usdgIn, errText(e));
  }
}

/* ---------------------------------------------------------------------------------------------
   Direct pools (pinned Uniswap v3 and v4 pools, quoted on-chain)
--------------------------------------------------------------------------------------------- */

const feePct = (fee: number) => `${(fee / 10_000).toFixed(fee % 100 === 0 ? 2 : 4).replace(/0+$/, "").replace(/\.$/, "")}%`;

export async function poolQuotes(q: QuoteRequest, token: RobinhoodToken, quoter: PoolQuoter | null): Promise<InternalQuote[]> {
  const { v3, v4 } = token.pools;
  if (!v3 && !v4) return [];
  let res: { v3?: bigint | null; v4?: bigint | null } = {};
  if (quoter) {
    try {
      res = await quoter({ token, usdgIn: q.usdgIn });
    } catch {
      res = { v3: null, v4: null };
    }
  }
  const out: InternalQuote[] = [];
  if (v3) out.push(typeof res.v3 === "bigint" ? okQuote("uniswap-v3", q, res.v3, false, `Compare only. One pool, ${feePct(v3.fee)} pool fee in the price.`) : fail("uniswap-v3", q.usdgIn, quoter ? "Pool quote failed" : "Not checked"));
  if (v4) out.push(typeof res.v4 === "bigint" ? okQuote("uniswap-v4", q, res.v4, false, `Compare only. One pool, ${feePct(v4.key.fee)} pool fee in the price.`) : fail("uniswap-v4", q.usdgIn, quoter ? "Pool quote failed" : "Not checked"));
  return out;
}

/**
 * Quotes from every venue. Venues without a key answer "Needs key" without a network call.
 * `buildableOnly`: only KyberSwap and Velora (used for the list and for buys).
 */
export async function quoteAll(
  q: QuoteRequest,
  fetchImpl: FetchLike,
  env: RouterEnv,
  opts: { buildableOnly?: boolean; token?: RobinhoodToken; quotePools?: PoolQuoter | null } = {},
): Promise<InternalQuote[]> {
  const jobs: Promise<InternalQuote | InternalQuote[]>[] = [kyberQuote(q, fetchImpl, env), paraswapQuote(q, fetchImpl)];
  if (!opts.buildableOnly) {
    jobs.push(...COMPARE_VENUES.map((v) => v.quote(q, fetchImpl, env)));
    if (opts.token) jobs.push(poolQuotes(q, opts.token, opts.quotePools ?? null));
  }
  return (await Promise.all(jobs)).flat();
}

/**
 * The compare-only third-party venues, in display order. Each is quoted and cached on its own
 * (index.ts, ttl.ts), so a venue with a tight free rate limit (LI.FI: 75 quotes per two hours
 * without a key) is asked less often than the venues SaveEZ builds through. None of them ever builds.
 */
export const COMPARE_VENUES: readonly { id: RouterId; quote: (q: QuoteRequest, fetchImpl: FetchLike, env: RouterEnv) => Promise<InternalQuote> }[] = [
  { id: "openocean", quote: (q, f) => openOceanQuote(q, f) },
  { id: "lifi", quote: lifiQuote },
  { id: "relay", quote: relayQuote },
  { id: "0x", quote: zeroExQuote },
  { id: "1inch", quote: oneInchQuote },
];

/** The best successful quote (most tokens out). */
export function bestQuote<T extends RouterQuote>(quotes: T[], opts: { buildableOnly?: boolean } = {}): T | null {
  let best: T | null = null;
  for (const qt of quotes) {
    if (!qt.ok || !qt.amountOut || (opts.buildableOnly && !qt.buildable)) continue;
    if (!best || BigInt(qt.amountOut) > BigInt(best.amountOut!)) best = qt;
  }
  return best;
}

/** Strips the venue's internal route object before anything goes to the browser. */
export const publicQuote = ({ route: _route, ...rest }: InternalQuote): RouterQuote => {
  void _route;
  return rest;
};

/* ---------------------------------------------------------------------------------------------
   Minimum output policy (docs/themes/policy.md: at most 50 bps against the oracle for stocks)
--------------------------------------------------------------------------------------------- */

export const REFERENCE_BAND_BPS = 50n;
export const MAX_USER_SLIPPAGE_BPS = 100;
export const MAX_PREMIUM = 0.02;
/** A price this far UNDER the reference is not a bargain but a sign of a wrong token or a broken pool. */
export const MAX_DISCOUNT = 0.05;
/** A reference older than this is too old even for the 2% check (covers a long holiday weekend). */
export const GUARD_MAX_AGE_HOURS = 120;
/** Largest buy while the reference is not live (market closed, or the feed did not update in the last 2 hours). */
export const MAX_CLOSED_MARKET_BUY_USDG = 5_000;

/** Token amount (base units) that `usdgIn` buys at `price` USD per token, rounded down. */
export function tokensForUsdg(usdgIn: bigint, price: number, decimals: number): bigint {
  const priceE8 = BigInt(Math.round(price * 1e8));
  if (priceE8 <= 0n) return 0n;
  return (usdgIn * 10n ** BigInt(decimals) * 10n ** 8n) / (priceE8 * 10n ** BigInt(USDG_DECIMALS));
}

/**
 * The lowest output a buy may accept (audit A-01: never anchored only to the quote being judged).
 * - No Chainlink reference, or one older than 5 days: refused. The token is compare only.
 * - Price more than 2% above, or more than 5% below, the reference: refused.
 * - Live reference (market open and updated within LIVE_MAX_AGE_HOURS, 2 h; audit D-W-07): from the
 *   reference with a 50 bps band, and never looser than the quote with the user's slippage. If the
 *   route cannot meet it, refused.
 * - Otherwise (market closed, or a quiet or stopped feed during market hours): at most 5,000 USDG; the
 *   minimum is the quote with the user's slippage (at most 1%), but never below what the reference
 *   price plus 2% buys.
 */
export function planMinOut(p: { usdgIn: bigint; quoteOut: bigint; decimals: number; reference: RefPrice | null; slippageBps?: number }): {
  minOut: bigint;
  basis: "reference-band" | "quote-slippage";
  premiumPct: number;
} {
  const ref = p.reference;
  if (!ref || ref.sourceId !== "chainlink" || !(ref.price > 0)) {
    throw new AggregatorError(
      "no-reference",
      "SaveEZ has no Chainlink reference price for this token right now, so it cannot check the price. Buying at best price is not available for it; you can still compare prices.",
      409,
    );
  }
  if (!(ref.freshness.ageHours <= GUARD_MAX_AGE_HOURS)) {
    throw new AggregatorError("reference-too-old", "The reference price for this token is more than 5 days old, so SaveEZ cannot check the price. Try again when the market is open.", 409);
  }
  const price = effPrice(p.usdgIn, p.quoteOut, p.decimals);
  const premiumPct = price / ref.price - 1;
  if (premiumPct > MAX_PREMIUM) {
    throw new AggregatorError(
      "quote-far-from-reference",
      `The best price is ${(premiumPct * 100).toFixed(2)}% above the Chainlink reference price. SaveEZ refuses buys more than 2% above it. Try again later or a smaller amount.`,
      409,
    );
  }
  if (premiumPct < -MAX_DISCOUNT) {
    throw new AggregatorError(
      "quote-far-below-reference",
      `The best price is ${(-premiumPct * 100).toFixed(2)}% below the Chainlink reference price, which usually means a broken market. SaveEZ refuses it to keep you safe. Try again later.`,
      409,
    );
  }
  const slip = BigInt(Math.min(MAX_USER_SLIPPAGE_BPS, Math.max(0, Math.floor(p.slippageBps ?? 50))));
  const fromQuote = (p.quoteOut * (10_000n - slip)) / 10_000n;
  // Checked here too, not only in prices.ts: a reference older than the live window never gets the tight band.
  if (ref.freshness.fresh && ref.freshness.ageHours <= LIVE_MAX_AGE_HOURS) {
    const maxPrice = (ref.price * Number(10_000n + REFERENCE_BAND_BPS)) / 10_000;
    const minOut = tokensForUsdg(p.usdgIn, maxPrice, p.decimals);
    if (p.quoteOut < minOut) {
      throw new AggregatorError(
        "outside-reference-band",
        "The best price is more than 0.5% above the live reference price, so this buy would not go through. Try a smaller amount or again in a minute.",
        409,
      );
    }
    // Never looser than the quote-based rule either: a live reference can still be up to 2 h old.
    return { minOut: fromQuote > minOut ? fromQuote : minOut, basis: "reference-band", premiumPct };
  }
  if (p.usdgIn > BigInt(MAX_CLOSED_MARKET_BUY_USDG) * 10n ** BigInt(USDG_DECIMALS)) {
    throw new AggregatorError(
      "closed-market-cap",
      `The reference price is not live right now (the US market is closed, or its feed has not updated in the last ${LIVE_MAX_AGE_HOURS} hours), so buys here are capped at ${MAX_CLOSED_MARKET_BUY_USDG.toLocaleString("en-US")} USDG. Try a smaller amount or again later.`,
      409,
    );
  }
  const floor = tokensForUsdg(p.usdgIn, ref.price * (1 + MAX_PREMIUM), p.decimals);
  return { minOut: fromQuote > floor ? fromQuote : floor, basis: "quote-slippage", premiumPct };
}

/** The exact-amount USDG approval to the router's spender. */
export function approveStep(spender: Address, usdgIn: bigint) {
  return { to: USDG, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, usdgIn] }), value: "0" as const };
}
