"use client";

import { useEffect, useState } from "react";
import { getAbiItem, isAddress, type Address } from "viem";
import { usePublicClient, useReadContract } from "wagmi";
import { Badge, Button, Card, Field, TxStatus } from "@/components/ui";
import { routerAbi } from "@/lib/abis";
import { setExecutorCall, setKeeperAllowedCall } from "@/lib/actions";
import { ADDR, ZERO } from "@/lib/contracts";
import { findLogs } from "@/lib/chain-logs";
import { shortAddr } from "@/lib/format";
import type { Portfolio } from "@/lib/usePortfolio";
import type { Call, TxState } from "@/lib/useTx";

/** The card's own transaction hook (from useTx on the page), so its status shows here, next to its buttons (audit IN-2). */
type CardTx = { state: TxState; run: (calls: Call[], done?: string) => Promise<unknown> };

const EXECUTOR_SET = getAbiItem({ abi: routerAbi, name: "ExecutorSet" });

/**
 * Best-effort list of executors this wallet approved: SipRouter keeps them in a mapping with no list,
 * so the app reads the wallet's ExecutorSet events and then re-checks each address with isExecutor.
 * Some RPCs refuse a log search from the first block; then the list is unknown (null) and the card
 * still lets the person check, approve or remove any address by hand.
 */
function useApprovedExecutors(user: Address | undefined, refreshKey: number) {
  const client = usePublicClient();
  const [state, setState] = useState<{ list: Address[]; complete: boolean } | undefined>(undefined);
  useEffect(() => {
    if (!client || !user || ADDR.router === ZERO) return;
    let cancelled = false;
    (async () => {
      // Bounded block windows from the deployment block, cached (lib/chain-logs.ts): the public RPC refuses "earliest".
      const found = await findLogs(client, { address: ADDR.router, event: EXECUTOR_SET, args: { user }, key: `executors:${user.toLowerCase()}` });
      const seen = [...new Set(found.logs.map((l) => String(l.args.executor ?? ZERO).toLowerCase()))].filter((a) => a !== ZERO) as Address[];
      const still = await Promise.all(
        seen.map((e) => client.readContract({ address: ADDR.router, abi: routerAbi, functionName: "isExecutor", args: [user, e] }).catch(() => false)),
      );
      if (!cancelled) setState({ list: seen.filter((_, i) => still[i] === true), complete: found.complete });
    })();
    return () => {
      cancelled = true;
    };
  }, [client, user, refreshKey]);
  return state;
}

/**
 * "Who can run my buys": SipRouter v2 lets only you, the SaveEZ keeper (unless you switch it off) or an
 * executor you approve press the button on a due buy (audit M-01). Whoever presses it can only do what
 * the plan says: that amount, that asset, into your own vault, within your price limit.
 */
