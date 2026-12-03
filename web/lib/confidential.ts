"use client";

/**
 * Private pay through Fairblock Stabletrust confidential transfers.
 * https://docs.fairblock.network/ct/get-started/architecture
 *
 * ON ONLY ON A ROBINHOOD CHAIN MAINNET BUILD. Fairblock is live on Robinhood Chain mainnet (4663; found in
 * Fairblock's own app, not yet in their docs), and not on the testnet, so lib/private-pay.ts sets
 * `PRIVATE_PAY_AVAILABLE` from the chain: true on mainnet, false on testnet and on a local fork. The
 * contract address is pinned in lib/fairblock-config.ts and given to the SDK explicitly (its chain
 * table has no 4663 entry). No environment variable can turn it on.
 *
 * How it works: USDG goes into Fairblock's contract; balances and amounts are then encrypted, and only
 * the owner can decrypt them in their own browser with keys made from one wallet signature. Addresses
 * stay visible. Fairblock's network (FairyRing) processes each step, which can take a few minutes.
 *
 * This runs beside SaveEZ's Payroll contract, not inside it: the keys live in each person's browser,
 * so a contract cannot send private payments by itself. SaveEZ holds nothing here and charges nothing
 * (private payroll is free, owner decision 3 Dec 2026). Fairblock charges its own fees in ETH.
 *
 * Jurisdiction: these transactions do not go through useTx, so deposit and pay run the same gate
 * (lib/useTxEligibility.ts, rule in lib/private-pay.ts GATED_STEPS) before the wallet is asked.
 * Withdraw and collect are exits and are never gated.
 *
 * Ported from Stackday (github.com/Cloakie47/stackday, web/lib/confidential.ts) without its payroll fee.
 */
import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useWalletClient } from "wagmi";
import type { ConfidentialTransferClient as Client } from "@fairblock/stabletrust";
import { CASH, CHAIN_ID, DEFAULT_RPC_URL, EXPLORER_API } from "./network";
import { FAIRBLOCK, FAIRBLOCK_SIGNATURES, PRIVATE_PAY_AVAILABLE, fairblockApprovalProblem, gateCallsFor, type PrivateStep } from "./private-pay";
import { isCall, isWalletRejection } from "./payday";
import { useTxEligibility } from "./useTxEligibility";
import { signerForWallet, type CheckedSigner } from "./walletChain";

export { PRIVATE_PAY_AVAILABLE, FAIRBLOCK };

/**
 * Fairblock state lives on the real chain, so reads always go to its public RPC, even when
 * NEXT_PUBLIC_RPC_URL points at a paid RPC (private pay is off on a local fork anyway).
 */
const RPC = DEFAULT_RPC_URL;
/** The one token used with Fairblock: USDG (the pinned token equals CASH on mainnet, see private-pay.ts). */
const TOKEN = FAIRBLOCK?.token ?? CASH.address;

let clientPromise: Promise<Client> | undefined;
/** One shared client: it caches each wallet's keys, so people sign once per visit. */
function getClient(): Promise<Client> {
  if (!PRIVATE_PAY_AVAILABLE || !FAIRBLOCK) return Promise.reject(new Error("Private pay is not available on this network."));
  clientPromise ??= import("@fairblock/stabletrust").then((m) => new m.ConfidentialTransferClient(RPC, FAIRBLOCK!.contract, CHAIN_ID, { applicationName: "SaveEZ" }));
  return clientPromise;
}

/** Amounts move in whole cents: Fairblock keeps two decimals. */
export const CENT = 10_000n; // 0.01 of a 6-decimal cash token
export const isCents = (v: bigint) => v > 0n && v % CENT === 0n;

export type PrivateStatus = "off" | "confirming" | "processing" | "on";

/** A decrypted private balance. `pending` is incoming money not yet applied; `spendable` can be paid out now. */
export type PrivateBalance = { owner: string; total: bigint; pending: bigint; spendable: bigint; at: number };

/** Round down to whole cents, the smallest amount Fairblock moves. */
export const toCents = (v: bigint) => (v / CENT) * CENT;

/**
 * Has new private pay arrived that is not collected yet? Reads the encrypted incoming ("pending")
 * balance, which anyone can see exists but nobody can read: no signature, no amount. It is empty
 * once the person collects (a withdrawal applies it).
 */
