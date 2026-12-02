import { DEPLOYMENT_RECORD } from "./deployment.ts";
import { IS_TESTNET, TESTNET_FAUCET } from "./network.ts";

/**
 * TESTNET ONLY: the public faucet of SaveEZ Test USDG (tUSDG), the cash token of the Robinhood Chain
 * testnet deployment. Contract: TestnetUSDG in src/mocks/TestnetMocks.sol, deployed by
 * script/DeployRobinhoodTestnet.s.sol (steps: docs/TESTNET.md).
 *
 * - `faucet()` sends FAUCET_AMOUNT (1,000 tUSDG, 6 decimals) to the caller and returns the amount.
 * - Once per address per FAUCET_COOLDOWN (1 day): sooner reverts with `FaucetCooldown(uint256 nextAt)`.
 * - `nextFaucetAt(address)` is when that address can claim again (0 = now).
 * - `faucetTo(address)` (someone else pays the gas) exists too; the app does not use it.
 *
 * The deployment record (lib/deployments/robinhood-testnet.json) names the faucet contract (`faucet`,
 * the tUSDG address), the amount (`faucetAmount`), the cooldown (`faucetCooldown`), the function
 * (`faucetFunction`, "faucet()") and Robinhood's test ETH faucet (`ethFaucetUrl`).
 * The "faucet()" row in lib/tx-eligibility.ts classifies the call as neutral.
 */
export const testUsdgFaucetAbi = [
  { type: "function", name: "faucet", inputs: [], outputs: [{ name: "", type: "uint256" }], stateMutability: "nonpayable" },
  { type: "function", name: "nextFaucetAt", inputs: [{ name: "account", type: "address" }], outputs: [{ name: "", type: "uint256" }], stateMutability: "view" },
  { type: "error", name: "FaucetCooldown", inputs: [{ name: "nextAt", type: "uint256" }] },
  { type: "error", name: "ZeroAddress", inputs: [] },
] as const;

const ZERO = "0x0000000000000000000000000000000000000000" as const;
const d = DEPLOYMENT_RECORD;
const isAddr = (v: unknown): v is `0x${string}` => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v) && !/^0x0{40}$/.test(v);
const num = (v: unknown, fallback: bigint) => {
  try {
    return typeof v === "number" || (typeof v === "string" && /^\d+$/.test(v)) ? BigInt(v) : fallback;
  } catch {
    return fallback;
  }
};

/** The faucet as the testnet deployment record describes it. ZERO address on mainnet and before the testnet deployment. */
export const FAUCET = {
  /** The tUSDG contract (its own faucet). */
  address: IS_TESTNET ? (isAddr(d.faucet) ? d.faucet : isAddr(d.usdg) ? d.usdg : ZERO) : ZERO,
  /** tUSDG units per claim (6 decimals): 1,000 tUSDG. */
  amount: num(d.faucetAmount, 1_000_000_000n),
  /** Seconds between two claims of one address: 1 day. */
  cooldownSeconds: Number(num(d.faucetCooldown, 86_400n)),
  /** Robinhood's test ETH faucet: the record's value when it is an https URL, else the official one. */
  ethFaucetUrl: typeof d.ethFaucetUrl === "string" && /^https:\/\/[^\s"'<>]+$/.test(d.ethFaucetUrl) ? d.ethFaucetUrl : TESTNET_FAUCET,
} as const;
