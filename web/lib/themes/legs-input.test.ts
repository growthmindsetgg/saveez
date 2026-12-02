import { test } from "node:test";
import assert from "node:assert/strict";
import { splitAmount } from "./legs.ts";
import type { Plan } from "./basket.ts";

/** A page calls splitAmount while it renders: no input may make it throw (audit I-01). */

const plan = { holdings: [{ ticker: "AAPL", bps: 6_000 }, { ticker: "NVDA", bps: 4_000 }] } as unknown as Plan;

test("a negative or zero amount splits into nothing and never throws", () => {
  assert.deepEqual(splitAmount(plan, -5_000_000n), { buys: [], cash: 0n });
  assert.deepEqual(splitAmount(plan, 0n), { buys: [], cash: 0n });
});

test("a normal amount still splits by weight", () => {
  const r = splitAmount(plan, 100_000_000n);
  assert.deepEqual(r.buys, [
    { ticker: "AAPL", usdc: 60_000_000n },
    { ticker: "NVDA", usdc: 40_000_000n },
  ]);
  assert.equal(r.cash, 0n);
});