export function usePrivatePayWaiting(address: string | undefined) {
  return useQuery({
    queryKey: ["private-waiting", address?.toLowerCase()],
    enabled: PRIVATE_PAY_AVAILABLE && !!address,
    refetchInterval: 60_000,
    queryFn: async () => {
      const c = await getClient();
      const info = await c.getAccountInfo(address!);
      if (!info.exists) return false;
      // The SDK exposes the contract; getPending returns the two encrypted parts, "0x" when empty.
      const [c1] = (await (c as unknown as { contract: { getPending: (a: string, t: string) => Promise<[string, string]> } }).contract.getPending(address!, TOKEN)) as [string, string];
      return !!c1 && c1 !== "0x";
    },
  });
}

/** A person's standing split for private paydays. Percentages only, never amounts. Kept on this device. */
export type PrivateSplit = { pct: number; symbols: string[]; weights?: Record<string, number>; rest: "keep" | "withdraw" };
const SPLIT_KEY = (a: string) => `saveez-private-split-${a.toLowerCase()}`;
export function loadPrivateSplit(address: string | undefined): PrivateSplit | undefined {
  if (!address) return undefined;
  try {
    const v = JSON.parse(window.localStorage.getItem(SPLIT_KEY(address)) ?? "null");
    if (!v || typeof v.pct !== "number") return undefined;
    // Earlier saves held one asset as `symbol`.
    const symbols: string[] = Array.isArray(v.symbols) ? v.symbols : typeof v.symbol === "string" ? [v.symbol] : [];
    return symbols.length ? { pct: v.pct, symbols, weights: v.weights, rest: v.rest === "withdraw" ? "withdraw" : "keep" } : undefined;
  } catch {
    return undefined;
  }
}
export function savePrivateSplit(address: string | undefined, split: PrivateSplit | undefined) {
  if (!address) return;
  try {
    if (split) window.localStorage.setItem(SPLIT_KEY(address), JSON.stringify(split));
    else window.localStorage.removeItem(SPLIT_KEY(address));
  } catch {
    /* private window: not remembered */
  }
}

/**
 * A record of private payments on this device, for the person's own books and for sharing with an
 * accountant or auditor. Amounts are only stored here, in this browser; nothing goes to SaveEZ.
 */
