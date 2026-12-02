import { decodeEventLog, toEventSelector, type Abi, type AbiEvent } from "viem";
import { factoryAbi, giftBoxAbi, payrollAbi, routerAbi, sellRouterAbi, vaultAbi } from "../abis.ts";

/**
 * The SaveEZ contract events that points are scored from, decoded to one plain shape (ChainEvent).
 * Pure: no network, no clock. Amounts are USDG in 6 decimals, taken from event fields, never from a price.
 * Relative imports only, so Node can run this file outside Next.js (scripts/verify-points.mjs, the tests).
 */

export type EventKind =
  | "PlanExecuted"
  | "Invested"
  | "Sold"
  | "OrderFilled"
  | "Claimed"
  | "SipBought"
  | "RunCreated"
  | "SalaryAssigned"
  | "Borrowed"
  | "Repaid"
  | "EarningStarted"
  | "EarningStopped"
  | "GiftOpened";

/** Where an event is emitted: a fixed SaveEZ contract, or one of the per-person vaults. */
export type EventSource = "router" | "sellRouter" | "payroll" | "giftBox" | "vault";

export type ChainEvent = {
  kind: EventKind;
  block: number;
  logIndex: number;
  tx: string;
  /** Block time in seconds. */
  ts: number;
  /** The emitting contract (lower case). */
  contract: string;
  /** The person the event is scored for (lower case); for vault events the vault's owner. */
  person: string;
  /** The stock token, when the event names one (lower case). */
  asset?: string;
  /** USDG in 6 decimals; 0n when the event has no cash amount. */
  usd: bigint;
  /** Payroll run id or gift id (decimal string). */
  ref?: string;
  /** Invested: true for a buy the recurring plan ran. */
  recurring?: boolean;
  /** sha256 of the transaction's input (calldata), set only for wallets with an agent prepare, to match it. Never hashed with the events. */
  inputHash?: string;
};

/** Vault address to owner (lower case), built from the factory's VaultCreated logs, scanned up to `block`. */
export type VaultRegistry = { block: number; vaults: Record<string, string> };
export const emptyRegistry = (): VaultRegistry => ({ block: -1, vaults: {} });
export function parseRegistry(v: unknown): VaultRegistry {
  const r = v as { block?: unknown; vaults?: unknown } | null;
  if (!r || typeof r.block !== "number" || !r.vaults || typeof r.vaults !== "object") return emptyRegistry();
  return { block: r.block, vaults: r.vaults as Record<string, string> };
}

export type RawLog = {
  address: string;
  topics: readonly string[];
  data: string;
  blockNumber: bigint | number;
  logIndex: number | bigint;
  transactionHash: string;
};

type Spec = { kind: EventKind; source: EventSource; item: AbiEvent; topic: string };

function pick(abi: Abi, name: string): AbiEvent {
  const item = abi.find((x): x is AbiEvent => x.type === "event" && x.name === name);
  if (!item) throw new Error(`event ${name} missing from the ABI`);
  return item;
}

const spec = (kind: EventKind, source: EventSource, abi: Abi): Spec => {
  const item = pick(abi, kind);
  return { kind, source, item, topic: toEventSelector(item) };
};

export const EVENT_SPECS: readonly Spec[] = [
  spec("PlanExecuted", "router", routerAbi as Abi),
  spec("Invested", "router", routerAbi as Abi),
  spec("Sold", "sellRouter", sellRouterAbi as Abi),
  spec("OrderFilled", "sellRouter", sellRouterAbi as Abi),
  spec("Claimed", "payroll", payrollAbi as Abi),
  spec("SipBought", "payroll", payrollAbi as Abi),
  spec("RunCreated", "payroll", payrollAbi as Abi),
  spec("SalaryAssigned", "payroll", payrollAbi as Abi),
  spec("Borrowed", "vault", vaultAbi as Abi),
  spec("Repaid", "vault", vaultAbi as Abi),
  spec("EarningStarted", "vault", vaultAbi as Abi),
  spec("EarningStopped", "vault", vaultAbi as Abi),
  spec("GiftOpened", "giftBox", giftBoxAbi as Abi),
];

/** topic0 of every event, per emitter kind: the log filters the collector sends. */
export const TOPICS_BY_SOURCE: Readonly<Record<EventSource, string[]>> = (() => {
  const out: Record<EventSource, string[]> = { router: [], sellRouter: [], payroll: [], giftBox: [], vault: [] };
  for (const s of EVENT_SPECS) out[s.source].push(s.topic);
  return out;
})();

