import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeErrorResult, getContractError, RawContractError, type Abi } from "viem";
import { priceGuardAbi, routerAbi } from "../abis.ts";
import { revertName, withKnownErrors } from "../txError.ts";
import {
  DROP_AFTER_FAILS,
  EXPIRE_BATCH,
  MAX_EXPIRE_TX_PER_RUN,
  MAX_FAILED_PER_STEP,
  MAX_ORDERS_SCANNED_PER_RUN,
  MAX_PER_OWNER,
  MIN_BOT_ORDER_USDC,
  STEP_CAP,
  PRICE_REFUSED_BACKOFF_SECONDS,
  SWAP_ERRORS_ABI,
  backedOff,
  buyRevertSkip,
  cronAuthorized,
  dropPlanRow,
  executeRun,
  expireSellOrders,
  fillRevertSkip,
  giftDecision,
  isRouterKeeper,
  keeperCapped,
  orderDecision,
  parseMemory,
  planDecision,
  pruneBook,
  refundExpiredGifts,
  scanSellOrders,
  overcommitted,
  fundingKey,
  scheduleDecision,
  sellOrderStep,
  simulateThenSend,
  type FailureBook,
  type FillState,
  type OrderScanDeps,
  type Target,
} from "./keeper.ts";
import { unfundedOrders, type OpenOrder } from "../sell.ts";

const plan = { usdcPerBuy: 10_000_000n, nextBuyAt: 1000, allowance: 30_000_000n, walletUsdc: 50_000_000n };

test("a due plan with approval and USDC runs", () => {
  assert.equal(planDecision(plan, 1000), "run");
});

test("a plan is left alone before it is due", () => {
  assert.equal(planDecision(plan, 999), "not-due");
});

test("a cancelled or finished plan (SipRouter v2 ends it after its last buy) is ended and its row dropped", () => {
  assert.equal(planDecision({ ...plan, usdcPerBuy: 0n }, 2000), "ended");
  assert.equal(dropPlanRow("ended", true), true);
  assert.equal(dropPlanRow("ended", false), true);
});

test("a plan the wallet can no longer pay for waits: approval short or wallet short", () => {
  assert.equal(planDecision({ ...plan, allowance: 9_999_999n }, 2000), "no-approval");
  assert.equal(dropPlanRow("no-approval", true), false);
});

test("SipRouter v2: plans whose owner switched the keeper off are skipped and dropped (canExecute false)", () => {
  assert.equal(planDecision({ ...plan, canExecute: false }, 2000), "not-allowed");
  assert.equal(dropPlanRow("not-allowed", true), true);
  // With a wrong or rotated bot key every plan reads not-allowed: those rows must be kept, not deleted.
  assert.equal(dropPlanRow("not-allowed", false), false);
  assert.equal(planDecision({ ...plan, canExecute: true }, 2000), "run");
});

test("a stale price or a sequencer pause is skipped before simulating, without counting as a failure", () => {
  assert.equal(planDecision({ ...plan, priceOk: false }, 2000), "stale-price");
  assert.equal(planDecision({ ...plan, sequencerOk: false, priceOk: false }, 2000), "network-paused");
  assert.equal(dropPlanRow("stale-price", true), false);
  assert.equal(dropPlanRow("network-paused", true), false);
  // Not due yet wins: nothing to explain before the slot.
  assert.equal(planDecision({ ...plan, priceOk: false }, 999), "not-due");
});

test("the bot key must be the router's keeper to run buys for everyone", () => {
  const k = "0x1234567890abcdef1234567890ABCDEF12345678";
  assert.equal(isRouterKeeper(k, k.toLowerCase()), true);
  assert.equal(isRouterKeeper(k, "0x0000000000000000000000000000000000000001"), false);
  assert.equal(isRouterKeeper("0x0000000000000000000000000000000000000000", "0x0000000000000000000000000000000000000000"), false);
  assert.equal(isRouterKeeper(undefined, k), false);
});

test("a plan is skipped when the wallet lacks the USDC", () => {
  assert.equal(planDecision({ ...plan, walletUsdc: 1n }, 2000), "no-usdc");
});

const schedule = { active: true, nextPayAt: 500, total: 100_000_000n, employerBalance: 100_000_000n };

test("a due, funded schedule runs", () => {
  assert.equal(scheduleDecision(schedule, 500), "run");
});

