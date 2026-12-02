import { createPublicClient, createWalletClient, erc20Abi, http, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { factoryAbi, giftBoxAbi, payrollAbi, routerAbi, sellRouterAbi, vaultAbi } from "@/lib/abis";
import { ADDR, GIFT_BOX, IS_DEPLOYED, SELL_ROUTER } from "@/lib/contracts";
import { CHAIN, RPC_URL } from "@/lib/network";
import { configured, db, json } from "@/lib/server/backend";
import {
  DROP_AFTER_FAILS,
  MAX_TX_PER_RUN,
  SWAP_ERRORS_ABI,
  buyRevertSkip,
  cronAuthorized,
  dropPlanRow,
  emptyMemory,
  executeRun,
  expireSellOrders,
  fillRevertSkip,
  fundingKey,
  isRouterKeeper,
  keeperCapped,
  parseMemory,
  planDecision,
  pruneBook,
  refundExpiredGifts,
  sellOrderStep,
  simulateThenSend,
  scanWindow,
  scheduleDecision,
  type FillState,
  type KeeperMemory,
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
 * Server-only settings (set in Vercel, never in the repo or chat):
 *   CRON_SECRET          shared secret Vercel sends with each cron call
 *   KEEPER_PRIVATE_KEY   a dedicated bot wallet that only pays gas (holds no user money); for recurring
 *                        buys it must be the keeper address SipRouter was deployed with
 *   KEEPER_RPC_URL       optional, defaults to NEXT_PUBLIC_RPC_URL or the public RPC of the network
 *                        the site runs on (NEXT_PUBLIC_NETWORK). Use a paid RPC on mainnet.
 * On mainnet the bot wallet pays real ETH for gas: keep only a small amount in it.
 * Without them the route does nothing and says it is not set up.
 */
export const maxDuration = 60;

/** Stop sending new transactions after this long, so the run saves its state before the 60 s limit. */
const SEND_DEADLINE_MS = 45_000;

/** Schedules read per run (the scan wraps around and resumes next run). */
const SCHEDULE_SCAN = 300;
/** Plan rows read per run, in a fixed order, resuming at the stored offset. */
const PLAN_SCAN = 300;
/** Reads per multicall. */
const CHUNK = 100;
const MEMORY_KEY = "memory";

/** Kept for a warm instance when there is no database (payroll and gifts still run without one). */
let localMemory: KeeperMemory = emptyMemory();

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

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export async function GET(request: Request) {
  if (!cronAuthorized(request.headers.get("authorization"), process.env.CRON_SECRET)) return json({ error: "Not allowed." }, 401);
  const key = process.env.KEEPER_PRIVATE_KEY;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) return json({ error: "The trigger bot is not set up." }, 503);
  if (!IS_DEPLOYED) return json({ error: "SaveEZ is not deployed on this network yet." }, 503);

  const transport = http(process.env.KEEPER_RPC_URL || RPC_URL);
  const pub = createPublicClient({ chain: CHAIN, transport });
  const account = privateKeyToAccount(key as `0x${string}`);
  const wallet = createWalletClient({ chain: CHAIN, transport, account });
  const started = Date.now();
  const now = Math.floor(started / 1000);
  const skipped: Record<string, number> = {};
  const skip = (why: string) => (skipped[why] = (skipped[why] ?? 0) + 1);
  const memory = await loadMemory();
  const book = pruneBook(memory.book, now);

  // 1. Payroll schedules (numbered 1..scheduleCount): a window of them, resuming at the stored cursor.
  const paydays: Target[] = [];
  let scheduleCursor = memory.scheduleCursor;
  try {
    const count = Number(await pub.readContract({ address: ADDR.payroll, abi: payrollAbi, functionName: "scheduleCount" }));
    const win = scanWindow(memory.scheduleCursor, count, SCHEDULE_SCAN);
    scheduleCursor = win.next;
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
        const d = scheduleDecision({ active: x.s[3], nextPayAt: Number(x.s[2]), total: x.s[4], employerBalance: balanceOf.get(employer) ?? 0n }, now);
        if (d !== "run") skip(`payday-${d}`);
        else paydays.push({ kind: "payday", id: String(x.id), owner: employer, dueAt: Number(x.s[2]) });
      }
    }
  } catch {
    skip("paydays-read-failed"); // a read error never stops the other steps
  }

  // 2. Gift boxes: every pending box past its expiry can be refunded; the contract only ever pays the sender.
  const refunds: Target[] = [];
  const giftBox = GIFT_BOX;
  if (giftBox) {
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
    } catch {
      skip("gifts-read-failed");
    }
  } else skip("gifts-not-deployed");

  // 3. Recurring buys registered in the account database: a page of rows in a fixed order, resuming at the stored offset.
  // SipRouter v2 only lets the user, its fixed keeper (unless the user opted out) or an approved executor
  // run a buy (audit M-01), so each row is checked with canExecute(user, this bot) before anything is sent.
  const buys: Target[] = [];
  /** Buys whose keeper run is held to the keeper cap rather than the plan's own price limit. */
  const capped = new Set<string>();
  let planOffset = memory.planOffset;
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
  if (configured()) {
    const { data, error } = await db()
      .from("recurring_plans")
      .select("wallet, asset")
      .order("wallet", { ascending: true })
      .order("asset", { ascending: true })
      .range(memory.planOffset, memory.planOffset + PLAN_SCAN - 1);
    if (error) skip("buys-read-failed");
    else {
      const rows = data ?? [];
      planOffset = rows.length < PLAN_SCAN ? 0 : memory.planOffset + rows.length;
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
    }
  } else skip("buys-no-database");

  // 4. Limit sell orders (SellRouter): every read at ONE pinned block, so count, pages and canFill agree.
  // canFill(id) answers for SellRouter.keeper(); only when this bot IS that keeper are fills queued.
  // Expired orders are collected either way (closing them is open to anyone and moves nothing).
  const fills: Target[] = [];
  let expiredOrders: bigint[] = [];
  let ordersChecked = 0;
  let orderOffset = memory.orderOffset ?? 0;
  const sellRouter = SELL_ROUTER;
  try {
    const scan = await sellOrderStep(
      sellRouter,
      (router) => ({
        block: async () => {
          const b = await pub.getBlock();
          return { number: b.number, timestamp: Number(b.timestamp) };
        },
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
        // Free balance per owner, stock and place for the fillable orders only (a few reads), so orders that
        // fit alone but not together are dropped before any send (audit S-02/S-03).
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
      orderOffset,
      skip,
    );
    if (scan && sellRouter) {
      ordersChecked = scan.checked;
      orderOffset = scan.nextOffset;
      expiredOrders = scan.expired;
      let sellKeeper: Address | undefined;
      try {
        sellKeeper = (await pub.readContract({ address: sellRouter, abi: sellRouterAbi, functionName: "keeper", blockNumber: scan.blockNumber })) as Address;
      } catch {
        sellKeeper = undefined;
      }
      if (isRouterKeeper(sellKeeper, account.address)) fills.push(...scan.fills);
      else if (scan.fills.length > 0) {
        for (let i = 0; i < scan.fills.length; i++) skip("order-bot-key-is-not-the-sell-keeper");
        console.warn("keeper: KEEPER_PRIVATE_KEY is not SellRouter.keeper(); order fills skipped", JSON.stringify({ bot: account.address, sellKeeper: sellKeeper ?? null }));
      }
    }
  } catch {
    skip("orders-read-failed"); // a read error never stops the other steps
  }

  // Save the cursors first, so a run cut off by the time limit still moves on next time.
  await saveMemory({ scheduleCursor, planOffset, book, orderOffset });

  // Simulate first (the contract's own checks decide), then send. A failure is reported and backed off, never retried here.
  // A buy refused on price (the keeper cap) or caught by a pause after the read is a skip, not a failure.
  // executeRun orders each step fairly (proven first, then oldest due) and takes turns between steps.
  const { sent, drop } = await executeRun({
    queues: [paydays, buys, refunds, fills],
    book,
    now,
    skip,
    shouldStop: () => Date.now() - started > SEND_DEADLINE_MS,
    send: async (t) => {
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
          const hash = await wallet.writeContract(req);
          await pub.waitForTransactionReceipt({ hash });
          return hash;
        },
        skipFor: (e) => (t.kind === "buy" ? buyRevertSkip(revertName(e), capped.has(t.id)) : t.kind === "order-fill" ? fillRevertSkip(revertName(e)) : undefined),
      });
    },
  });

  // A plan that failed DROP_AFTER_FAILS times in a row is dropped; the owner can register it again.
  for (const t of drop.filter((x) => x.kind === "buy")) {
    const [w, a] = t.id.split(":");
    if (configured()) await db().from("recurring_plans").delete().eq("wallet", w).eq("asset", a);
    skip(`buy-dropped-after-${DROP_AFTER_FAILS}-failures`);
  }

  // 5. Close expired sell orders (anyone may; it only marks them expired). Simulated first, a few batches per run.
  const expiredSent =
    sellRouter && expiredOrders.length > 0
      ? await expireSellOrders(
          {
            skip,
            shouldStop: () => Date.now() - started > SEND_DEADLINE_MS,
            expire: (ids) =>
              simulateThenSend({
                simulate: async () =>
                  (await pub.simulateContract({ address: sellRouter, abi: withKnownErrors(sellRouterAbi), functionName: "expireOrders", args: [ids], account })).request,
                send: async (req) => {
                  const hash = await wallet.writeContract(req);
                  await pub.waitForTransactionReceipt({ hash });
                  return hash;
                },
              }),
          },
          expiredOrders,
        )
      : [];

  await saveMemory({ scheduleCursor, planOffset, book: pruneBook(book, now), orderOffset });
  // Alert: a run that hit a cap means a backlog (or an attack) worth a look.
  if (skipped["run-limit"] || skipped["fail-limit"] || skipped["owner-limit"] || skipped["time-limit"]) {
    console.warn(
      "keeper run hit a cap",
      JSON.stringify({ runLimit: skipped["run-limit"] ?? 0, failLimit: skipped["fail-limit"] ?? 0, ownerLimit: skipped["owner-limit"] ?? 0, timeLimit: skipped["time-limit"] ?? 0, max: MAX_TX_PER_RUN }),
    );
  }
  const fillsSent = sent.filter((x) => x.kind === "order-fill");
  const orders = {
    checked: ordersChecked,
    fillable: fills.length,
    filled: fillsSent.filter((x) => x.hash).length,
    fillFailed: fillsSent.filter((x) => x.error).length,
    expired: expiredSent.filter((x) => x.hash).reduce((n, x) => n + x.ids.length, 0),
    expireTx: expiredSent.map((x) => ({ count: x.ids.length, ...(x.hash ? { hash: x.hash } : { error: x.error }) })),
    skipped: Object.fromEntries(Object.entries(skipped).filter(([k]) => k.startsWith("order-") || k.startsWith("orders-"))),
  };
  return json({ bot: account.address, sent, skipped, orders });
}
