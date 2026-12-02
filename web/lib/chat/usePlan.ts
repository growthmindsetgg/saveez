"use client";

import { useEffect, useRef, useState } from "react";
import { erc20Abi, type ReadContractParameters } from "viem";
import { usePublicClient } from "wagmi";
import { factoryAbi, priceGuardAbi, routerAbi, sellRouterAbi, vaultAbi } from "../abis";
import { ADDR, ASSETS, BORROWABLE, EARN_FEE_BPS, GIFT_BOX, SELL_ROUTER, ZERO, type Address } from "../contracts";
import { parseUsdc } from "../format";
import { CASH } from "../network";
import { surpriseMix } from "../gifts/mix";
import { searchPeople } from "../useAccount";
import type { Portfolio } from "../usePortfolio";
import { DEFAULT_SELL_SLIPPAGE_BPS, ORDER_PAGE, accountOf, zipOrders, type OrderData, type SellAccount } from "../sell";
import { assetBySymbol, earnFeeNow, sellAmount, type BuildContext, type BuildResult, type Plan, type RecipientInfo, type SellContext } from "./buildCalls";
import type { Intent } from "./intent";
import { makeCard, type CardReads } from "./plan";
import { decidePrecheck, needsPrecheck, PRECHECK_TIMEOUT_MS, type PrecheckState, type SimOutcome } from "./precheck";
import { pickRecipient, typedAddress } from "./recipient";
import { withKnownErrors } from "../txError";
import { portfolioReady } from "../portfolio-ready";
import { ORACLE_PAUSE_ABI } from "../useBorrowBasket";

type Client = NonNullable<ReturnType<typeof usePublicClient>>;
type Read = <T>(c: ReadContractParameters) => Promise<T | undefined>;

/** One shared object, so the state stays the same between renders while a check runs. */
const CHECKING: PrecheckState = { status: "checking" };

