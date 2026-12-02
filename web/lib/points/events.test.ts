import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, encodeEventTopics, type Abi, type AbiEvent } from "viem";
import { giftBoxAbi, payrollAbi, routerAbi, vaultAbi } from "../abis.ts";
import { EVENT_SPECS, decodeLog, TOPICS_BY_SOURCE, type DecodeContext, type RawLog } from "./events.ts";

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as `0x${string}`;
const ROUTER = addr(0xf1);
const VAULT = addr(0xc1);
const OWNER = addr(0xa1);
const STOCK = addr(0x1111);
const ctx: DecodeContext = {
  addresses: { router: ROUTER, sellRouter: addr(0xf2), payroll: addr(0xf3), giftBox: addr(0xf4) },
  vaultOwner: (v) => (v === VAULT ? OWNER : undefined),
};

/** Encodes a real log for an event of an ABI, the way a node returns it. */
function log(abi: Abi, name: string, args: Record<string, unknown>, address: string, block = 7): RawLog {
  const item = abi.find((x): x is AbiEvent => x.type === "event" && x.name === name) as AbiEvent;
  const topics = encodeEventTopics({ abi: [item], eventName: name, args } as never);
  const plain = item.inputs.filter((i) => !i.indexed);
  const data = plain.length ? encodeAbiParameters(plain, plain.map((i) => args[i.name as string]) as never) : "0x";
  return { address, topics: topics as string[], data, blockNumber: BigInt(block), logIndex: 3, transactionHash: `0x${"ab".repeat(32)}` };
}

test("every scored event has a topic and every source has its filter", () => {
  assert.equal(EVENT_SPECS.length, 13);
  for (const s of ["router", "sellRouter", "payroll", "giftBox", "vault"] as const) assert.ok(TOPICS_BY_SOURCE[s].length > 0, s);
});

test("PlanExecuted decodes to the person, asset and USDG amount", () => {
  const l = log(routerAbi as Abi, "PlanExecuted", { user: OWNER, stock: STOCK, executor: addr(0xd1), usdcIn: 25_000_000n, stockOut: 5n, runsDone: 1, buysLeft: 3, nextBuyAt: 100 }, ROUTER);
  const e = decodeLog(l, ctx);
  assert.equal(e?.kind, "PlanExecuted");
  assert.equal(e?.person, OWNER);
  assert.equal(e?.asset, STOCK);
  assert.equal(e?.usd, 25_000_000n);
  assert.equal(e?.block, 7);
  assert.equal(e?.logIndex, 3);
});

test("the same topic from another contract is ignored (a collision elsewhere on the chain)", () => {
  const l = log(routerAbi as Abi, "PlanExecuted", { user: OWNER, stock: STOCK, executor: OWNER, usdcIn: 1n, stockOut: 1n, runsDone: 1, buysLeft: 1, nextBuyAt: 1 }, addr(0x999));
  assert.equal(decodeLog(l, ctx), undefined);
});

test("a vault event is scored for the vault's owner, and dropped for an address that is not a SaveEZ vault", () => {
  const args = { stock: STOCK, usdcAmount: 10_000_000n, receiver: OWNER };
  const e = decodeLog(log(vaultAbi as Abi, "Borrowed", args, VAULT), ctx);
  assert.equal(e?.kind, "Borrowed");
  assert.equal(e?.person, OWNER);
  assert.equal(e?.contract, VAULT);
  assert.equal(e?.usd, 10_000_000n);
  assert.equal(decodeLog(log(vaultAbi as Abi, "Borrowed", args, addr(0xbad)), ctx), undefined);
  // Stock deposits and withdrawals are not scored (no money moves): they are not decoded at all.
  assert.equal(decodeLog(log(vaultAbi as Abi, "StockDeposited", { stock: STOCK, from: addr(0xb2), amount: 5n, addedAsCollateral: false }, VAULT), ctx), undefined);
  const stopped = decodeLog(log(vaultAbi as Abi, "EarningStopped", { usdcAmount: 7_000_000n, to: OWNER }, VAULT), ctx);
  assert.equal(stopped?.kind, "EarningStopped");
  assert.equal(stopped?.person, OWNER);
});

test("payroll and gift events carry their run and gift ids", () => {
  const claimed = decodeLog(log(payrollAbi as Abi, "Claimed", { runId: 9n, employee: OWNER, recipient: OWNER, usdcPaid: 1n, sipUsdc: 7_000_000n, emergencyTriggered: false }, ctx.addresses.payroll), ctx);
  assert.equal(claimed?.ref, "9");
  assert.equal(claimed?.usd, 7_000_000n);
  // A gift scores when it is OPENED: GiftCreated is not read, GiftOpened is, with the recipient and the gift id.
  assert.equal(decodeLog(log(giftBoxAbi as Abi, "GiftCreated", { id: 4n, sender: OWNER, recipient: addr(0xb2), usdc: 12_000_000n, kind: 0, expiresAt: 5n }, ctx.addresses.giftBox), ctx), undefined);
  const opened = decodeLog(log(giftBoxAbi as Abi, "GiftOpened", { id: 4n, recipient: OWNER, vault: VAULT }, ctx.addresses.giftBox), ctx);
  assert.equal(opened?.person, OWNER);
  assert.equal(opened?.ref, "4");
  assert.equal(decodeLog({ ...log(giftBoxAbi as Abi, "GiftOpened", { id: 4n, recipient: OWNER, vault: VAULT }, ctx.addresses.giftBox), data: "0x" }, ctx), undefined); // broken data is dropped, not thrown
});

test("the vault set comes from the factory's VaultCreated logs; no probing of unknown contracts", async () => {
  const { factoryAbi } = await import("../abis.ts");
  const { decodeVaultCreated, parseRegistry, emptyRegistry } = await import("./events.ts");
  const FACTORY = addr(0xfa);
  const created = log(factoryAbi as Abi, "VaultCreated", { employee: OWNER, vault: VAULT }, FACTORY);
  assert.deepEqual(decodeVaultCreated(created, FACTORY), [VAULT, OWNER]);
  // A VaultCreated look-alike from another contract is ignored.
  assert.equal(decodeVaultCreated({ ...created, address: addr(0x999) }, FACTORY), undefined);
  // A vault event is kept for a vault in the registry and dropped for any other emitter, whatever that contract answers to owner().
  const reg = { block: 10, vaults: { [VAULT]: OWNER } };
  const dctx: DecodeContext = { addresses: ctx.addresses, vaultOwner: (v) => reg.vaults[v.toLowerCase()] };
  const args = { stock: STOCK, usdcAmount: 10_000_000n, receiver: OWNER };
  assert.equal(decodeLog(log(vaultAbi as Abi, "Borrowed", args, VAULT), dctx)?.person, OWNER);
  assert.equal(decodeLog(log(vaultAbi as Abi, "Borrowed", args, addr(0xbad)), dctx), undefined);
  assert.deepEqual(parseRegistry(null), emptyRegistry());
  assert.deepEqual(parseRegistry({ block: 3, vaults: { x: "y" } }), { block: 3, vaults: { x: "y" } });
});
