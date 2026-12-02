"use client";

import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { erc20Abi } from "viem";
import { useAccount, useBalance, useReadContract } from "wagmi";
import { Button, Notice, TxStatus, cx } from "@/components/ui";
import { fmtAsset, fmtUsdc } from "@/lib/format";
import { useNowSeconds } from "@/lib/gifts/useGifts";
import { CASH, CHAIN_ID, IS_TESTNET, NETWORK_NAME } from "@/lib/network";
import { FAUCET, testUsdgFaucetAbi } from "@/lib/testnet-faucet";
import { useTx } from "@/lib/useTx";

const ZERO = "0x0000000000000000000000000000000000000000";

/**
 * TESTNET ONLY (renders nothing on mainnet): how to get free test money.
 * 1. Test ETH for gas from Robinhood's testnet faucet (an outside page, opened in a new tab).
 * 2. Test USDG (tUSDG) from the test token's own public faucet (`faucet()`, 1,000 tUSDG once a day per
 *    wallet; lib/testnet-faucet.ts), sent through useTx like every other transaction. The call is
 *    "neutral" in lib/tx-eligibility.ts (it buys nothing), and the jurisdiction gate blocks nothing on
 *    testnet anyway. `nextFaucetAt` is read first, so the button says when the wallet can ask again
 *    instead of sending a transaction that would revert.
 *
 * Flat. Once the wallet holds test USDG it folds into one line with a "Get more" disclosure, and it
 * stays open while a claim is running or its result is on screen.
 */
export function TestnetFaucet() {
  if (!IS_TESTNET) return null;
  return <FaucetCard />;
}

const timeLabel = (sec: bigint) =>
  new Date(Number(sec) * 1000).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });

/** A small step marker: the number, or a check once the step is done. Plain UI type, never the display face. */
function StepMark({ n, done }: { n: number; done: boolean }) {
  return (
    <span
      className={cx(
        "grid h-6 w-6 shrink-0 place-items-center rounded-sm text-caption font-semibold tabular-nums",
        done ? "bg-grow-soft text-grow" : "bg-sunken text-ink-soft",
      )}
    >
      {done ? (
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Done">
          <path d="M3.5 8.5l3 3 6-7" />
        </svg>
      ) : (
        n
      )}
    </span>
  );
}