/** Simulates every call of the card in order, from the connected wallet, in one eth_simulateV1 request. */
async function simulate(client: Client, me: Address, plan: Plan): Promise<SimOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("pre-check timed out")), PRECHECK_TIMEOUT_MS);
  });
  try {
    const r = await Promise.race([
      client.simulateCalls({
        account: me,
        // Every SaveEZ error is added so a revert from a called contract (PriceGuard inside SipRouter) is named.
        calls: plan.calls.map((c) => ({ to: c.address, abi: withKnownErrors(c.abi), functionName: c.functionName, args: c.args ?? [] })),
      }),
      timeout,
    ]);
    const results = r.results as readonly { status: "success" | "failure"; error?: Error }[];
    return { kind: "results", results: results.map((x) => ({ status: x.status, error: x.error })) };
  } catch (error) {
    return { kind: "rpc-error", error };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The selling reads for one card. Undefined when the open orders cannot be read (the card then says
 * it could not read the settings). The router is always SELL_ROUTER from the deployment record.
 */
async function sellReads(client: Client, read: Read, intent: Extract<Intent, { action: "sell" | "limit_sell" | "cancel_order" }>, me: Address, p: Portfolio, nowSec: number): Promise<SellContext | undefined> {
  const router = SELL_ROUTER!;
  const page = await read<readonly [readonly bigint[], readonly OrderData[]]>({ address: router, abi: sellRouterAbi, functionName: "openOrdersOf", args: [me, 0n, BigInt(ORDER_PAGE)] });
  if (!page) return undefined;
  const openOrders = zipOrders(page[0], page[1]);
  const [vaultSellOn, keeperAllowed] = await Promise.all([
    p.vault ? read<boolean>({ address: p.vault, abi: vaultAbi, functionName: "isSellRouter", args: [router] }) : Promise.resolve(false),
    read<boolean>({ address: router, abi: sellRouterAbi, functionName: "keeperAllowed", args: [me] }),
  ]);
  const asset = intent.action !== "cancel_order" || intent.params.asset !== "all" ? assetBySymbol(intent.params.asset) : undefined;
  const tokens = new Set<string>(openOrders.filter((o) => accountOf(o.source) === "wallet").map((o) => o.stock.toLowerCase()));
  if (asset) tokens.add(asset.token.toLowerCase());
  const walletAllowances: Record<string, bigint> = {};
  await Promise.all(
    [...tokens].map(async (t) => {
      const v = await read<bigint>({ address: t as Address, abi: erc20Abi, functionName: "allowance", args: [me, router] });
      if (v !== undefined) walletAllowances[t] = v;
    }),
  );
  const ctx: SellContext = { vaultSellOn: vaultSellOn === true, walletAllowances, openOrders, keeperAllowed };
  if (intent.action === "sell" && asset) {
    const pos = p.positions.find((x) => x.asset.symbol === asset.symbol);
    const from: SellAccount = intent.params.from ?? "vault";
    // Sized against Available (what open orders hold is left out), exactly as the card sizes it.
    const amount = pos ? sellAmount(intent.params, pos, from, { openOrders, nowSec }) : undefined;
    if (typeof amount === "bigint") {
      const [minUsdcOut, valueUsdc] = await Promise.all([
        read<bigint>({ address: ADDR.priceGuard, abi: priceGuardAbi, functionName: "minUsdcOut", args: [asset.token, amount, DEFAULT_SELL_SLIPPAGE_BPS] }),
        read<bigint>({ address: ADDR.priceGuard, abi: priceGuardAbi, functionName: "quoteUsdc", args: [asset.token, amount] }),
      ]);
      // minUsdcOut reverts while PriceGuard refuses the price; tell that apart from a network failure.
      let readFailed = false;
      if (minUsdcOut === undefined) {
        const status = await client.readContract({ address: ADDR.priceGuard, abi: priceGuardAbi, functionName: "priceStatus", args: [asset.token] }).catch(() => undefined);
        readFailed = status === undefined || (status as readonly unknown[])[0] === true;
      }
      ctx.quote = { amount, minUsdcOut, valueUsdc, readFailed };
    }
  }
  return ctx;
}

/** A SaveEZ ID or username to one person, through /api/people (exactly one exact match, not me). */
async function byId(asked: string, me: Address, read: Read): Promise<RecipientInfo> {
  let people;
  try {
    people = (await searchPeople(asked)).people;
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? `Could not look them up: ${e.message}` : "Could not look them up right now." };
  }
  const picked = pickRecipient(asked, people, me);
  if (!picked.ok) return picked;
  const vault = await read<Address>({ address: ADDR.factory, abi: factoryAbi, functionName: "vaultOf", args: [picked.person.wallet] });
  return { ok: true, typed: false, wallet: picked.person.wallet, uid: picked.person.uid, username: picked.person.username, vault: vault && vault !== ZERO ? vault : undefined };
}

/** The one address the person typed in this message; its SaveEZ name if it has a profile (best effort). */
async function byTypedAddress(userText: string | undefined, own: (string | undefined)[]): Promise<RecipientInfo> {
  const t = typedAddress(userText, own);
  if (!t.ok) return t;
  let uid: string | null = null;
  let username: string | null = null;
  try {
    const hit = (await searchPeople(t.address)).people.filter((x) => x.wallet.toLowerCase() === t.address.toLowerCase());
    if (hit.length === 1) ({ uid, username } = hit[0]);
  } catch {
    /* a name is only a nicety: the send works without it */
  }
  return { ok: true, typed: true, wallet: t.address, uid, username };
}

/**
 * Reads what one intent needs from the chain (oracle quote, allowances, earning position) and, for a
 * gift or send, resolves the recipient; then builds the card once with lib/chat/plan.ts (buildPlan)
 * for the CONNECTED wallet, and pre-checks it: every call is simulated in order on Robinhood Chain
 * (lib/chat/precheck.ts says what the card shows). A sell, limit sell or cancel card reads the vault's
 * sell switch, the open orders, the keeper setting and the wallet approvals to SellRouter; a sale also
 * reads PriceGuard's minimum for exactly the amount it sells (a refusal there means the market is closed).
 *
 * `userText` is the person's own typed text of the message that produced this intent, unredacted and
 * held only in the browser. A typed_address send takes its address from there and nowhere else.
 *
 * The card is frozen from then on: it never changes its amounts while the person looks at it, and it
 * expires after two minutes (CARD_TTL_SEC). A new `nonce` for the same intent (the "Refresh numbers"
 * button) reads the chain again, rebuilds through the same path with a fresh expiry, and checks again.
 * When the person confirms, useTx simulates each step again before the wallet opens if the wallet
 * signs step by step; a wallet that signs a batch at once is not simulated again by useTx.
 */
