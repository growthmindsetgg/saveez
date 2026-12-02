import { test } from "node:test";
import assert from "node:assert/strict";
import { ASSETS, TESTNET_TICKERS, testTicker } from "./contracts.ts";

/**
 * Red audit B-03: the owner saw "mAAPL" (the old Base Sepolia mock naming) on the Borrow card. Current
 * code names test tokens "t" + ticker. Guard it: no UI symbol may use the old "m" prefix.
 */
test("B-03: testnet symbols are t + the real ticker, never the old m prefix", () => {
  for (const real of TESTNET_TICKERS) {
    const sym = testTicker(real);
    assert.match(sym, /^t[A-Z]+$/);
    assert.doesNotMatch(sym, /^m[A-Z]/);
  }
});

test("B-03: no asset in this build is shown with the old mock prefix", () => {
  for (const a of ASSETS) assert.doesNotMatch(a.symbol, /^m[A-Z]/, a.symbol);
});

test("B-03: on a testnet build, every UI symbol is t + ticker and none uses the old m prefix", async () => {
  // The suite runs as mainnet (lib/test-env.ts), so the testnet assets are loaded in a fresh process.
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { fileURLToPath } = await import("node:url");
  const script = `const c = await import("./lib/contracts.ts"); console.log(JSON.stringify(c.ASSETS.map((a) => a.symbol)));`;
  const env: NodeJS.ProcessEnv = { ...process.env, NEXT_PUBLIC_NETWORK: "robinhood-testnet", NEXT_PUBLIC_RPC_URL: "", NODE_ENV: "test", NODE_TEST_CONTEXT: "child" };
  const args = ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--disable-warning=ExperimentalWarning", "--import", "./lib/test-env.ts", "--input-type=module", "-e", script];
  const { stdout } = await promisify(execFile)(process.execPath, args, { cwd: fileURLToPath(new URL("..", import.meta.url)), env, timeout: 120_000 });
  const symbols = JSON.parse(stdout.trim().split("\n").at(-1)!) as string[];
  assert.ok(symbols.length > 0);
  for (const s of symbols) {
    assert.match(s, /^t[A-Z]+$/, s);
    assert.doesNotMatch(s, /^m[A-Z]/, s);
  }
});
