import { formatUnits, getAddress } from "viem";
import type { Call } from "../../useTx.ts";
import { ADDR, ASSETS, type Address } from "../../contracts.ts";
import { MAX_APPROVAL } from "../../actions.ts";
import { fmtAsset } from "../../format.ts";
import { CASH_NAME, CASH_SYMBOL, NETWORK_INFO } from "./env.ts";

/**
 * Plain-language steps for prepared calls, and the EIP-5792 wallet_sendCalls payload built from the
 * same list (so the two can never disagree). Every amount shown is decoded from the call's own
 * arguments, never from the request: an approval that adds to an existing allowance shows the new
 * total the spender may take.
 */

export type Approval = {
  /** The cash token approved: USDG on Robinhood Chain. */
  token: string;
  tokenAddress: Address;
  spender: Address;
  spenderName: string;
  /** New allowance after this step, in the cash token (USDG, decimal string). */
  amount: string;
  /** Same, in base units (6 decimals). */
  amountUnits: string;
  /** True when the allowance is a fixed number (never unlimited). */
  exact: boolean;
};

export type Step = {
  step: number;
  chainId: number;
  from: Address;
  to: Address;
  /** What `to` is, in words. */
  toName: string;
  /** Contract function called. */
  method: string;
  data: `0x${string}`;
  /** Wei, as a decimal string. Always "0": no step sends ETH. */
  value: string;
  /** Short label (as the SaveEZ app shows it). */
  label: string;
  /** One or two plain sentences: what signing this step does. */
  description: string;
  /** Set on token approvals: who may take how much. */
  approves?: Approval;
};

export type NameContext = { wallet: Address; vault?: Address; predictedVault?: Address };

const eq = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** A name for a contract a step calls. Only SaveEZ contracts, the cash token (USDG) and the wallet's own vault appear. */
export function contractName(addr: string, ctx: NameContext): string {
  if (eq(addr, ADDR.cash)) return `${CASH_SYMBOL} token contract (${CASH_NAME}, the cash token)`;
  if (eq(addr, ADDR.router)) return "SaveEZ SipRouter (buys and recurring plans)";
  if (eq(addr, ADDR.factory)) return "SaveEZ VaultFactory (creates your vault)";
  if (eq(addr, ctx.vault)) return "Your own SaveEZ vault";
  if (eq(addr, ctx.predictedVault)) return "Your own SaveEZ vault (created in an earlier step)";
  return "Unknown contract";
}

/** A cash amount (6 decimals) as plain text: "25", "12.5". */
const cashText = (units: bigint) => {
  const s = formatUnits(units, 6);
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
};

const days = (sec: number) => Math.round(sec / 86400);

/** Describes one prepared call. `args` are the call's own arguments. */
export function describeCall(c: Call, ctx: NameContext): { description: string; approves?: Approval } {
  const args = (c.args ?? []) as readonly unknown[];
  const assetOf = (token: unknown) => ASSETS.find((a) => eq(a.token, String(token)));
  switch (c.functionName) {
    case "approve": {
      const spender = getAddress(String(args[0])) as Address;
      const amount = BigInt(args[1] as bigint);
      const unlimited = amount === MAX_APPROVAL;
      const name = contractName(spender, ctx);
      const approves: Approval = {
        token: CASH_SYMBOL,
        tokenAddress: getAddress(c.address) as Address,
        spender,
        spenderName: name,
        amount: unlimited ? "unlimited" : cashText(amount),
        amountUnits: amount.toString(),
        exact: !unlimited,
      };
      return {
        description: `Approve ${name.replace(/^Your /, "your ")} to take up to ${unlimited ? "an UNLIMITED amount of" : `${approves.amount}`} ${CASH_SYMBOL} from your wallet. This moves no money by itself; it is a fixed amount, not an open-ended approval${unlimited ? " (WARNING: this one is unlimited)" : ""}.`,
        approves,
      };
    }
    case "invest": {
      const a = assetOf(args[0]);
      const usdc = BigInt(args[1] as bigint);
      const minOut = BigInt(args[2] as bigint);
      return {
        description: `Buy ${a?.name ?? "the asset"} with ${cashText(usdc)} ${CASH_SYMBOL} through the SaveEZ SipRouter. The tokens go into your own vault. The transaction reverts if it would return less than ${a ? `${fmtAsset(minOut, a.decimals)} ${a.symbol}` : minOut.toString()} (1% slippage floor).`,
      };
    }
    case "setPlan": {
      const a = assetOf(args[0]);
      const per = BigInt(args[1] as bigint);
      const interval = Number(args[2]);
      const first = Number(args[4]);
      const buys = Number(args[5]);
      const last = first + Math.max(0, buys - 1) * interval;
      return {
        description: `Save a recurring plan: buy ${cashText(per)} ${CASH_SYMBOL} of ${a?.name ?? "the asset"} every ${days(interval)} days, ${buys} ${buys === 1 ? "buy" : "buys"}, first at ${new Date(first * 1000).toISOString()} and the last at about ${new Date(last * 1000).toISOString()}; then the plan ends by itself. Each buy pulls ${CASH_SYMBOL} from your wallet, only within the approval in the step before, and lands in your own vault. The SaveEZ keeper runs each buy when it is due unless you switch it off (SipRouter.setKeeperAllowed(false)).`,
      };
    }
    case "createVault":
      return { description: "Create your personal SaveEZ vault (one per wallet, controlled only by your wallet; no admin can move money out). No money moves in this step." };
    case "earn": {
      const amount = BigInt(args[0] as bigint);
      return { description: `Put ${cashText(amount)} ${CASH_SYMBOL} to work earning interest inside your own vault. ${CASH_SYMBOL} already idle in the vault is used first, then the amount approved from your wallet.` };
    }
    default:
      return { description: c.label };
  }
}

/** The numbered steps for a list of calls. */
export function buildSteps(calls: readonly Call[], encoded: readonly `0x${string}`[], ctx: NameContext): Step[] {
  return calls.map((c, i) => {
    const d = describeCall(c, ctx);
    return {
      step: i + 1,
      chainId: NETWORK_INFO.chainId,
      from: ctx.wallet,
      to: getAddress(c.address) as Address,
      toName: contractName(c.address, ctx),
      method: c.functionName,
      data: encoded[i],
      value: "0",
      label: c.label,
      description: d.description,
      ...(d.approves ? { approves: d.approves } : {}),
    };
  });
}

/** Hex quantity with no leading zeros, as EIP-5792 and JSON-RPC want ("0x1237" for chain id 4663). */
export const hexQuantity = (n: number | bigint) => `0x${BigInt(n).toString(16)}`;

export type WalletSendCalls = {
  method: "wallet_sendCalls";
  params: [
    {
      version: "2.0.0";
      from: Address;
      chainId: string;
      atomicRequired: boolean;
      calls: { to: Address; data: `0x${string}`; value: string }[];
    },
  ];
};

/**
 * EIP-5792 request for the same steps, ready for wallets that accept a batch. `atomicRequired` is
 * false: the steps are safe to run one after another in order (a wallet that can batch them
 * atomically may still do so).
 */
export function walletSendCalls(steps: readonly Step[]): WalletSendCalls {
  return {
    method: "wallet_sendCalls",
    params: [
      {
        version: "2.0.0",
        from: steps[0].from,
        chainId: hexQuantity(steps[0].chainId),
        atomicRequired: false,
        calls: steps.map((s) => ({ to: s.to, data: s.data, value: hexQuantity(BigInt(s.value)) })),
      },
    ],
  };
}
