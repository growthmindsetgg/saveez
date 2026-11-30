import robinhoodTestDeployment from "./deployments/robinhood.test.json" with { type: "json" };

/**
 * Loaded before every unit test (see the "test" script in package.json, `--import ./lib/test-env.ts`).
 * Tests run against lib/deployments/robinhood.test.json: the real Robinhood Chain token, feed, pool
 * and market addresses, with deterministic placeholder addresses for the SaveEZ contracts, so code
 * paths that need "deployed" contracts can be tested before the real mainnet deployment exists.
 *
 * The record is handed over on globalThis instead of being imported by lib/contracts.ts, so it is
 * never part of an app bundle (audit D-W-10). contracts.ts only reads it under Node's test runner
 * (NODE_TEST_CONTEXT) with SAVEEZ_TEST_DEPLOYMENT=1 and outside production.
 */
process.env.SAVEEZ_TEST_DEPLOYMENT = "1";
(globalThis as { __SAVEEZ_TEST_DEPLOYMENT__?: unknown }).__SAVEEZ_TEST_DEPLOYMENT__ = robinhoodTestDeployment;
