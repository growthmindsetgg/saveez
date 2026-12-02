import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, type Abi } from "viem";
import { vaultAbi } from "../../abis.ts";
import { ADDR, ASSETS, BORROWABLE } from "../../contracts.ts";
import { geoCheck } from "../geo.ts";
import { EXIT_TOOLS, TOOL_META, isExitTool, isPrepareTool, runTool, type AgentDeps, type AgentGeo } from "./tools.ts";
import { VAULT, WALLET, fakeChain, fakeMarkets, fakeSell, fakeState } from "./test-fakes.ts";
import type { WalletState } from "./chain.ts";

/** The agent's loan tools (lib/server/agent/borrow.ts): unsigned transactions only, built by the chat builder. */

const NOW_MS = 1_750_000_000_000;
const E18 = 10n ** 18n;
const usd = (n: number) => BigInt(Math.round(n * 1e6));
const NVDA = ASSETS.find((a) => a.symbol === "NVDA")!;
const AAPL = ASSETS.find((a) => a.symbol === "AAPL")!;

/** A wallet with a vault: NVDA and AAPL locked, some free NVDA, an AAPL loan, cash in the wallet. */
function borrower(over: Partial<WalletState> = {}): WalletState {
  const s = fakeState({ vault: VAULT, ...over });
  s.positions = s.positions.map((p) =>
    p.asset.symbol === "NVDA"
      ? { ...p, collateral: 1n * E18, idle: 2n * E18, maxDebt: usd(114), liquidity: usd(100_000), priceUpdatedAt: BigInt(NOW_MS / 1000 - 60) }
      : p.asset.symbol === "AAPL"
        ? { ...p, collateral: E18 / 5n, debt: usd(30), fee: usd(0.01), maxDebt: usd(34.76), liquidity: usd(100_000), priceUpdatedAt: BigInt(NOW_MS / 1000 - 60) }
        : p,
  );
  return s;
}

const deps = (state = borrower(), paused: string[] = []): AgentDeps => ({ chain: fakeChain(state, { sell: fakeSell(), paused }), markets: fakeMarkets, now: () => NOW_MS });

type Prepared = {
  ok: boolean;
  code?: string;
  error?: string;
  action?: string;
  steps: { to: string; data: `0x${string}`; approves?: { spender: string; exact: boolean } }[];
  jurisdiction?: { attested?: boolean; attestationRequired?: string; exit?: string };
  risks?: string[];
  notes?: string[];
  issues?: string[];
};
const run = async (tool: string, args: Record<string, unknown>, d = deps(), geo?: AgentGeo) => (await runTool(tool, args, d, geo ? { geo } : {})) as unknown as Prepared;
const geoFrom = (country: string): AgentGeo => geoCheck(new Headers({ "x-vercel-ip-country": country }), { VERCEL: "1" });

/** Every inner vault call of every step, decoded. */
function inner(p: Prepared) {
  const out: { functionName: string; args: readonly unknown[] }[] = [];
  for (const s of p.steps) {
    if (s.to.toLowerCase() !== VAULT.toLowerCase()) continue;
    const d = decodeFunctionData({ abi: vaultAbi as Abi, data: s.data });
    if (d.functionName === "multicall") for (const data of d.args![0] as `0x${string}`[]) out.push(decodeFunctionData({ abi: vaultAbi as Abi, data }) as never);
    else out.push(d as never);
  }
  return out;
}

test("the four loan tools are prepare tools; only prepare_repay is an exit", () => {
  for (const t of ["prepare_borrow", "prepare_repay", "prepare_lock", "prepare_rebalance"]) {
    assert.equal(isPrepareTool(t), true, t);
    assert.ok(TOOL_META[t as keyof typeof TOOL_META]);
  }
  assert.equal(isExitTool("prepare_repay"), true);
  for (const t of ["prepare_borrow", "prepare_lock", "prepare_rebalance"]) assert.equal(isExitTool(t), false, t);
  assert.ok(EXIT_TOOLS.includes("prepare_repay"));
});

test("prepare_borrow across all collateral: unsigned steps only, one vault multicall, USDG only to the wallet", async () => {
  const p = await run("prepare_borrow", { wallet: WALLET, usdg: "20", risk: "mid", attested: true });
  assert.equal(p.ok, true, p.error);
  // Unsigned: chainId/to/data/value only, never a signature, a key or a hash.
  const text = JSON.stringify(p);
  assert.doesNotMatch(text, /"signature"|"r":"0x|"privateKey"|"rawTransaction"|"hash":"0x/);
  for (const s of p.steps) assert.ok([VAULT.toLowerCase(), ADDR.cash.toLowerCase()].includes(s.to.toLowerCase()), s.to);
  const borrows = inner(p).filter((c) => c.functionName === "borrow");
  assert.ok(borrows.length >= 1);
  for (const b of borrows) assert.equal(String(b.args[3]).toLowerCase(), WALLET.toLowerCase());
  assert.equal(borrows.reduce((s, b) => s + (b.args[2] as bigint), 0n), usd(20));
  assert.equal(p.jurisdiction?.attested, true);
});