export function usePlan(intent: Intent | null, nonce: number, p: Portfolio, me: Address | undefined, userText?: string): { result: BuildResult | null; check?: PrecheckState } {
  const client = usePublicClient();
  const [built, setBuilt] = useState<{ intent: Intent; nonce: number; result: BuildResult } | null>(null);
  const [checked, setChecked] = useState<{ plan: Plan; state: PrecheckState } | null>(null);
  const latest = useRef({ p, userText });
  useEffect(() => {
    latest.current = { p, userText };
  });
  // Build once the shared reads settled (ready, or failed: the card then says it could not read the balances).
  const ready = !!intent && !!me && !!client && (p.ready || p.error);

  useEffect(() => {
    if (!intent || !me || !client || !ready) return;
    let cancelled = false;
    const { p, userText } = latest.current;
    (async () => {
      const vault = p.vault ?? p.predictedVault;
      const assetSym = "asset" in intent.params ? (intent.params.asset as string | undefined) : undefined;
      const asset = assetSym ? assetBySymbol(assetSym) : undefined;
      const read: Read = <T,>(c: ReadContractParameters) =>
        client
          .readContract(c)
          .then((x) => x as T)
          .catch(() => undefined);
      const quotes: BuildContext["quotes"] = {};
      const reads: CardReads = { quotes, toVault: 0n, vaultUsdcAllowance: 0n };
      // Audit C-03: a card is never built on balances that could not be read (they would read as zero).
      // usePortfolio's per-asset `known` is the one source of truth: the intent's own asset must have been read,
      // and a card that splits across every loan (all collateral, every loan, rebalance, weakest) needs every loan.
      const known = (sym: string | undefined) => !sym || p.positions.find((x) => x.asset.symbol === sym)?.known !== false;
      const everyLoan =
        (intent.action === "borrow" && intent.params.asset === "all_collateral") ||
        (intent.action === "repay" && intent.params.asset === "every_loan") ||
        intent.action === "rebalance" ||
        (intent.action === "lock" && intent.params.asset === "weakest");
      reads.balancesKnown = portfolioReady(p) && known(asset?.symbol) && (!everyLoan || p.positions.every((x) => !x.asset.borrowable || x.known));
      if (intent.action === "buy" && asset) {
        const [out, fee] = await Promise.all([
          read<bigint>({ address: ADDR.router, abi: routerAbi, functionName: "quoteAtOracle", args: [asset.token, parseUsdc(intent.params.usdc)] }),
          // Audit C-01: the buy minimum counts the exchange pool's fee, as PriceGuard does.
          read<number | bigint>({ address: ADDR.priceGuard, abi: priceGuardAbi, functionName: "poolFeeOf", args: [asset.token] }),
        ]);
        quotes.oracleOut = out;
        if (fee !== undefined) quotes.poolFee = Number(fee);
      }
      // The borrow basket: each borrowable token's price pause flag, and (borrow) its allowance to the vault.
      // A lock, a withdrawal, a send of a stock or a borrow that locks free stock never offers what open sell orders
      // hold (lib/sell.ts holdingOf), so those cards read the open orders too (no read, nothing held: the card still works).
      if (
        SELL_ROUTER &&
        (intent.action === "lock" || intent.action === "withdraw" || (intent.action === "send" && intent.params.asset !== CASH.symbol) || (intent.action === "borrow" && intent.params.lock_free_stock === true))
      ) {
        const page = await read<readonly [readonly bigint[], readonly OrderData[]]>({ address: SELL_ROUTER, abi: sellRouterAbi, functionName: "openOrdersOf", args: [me, 0n, BigInt(ORDER_PAGE)] });
        if (page) reads.sell = { vaultSellOn: false, walletAllowances: {}, openOrders: zipOrders(page[0], page[1]) };
      }
      if (intent.action === "borrow" || intent.action === "lock" || intent.action === "rebalance") {
        const flags = await Promise.all(BORROWABLE.map((a) => read<boolean>({ address: a.token, abi: ORACLE_PAUSE_ABI, functionName: "oraclePaused" })));
        reads.oraclePaused = Object.fromEntries(BORROWABLE.flatMap((a, i) => (flags[i] === undefined ? [] : [[a.token.toLowerCase(), flags[i]!]])));
      }
      if (intent.action === "borrow" && vault && vault !== ZERO) {
        const allow = await Promise.all(BORROWABLE.map((a) => read<bigint>({ address: a.token, abi: erc20Abi, functionName: "allowance", args: [me, vault] })));
        reads.assetAllowances = Object.fromEntries(BORROWABLE.map((a, i) => [a.token.toLowerCase(), allow[i] ?? 0n]));
        if (asset) reads.toVault = reads.assetAllowances[asset.token.toLowerCase()] ?? 0n;
      }
      if ((intent.action === "repay" || intent.action === "earn" || intent.action === "rebalance") && vault && vault !== ZERO) {
        reads.vaultUsdcAllowance = (await read<bigint>({ address: ADDR.cash, abi: erc20Abi, functionName: "allowance", args: [me, vault] })) ?? 0n;
      }
      if (intent.action === "earn" || intent.action === "stop_earning") {
        reads.yieldAdapter = await read<Address>({ address: ADDR.factory, abi: factoryAbi, functionName: "yieldAdapter" });
        if (p.vault) {
          const [balance, principal, owed, at] = await Promise.all([
            read<bigint>({ address: p.vault, abi: vaultAbi, functionName: "earningBalance" }),
            read<bigint>({ address: p.vault, abi: vaultAbi, functionName: "earnPrincipal" }),
            read<bigint>({ address: p.vault, abi: vaultAbi, functionName: "earnFeeOwed" }),
            read<number>({ address: p.vault, abi: vaultAbi, functionName: "earnFeeUpdatedAt" }),
          ]);
          // Red audit C-03: an unread fee is never taken as 0 (the card would understate it): no earning read, no card.
          if (balance !== undefined && principal !== undefined && owed !== undefined && at !== undefined) {
            reads.earning = { balance, principal, feeOwed: earnFeeNow(owed, principal, BigInt(at), EARN_FEE_BPS, Math.floor(Date.now() / 1000)) };
          }
        }
      }
      if (intent.action === "gift") {
        reads.recipient = await byId(intent.params.recipient_id, me, read);
        const allowance = GIFT_BOX ? await read<bigint>({ address: ADDR.cash, abi: erc20Abi, functionName: "allowance", args: [me, GIFT_BOX] }) : 0n;
        let researchReady = false;
        if (intent.params.box === "research_pick") {
          researchReady = await fetch("/api/gifts/research")
            .then((r) => r.json())
            .then((b: { ready?: unknown }) => b.ready === true)
            .catch(() => false);
        }
        reads.gift = { allowance: allowance ?? 0n, researchReady, ...(intent.params.box === "surprise" ? { surprise: surpriseMix(ASSETS.map((a) => a.token)) } : {}) };
      }
      // One clock for the reads and the card, so the amount the quote was read for is the amount the card sells
      // (an order that expires in between would otherwise change what is available).
      const nowSec = Math.floor(Date.now() / 1000);
      if ((intent.action === "sell" || intent.action === "limit_sell" || intent.action === "cancel_order") && SELL_ROUTER) {
        reads.sell = await sellReads(client, read, intent, me, p, nowSec);
      }
      if (intent.action === "send") {
        reads.recipient = intent.params.to.kind === "id" ? await byId(intent.params.to.id, me, read) : await byTypedAddress(userText, [me, p.vault, p.predictedVault]);
      }
      const result = makeCard(intent, p, me, reads, nowSec);
      if (cancelled) return;
      // Show the card at once; the pre-check result arrives a moment later.
      setBuilt({ intent, nonce, result });
      if (!needsPrecheck(result)) return;
      const outcome = await simulate(client, me, result);
      if (!cancelled) setChecked({ plan: result, state: decidePrecheck(outcome, result) });
    })();
    return () => {
      cancelled = true;
    };
  }, [intent, nonce, me, client, ready]);

  const result = intent && built && built.intent === intent && built.nonce === nonce ? built.result : null;
  // "checking" is derived: the card exists and its own check has not come back yet.
  const check: PrecheckState | undefined = !needsPrecheck(result) ? undefined : checked?.plan === result ? checked.state : CHECKING;
  return { result, check };
}
