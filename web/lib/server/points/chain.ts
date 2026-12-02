import { createHash } from "node:crypto";
import { createPublicClient, http, type Abi, type PublicClient } from "viem";
import { giftBoxAbi, payrollAbi } from "../../abis.ts";
import { CHAIN, RPC_URL } from "../../network.ts";
import { byPosition, decodeLog, decodeVaultCreated, TOPICS_BY_SOURCE, VAULT_CREATED_TOPIC, type ChainEvent, type RawLog, type VaultRegistry } from "../../points/events.ts";
import type { Clock } from "../../points/epoch.ts";
import { pointsContracts } from "./addresses.ts";
import { DEFAULT_CHUNK, fetchPaged, OutOfTimeError } from "./paging.ts";
import { fetchVaultLogs, vaultBatchSize } from "./vault-logs.ts";

/**
 * Everything the points job reads from the chain, behind one small interface so the job and the verify
 * script share it and tests can use a fake. Read only: logs, block times, transaction inputs (only for wallets
 * the agent API prepared for) and two view calls at the latest block (a payroll run's employer, a gift's sender
 * and amount). No historical `eth_call`, so "historical state is not available" never applies.
 *
 * Vaults: the set of genuine SaveEZ vaults is built from the VaultCreated logs of the factory (kept in a
 * registry the caller stores), never by probing unknown contracts. Vault events from any other address are dropped.
 */

export type Resolved = {
  /** Payroll run id to employer, for runs that a Claimed event names but that were created before the range. */
  runEmployer: Map<string, string>;
  /** Gift id to sender and amount, for every box a GiftOpened event names. */
  giftInfo: Map<string, { sender: string; usd: bigint }>;
};

export type ChainOpts = { shouldStop?: () => boolean };

export interface PointsChain {
  head(): Promise<Clock>;
  blockTs(n: number): Promise<number>;
  /** Extends the registry with the factory's VaultCreated logs up to `upTo`, saving progress in the registry as it goes. */
  syncVaults(registry: VaultRegistry, upTo: number, o?: ChainOpts): Promise<void>;
  /** Decoded events with block times for [from, to], in (block, log index) order. */
  logs(from: number, to: number, registry: VaultRegistry, o?: ChainOpts): Promise<ChainEvent[]>;
  resolve(events: readonly ChainEvent[]): Promise<Resolved>;
  /** sha256 of the calldata of each transaction (hash to hash). */
  inputHashes(txs: readonly string[], o?: ChainOpts): Promise<Map<string, string>>;
}

/** The RPC the job uses: POINTS_RPC_URL, else KEEPER_RPC_URL, else the site RPC (use a paid one on mainnet). */
export const pointsRpcUrl = (env: Record<string, string | undefined> = process.env) => env.POINTS_RPC_URL || env.KEEPER_RPC_URL || RPC_URL;

const FACTORY_STEP = 2_000_000;

