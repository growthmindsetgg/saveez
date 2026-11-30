/**
 * The issuer's pause switches on real Robinhood stock tokens (audit D-W-02, checked on chain): each
 * token's own `tokenPaused()` and the shared registry's global `paused()`. The mock ABI's
 * `transfersPaused()` reverts on real tokens, so it is never read here.
 */
export const TOKEN_PAUSE_ABI = [{ type: "function", name: "tokenPaused", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] }] as const;
export const REGISTRY_PAUSE_ABI = [{ type: "function", name: "paused", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] }] as const;

/**
 * Paused when the token or the registry says so; not paused only when every read worked and said no;
 * otherwise undefined (unknown, shown as "checking"). `registryKnown` false: there is no registry to read.
 */
export function pauseState(tokenPaused: boolean | undefined, registryPaused: boolean | undefined, registryKnown = true): boolean | undefined {
  if (tokenPaused === true || registryPaused === true) return true;
  if (tokenPaused === false && (!registryKnown || registryPaused === false)) return false;
  return undefined;
}
