import { z } from "zod";
import pinned from "./robinhood-tokens.json" with { type: "json" };
import { readCapped, THIRD_PARTY_FETCH } from "./body.ts";
import type { Address, AssetKind, Hex, PoolKey, RobinhoodToken, SnapshotQuote, Tier } from "./types.ts";

/**
 * The Robinhood token registry: every Robinhood stock and ETF token on Robinhood Chain.
 *
 * Source of truth: robinhood-tokens.json, a pinned copy of docs/robinhood-assets.json (205 tokens,
 * regenerate with gen-robinhood-tokens.mjs; a test keeps the two equal). It fixes, per token, the
 * address, decimals, tier, Chainlink feed and the direct pools SaveEZ may quote.
 *
 * The BUY allowlist is derived from the pinned copy only: tier sip or borrow (all have a verified
 * Chainlink feed), plus buy-once tokens that have a verified feed, because a buy is refused without
 * a reference price (audit A-01). Buy-once tokens without a verified feed (GLD, ANT, ...) and listed
 * tokens are compare only.
 *
 * The live Robinhood registry (GET https://api.robinhood.com/rhj/assets) can only ADD compare-only
 * rows for tokens the pinned copy does not know yet. It can never make a token buyable or change an
 * address, decimals or feed, and a live row that claims a pinned symbol at another address is a
 * look-alike and is dropped (audit A-03). Every text field from it is sanitised here: it is
 * third-party text that reaches people and AI agents (audit A-05).
 */

export const ROBINHOOD_REGISTRY_URL = "https://api.robinhood.com/rhj/assets/";

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const ADDRESS = z.string().regex(ADDRESS_RE);
const SYMBOL_RE = /^[A-Z0-9.]{1,12}$/;

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Third-party text made safe to show and to hand to agents: letters, digits, spaces and a little
 * punctuation only (no control or bidi characters, no markdown or link syntax), at most `max`
 * characters. Never use the result as an instruction; it is still someone else's text.
 */
export function cleanText(v: unknown, max = 80): string {
  if (typeof v !== "string") return "";
  return v
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N} .,&'()+/-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

/* ---------------------------------------------------------------------------------------------
   Pinned network facts (robinhood-tokens.json)
--------------------------------------------------------------------------------------------- */

const Infra = z.object({
  chainId: z.number().int().positive(),
  name: z.string().min(1).max(40),
  asOf: z.string().max(40),
  rpc: z.string().regex(/^https:\/\/[a-z0-9.-]+(\/[A-Za-z0-9._/-]*)?$/),
  explorer: z.string().regex(/^https:\/\/[a-z0-9.-]+$/),
  usdg: z.object({ address: ADDRESS, symbol: z.literal("USDG"), decimals: z.literal(6) }),
  usdgUsdFeed: ADDRESS,
  multicall3: ADDRESS,
  uniswap: z.object({ quoterV2: ADDRESS, v4Quoter: ADDRESS }),
});
const infra = Infra.parse(pinned);

/** Robinhood Chain mainnet, as pinned from the asset list. */
export const ROBINHOOD = Object.freeze({
  chainId: infra.chainId,
  name: infra.name,
  rpc: infra.rpc,
  explorer: infra.explorer,
  asOf: infra.asOf,
  usdg: infra.usdg.address as Address,
  usdgDecimals: infra.usdg.decimals,
  usdgUsdFeed: infra.usdgUsdFeed as Address,
  multicall3: infra.multicall3 as Address,
  quoterV2: infra.uniswap.quoterV2 as Address,
  v4Quoter: infra.uniswap.v4Quoter as Address,
});

export const explorerToken = (address: string) => `${ROBINHOOD.explorer}/token/${address}`;

/* ---------------------------------------------------------------------------------------------
   Pinned tokens
--------------------------------------------------------------------------------------------- */

const Quote = z.object({ tokensOut: z.number().nonnegative(), price: z.number().positive(), impactPct: z.number() }).nullable();

