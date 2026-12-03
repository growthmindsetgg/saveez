import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import mainnetRecord from "./deployments/robinhood.json" with { type: "json" };
import testnetRecord from "./deployments/robinhood-testnet.json" with { type: "json" };
import testnetTestRecord from "./deployments/robinhood-testnet.test.json" with { type: "json" };
import { DEFAULT_NETWORK, NETWORKS, NETWORK_ALIASES, TESTNET_FAUCET_URL, parseNetworkKey, resolveNetworkKey } from "./network-config.ts";
import { recordMatches } from "./deployment.ts";
import { contentSecurityPolicy, defaultRpcUrl, explorerApi } from "./security-headers.ts";
import nextConfigFor from "../next.config.ts";

/**
 * Both networks. The rest of the suite runs as mainnet (lib/test-env.ts pins NEXT_PUBLIC_NETWORK to
 * "robinhood" when it is unset), because network values are module-level constants. Here the testnet
 * (and the unset default) is checked in child processes that load lib/network.ts and friends fresh.
 */

const WEB = fileURLToPath(new URL("..", import.meta.url));
const run = promisify(execFile);

/** Loads the network modules in a fresh Node process with this NEXT_PUBLIC_NETWORK ("" = unset) and returns what they export. */
async function probe(network: string, opts: { testDeployment: boolean }): Promise<Record<string, unknown>> {
  const script = `
    const n = await import("./lib/network.ts");
    const c = await import("./lib/contracts.ts");
    const w = await import("./lib/walletChain.ts");
    const geo = await import("./lib/server/geo.ts");
    const elig = await import("./lib/tx-eligibility.ts");
    const fct = await import("./lib/testnet-faucet.ts");
    const env = await import("./lib/server/agent/env.ts");
    const jur = await import("./lib/server/agent/jurisdiction.ts");
    const sh = await import("./lib/security-headers.ts");
    const disc = await import("./lib/server/agent/discovery.ts");
    const mcp = await import("./lib/server/agent/mcp.ts");
    const intent = await import("./lib/chat/intent.ts");
    const info = await import("./lib/chat/info.ts");
    const pp = await import("./lib/private-pay.ts");
    const usHeaders = new Headers({ "x-vercel-ip-country": "US" });
    const entry = { to: c.ADDR.router, data: "0xdeadbeef" };
    const blockedDeps = { account: "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", attested: () => false, geo: async () => ({ blocked: true, reason: "country" }), enforced: n.JURISDICTION_ENFORCED };
    console.log(JSON.stringify({
      NETWORK: n.NETWORK, IS_TESTNET: n.IS_TESTNET, IS_MAINNET: n.IS_MAINNET, CHAIN_ID: n.CHAIN_ID, CHAIN_NAME: n.CHAIN.name, CHAIN_TESTNET: n.CHAIN.testnet ?? false,
      EXPLORER: n.EXPLORER, DEFAULT_RPC_URL: n.DEFAULT_RPC_URL, NETWORK_NAME: n.NETWORK_NAME, CASH: n.CASH, MONEY_WORDS: n.MONEY_WORDS,
      JURISDICTION_ENFORCED: n.JURISDICTION_ENFORCED, MARKETS_BUY_ENABLED: n.MARKETS_BUY_ENABLED, explorerTx: n.explorerTx("0xab"),
      IS_DEPLOYED: c.IS_DEPLOYED, cash: c.ADDR.cash, ASSET_SYMBOLS: c.ASSET_SYMBOLS,
      assets: c.ASSETS.map((a) => ({ symbol: a.symbol, name: a.name, realTicker: a.realTicker, icon: a.icon, mock: a.mock, decimals: a.decimals, kind: a.kind, borrowable: a.borrowable, candidate: c.BORROW_CANDIDATES.includes(a) })),
      bySymbolReal: c.assetBySymbol("aapl")?.symbol ?? null, bySymbolTest: c.assetBySymbol("TAAPL")?.symbol ?? null,
      addChain: w.addChainParams(), wrongNetwork: w.WRONG_NETWORK,
      geoUS: geo.geoCheck(usHeaders, { VERCEL: "1", NODE_ENV: "production", enforced: n.JURISDICTION_ENFORCED }),
      geoDefault: geo.geoCheck(usHeaders),
      gate: await elig.checkTxEligibility([entry], blockedDeps),
      faucetAddress: fct.FAUCET.address, faucetAmount: String(fct.FAUCET.amount), ethFaucetUrl: fct.FAUCET.ethFaucetUrl,
      faucet: elig.classifyCalls([{ to: c.ADDR.cash, data: (await import("viem")).toFunctionSelector("faucet()") }])[0].kind,
      networkInfo: env.NETWORK_INFO, testnetNote: env.TESTNET_NOTE, rule: jur.JURISDICTION_RULE,
      attestationBlock: jur.jurisdictionBlock(false),
      csp: sh.contentSecurityPolicy({ isDev: false, rpcUrl: n.RPC_URL }),
      PRIVATE_PAY_AVAILABLE: pp.PRIVATE_PAY_AVAILABLE, FAIRBLOCK: pp.FAIRBLOCK ?? null,
      llms: disc.llmsTxt("https://saveez.test"), openApi: JSON.stringify(disc.openApi("https://saveez.test")), mcpTools: mcp.toolList().length, mcpInstructions: mcp.mcpInstructions(),
      normCash: intent.normalizeAsset("tusdg"), normTest: intent.normalizeAsset("taapl"), chatTest: info.symbolOfTicker("$taapl"), chatReal: info.symbolOfTicker("aapl"),
    }));
  `;
  const env: NodeJS.ProcessEnv = { ...process.env, NEXT_PUBLIC_NETWORK: network, NEXT_PUBLIC_RPC_URL: "", NEXT_PUBLIC_MARKETS_BUY: "1", NODE_ENV: "test" };
  // The test deployment is used only under the test runner (NODE_TEST_CONTEXT) with SAVEEZ_TEST_DEPLOYMENT=1.
  if (opts.testDeployment) env.NODE_TEST_CONTEXT = "child";
  else delete env.NODE_TEST_CONTEXT;
  const args = ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--disable-warning=ExperimentalWarning", "--import", "./lib/test-env.ts", "--input-type=module", "-e", script];
  const { stdout } = await run(process.execPath, args, { cwd: WEB, env, maxBuffer: 16 * 1024 * 1024, timeout: 240_000 });
  return JSON.parse(stdout.trim().split("\n").at(-1)!);
}

