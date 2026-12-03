import { test } from "node:test";
import assert from "node:assert/strict";
import robinhoodReal from "./deployments/robinhood.json" with { type: "json" };
import robinhoodTest from "./deployments/robinhood.test.json" with { type: "json" };
import assets from "../../docs/robinhood-assets.json" with { type: "json" };
import {
  CASH,
  CHAIN,
  CHAIN_ID,
  DEFAULT_RPC_URL,
  EXPLORER,
  IS_LOCAL_FORK,
  IS_MAINNET,
  IS_TESTNET,
  JURISDICTION_ENFORCED,
  MONEY_WORDS,
  NETWORK,
  NETWORK_NAME,
  RPC_URL,
  explorerAddress,
  explorerTx,
  isLoopbackRpc,
} from "./network.ts";
import * as contracts from "./contracts.ts";
import { SIGN_IN_CHAIN_ID } from "./signin.ts";
import { WRONG_NETWORK } from "./walletChain.ts";
import { RESEARCH_PAYMENTS_ON } from "./research/access/pay.ts";

// Unit tests load the test-only deployment (lib/test-env.ts); production loads robinhood.json.
const robinhood = process.env.SAVEEZ_TEST_DEPLOYMENT === "1" ? robinhoodTest : robinhoodReal;
const m = robinhood as Record<string, unknown>;

/**
 * The SaveEZ side of the record: the contracts the deploy script creates and the three wallets it records.
 * Everything else (Robinhood tokens, feeds, pools, markets, protocol addresses) must be identical.
 */
const SAVEEZ_KEY = /^(sipRouter|sellRouter|payroll|vaultFactory|vaultImplementation|giftBox|priceGuard|priceAdapter|swapAdapter|yieldAdapter|deployer|feeRecipient|keeper|[A-Z]+LendingAdapter)$/;

test("the test deployment differs from the real one only in SaveEZ contract addresses", () => {
  const real = robinhoodReal as Record<string, unknown>;
  const fake = robinhoodTest as Record<string, unknown>;
  assert.deepEqual(Object.keys(fake).sort(), Object.keys(real).sort());
  for (const k of Object.keys(real)) {
    if (real[k] === "" || (SAVEEZ_KEY.test(k) && real[k] !== fake[k])) {
      assert.ok(SAVEEZ_KEY.test(k) || real[k] === "", `${k} may only differ if it is a SaveEZ address`);
      assert.match(String(fake[k]), /^0x[0-9a-f]{40}$/, `${k} gets a placeholder`);
    } else assert.deepEqual(fake[k], real[k], `${k} is unchanged`);
  }
});

test("mainnet is deployed: every SaveEZ contract in the real record has an address (3 Dec 2026)", () => {
  const real = robinhoodReal as Record<string, unknown>;
  for (const k of ["sipRouter", "sellRouter", "payroll", "vaultFactory", "vaultImplementation", "giftBox", "priceGuard", "priceAdapter", "swapAdapter", "yieldAdapter"]) {
    assert.match(String(real[k]), /^0x[0-9a-fA-F]{40}$/, `${k} is deployed`);
    assert.notEqual(String(real[k]).toLowerCase(), "0x0000000000000000000000000000000000000000", `${k} is not zero`);
  }
});
type SourceAsset = { symbol: string; token: string; tier: string; decimals: number; kind: string; feed: { address: string }; v3Pool: { address: string } | null; morphoMarket: { id: string; usable: boolean; lltvWad: string } | null };
const source = (assets as unknown as { assets: SourceAsset[]; infra: { usdg: { address: string; decimals: number } } });
const SIP = source.assets.filter((a) => a.tier === "sip" || a.tier === "borrow");
const isAddr = (v: unknown) => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v) && !/^0x0{40}$/.test(v);

