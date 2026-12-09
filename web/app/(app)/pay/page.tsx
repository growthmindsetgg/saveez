"use client";

import { cardActionClass } from "@/components/styles";
import { PrivateCollect, PrivateRecords } from "@/components/private-collect";
import { useEffect, useState } from "react";
import { isAddress, parseEventLogs, type ContractFunctionParameters } from "viem";
import { usePublicClient, useReadContracts } from "wagmi";
import { useViewer } from "@/components/providers";
import { EligibilityNotice, useBuyEligibility } from "@/components/app/eligibility";
import {
  AssetIcon,
  Button,
  Card,
  Chip,
  Empty,
  Field,
  InfoTip,
  Money,
  Notice,
  KpiTile,
  PageHeader,
  ReviewPanel,
  Segmented,
  SplitBar,
  TxStatus,
  splitColor,
  type ReviewItem,
} from "@/components/ui";
import { payrollAbi } from "@/lib/abis";
import { payrollClaimCall, type ClaimLine } from "@/lib/actions";
import { ADDR, ASSETS, CASH, EXPLORER, SIP_FEE_BPS, assetByToken, type Address } from "@/lib/contracts";
import { fmtAsset, fmtHealth, fmtPct, fmtUsdc, intervalLabel, shortAddr, until } from "@/lib/format";
import { claimGate, claimGateReason, claimLineMath, claimOutcomeNote, claimStaleNote, summarizeClaim, type ClaimEvent, type ClaimSummary } from "@/lib/payday-claim";
import { scheduleName } from "@/lib/payroll-checks";
import { usePoolFees } from "@/lib/usePoolFees";
import { useAccountState, useNames } from "@/lib/useAccount";
import { PaydayTeams, SaveEzIdCard } from "@/components/business/invitations";
import { PortfolioReadNotice } from "@/components/portfolio-read-notice";
import { NETWORK_NAME } from "@/lib/network";
import { SignedOutNotice } from "@/components/wallet/signed-out-notice";
import { usePortfolio } from "@/lib/usePortfolio";
import { useTx, type Call } from "@/lib/useTx";
import { BRAND } from "@/lib/brand";
import { guideHref } from "@/lib/guide";
import { SplitPicker } from "@/components/split-picker";
import { splitToBps, type Split } from "@/lib/split";

type Frequency = "once" | "always";
/** Investing part of a payday is optional and starts at None (audit PY-1, DECISIONS 9). */
const NO_SHARE: Split = { pct: 0, symbols: [] };

export default function PayPage() {
  // A new wallet starts a fresh page: the share, the cash recipient and the chosen payday belong to one wallet (audit P-05).
  const who = useViewer().address ?? "none";
  return <PayInner key={who} />;
}