// Order and keys as script/DeployRobinhoodTestnet.s.sol writes them.
const TEST_TICKERS = ["tNVDA", "tSPY", "tSPCX", "tQQQ", "tMETA", "tGOOGL", "tTSLA", "tAAPL", "tAMZN", "tMSFT"];
const TESTNET_EXTRAS = ["testnet", "network", "notice", "faucet", "faucetAmount", "faucetCooldown", "faucetFunction", "ethFaucetUrl", "keeperMaxSlippageBps", "yieldVaultAprBps", "testSwapVenue", "sellAdapter", "sellRouter"];

test("NEXT_PUBLIC_NETWORK: unset means testnet, both networks and their aliases parse, anything else is refused", () => {
  assert.equal(DEFAULT_NETWORK, "robinhood-testnet");
  for (const v of [undefined, null, "", "  "]) assert.equal(parseNetworkKey(v), "robinhood-testnet", String(v));
  for (const v of ["robinhood", "Robinhood", " robinhood-chain ", "robinhood-mainnet"]) assert.equal(parseNetworkKey(v), "robinhood", v);
  for (const v of ["robinhood-testnet", "ROBINHOOD-TESTNET", "robinhood-chain-testnet"]) assert.equal(parseNetworkKey(v), "robinhood-testnet", v);
  for (const v of ["base", "base-sepolia", "mainnet", "testnet", "robinhood_testnet"]) {
    assert.equal(parseNetworkKey(v), null, v);
    // At run time an unsupported value counts as mainnet, so the jurisdiction checks stay on.
    assert.equal(resolveNetworkKey(v), "robinhood", v);
  }
  assert.deepEqual(Object.keys(NETWORK_ALIASES).sort(), ["robinhood", "robinhood-testnet"]);
});

