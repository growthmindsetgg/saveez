import { test } from "node:test";
import assert from "node:assert/strict";
import * as ethers from "ethers";
import { addChainParams, assertWalletChain, chainCheckedSigner, signerForWallet, switchOrAddChain, WRONG_NETWORK } from "./walletChain.ts";

const ROBINHOOD = 4663;
/** Any other network, for example Ethereum mainnet. */
const OTHER = 1;
const ME = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
const TO = "0x000000000000000000000000000000000000dEaD";

/** A fake EIP-1193 wallet whose network can be switched, recording what reaches it. */
function fakeWallet(chain: number, opts: { switchOnEstimateTo?: number } = {}) {
  const w = {
    chain,
    estimates: 0,
    sent: [] as unknown[],
    async request({ method, params }: { method: string; params?: unknown[] }): Promise<unknown> {
      switch (method) {
        case "eth_chainId":
          return "0x" + w.chain.toString(16);
        case "eth_accounts":
        case "eth_requestAccounts":
          return [ME];
        case "eth_blockNumber":
          return "0x1";
        case "eth_estimateGas":
          w.estimates++;
          if (opts.switchOnEstimateTo) w.chain = opts.switchOnEstimateTo;
          return "0x5208";
        case "eth_sendTransaction":
          w.sent.push({ chain: w.chain, tx: params?.[0] });
          return "0x" + "ab".repeat(32);
        default:
          throw new Error(`fake wallet: ${method} not handled`);
      }
    },
  };
  return w;
}

test("assertWalletChain: passes on Robinhood Chain, refuses another network or no answer", async () => {
  await assertWalletChain(async () => "0x1237", ROBINHOOD);
  await assert.rejects(assertWalletChain(async () => "0x1", ROBINHOOD), { message: WRONG_NETWORK });
  await assert.rejects(assertWalletChain(async () => { throw new Error("no"); }, ROBINHOOD), { message: WRONG_NETWORK });
});

test("control: a plain ethers signer built the same way DOES send on another network (the gap this closes)", async () => {
  const w = fakeWallet(ROBINHOOD);
  const s = new ethers.JsonRpcSigner(new ethers.BrowserProvider(w, { chainId: ROBINHOOD, name: "robinhood" }), ME);
  w.chain = OTHER;
  await s.sendUncheckedTransaction({ to: TO, value: 1n, gasLimit: 21000n });
  assert.deepEqual(w.sent.map((x) => (x as { chain: number }).chain), [OTHER]);
});

test("chainCheckedSigner: a send reaches the wallet on Robinhood Chain", async () => {
  const w = fakeWallet(ROBINHOOD);
  const s = chainCheckedSigner(ethers, w, ME, ROBINHOOD);
  await s.sendUncheckedTransaction({ to: TO, value: 1n, gasLimit: 21000n });
  assert.equal(w.sent.length, 1);
});

test("chainCheckedSigner: a switch to another network after load is refused before the wallet is asked to send", async () => {
  const w = fakeWallet(ROBINHOOD);
  const s = chainCheckedSigner(ethers, w, ME, ROBINHOOD); // built while on Robinhood Chain, like a cached client
  w.chain = OTHER;
  await assert.rejects(s.sendUncheckedTransaction({ to: TO, value: 1n, gasLimit: 21000n }), { message: WRONG_NETWORK });
  await assert.rejects(s.sendTransaction({ to: TO, value: 1n, gasLimit: 21000n }), { message: WRONG_NETWORK });
  assert.equal(w.sent.length, 0);
});

test("chainCheckedSigner: checks again before each payment, so a switch between two payments stops the second", async () => {
  const w = fakeWallet(ROBINHOOD);
  const s = chainCheckedSigner(ethers, w, ME, ROBINHOOD);
  await s.sendUncheckedTransaction({ to: TO, value: 1n, gasLimit: 21000n });
  w.chain = OTHER;
  await assert.rejects(s.sendUncheckedTransaction({ to: TO, value: 2n, gasLimit: 21000n }), { message: WRONG_NETWORK });
  assert.deepEqual(w.sent.map((x) => (x as { chain: number }).chain), [ROBINHOOD]);
});

test("the default build expects Robinhood Chain (4663) and names it in the message", async () => {
  await assertWalletChain(async () => "0x1237");
  await assert.rejects(assertWalletChain(async () => "0x2105"), { message: WRONG_NETWORK });
  await assert.rejects(assertWalletChain(async () => "0x14a34"), { message: WRONG_NETWORK });
  assert.match(WRONG_NETWORK, /Switch it to Robinhood Chain,/);
});

test("addChainParams: wallet_addEthereumChain for Robinhood Chain uses only official public URLs", () => {
  assert.deepEqual(addChainParams(), {
    chainId: "0x1237",
    chainName: "Robinhood Chain",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: ["https://rpc.mainnet.chain.robinhood.com"],
    blockExplorerUrls: ["https://robinhoodchain.blockscout.com"],
  });
});