test("paused, early or underfunded schedules do not run", () => {
  assert.equal(scheduleDecision({ ...schedule, active: false }, 600), "paused");
  assert.equal(scheduleDecision(schedule, 499), "not-due");
  assert.equal(scheduleDecision({ ...schedule, employerBalance: 99_999_999n }, 600), "underfunded");
  // Under 1 USDC a payday is dust: the bot skips it (audit W-02); the employer can still run it.
  assert.equal(scheduleDecision({ ...schedule, total: 999_999n }, 600), "dust");
  assert.equal(planDecision({ usdcPerBuy: 999_999n, nextBuyAt: 0, allowance: 10n ** 12n, walletUsdc: 10n ** 12n }, 600), "dust");
});

test("cron calls need the exact secret, and a short or missing secret never authorizes", () => {
  const secret = "a-long-enough-secret-123";
  assert.equal(cronAuthorized(`Bearer ${secret}`, secret), true);
  assert.equal(cronAuthorized(`Bearer ${secret}x`, secret), false);
  assert.equal(cronAuthorized(null, secret), false);
  assert.equal(cronAuthorized("Bearer short", "short"), false);
  assert.equal(cronAuthorized("Bearer ", undefined), false);
});

test("a pending gift box is refunded only at or after its expiry", () => {
  assert.equal(giftDecision({ status: 1, expiresAt: 1000 }, 999), "not-expired");
  assert.equal(giftDecision({ status: 1, expiresAt: 1000 }, 1000), "refund");
  for (const status of [0, 2, 3, 4, 5]) assert.equal(giftDecision({ status, expiresAt: 1 }, 2000), "not-pending");
});

test("the gift step reads every box in chunks and refunds only expired pending ones", async () => {
  // 250 boxes: every 10th is pending and expired, every 7th pending and not yet expired, the rest closed.
  const boxes = new Map<bigint, { status: number; expiresAt: number }>();
  for (let id = 1n; id <= 250n; id++) {
    const n = Number(id);
    boxes.set(id, n % 10 === 0 ? { status: 1, expiresAt: 500 } : n % 7 === 0 ? { status: 1, expiresAt: 5000 } : { status: 2, expiresAt: 500 });
  }
  const reads: number[] = [];
  const refunded: bigint[] = [];
  const skipped: string[] = [];
  const tried = await refundExpiredGifts(
    {
      nextId: async () => 251n,
      giftsOf: async (ids) => {
        reads.push(ids.length);
        return ids.map((id) => boxes.get(id)!);
      },
      refund: async (id) => {
        refunded.push(id);
      },
      skip: (why) => skipped.push(why),
    },
    1000,
  );
  assert.deepEqual(reads, [100, 100, 50]);
  assert.equal(refunded.length, 25);
  assert.ok(refunded.every((id) => id % 10n === 0n));
  assert.deepEqual(tried, refunded);
  assert.equal(skipped.filter((s) => s === "gift-not-expired").length, 32, "pending but not expired: multiples of 7 that are not multiples of 10");
});

test("the gift step does nothing when no box was ever made", async () => {
  let reads = 0;
  const tried = await refundExpiredGifts({ nextId: async () => 1n, giftsOf: async () => (reads++, []), refund: async () => {}, skip: () => {} }, 1000);
  assert.deepEqual(tried, []);
  assert.equal(reads, 0);
});

// ---- delta audit D-C-01 / D-C-02 / D-C-03 follow-ups

test("D-C-03: a plan runs only while planView.due is true; a slot more than half an interval old is skipped, not retried", () => {
  assert.equal(planDecision({ ...plan, due: true }, 2000), "run");
  // nextBuyAt passed but the chain says not due: the slot is too late and executePlan would revert NotDueYet.
  assert.equal(planDecision({ ...plan, due: false }, 2000), "slot-skipped");
  // Not a failure and not a reason to forget the plan: it runs again at its next slot.
  assert.equal(dropPlanRow("slot-skipped", true), false);
  // Before the slot it is simply not due, whatever planView says.
  assert.equal(planDecision({ ...plan, due: false }, 999), "not-due");
  // A late slot is skipped before any price question is asked.
  assert.equal(planDecision({ ...plan, due: false, priceOk: false }, 2000), "slot-skipped");
});