test("the two networks: official chain ids, RPCs and explorers (docs/ROBINHOOD-CHAIN.md)", () => {
  assert.deepEqual(NETWORKS.robinhood, { key: "robinhood", chainId: 4663, name: "Robinhood Chain", rpcUrl: "https://rpc.mainnet.chain.robinhood.com", explorer: "https://robinhoodchain.blockscout.com", testnet: false });
  assert.deepEqual(NETWORKS["robinhood-testnet"], {
    key: "robinhood-testnet",
    chainId: 46630,
    name: "Robinhood Chain Testnet",
    rpcUrl: "https://rpc.testnet.chain.robinhood.com",
    explorer: "https://explorer.testnet.chain.robinhood.com",
    testnet: true,
  });
  assert.equal(TESTNET_FAUCET_URL, "https://faucet.testnet.chain.robinhood.com");
});

test("security headers: the CSP allows the selected network's RPC and explorer only", () => {
  assert.equal(defaultRpcUrl("robinhood-testnet"), NETWORKS["robinhood-testnet"].rpcUrl);
  assert.equal(explorerApi("robinhood-testnet"), NETWORKS["robinhood-testnet"].explorer);
  assert.equal(defaultRpcUrl(""), NETWORKS["robinhood-testnet"].rpcUrl, "unset means testnet");
  assert.equal(defaultRpcUrl("robinhood"), NETWORKS.robinhood.rpcUrl);
  const testnet = contentSecurityPolicy({ isDev: false, rpcUrl: NETWORKS["robinhood-testnet"].rpcUrl, network: "robinhood-testnet" });
  assert.match(testnet, /connect-src 'self' https:\/\/rpc\.testnet\.chain\.robinhood\.com https:\/\/explorer\.testnet\.chain\.robinhood\.com(;|$)/);
  assert.doesNotMatch(testnet, /rpc\.mainnet|robinhoodchain\.blockscout/);
  const mainnet = contentSecurityPolicy({ isDev: false, rpcUrl: NETWORKS.robinhood.rpcUrl, network: "robinhood" });
  assert.match(mainnet, /connect-src 'self' https:\/\/rpc\.mainnet\.chain\.robinhood\.com https:\/\/robinhoodchain\.blockscout\.com https:\/\/stabletrust-backend-api\.fairblock\.network https:\/\/api-mainnet\.fairblock\.network(;|$)/);
  assert.doesNotMatch(mainnet, /testnet/);
});

test("next.config.ts: accepts both networks and unset, refuses others, and a mainnet build needs a site URL", () => {
  const keys = ["NEXT_PUBLIC_NETWORK", "NEXT_PUBLIC_SITE_URL", "NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL", "VERCEL_ENV"] as const;
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const set = (vals: Partial<Record<(typeof keys)[number], string>>) => {
    for (const k of keys) delete process.env[k];
    Object.assign(process.env, vals);
  };
  try {
    const build = "phase-production-build";
    set({});
    assert.ok(nextConfigFor(build), "unset (testnet) builds without a site URL");
    set({ NEXT_PUBLIC_NETWORK: "robinhood-testnet", VERCEL_ENV: "production" });
    assert.ok(nextConfigFor(build), "a testnet build on Vercel production needs no site URL");
    for (const bad of ["base", "base-sepolia", "testnet"]) {
      set({ NEXT_PUBLIC_NETWORK: bad });
      assert.throws(() => nextConfigFor(build), /is not supported/, bad);
      assert.throws(() => nextConfigFor("phase-development-server"), /is not supported/, bad);
    }
    for (const main of ["robinhood", "robinhood-mainnet"]) {
      set({ NEXT_PUBLIC_NETWORK: main });
      assert.throws(() => nextConfigFor(build), /NEXT_PUBLIC_SITE_URL must be set/, main);
      assert.ok(nextConfigFor("phase-development-server"), "dev needs no site URL");
      set({ NEXT_PUBLIC_NETWORK: main, NEXT_PUBLIC_SITE_URL: "https://saveez.example" });
      assert.ok(nextConfigFor(build));
      set({ NEXT_PUBLIC_NETWORK: main, NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL: "saveez.vercel.app" });
      assert.ok(nextConfigFor(build), "Vercel's production URL is enough, as before");
    }
  } finally {
    set({});
    for (const k of keys) if (saved[k] !== undefined) process.env[k] = saved[k];
  }
});

