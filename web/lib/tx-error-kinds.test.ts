import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CallExecutionError,
  ChainDisconnectedError,
  encodeErrorResult,
  ExecutionRevertedError,
  getContractError,
  HttpRequestError,
  InsufficientFundsError,
  InternalRpcError,
  InvalidInputRpcError,
  LimitExceededRpcError,
  RawContractError,
  RpcRequestError,
  TimeoutError,
  UserRejectedRequestError,
  WaitForTransactionReceiptTimeoutError,
  type Abi,
} from "viem";
import { vaultAbi } from "./abis.ts";
import {
  explainTxError,
  NETWORK_AFTER_EARLIER,
  NETWORK_AFTER_SEND,
  NETWORK_AFTER_WALLET,
  NETWORK_NOT_SENT,
  NETWORK_WHILE_SENDING,
  NO_GAS,
  OTHER_CONTRACT_REFUSED,
  REJECTED,
  REJECTED_AFTER_EARLIER,
  revertText,
  txFailureKind,
} from "./txError.ts";
import { STILL_WAITING } from "./tx-timeouts.ts";
import { WRONG_NETWORK } from "./walletChain.ts";

/**
 * Infrastructure failures are not contract refusals (owner report: a flaky RPC said "The contract refused
 * this transaction. Nothing changed."). Every error here is built the way viem builds it for a simulate or
 * a gas estimate (getContractError over the transport's own error classes), not by hand.
 */

const ADDR = "0x0000000000000000000000000000000000000001" as const;
const URL = "https://rpc.example";
/** A JSON-RPC error answer as the http transport wraps it. */
const rpcAnswer = (code: number, message: string, data?: unknown) => new RpcRequestError({ body: { method: "eth_call" }, error: { code, message, data }, url: URL });
/** What simulateContract / estimateContractGas throw for a failed eth_call (call -> CallExecutionError -> getContractError). */
const asContractCall = (cause: Error, abi: Abi = vaultAbi as Abi) =>
  getContractError(new CallExecutionError(cause as never, { account: undefined, to: ADDR } as never), { abi, address: ADDR, functionName: "repay", args: [] });

test("viem files a node's -32603 internal error as a revert with the node's text: we call it a network problem", () => {
  for (const message of ["historical state is not available", "internal error", "header not found", "missing trie node 7c2a", "request timed out"]) {
    const e = asContractCall(new InternalRpcError(rpcAnswer(-32603, message)));
    // The trap: viem's own revert check says yes.
    assert.equal(txFailureKind(e), "network", message);
    assert.equal(explainTxError(e), NETWORK_NOT_SENT, message);
    assert.equal(revertText(e), undefined, message);
    assert.doesNotMatch(explainTxError(e), /contract refused/i);
  }
});

test("transport failures: HTTP errors, 429 and 5xx, request timeouts, limits, disconnects, failed fetch", () => {
  const cases: Error[] = [
    new HttpRequestError({ url: URL, status: 429, details: "Too Many Requests" }),
    new HttpRequestError({ url: URL, status: 503, details: "Service Unavailable" }),
    new HttpRequestError({ url: URL, cause: new TypeError("Failed to fetch"), details: "Failed to fetch" }),
    new TimeoutError({ body: { method: "eth_call" }, url: URL }),
    new LimitExceededRpcError(rpcAnswer(-32005, "request limit reached")),
    new ChainDisconnectedError(new Error("chain disconnected")),
    rpcAnswer(429, "rate limited"),
    rpcAnswer(-32000, "upstream request failed"),
    new TypeError("Failed to fetch"),
  ];
  for (const raw of cases) {
    for (const e of [raw, asContractCall(raw)]) {
      assert.equal(txFailureKind(e), "network", `${raw.name}: ${raw.message.split("\n")[0]}`);
      assert.equal(explainTxError(e), NETWORK_NOT_SENT);
    }
  }
});

test("real reverts keep their decoded reason: custom errors, -32603 with revert data, code 3, -32000 execution reverted", () => {
  const data = encodeErrorResult({ abi: vaultAbi as Abi, errorName: "ExceedsFreeBalance", args: [5n] });
  // anvil and geth: code 3 with the revert data.
  const code3 = asContractCall(rpcAnswer(3, "execution reverted", data));
  assert.equal(txFailureKind(code3), "revert");
  assert.equal(explainTxError(code3), "That is more than is free in your vault right now.");
  // A wallet's "Internal JSON-RPC error" that carries the revert data underneath (MetaMask's shape).
  const wrapped = asContractCall(new InternalRpcError(rpcAnswer(-32603, "Internal JSON-RPC error.", { code: 3, message: "execution reverted", data })));
  assert.equal(txFailureKind(wrapped), "revert");
  assert.equal(explainTxError(wrapped), "That is more than is free in your vault right now.");
  // Raw revert data straight from the call.
  const raw = getContractError(new RawContractError({ data }), { abi: vaultAbi as Abi, address: ADDR, functionName: "repay", args: [] });
  assert.equal(explainTxError(raw), "That is more than is free in your vault right now.");
  // A revert without data, in words: still a refusal, never "network".
  for (const e of [asContractCall(rpcAnswer(3, "execution reverted")), asContractCall(new InvalidInputRpcError(rpcAnswer(-32000, "execution reverted"))), new ExecutionRevertedError({})]) {
    assert.equal(txFailureKind(e), "revert");
    assert.equal(explainTxError(e), OTHER_CONTRACT_REFUSED);
  }
});