test("D-C-01: an issuer's feed pause (fresh price, priceOk false) is its own skip, never a failure", () => {
  const paused = { ...plan, due: true, priceOk: false, sequencerOk: true, priceUpdatedAt: 1900, maxPriceAge: 93_600 };
  assert.equal(planDecision(paused, 2000), "oracle-paused");
  assert.equal(dropPlanRow("oracle-paused", true), false);
  // A sequencer pause still wins.
  assert.equal(planDecision({ ...paused, sequencerOk: false }, 2000), "network-paused");
  // Back to a usable price: it runs.
  assert.equal(planDecision({ ...paused, priceOk: true }, 2000), "run");
});

test("D-C-02: the keeper cap applies only when the bot is the keeper and the plan allows more than the cap", () => {
  assert.equal(keeperCapped(300, 100, true), true);
  assert.equal(keeperCapped(100, 100, true), false);
  assert.equal(keeperCapped(50, 100, true), false);
  assert.equal(keeperCapped(300, 100, false), false); // an approved executor keeps the plan's own limit
  assert.equal(keeperCapped(300, undefined, true), false); // cap unread: label only, nothing else changes
});

test("D-C-02: a buy the pool refuses on price is a skip with back-off; pauses and late slots found at send time are skips", () => {
  assert.deepEqual(buyRevertSkip("SlippageExceeded", true), { skip: "refused-by-keeper-slippage-cap", backoff: true });
  assert.deepEqual(buyRevertSkip("SlippageExceeded", false), { skip: "refused-by-plan-slippage", backoff: true });
  assert.deepEqual(buyRevertSkip("OraclePaused", true), { skip: "oracle-paused", backoff: false });
  assert.deepEqual(buyRevertSkip("StalePrice", true), { skip: "stale-price", backoff: false });
  assert.deepEqual(buyRevertSkip("SequencerDown", true), { skip: "network-paused", backoff: false });
  assert.deepEqual(buyRevertSkip("SequencerGracePeriod", true), { skip: "network-paused", backoff: false });
  assert.deepEqual(buyRevertSkip("NotDueYet", true), { skip: "slot-skipped", backoff: false });
  // Anything else is a real failure.
  assert.equal(buyRevertSkip("NotExecutor", true), undefined);
  assert.equal(buyRevertSkip(undefined, true), undefined);
});

test("D-C-02: the adapter's SlippageExceeded is named with the bot's ABI (and, since selling, with every SaveEZ call's known errors)", () => {
  const data = encodeErrorResult({ abi: SWAP_ERRORS_ABI, errorName: "SlippageExceeded", args: [99n, 100n] });
  const asRouted = (abi: Abi, raw: `0x${string}`) =>
    getContractError(new RawContractError({ data: raw }), { abi, address: "0x0000000000000000000000000000000000000001", functionName: "executePlan", args: [] });
  // lib/txError.ts now lists the adapter's errors among the known ones (sales revert with them too).
  assert.equal(revertName(asRouted(withKnownErrors(routerAbi), data)), "SlippageExceeded");
  const named = revertName(asRouted(withKnownErrors([...routerAbi, ...SWAP_ERRORS_ABI]), data));
  assert.equal(named, "SlippageExceeded");
  assert.equal(buyRevertSkip(named, true)?.skip, "refused-by-keeper-slippage-cap");
  // OraclePaused from PriceGuard inside executePlan is named too.
  const pausedData = encodeErrorResult({ abi: priceGuardAbi, errorName: "OraclePaused", args: ["0x0000000000000000000000000000000000000002"] });
  assert.equal(revertName(asRouted(withKnownErrors([...routerAbi, ...SWAP_ERRORS_ABI]), pausedData)), "OraclePaused");
});