test("the testnet record has the mainnet record's key shape, chain id 46630, testnet: true and every contract address", () => {
  const main = mainnetRecord as Record<string, unknown>;
  const tn = testnetRecord as Record<string, unknown>;
  const mainSyms = main.assetSymbols as string[];
  const tnSyms = tn.assetSymbols as string[];
  assert.deepEqual(tnSyms, TEST_TICKERS);
  const shared = (rec: Record<string, unknown>, syms: string[]) => Object.keys(rec).filter((k) => !syms.some((s) => k.startsWith(s))).sort();
  // Every mainnet key, plus the testnet extras (the mainnet record may gain sellRouter too).
  assert.deepEqual(shared(tn, tnSyms), [...new Set([...shared(main, mainSyms), ...TESTNET_EXTRAS])].sort(), "mainnet keys plus the testnet extras");
  // "AAPL" -> ["", "Feed", "LendingAdapter", ...]: the per-asset keys, without the symbol.
  const suffixes = (rec: Record<string, unknown>, sym: string) =>
    Object.keys(rec)
      .filter((k) => k.startsWith(sym) && /^([A-Z]|$)/.test(k.slice(sym.length)))
      .map((k) => k.slice(sym.length))
      .sort();
  for (const s of tnSyms) assert.deepEqual(suffixes(tn, s), [...suffixes(main, "AAPL"), "Name", "RealTicker", "StartPrice"].sort(), s);
  for (const s of tnSyms) assert.equal(tn[`${s}RealTicker`], s.slice(1), s);
  assert.equal(tn.faucetAmount, 1_000_000_000, "1,000 tUSDG (6 decimals)");
  assert.equal(tn.faucetCooldown, 86_400);
  assert.equal(tn.faucetFunction, "faucet()");
  assert.equal(tn.ethFaucetUrl, TESTNET_FAUCET_URL);
  assert.equal(tn.chainId, 46630);
  assert.equal(tn.testnet, true);
  for (const k of ["payroll", "vaultFactory", "sipRouter", "sellRouter", "usdg", "faucet", "giftBox", ...tnSyms]) assert.match(String(tn[k]), /^0x(?!0{40})[0-9a-fA-F]{40}$/, `${k} is a deployed address`);
  assert.equal(tn.usdg, tn.faucet, "the faucet is the tUSDG token");
  for (const k of ["sipFeeBps", "borrowFeeBps", "earnFeeBps"]) assert.ok(Number(tn[k]) > 0 && Number(tn[k]) <= 20, k);
  // The unit-test copy has the same keys, with placeholder addresses.
  assert.deepEqual(Object.keys(testnetTestRecord).sort(), Object.keys(tn).sort());
});

test("D-W-10 still holds: no app module imports a test deployment record", () => {
  for (const f of ["deployment.ts", "contracts.ts", "network.ts"]) {
    const src = readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
    assert.ok(!/import[^;]*\.test\.json/.test(src), `${f} imports no test record`);
  }
});

test("a record is used only on its own network (a mainnet record pasted into the testnet file fails closed)", () => {
  assert.equal(recordMatches(mainnetRecord as never, "robinhood"), true);
  assert.equal(recordMatches(testnetRecord as never, "robinhood-testnet"), true);
  assert.equal(recordMatches(mainnetRecord as never, "robinhood-testnet"), false);
  assert.equal(recordMatches(testnetRecord as never, "robinhood"), false);
  assert.equal(recordMatches({ ...(testnetRecord as object), testnet: false } as never, "robinhood-testnet"), false, "testnet flag must be true");
  assert.equal(recordMatches({ ...(mainnetRecord as object), chainId: 46630 } as never, "robinhood-testnet"), false, "chain id alone is not enough");
});

