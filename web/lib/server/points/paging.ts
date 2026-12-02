/**
 * Paging for eth_getLogs. A week of Robinhood Chain is millions of blocks and public RPCs cap the range
 * of one request, so a range is cut into chunks, a chunk the node refuses is halved and retried, and a few
 * chunks run at the same time. Pure apart from the `fetchRange` callback, so it is tested with a fake.
 */

export const DEFAULT_CHUNK = 50_000;
export const MIN_CHUNK = 500;

export type Range = { from: number; to: number };

/** [from, to] cut into pieces of at most `size` blocks, in order. */
export function chunkRange(from: number, to: number, size: number): Range[] {
  const out: Range[] = [];
  if (to < from || size < 1) return out;
  for (let a = from; a <= to; a += size) out.push({ from: a, to: Math.min(to, a + size - 1) });
  return out;
}

/** Raised when the run's time budget is used up. The caller saves its progress and reports a partial run, not a failure. */
export class OutOfTimeError extends Error {
  constructor() {
    super("out of time");
    this.name = "OutOfTimeError";
  }
}

export type ErrorKind = "range" | "rate" | "other";

/**
 * What a failed eth_getLogs means. A node that refuses the SIZE of a request (range or result limits, a
 * timeout) is helped by a smaller range; a node that answers 429 is helped by waiting, and a smaller range
 * would only make more requests. Anything else is a real failure and is raised at once.
 */
export function classifyError(e: unknown): ErrorKind {
  const x = (e ?? {}) as { message?: unknown; details?: unknown; status?: unknown };
  const text = `${typeof x.message === "string" ? x.message : String(e)} ${typeof x.details === "string" ? x.details : ""} status ${typeof x.status === "number" ? x.status : ""}`.toLowerCase();
  if (/status:? 429|429 |too many requests|rate.?limit/.test(text)) return "rate";
  if (/range|limit|exceed|more than|too large|too many (results|logs)|response size|timeout|timed out/.test(text)) return "range";
  return "other";
}

const delay = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));
export const RATE_RETRIES = 5;

/**
 * Fetches every chunk with at most `concurrency` requests in flight. A chunk the node refuses for its size is
 * split in two (down to MIN_CHUNK blocks) and retried; a rate limit (429) is waited out with a growing pause
 * (1, 2, 4, 8, 16 seconds) and retried at the same size; anything else is raised. Results are returned in
 * block order, so the output does not depend on which request finished first.
 */
export async function fetchPaged<T>(
  fetchRange: (r: Range) => Promise<T[]>,
  from: number,
  to: number,
  opts: { chunk?: number; concurrency?: number; shouldStop?: () => boolean; sleep?: (ms: number) => Promise<void> } = {},
): Promise<T[]> {
  const concurrency = Math.max(1, opts.concurrency ?? 2);
  const sleep = opts.sleep ?? delay;
  const pieces = chunkRange(from, to, opts.chunk ?? DEFAULT_CHUNK);
  const results: T[][] = new Array(pieces.length);

  async function one(r: Range): Promise<T[]> {
    for (let attempt = 0; ; attempt++) {
      if (opts.shouldStop?.()) throw new OutOfTimeError();
      try {
        return await fetchRange(r);
      } catch (e) {
        const kind = classifyError(e);
        if (kind === "rate" && attempt < RATE_RETRIES) {
          await sleep(1000 * 2 ** attempt);
          continue;
        }
        if (kind !== "range" || r.to - r.from + 1 <= MIN_CHUNK) throw e;
        const mid = Math.floor((r.from + r.to) / 2);
        const left = await one({ from: r.from, to: mid });
        const right = await one({ from: mid + 1, to: r.to });
        return [...left, ...right];
      }
    }
  }

  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, pieces.length) }, async () => {
    while (next < pieces.length) {
      const i = next++;
      results[i] = await one(pieces[i]);
    }
  });
  await Promise.all(workers);
  return results.flat();
}