test("D-C-02: a refused keeper buy backs off without counting as a failure, never uses the failure cap and is never dropped", async () => {
  const NOW = 2_000_000_000;
  const refused: Target = { kind: "buy", id: "w:AAPL", owner: "w" };
  const book: FailureBook = {};
  let now = NOW;
  const counts: Record<string, number> = {};
  // Far more runs than DROP_AFTER_FAILS, each a weekday apart.
  for (let run = 0; run < DROP_AFTER_FAILS * 3; run++, now += 86_400) {
    const r = await executeRun({
      queues: [[], [refused], []],
      book,
      now,
      skip: (why) => (counts[why] = (counts[why] ?? 0) + 1),
      send: async () => ({ skip: "refused-by-keeper-slippage-cap", backoff: true }),
    });
    assert.deepEqual(r.drop, []);
    assert.equal(r.sent[0]?.skipped, "refused-by-keeper-slippage-cap");
    assert.equal(book["buy:w:AAPL"].fails, 0);
    // Backed off for PRICE_REFUSED_BACKOFF_SECONDS (the 15-minute runs in between skip it), then tried again.
    assert.equal(backedOff(book, refused, now + 3600), true);
    assert.equal(backedOff(book, refused, now + PRICE_REFUSED_BACKOFF_SECONDS), false);
  }
  assert.equal(counts["buy-refused-by-keeper-slippage-cap"], DROP_AFTER_FAILS * 3);
  assert.equal(counts["fail-limit"], undefined);
  assert.equal(counts["buy-backoff"], undefined);
  // The stored book keeps the back-off between runs.
  assert.ok(pruneBook(book, now)["buy:w:AAPL"]);
  // A later fill clears it.
  await executeRun({ queues: [[], [refused], []], book, now: now + 86_400, skip: () => {}, send: async () => ({ hash: "0x1" }) });
  assert.deepEqual(book["buy:w:AAPL"], { fails: 0, until: 0, ok: now + 86_400 });
});

test("D-C-02: a second run the same day skips a refused buy as backed off, without simulating it again", async () => {
  const book: FailureBook = {};
  const t: Target = { kind: "buy", id: "w:SPCX", owner: "w" };
  let sends = 0;
  const send = async () => (sends++, { skip: "refused-by-keeper-slippage-cap", backoff: true });
  await executeRun({ queues: [[], [t], []], book, now: 1_000_000, skip: () => {}, send });
  const skipped: string[] = [];
  await executeRun({ queues: [[], [t], []], book, now: 1_000_000 + 3600, skip: (w) => skipped.push(w), send });
  assert.equal(sends, 1);
  assert.deepEqual(skipped, ["buy-backoff"]);
});

test("D-C-02: refusals do not use the failure cap, so other buys in the same run are unaffected", async () => {
  const refusedBuys: Target[] = Array.from({ length: MAX_FAILED_PER_STEP + 3 }, (_, i) => ({ kind: "buy", id: `r${i}:AAPL`, owner: `r${i}` }));
  const honest: Target = { kind: "buy", id: "h:SPY", owner: "h" };
  const skipped: Record<string, number> = {};
  const r = await executeRun({
    queues: [[], [...refusedBuys, honest], []],
    book: {},
    now: 2_000_000_000,
    skip: (why) => (skipped[why] = (skipped[why] ?? 0) + 1),
    send: async (t) => (t.id === honest.id ? { hash: "0xh" } : { skip: "refused-by-keeper-slippage-cap", backoff: true }),
  });
  assert.equal(skipped["fail-limit"], undefined);
  assert.equal(r.sent.filter((x) => x.hash).length, 1);
  assert.equal(r.sent.filter((x) => x.error).length, 0);
});

test("a pause found at send time is a skip with no back-off: the next run checks priceOk again", async () => {
  const book: FailureBook = {};
  const t: Target = { kind: "buy", id: "w:GOOGL", owner: "w" };
  await executeRun({ queues: [[], [t], []], book, now: 1000, skip: () => {}, send: async () => ({ skip: "oracle-paused", backoff: false }) });
  assert.equal(book["buy:w:GOOGL"], undefined);
  assert.equal(backedOff(book, t, 1001), false);
});

// ---- Limit sell orders (SellRouter)

const OPEN = 1;
const FUTURE = 9_999_999_999;
const OWNER = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;
const order = (id: bigint, over: Partial<OpenOrder> = {}): OpenOrder => ({
  id,
  owner: OWNER,
  expiresAt: 0,
  maxSlippageBps: 100,
  source: 0,
  proceedsTo: 0,
  status: OPEN,
  stock: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  createdAt: 1000,
  amount: 10n ** 18n,
  limitPrice: 200_000_000n,
  ...over,
});
const fillOk = (minUsdcOut = 200_000_000n): FillState => ({ ok: true, reason: 0, minUsdcOut });
const fillNo = (reason: number): FillState => ({ ok: false, reason, minUsdcOut: 0n });