test("switchOrAddChain: switches when the wallet knows the chain, adds it on error 4902", async () => {
  const calls: string[] = [];
  await switchOrAddChain(async ({ method }) => {
    calls.push(method);
    return null;
  });
  assert.deepEqual(calls, ["wallet_switchEthereumChain"]);

  const calls2: { method: string; params?: unknown[] }[] = [];
  await switchOrAddChain(async (a) => {
    calls2.push(a);
    if (a.method === "wallet_switchEthereumChain") throw Object.assign(new Error("Unrecognized chain"), { code: 4902 });
    return null;
  });
  assert.deepEqual(calls2.map((c) => c.method), ["wallet_switchEthereumChain", "wallet_addEthereumChain"]);
  assert.deepEqual(calls2[1].params, [addChainParams()]);
});

test("switchOrAddChain: a refusal in the wallet is passed on, nothing is added", async () => {
  const calls: string[] = [];
  await assert.rejects(
    switchOrAddChain(async ({ method }) => {
      calls.push(method);
      throw Object.assign(new Error("User rejected"), { code: 4001 });
    }),
    /User rejected/,
  );
  assert.deepEqual(calls, ["wallet_switchEthereumChain"]);
});

// Ported from Stackday (web/lib/walletChain.test.ts): estimate, then check, then send; hooks for the payday tracker.
test("chainCheckedSigner: with no gasLimit, a switch during gas estimation sends nothing (estimate, then check, then send)", async () => {
  const w = fakeWallet(ROBINHOOD, { switchOnEstimateTo: OTHER });
  const s = chainCheckedSigner(ethers, w, ME, ROBINHOOD);
  await assert.rejects(s.sendUncheckedTransaction({ to: TO, value: 1n }), { message: WRONG_NETWORK });
  assert.equal(w.estimates, 1, "gas was estimated before the network check");
  assert.equal(w.sent.length, 0);
});

test("chainCheckedSigner: a send with no gasLimit is estimated once and pinned to Robinhood Chain's chain id", async () => {
  const w = fakeWallet(ROBINHOOD);
  const s = chainCheckedSigner(ethers, w, ME, ROBINHOOD);
  await s.sendUncheckedTransaction({ to: TO, value: 1n });
  assert.equal(w.estimates, 1);
  assert.equal(w.sent.length, 1);
  const tx = (w.sent[0] as { tx: { chainId?: string; gas?: string } }).tx;
  assert.equal(BigInt(tx.chainId ?? "0x0"), BigInt(ROBINHOOD), "chain id sent to the wallet");
  assert.equal(BigInt(tx.gas ?? "0x0"), 21000n, "the estimate is the gas sent");
});

test("chainCheckedSigner: onAsking runs after the checks and before the wallet, onSent gets the hash", async () => {
  const w = fakeWallet(ROBINHOOD);
  const s = chainCheckedSigner(ethers, w, ME, ROBINHOOD);
  const seen: string[] = [];
  s.onAsking = () => seen.push(`asking:${w.sent.length}`);
  s.onSent = (hash) => seen.push(`sent:${w.sent.length}:${hash.slice(0, 4)}`);
  await s.sendUncheckedTransaction({ to: TO, value: 1n, gasLimit: 21000n });
  assert.deepEqual(seen, ["asking:0", "sent:1:0xab"]);
  const wrong = fakeWallet(OTHER);
  const s2 = chainCheckedSigner(ethers, wrong, ME, ROBINHOOD);
  let asked = false;
  s2.onAsking = () => (asked = true);
  await assert.rejects(s2.sendUncheckedTransaction({ to: TO, value: 1n, gasLimit: 21000n }), { message: WRONG_NETWORK });
  assert.equal(asked, false, "a refused send is never recorded as asked");
});

test("signerForWallet: refuses at once on another network, and returns the checked signer otherwise", async () => {
  const w = fakeWallet(OTHER);
  await assert.rejects(signerForWallet(ethers, { transport: w, account: { address: ME } }, ROBINHOOD), { message: WRONG_NETWORK });
  const ok = fakeWallet(ROBINHOOD);
  const s = await signerForWallet(ethers, { transport: ok, account: { address: ME } }, ROBINHOOD);
  ok.chain = OTHER;
  await assert.rejects(s.sendUncheckedTransaction({ to: TO, value: 1n, gasLimit: 21000n }), { message: WRONG_NETWORK }, "not a plain signer");
  assert.equal(ok.sent.length, 0);
});

test("chainCheckedSigner: an estimate that fails on the wrong network gives the wrong-network message", async () => {
  const w = fakeWallet(OTHER);
  const orig = w.request;
  w.request = async (a) => {
    if (a.method === "eth_estimateGas") throw new Error("execution reverted");
    return orig(a);
  };
  const s = chainCheckedSigner(ethers, w, ME, ROBINHOOD);
  await assert.rejects(s.sendUncheckedTransaction({ to: TO, value: 1n, data: "0x1234" }), { message: WRONG_NETWORK });
  assert.equal(w.sent.length, 0);
});