// The suite runs as mainnet (lib/test-env.ts pins NEXT_PUBLIC_NETWORK=robinhood when unset); testnet
// and the unset default are checked in lib/network-modes.test.ts.
test("the mainnet build (NEXT_PUBLIC_NETWORK=robinhood) is Robinhood Chain, chain id 4663", () => {
  assert.equal(process.env.NEXT_PUBLIC_NETWORK, "robinhood", "lib/test-env.ts pins the suite to mainnet");
  assert.equal(NETWORK, "robinhood");
  assert.equal(JURISDICTION_ENFORCED, true, "mainnet keeps every jurisdiction safeguard");
  assert.equal(MONEY_WORDS, "real money");
  assert.equal(IS_MAINNET, true);
  assert.equal(IS_TESTNET, false);
  assert.equal(CHAIN_ID, 4663);
  assert.equal(CHAIN.id, 4663);
  assert.equal(CHAIN.nativeCurrency.symbol, "ETH");
  assert.equal(CHAIN.contracts?.multicall3?.address, "0xcA11bde05977b3631167028862bE2a173976CA11");
  assert.equal(NETWORK_NAME, "Robinhood Chain");
  assert.equal(EXPLORER, "https://robinhoodchain.blockscout.com");
  assert.equal(DEFAULT_RPC_URL, "https://rpc.mainnet.chain.robinhood.com");
  assert.equal(CHAIN.rpcUrls.default.http[0], DEFAULT_RPC_URL);
  assert.equal(explorerTx("0xab"), "https://robinhoodchain.blockscout.com/tx/0xab");
  assert.equal(explorerAddress("0xcd"), "https://robinhoodchain.blockscout.com/address/0xcd");
  assert.equal(SIGN_IN_CHAIN_ID, 4663);
  assert.match(WRONG_NETWORK, /Robinhood Chain/);
});

test("the local fork flag follows a loopback RPC only", () => {
  assert.equal(IS_LOCAL_FORK, isLoopbackRpc(RPC_URL));
  for (const u of ["http://127.0.0.1:8545", "http://localhost:8545", "http://[::1]:8545", "http://anvil.localhost:8545"]) assert.equal(isLoopbackRpc(u), true, u);
  for (const u of ["https://rpc.mainnet.chain.robinhood.com", "https://robinhood-mainnet.g.alchemy.com/v2/x", "nonsense", "http://127.0.0.1.example.com"]) assert.equal(isLoopbackRpc(u), false, u);
});

test("the cash token is USDG with the verified address and decimals", () => {
  assert.equal(CASH.symbol, "USDG");
  assert.equal(CASH.name, "Global Dollar");
  assert.equal(CASH.address.toLowerCase(), "0x5fc5360d0400a0fd4f2af552add042d716f1d168");
  assert.equal(CASH.address, source.infra.usdg.address);
  assert.equal(CASH.decimals, source.infra.usdg.decimals);
  assert.equal(CASH.decimals, 6);
  assert.equal(contracts.ADDR.cash, CASH.address);
  assert.equal(contracts.ADDR.usdc, CASH.address, "the old name points at USDG too");
});

test("contracts.ts loads robinhood.json and keeps its exported API", () => {
  assert.equal(m.chainId, 4663);
  assert.equal(contracts.CHAIN_ID, 4663);
  assert.equal(contracts.EXPLORER, EXPLORER);
  assert.equal(contracts.DEPLOYMENT, robinhood as unknown);
  assert.equal(contracts.IS_DEPLOYED, isAddr(m.payroll) && isAddr(m.vaultFactory) && isAddr(m.sipRouter));
  if (!contracts.IS_DEPLOYED) {
    assert.equal(contracts.ADDR.payroll, contracts.ZERO);
    assert.equal(contracts.ADDR.router, contracts.ZERO);
    assert.equal(contracts.ADDR.factory, contracts.ZERO);
    assert.equal(contracts.GIFT_BOX, undefined);
    assert.deepEqual(contracts.BORROWABLE, [], "no lending adapter exists yet");
  }
  assert.equal(contracts.ADDR.morpho.toLowerCase(), "0x9d53d5e3bd5e8d4cbfa6db1ca238aea02e651010");
  assert.equal(contracts.ADDR.mockSwap, contracts.ZERO, "no mock exchange");
  assert.equal(contracts.ADDR.sellDesk, contracts.ZERO, "no mock sell desk");
  assert.equal(contracts.ADDR.mockYieldVault, contracts.ZERO);
  for (const f of [contracts.SIP_FEE_BPS, contracts.BORROW_FEE_BPS, contracts.EARN_FEE_BPS]) assert.ok(f > 0n && f <= 20n);
  assert.equal(contracts.MIN_SCHEDULE_INTERVAL, 86400);
  // The contracts' price age limit comes from the deployment record (more than a day, so one closed
  // night never blocks a buy; weekends do, because stock feeds freeze then).
  assert.equal(contracts.MAX_PRICE_AGE, Number(m.maxPriceAge));
  assert.ok(contracts.MAX_PRICE_AGE > 24 * 3600);
  assert.equal(contracts.maxPriceAgeOf("AAPL"), Number(m.AAPLMaxPriceAge ?? m.maxPriceAge));
  assert.equal(contracts.ZERO, "0x0000000000000000000000000000000000000000");
  assert.equal(contracts.MAX_UINT, (1n << 256n) - 1n);
});