const TESTNET = {
  NETWORK: "robinhood-testnet",
  IS_TESTNET: true,
  IS_MAINNET: false,
  CHAIN_ID: 46630,
  CHAIN_NAME: "Robinhood Chain Testnet",
  CHAIN_TESTNET: true,
  EXPLORER: "https://explorer.testnet.chain.robinhood.com",
  DEFAULT_RPC_URL: "https://rpc.testnet.chain.robinhood.com",
  NETWORK_NAME: "Robinhood Chain Testnet",
  JURISDICTION_ENFORCED: false,
  MARKETS_BUY_ENABLED: false,
  explorerTx: "https://explorer.testnet.chain.robinhood.com/tx/0xab",
};

function assertTestnet(p: Record<string, unknown>) {
  for (const [k, v] of Object.entries(TESTNET)) assert.deepEqual(p[k], v, k);
  const cash = p.CASH as { symbol: string; name: string; decimals: number };
  assert.equal(cash.symbol, "tUSDG");
  assert.equal(cash.name, "SaveEZ Test USDG");
  assert.equal(cash.decimals, 6);
  assert.match(String(p.MONEY_WORDS), /no real value/);
  assert.deepEqual(p.ASSET_SYMBOLS, TEST_TICKERS);
  assert.deepEqual(p.addChain, {
    chainId: "0xb626",
    chainName: "Robinhood Chain Testnet",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: ["https://rpc.testnet.chain.robinhood.com"],
    blockExplorerUrls: ["https://explorer.testnet.chain.robinhood.com"],
  });
  assert.match(String(p.wrongNetwork), /Robinhood Chain Testnet/);
  // Jurisdiction: kept in code, blocks nothing on testnet.
  assert.equal((p.geoUS as { blocked: boolean; status: string }).blocked, false);
  assert.equal((p.geoUS as { status: string }).status, "us", "the country is still read");
  assert.equal((p.geoDefault as { blocked: boolean }).blocked, false, "the default (process) env reads the network");
  assert.equal(p.gate, null, "the send-time gate passes everything on testnet");
  assert.equal(p.faucet, "neutral");
  assert.ok(!("attestationRequired" in (p.attestationBlock as object)), "no NOT CONFIRMED flag on testnet");
  assert.match(String(p.rule), /test network/);
  // Agent surface.
  const info = p.networkInfo as { key: string; chainId: number; mainnet: boolean; cashToken: string; explorer: string };
  assert.deepEqual(info, { key: "robinhood-testnet", name: "Robinhood Chain Testnet", chainId: 46630, mainnet: false, explorer: TESTNET.EXPLORER, cashToken: "tUSDG" });
  assert.match(String(p.testnetNote), /no real value/);
  assert.match(String(p.testnetNote), /not real money/);
  // Discovery documents render (also with no assets yet) and never claim real money.
  assert.ok(Number(p.mcpTools) > 0);
  for (const doc of ["llms", "openApi"]) {
    assert.match(String(p[doc]), /46630/, doc);
    assert.match(String(p[doc]), /tUSDG/, doc);
    assert.match(String(p[doc]), /no real value/, doc);
    assert.doesNotMatch(String(p[doc]), /There is no test network/, doc);
  }
  assert.equal(p.normCash, "tUSDG", "chat: the cash ticker in any case");
  assert.match(String(p.mcpInstructions), /TEST NETWORK/);
  // CSP of a default testnet build.
  assert.match(String(p.csp), /connect-src 'self' https:\/\/rpc\.testnet\.chain\.robinhood\.com https:\/\/explorer\.testnet\.chain\.robinhood\.com(;|$)/);
  // Private pay: Fairblock is not on the testnet, so it is off and its CSP entries are absent.
  assert.equal(p.PRIVATE_PAY_AVAILABLE, false);
  assert.equal(p.FAIRBLOCK, null);
  assert.doesNotMatch(String(p.csp), /wasm-unsafe-eval|fairblock/);
}

