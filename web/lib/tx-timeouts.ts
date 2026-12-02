/**
 * Time limits for wallet and network waits in useTx (red audit R2-A06). Pure, unit tested in
 * lib/tx-timeouts.test.ts.
 *
 * A wallet that never answers wallet_getCapabilities, or a transaction the network never confirms,
 * used to leave "Preparing…" up for good, and the one-run-at-a-time lock ignored every later click
 * until a reload.
 */

/** How long a wallet may take to say whether it can batch (EIP-5792). Past it: send the steps one by one. */
export const CAPABILITIES_TIMEOUT_MS = 3_000;
/** How long to wait for one transaction's receipt before handing control back to the person. */
export const RECEIPT_TIMEOUT_MS = 180_000;

/** The promise's value, or `fallback` once `ms` has passed (or when it rejects). Never rejects. */
export async function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  try {
    return await Promise.race([promise.catch(() => fallback), late]);
  } finally {
    clearTimeout(timer);
  }
}

type Caps = { atomic?: { status?: unknown }; atomicBatch?: { supported?: unknown } };
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Whether a wallet_getCapabilities answer says this chain can run a batch atomically (EIP-5792). Every
 * shape is read safely: nothing at all (undefined, null, a string), the chain's own capabilities
 * ({ atomic: { status } }), the full map keyed by chain id ("0xb626" or 46630), and the older
 * { atomicBatch: { supported: true } }. Anything unknown is "cannot batch", so the steps go one by one.
 */
export function atomicBatchSupported(caps: unknown, chainId: number): boolean {
  if (!isObj(caps)) return false;
  const forChain = (c: unknown): boolean => {
    if (!isObj(c)) return false;
    const { atomic, atomicBatch } = c as Caps;
    if (isObj(atomic) && (atomic.status === "supported" || atomic.status === "ready")) return true;
    return isObj(atomicBatch) && atomicBatch.supported === true;
  };
  if (forChain(caps)) return true;
  const hex = `0x${chainId.toString(16)}`;
  return forChain(caps[hex]) || forChain(caps[String(chainId)]) || forChain(caps[hex.toLowerCase()]);
}

/** The message for a transaction that was sent but not confirmed in time. It may still land. */
export const STILL_WAITING =
  "Still waiting for the network to confirm this. It may still go through: check your wallet's activity, and this page updates once it lands.";

/** True for viem's receipt or call-status timeout errors (matched by name, not instanceof). */
export function isWaitTimeout(e: unknown): boolean {
  let cur: unknown = e;
  for (let i = 0; i < 6 && cur && typeof cur === "object"; i++) {
    const name = (cur as { name?: unknown }).name;
    if (name === "WaitForTransactionReceiptTimeoutError" || name === "WaitForCallsStatusTimeoutError" || name === "TimeoutError") return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}
