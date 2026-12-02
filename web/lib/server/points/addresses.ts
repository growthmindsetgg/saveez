import { ADDR, DEPLOYMENT, IS_DEPLOYED, ZERO } from "../../contracts.ts";
import type { SourceAddresses } from "../../points/events.ts";

/**
 * The SaveEZ contract addresses the points job reads, from the deployment record of this network
 * (lib/contracts.ts, never hard-coded), and the addresses that must never score: SaveEZ's own contracts,
 * the keeper and the fee recipient (docs/POINTS-PROGRAM.md 2.3, rule 6).
 */

export type PointsContracts = {
  addresses: SourceAddresses;
  factory: string;
  excluded: Set<string>;
};

const isAddr = (v: unknown): v is string => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v) && !/^0x0{40}$/.test(v);

/** Null before SaveEZ is deployed on this network. */
export function pointsContracts(): PointsContracts | null {
  if (!IS_DEPLOYED) return null;
  const lc = (a: string) => a.toLowerCase();
  const addresses: SourceAddresses = {
    router: lc(ADDR.router),
    // A contract that is not deployed gets the zero address, which no log has, so nothing matches.
    sellRouter: lc(ADDR.sellRouter),
    payroll: lc(ADDR.payroll),
    giftBox: lc(isAddr(DEPLOYMENT.giftBox) ? DEPLOYMENT.giftBox : ZERO),
  };
  const excluded = new Set<string>();
  const add = (v: unknown) => {
    if (isAddr(v)) excluded.add(lc(v));
  };
  for (const a of [addresses.router, addresses.sellRouter, addresses.payroll, addresses.giftBox, ADDR.factory, ADDR.swap, ADDR.priceGuard, ADDR.cash]) add(a);
  for (const k of ["keeper", "feeRecipient", "vaultImplementation", "swapAdapter", "sellAdapter", "yieldAdapter", "priceAdapter", "morpho", "yieldVault"]) add(DEPLOYMENT[k]);
  return { addresses, factory: lc(ADDR.factory), excluded };
}