const BY_TOPIC = new Map(EVENT_SPECS.map((s) => [s.topic.toLowerCase(), s]));
const lc = (a: unknown) => String(a).toLowerCase();

/** Where each fixed contract lives (lower case). Vault events come from any address; the caller verifies them. */
export type SourceAddresses = { router: string; sellRouter: string; payroll: string; giftBox: string };

export type DecodeContext = {
  addresses: SourceAddresses;
  /** The vault's owner when `vault` is a genuine SaveEZ vault, else undefined (the event is dropped). */
  vaultOwner: (vault: string) => string | undefined;
};

/**
 * Decodes one log. Returns undefined for a log that is not one of ours, comes from the wrong contract
 * (a topic collision elsewhere on the chain), or is from an address that is not a SaveEZ vault.
 * `ts` is added later by the collector (it needs the block).
 */
export function decodeLog(log: RawLog, ctx: DecodeContext): Omit<ChainEvent, "ts"> | undefined {
  const topic0 = log.topics[0]?.toLowerCase();
  const s = topic0 ? BY_TOPIC.get(topic0) : undefined;
  if (!s) return undefined;
  const contract = lc(log.address);
  if (s.source !== "vault" && contract !== ctx.addresses[s.source].toLowerCase()) return undefined;
  let a: Record<string, unknown>;
  try {
    const d = decodeEventLog({ abi: [s.item], data: log.data as `0x${string}`, topics: log.topics as [`0x${string}`] });
    a = d.args as unknown as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const base = { kind: s.kind, block: Number(log.blockNumber), logIndex: Number(log.logIndex), tx: lc(log.transactionHash), contract };
  const big = (k: string) => (typeof a[k] === "bigint" ? (a[k] as bigint) : 0n);
  const adr = (k: string) => lc(a[k]);
  switch (s.kind) {
    case "PlanExecuted":
      return { ...base, person: adr("user"), asset: adr("stock"), usd: big("usdcIn") };
    case "Invested":
      return { ...base, person: adr("user"), asset: adr("stock"), usd: big("usdcIn"), recurring: a.recurring === true };
    case "Sold":
      return { ...base, person: adr("owner"), asset: adr("stock"), usd: big("usdcOut") };
    case "OrderFilled":
      return { ...base, person: adr("owner"), asset: adr("stock"), usd: big("usdcOut"), ref: String(a.id) };
    case "Claimed":
      return { ...base, person: adr("employee"), usd: big("sipUsdc"), ref: String(a.runId) };
    case "SipBought":
      return { ...base, person: adr("employee"), asset: adr("asset"), usd: big("usdcIn"), ref: String(a.runId) };
    case "RunCreated":
      return { ...base, person: adr("employer"), usd: big("total"), ref: String(a.runId) };
    case "SalaryAssigned":
      return { ...base, person: adr("employee"), usd: big("amount"), ref: String(a.runId) };
    case "GiftOpened":
      return { ...base, person: adr("recipient"), usd: 0n, ref: String(a.id) };
    default: {
      // The vault events: the person is the vault's owner.
      const owner = ctx.vaultOwner(contract);
      if (!owner) return undefined;
      const common = { ...base, person: lc(owner) };
      if (s.kind === "Borrowed") return { ...common, asset: adr("stock"), usd: big("usdcAmount") };
      if (s.kind === "Repaid") return { ...common, asset: adr("stock"), usd: big("usdcAmount") };
      if (s.kind === "EarningStarted") return { ...common, usd: big("usdcAmount") };
      if (s.kind === "EarningStopped") return { ...common, usd: big("usdcAmount") };
      return undefined;
    }
  }
}

const VAULT_CREATED = pick(factoryAbi as Abi, "VaultCreated");
export const VAULT_CREATED_TOPIC = toEventSelector(VAULT_CREATED);

/** A factory VaultCreated log to [vault, owner] (lower case), or undefined. */
export function decodeVaultCreated(log: RawLog, factory: string): [string, string] | undefined {
  if (log.address.toLowerCase() !== factory.toLowerCase() || log.topics[0]?.toLowerCase() !== VAULT_CREATED_TOPIC.toLowerCase()) return undefined;
  try {
    const d = decodeEventLog({ abi: [VAULT_CREATED], data: log.data as `0x${string}`, topics: log.topics as [`0x${string}`] });
    const a = d.args as unknown as { employee: string; vault: string };
    return [lc(a.vault), lc(a.employee)];
  } catch {
    return undefined;
  }
}

/** The canonical order: block, then log index. */
export const byPosition = (a: { block: number; logIndex: number }, b: { block: number; logIndex: number }) => a.block - b.block || a.logIndex - b.logIndex;