export type PrivateRecord = {
  at: number;
  kind: "paid" | "collected" | "invested";
  who?: string;
  name?: string;
  amount: string;
  tx?: string;
  /** Which payday a payment belongs to (its start time), so the log can group them. */
  payday?: number;
  /** True for a private (Fairblock) payment, false for a normal Payroll payment. */
  private?: boolean;
  /** "sent" when the wallet returned the hash, "confirmed" once mined, "failed" if it reverted. Missing on older records (all confirmed). */
  status?: "sent" | "confirmed" | "failed";
};
const RECORDS_KEY = (a: string) => `saveez-private-records-${a.toLowerCase()}`;
const RECORDS_EVENT = "saveez-private-records";
export function loadPrivateRecords(address: string | undefined): PrivateRecord[] {
  if (!address) return [];
  try {
    const v = JSON.parse(window.localStorage.getItem(RECORDS_KEY(address)) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
function writeRecords(address: string, all: PrivateRecord[]) {
  try {
    window.localStorage.setItem(RECORDS_KEY(address), JSON.stringify(all.slice(0, 500)));
    window.dispatchEvent(new Event(RECORDS_EVENT));
  } catch {
    /* private window: not recorded */
  }
}
export function addPrivateRecord(address: string | undefined, r: PrivateRecord) {
  if (!address) return;
  writeRecords(address, [r, ...loadPrivateRecords(address)]);
}
/** A payment the employer confirmed went through although the wallet returned no hash: kept in the history. */
export function recordPaidWithoutHash(address: string | undefined, p: { wallet: string; name?: string; amount: bigint; private: boolean; payday: number }) {
  addPrivateRecord(address, { at: Date.now(), kind: "paid", who: p.wallet, name: p.name, amount: fmt6(p.amount), payday: p.payday, private: p.private, status: "confirmed" });
}
/** A wallet speed-up replaced `oldTx` with `newTx`: the records follow the new hash. */
export function replaceRecordTx(address: string | undefined, oldTx: string, newTx: string) {
  if (!address) return;
  writeRecords(address, loadPrivateRecords(address).map((r) => (r.tx?.toLowerCase() === oldTx.toLowerCase() ? { ...r, tx: newTx } : r)));
}
/** Updates the status of every record of this transaction (one normal payday transaction pays several people). */
export function setRecordStatus(address: string | undefined, tx: string, status: NonNullable<PrivateRecord["status"]>) {
  if (!address) return;
  writeRecords(address, loadPrivateRecords(address).map((r) => (r.tx?.toLowerCase() === tx.toLowerCase() ? { ...r, status } : r)));
}
export function usePrivateRecords(address: string | undefined) {
  const [records, setRecords] = useState<PrivateRecord[]>([]);
  useEffect(() => {
    const read = () => setRecords(loadPrivateRecords(address));
    read();
    window.addEventListener(RECORDS_EVENT, read);
    return () => window.removeEventListener(RECORDS_EVENT, read);
  }, [address]);
  return records;
}
/** CSV of the records, for an accountant or auditor. */
export function recordsCsv(records: PrivateRecord[]) {
  const head = `date,payday,type,private,status,person,wallet,amount_${CASH.symbol.toLowerCase()},transaction`;
  const esc = (s: string | undefined) => `"${(s ?? "").replace(/"/g, '""')}"`;
  const rows = records.map((r) =>
    [
      new Date(r.at).toISOString(),
      r.payday ? new Date(r.payday).toISOString() : "",
      r.kind,
      r.private === undefined ? "" : r.private ? "yes" : "no",
      r.status ?? "confirmed",
      esc(r.name),
      r.who ?? "",
      r.amount,
      r.tx ?? "",
    ].join(","),
  );
  return [head, ...rows].join("\n");
}
export const fmt6 = (v: bigint) => (Number(v) / 1e6).toFixed(2);
const txHash = (r: unknown) => {
  const x = r as { hash?: string; transactionHash?: string } | undefined;
  return x?.hash ?? x?.transactionHash;
};

/**
 * Wait until Fairblock has finished the account's last step (each deposit, transfer or withdrawal is
 * processed by Fairblock's network and the account takes one step at a time). Steps can take a few minutes.
 */
export async function waitForFairblock(address: string, timeoutMs = 15 * 60_000) {
  const c = await getClient();
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const info = await c.getAccountInfo(address);
    if (info.exists && info.finalized && !info.pendingAction) return;
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error("Fairblock is taking longer than usual. Your money is safe; refresh in a few minutes.");
}

/** What a withdrawal of `amount` delivers to the wallet after Fairblock's fees (a share of the amount plus a fixed fee). */
export async function withdrawQuote(amount: bigint) {
  const c = await getClient();
  return c.getWithdrawalFeeQuote(TOKEN, amount);
}

/** Fairblock's own fees, read live from its contract. `feeToken` null means they are paid in ETH. */
export type FairblockFees = { feeToken: string | null; transferFee: bigint; withdrawFixedFee: bigint; withdrawPpm: bigint };

/** Fairblock's live fees (not SaveEZ's: SaveEZ charges nothing for private pay). */
export function useFairblockFees() {
  return useQuery({
    queryKey: ["fairblock-fees"],
    enabled: PRIVATE_PAY_AVAILABLE,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<FairblockFees> => {
      const c = await getClient();
      const [token, transferFee, withdrawFixedFee, withdrawPpm] = await Promise.all([
        c.getFeeToken(),
        c.getNonAnonymousTransferFee(),
        c.getNonAnonymousWithdrawFee(),
        c.getNonAnonymousWithdrawFeePpm(),
      ]);
      const zero = /^0x0{40}$/i.test(String(token));
      return { feeToken: zero ? null : String(token), transferFee: BigInt(transferFee), withdrawFixedFee: BigInt(withdrawFixedFee), withdrawPpm: BigInt(withdrawPpm) };
    },
  });
}

/** "0.00004 ETH" for a fee in wei (or token units when Fairblock ever switches its fee token). */
export function fmtFairblockFee(v: bigint, feeToken: string | null) {
  if (feeToken) return `${v.toString()} units of ${feeToken.slice(0, 6)}…`;
  const eth = Number(v) / 1e18;
  return `${eth.toLocaleString("en-US", { maximumSignificantDigits: 4 })} ETH`;
}

/**
 * Can each of these addresses receive private pay right now? true: ready; false: never turned on;
 * undefined: unknown (the read failed) or still being confirmed. Undefined must never be treated as
 * "pay them normally": Pay all blocks instead (lib/payday.ts decideMode).
 */
export async function readyToReceive(addresses: string[]): Promise<Record<string, boolean | undefined>> {
  const c = await getClient();
  const out: Record<string, boolean | undefined> = {};
  await Promise.all(
    addresses.map(async (a) => {
      try {
        const info = await c.getAccountInfo(a);
        out[a.toLowerCase()] = !info.exists ? false : info.finalized ? true : undefined;
      } catch {
        out[a.toLowerCase()] = undefined;
      }
    }),
  );
  return out;
}

/** The function selector of Fairblock's private payment, so only that transaction is recorded as the payment. */
function transferSelector(c: Client): string {
  const sel = (c as unknown as { contract?: { interface?: { getFunction(n: string): { selector: string } | null } } }).contract?.interface?.getFunction(FAIRBLOCK_SIGNATURES.transfer)?.selector;
  if (!sel) throw new Error("Could not identify Fairblock's payment call, so nothing was sent.");
  return sel;
}

/**
 * When the account's latest private step was sent (milliseconds), read from the public block explorer.
 * Only used to tell people how long a step has been waiting; null if the explorer cannot say.
 */
export function useLastPrivateStepAt(address: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["private-last-step", address?.toLowerCase()],
    enabled: PRIVATE_PAY_AVAILABLE && !!address && enabled,
    staleTime: 60_000,
    queryFn: async (): Promise<number | null> => {
      try {
        const contract = (FAIRBLOCK?.contract ?? "").toLowerCase();
        const r = await fetch(`${EXPLORER_API}/addresses/${address}/transactions?filter=from`);
        if (!r.ok) return null;
        const items: { to?: { hash?: string }; timestamp?: string }[] = (await r.json()).items ?? [];
        const t = items.find((i) => i.to?.hash?.toLowerCase() === contract)?.timestamp;
        return t ? Date.parse(t) : null;
      } catch {
        return null;
      }
    },
  });
}

/** Account status for any address (no signature needed). */
export function usePrivateStatus(address: string | undefined) {
  return useQuery({
    queryKey: ["private-status", address?.toLowerCase()],
    enabled: PRIVATE_PAY_AVAILABLE && !!address,
    queryFn: async (): Promise<PrivateStatus> => {
      const c = await getClient();
      const info = await c.getAccountInfo(address!);
      if (!info.exists) return "off";
      if (!info.finalized) return "confirming";
      return info.pendingAction ? "processing" : "on";
    },
    refetchInterval: (q) => (q.state.data === "confirming" || q.state.data === "processing" ? 6000 : false),
  });
}

/**
 * Approve exactly `amount` of USDG to Fairblock's contract, unless enough is already approved. The SDK
 * would otherwise approve an UNLIMITED amount before a deposit (src/confidential-client.js), which on an
 * upgradeable contract with a single-key owner would expose the whole wallet balance, not just the deposit.
 */
async function approveExact(s: GuardedSigner, amount: bigint) {
  const ethers = await import("ethers");
  const token = new ethers.Contract(TOKEN, ["function allowance(address,address) view returns (uint256)", "function approve(address,uint256) returns (bool)"], s);
  const owner = await s.getAddress();
  const current = (await token.allowance(owner, FAIRBLOCK!.contract)) as bigint;
  if (current >= amount) return;
  s.approvalCap = amount;
  try {
    const tx = await token.approve(FAIRBLOCK!.contract, amount);
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1) throw new Error(`The ${CASH.symbol} approval failed, so nothing was deposited.`);
  } finally {
    s.approvalCap = undefined;
  }
}