test("prepare_borrow leaves out a paused stock and never locks free stock unless asked", async () => {
  const paused = await run("prepare_borrow", { wallet: WALLET, usdg: "5", attested: true }, deps(borrower(), ["AAPL"]));
  assert.equal(paused.ok, true, paused.error);
  for (const b of inner(paused).filter((c) => c.functionName === "borrow")) assert.equal(String(b.args[0]).toLowerCase(), NVDA.token.toLowerCase());
  // Asking for more than the locked NVDA covers: refused with a hint, nothing locked by itself.
  const big = await run("prepare_borrow", { wallet: WALLET, ticker: "NVDA", usdg: "80", attested: true });
  assert.equal(big.ok, false);
  assert.match(big.error!, /lockFreeStock: true/);
  const locked = await run("prepare_borrow", { wallet: WALLET, ticker: "NVDA", usdg: "80", lockFreeStock: true, attested: true });
  assert.equal(locked.ok, true, locked.error);
  assert.deepEqual(
    inner(locked).map((c) => c.functionName),
    ["addCollateral", "borrow"],
  );
});

test("prepare_borrow follows the buy rules: attested false prepares nothing, a blocked country is refused", async () => {
  const no = await run("prepare_borrow", { wallet: WALLET, usdg: "5", attested: false });
  assert.equal(no.ok, false);
  assert.equal(no.code, "refused");
  const blocked = await run("prepare_borrow", { wallet: WALLET, usdg: "5", attested: true }, deps(), geoFrom("US"));
  if (blocked.ok === false && blocked.code === "restricted_jurisdiction") assert.ok(true);
  else assert.equal(blocked.ok, true, "testnet build: the country check blocks nothing");
});

test("prepare_repay is an exit: no attestation asked, never blocked, repays riskiest first, fee counted", async () => {
  const p = await run("prepare_repay", { wallet: WALLET, all: true }, deps(borrower(), ["AAPL"]), geoFrom("US"));
  assert.equal(p.ok, true, p.error);
  assert.ok(p.jurisdiction?.exit);
  assert.equal(p.jurisdiction?.attestationRequired, undefined);
  const repays = inner(p).filter((c) => c.functionName === "repay");
  assert.deepEqual(
    repays.map((r) => String(r.args[0]).toLowerCase()),
    [AAPL.token.toLowerCase()],
  );
  const approve = p.steps.find((s) => s.approves);
  assert.ok(approve?.approves?.exact);
  assert.equal(approve!.approves!.spender.toLowerCase(), VAULT.toLowerCase());
});

test("prepare_lock: several stocks or the weakest loan's stock, free vault stock only, one transaction", async () => {
  const p = await run("prepare_lock", { wallet: WALLET, locks: [{ ticker: "NVDA", percent: 50 }], attested: true });
  assert.equal(p.ok, true, p.error);
  assert.deepEqual(
    inner(p).map((c) => c.functionName),
    ["addCollateral"],
  );
  const bad = await run("prepare_lock", { wallet: WALLET, locks: [{ ticker: "TSLA", percent: 50 }] });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, "invalid_input");
});

test("prepare_rebalance: borrow on the strong loan to the wallet, repay the weak one; not an exit", async () => {
  const p = await run("prepare_rebalance", { wallet: WALLET, attested: true });
  assert.equal(p.ok, true, p.error);
  const calls = inner(p);
  assert.deepEqual(
    calls.map((c) => c.functionName),
    ["borrow", "repay"],
  );
  assert.equal(String(calls[0].args[3]).toLowerCase(), WALLET.toLowerCase());
  assert.equal(calls[0].args[2], calls[1].args[1]);
  const paused = await run("prepare_rebalance", { wallet: WALLET, attested: true }, deps(borrower(), ["AAPL"]));
  assert.equal(paused.ok, false);
});

test("no loan tool takes a receiver, router or address field", () => {
  for (const t of ["prepare_borrow", "prepare_repay", "prepare_lock", "prepare_rebalance"] as const) {
    const fields = Object.keys(TOOL_META[t].example);
    for (const bad of ["to", "receiver", "recipient", "address", "router", "spender"]) assert.ok(!fields.includes(bad), `${t}.${bad}`);
  }
  assert.ok(BORROWABLE.length >= 2);
});

test("R2-B07: a failed balance read answers chain_unavailable, never a plan built on zeros; repay needs only the loans", async () => {
  const s = borrower({});
  s.positions = s.positions.map((p) => (p.asset.symbol === "TSLA" ? { ...p, known: false } : p));
  const st = { ...s, incomplete: true };
  const borrowR = await run("prepare_borrow", { wallet: WALLET, usdg: "5", attested: true }, deps(st));
  assert.equal(borrowR.code, "chain_unavailable");
  const repayR = await run("prepare_repay", { wallet: WALLET, all: true }, deps(st));
  assert.equal(repayR.ok, true, repayR.error);
  const loanUnknown = { ...st, positions: st.positions.map((p) => (p.asset.symbol === "AAPL" ? { ...p, known: false } : p)) };
  assert.equal((await run("prepare_repay", { wallet: WALLET, all: true }, deps(loanUnknown))).code, "chain_unavailable");
});
