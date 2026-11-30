import * as network from "../../network.ts";
import { appCanBuild } from "./onchain.ts";

/**
 * Whether "buy at best price" is switched on for this deployment: the build-time flag
 * MARKETS_BUY_ENABLED (NEXT_PUBLIC_MARKETS_BUY=1, lib/network.ts) AND the app runs on Robinhood Chain
 * with USDG as its cash token (appCanBuild). Read defensively: a missing flag means off.
 * TODO(network.ts): import MARKETS_BUY_ENABLED directly once that file's exports are settled.
 */
export function buyEnabled(): boolean {
  return (network as unknown as Record<string, unknown>).MARKETS_BUY_ENABLED === true && appCanBuild();
}