const PinnedEntry = z.strictObject({
  symbol: z.string().regex(SYMBOL_RE),
  name: z.string().min(1).max(80),
  kind: z.enum(["stock", "etf"]),
  address: ADDRESS,
  decimals: z.number().int().min(0).max(36),
  tier: z.enum(["sip", "borrow", "buy-once", "listed"]),
  uiMultiplier: z.number().positive().nullable(),
  feed: z.strictObject({ address: ADDRESS, decimals: z.number().int().min(0).max(36), verified: z.boolean(), feed247: ADDRESS.optional() }).nullable(),
  v3: z.strictObject({ pool: ADDRESS, fee: z.number().int().positive(), liquidityUsd: z.number().nullable(), q1k: Quote, q10k: Quote }).nullable(),
  v4: z
    .strictObject({
      poolId: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
      key: z.strictObject({ currency0: ADDRESS, currency1: ADDRESS, fee: z.number().int().nonnegative(), tickSpacing: z.number().int(), hooks: ADDRESS }),
      hasHooks: z.boolean(),
      q1k: Quote,
      q10k: Quote,
    })
    .nullable(),
  morpho: z.strictObject({ usable: z.boolean(), lltv: z.number() }).nullable(),
  snapshot: z.strictObject({ liquidityUsd: z.number().nullable(), volume24hUsd: z.number().nullable(), holders: z.number().nullable() }),
});
type PinnedEntry = z.infer<typeof PinnedEntry>;

/** The buy allowlist rule (see the file comment). Exported so tests can check it independently. */
export function isBuyable(tier: Tier, feed: { verified: boolean } | null): boolean {
  if (!feed?.verified) return false;
  return tier === "sip" || tier === "borrow" || tier === "buy-once";
}

/** The better of two recorded quotes (more tokens for the same USDG). */
function better(a: SnapshotQuote | null | undefined, b: SnapshotQuote | null | undefined): SnapshotQuote | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return b.tokensOut > a.tokensOut ? b : a;
}

function toToken(e: PinnedEntry): RobinhoodToken {
  const usableV4 = e.v4 && !e.v4.hasHooks ? e.v4 : null;
  return {
    ticker: e.symbol,
    symbol: e.symbol,
    name: e.name,
    kind: e.kind as AssetKind,
    address: e.address as Address,
    decimals: e.decimals,
    tier: e.tier as Tier,
    buyable: isBuyable(e.tier as Tier, e.feed),
    source: "pinned",
    uiMultiplier: e.uiMultiplier,
    feed: e.feed ? { address: e.feed.address as Address, decimals: e.feed.decimals, verified: e.feed.verified, ...(e.feed.feed247 ? { feed247: e.feed.feed247 as Address } : {}) } : null,
    pools: {
      v3: e.v3 ? { pool: e.v3.pool as Address, fee: e.v3.fee } : null,
      // Hooked v4 pools are never quoted: a hook can change the swap (docs/ROBINHOOD-CHAIN.md).
      v4: usableV4 ? { poolId: usableV4.poolId as Hex, key: usableV4.key as PoolKey, hasHooks: false } : null,
    },
    snapshot: {
      asOf: ROBINHOOD.asOf,
      q1k: better(e.v3?.q1k, usableV4?.q1k),
      q10k: better(e.v3?.q10k, usableV4?.q10k),
      liquidityUsd: e.snapshot.liquidityUsd,
      volume24hUsd: e.snapshot.volume24hUsd,
      holders: e.snapshot.holders,
    },
    borrowUsable: e.morpho?.usable === true,
    ...(e.feed && !e.feed.verified ? { note: "Its Chainlink feed is not confirmed to price this token, so SaveEZ shows no reference and compares prices only." } : {}),
    ...(!e.feed && e.tier !== "listed" ? { note: "No Chainlink feed for this token, so SaveEZ cannot check a buy against a reference. Compare only." } : {}),
  };
}

/** Parsed once and frozen: the pinned registry never changes while the server runs. */
const PINNED: readonly RobinhoodToken[] = Object.freeze(
  (pinned.tokens as unknown[]).map((raw) => {
    const t = toToken(PinnedEntry.parse(raw));
    return Object.freeze(t);
  }),
);
const BY_ADDRESS = new Map(PINNED.map((t) => [t.address.toLowerCase(), t]));
const BY_SYMBOL = new Map(PINNED.map((t) => [t.symbol, t]));

/** Every pinned Robinhood token (205). */
export function pinnedTokens(): readonly RobinhoodToken[] {
  return PINNED;
}

/** Every token SaveEZ may build a best-price buy for. */
export function pinnedBuyable(): readonly RobinhoodToken[] {
  return PINNED.filter((t) => t.buyable);
}

export function pinnedByAddress(address: string): RobinhoodToken | undefined {
  return BY_ADDRESS.get(address.toLowerCase());
}

export function pinnedBySymbol(symbol: string): RobinhoodToken | undefined {
  return BY_SYMBOL.get(symbol);
}

