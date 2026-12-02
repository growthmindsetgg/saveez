"use client";

import { PrivateCollect, PrivateRecords } from "@/components/private-collect";
import { useEffect, useState } from "react";
import { isAddress } from "viem";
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
import { ADDR, ASSETS, CASH, SIP_FEE_BPS, assetByToken, type Address } from "@/lib/contracts";
import { assetForUsdc, fmtAsset, fmtHealth, fmtPct, fmtUsdc, intervalLabel, shortAddr, until } from "@/lib/format";
import { useAccountState, useNames } from "@/lib/useAccount";
import { PaydayTeams, SaveEzIdCard } from "@/components/business/invitations";
import { usePortfolio } from "@/lib/usePortfolio";
import { useTx, type Call } from "@/lib/useTx";
import { BRAND } from "@/lib/brand";
import { guideHref } from "@/lib/guide";
import { SplitPicker } from "@/components/split-picker";
import { splitToBps, type Split } from "@/lib/split";

/** The fee only applies to the "every payday" plan; a one-time choice is free (Payroll.sol). */
const feeOn = (usdc: bigint, recurring: boolean) => (recurring ? (usdc * SIP_FEE_BPS) / 10_000n : 0n);

/** Least amount to accept for a SIP line: the reference price minus any fee, with 1% room. */
function minOut(usdc: bigint, price: bigint | undefined, decimals: number, recurring: boolean) {
  if (!price) return 0n;
  const net = usdc - feeOn(usdc, recurring);
  return (assetForUsdc(net, price, decimals) * 99n) / 100n;
}

type Frequency = "once" | "always";
/** Investing part of a payday is optional and starts at None (audit PY-1, DECISIONS 9). */
const NO_SHARE: Split = { pct: 0, symbols: [] };

export default function PayPage() {
  const viewer = useViewer();
  const p = usePortfolio(viewer.address);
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
  const [runIndex, setRunIndex] = useState(0);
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

  const claim = p.claims[Math.min(runIndex, Math.max(0, p.claims.length - 1))];
  const amount = claim?.amount ?? 0n;
  // The untouched saved plan is used as stored (no re-rounding); anything picked here goes through splitToBps.
  const plan = !chosen && savedPlan ? { symbols: savedPlan.symbols, bps: savedPlan.bps } : splitToBps(split);
  const to = recipient.trim() || me || "";
  const due = p.schedulesPayingMe.filter((s) => s.active && now > 0 && s.nextPayAt <= now);

  const legs = plan.symbols
    .map((sym, i) => ({ pos: p.positions.find((x) => x.asset.symbol === sym)!, bps: plan.bps[i] }))
    .filter((l) => !!l.pos)
    .map((l) => {
      const usdc = (amount * BigInt(l.bps)) / 10_000n;
      const fee = feeOn(usdc, freq === "always");
      return {
        ...l,
        usdc,
        fee,
        est: l.pos.price ? assetForUsdc(usdc - fee, l.pos.price, l.pos.asset.decimals) : 0n,
        min: minOut(usdc, l.pos.price, l.pos.asset.decimals, freq === "always"),
      };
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

  async function submit() {
    if (!claim) return;
    // The jurisdiction check runs at send time in useTx (lib/tx-eligibility.ts): a claim that buys or
    // saves a plan needs the attestation and an allowed country; a cash claim always goes through.
    // One minimum per line, always (Payroll v2 refuses anything else with LengthMismatch, audit L-05).
    // With the emergency rule active the contract ignores these for the emergency buy and computes its
    // own minimum on chain from a fresh oracle price and the rule's slippage.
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
    await claimTx.run(calls, "Pay claimed.");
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

  const memberships = account.me?.memberships ?? [];
  const showId = viewer.canAct && (!account.session.configured || (account.session.signedIn && memberships.length === 0));

  return (
    <>
      <PageHeader
        title="Payday"
        lead="Claim your pay. Investing part of it is optional."
        aside={
          <a href={guideHref("employees")} className="hit text-caption font-semibold text-ink hover:text-brand-ink">
            How payday works
          </a>
        }
      />

      {!me && <Notice>Connect a wallet to see your pay.</Notice>}
      <EligibilityNotice address={viewer.canAct ? me : undefined} attested={elig.attested} geoBlocked={elig.geoBlocked} />

      <PaydayTeams show={!!me && viewer.canAct} idWhenEmpty={false} />

      {due.length > 0 && (
        <Card title="Pay ready for you" tip="Moves a due payday into Claim. If paydays were missed, one payday is paid and the schedule moves on to its next date; ask your employer about any back pay.">
          <ul className="divide-y divide-line">
            {due.map((s, i) => (
              <li key={s.id.toString()} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <div className="text-small font-medium text-ink">
                    {intervalLabel(s.interval)} pay from {names.display(s.employer)}
                  </div>
                  <div className="figure mt-0.5 text-subhead text-ink">
                    {fmtUsdc(s.mine)} {CASH.symbol}
                  </div>
                </div>
                <Button variant={!claim && i === 0 ? "primary" : "ink"} disabled={!viewer.canAct || busy} onClick={() => release(s.id)}>
                  Get this payday
                </Button>
              </li>
            ))}
          </ul>
          <TxStatus state={releaseTx.state} />
        </Card>
      )}

      {me && (
        <Card title="Claim your pay">
          {p.claims.length === 0 ? (
            due.length > 0 ? (
              <Empty>Get the payday above first. It then shows up here to claim.</Empty>
            ) : (
              <div className="space-y-4">
                <Empty title="No pay to claim yet">
                  When a business pays you, your pay shows up here. You choose then whether to invest part of it.
                </Empty>
                {showId && <SaveEzIdCard uid={account.me?.profile.uid} wallet={me} database={account.session.configured} />}
              </div>
            )
          ) : (
            <div className="space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-caption font-medium text-muted">Ready to claim</div>
                  <div className="figure mt-1 break-words text-display-2 text-ink">
                    <Money value={amount} prefix="" dimCents static /> <span className="text-subhead text-muted">{CASH.symbol}</span>
                  </div>
                  <div className="mt-1 text-caption text-muted">Payroll run #{claim.runId.toString()}</div>
                </div>
                {p.claims.length > 1 && (
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Pay to claim">
                    {p.claims.slice(0, 6).map((c, i) => (
                      <Chip key={c.runId.toString()} active={i === runIndex} onClick={() => setRunIndex(i)}>
                        #{c.runId.toString()} · {fmtUsdc(c.amount)}
                      </Chip>
                    ))}
                  </div>
                )}
              </div>

              <SplitPicker value={split} onChange={setSplit} assets={ASSETS} />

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
                  <Button size="lg" className="w-full sm:w-auto" disabled={!viewer.canAct || claimBlocked || needsAsset || busy || !isAddress(to)} onClick={submit}>
                    Claim {fmtUsdc(amount)} {CASH.symbol}
                  </Button>
                  {needsAsset ? (
                    <p className="text-caption text-muted">Choose at least one stock or fund for the invested share, or set it to None.</p>
                  ) : claimBlocked ? (
                    <p className="text-caption font-medium text-warn">Investing part of your pay is off for now. Set the share to None to claim it all as cash.</p>
                  ) : null}
                </div>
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
                    {names.display(s.employer)} · {intervalLabel(s.interval)}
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