/** The private pay signer: the network-checked signer that also refuses any wider approval to Fairblock. */
type GuardedSigner = CheckedSigner & { approvalCap?: bigint };

/**
 * The SDK reads the allowance from its own RPC; if that read lags behind the exact approval, it would
 * send an unlimited one. The guard (run by the signer before the wallet is asked) refuses that, and
 * any approval to Fairblock other than the exact one in progress (lib/private-pay.ts).
 */
function guarded(s: CheckedSigner): GuardedSigner {
  const g = s as GuardedSigner;
  g.guard = (tx) => {
    const problem = fairblockApprovalProblem(tx, FAIRBLOCK?.contract ?? "", g.approvalCap);
    if (problem) throw new Error(problem);
  };
  return g;
}

type PayItem = { to: string; amount: bigint; name?: string };

export function usePrivatePay(address: string | undefined) {
  const { data: walletClient } = useWalletClient();
  const queryClient = useQueryClient();
  const eligibility = useTxEligibility();
  const status = usePrivateStatus(address);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  // The decrypted balance is shared by every panel on the page (one unlock per visit), via the query cache.
  const balanceKey = ["private-balance", address?.toLowerCase()];
  const { data: balance } = useQuery<PrivateBalance | null>({ queryKey: balanceKey, queryFn: () => null, enabled: false, staleTime: Infinity });
  const setBalance = useCallback((b: PrivateBalance) => queryClient.setQueryData(["private-balance", b.owner], b), [queryClient]);

  // The wagmi client is cached (a switch to an unconfigured network does not replace it), so the
  // network is read from the wallet itself: once here, and again right before every transaction the
  // signer sends, including each payment of a private payday.
  const signer = useCallback(async () => {
    if (!walletClient) throw new Error("Connect your wallet first.");
    return guarded(await signerForWallet(await import("ethers"), walletClient));
  }, [walletClient]);

  /** The jurisdiction gate for a step that adds exposure (deposit, pay). Exits pass straight through. */
  const gate = useCallback(
    async (step: PrivateStep, who: string) => {
      const calls = gateCallsFor(step, FAIRBLOCK?.contract ?? "", TOKEN);
      if (calls.length === 0) return;
      let block;
      try {
        block = await eligibility(calls, who);
      } catch {
        throw new Error("Could not check this transaction right now. Try again.");
      }
      if (block) throw new Error(block.message);
    },
    [eligibility],
  );

  const refresh = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["private-status"] });
    queryClient.invalidateQueries({ queryKey: ["private-waiting"] });
    queryClient.invalidateQueries({ queryKey: ["portfolio"] });
  }, [queryClient]);

  const act = useCallback(
    async (label: string, fn: (c: Client, s: GuardedSigner) => Promise<unknown>, message: string) => {
      setError(undefined);
      setDone(undefined);
      setBusy(label);
      try {
        const [c, s] = await Promise.all([getClient(), signer()]);
        await fn(c, s);
        setDone(message);
        return true;
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e);
        setError(
          isWalletRejection(e)
            ? "You cancelled in your wallet."
            : /insufficient funds|Insufficient (withdrawal )?fee token/i.test(m)
              ? "Not enough ETH in your wallet for Fairblock's fee and gas."
              : /Insufficient/i.test(m)
                ? `Not enough ${CASH.symbol} for that.`
                : m.replace(/^Failed to [^:]+: /, ""),
        );
        return false;
      } finally {
        setBusy(undefined);
        refresh();
      }
    },
    [signer, refresh],
  );

  /** Decrypt the balance with the keys (cached after the first signature of the visit). */
  const readBalance = useCallback(
    async (c: Client, s: GuardedSigner) => {
      const owner = (await s.getAddress()).toLowerCase();
      const keys = await c.ensureAccount(s, { waitForFinalization: false });
      const b = await c.getConfidentialBalance(owner, keys.privateKey, TOKEN);
      const total = BigInt(b.amount);
      const pending = BigInt(b.pending.amount);
      const next: PrivateBalance = { owner, total, pending, spendable: total - pending, at: Date.now() };
      setBalance(next);
      return next;
    },
    [setBalance],
  );

  const reveal = useCallback(
    () => act("Unlocking your private balance", readBalance, "Only you can see this balance. It was decrypted in your browser."),
    [act, readBalance],
  );

  /** Run a step, then (if the balance was unlocked) wait for Fairblock and show the new balance. */
  const step = (label: string, fn: (c: Client, s: GuardedSigner) => Promise<unknown>, message: string) =>
    act(
      label,
      async (c, s) => {
        await fn(c, s);
        if (balance) {
          await waitForFairblock(await s.getAddress());
          await readBalance(c, s);
        }
      },
      message,
    );

  return {
    status: status.data,
    statusLoading: status.isLoading,
    busy,
    error,
    done,
    balance: balance ?? undefined,
    reveal,
    turnOn: () =>
      act("Turning on private pay", (c, s) => c.ensureAccount(s, { waitForFinalization: false }), "Private pay is on. Fairblock confirms it in a few minutes."),
    /** Wallet to private balance: gated (adds exposure), and approves exactly this amount first. */
    deposit: (amount: bigint) =>
      step(
        "Depositing into your private balance",
        async (c, s) => {
          await gate("deposit", await s.getAddress());
          await approveExact(s, amount);
          return c.confidentialDeposit(s, TOKEN, amount, { waitForFinalization: false });
        },
        "Deposited. It is in your private balance once Fairblock confirms (usually a minute).",
      ),
    /** Private balance back to your own wallet: an exit, never gated. */
    withdraw: (amount: bigint) =>
      step(
        "Withdrawing to your wallet",
        (c, s) => c.withdraw(s, TOKEN, amount, { waitForFinalization: false }),
        `Withdrawn. The ${CASH.symbol} arrives in your wallet once Fairblock confirms.`,
      ),

    /**
     * Private payday, paid only from the private balance (never straight from the wallet): checks the
     * gate once, checks the balance covers everyone, then pays each person in turn, waiting for
     * Fairblock between steps. `onAsking` runs right before the wallet is asked for each payment,
     * `onSent` with its hash the moment the wallet returns it (before any wait), `onConfirmed` once it
     * is mined, and `onNoHash` if the wallet was asked but returned no hash, so the caller's payday
     * record (lib/payday.ts) never loses a payment.
     */
    payMany: (
      items: PayItem[],
      onProgress: (done: number, note: string) => void,
      hooks: {
        onSent: (item: PayItem, hash: string) => void;
        onConfirmed: (item: PayItem, hash: string) => void;
        onAsking?: (item: PayItem) => void;
        onNoHash?: (item: PayItem, rejected: boolean) => void;
      },
    ) =>
      act(
        "Paying your team privately",
        async (c, s) => {
          const me = await s.getAddress();
          await gate("pay", me);
          await c.ensureAccount(s, { waitForFinalization: false });
          await waitForFairblock(me);
          const total = items.reduce((a, i) => a + i.amount, 0n);
          const bal = await readBalance(c, s);
          if (bal.spendable < total) {
            throw new Error(`Your private balance holds ${fmt6(bal.spendable)} ${CASH.symbol}; this payday needs ${fmt6(total)}. Deposit the difference first.`);
          }
          const sel = transferSelector(c);
          for (let i = 0; i < items.length; i++) {
            onProgress(i, `Paying ${i + 1} of ${items.length}`);
            let sent: string | undefined;
            let asked = false;
            // The SDK may first send other transactions through this signer (for example applying a
            // pending balance). Only the private payment itself is recorded.
            s.onAsking = (tx) => {
              if (!isCall(tx.data, sel)) return;
              asked = true;
              hooks.onAsking?.(items[i]);
            };
            s.onSent = (hash, tx) => {
              if (!isCall(tx.data, sel)) return;
              sent = hash;
              hooks.onSent(items[i], hash);
            };
            let r: unknown;
            try {
              r = await c.confidentialTransfer(s, items[i].to, TOKEN, items[i].amount, { waitForFinalization: false });
            } catch (e) {
              if (asked && !sent) hooks.onNoHash?.(items[i], isWalletRejection(e));
              throw e;
            } finally {
              s.onSent = undefined;
              s.onAsking = undefined;
            }
            // The SDK returns once the transfer is mined and succeeded. If the filter ever missed the
            // payment's own send, record it now from the receipt, so it can never go unrecorded.
            const hash = sent ?? txHash(r);
            if (!sent && hash) hooks.onSent(items[i], hash);
            if (hash) hooks.onConfirmed(items[i], hash);
            await waitForFairblock(me);
          }
          onProgress(items.length, "Done");
          await readBalance(c, s);
        },
        `Paid ${items.length} ${items.length === 1 ? "person" : "people"} privately. Only each person can read their amount.`,
      ),

    /** Withdraw `amount` from the private balance to the wallet and wait until Fairblock has delivered it. An exit, never gated. */
    collect: (amount: bigint, onProgress: (note: string) => void) =>
      act(
        "Collecting your pay",
        async (c, s) => {
          const me = await s.getAddress();
          await c.ensureAccount(s, { waitForFinalization: false });
          onProgress("Withdrawing from your private balance");
          const r = await c.withdraw(s, TOKEN, amount, { waitForFinalization: false });
          onProgress("Waiting for Fairblock to deliver it (usually a few minutes)");
          await waitForFairblock(me);
          addPrivateRecord(me, { at: Date.now(), kind: "collected", amount: fmt6(amount), tx: txHash(r), status: "confirmed" });
        },
        `Collected. The ${CASH.symbol} is in your wallet.`,
      ),
  };
}
