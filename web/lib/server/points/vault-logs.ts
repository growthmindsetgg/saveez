import { fetchPaged, type Range } from "./paging.ts";

/**
 * Reading the per-person vault events at scale. A vault is its own contract, so its events are found by
 * address. A node only accepts so many addresses in one eth_getLogs, so the vault list is cut into batches
 * and each batch is read with the usual paging (bounded block windows, a refused range is halved, a 429 is
 * waited out). Cost therefore grows with the number of REAL vaults (the factory's VaultCreated list), and a
 * contract that merely copies a vault event can never inflate a result page: it is not in any address filter.
 *
 * Batches run one after the other, never together: each already uses `concurrency` requests at once, and
 * running them in parallel would multiply that and trip rate limits. Pure apart from the `fetchRange`
 * callback, so it is tested with a fake node.
 */

/** Addresses per request. 100 to 200 is safe on public RPCs; 150 keeps the request small. POINTS_VAULT_BATCH overrides (20 to 500). */
export const VAULT_BATCH_DEFAULT = 150;

export function vaultBatchSize(env: Record<string, string | undefined> = process.env): number {
  const n = Math.trunc(Number(env.POINTS_VAULT_BATCH));
  return Number.isFinite(n) && n >= 20 && n <= 500 ? n : VAULT_BATCH_DEFAULT;
}

/** Lower-cased, de-duplicated, sorted and cut into batches: the same vaults always make the same batches. */
export function vaultBatches(addresses: Iterable<string>, size: number = VAULT_BATCH_DEFAULT): string[][] {
  const list = [...new Set([...addresses].map((a) => a.toLowerCase()))].sort();
  const out: string[][] = [];
  for (let i = 0; i < list.length; i += Math.max(1, size)) out.push(list.slice(i, i + Math.max(1, size)));
  return out;
}

export async function fetchVaultLogs<T>(
  fetchRange: (r: Range, addresses: string[]) => Promise<T[]>,
  vaults: Iterable<string>,
  from: number,
  to: number,
  opts: { batch?: number; chunk?: number; concurrency?: number; shouldStop?: () => boolean; sleep?: (ms: number) => Promise<void> } = {},
): Promise<T[]> {
  const out: T[] = [];
  for (const addresses of vaultBatches(vaults, opts.batch ?? VAULT_BATCH_DEFAULT)) {
    out.push(...(await fetchPaged<T>((r) => fetchRange(r, addresses), from, to, { chunk: opts.chunk, concurrency: opts.concurrency, shouldStop: opts.shouldStop, sleep: opts.sleep })));
  }
  return out;
}
