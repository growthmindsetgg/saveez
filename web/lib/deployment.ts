import robinhoodDeployment from "./deployments/robinhood.json" with { type: "json" };
import robinhoodTestnetDeployment from "./deployments/robinhood-testnet.json" with { type: "json" };
import { NETWORKS, resolveNetworkKey, type NetworkKey } from "./network-config.ts";

/**
 * The deployment record of the network this build runs on (lib/network-config.ts):
 * - mainnet ("robinhood"): web/lib/deployments/robinhood.json (copied there by web/scripts/gen-abis.py).
 * - testnet ("robinhood-testnet", the default when NEXT_PUBLIC_NETWORK is unset):
 *   web/lib/deployments/robinhood-testnet.json. Until script/DeployRobinhoodTestnet.s.sol has run it is
 *   a placeholder with the script's key shape (every mainnet key, plus "testnet": true, chain id 46630,
 *   the faucet keys and per-asset RealTicker / Name / StartPrice) and every SaveEZ address "" (so
 *   IS_DEPLOYED is false). To switch to the real testnet deployment, replace the whole file with
 *   deployments/robinhood-testnet.json from the deploy script (gen-abis.py only copies the mainnet
 *   record; docs/TESTNET.md). Asset keys use the test tickers ("tAAPL", "tAAPLFeed", ...); plain ones
 *   ("AAPL", ...) are read too.
 *
 * Kept apart from lib/network.ts and lib/contracts.ts so both can read it without importing each other.
 */

export type DeploymentRecord = Record<string, string | number | boolean | string[] | undefined>;

const KEY: NetworkKey = resolveNetworkKey(process.env.NEXT_PUBLIC_NETWORK);

/**
 * Unit tests only: records with placeholder SaveEZ contract addresses so "deployed" paths are testable.
 * The test records (lib/deployments/robinhood.test.json and robinhood-testnet.test.json) are NOT
 * imported here, so no app bundle can contain them (audit D-W-10): lib/test-env.ts, which only Node's
 * test runner loads (`--import`), puts them on globalThis. Used only when all of these hold: no browser
 * (`window` undefined), Node's test runner is running (NODE_TEST_CONTEXT, set by `node --test`),
 * SAVEEZ_TEST_DEPLOYMENT=1, and NODE_ENV is not "production". `next dev`, `next build` and
 * `next start` never meet them.
 */
function testDeployment(key: NetworkKey): DeploymentRecord | undefined {
  if (typeof window !== "undefined" || typeof process === "undefined") return undefined;
  const env = process.env;
  if (!env?.NODE_TEST_CONTEXT || env.SAVEEZ_TEST_DEPLOYMENT !== "1" || env.NODE_ENV === "production") return undefined;
  const g = globalThis as { __SAVEEZ_TEST_DEPLOYMENT__?: unknown; __SAVEEZ_TEST_DEPLOYMENT_TESTNET__?: unknown };
  const rec = key === "robinhood-testnet" ? g.__SAVEEZ_TEST_DEPLOYMENT_TESTNET__ : g.__SAVEEZ_TEST_DEPLOYMENT__;
  return rec && typeof rec === "object" ? (rec as DeploymentRecord) : undefined;
}

/**
 * True when a record belongs to this network: the same chain id, and "testnet": true exactly when the
 * network is the testnet. A mainnet record pasted into the testnet file (or the reverse) fails here.
 */
export function recordMatches(rec: DeploymentRecord, key: NetworkKey): boolean {
  return Number(rec.chainId) === NETWORKS[key].chainId && (rec.testnet === true) === NETWORKS[key].testnet;
}

const loaded: DeploymentRecord =
  testDeployment(KEY) ?? ((KEY === "robinhood-testnet" ? robinhoodTestnetDeployment : robinhoodDeployment) as unknown as DeploymentRecord);

/** True when the loaded record belongs to the selected network (see recordMatches). */
export const DEPLOYMENT_MATCHES_NETWORK = recordMatches(loaded, KEY);

/**
 * The record for this network. A record for another network is never used (fail closed): the site
 * then behaves as "not deployed" with no assets, instead of sending to addresses of another chain.
 */
export const DEPLOYMENT_RECORD: DeploymentRecord = DEPLOYMENT_MATCHES_NETWORK ? loaded : { chainId: NETWORKS[KEY].chainId, assetSymbols: [] };