test("orders: canFill Ok and a minimum of at least 1 USDG is a fill; reasons map to waits; dust is skipped", () => {
  assert.equal(orderDecision(order(1n), fillOk(), 5000), "fill");
  assert.equal(orderDecision(order(1n), fillOk(MIN_BOT_ORDER_USDC - 1n), 5000), "dust");
  assert.equal(orderDecision(order(1n), fillNo(4), 5000), "not-allowed");
  assert.equal(orderDecision(order(1n), fillNo(5), 5000), "price-unavailable");
  assert.equal(orderDecision(order(1n), fillNo(6), 5000), "limit-not-reached");
  assert.equal(orderDecision(order(1n), fillNo(8), 5000), "router-off");
  assert.equal(orderDecision(order(1n), fillNo(9), 5000), "no-balance");
  assert.equal(orderDecision(order(1n), fillNo(10), 5000), "no-allowance");
  assert.equal(orderDecision(order(1n), undefined, 5000), "read-failed");
  assert.equal(orderDecision(order(1n, { status: 2 }), fillOk(), 5000), "closed");
});

test("orders: an order past its expiry at the pinned block's time is expired, whatever canFill said; canFill Expired too", () => {
  assert.equal(orderDecision(order(1n, { expiresAt: 4999 }), fillOk(), 5000), "expire");
  assert.equal(orderDecision(order(1n, { expiresAt: 5000 }), fillOk(), 5000), "fill"); // last valid second
  assert.equal(orderDecision(order(1n, { expiresAt: FUTURE }), fillNo(3), 5000), "expire");
});

function fakeChain(orders: OpenOrder[], checks: Map<bigint, FillState | undefined>, blockNumber = 777n, timestamp = 5000) {
  const seenBlocks: bigint[] = [];
  const pages: [number, number][] = [];
  const skipped: string[] = [];
  let blockCalls = 0;
  const deps: OrderScanDeps = {
    block: async () => {
      blockCalls++;
      return { number: blockNumber, timestamp };
    },
    count: async (b) => {
      seenBlocks.push(b);
      return BigInt(orders.length);
    },
    page: async (offset, limit, b) => {
      seenBlocks.push(b);
      pages.push([offset, limit]);
      return orders.slice(offset, offset + limit);
    },
    canFill: async (ids, b) => {
      seenBlocks.push(b);
      return ids.map((id) => checks.get(id));
    },
    skip: (w) => skipped.push(w),
  };
  return { deps, seenBlocks, pages, skipped, blockCalls: () => blockCalls };
}

test("orders: the scan reads the count, every page and every canFill at ONE pinned block", async () => {
  const orders = Array.from({ length: 250 }, (_, i) => order(BigInt(i + 1)));
  const checks = new Map<bigint, FillState | undefined>(orders.map((o) => [o.id, fillNo(6)]));
  checks.set(7n, fillOk());
  const c = fakeChain(orders, checks, 4242n);
  const scan = await scanSellOrders(c.deps, 0);
  assert.equal(c.blockCalls(), 1);
  assert.equal(c.seenBlocks.length, 1 + 3 + 3);
  assert.ok(c.seenBlocks.every((b) => b === 4242n));
  assert.deepEqual(c.pages, [
    [0, 100],
    [100, 100],
    [200, 50],
  ]);
  assert.equal(scan.blockNumber, 4242n);
  assert.equal(scan.checked, 250);
  assert.deepEqual(
    scan.fills.map((t) => [t.kind, t.id, t.owner]),
    [["order-fill", "7", OWNER]],
  );
  assert.equal(c.skipped.filter((s) => s === "order-limit-not-reached").length, 249);
  assert.equal(scan.nextOffset, 0);
});

test("orders: expired orders are collected for expireOrders, not filled", async () => {
  const orders = [order(1n, { expiresAt: 10 }), order(2n), order(3n, { expiresAt: FUTURE })];
  const checks = new Map<bigint, FillState | undefined>([
    [1n, fillOk()],
    [2n, fillOk()],
    [3n, fillNo(3)],
  ]);
  const scan = await scanSellOrders(fakeChain(orders, checks).deps, 0);
  assert.deepEqual(scan.expired, [1n, 3n]);
  assert.deepEqual(
    scan.fills.map((t) => t.id),
    ["2"],
  );
});