/* ---------------------------------------------------------------------------------------------
   Live Robinhood registry (compare-only additions)
--------------------------------------------------------------------------------------------- */

const RegistryAsset = z.object({
  tokenSymbol: z.string().regex(SYMBOL_RE),
  tokenName: z.string().max(300),
  tokenDecimals: z.number().int().min(0).max(36),
  status: z.string().max(40),
  deployments: z.array(z.object({ contractAddress: ADDRESS, chainId: z.number().int() })).max(20),
});
export type RegistryAsset = z.infer<typeof RegistryAsset>;

/** Parses the registry answer. Entries that do not match the expected shape are skipped. */
export function parseRegistry(json: unknown): RegistryAsset[] {
  const body = z.object({ assets: z.array(z.unknown()).max(2000) }).parse(json);
  const out: RegistryAsset[] = [];
  for (const raw of body.assets) {
    const a = RegistryAsset.safeParse(raw);
    if (a.success) out.push(a.data);
  }
  return out;
}

/** Largest registry answer read (205 tokens today are far below this). */
const MAX_REGISTRY_BYTES = 2_000_000;

/** Checks registry rows read back from the shared cache (audit D-W-08): every row must match again, or the whole value is dropped. */
export function validRegistryCache(v: unknown): RegistryAsset[] | undefined {
  if (!Array.isArray(v) || v.length > 2000) return undefined;
  const out: RegistryAsset[] = [];
  for (const raw of v) {
    const a = RegistryAsset.safeParse(raw);
    if (!a.success) return undefined;
    out.push(a.data);
  }
  return out;
}

export async function fetchRegistry(fetchImpl: FetchLike): Promise<RegistryAsset[]> {
  // Size-capped and never redirected (audit D-W-08).
  const res = await fetchImpl(ROBINHOOD_REGISTRY_URL, { ...THIRD_PARTY_FETCH, headers: { accept: "application/json" }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Robinhood registry answered ${res.status}`);
  return parseRegistry(JSON.parse(await readCapped(res, MAX_REGISTRY_BYTES)));
}

/** "Salesforce • Robinhood Token" -> "Salesforce". */
function registryName(name: string) {
  return cleanText(name.replace(/\s*[•·|-]?\s*Robinhood Token\s*$/i, ""), 80);
}

/**
 * The universe: every pinned token, then live registry rows for tokens the pinned copy does not
 * know (compare only, no feed, no pools). A live row whose symbol is already pinned at another
 * address is a look-alike and is dropped, as are repeated symbols, other chains and inactive rows.
 */
export function buildUniverse(live: RegistryAsset[], chainId = ROBINHOOD.chainId): RobinhoodToken[] {
  const out: RobinhoodToken[] = [...PINNED];
  const seenAddr = new Set(PINNED.map((t) => t.address.toLowerCase()));
  const seenSymbol = new Set(PINNED.map((t) => t.symbol));
  for (const a of live) {
    if (a.status !== "ASSET_STATUS_ACTIVE") continue;
    const dep = a.deployments.find((d) => d.chainId === chainId);
    if (!dep) continue;
    const addr = dep.contractAddress.toLowerCase();
    if (seenAddr.has(addr) || seenSymbol.has(a.tokenSymbol)) continue;
    seenAddr.add(addr);
    seenSymbol.add(a.tokenSymbol);
    out.push({
      ticker: a.tokenSymbol,
      symbol: a.tokenSymbol,
      name: registryName(a.tokenName) || a.tokenSymbol,
      kind: "stock",
      address: dep.contractAddress as Address,
      decimals: a.tokenDecimals,
      tier: "listed",
      buyable: false,
      source: "registry",
      uiMultiplier: null,
      feed: null,
      pools: { v3: null, v4: null },
      snapshot: { asOf: ROBINHOOD.asOf, q1k: null, q10k: null, liquidityUsd: null, volume24hUsd: null, holders: null },
      borrowUsable: false,
      note: "New in the Robinhood registry and not yet reviewed by SaveEZ. Compare only.",
    });
  }
  return out;
}

/** Normalises user input to a ticker: " nvda " -> "NVDA", "$aapl" -> "AAPL". Null when it cannot be one. */
export function normaliseTicker(input: string): string | null {
  const s = input.trim().replace(/^\$/, "");
  if (!/^[A-Za-z0-9.]{1,12}$/.test(s)) return null;
  return s.toUpperCase();
}
