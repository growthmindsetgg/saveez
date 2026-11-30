"use client";

import { useState } from "react";
import { encodeFunctionData, erc20Abi, parseEther, toHex } from "viem";
import { AssetSelect } from "@/components/asset-select";
import { useViewer } from "@/components/providers";
import { AddressLink, Badge, Button, Card, Field, Notice, PageHeader } from "@/components/ui";
import { ADDR, ASSETS, DEPLOYMENT } from "@/lib/contracts";
import { parseAmount, parseUsdc } from "@/lib/format";
import { CASH, IS_LOCAL_FORK, RPC_URL } from "@/lib/network";

/**
 * LOCAL DEVELOPMENT ONLY: tools for a local anvil fork of Robinhood Chain mainnet
 *   anvil --fork-url https://rpc.mainnet.chain.robinhood.com --auto-impersonate
 * with NEXT_PUBLIC_RPC_URL=http://127.0.0.1:8545. They call anvil's own RPC methods (anvil_setBalance,
 * evm_increaseTime) and, thanks to --auto-impersonate, send unsigned transfers from accounts that hold
 * the tokens on the fork. Nothing here can reach the real chain: the page refuses unless the RPC is on
 * this machine (IS_LOCAL_FORK), and a real network would reject an unsigned transaction anyway.
 *
 * Donors on the fork: Morpho Blue holds idle USDG; each asset's Uniswap v3 pool holds the stock token.
 */
export default function DemoPage() {
  if (!IS_LOCAL_FORK)
    return (
      <>
        <div className="fx-enter">
          <PageHeader title="Local fork tools" lead="Development helpers for a local copy of Robinhood Chain." />
        </div>
        <Card>
          <div className="flex flex-wrap items-center gap-3">
            <Badge>Development only</Badge>
            <p className="text-[13px] text-ink-soft">
              These tools only work against a local fork of Robinhood Chain on your own computer. This site reads the real chain, so they are switched off.
            </p>
          </div>
        </Card>
      </>
    );
  return <ForkTools />;
}

type Hex = `0x${string}`;

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const r = await fetch(RPC_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = (await r.json()) as { result?: T; error?: { message?: string } };
  if (j.error) throw new Error(j.error.message ?? `${method} failed`);
  return j.result as T;
}

async function waitFor(hash: Hex) {
  for (let i = 0; i < 40; i++) {
    const receipt = await rpc<{ status: Hex } | null>("eth_getTransactionReceipt", [hash]);
    if (receipt) {
      if (receipt.status !== "0x1") throw new Error("The transfer reverted on the fork.");
      return;
    }
    await new Promise((res) => setTimeout(res, 250));
  }
  throw new Error("The fork did not mine the transfer. Is anvil running with --auto-impersonate?");
}

/** Sends `amount` of `token` from `donor` (impersonated on the fork) to `to`. */
async function transferFrom(donor: Hex, token: Hex, to: Hex, amount: bigint) {
  // The donor may be a contract with no ETH: give it gas money on the fork first.
  await rpc("anvil_setBalance", [donor, toHex(parseEther("1"))]);
  const data = encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] });
  const hash = await rpc<Hex>("eth_sendTransaction", [{ from: donor, to: token, data }]);
  await waitFor(hash);
}

function ForkTools() {
  const viewer = useViewer();
  const me = viewer.canAct ? viewer.address : undefined;
  const [symbol, setSymbol] = useState(ASSETS[0]?.symbol ?? "");
  const [cash, setCash] = useState("1000");
  const [shares, setShares] = useState("1");
  const [days, setDays] = useState("1");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string }>();
  const asset = ASSETS.find((a) => a.symbol === symbol);

  async function act(label: string, fn: () => Promise<void>) {
    setBusy(true);
    setNote(undefined);
    try {
      await fn();
      setNote({ ok: true, text: label });
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : "That did not work." });
    } finally {
      setBusy(false);
    }
  }

  const pool = asset ? (DEPLOYMENT[`${asset.symbol}Pool`] as Hex | undefined) : undefined;

  return (
    <>
      <div className="fx-enter">
        <PageHeader title="Local fork tools" lead="Give the connected wallet test money on your local fork, and move the fork's clock." aside={<Badge>Local fork only</Badge>} />
      </div>

      <Notice tone="warn">
        Everything here changes only the local fork at {RPC_URL}. Balances on the real Robinhood Chain do not change. Restart anvil to undo it all.
      </Notice>
      {!me && <Notice>Connect the pretend wallet (NEXT_PUBLIC_DEV_ACCOUNT) or any wallet pointed at the fork.</Notice>}
      {me && (
        <p className="text-[13px] text-muted">
          Wallet: <AddressLink address={me} />
        </p>
      )}

      <Card title="Gas and cash">
        <div className="flex flex-wrap items-end gap-3">
          <Button variant="secondary" disabled={!me || busy} onClick={() => act("The wallet now has 10 ETH for gas.", () => rpc("anvil_setBalance", [me, toHex(parseEther("10"))]))}>
            Set 10 ETH for gas
          </Button>
        </div>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <Field label={`Amount of ${CASH.symbol}`} inputMode="decimal" suffix={CASH.symbol} value={cash} onChange={(e) => setCash(e.target.value)} />
          <Button
            disabled={!me || busy || parseUsdc(cash) <= 0n}
            onClick={() => act(`Sent ${cash} ${CASH.symbol} to the wallet.`, () => transferFrom(ADDR.morpho, ADDR.cash, me!, parseUsdc(cash)))}
          >
            Get {CASH.symbol}
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted">Taken from Morpho Blue&apos;s idle {CASH.symbol} on the fork.</p>
      </Card>

      <Card title="Stock tokens">
        <AssetSelect label="Asset" assets={ASSETS} value={symbol} onChange={setSymbol} />
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <Field label="Amount" inputMode="decimal" suffix={asset?.symbol} value={shares} onChange={(e) => setShares(e.target.value)} />
          <Button
            disabled={!me || busy || !asset || !pool || parseAmount(shares, asset?.decimals ?? 18) <= 0n}
            onClick={() => asset && pool && act(`Sent ${shares} ${asset.symbol} to the wallet.`, () => transferFrom(pool, asset.token, me!, parseAmount(shares, asset.decimals)))}
          >
            Get {asset?.symbol ?? "tokens"}
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted">Taken from the token&apos;s Uniswap v3 pool on the fork. A large amount can fail if the pool holds less.</p>
      </Card>

      <Card title="Clock">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Move time forward" inputMode="numeric" suffix="days" value={days} onChange={(e) => setDays(e.target.value)} />
          <Button
            variant="secondary"
            disabled={busy || !(Number(days) > 0)}
            onClick={() =>
              act(`The fork's clock moved ${days} day(s) forward.`, async () => {
                await rpc("evm_increaseTime", [Math.round(Number(days) * 86_400)]);
                await rpc("evm_mine", []);
              })
            }
          >
            Move clock
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted">
          Makes recurring buys and paydays due. Chainlink prices on the fork do not move with the clock, so after a long jump the contracts may call them stale, as they would after a long market closure.
        </p>
      </Card>

      {note && <Notice tone={note.ok ? "grow" : "danger"}>{note.text}</Notice>}
    </>
  );
}