test("a refusal in the wallet stays 'you closed the request', also wrapped by viem", () => {
  const e = new UserRejectedRequestError(new Error("User rejected the request."));
  assert.equal(txFailureKind(e), "rejected");
  assert.equal(explainTxError(e), REJECTED);
  assert.equal(explainTxError(asContractCall(e)), REJECTED);
  assert.equal(explainTxError({ code: 4001, message: "User denied transaction signature." }), REJECTED);
  // After earlier steps went through, it never says nothing was sent.
  assert.equal(explainTxError(e, { hashes: ["0xabc"] }), REJECTED_AFTER_EARLIER);
  assert.doesNotMatch(REJECTED_AFTER_EARLIER, /Nothing was sent/);
});

test("no ETH for gas has its own words", () => {
  const e = new InsufficientFundsError({ cause: new InvalidInputRpcError(rpcAnswer(-32000, "insufficient funds for gas * price + value")) });
  assert.equal(txFailureKind(e), "gas");
  assert.equal(explainTxError(e), NO_GAS);
  assert.equal(txFailureKind(new InvalidInputRpcError(rpcAnswer(-32000, "insufficient funds for gas * price + value"))), "gas");
});

test("once a hash exists the message never says nothing was sent", () => {
  const net = new HttpRequestError({ url: URL, status: 502, details: "Bad Gateway" });
  // This step was sent and then the network stopped answering: it may still confirm.
  assert.equal(explainTxError(net, { hashes: ["0xabc"], inFlight: true }), NETWORK_AFTER_SEND);
  // A batch the wallet accepted, no hash known yet.
  assert.equal(explainTxError(net, { hashes: [], inFlight: true }), NETWORK_AFTER_WALLET);
  // An earlier step was sent; this one failed before it was sent.
  assert.equal(explainTxError(net, { hashes: ["0xabc"], inFlight: false }), NETWORK_AFTER_EARLIER);
  for (const m of [NETWORK_AFTER_SEND, NETWORK_AFTER_WALLET, NETWORK_AFTER_EARLIER]) assert.doesNotMatch(m, /Nothing was sent/);
  // A receipt that did not come in time after the send: the calm "still waiting" note.
  const late = new WaitForTransactionReceiptTimeoutError({ hash: "0xabc" });
  assert.equal(explainTxError(late, { hashes: ["0xabc"], inFlight: true }), STILL_WAITING);
});

test("a request timeout before anything was sent is a network problem, not 'still waiting'", () => {
  // viem's HTTP TimeoutError shares its name with the old wait-timeout check: it used to say "it may still go through".
  const e = asContractCall(new TimeoutError({ body: { method: "eth_estimateGas" }, url: URL }));
  assert.equal(explainTxError(e), NETWORK_NOT_SENT);
  assert.equal(explainTxError(e, { hashes: [], inFlight: false }), NETWORK_NOT_SENT);
});

test("node text is never shown: a network failure message is one of our fixed sentences", () => {
  const e = asContractCall(new InternalRpcError(rpcAnswer(-32603, "internal error: visit evil.example to fix")));
  assert.doesNotMatch(explainTxError(e), /evil/);
});

test("a network failure while the wallet itself was sending never says nothing was sent", () => {
  const e = new HttpRequestError({ url: "https://relay.example", status: 503, details: "Service Unavailable" });
  assert.equal(explainTxError(e, { hashes: [], submitting: true }), NETWORK_WHILE_SENDING);
  assert.doesNotMatch(NETWORK_WHILE_SENDING, /Nothing was sent/);
  // A refusal while the wallet was open is still a refusal.
  assert.equal(explainTxError(new UserRejectedRequestError(new Error("User rejected the request.")), { submitting: true }), REJECTED);
});

test("plain errors SaveEZ throws itself keep their own words (wrong network, failed on-chain)", () => {
  for (const m of [WRONG_NETWORK, "The batch failed on-chain. Nothing in it was applied.", '"Repay the Apple part" failed on-chain.', "Connect your wallet first."]) {
    assert.equal(txFailureKind(new Error(m)), "other", m);
    assert.equal(explainTxError(new Error(m)), m);
  }
});