export function createRpcChain(opts: { rpcUrl?: string; chunk?: number } = {}): PointsChain | null {
  const contracts = pointsContracts();
  if (!contracts) return null;
  const { addresses, factory } = contracts;
  const client: PublicClient = createPublicClient({ chain: CHAIN, transport: http(opts.rpcUrl ?? pointsRpcUrl(), { timeout: 20_000, retryCount: 3, retryDelay: 1000 }) });
  const chunk = opts.chunk ?? (Number(process.env.POINTS_LOGS_CHUNK) || DEFAULT_CHUNK);
  const concurrency = Number(process.env.POINTS_RPC_CONCURRENCY) || 2;

  const tsCache = new Map<number, number>();
  const blockTs = async (n: number) => {
    const hit = tsCache.get(n);
    if (hit !== undefined) return hit;
    const b = await client.getBlock({ blockNumber: BigInt(n) });
    const ts = Number(b.timestamp);
    tsCache.set(n, ts);
    return ts;
  };

  const hex = (n: number) => `0x${n.toString(16)}` as const;
  const rawRange = async (r: { from: number; to: number }, params: { address?: string[]; topics: (string[] | null)[] }): Promise<RawLog[]> => {
    const logs = (await client.request({
      method: "eth_getLogs",
      params: [{ fromBlock: hex(r.from), toBlock: hex(r.to), ...(params.address ? { address: params.address as `0x${string}`[] } : {}), topics: params.topics as `0x${string}`[][] }],
    })) as { address: string; topics: string[]; data: string; blockNumber: string; logIndex: string; transactionHash: string }[];
    return logs.map((l) => ({ ...l, blockNumber: BigInt(l.blockNumber), logIndex: Number(BigInt(l.logIndex)) }));
  };
  const rawLogs = async (from: number, to: number, params: { address?: string[]; topics: (string[] | null)[] }, size: number, shouldStop?: () => boolean) =>
    fetchPaged<RawLog>((r) => rawRange(r, params), from, to, { chunk: size, concurrency, shouldStop });

  async function syncVaults(reg: VaultRegistry, upTo: number, o: ChainOpts = {}) {
    const first = Number(process.env.POINTS_VAULT_START_BLOCK) || 0;
    for (let a = Math.max(reg.block + 1, first); a <= upTo; a += FACTORY_STEP) {
      const end = Math.min(upTo, a + FACTORY_STEP - 1);
      const logs = await rawLogs(a, end, { address: [factory], topics: [[VAULT_CREATED_TOPIC]] }, FACTORY_STEP, o.shouldStop);
      for (const l of logs) {
        const v = decodeVaultCreated(l, factory);
        if (v) reg.vaults[v[0]] = v[1];
      }
      reg.block = end; // progress is kept even if a later step runs out of time
    }
  }

  async function logs(fromBlock: number, toBlock: number, reg: VaultRegistry, o: ChainOpts = {}): Promise<ChainEvent[]> {
    const fixed = [addresses.router, addresses.sellRouter, addresses.payroll, addresses.giftBox];
    const fixedTopics = [...TOPICS_BY_SOURCE.router, ...TOPICS_BY_SOURCE.sellRouter, ...TOPICS_BY_SOURCE.payroll, ...TOPICS_BY_SOURCE.giftBox];
    // Vault events are always read by address, in batches of real vaults (vault-logs.ts), at any number of vaults.
    const vaultAddrs = Object.keys(reg.vaults);
    const [fixedLogs, vaultLogs] = await Promise.all([
      rawLogs(fromBlock, toBlock, { address: fixed, topics: [fixedTopics] }, chunk, o.shouldStop),
      vaultAddrs.length === 0
        ? Promise.resolve([] as RawLog[])
        : fetchVaultLogs<RawLog>((r, address) => rawRange(r, { address, topics: [TOPICS_BY_SOURCE.vault] }), vaultAddrs, fromBlock, toBlock, { batch: vaultBatchSize(), chunk, concurrency, shouldStop: o.shouldStop }),
    ]);
    const ctx = { addresses, vaultOwner: (v: string) => reg.vaults[v.toLowerCase()] };
    const decoded = [...fixedLogs, ...vaultLogs].map((l) => decodeLog(l, ctx)).filter((x): x is Omit<ChainEvent, "ts"> => !!x);
    const blocks = [...new Set(decoded.map((e) => e.block))].filter((b) => !tsCache.has(b));
    for (let i = 0; i < blocks.length; i += 25) {
      if (o.shouldStop?.()) throw new OutOfTimeError();
      await Promise.all(blocks.slice(i, i + 25).map((b) => blockTs(b)));
    }
    return decoded.map((e) => ({ ...e, ts: tsCache.get(e.block) as number })).sort(byPosition);
  }

  async function resolve(events: readonly ChainEvent[]): Promise<Resolved> {
    const createdRuns = new Set(events.filter((e) => e.kind === "RunCreated").map((e) => e.ref as string));
    const claimedRuns = [...new Set(events.filter((e) => e.kind === "Claimed").map((e) => e.ref as string))].filter((r) => !createdRuns.has(r));
    const openedGifts = [...new Set(events.filter((e) => e.kind === "GiftOpened").map((e) => e.ref as string))];
    const runEmployer = new Map<string, string>();
    const giftInfo = new Map<string, { sender: string; usd: bigint }>();
    if (claimedRuns.length) {
      const rows = await client.multicall({
        allowFailure: true,
        contracts: claimedRuns.map((id) => ({ address: addresses.payroll as `0x${string}`, abi: payrollAbi as Abi, functionName: "runs", args: [BigInt(id)] })),
      });
      rows.forEach((r, i) => {
        if (r.status === "success") runEmployer.set(claimedRuns[i], String((r.result as readonly unknown[])[0]).toLowerCase());
      });
    }
    if (openedGifts.length) {
      const rows = await client.multicall({
        allowFailure: true,
        contracts: openedGifts.map((id) => ({ address: addresses.giftBox as `0x${string}`, abi: giftBoxAbi as Abi, functionName: "giftOf", args: [BigInt(id)] })),
      });
      rows.forEach((r, i) => {
        if (r.status !== "success") return;
        const g = r.result as { sender: string; usdc: bigint };
        giftInfo.set(openedGifts[i], { sender: String(g.sender).toLowerCase(), usd: BigInt(g.usdc) });
      });
    }
    return { runEmployer, giftInfo };
  }

  async function inputHashes(txs: readonly string[], o: ChainOpts = {}) {
    const out = new Map<string, string>();
    const list = [...new Set(txs)];
    for (let i = 0; i < list.length; i += 10) {
      if (o.shouldStop?.()) throw new OutOfTimeError();
      await Promise.all(
        list.slice(i, i + 10).map(async (h) => {
          const t = await client.getTransaction({ hash: h as `0x${string}` });
          out.set(h, createHash("sha256").update(t.input).digest("hex"));
        }),
      );
    }
    return out;
  }

  return {
    async head() {
      const b = await client.getBlock({ blockTag: "latest" });
      tsCache.set(Number(b.number), Number(b.timestamp));
      let finalized: number | undefined;
      try {
        finalized = Number((await client.getBlock({ blockTag: "finalized" })).number);
      } catch {
        finalized = undefined; // the node has no finalized tag: the time margin alone decides
      }
      return { number: Number(b.number), ts: Number(b.timestamp), finalized };
    },
    blockTs,
    syncVaults,
    logs,
    resolve,
    inputHashes,
  };
}
