import { test } from "node:test";
import assert from "node:assert/strict";
import * as ethers from "ethers";
import { addChainParams, assertWalletChain, chainCheckedSigner, switchOrAddChain, WRONG_NETWORK } from "./walletChain.ts";

const ROBINHOOD = 4663;
/** Any other network, for example Ethereum mainnet. */
const OTHER = 1;
const ME = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
const TO = "0x000000000000000000000000000000000000dEaD";

/** A fake EIP-1193 wallet whose network can be switched, recording what reaches it. */
function fakeWallet(chain: number) {
  const w = {
    chain,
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
