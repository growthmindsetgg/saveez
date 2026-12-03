import robinhoodTestDeployment from "./deployments/robinhood.test.json" with { type: "json" };
import robinhoodTestnetTestDeployment from "./deployments/robinhood-testnet.test.json" with { type: "json" };

/**
 * Loaded before every unit test (see the "test" script in package.json, `--import ./lib/test-env.ts`).
 *
 * Network: the suite runs as Robinhood Chain MAINNET unless NEXT_PUBLIC_NETWORK is already set. A
 * plain build now defaults to testnet (lib/network-config.ts), but most tests check mainnet facts
 * (the 21 real assets, USDG, the jurisdiction gate), and network values are module-level constants
 * that a test file cannot change after its imports ran. Testnet is covered by lib/network-modes.test.ts,
 * which starts child processes with NEXT_PUBLIC_NETWORK unset and set to "robinhood-testnet" (the
 * child gets NEXT_PUBLIC_NETWORK="" for unset, which this file leaves alone), and by the pure helpers
 * in lib/network-config.ts. To run the whole suite as testnet:
 *   $env:NEXT_PUBLIC_NETWORK="robinhood-testnet"; npm test; $env:NEXT_PUBLIC_NETWORK=$null
 *
 * Deployments: tests run against lib/deployments/robinhood.test.json (mainnet: the real Robinhood
 * Chain token, feed, pool and market addresses with deterministic placeholder addresses for the
 * SaveEZ contracts) or lib/deployments/robinhood-testnet.test.json (testnet: placeholders for every
 * address), so code paths that need "deployed" contracts can be tested before a deployment exists.
 *
 * The records are handed over on globalThis instead of being imported by lib/deployment.ts, so they
 * are never part of an app bundle (audit D-W-10). lib/deployment.ts only reads them under Node's test
 * runner (NODE_TEST_CONTEXT) with SAVEEZ_TEST_DEPLOYMENT=1 and outside production.
 */
if (process.env.NEXT_PUBLIC_NETWORK === undefined) process.env.NEXT_PUBLIC_NETWORK = "robinhood";
process.env.SAVEEZ_TEST_DEPLOYMENT = "1";
const g = globalThis as { __SAVEEZ_TEST_DEPLOYMENT__?: unknown; __SAVEEZ_TEST_DEPLOYMENT_TESTNET__?: unknown };
g.__SAVEEZ_TEST_DEPLOYMENT__ = robinhoodTestDeployment;
g.__SAVEEZ_TEST_DEPLOYMENT_TESTNET__ = robinhoodTestnetTestDeployment;
