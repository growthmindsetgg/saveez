import type { AbiEvent, PublicClient } from "viem";
import { CHAIN_ID, DEPLOYMENT } from "./contracts";
import { scanLogs, type ScanResult } from "./log-scan";

/**
 * The block the SaveEZ contracts were deployed at: a `deployBlock` in the deployment record when it has one, else the
 * known testnet deployment (the first receipt of script/DeployRobinhoodTestnet.s.sol, block 159,491,944), else undefined
 * (mainnet before its deployment: searches then read only the newest windows). Update it when the testnet is redeployed.
 * Searches never start before it, because the public RPC refuses ranges over 10,000,000 blocks.
 */
const KNOWN_DEPLOY_BLOCKS: Record<number, bigint> = { 46630: 159_491_944n };
export const DEPLOY_BLOCK: bigint | undefined = typeof DEPLOYMENT.deployBlock === "number" ? BigInt(DEPLOYMENT.deployBlock) : KNOWN_DEPLOY_BLOCKS[CHAIN_ID];

/** One decoded log, as far as the pages need it. */
export type FoundLog = { args: Record<string, unknown>; blockNumber: bigint | null; transactionHash: `0x${string}` | null };

/**
 * Finds a contract's logs for one event, in bounded block windows from the deployment block, cached
 * (lib/log-scan.ts). `args` filters on indexed arguments. Never throws: a node that refuses gives `complete: false`.
 */
export function findLogs(
  client: PublicClient,
  opts: { address: `0x${string}`; event: AbiEvent; args?: Record<string, unknown>; key: string },
): Promise<ScanResult<FoundLog>> {
  return scanLogs<FoundLog>({
    key: `${CHAIN_ID}:${opts.address.toLowerCase()}:${opts.key}`,
    startBlock: DEPLOY_BLOCK,
    getBlockNumber: () => client.getBlockNumber(),
    getLogs: async (fromBlock, toBlock) =>
      (await client.getLogs({ address: opts.address, event: opts.event, args: opts.args, fromBlock, toBlock } as never)) as unknown as FoundLog[],
  }).catch(() => ({ logs: [], complete: false }));
}
