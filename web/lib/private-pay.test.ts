import { test } from "node:test";
import assert from "node:assert/strict";
import { toFunctionSelector } from "viem";
import { FAIRBLOCK_BY_CHAIN, FAIRBLOCK_CSP, fairblockFor, privatePayAvailableFor } from "./fairblock-config.ts";
import { FAIRBLOCK, FAIRBLOCK_SIGNATURES, GATED_STEPS, PRIVATE_PAY_AVAILABLE, fairblockApprovalProblem, gateCallsFor, transferFeesFor, withdrawShareFee, type PrivateStep } from "./private-pay.ts";
import { CASH, CHAIN_ID, MAINNET_CASH } from "./network.ts";
import { NETWORKS } from "./network-config.ts";
import { checkTxEligibility, classifyCalls } from "./tx-eligibility.ts";

const CONTRACT = "0xe76F1D7501ee4617fa2Cdf166680810EDC7bF4E0";
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const ME = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

test("chain gating: Fairblock is pinned for Robinhood Chain mainnet only, never the testnet", () => {
  assert.deepEqual(Object.keys(FAIRBLOCK_BY_CHAIN), [String(NETWORKS.robinhood.chainId)]);
  assert.equal(fairblockFor(4663)?.contract, CONTRACT);
  assert.equal(fairblockFor(NETWORKS["robinhood-testnet"].chainId), undefined, "no Fairblock on 46630");
  assert.equal(fairblockFor(42161), undefined, "only chains SaveEZ runs on");
  assert.equal(fairblockFor(4663)?.token, MAINNET_CASH.address, "the pinned token is USDG, SaveEZ's mainnet cash token");
  assert.equal(fairblockFor(4663)?.token, USDG);
  assert.equal(fairblockFor(4663)?.ownerIsSingleKey, true, "the single-key owner is recorded so the warnings stay honest");
});

test("chain gating: available only on mainnet, with USDG, and not on a local fork", () => {
  assert.equal(privatePayAvailableFor({ chainId: 4663, cashToken: USDG, localFork: false }), true);
  assert.equal(privatePayAvailableFor({ chainId: 4663, cashToken: USDG.toLowerCase(), localFork: false }), true, "address case does not matter");
  assert.equal(privatePayAvailableFor({ chainId: 46630, cashToken: USDG, localFork: false }), false, "testnet: off");
  assert.equal(privatePayAvailableFor({ chainId: 46630, cashToken: "0x0000000000000000000000000000000000000000", localFork: false }), false);
  assert.equal(privatePayAvailableFor({ chainId: 4663, cashToken: USDG, localFork: true }), false, "a fork never gets Fairblock's answers");
  assert.equal(privatePayAvailableFor({ chainId: 4663, cashToken: "0x000000000000000000000000000000000000dEaD", localFork: false }), false, "another cash token: off");
});

test("chain gating: this suite runs as mainnet, so private pay is on with the pinned address", () => {
  assert.equal(CHAIN_ID, 4663);
  assert.equal(CASH.address, USDG);
  assert.equal(PRIVATE_PAY_AVAILABLE, true);
  assert.equal(FAIRBLOCK?.contract, CONTRACT);
  // The testnet side (PRIVATE_PAY_AVAILABLE false) runs in a fresh process: lib/network-modes.test.ts.
});

test("no environment variable can switch private pay on: the source has no process.env", async () => {
  const { readFileSync } = await import("node:fs");
  for (const f of ["fairblock-config.ts", "private-pay.ts", "confidential.ts"]) {
    const src = readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /process\.env/, f);
  }
});

test("CSP hosts for Fairblock are its record service and FairyRing's key only (no script, no IPFS)", () => {
  assert.deepEqual([...FAIRBLOCK_CSP.connect], ["https://stabletrust-backend-api.fairblock.network", "https://api-mainnet.fairblock.network"]);
});

test("jurisdiction: deposit and pay are gated as entries; withdraw, collect, turn on and unlock never are", () => {
  assert.deepEqual([...GATED_STEPS].sort(), ["deposit", "pay"]);
  for (const step of ["withdraw", "collect", "turnOn", "reveal"] as PrivateStep[]) assert.deepEqual(gateCallsFor(step, CONTRACT, USDG), [], step);
  for (const step of ["deposit", "pay"] as PrivateStep[]) {
    const calls = gateCallsFor(step, CONTRACT, USDG);
    assert.ok(calls.length > 0, step);
    assert.ok(classifyCalls(calls, { account: ME }).some((c) => c.kind === "entry"), `${step} classifies as an entry (unknown calls fail closed)`);
  }
  assert.equal(gateCallsFor("pay", CONTRACT, USDG)[0].data, toFunctionSelector(FAIRBLOCK_SIGNATURES.transfer));
  assert.equal(gateCallsFor("deposit", CONTRACT, USDG)[1].data, toFunctionSelector(FAIRBLOCK_SIGNATURES.deposit));
});

