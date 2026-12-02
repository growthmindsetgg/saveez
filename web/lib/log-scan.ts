/**
 * Bounded log searches (WP-C, red audit round 2, R2-C02, I-08, P-08). Pure apart from the cache, tested in
 * log-scan.test.ts.
 *
 * The public RPC refuses `fromBlock: "earliest"` and any range wider than about 10,000,000 blocks. So a search
 * starts at the deployment block (`deployBlock` in the deployment record) and walks in windows, newest first:
 * the newest results are the ones people need, and if the node gives up half way the page still has them and
 * says the list may be incomplete. A window the node refuses is halved and tried again. What was found is
 * cached, and the next search reads only the blocks since the last one.
 */

export type ScanResult<L> = {
  logs: L[];
  /** Every block from the start to the head was read. False means older logs may be missing. */
  complete: boolean;
};

type CacheEntry<L> = { head: bigint; floor: bigint; logs: L[] };

const cache = new Map<string, CacheEntry<unknown>>();
/** The widest window the node accepted last time, so a refusal is only paid for once. */
let goodWindow = 5_000_000n;

/** Starting window: well under the 10,000,000 block limit. */
export const START_WINDOW = 5_000_000n;
/** Smallest window tried before giving up on a range. */
export const MIN_WINDOW = 50_000n;
/** Most windows one search reads (about 200 million blocks at the start size). */
export const MAX_WINDOWS = 40;

export type ScanInput<L> = {
  /** Same key, same search: results are cached under it. */
  key: string;
  /** The first block worth reading (the deployment block). Undefined: only the last MAX_WINDOWS windows are read. */
  startBlock?: bigint;
  getBlockNumber: () => Promise<bigint>;
  getLogs: (from: bigint, to: bigint) => Promise<L[]>;
  maxWindows?: number;
};

/** Reads `[low, high]` newest window first. Returns what it found and the lowest block it reached. */
async function readDown<L>(getLogs: ScanInput<L>["getLogs"], low: bigint, high: bigint, maxWindows: number): Promise<{ logs: L[]; floor: bigint }> {
  const logs: L[] = [];
  let to = high;
  let window = goodWindow;
  let windows = 0;
  while (to >= low && windows < maxWindows) {
    const from = to - window + 1n > low ? to - window + 1n : low;
    try {
      logs.push(...(await getLogs(from, to)));
      goodWindow = window;
      to = from - 1n;
      windows++;
    } catch {
      if (window <= MIN_WINDOW) break;
      window = window / 2n;
    }
  }
  return { logs, floor: to + 1n };
}

export async function scanLogs<L>(input: ScanInput<L>): Promise<ScanResult<L>> {
  const maxWindows = input.maxWindows ?? MAX_WINDOWS;
  const head = await input.getBlockNumber();
  const start = input.startBlock ?? (head > BigInt(maxWindows) * START_WINDOW ? head - BigInt(maxWindows) * START_WINDOW : 0n);
  const had = cache.get(input.key) as CacheEntry<L> | undefined;

  let logs: L[];
  let floor: bigint;
  let top: bigint;
  if (had) {
    logs = had.logs;
    floor = had.floor;
    top = had.head;
    // What happened since the last search.
    if (head > had.head) {
      const fresh = await readDown(input.getLogs, had.head + 1n, head, maxWindows);
      if (fresh.floor === had.head + 1n) {
        logs = [...logs, ...fresh.logs];
        top = head;
      }
      // else: the node refused the newest blocks; keep what was cached and say nothing new was read.
    }
  } else {
    const first = await readDown(input.getLogs, start, head, maxWindows);
    logs = first.logs;
    floor = first.floor;
    top = head;
  }
  // Older blocks that an earlier search could not reach.
  if (floor > start) {
    const older = await readDown(input.getLogs, start, floor - 1n, maxWindows);
    logs = [...logs, ...older.logs];
    floor = older.floor;
  }
  cache.set(input.key, { head: top, floor, logs });
  return { logs, complete: floor <= start && top === head };
}

/** Forget cached results (tests, or after a deployment record changes). */
export function clearLogScanCache() {
  cache.clear();
  goodWindow = START_WINDOW;
}