function FaucetCard() {
  const { address } = useAccount();
  const tx = useTx();
  const bodyId = useId();
  const [open, setOpen] = useState(false);
  const tokenReady = FAUCET.address !== ZERO;
  // The rail's "Get test funds" link points here (#test-funds): open the steps when it is followed.
  useEffect(() => {
    const check = () => {
      if (window.location.hash === "#test-funds") setOpen(true);
    };
    check();
    window.addEventListener("hashchange", check);
    return () => window.removeEventListener("hashchange", check);
  }, []);
  const eth = useBalance({ address, chainId: CHAIN_ID, query: { enabled: !!address } });
  const next = useReadContract({
    address: FAUCET.address,
    abi: testUsdgFaucetAbi,
    functionName: "nextFaucetAt",
    args: address ? [address] : undefined,
    chainId: CHAIN_ID,
    query: { enabled: !!address && tokenReady },
  });
  // Display only: decides whether the card folds into one line. The faucet call itself is unchanged.
  const usdg = useReadContract({
    address: FAUCET.address,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId: CHAIN_ID,
    query: { enabled: !!address && tokenReady },
  });
  const noGas = !!address && eth.data !== undefined && eth.data.value === 0n;
  const hasGas = !!address && eth.data !== undefined && eth.data.value > 0n;
  const hasUsdg = !!address && usdg.data !== undefined && usdg.data > 0n;
  // Ticks every 15 s (0 before the page is in the browser, so nothing claims "wait" on the server render).
  const now = useNowSeconds();
  const waitUntil = now > 0 && next.data !== undefined && next.data > BigInt(now) ? next.data : undefined;
  const amount = `${fmtUsdc(FAUCET.amount, 0)} ${CASH.symbol}`;
  const txActive = tx.state.busy || !!tx.state.step || !!tx.state.error || !!tx.state.hash || !!tx.state.done || !!tx.state.blocked;
  // Until the balance is read, a funded wallet would flash the full card, so it starts folded.
  const balanceLoading = !!address && tokenReady && usdg.data === undefined && !usdg.isError;
  const canToggle = hasUsdg && !txActive;
  const folded = (hasUsdg || balanceLoading) && !open && !txActive;

  const claim = async () => {
    const ok = await tx.run(
      [{ label: `Get ${amount}`, address: FAUCET.address, abi: testUsdgFaucetAbi, functionName: "faucet", args: [] }],
      `${amount} is in your wallet. It is test money with no real value.`,
    );
    if (ok) void Promise.all([next.refetch(), usdg.refetch()]);
  };

  return (
    <section id="test-funds" aria-label="Test funds" className={cx("scroll-mt-32 rounded-lg border border-line bg-surface shadow-xs", folded ? "px-4 py-2" : "p-4 sm:p-5")}>
      <div className={cx("flex flex-wrap justify-between gap-x-4 gap-y-2", folded ? "items-center" : "items-start")}>
        {folded ? (
          <p className="text-small text-muted">
            {balanceLoading ? (
              "Checking your test funds…"
            ) : (
              <>
                Test funds: <span className="figure text-ink">{fmtUsdc(usdg.data)} {CASH.symbol}</span>
                {eth.data !== undefined && (
                  <>
                    {" "}
                    and <span className="figure text-ink">{fmtAsset(eth.data.value, 18, 4)} ETH</span>
                  </>
                )}{" "}
                in your wallet. No real value.
              </>
            )}
          </p>
        ) : (
          <div className="min-w-0">
            <h2 className="text-subhead font-semibold text-ink">Get test funds</h2>
            <p className="mt-1 text-small text-muted">
              {NETWORK_NAME} is a test network. Its ETH and {CASH.symbol} are free and have no real value, so you can try every step safely.
            </p>
          </div>
        )}
        {/* One toggle that stays in place, so keyboard focus survives folding and unfolding. */}
        {canToggle && (
          <Button size="sm" variant="ghost" aria-expanded={!folded} aria-controls={bodyId} onClick={() => setOpen((o) => !o)}>
            {folded ? "Get more" : "Hide"}
          </Button>
        )}
      </div>

      <div id={bodyId} hidden={folded}>
        <ol className="mt-4 space-y-4">
          <li className="flex gap-3">
            <StepMark n={1} done={hasGas} />
            <div className="min-w-0 text-small text-ink-soft">
              <p className="font-semibold text-ink">Get test ETH for gas</p>
              <p className="mt-0.5">
                Every transaction needs a little ETH. Get it free from{" "}
                <a href={FAUCET.ethFaucetUrl} target="_blank" rel="noopener noreferrer" className="hit font-semibold text-brand-ink underline underline-offset-4">
                  Robinhood&apos;s testnet faucet
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
                .
                {address && eth.data !== undefined && (
                  <span className="ml-1 tabular-nums text-muted">You have {fmtAsset(eth.data.value, 18)} ETH.</span>
                )}
              </p>
            </div>
          </li>
          <li className="flex gap-3">
            <StepMark n={2} done={hasUsdg} />
            <div className="min-w-0 text-small text-ink-soft">
              <p className="font-semibold text-ink">Get test {CASH.symbol} from us</p>
              <p className="mt-0.5">
                <span className="tabular-nums">{amount}</span> for your wallet, once a day.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                {/* A strong secondary: the page keeps its own primary. */}
                <Button variant="secondary" onClick={claim} disabled={!address || !tokenReady || tx.state.busy || noGas || waitUntil !== undefined}>
                  Get <span className="tabular-nums">{amount}</span>
                </Button>
                {!address && <span className="text-caption text-muted">Connect a wallet first.</span>}
                {address && noGas && <span className="text-caption text-muted">Do step 1 first: this claim needs a little test ETH for gas.</span>}
                {address && waitUntil !== undefined && (
                  <span className="text-caption text-muted">
                    Already claimed today. Next claim: <span className="tabular-nums">{timeLabel(waitUntil)}</span>.
                  </span>
                )}
              </div>
            </div>
          </li>
        </ol>
        {!tokenReady && (
          <div className="mt-4">
            <Notice>The test {CASH.symbol} contract is not deployed yet. The button works once the testnet deployment is in the site.</Notice>
          </div>
        )}
      </div>
      <TxStatus state={tx.state} />
    </section>
  );
}

/**
 * The rail's promo slot on testnet (DIRECTION-V3 6.10, 8.3): the wallet's real test USDG balance and a
 * link to the faucet steps on the portfolio page. Display only; renders nothing on mainnet.
 */
export function RailTestFunds() {
  const { address } = useAccount();
  const tokenReady = FAUCET.address !== ZERO;
  const usdg = useReadContract({
    address: FAUCET.address,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId: CHAIN_ID,
    query: { enabled: !!address && tokenReady },
  });
  if (!IS_TESTNET) return null;
  return (
    <>
      <p className="text-caption font-medium text-rail-muted">Test funds</p>
      <p className="figure mt-1 text-[18px] leading-6 text-rail-ink">
        {!address ? "Not connected" : usdg.data !== undefined ? `${fmtUsdc(usdg.data)} ${CASH.symbol}` : usdg.isError || !tokenReady ? "Not available" : "Checking…"}
      </p>
      <p className="mt-0.5 text-caption text-rail-muted">No real value.</p>
      <Link
        href="/dashboard#test-funds"
        // A same-page hash link changes the address with pushState, which fires no hashchange: tell the card.
        onClick={() => window.setTimeout(() => window.dispatchEvent(new HashChangeEvent("hashchange")), 0)}
        className="press-flat mt-3 inline-flex h-8 items-center rounded-md border border-rail-line px-3 text-small font-medium text-rail-ink transition-colors hover:bg-rail-hover"
      >
        Get test funds
      </Link>
    </>
  );
}