test("jurisdiction: without the attestation or from a blocked country, deposit and pay are refused; exits pass", async () => {
  const notAttested = { account: ME, attested: () => false, geo: async () => ({ blocked: false }), enforced: true };
  const blockedCountry = { account: ME, attested: () => true, geo: async () => ({ blocked: true, reason: "country" as const }), enforced: true };
  const ok = { account: ME, attested: () => true, geo: async () => ({ blocked: false }), enforced: true };
  for (const step of ["deposit", "pay"] as PrivateStep[]) {
    assert.equal((await checkTxEligibility(gateCallsFor(step, CONTRACT, USDG), notAttested))?.reason, "attestation", step);
    assert.equal((await checkTxEligibility(gateCallsFor(step, CONTRACT, USDG), blockedCountry))?.reason, "country", step);
    assert.equal(await checkTxEligibility(gateCallsFor(step, CONTRACT, USDG), ok), null, step);
  }
  for (const step of ["withdraw", "collect"] as PrivateStep[]) assert.equal(await checkTxEligibility(gateCallsFor(step, CONTRACT, USDG), blockedCountry), null, `${step} is an exit`);
});

test("Fairblock's fees: the withdrawal share and the ETH needed for a private payday", () => {
  // Live values on 3 Dec 2026: 10 ppm of the amount, 0.00004 ETH per private payment.
  assert.equal(withdrawShareFee(1_000_000_000n, 10n), 10_000n, "1,000 USDG at 10 ppm is 0.01 USDG");
  assert.equal(withdrawShareFee(1_000_000n, 10n), 10n);
  assert.equal(withdrawShareFee(0n, 10n), 0n);
  assert.equal(transferFeesFor(3, 40_000_000_000_000n), 120_000_000_000_000n);
  assert.equal(transferFeesFor(0, 40_000_000_000_000n), 0n);
  assert.equal(transferFeesFor(-1, 1n), 0n);
});

test("wide approvals to Fairblock are refused; the exact one in progress, a lowering to 0 and other spenders pass", async () => {
  const { encodeFunctionData, erc20Abi, maxUint256 } = await import("viem");
  const approve = (spender: string, amount: bigint) => ({ data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender as `0x${string}`, amount] }) });
  const OTHER = "0x000000000000000000000000000000000000dEaD";
  assert.match(fairblockApprovalProblem(approve(CONTRACT, maxUint256), CONTRACT, undefined) ?? "", /stopped an approval/, "the SDK's unlimited approval");
  assert.match(fairblockApprovalProblem(approve(CONTRACT, maxUint256), CONTRACT, 5_000_000n) ?? "", /stopped an approval/, "unlimited while an exact one is in progress");
  assert.match(fairblockApprovalProblem(approve(CONTRACT, 5_000_001n), CONTRACT, 5_000_000n) ?? "", /stopped an approval/, "one unit more");
  assert.equal(fairblockApprovalProblem(approve(CONTRACT, 5_000_000n), CONTRACT, 5_000_000n), undefined, "SaveEZ's exact approval");
  assert.equal(fairblockApprovalProblem(approve(CONTRACT.toLowerCase(), 0n), CONTRACT, undefined), undefined, "lowering to 0");
  assert.equal(fairblockApprovalProblem(approve(OTHER, maxUint256), CONTRACT, undefined), undefined, "not Fairblock: not this guard's business");
  assert.equal(fairblockApprovalProblem({ data: toFunctionSelector(FAIRBLOCK_SIGNATURES.deposit) }, CONTRACT, undefined), undefined, "not an approval");
  assert.equal(fairblockApprovalProblem({}, CONTRACT, undefined), undefined);
});

test("the signer's guard stops a refused send before the wallet is asked", async () => {
  const ethers = await import("ethers");
  const { chainCheckedSigner } = await import("./walletChain.ts");
  const { encodeFunctionData, erc20Abi, maxUint256 } = await import("viem");
  const sent: unknown[] = [];
  const wallet = {
    async request({ method }: { method: string }) {
      if (method === "eth_chainId") return "0x1237";
      if (method === "eth_accounts" || method === "eth_requestAccounts") return [ME];
      if (method === "eth_sendTransaction") return (sent.push(method), "0x" + "ab".repeat(32));
      throw new Error(method);
    },
  };
  const s = chainCheckedSigner(ethers, wallet, ME, 4663);
  let asked = false;
  s.onAsking = () => (asked = true);
  s.guard = (tx) => {
    const p = fairblockApprovalProblem(tx, CONTRACT, undefined);
    if (p) throw new Error(p);
  };
  const data = encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [CONTRACT, maxUint256] });
  await assert.rejects(s.sendUncheckedTransaction({ to: USDG, data, gasLimit: 60000n }), /stopped an approval/);
  assert.equal(sent.length, 0);
  assert.equal(asked, false, "never recorded as asked");
});

test("the Fairblock signatures SaveEZ gates and filters on are the SDK's own", async () => {
  // Some of these constants are exported by the SDK but missing from its type definitions.
  const sdk = (await import("@fairblock/stabletrust")) as unknown as Record<string, string>;
  assert.equal(FAIRBLOCK_SIGNATURES.deposit, sdk.DEPOSIT_SIGNATURE);
  assert.equal(FAIRBLOCK_SIGNATURES.transfer, sdk.TRANSFER_CONFIDENTIAL_SIGNATURE);
  assert.equal(FAIRBLOCK_SIGNATURES.withdraw, sdk.WITHDRAW_CONFIDENTIAL_SIGNATURE);
  assert.equal(FAIRBLOCK_SIGNATURES.createAccount, sdk.CREATE_CONFIDENTIAL_ACCOUNT_SIGNATURE);
  assert.equal(FAIRBLOCK_SIGNATURES.applyPending, sdk.APPLY_PENDING_SIGNATURE);
});