function PayInner() {
  const viewer = useViewer();
  const p = usePortfolio(viewer.address);
  const fees = usePoolFees();
  const publicClient = usePublicClient();
  const account = useAccountState();
  // One transaction status per card that sends (DESIGN.md 7).
  const claimTx = useTx();
  const releaseTx = useTx();
  const planTx = useTx();
  const busy = claimTx.state.busy || releaseTx.state.busy || planTx.state.busy;
  const me = viewer.address;
  // Investing part of a payday (or saving an every-payday plan) buys Robinhood stock tokens, so it needs
  // the jurisdiction attestation from /start and an allowed country. An all-cash claim is always open.
  // Only for the connected wallet: a read-only "?view=" visitor is never asked to attest for someone else.
  const elig = useBuyEligibility(viewer.canAct ? me : undefined);
  const names = useNames(p.schedulesPayingMe.map((s) => s.employer));
  // The payday being claimed, by its run id (never by list position, which shifts when the list refreshes).
  const [pickedRun, setPickedRun] = useState<bigint>();
  /**
   * The last claim, kept on screen after it went through (audit R2-C01): the claim card disappears when the last payday
   * is claimed, so the result lives outside it. `summary` comes from the receipt (cash, bought, paid as cash).
   */
  const [done, setDone] = useState<{ runId: bigint; amount: bigint; hash?: string; summary?: ClaimSummary; readFailed: boolean }>();
  /** The custom share is typed wrongly ("12,5"): the invest claim stays off, a cash claim stays available (audit R2-C07). */
  const [shareBad, setShareBad] = useState(false);
  /** Remounts the share picker when it is reset to None, so its typed text is cleared too. */
  const [pickerKey, setPickerKey] = useState(0);
  // What the person picked here. Until they pick, the share is None, or their own saved every-payday
  // plan when they have one and may invest from here (so a standing plan is never skipped by accident,
  // and a person who cannot invest right now is never shown a blocked claim by default).
  const [chosen, setChosen] = useState<{ split: Split; frequency: Frequency }>();
  const [recipient, setRecipient] = useState("");
  const [now, setNow] = useState(0);

  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    tick();
    const id = setInterval(tick, 10_000);
    return () => clearInterval(id);
  }, []);

  // The saved every-payday plan, exactly as the contract holds it.
  const planLegs = p.sipPlan.map((leg) => ({ asset: assetByToken(leg.asset), bps: Number(leg.bps) }));
  const planTotal = planLegs.reduce((a, l) => a + l.bps, 0);
  const savedPlan =
    elig.canBuy && planLegs.length > 0 && planLegs.every((l) => !!l.asset) && planTotal > 0
      ? {
          split: {
            pct: planTotal / 100,
            symbols: planLegs.map((l) => l.asset!.symbol),
            weights: Object.fromEntries(planLegs.map((l) => [l.asset!.symbol, (l.bps * 100) / planTotal])),
          } as Split,
          symbols: planLegs.map((l) => l.asset!.symbol),
          bps: planLegs.map((l) => l.bps),
        }
      : undefined;
  const split = chosen?.split ?? savedPlan?.split ?? NO_SHARE;
  const frequency: Frequency = chosen?.frequency ?? (savedPlan ? "always" : "once");
  const setSplit = (s: Split) => setChosen({ split: s, frequency });
  const setFrequency = (f: Frequency) => setChosen({ split, frequency: f });
  const investing = split.pct > 0;
  /** "Every payday" only applies once a share is chosen; with None the claim is one time, all cash. */
  const freq: Frequency = investing ? frequency : "once";

  // Every payday with pay in it, oldest first: the oldest is the one an employer can take back first (audit P-03).
  const claims = [...p.claims].sort((a, b) => (a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0));
  const claim = claims.find((c) => c.runId === pickedRun) ?? claims[0];
  const amount = claim?.amount ?? 0n;
  // The untouched saved plan is used as stored (no re-rounding); anything picked here goes through splitToBps.
  const plan = !chosen && savedPlan ? { symbols: savedPlan.symbols, bps: savedPlan.bps } : splitToBps(split);
  const to = recipient.trim() || me || "";
  const due = p.schedulesPayingMe.filter((s) => s.active && now > 0 && s.nextPayAt <= now);

  // Each line's minimum counts the SaveEZ fee (every-payday plan only) and the exchange pool's fee, with 1% room
  // (lib/payday-claim.ts). A line without a price or pool fee has no minimum and is never sent (audit P-01, P-02).
  const legs = plan.symbols
    .map((sym, i) => ({ pos: p.positions.find((x) => x.asset.symbol === sym)!, bps: plan.bps[i] }))
    .filter((l) => !!l.pos)
    .map((l) => {
      const usdc = (amount * BigInt(l.bps)) / 10_000n;
      const m = claimLineMath({
        usdc,
        price: l.pos.price,
        decimals: l.pos.asset.decimals,
        poolFee: fees.feeOf(l.pos.asset.token),
        sipFeeBps: SIP_FEE_BPS,
        recurring: freq === "always",
      });
      return { ...l, usdc, fee: m.fee, est: m.est, min: m.min, ready: m.ready };
    });
  const sipUsdc = legs.reduce((a, l) => a + l.usdc, 0n);
  const feeUsdc = legs.reduce((a, l) => a + l.fee, 0n);
  /** True when this claim buys stock tokens or saves an every-payday plan. */
  const invests = sipUsdc > 0n || freq === "always";
  const claimBlocked = invests && !elig.canBuy;
  const needsAsset = investing && plan.symbols.length === 0;
  const ruleAsset = assetByToken(p.emergencyRule?.asset);
  const emergency = p.emergencyActive && p.emergencyRule && ruleAsset ? { bps: p.emergencyRule.bps, asset: ruleAsset, threshold: p.emergencyRule.threshold } : undefined;
  // Payroll.sol _claim: with the rule active, ONE buy of the rule's asset replaces every other line, sized
  // at the larger of the chosen share and the rule's share. A buy that cannot fill is paid as cash instead.
  const emergencyBps = emergency ? BigInt(Math.max(plan.bps.reduce((a, b) => a + b, 0), Number(emergency.bps))) : 0n;
  const emergencyUsdc = (amount * emergencyBps) / 10_000n;
  // The invested part waits while any line has no price or pool fee yet (or the price is not fresh). Claiming it
  // all as cash never waits and needs nothing from the price (audit P-01).
  const gate = claimGate(
    legs.map((l) => ({ symbol: l.pos.asset.symbol, usdc: l.usdc, ready: l.ready, priceOk: l.pos.planCheck?.priceOk })),
    !!emergency,
    fees.failed,
  );
  const gateReason = claimGateReason(gate);
  const staleNote = claimStaleNote(gate);
  const takeAsCash = () => {
    setChosen({ split: NO_SHARE, frequency: "once" });
    setShareBad(false);
    setPickerKey((k) => k + 1);
  };

  // Which due paydays the employer's treasury can actually pay now (Payroll.scheduleDue), so "Get this payday" is
  // offered only when it would work (audit P-11).
  const dueIds = due.map((s) => s.id);
  const dueFlags = useReadContracts({
    contracts: dueIds.map((id) => ({ address: ADDR.payroll, abi: payrollAbi, functionName: "scheduleDue", args: [id] })) as unknown as readonly ContractFunctionParameters[],
    query: { enabled: dueIds.length > 0, refetchInterval: 10_000 },
  });

  async function submit() {
    if (!claim) return;
    // The jurisdiction check runs at send time in useTx (lib/tx-eligibility.ts): a claim that buys or
    // saves a plan needs the attestation and an allowed country; a cash claim always goes through.
    // One minimum per line, always (Payroll v2 refuses anything else with LengthMismatch, audit L-05).
    // With the emergency rule active the contract ignores these for the emergency buy and computes its
    // own minimum on chain from a fresh oracle price and the rule's slippage.
    if (shareBad || gate.kind !== "go" || (!emergency && legs.some((l) => l.usdc > 0n && l.min === 0n))) return;
    setDone(undefined);
    const lines: ClaimLine[] = legs.map((l) => ({ token: l.pos.asset.token, bps: l.bps, minOut: l.min }));
    const tokens = lines.map((l) => l.token);
    const bps = lines.map((l) => l.bps);
    const calls: Call[] = [];
    if (freq === "always") {
      const same =
        p.sipPlan.length === tokens.length &&
        p.sipPlan.every((leg, i) => leg.asset.toLowerCase() === tokens[i].toLowerCase() && Number(leg.bps) === bps[i]);
      if (!same)
        calls.push({
          label: "Save your payday plan",
          address: ADDR.payroll,
          abi: payrollAbi,
          functionName: "setSipPlanMany",
          args: [tokens, bps],
        });
      calls.push(payrollClaimCall(claim.runId, to as Address, lines, true));
    } else {
      calls.push(payrollClaimCall(claim.runId, to as Address, lines, false));
    }
    const claimedRun = claim.runId;
    const claimedAmount = claim.amount;
    const result = await claimTx.run(calls, "Pay claimed.");
    if (!result) return;
    const hash = typeof result === "string" ? result : undefined;
    // The receipt says what really happened: the cash paid, what was bought, and any share paid as cash because its buy
    // did not fill (SipSkipped). It is kept on screen, outside the claim card, which goes when the last payday is claimed.
    let summary: ClaimSummary | undefined;
    if (hash && publicClient) {
      try {
        const receipt = await publicClient.getTransactionReceipt({ hash: hash as `0x${string}` });
        const events = parseEventLogs({ abi: payrollAbi, eventName: ["Claimed", "SipBought", "SipSkipped"], logs: receipt.logs, strict: false }).filter(
          (e) => e.address.toLowerCase() === ADDR.payroll.toLowerCase(),
        ) as unknown as ClaimEvent[];
        summary = summarizeClaim(claimedRun, events);
        if (!summary.confirmed) summary = undefined;
      } catch {
        summary = undefined;
      }
    }
    setDone({ runId: claimedRun, amount: claimedAmount, hash, summary, readFailed: !summary });
  }

  const release = (id: bigint) =>
    releaseTx.run(
      [{ label: "Get this payday", address: ADDR.payroll, abi: payrollAbi, functionName: "runSchedule", args: [id] }],
      "Payday is in. You can claim it below.",
    );

  const turnOffPlan = () =>
    planTx.run(
      [{ label: "Turn off the payday plan", address: ADDR.payroll, abi: payrollAbi, functionName: "setSipPlanMany", args: [[], []] }],
      "Every-payday plan turned off.",
    );

  const cashTo = recipient.trim() && isAddress(recipient.trim()) && recipient.trim().toLowerCase() !== me?.toLowerCase() ? shortAddr(recipient.trim()) : "your wallet";
  const review: ReviewItem[] = [
    { label: "This payday", value: `${fmtUsdc(amount)} ${CASH.symbol}` },
    ...(emergency
      ? [
          {
            label: "Loan safety rule",
            value: `${fmtPct(emergencyBps)} into ${emergency.asset.name}`,
            hint: "Bought for your loan's collateral. Your other choices are skipped this time.",
            tone: "warn" as const,
          },
          { label: `Cash to ${cashTo}`, value: `${fmtUsdc(amount - emergencyUsdc)} ${CASH.symbol}`, hint: "More if that buy cannot fill", emphasis: true },
          freq === "always"
            ? { label: `${BRAND.name} fee`, value: `${fmtUsdc((emergencyUsdc * SIP_FEE_BPS) / 10_000n, 4)} ${CASH.symbol}`, hint: `${fmtPct(SIP_FEE_BPS)} of the invested part, on every payday plan` }
            : { label: `${BRAND.name} fee`, value: `0.00 ${CASH.symbol}`, hint: "No fee on a one-time choice" },
        ]
      : [
          { label: `Cash to ${cashTo}`, value: `${fmtUsdc(amount - sipUsdc)} ${CASH.symbol}`, emphasis: true },
          ...legs.map((l) => ({
            label: (
              <span className="inline-flex items-center gap-2">
                <AssetIcon asset={l.pos.asset} size={16} />
                {fmtPct(BigInt(l.bps))} into {l.pos.asset.name}
              </span>
            ),
            value: l.pos.price ? `About ${fmtAsset(l.est, l.pos.asset.decimals)} ${l.pos.asset.symbol}` : `${fmtUsdc(l.usdc)} ${CASH.symbol} of ${l.pos.asset.symbol}`,
            hint: l.min > 0n ? `You get at least ${fmtAsset(l.min, l.pos.asset.decimals)} ${l.pos.asset.symbol}, into your vault` : "Into your vault",
          })),
          ...(sipUsdc > 0n
            ? [
                freq === "always"
                  ? { label: `${BRAND.name} fee`, value: `${fmtUsdc(feeUsdc, 4)} ${CASH.symbol}`, hint: `${fmtPct(SIP_FEE_BPS)} of the invested part, on every payday plan` }
                  : { label: `${BRAND.name} fee`, value: `0.00 ${CASH.symbol}`, hint: "No fee on a one-time choice" },
              ]
            : []),
        ]),
  ];

  const activePay = p.schedulesPayingMe.filter((s) => s.active);
  const nextPay = activePay.length ? Math.min(...activePay.map((s) => s.nextPayAt)) : 0;
  const nextPayAmount = activePay.filter((s) => s.nextPayAt === nextPay).reduce((a, s) => a + s.mine, 0n);
  const memberships = account.me?.memberships ?? [];
  const showId = viewer.canAct && (!account.session.configured || (account.session.signedIn && memberships.length === 0));

  return (
    <>
      <PageHeader
        title="Payday"
        lead="Claim your pay. Investing part of it is optional."
        aside={
          <a href={guideHref("employees")} className={cardActionClass}>
            How payday works
          </a>
        }
      />

      <SignedOutNotice>Connect a wallet to see your pay.</SignedOutNotice>
      <PortfolioReadNotice p={p} networkName={NETWORK_NAME} />
      {me && !p.claimsComplete && (
        <Notice tone="warn">
          Some older paydays could not be listed here. The total above is the full amount waiting for you. Claim the ones shown, and the others will appear.
        </Notice>
      )}
      <EligibilityNotice address={viewer.canAct ? me : undefined} attested={elig.attested} geoBlocked={elig.geoBlocked} />

      <PaydayTeams show={!!me && viewer.canAct} idWhenEmpty={false} />

      {/* KPI row (DIRECTION-V3 6.6): only figures the chain really has. */}
      {me && (
        <section aria-label="Pay summary" className="grid gap-4 sm:grid-cols-3">
          <KpiTile
            label="Ready to claim"
            tip="Pay your employer has paid out to you and that you have not claimed yet."
            value={
              <>
                {fmtUsdc(p.totalClaimable)} <span className="text-subhead text-muted">{CASH.symbol}</span>
              </>
            }
            sub={p.claims.length > 0 ? `${p.claims.length} ${p.claims.length === 1 ? "payday" : "paydays"} to claim` : "Nothing to claim yet"}
          />
          <KpiTile
            label="Next payday"
            tip="The next date one of your employers' schedules pays you."
            value={nextPay > 0 ? (now > 0 ? (nextPay <= now ? "Due now" : until(nextPay, now)) : "…") : "-"}
            sub={nextPay > 0 ? `${fmtUsdc(nextPayAmount)} ${CASH.symbol} on that payday` : "No recurring pay yet"}
          />
          <KpiTile
            label="Into your vault"
            tip="The share of each payday your payday plan buys into your vault. Optional; you can turn it off at any time."
            value={planTotal > 0 ? fmtPct(BigInt(planTotal)) : "0%"}
            sub={planTotal > 0 ? "of every payday" : "No payday plan"}
          />
        </section>
      )}

      {due.length > 0 && (
        <Card title="Pay ready for you" tip="Moves a due payday into Claim. If paydays were missed, one payday is paid and the schedule moves on to its next date; ask your employer about any back pay.">
          <ul className="divide-y divide-line">
            {due.map((s, i) => {
              // Payroll.scheduleDue: true only while the employer's treasury covers the whole payday.
              const flag = (dueFlags.data?.[i] as { result?: unknown } | undefined)?.result;
              const funded = flag === true;
              const short = flag === false;
              // A failed read is said out loud, with a way to try again, instead of "Checking…" for ever (audit R2-C06).
              const checkFailed = !funded && !short && (dueFlags.isError || (dueFlags.data?.[i] as { status?: string } | undefined)?.status === "failure");
              return (
                <li key={s.id.toString()} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <div className="break-words text-small font-medium text-ink">
                      {scheduleName(s.interval, intervalLabel)} pay from {names.display(s.employer)}
                    </div>
                    <div className="figure mt-0.5 break-words text-subhead text-ink">
                      {fmtUsdc(s.mine)} {CASH.symbol}
                    </div>
                    {short && <div className="mt-1 text-caption text-warn">Your employer&apos;s treasury is short for this payday. It can be paid once they top it up.</div>}
                  </div>
                  {!short && !checkFailed && (
                    <Button variant={!claim && i === 0 ? "primary" : "secondary"} disabled={!viewer.canAct || busy || !funded} onClick={() => release(s.id)}>
                      {funded ? "Get this payday" : "Checking…"}
                    </Button>
                  )}
                  {checkFailed && (
                    <span className="flex flex-wrap items-center gap-2 text-caption text-danger" role="alert">
                      Could not check this payday.
                      <Button size="sm" variant="secondary" onClick={() => void dueFlags.refetch()}>
                        Check again
                      </Button>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <TxStatus state={releaseTx.state} />
        </Card>
      )}

      {me && done && (
        <Card
          title="Pay claimed"
          badge={
            <Button size="sm" variant="ghost" onClick={() => setDone(undefined)}>
              Dismiss
            </Button>
          }
        >
          <div role="status" className="space-y-3 text-small text-ink">
            <p>
              Payroll run #{done.runId.toString()}: <span className="figure">{fmtUsdc(done.amount)} {CASH.symbol}</span> claimed.
            </p>
            {done.summary ? (
              <ul className="space-y-1.5">
                <li>
                  Cash to {done.summary.recipient && done.summary.recipient.toLowerCase() !== me.toLowerCase() ? shortAddr(done.summary.recipient) : "your wallet"}:{" "}
                  <span className="figure">{fmtUsdc(done.summary.cashPaid)} {CASH.symbol}</span>
                </li>
                {done.summary.bought.map((b) => {
                  const a = assetByToken(b.asset as Address);
                  return (
                    <li key={b.asset}>
                      Into your vault: <span className="figure">{fmtAsset(b.assetOut, a?.decimals ?? 18)} {a?.symbol ?? "tokens"}</span> for {fmtUsdc(b.usdcIn)} {CASH.symbol}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-muted">
                The claim went through. Its receipt could not be read here, so the split is not shown. Check your wallet and your vault.
              </p>
            )}
            {done.summary && done.summary.skipped.length > 0 && (
              <Notice tone="warn">
                {claimOutcomeNote({ bought: done.summary.bought.length, skipped: done.summary.skipped.length }, CASH.symbol)} That part is {fmtUsdc(done.summary.skippedTotal)} {CASH.symbol}, and it is
                included in the cash above.
              </Notice>
            )}
            {done.summary && done.summary.skipped.length === 0 && done.summary.bought.length > 0 && <p className="text-muted">Every part of your share was bought.</p>}
            {done.hash && (
              <p>
                <a className="font-semibold text-brand-ink underline underline-offset-2" href={`${EXPLORER}/tx/${done.hash}`} target="_blank" rel="noreferrer">
                  View transaction<span className="sr-only"> (opens in a new tab)</span>
                </a>
              </p>
            )}
          </div>
        </Card>
      )}

      {me && (
        <Card title="Claim your pay">
          {!p.payReady ? (
            // The pay lists have their own read: until it is back (or if it failed) no claim is offered, and an empty
            // list is never shown as "nothing to claim".
            <div aria-busy={!p.payError}>
              {p.payError ? (
                <Notice tone="warn">
                  <span role="alert">Could not read your pay from the network.</span>{" "}
                  <Button size="sm" variant="secondary" onClick={p.retry}>
                    Try again
                  </Button>
                </Notice>
              ) : (
                <p role="status" className="text-small text-muted">
                  Loading your pay…
                </p>
              )}
            </div>
          ) : p.claims.length === 0 ? (
            due.length > 0 ? (
              <Empty>Get the payday above first. It then shows up here to claim.</Empty>
            ) : (
              <div className="space-y-4">
                <Empty title="No pay to claim yet">
                  When a business pays you, it shows up here.
                </Empty>
                {showId && <SaveEzIdCard uid={account.me?.profile.uid} wallet={me} database={account.session.configured} />}
              </div>
            )
          ) : (
            <div className="space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-caption font-medium text-muted">Ready to claim{claims.length > 1 ? `, ${claims.length} paydays in total ${fmtUsdc(p.totalClaimable)} ${CASH.symbol}` : ""}</div>
                  <div className="figure mt-1 break-words text-display-2 text-ink">
                    <Money value={amount} prefix="" dimCents static /> <span className="text-subhead text-muted">{CASH.symbol}</span>
                  </div>
                  <div className="mt-1 text-caption text-muted">Payroll run #{claim.runId.toString()}</div>
                </div>
                {claims.length > 1 && (
                  // Every payday with pay in it, oldest first. Many of them scroll inside their own box.
                  <div className="max-h-40 min-w-0 max-w-full overflow-y-auto" tabIndex={0} role="group" aria-label={`Pay to claim, oldest first, ${claims.length} paydays`}>
                    <div className="flex flex-wrap gap-1.5">
                      {claims.map((c) => (
                        <Chip key={c.runId.toString()} active={c.runId === claim.runId} onClick={() => setPickedRun(c.runId)}>
                          #{c.runId.toString()} · {fmtUsdc(c.amount)}
                        </Chip>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <SplitPicker key={pickerKey} value={split} onChange={setSplit} assets={ASSETS} onBadShare={setShareBad} />

              <div className="grid gap-5 sm:grid-cols-2">
                {investing && (
                  <Segmented
                    label="How often"
                    value={frequency}
                    onChange={setFrequency}
                    options={[
                      { value: "once", label: "Just this payday" },
                      { value: "always", label: "Every payday" },
                    ]}
                  />
                )}
                <Field
                  label="Send the cash part to"
                  placeholder={me ?? "0x…"}
                  value={recipient}
                  spellCheck={false}
                  onChange={(e) => setRecipient(e.target.value)}
                  tip="Leave it empty to use your connected wallet. Any wallet works."
                  hint={recipient && !isAddress(recipient.trim()) ? <span className="text-danger">Not a valid address.</span> : undefined}
                />
              </div>

              {emergency && (
                <Notice tone="warn">
                  <strong className="font-semibold">Emergency rule active.</strong> {fmtPct(emergencyBps)} of this pay buys {emergency.asset.name} for
                  that loan&apos;s collateral (health at or below {fmtHealth(emergency.threshold)}), so other choices are skipped.
                </Notice>
              )}
              {legs
                .filter((l) => l.pos.transfersPaused)
                .map((l) => (
                  <Notice key={l.pos.asset.symbol} tone="warn">
                    {l.pos.asset.symbol} transfers are paused by the issuer for now. That part is paid to you in {CASH.symbol}, and nothing is lost.
                  </Notice>
                ))}

              <div className="space-y-4">
                {!emergency && legs.length > 0 && (
                  <SplitBar
                    parts={[
                      { key: "cash", value: Number(amount - sipUsdc), color: "var(--split-4)", label: "Cash" },
                      ...legs.map((l, i) => ({ key: l.pos.asset.symbol, value: Number(l.usdc), color: splitColor(i), label: l.pos.asset.name })),
                    ]}
                  />
                )}
                <ReviewPanel
                  title="You get"
                  items={review}
                  note={
                    freq === "always" && invests
                      ? "Saved as your payday plan: later paydays use the same split until you turn it off."
                      : invests || emergency
                        ? `A buy that cannot fill at its minimum is paid to you in ${CASH.symbol} instead.`
                        : undefined
                  }
                />
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <Button
                    size="lg"
                    className="w-full sm:w-auto"
                    disabled={!viewer.canAct || claimBlocked || needsAsset || shareBad || busy || !isAddress(to) || gate.kind !== "go"}
                    onClick={submit}
                  >
                    Claim {fmtUsdc(amount)} {CASH.symbol}
                  </Button>
                  {shareBad ? (
                    <p className="min-w-0 flex-1 basis-60 text-caption font-medium text-warn">Fix the share above, or claim it all as cash.</p>
                  ) : needsAsset ? (
                    <p className="text-caption text-muted">Choose at least one stock or fund for the invested share, or set it to None.</p>
                  ) : claimBlocked ? (
                    <p className="text-caption font-medium text-warn">Investing part of your pay is off for now. Set the share to None to claim it all as cash.</p>
                  ) : gateReason ? (
                    <p className="min-w-0 flex-1 basis-60 text-caption font-medium text-warn" role="status">
                      {gateReason}
                    </p>
                  ) : null}
                  {(shareBad || (gateReason && !claimBlocked && !needsAsset)) && (
                    <Button variant="secondary" disabled={busy || !isAddress(to)} onClick={takeAsCash}>
                      Take it all as cash
                    </Button>
                  )}
                </div>
                {staleNote && !shareBad && <p className="text-caption text-muted">{staleNote}</p>}
                <TxStatus state={claimTx.state} />
              </div>
            </div>
          )}
        </Card>
      )}

      {p.sipPlan.length > 0 && (
        <Card title="Your payday plan" tip="Each claim with Every payday uses this split. Claiming with Just this payday or None leaves it as it is.">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <ul className="flex flex-wrap gap-x-4 gap-y-2">
              {p.sipPlan.map((leg) => {
                const a = assetByToken(leg.asset);
                return a ? (
                  <li key={a.symbol} className="inline-flex items-center gap-2 text-small text-ink">
                    <AssetIcon asset={a} size={20} /> {fmtPct(leg.bps)} into {a.name}
                  </li>
                ) : null;
              })}
            </ul>
            <Button variant="secondary" size="sm" disabled={!viewer.canAct || busy} onClick={turnOffPlan}>
              Turn off
            </Button>
          </div>
          <TxStatus state={planTx.state} />
        </Card>
      )}

      {p.schedulesPayingMe.length > 0 && (
        <Card title="Your recurring pay">
          <ul className="divide-y divide-line">
            {p.schedulesPayingMe.map((s) => (
              <li key={s.id.toString()} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <div className="text-small font-medium text-ink">
                    {names.display(s.employer)} · {scheduleName(s.interval, intervalLabel)}
                  </div>
                  <div className="text-caption text-muted">
                    {s.active ? `Next payday ${until(s.nextPayAt, now)}` : <span className="text-warn">Paused by the employer</span>}
                  </div>
                </div>
                <div className="text-small tabular-nums text-ink">
                  {fmtUsdc(s.mine)} {CASH.symbol}
                  <InfoTip label="Per payday">Your pay on each payday of this schedule, before you choose any share to invest.</InfoTip>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {me && <PrivateCollect p={p} address={me} canAct={viewer.canAct} />}
      <PrivateRecords address={me} role="member" />
    </>
  );
}
