import { randomUUID } from "node:crypto";
import { createPublicClient, createWalletClient, erc20Abi, http, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { factoryAbi, giftBoxAbi, payrollAbi, routerAbi, sellRouterAbi, vaultAbi } from "@/lib/abis";
import { ADDR, GIFT_BOX, IS_DEPLOYED, SELL_ROUTER } from "@/lib/contracts";
import { CHAIN, RPC_URL } from "@/lib/network";
import { configured, db, json } from "@/lib/server/backend";
import {
  DROP_AFTER_FAILS,
  LOCK_TTL_SECONDS,
  MAX_TX_PER_INVOCATION,
  MAX_TX_PER_RUN,
  SWAP_ERRORS_ABI,
  TIME_BUDGET_MS,
  addDailyTx,
  advanceScan,
  buyRevertSkip,
  cronAuthorized,
  dailyTxLeft,
  dropPlanRow,
  emptyMemory,
  executeRun,
  expireSellOrders,
  fillRevertSkip,
  fundingKey,
  isRouterKeeper,
  keeperCapped,
  maxBlockAgeSeconds,
  maxTxPerDay,
  memoryLockStore,
  needsScan,
  newCounters,
  parseMemory,
  planDecision,
  pruneBook,
  readChainHealth,
  refundExpiredGifts,
  runPages,
  sellOrderStep,
  simulateThenSend,
  scanWindow,
  scheduleDecision,
  withLock,
  type ChainHealth,
  type FillState,
  type KeeperMemory,
  type LockStore,
  type PageOutcome,
  type ScanState,
  type Target,
} from "@/lib/server/keeper";
import { zipOrders, type OrderData } from "@/lib/sell";
import { revertName, withKnownErrors } from "@/lib/txError";

/** SipRouter v2 planView as viem decodes it (only the fields the bot reads). */
type PlanViewResult = {
  plan: { usdcPerBuy: bigint; nextBuyAt: number; maxSlippageBps: number };
  active: boolean;
  /** The slot is reached and not more than half an interval old (a later slot is skipped, delta audit D-C-03). */
  due: boolean;
  /** False for a stale price, an issuer's feed pause (oraclePaused, D-C-01) or a network pause. */
  priceOk: boolean;
  priceUpdatedAt: bigint;
  maxPriceAge: number;
  sequencerOk: boolean;
  allowance: bigint;
  balance: bigint;
};

/**
 * The trigger bot (the SaveEZ keeper). Vercel's cron calls this on a timer (vercel.json). It runs every
 * due payroll schedule and every due recurring buy, so "invest on a schedule" happens without anyone
 * clicking. It also sends expired, unopened gift boxes back to their senders (GiftBox.refundExpired).
 *
 * Recurring buys (SipRouter v2): the bot sends executePlan from KEEPER_PRIVATE_KEY, which must be the
 * address fixed as `SipRouter.keeper()` at deployment. It skips every plan whose canExecute(user, bot)
 * is false (the user switched the keeper off), plans that are not due (planView.due: a slot more than half
 * an interval old is skipped on chain, delta audit D-C-03), and plans that would revert now for a stale
 * price, an issuer's feed pause or a sequencer pause (planView.priceOk), so they do not count as failures.
 * Keeper runs fill at most SipRouter.keeperMaxSlippageBps below the oracle price (D-C-02); a buy the pool
 * refuses at that limit is a skip with a back-off, not a failure. Paydays: one runSchedule
 * per due schedule per run; Payroll v2 pays one payday and skips to the next future slot by itself.
 *
 * Limit sell orders (SellRouter, when deployed): the bot reads the open orders in pages at one pinned block
 * (openOrderCountAll, openOrders and canFill all at the same block number), simulates fillOrder for every
 * order canFill says is fillable by the keeper (not expired, keeper allowed, fresh price, limit reached,
 * tokens and approval in place, minimum at least 1 USDG), and sends it. It must be SellRouter.keeper()
 * (the same address as SipRouter's keeper); otherwise fills are skipped. Orders past their expiry are
 * closed with expireOrders (anyone may; it moves nothing). The scan resumes at a stored offset.
 *
 * Fair runs (audit W-02, rules in lib/server/keeper.ts): paydays, buys, gift refunds and order fills take turns,
 * each step and each owner has a cap, failed simulations do not use send slots, failing targets back
 * off between runs, dust (under 1 USDC) is skipped, and the scans resume where the last run stopped.
 * The cursors and the back-off list live in the keeper_state table when the database is connected.
 *
 * Throughput (mainnet readiness item A): vercel.json calls this every 15 minutes on weekdays. One call works in
 * pages (lib/server/keeper.ts runPages): read the next window, send up to MAX_TX_PER_RUN, and go on until every
 * scan has gone round once, or until MAX_TX_PER_INVOCATION, KEEPER_MAX_TX_PER_DAY or the time budget is reached.
 * A window whose kind hit its cap is read again on the next page. Only one call runs at a time (a lock row in
 * keeper_state; an in-memory lock for one warm instance without a database).
 *
 * Chain-stall guard (item G): before the first page and before every later one, the latest block is read; if
 * it is older than KEEPER_MAX_BLOCK_AGE_SECONDS nothing more is sent and the answer carries `skippedRun`
 * (reason "chain-stalled", or "chain-unreadable" when the block cannot be read).
 *
 * Server-only settings (set in Vercel, never in the repo or chat):
 *   CRON_SECRET          shared secret Vercel sends with each cron call
 *   KEEPER_PRIVATE_KEY   a dedicated bot wallet that only pays gas (holds no user money); for recurring
 *                        buys it must be the keeper address SipRouter was deployed with
 *   KEEPER_RPC_URL       optional, defaults to NEXT_PUBLIC_RPC_URL or the public RPC of the network
 *                        the site runs on (NEXT_PUBLIC_NETWORK). Use a paid RPC on mainnet.
 *   KEEPER_MAX_BLOCK_AGE_SECONDS  optional, default 300 (kept within 60 to 1800): skip the run on an older block
 *   KEEPER_MAX_TX_PER_DAY         optional, default 500 (kept within 25 to 5000): most keeper sends per UTC day
 * On mainnet the bot wallet pays real ETH for gas: keep only a small amount in it.
 * Without them the route does nothing and says it is not set up.
 */
export const maxDuration = 300;

/** Schedules read per page (the scan wraps around and resumes on the next page or run). */
const SCHEDULE_SCAN = 300;
/** Plan rows read per page, in a fixed order, resuming at the stored offset. */
const PLAN_SCAN = 300;
/** Reads per multicall. */
const CHUNK = 100;
const MEMORY_KEY = "memory";
/** Most a send waits for its receipt, so one slow transaction cannot use the whole time budget. */
const RECEIPT_TIMEOUT_MS = 30_000;

/** Kept for a warm instance when there is no database (payroll and gifts still run without one). */
let localMemory: KeeperMemory = emptyMemory();
/** The lock without a database: one warm instance only (on mainnet the database is required). */
const localLock = memoryLockStore();

async function loadMemory(): Promise<KeeperMemory> {
  if (!configured()) return localMemory;
  try {
    const { data, error } = await db().from("keeper_state").select("value").eq("key", MEMORY_KEY).maybeSingle();
    if (error) throw error;
    return data ? parseMemory(data.value) : emptyMemory();
  } catch {
    // Table missing or database down: run anyway with what this instance remembers.
    return localMemory;
  }
}

async function saveMemory(m: KeeperMemory) {
  localMemory = m;
  if (!configured()) return;
  const { error } = await db().from("keeper_state").upsert({ key: MEMORY_KEY, value: m, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) console.error("keeper memory not saved:", error.message);
}

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * The run lock in keeper_state (lib/server/keeper.ts acquireLock): an INSERT of the lock key (a second INSERT
 * fails on the primary key, Postgres code 23505), or one UPDATE that only matches a row older than the lock's
 * time to live (a run that died). Released only with this run's own token.
 */
function dbLockStore(): LockStore {
  return {
    async insert(key, holder, atMs) {
      const { error } = await db().from("keeper_state").insert({ key, value: { holder, at: iso(atMs) }, updated_at: iso(atMs) });
      if (!error) return "ok";
      if (error.code === "23505") return "taken";
      throw new Error(error.message);
    },
    async takeOverStale(key, holder, atMs, staleBeforeMs) {
      const { data, error } = await db()
        .from("keeper_state")
        .update({ value: { holder, at: iso(atMs) }, updated_at: iso(atMs) })
        .eq("key", key)
        .lt("updated_at", iso(staleBeforeMs))
        .select("key");
      if (error) throw new Error(error.message);
      return (data ?? []).length > 0;
    },
    async release(key, holder) {
      const { error } = await db().from("keeper_state").delete().eq("key", key).eq("value->>holder", holder);
      if (error) console.error("keeper lock not released (it expires by itself):", error.message);
    },
  };
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** A chain verdict as JSON (the block number as a string). */
const healthJson = (h: ChainHealth) => ({ ...h, blockNumber: h.blockNumber !== undefined ? String(h.blockNumber) : undefined });

export async function GET(request: Request) {
  if (!cronAuthorized(request.headers.get("authorization"), process.env.CRON_SECRET)) return json({ error: "Not allowed." }, 401);
  const key = process.env.KEEPER_PRIVATE_KEY;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) return json({ error: "The trigger bot is not set up." }, 503);
  if (!IS_DEPLOYED) return json({ error: "SaveEZ is not deployed on this network yet." }, 503);

  const transport = http(process.env.KEEPER_RPC_URL || RPC_URL);
  const pub = createPublicClient({ chain: CHAIN, transport });
  const account = privateKeyToAccount(key as `0x${string}`);
  const wallet = createWalletClient({ chain: CHAIN, transport, account });
  const maxAge = maxBlockAgeSeconds(process.env.KEEPER_MAX_BLOCK_AGE_SECONDS);
  const latest = async () => {
    const b = await pub.getBlock({ blockTag: "latest" });
    return { number: b.number, timestamp: Number(b.timestamp) };
  };
  const health = () => readChainHealth(latest, Math.floor(Date.now() / 1000), maxAge);

  // Chain-stall guard (item G), before the lock, the memory or any scan: a stalled chain changes nothing.
  const first = await health();
  if (!first.ok) {
    console.warn("keeper run skipped:", first.message);
    return json({ bot: account.address, skippedRun: healthJson(first), sent: [], skipped: { [first.reason]: 1 } });
  }

  // One run at a time: a slow run and the next cron call (or a repeated cron call) never send together.
  const r = await withLock(configured() ? dbLockStore() : localLock, randomUUID(), Date.now(), () => keeperRun({ pub, wallet, account, latest, health }), LOCK_TTL_SECONDS);
  if (!r.ran) {
    const reason = r.reason === "held" ? "another-run-in-progress" : "lock-unavailable";
    const message =
      r.reason === "held" ? "Another keeper run is still working, so this one sent nothing." : "Could not take the keeper lock in the database, so nothing was sent (a second sender is never risked).";
    console.warn("keeper run skipped:", message);
    return json({ bot: account.address, skippedRun: { reason, message }, sent: [], skipped: { [reason]: 1 } });
  }
  return json(r.value);
}

type RunDeps = {
  pub: ReturnType<typeof createPublicClient>;
  wallet: ReturnType<typeof createWalletClient>;
  account: ReturnType<typeof privateKeyToAccount>;
  latest: () => Promise<{ number: bigint; timestamp: number }>;
  health: () => Promise<ChainHealth>;
};

type ScanName = "schedules" | "plans" | "orders" | "gifts";

async function keeperRun({ pub, wallet, account, latest, health }: RunDeps) {
  const started = Date.now();
  const now = Math.floor(started / 1000);
  const shouldStop = () => Date.now() - started > TIME_BUDGET_MS;
  const skipped: Record<string, number> = {};
  const skip = (why: string) => (skipped[why] = (skipped[why] ?? 0) + 1);
  const memory = await loadMemory();
  const book = pruneBook(memory.book, now);

  // Daily send cap: a flood of tiny plans or orders cannot cost more than this in gas per UTC day.
  const perDay = maxTxPerDay(process.env.KEEPER_MAX_TX_PER_DAY);
  const left = dailyTxLeft(memory, now, perDay);
  if (left === 0) {
    skip("daily-limit");
    console.warn("keeper run skipped: the daily send cap is reached", JSON.stringify({ perDay }));
    return { bot: account.address, skippedRun: { reason: "daily-limit", message: `The keeper already sent ${perDay} transactions today (UTC), the daily cap (KEEPER_MAX_TX_PER_DAY).` }, sent: [], skipped };
  }
  const maxTx = Math.min(MAX_TX_PER_INVOCATION, left);

  // Read once per run: the keepers SipRouter and SellRouter trust, and SipRouter's keeper slippage cap.
  let routerKeeper: Address | undefined;
  let keeperCapBps: number | undefined;
  try {
    routerKeeper = (await pub.readContract({ address: ADDR.router, abi: routerAbi, functionName: "keeper" })) as Address;
  } catch {
    routerKeeper = undefined;
  }
  try {
    keeperCapBps = Number(await pub.readContract({ address: ADDR.router, abi: routerAbi, functionName: "keeperMaxSlippageBps" }));
  } catch {
    keeperCapBps = undefined; // only changes the skip's label, never what is sent
  }
  // A key that is not the router's keeper can only run plans whose owners approved it as an executor,
  // and must never delete rows as "not allowed" (that would de-register everyone after a key mistake).
  const botIsKeeper = isRouterKeeper(routerKeeper, account.address);
  if (!botIsKeeper) {
    skip("buys-bot-key-is-not-the-router-keeper");
    console.warn("keeper: KEEPER_PRIVATE_KEY is not SipRouter.keeper(); only plans that approved this address as an executor can run", JSON.stringify({ bot: account.address, routerKeeper: routerKeeper ?? null }));
  }
  // canFill(id) answers for SellRouter.keeper(); only when this bot IS that keeper are fills queued.
  const sellRouter = SELL_ROUTER;
  let sellKeeperOk = false;
  if (sellRouter) {
    let sellKeeper: Address | undefined;
    try {
      sellKeeper = (await pub.readContract({ address: sellRouter, abi: sellRouterAbi, functionName: "keeper" })) as Address;
    } catch {
      sellKeeper = undefined;
    }
    sellKeeperOk = isRouterKeeper(sellKeeper, account.address);
    if (!sellKeeperOk) console.warn("keeper: KEEPER_PRIVATE_KEY is not SellRouter.keeper(); order fills skipped", JSON.stringify({ bot: account.address, sellKeeper: sellKeeper ?? null }));
  }

  // Where each scan stands in this run; `total` is learned on its first read.
  const UNKNOWN = Number.MAX_SAFE_INTEGER;
  const giftBox = GIFT_BOX;
  const scans: Record<ScanName, ScanState> = {
    schedules: { cursor: memory.scheduleCursor, scanned: 0, total: UNKNOWN, done: false },
    plans: { cursor: memory.planOffset, scanned: 0, total: UNKNOWN, done: !configured() },
    orders: { cursor: memory.orderOffset ?? 0, scanned: 0, total: UNKNOWN, done: false },
    gifts: { cursor: 0, scanned: 0, total: 1, done: !giftBox },
  };
  if (!configured()) skip("buys-no-database");
  if (!giftBox) skip("gifts-not-deployed");
  const kindOf = { schedules: "payday", plans: "buy", orders: "order-fill", gifts: "gift-refund" } as const;
  /** Buys whose keeper run is held to the keeper cap rather than the plan's own price limit. */
  const capped = new Set<string>();
  const counters = newCounters();
  const expired = new Map<string, bigint>();
  let ordersChecked = 0;
  let fillable = 0;
  let txSent = 0;

  // Simulate first (the contract's own checks decide), then send. A failure is reported and backed off, never retried here.
  // A buy refused on price (the keeper cap) or caught by a pause after the read is a skip, not a failure.
  const send = async (t: Target) => {
    const call =
      t.kind === "payday"
        ? ({ address: ADDR.payroll, abi: payrollAbi, functionName: "runSchedule", args: [BigInt(t.id)] } as const)
        : t.kind === "gift-refund"
          ? ({ address: giftBox!, abi: giftBoxAbi, functionName: "refundExpired", args: [BigInt(t.id)] } as const)
          : t.kind === "order-fill"
            ? ({ address: sellRouter!, abi: sellRouterAbi, functionName: "fillOrder", args: [BigInt(t.id)] } as const)
            : (() => {
                const [user, asset] = t.id.split(":") as [Address, Address];
                return { address: ADDR.router, abi: routerAbi, functionName: "executePlan", args: [user, asset] } as const;
              })();
    // Every SaveEZ error is added so a revert from a called contract (PriceGuard inside SipRouter or
    // SellRouter, or the exchange adapter's SlippageExceeded) is named.
    const abi = withKnownErrors([...call.abi, ...SWAP_ERRORS_ABI]);
    return simulateThenSend({
      simulate: async () => (await pub.simulateContract({ ...(call as Parameters<typeof pub.simulateContract>[0]), abi, account })).request,
      send: async (req) => {
        const hash = await wallet.writeContract(req as Parameters<typeof wallet.writeContract>[0]);
        await pub.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS });
        return hash;
      },
      skipFor: (e) => (t.kind === "buy" ? buyRevertSkip(revertName(e), capped.has(t.id)) : t.kind === "order-fill" ? fillRevertSkip(revertName(e)) : undefined),
    });
  };

  const page = async (index: number, txBudget: number): Promise<PageOutcome> => {
    const paydays: Target[] = [];
    const refunds: Target[] = [];
    const buys: Target[] = [];
    const fills: Target[] = [];
    const moved: Partial<Record<ScanName, { read: number; next: number; total: number }>> = {};

    // 1. Payroll schedules (numbered 1..scheduleCount): a window of them from the cursor.
    if (needsScan(scans.schedules, index)) {
      try {
        const count = Number(await pub.readContract({ address: ADDR.payroll, abi: payrollAbi, functionName: "scheduleCount" }));
        const win = scanWindow(scans.schedules.cursor, count, SCHEDULE_SCAN);
        for (const ids of chunks(win.ids, CHUNK)) {
          const rows = await pub.multicall({
            allowFailure: true,
            contracts: ids.map((id) => ({ address: ADDR.payroll, abi: payrollAbi, functionName: "getSchedule", args: [BigInt(id)] }) as const),
          });
          const schedules = rows.map((r, i) => (r.status === "success" ? { id: ids[i], s: r.result as unknown as readonly [Address, number, number, boolean, bigint] } : null));
          const employers = [...new Set(schedules.filter((x) => x !== null).map((x) => x.s[0].toLowerCase() as Address))];
          const balances = await pub.multicall({
            allowFailure: true,
            contracts: employers.map((e) => ({ address: ADDR.payroll, abi: payrollAbi, functionName: "employerBalance", args: [e] }) as const),
          });
          const balanceOf = new Map(employers.map((e, i) => [e, balances[i].status === "success" ? (balances[i].result as bigint) : 0n]));
          for (const x of schedules) {
            if (!x) {
              skip("payday-read-failed");
              continue;
            }
            const employer = x.s[0].toLowerCase() as Address;
            const d = scheduleDecision({ active: x.s[3], interval: Number(x.s[1]), nextPayAt: Number(x.s[2]), total: x.s[4], employerBalance: balanceOf.get(employer) ?? 0n }, now);
            if (d !== "run") skip(`payday-${d}`);
            else paydays.push({ kind: "payday", id: String(x.id), owner: employer, dueAt: Number(x.s[2]) });
          }
        }
        moved.schedules = { read: win.ids.length, next: win.next, total: count };
      } catch {
        skip("paydays-read-failed"); // a read error never stops the other steps
        scans.schedules = { ...scans.schedules, done: true };
      }
    }

    // 2. Gift boxes: every pending box past its expiry can be refunded; the contract only ever pays the sender.
    if (giftBox && needsScan(scans.gifts, index)) {
      try {
        await refundExpiredGifts(
          {
            nextId: async () => (await pub.readContract({ address: giftBox, abi: giftBoxAbi, functionName: "nextId" })) as bigint,
            giftsOf: async (ids) =>
              (await pub.multicall({
                allowFailure: false,
                contracts: ids.map((id) => ({ address: giftBox, abi: giftBoxAbi, functionName: "giftOf", args: [id] }) as const),
              })) as { status: number; expiresAt: number }[],
            refund: async (id) => {
              refunds.push({ kind: "gift-refund", id: String(id) });
            },
            skip,
          },
          now,
        );
        moved.gifts = { read: 1, next: 0, total: 1 };
      } catch {
        skip("gifts-read-failed");
        scans.gifts = { ...scans.gifts, done: true };
      }
    }

    // 3. Recurring buys registered in the account database: a page of rows in a fixed order from the offset.
    // SipRouter v2 only lets the user, its fixed keeper (unless the user opted out) or an approved executor
    // run a buy (audit M-01), so each row is checked with canExecute(user, this bot) before anything is sent.
    if (configured() && needsScan(scans.plans, index)) {
      const readRows = (from: number) =>
        db()
          .from("recurring_plans")
          .select("wallet, asset", { count: "exact" })
          .order("wallet", { ascending: true })
          .order("asset", { ascending: true })
          .range(from, from + PLAN_SCAN - 1);
      let from = scans.plans.cursor;
      let res = await readRows(from);
      // The list got shorter than the stored offset: start again from the top. With an exact count PostgREST may
      // answer an offset past the end with an error (416, PGRST103) instead of no rows, so retry once from 0 either way.
      if (from > 0 && (res.error || (res.data ?? []).length === 0)) {
        from = 0;
        scans.plans = { ...scans.plans, cursor: 0 };
        res = await readRows(0);
      }
      if (res.error) {
        skip("buys-read-failed");
        scans.plans = { ...scans.plans, done: true };
      } else {
        const rows = res.data ?? [];
        const total = res.count ?? from + rows.length;
        for (const group of chunks(rows, CHUNK)) {
          const reads = await pub
            .multicall({
              allowFailure: true,
              contracts: group.flatMap((row) => [
                // One planView: the plan, its price and sequencer check, and the wallet's allowance and balance.
                { address: ADDR.router, abi: routerAbi, functionName: "planView", args: [row.wallet as Address, row.asset as Address] } as const,
                { address: ADDR.router, abi: routerAbi, functionName: "canExecute", args: [row.wallet as Address, account.address] } as const,
              ]),
            })
            .catch(() => null);
          if (!reads) {
            skip("buys-read-failed");
            continue;
          }
          for (let i = 0; i < group.length; i++) {
            const [view, can] = reads.slice(i * 2, i * 2 + 2);
            if (view.status !== "success" || can.status !== "success") {
              skip("buy-read-failed");
              continue;
            }
            const v = view.result as unknown as PlanViewResult;
            const d = planDecision(
              {
                usdcPerBuy: v.active ? v.plan.usdcPerBuy : 0n,
                nextBuyAt: Number(v.plan.nextBuyAt),
                due: v.due,
                allowance: v.allowance,
                walletUsdc: v.balance,
                canExecute: can.result as boolean,
                priceOk: v.priceOk,
                sequencerOk: v.sequencerOk,
                priceUpdatedAt: Number(v.priceUpdatedAt),
                maxPriceAge: Number(v.maxPriceAge),
              },
              now,
            );
            if (dropPlanRow(d, botIsKeeper)) {
              await db().from("recurring_plans").delete().eq("wallet", group[i].wallet).eq("asset", group[i].asset);
              skip(`buy-${d}`);
            } else if (d !== "run") skip(`buy-${d}`);
            else {
              const id = `${group[i].wallet}:${group[i].asset}`;
              if (keeperCapped(Number(v.plan.maxSlippageBps), keeperCapBps, botIsKeeper)) capped.add(id);
              buys.push({ kind: "buy", id, owner: String(group[i].wallet).toLowerCase(), dueAt: Number(v.plan.nextBuyAt) });
            }
          }
        }
        moved.plans = { read: rows.length, next: from + rows.length >= total ? 0 : from + rows.length, total };
      }
    }

    // 4. Limit sell orders (SellRouter): every read at ONE pinned block, so count, pages and canFill agree.
    // Expired orders are collected either way (closing them is open to anyone and moves nothing).
    if (needsScan(scans.orders, index)) {
      try {
        const scan = await sellOrderStep(
          sellRouter,
          (router) => ({
            block: latest,
            count: async (blockNumber) => (await pub.readContract({ address: router, abi: sellRouterAbi, functionName: "openOrderCountAll", blockNumber })) as bigint,
            page: async (offset, limit, blockNumber) => {
              const [ids, list] = (await pub.readContract({
                address: router,
                abi: sellRouterAbi,
                functionName: "openOrders",
                args: [BigInt(offset), BigInt(limit)],
                blockNumber,
              })) as unknown as [readonly bigint[], readonly OrderData[]];
              return zipOrders(ids, list);
            },
            canFill: async (ids, blockNumber) => {
              const rows = await pub.multicall({
                allowFailure: true,
                blockNumber,
                contracts: ids.map((id) => ({ address: router, abi: sellRouterAbi, functionName: "canFill", args: [id] }) as const),
              });
              return rows.map((r) => {
                if (r.status !== "success") return undefined;
                const [ok, reason, minUsdcOut] = r.result as unknown as [boolean, number, bigint];
                return { ok, reason, minUsdcOut } satisfies FillState;
              });
            },
            // Free balance per owner, stock and place, only where an order is fillable (a few reads), so orders
            // that hold nothing under the shared allocation (lib/sell.ts) are dropped before any send.
            free: async (orders, blockNumber) => {
              const keys = [...new Map(orders.map((o) => [fundingKey(o), o])).values()];
              const owners = [...new Set(keys.filter((o) => Number(o.source) === 0).map((o) => String(o.owner).toLowerCase()))] as Address[];
              const vaults = await pub.multicall({
                allowFailure: true,
                blockNumber,
                contracts: owners.map((w) => ({ address: ADDR.factory, abi: factoryAbi, functionName: "vaultOf", args: [w] }) as const),
              });
              const vaultOf = new Map<string, Address | undefined>(owners.map((w, i) => [w.toLowerCase(), vaults[i]?.status === "success" ? (vaults[i].result as Address) : undefined]));
              const rows = await pub.multicall({
                allowFailure: true,
                blockNumber,
                contracts: keys.map((o) =>
                  Number(o.source) === 0
                    ? ({ address: vaultOf.get(String(o.owner).toLowerCase()) ?? ADDR.factory, abi: vaultAbi, functionName: "idleOf", args: [o.stock] } as const)
                    : ({ address: o.stock, abi: erc20Abi, functionName: "balanceOf", args: [o.owner] } as const),
                ),
              });
              return new Map(
                keys.map((o, i) => {
                  const noVault = Number(o.source) === 0 && !vaultOf.get(String(o.owner).toLowerCase());
                  return [fundingKey(o), !noVault && rows[i]?.status === "success" ? (rows[i].result as bigint) : undefined];
                }),
              );
            },
            skip,
          }),
          scans.orders.cursor,
          skip,
        );
        if (!scan) scans.orders = { ...scans.orders, done: true };
        else {
          ordersChecked += scan.checked;
          for (const id of scan.expired) expired.set(id.toString(), id);
          if (sellKeeperOk) {
            fills.push(...scan.fills);
            fillable += scan.fills.length;
          } else for (let i = 0; i < scan.fills.length; i++) skip("order-bot-key-is-not-the-sell-keeper");
          moved.orders = { read: scan.checked, next: scan.nextOffset, total: scan.total };
        }
      } catch {
        skip("orders-read-failed"); // a read error never stops the other steps
        scans.orders = { ...scans.orders, done: true };
      }
    }

    // executeRun orders each step fairly (proven first, then oldest due) and takes turns between steps. The
    // per-owner and failure caps hold for the whole run (counters); the send budget is this page's.
    const out = await executeRun({ queues: [paydays, buys, refunds, fills], book, now, skip, shouldStop, maxTx: txBudget, counters, send });
    const cappedKinds = new Set(out.capped);
    for (const k of Object.keys(moved) as ScanName[]) {
      const m = moved[k]!;
      scans[k] = advanceScan(scans[k], m.read, m.next, m.total, cappedKinds.has(kindOf[k]));
    }
    txSent += out.sent.filter((x) => x.hash).length;
    // Saved after every page, so a run cut off later still moves on next time.
    await saveMemory({ scheduleCursor: scans.schedules.cursor, planOffset: scans.plans.cursor, book, orderOffset: scans.orders.cursor, daily: addDailyTx(memory, now, txSent) });
    return { sent: out.sent, drop: out.drop, more: (Object.keys(scans) as ScanName[]).some((k) => needsScan(scans[k], index + 1)) };
  };

  const run = await runPages({ maxTx, health, page, shouldStop });
  const { sent, drop } = run;
  const stalled = run.health && !run.health.ok ? run.health : undefined;
  if (stalled) console.warn("keeper run stopped:", stalled.message);

  // A plan that failed DROP_AFTER_FAILS times in a row is dropped; the owner can register it again.
  for (const t of drop.filter((x) => x.kind === "buy")) {
    const [w, a] = t.id.split(":");
    if (configured()) await db().from("recurring_plans").delete().eq("wallet", w).eq("asset", a);
    skip(`buy-dropped-after-${DROP_AFTER_FAILS}-failures`);
  }

  // 5. Close expired sell orders (anyone may; it only marks them expired). Simulated first, a few batches per run,
  // only while the chain is healthy and the time budget lasts.
  const expiredOrders = [...expired.values()];
  let expiredSent: { ids: bigint[]; hash?: string; error?: string }[] = [];
  if (sellRouter && expiredOrders.length > 0) {
    const h = stalled ?? (await health());
    if (!h.ok) skip(`order-expire-${h.reason}`);
    else
      expiredSent = await expireSellOrders(
        {
          skip,
          shouldStop,
          expire: (ids) =>
            simulateThenSend({
              simulate: async () => (await pub.simulateContract({ address: sellRouter, abi: withKnownErrors(sellRouterAbi), functionName: "expireOrders", args: [ids], account })).request,
              send: async (req) => {
                const hash = await wallet.writeContract(req as Parameters<typeof wallet.writeContract>[0]);
                await pub.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS });
                return hash;
              },
            }),
        },
        expiredOrders,
      );
  }
  txSent += expiredSent.filter((x) => x.hash).length;

  // A run whose first page never started (a stalled chain) leaves the stored memory as it was.
  if (run.pages > 0 || expiredSent.length > 0)
    await saveMemory({ scheduleCursor: scans.schedules.cursor, planOffset: scans.plans.cursor, book: pruneBook(book, now), orderOffset: scans.orders.cursor, daily: addDailyTx(memory, now, txSent) });
  // Alert: a run that hit a cap means a backlog (or an attack) worth a look.
  if (skipped["run-limit"] || skipped["fail-limit"] || skipped["owner-limit"] || skipped["time-limit"] || run.stopped === "tx-cap" || run.stopped === "time-budget" || run.stopped === "page-cap") {
    console.warn(
      "keeper run hit a cap",
      JSON.stringify({
        stopped: run.stopped,
        pages: run.pages,
        txSent,
        maxTx,
        perPage: MAX_TX_PER_RUN,
        runLimit: skipped["run-limit"] ?? 0,
        failLimit: skipped["fail-limit"] ?? 0,
        ownerLimit: skipped["owner-limit"] ?? 0,
        timeLimit: skipped["time-limit"] ?? 0,
      }),
    );
  }
  const fillsSent = sent.filter((x) => x.kind === "order-fill");
  const orders = {
    checked: ordersChecked,
    fillable,
    filled: fillsSent.filter((x) => x.hash).length,
    fillFailed: fillsSent.filter((x) => x.error).length,
    expired: expiredSent.filter((x) => x.hash).reduce((n, x) => n + x.ids.length, 0),
    expireTx: expiredSent.map((x) => ({ count: x.ids.length, ...(x.hash ? { hash: x.hash } : { error: x.error }) })),
    skipped: Object.fromEntries(Object.entries(skipped).filter(([k]) => k.startsWith("order-") || k.startsWith("orders-"))),
  };
  return {
    bot: account.address,
    sent,
    skipped,
    orders,
    run: { pages: run.pages, stopped: run.stopped, txSent, maxTx, perPage: MAX_TX_PER_RUN, dailyCap: perDay, dailyLeft: Math.max(0, left - txSent), ...(run.health ? { chain: healthJson(run.health) } : {}) },
    ...(stalled ? { skippedRun: healthJson(stalled) } : {}),
  };
}