export function PlanRunners({
  p,
  tx,
  canAct,
  busy,
  onKeeperOn,
}: {
  p: Portfolio;
  tx: CardTx;
  canAct: boolean;
  /** True while any transaction on the page is waiting, so two sends never race on the same approval. */
  busy: boolean;
  onKeeperOn?: () => void;
}) {
  const run = tx.run;
  const [refresh, setRefresh] = useState(0);
  const [addr, setAddr] = useState("");
  const typed = addr.trim();
  const valid = isAddress(typed, { strict: false }) && typed.toLowerCase() !== ZERO && typed.toLowerCase() !== p.user?.toLowerCase();
  const executors = useApprovedExecutors(p.user, refresh);
  const status = useReadContract({
    address: ADDR.router,
    abi: routerAbi,
    functionName: "isExecutor",
    args: [p.user ?? ZERO, (valid ? typed : ZERO) as Address],
    query: { enabled: !!p.user && valid },
  });
  const typedAllowed = valid ? (status.data as boolean | undefined) : undefined;
  // The check can fail (RPC down). Then it says so, with a way to try again, instead of "Checking…" forever (audit I-14).
  const checkFailed = valid && status.isError;

  const keeperOn = p.keeperAllowed;
  const toggleKeeper = async () => {
    const ok = await run([setKeeperAllowedCall(!keeperOn)], keeperOn ? "The SaveEZ keeper will not run your buys any more." : "The SaveEZ keeper can run your buys again.");
    if (ok && !keeperOn) onKeeperOn?.();
  };
  const setExecutor = async (who: Address, allowed: boolean) => {
    const ok = await run([setExecutorCall(who, allowed)], allowed ? "Executor approved." : "Executor removed.");
    if (ok) {
      setRefresh((n) => n + 1);
      void status.refetch();
      if (allowed) setAddr("");
    }
  };

  return (
    <Card
      title="Who can run my buys"
      tip="A due buy only happens when someone presses its button. Whoever presses it can only buy what your plan says, into your own vault, within your price limit. The SaveEZ keeper also stops at its own fixed limit (by default 1% below the reference price, after the exchange fee). Nobody can ever move your money anywhere else."
    >
      <ul className="grid gap-3 text-small">
        <li className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-semibold text-ink">You</div>
            <div className="text-caption text-muted">Always. Use Run now on a plan when a buy is due.</div>
          </div>
          <Badge tone="grow">Always on</Badge>
        </li>
        <li className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <div className="min-w-0 max-w-prose">
            <div className="font-semibold text-ink">SaveEZ keeper</div>
            <div className="text-caption text-muted">
              {p.keeper
                ? keeperOn
                  ? "On. Our bot runs each buy when it is due, so you do not have to. Switch it off to run buys yourself or with an executor you approve."
                  : "Off. Your buys only run when you, or an executor you approve, press the button."
                : "This network has no SaveEZ keeper, so run your buys yourself or approve an executor."}
            </div>
          </div>
          {p.keeper && (
            <div className="flex items-center gap-2">
              <Badge tone={keeperOn ? "grow" : "neutral"}>{keeperOn ? "On" : "Off"}</Badge>
              <Button size="sm" variant="secondary" aria-pressed={keeperOn} disabled={!canAct || busy} onClick={toggleKeeper}>
                {keeperOn ? "Switch off" : "Switch on"}
              </Button>
            </div>
          )}
        </li>
        <li className="border-t border-line pt-3">
          <div className="font-semibold text-ink">Executors you approve</div>
          <div className="text-caption text-muted">For example your own automation. They can run your due buys, nothing else.</div>
          {executors === undefined ? (
            <p className="mt-2 text-caption text-muted">Loading your list…</p>
          ) : executors.list.length === 0 ? (
            <p className="mt-2 text-caption text-muted">None approved.</p>
          ) : (
            <ul className="mt-2 grid gap-1.5">
              {executors.list.map((e) => (
                <li key={e} className="flex items-center justify-between gap-2 rounded-md bg-sunken px-2.5 py-1.5">
                  <span className="font-mono text-small tabular-nums" title={e}>
                    {shortAddr(e)}
                  </span>
                  <Button size="sm" variant="ghost" aria-label={`Remove the executor ${shortAddr(e)}`} disabled={!canAct || busy} onClick={() => setExecutor(e, false)}>
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {executors?.complete === false && (
            <p className="mt-2 text-caption text-muted">The network would not search your whole history, so this list may be missing older executors. You can still check, approve or remove any address below.</p>
          )}
          <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
            <Field
              label="Executor address"
              placeholder="0x…"
              spellCheck={false}
              autoComplete="off"
              value={addr}
              onChange={(e) => setAddr(e.target.value)}
              hint={
                typed === ""
                  ? undefined
                  : !valid
                    ? "Enter a full 0x address (not your own)."
                    : checkFailed
                      ? (
                          <span role="alert" className="font-medium text-danger">
                            Could not check this address.{" "}
                            <button type="button" className="hit font-semibold underline underline-offset-2" onClick={() => void status.refetch()}>
                              Check again
                            </button>
                          </span>
                        )
                      : typedAllowed === undefined
                        ? "Checking…"
                        : typedAllowed
                          ? "This address can run your buys."
                          : "This address cannot run your buys."
              }
            />
            {typedAllowed || checkFailed ? (
              <div className="flex gap-2">
                <Button variant="secondary" aria-label={`Remove the executor ${shortAddr(typed)}`} disabled={!canAct || busy || !valid} onClick={() => setExecutor(typed as Address, false)}>
                  Remove
                </Button>
                {checkFailed && (
                  <Button variant="secondary" aria-label={`Approve ${shortAddr(typed)} as an executor`} disabled={!canAct || busy || !valid} onClick={() => setExecutor(typed as Address, true)}>
                    Approve
                  </Button>
                )}
              </div>
            ) : (
              <Button variant="secondary" aria-label={valid ? `Approve ${shortAddr(typed)} as an executor` : "Approve the executor"} disabled={!canAct || busy || !valid || typedAllowed === undefined} onClick={() => setExecutor(typed as Address, true)}>
                Approve
              </Button>
            )}
          </div>
        </li>
      </ul>
      <TxStatus state={tx.state} />
    </Card>
  );
}