test("testnet with the real record (NEXT_PUBLIC_NETWORK unset): chain 46630, tUSDG, deployed, 10 test assets", { timeout: 300_000 }, async () => {
  const p = await probe("", { testDeployment: false });
  assertTestnet(p);
  const tn = testnetRecord as Record<string, unknown>;
  assert.equal(p.IS_DEPLOYED, true);
  assert.deepEqual((p.assets as { symbol: string }[]).map((a) => a.symbol), TEST_TICKERS);
  assert.equal((p.CASH as { address: string }).address, tn.usdg, "tUSDG from the deployed record");
  assert.equal(p.cash, tn.usdg);
  assert.equal(p.faucetAddress, tn.faucet, "the faucet button uses the deployed tUSDG");
  assert.equal(p.ethFaucetUrl, TESTNET_FAUCET_URL);
});

test("testnet with a deployed record (robinhood-testnet): test tokens named tAAPL... with real logos, tUSDG from the record", { timeout: 300_000 }, async () => {
  const p = await probe("robinhood-testnet", { testDeployment: true });
  assertTestnet(p);
  const rec = testnetTestRecord as Record<string, unknown>;
  assert.equal(p.IS_DEPLOYED, true);
  assert.equal((p.CASH as { address: string }).address, rec.usdg);
  assert.equal(p.cash, rec.usdg);
  const assets = p.assets as { symbol: string; name: string; realTicker: string; icon: string; mock: boolean; decimals: number; kind: string; borrowable: boolean; candidate: boolean }[];
  assert.deepEqual(assets.map((a) => a.symbol), TEST_TICKERS);
  for (const a of assets) {
    assert.equal(a.symbol, `t${a.realTicker}`);
    assert.equal(a.icon, a.realTicker, "reuses the real logo");
    assert.match(a.name, / \(test\)$/);
    assert.equal(a.mock, true);
    assert.equal(a.decimals, 18);
  }
  assert.equal(assets.find((a) => a.symbol === "tAAPL")?.name, "Apple (test)");
  assert.equal(assets.find((a) => a.symbol === "tSPY")?.kind, "fund");
  assert.deepEqual(assets.filter((a) => a.candidate).map((a) => a.symbol), ["tNVDA", "tSPY", "tSPCX", "tGOOGL", "tAAPL"]);
  assert.equal(p.faucetAddress, rec.faucet, "the faucet address comes from the record");
  assert.equal(p.faucetAmount, "1000000000");
  assert.equal(p.bySymbolReal, "tAAPL", "the real ticker finds the test token");
  assert.equal(p.bySymbolTest, "tAAPL");
  assert.equal(p.normTest, "tAAPL", "chat: test tickers in any case");
  assert.equal(p.chatTest, "tAAPL");
  assert.equal(p.chatReal, "tAAPL", "chat: the real ticker finds the test token");
});

test("mainnet (robinhood) in a fresh process: unchanged, chain 4663, USDG, jurisdiction enforced", { timeout: 300_000 }, async () => {
  const p = await probe("robinhood", { testDeployment: true });
  assert.equal(p.NETWORK, "robinhood");
  assert.equal(p.IS_MAINNET, true);
  assert.equal(p.IS_TESTNET, false);
  assert.equal(p.CHAIN_ID, 4663);
  assert.equal(p.JURISDICTION_ENFORCED, true);
  assert.equal(p.MARKETS_BUY_ENABLED, true, "NEXT_PUBLIC_MARKETS_BUY=1 still switches it on, on mainnet only");
  assert.equal((p.CASH as { symbol: string }).symbol, "USDG");
  assert.equal(p.MONEY_WORDS, "real money");
  assert.equal((p.addChain as { chainId: string }).chainId, "0x1237");
  assert.equal((p.geoUS as { blocked: boolean }).blocked, true);
  assert.equal((p.gate as { reason: string } | null)?.reason, "country");
  assert.equal(p.testnetNote, null);
  assert.ok("attestationRequired" in (p.attestationBlock as object));
  assert.equal((p.assets as unknown[]).length, 22);
  assert.equal(p.bySymbolTest, null, "no test tickers on mainnet");
  // Private pay: on, with the pinned Fairblock contract on chain 4663.
  assert.equal(p.PRIVATE_PAY_AVAILABLE, true);
  assert.equal((p.FAIRBLOCK as { contract: string }).contract, "0xe76F1D7501ee4617fa2Cdf166680810EDC7bF4E0");
  assert.match(String(p.csp), /'wasm-unsafe-eval'/);
});
