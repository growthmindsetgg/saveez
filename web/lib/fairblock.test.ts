import { test } from "node:test";
import assert from "node:assert/strict";
import { FAIRBLOCK_BY_CHAIN, FAIRBLOCK_CONNECT, fairblockFor } from "./fairblock.ts";
import { NETWORKS } from "./network-config.ts";

const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";

test("private payroll runs on Robinhood Chain mainnet with Fairblock's contract and USDG", () => {
  const d = fairblockFor(NETWORKS.robinhood.chainId, USDG);
  assert.ok(d);
  assert.equal(d.contract, "0xe76F1D7501ee4617fa2Cdf166680810EDC7bF4E0");
  assert.equal(d.token.toLowerCase(), USDG.toLowerCase());
  // Case of the cash token address does not matter.
  assert.ok(fairblockFor(4663, USDG.toLowerCase()));
});

test("private payroll is off where Fairblock has no contract or another cash token is used", () => {
  assert.equal(fairblockFor(NETWORKS["robinhood-testnet"].chainId), undefined);
  assert.equal(fairblockFor(46630, USDG), undefined);
  // SaveEZ's test USDG is not the token Fairblock accepts on mainnet.
  assert.equal(fairblockFor(4663, "0x2807f28576cD6089c5359b8E9CB100bDbA311934"), undefined);
  assert.equal(fairblockFor(1), undefined);
});

test("every Fairblock address is a checksummed-length address and the hosts are https only", () => {
  for (const d of Object.values(FAIRBLOCK_BY_CHAIN)) {
    assert.match(d.contract, /^0x[0-9a-fA-F]{40}$/);
    assert.match(d.token, /^0x[0-9a-fA-F]{40}$/);
  }
  for (const h of FAIRBLOCK_CONNECT) assert.match(h, /^https:\/\/[a-z0-9.-]+\.fairblock\.network$/);
});
