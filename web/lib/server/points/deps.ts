import { configured } from "../backend.ts";
import { epochZero } from "../../points/epoch.ts";
import { CHAIN_ID, IS_TESTNET, NETWORK, NETWORK_NAME } from "../../network.ts";
import type { ApiDeps } from "./api.ts";
import { supabasePointsReader } from "./read.ts";

/** What the points endpoints need from the environment: the network, epoch 0, the clock and (when the account database is connected) the reader. */
export function pointsDeps(nowMs: number = Date.now()): ApiDeps {
  const ok = configured();
  return {
    configured: ok,
    chainId: CHAIN_ID,
    network: { chainId: CHAIN_ID, name: NETWORK_NAME, testnet: IS_TESTNET },
    zero: epochZero(NETWORK, process.env),
    now: Math.floor(nowMs / 1000),
    reader: ok ? supabasePointsReader() : null,
  };
}

/** Public points answers are cached briefly at the edge: the data is public chain data and changes once a day. */
export const POINTS_CACHE = "public, max-age=15, s-maxage=60, stale-while-revalidate=300";