test("orders: a long list is scanned in bounded windows that resume next run", async () => {
  const orders = Array.from({ length: MAX_ORDERS_SCANNED_PER_RUN + 150 }, (_, i) => order(BigInt(i + 1)));
  const checks = new Map<bigint, FillState | undefined>();
  const first = await scanSellOrders(fakeChain(orders, checks).deps, 0);
  assert.equal(first.checked, MAX_ORDERS_SCANNED_PER_RUN);
  assert.equal(first.nextOffset, MAX_ORDERS_SCANNED_PER_RUN);
  const second = await scanSellOrders(fakeChain(orders, checks).deps, first.nextOffset);
  assert.equal(second.checked, 150);
  assert.equal(second.nextOffset, 0);
  // An offset past the end (orders closed since) starts again from 0.
  const third = await scanSellOrders(fakeChain(orders.slice(0, 10), checks).deps, 500);
  assert.equal(third.checked, 10);
});

test("orders: nothing is read when SellRouter is not deployed", async () => {
  const skipped: string[] = [];
  let built = 0;
  const r = await sellOrderStep(
    undefined,
    () => {
      built++;
      return fakeChain([order(1n)], new Map([[1n, fillOk()]])).deps;
    },
    0,
    (w) => skipped.push(w),
  );
  assert.equal(r, undefined);
  assert.equal(built, 0);
  assert.deepEqual(skipped, ["orders-not-deployed"]);
  const live = await sellOrderStep("0xcccccccccccccccccccccccccccccccccccccccc", () => fakeChain([order(1n)], new Map([[1n, fillOk()]])).deps, 0, () => {});
  assert.deepEqual(
    live?.fills.map((t) => t.id),
    ["1"],
  );
});

test("orders: a fill is sent only after its simulation passes; a failed simulation sends nothing", async () => {
  let sends = 0;
  const send = async () => {
    sends++;
    return "0xfill";
  };
  const ok = await simulateThenSend({ simulate: async () => "req", send, skipFor: () => undefined });
  assert.deepEqual(ok, { hash: "0xfill" });
  assert.equal(sends, 1);
  const refused = await simulateThenSend({ simulate: async () => Promise.reject(new Error("reverted")), send, skipFor: () => fillRevertSkip("BelowMinimum") });
  assert.deepEqual(refused, { skip: "refused-by-pool", backoff: false });
  const broken = await simulateThenSend({ simulate: async () => Promise.reject(new Error("execution reverted: something\nmore detail")), send, skipFor: () => undefined });
  assert.deepEqual(broken, { error: "execution reverted: something" });
  assert.equal(sends, 1);
});

test("orders: pool refusals, pauses and races found at send time are skips without back-off; unknown reverts are failures", () => {
  for (const n of ["SlippageExceeded", "PartialFill", "BelowMinimum"]) assert.deepEqual(fillRevertSkip(n), { skip: "refused-by-pool", backoff: false });
  assert.equal(fillRevertSkip("StalePrice")?.skip, "stale-price");
  assert.equal(fillRevertSkip("OraclePaused")?.skip, "oracle-paused");
  assert.equal(fillRevertSkip("SequencerDown")?.skip, "network-paused");
  assert.equal(fillRevertSkip("NotOpen")?.skip, "closed");
  assert.equal(fillRevertSkip("OrderHasExpired")?.skip, "closed");
  assert.equal(fillRevertSkip("NotExecutor")?.skip, "not-allowed");
  assert.equal(fillRevertSkip("NotSellRouter")?.skip, "router-off");
  assert.equal(fillRevertSkip(undefined), undefined);
  assert.equal(fillRevertSkip("SafeERC20FailedOperation"), undefined);
});

test("orders: fills take turns with the other steps and have their own cap and per-owner cap", async () => {
  const fills: Target[] = Array.from({ length: 30 }, (_, i) => ({ kind: "order-fill", id: String(i + 1), owner: `o${i % 2}` }));
  const buys: Target[] = [{ kind: "buy", id: "w:AAPL", owner: "w" }];
  const r = await executeRun({ queues: [[], buys, [], fills], book: {}, now: 1000, skip: () => {}, send: async (t) => ({ hash: `0x${t.id}` }) });
  assert.equal(r.sent.filter((x) => x.kind === "buy" && x.hash).length, 1);
  const filled = r.sent.filter((x) => x.kind === "order-fill" && x.hash).length;
  assert.ok(filled <= STEP_CAP["order-fill"]);
  assert.equal(filled, 2 * MAX_PER_OWNER); // two owners, at most MAX_PER_OWNER each
});

