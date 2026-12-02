"use client";

import { useAccount } from "wagmi";
import { walletLooksConnected } from "./wallet-connectors";

/**
 * wagmi's useAccount, with one change: a wallet stays "connected" while another connect request is
 * open (red audit R2-A01). wagmi reports `isConnected: false` for the whole `connecting` status, even
 * while the current wallet is still connected, so "Switch wallet" made the shell flip to "Not connected"
 * and unmounted the picker (with its "Waiting" and "Stop waiting"). Here a wallet counts as connected
 * whenever there is an address and the status is not `disconnected`.
 */
export function useWallet() {
  const account = useAccount();
  return { ...account, isConnected: walletLooksConnected(account.address, account.status) };
}