test("the assets are exactly the 21 Robinhood SIP tokens, 18 decimals, matching the source of truth", () => {
  assert.equal(SIP.length, 21);
  assert.deepEqual(contracts.ASSETS.map((a) => a.symbol).sort(), SIP.map((a) => a.symbol).sort());
  assert.deepEqual(m.assetSymbols, contracts.ASSETS.map((a) => a.symbol), "no asset is dropped for missing details");
  for (const a of contracts.ASSETS) {
    const s = SIP.find((x) => x.symbol === a.symbol)!;
    assert.equal(a.token, s.token, a.symbol);
    assert.equal(a.feed, s.feed.address, a.symbol);
    assert.equal(m[`${a.symbol}Pool`], s.v3Pool?.address, a.symbol);
    assert.equal(a.decimals, 18, a.symbol);
    assert.equal(s.decimals, 18, a.symbol);
    assert.equal(a.kind, s.kind === "etf" ? "fund" : "stock", a.symbol);
    assert.equal(a.mock, false);
    assert.equal(a.realTicker, a.symbol);
    assert.equal(a.startPrice, 0n, `${a.symbol}: no made-up price`);
    assert.ok(a.name && a.color && a.icon, a.symbol);
  }
  assert.equal(contracts.assetByToken(SIP.find((a) => a.symbol === "AAPL")!.token.toLowerCase())?.symbol, "AAPL");
  assert.equal(contracts.assetBySymbol("nvda")?.name, "NVIDIA");
  for (const bad of ["AAPLc", "cbBTC", "WETH", "PAXG", "mAAPL", "COIN"]) assert.equal(contracts.assetBySymbol(bad), undefined, bad);
});

test("only NVDA, SPY, SPCX, GOOGL and AAPL have a (usable) Morpho market", () => {
  const five = ["AAPL", "GOOGL", "NVDA", "SPCX", "SPY"];
  assert.deepEqual(contracts.BORROW_CANDIDATES.map((a) => a.symbol).sort(), five);
  for (const a of contracts.BORROW_CANDIDATES) {
    const s = SIP.find((x) => x.symbol === a.symbol)!;
    assert.equal(s.morphoMarket?.usable, true, a.symbol);
    assert.equal(a.marketId, s.morphoMarket?.id, a.symbol);
    assert.equal(a.lltv, BigInt(s.morphoMarket!.lltvWad), a.symbol);
    assert.ok(isAddr(m[`${a.symbol}Oracle`]), a.symbol);
  }
  for (const a of contracts.ASSETS.filter((x) => !five.includes(x.symbol))) {
    assert.equal(a.lltv, 0n, a.symbol);
    assert.match(a.marketId, /^0x0{64}$/, a.symbol);
    assert.equal(a.borrowable, false, a.symbol);
  }
});

test("research payments stay off (they only ever ran on the old test network)", () => {
  assert.equal(RESEARCH_PAYMENTS_ON, false);
});