test("orders: expired ids are closed in batches, at most MAX_EXPIRE_TX_PER_RUN per run", async () => {
  const ids = Array.from({ length: EXPIRE_BATCH * (MAX_EXPIRE_TX_PER_RUN + 1) + 5 }, (_, i) => BigInt(i + 1));
  const batches: bigint[][] = [];
  const skipped: string[] = [];
  const out = await expireSellOrders(
    {
      expire: async (b) => {
        batches.push(b);
        return { hash: "0xe" };
      },
      skip: (w) => skipped.push(w),
    },
    ids,
  );
  assert.equal(out.length, MAX_EXPIRE_TX_PER_RUN);
  assert.ok(batches.every((b) => b.length <= EXPIRE_BATCH));
  assert.equal(batches[0][0], 1n);
  assert.equal(skipped.filter((s) => s === "order-expire-run-limit").length, 2);
  assert.deepEqual(await expireSellOrders({ expire: async () => ({ hash: "0x" }), skip: () => {} }, []), []);
});

test("orders: the stored scan offset survives a round trip and older memory without it still parses", () => {
  assert.equal(parseMemory({ scheduleCursor: 1, planOffset: 0, book: {}, orderOffset: 300 }).orderOffset, 300);
  assert.deepEqual(parseMemory({ scheduleCursor: 2, planOffset: 5, book: {} }), { scheduleCursor: 2, planOffset: 5, book: {} });
  assert.equal(parseMemory({ orderOffset: -1 }).orderOffset, undefined);
});

test("orders: fills that each fit alone but not together are dropped before any send (oldest kept)", async () => {
  const orders = [order(1n, { createdAt: 10 }), order(2n, { createdAt: 20 }), order(3n, { createdAt: 30, source: 1 })];
  const checks = new Map<bigint, FillState | undefined>(orders.map((o) => [o.id, fillOk()]));
  const c = fakeChain(orders, checks);
  const free = new Map<string, bigint | undefined>([
    [fundingKey(orders[0]), orders[0].amount],
    [fundingKey(orders[2]), undefined],
  ]);
  const scan = await scanSellOrders({ ...c.deps, free: async () => free }, 0);
  assert.deepEqual(
    scan.fills.map((t) => t.id),
    ["1", "3"],
    "order 2 would only revert after order 1 fills; order 3's balance is unknown, so the simulation decides",
  );
  assert.equal(c.skipped.filter((s) => s === "order-no-balance-together").length, 1);
  // A failed balance read keeps every fill.
  const kept = await scanSellOrders({ ...fakeChain(orders, checks).deps, free: async () => Promise.reject(new Error("rpc")) }, 0);
  assert.equal(kept.fills.length, 3);
  assert.deepEqual([...overcommitted(orders, new Map([[fundingKey(orders[0]), 2n * orders[0].amount]]))], []);
});

test("orders: the keeper and the Sell page agree: an older order waiting for its price still holds its tokens", async () => {
  // 1 token free. Order 1 (older) waits for its price; order 2 (newer) is fillable. The Sell page shows order 1
  // "Reserved for this order" and order 2 "Can't fill" (lib/sell.ts allocateFree), so the keeper skips order 2.
  const orders = [order(1n, { createdAt: 10 }), order(2n, { createdAt: 20 })];
  const checks = new Map<bigint, FillState | undefined>([
    [1n, fillNo(6)],
    [2n, fillOk()],
  ]);
  const c = fakeChain(orders, checks);
  let asked: string[] = [];
  const scan = await scanSellOrders(
    {
      ...c.deps,
      free: async (os) => {
        asked = os.map((o) => o.id.toString());
        return new Map([[fundingKey(orders[0]), orders[0].amount]]);
      },
    },
    0,
  );
  assert.deepEqual(asked, ["1", "2"], "the waiting order of the same owner, stock and place is part of the allocation");
  assert.deepEqual(scan.fills, []);
  assert.equal(c.skipped.filter((s) => s === "order-no-balance-together").length, 1);
  // The same verdict as the page's shared function.
  assert.deepEqual([...unfundedOrders(orders, () => orders[0].amount, 0)], ["2"]);
  // Enough for both: the fillable one goes.
  const both = await scanSellOrders({ ...fakeChain(orders, checks).deps, free: async () => new Map([[fundingKey(orders[0]), 2n * orders[0].amount]]) }, 0);
  assert.deepEqual(both.fills.map((t) => t.id), ["2"]);
});

