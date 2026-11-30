"use client";

import { LaunchingSoon } from "@/components/app/launching-soon";
import { AssetSelect } from "@/components/asset-select";
import { GeoNotice } from "@/components/geo-notice";
import { CollateralBasket, type Tab } from "@/components/collateral-basket";
import { useSearchParams } from "next/navigation";
import { Suspense, useState, type ReactNode } from "react";
import { useViewer } from "@/components/providers";
import { useAccountState } from "@/lib/useAccount";
import { Badge, Button, Card, Field, Notice, Row, Select, TxStatus } from "@/components/ui";
import { vaultAbi } from "@/lib/abis";
import { EMERGENCY_SLIPPAGE_BPS, emergencyRuleCall, emergencySlippageError } from "@/lib/actions";
import { ASSETS, BORROWABLE, CASH, assetByToken } from "@/lib/contracts";
import { fmtAsset, fmtHealth, fmtPct, fmtUsdc, parseAmount } from "@/lib/format";
import { usePortfolio, type Portfolio } from "@/lib/usePortfolio";
import { useTx } from "@/lib/useTx";

/** Reads ?tab=repay or ?tab=collateral so links can open the panel on that action. */
function BasketFromUrl({ p, head }: { p: Portfolio; head: ReactNode }) {
  const q = useSearchParams().get("tab");
  const tab: Tab = q === "repay" ? "repay" : q === "collateral" || q === "lock" ? "lock" : "borrow";
  return <CollateralBasket key={tab} p={p} head={head} initialTab={tab} />;
}

function BorrowPageInner() {
  const personal = useAccountState().mode === "personal";
  const viewer = useViewer();
  const p = usePortfolio(viewer.address);
  const tx = useTx();
  const me = viewer.address;
  const [symbol, setSymbol] = useState(ASSETS[0].symbol);
  const [ruleSymbol, setRuleSymbol] = useState(BORROWABLE[0].symbol);
  const [withdrawAmt, setWithdrawAmt] = useState("");
  const [share, setShare] = useState("50");
  const [threshold, setThreshold] = useState("1.5");
  // Payroll v2: how far below a fresh oracle price the emergency buy may fill (0.5% to 10%, default 1%;
  // below 0.5% the contract refuses the rule, delta audit D-C-06).
  const [ruleSlippage, setRuleSlippage] = useState(String(EMERGENCY_SLIPPAGE_BPS / 100));

  const pos = p.positions.find((x) => x.asset.symbol === symbol) ?? p.positions[0];
  const asset = pos.asset;
  const vault = p.vault;
  const totalHeld = pos.idle + pos.collateral;
  const withdraw = parseAmount(withdrawAmt, asset.decimals);
  const rule = p.emergencyRule;
  const ruleAsset = assetByToken(rule?.asset);
  const ruleToken = (BORROWABLE.find((a) => a.symbol === ruleSymbol) ?? BORROWABLE[0]).token;
  const ruleBps = Math.round(Number(share || "0") * 100);
  const slippageBps = /^\d{0,2}(\.\d{0,2})?$/.test(ruleSlippage.trim()) && ruleSlippage.trim() !== "" ? Math.round(Number(ruleSlippage) * 100) : -1;
  const slippageError = emergencySlippageError(slippageBps);
  const slippageOk = !slippageError;

  async function doWithdraw() {
    if (!vault || !me) return;
    const ok = await tx.run(
      [{ label: `Withdraw ${asset.name} to your wallet`, address: vault, abi: vaultAbi, functionName: "withdraw", args: [asset.token, withdraw, me] }],
      `${asset.name} sent to your wallet.`,
    );
    if (ok) setWithdrawAmt("");
  }

  const saveRule = (off: boolean) =>
    tx.run(
      [emergencyRuleCall(off ? null : { stock: ruleToken, bps: ruleBps, thresholdWad: BigInt(Math.round(Number(threshold) * 100)) * 10n ** 16n, slippageBps })],
      off ? "Emergency rule turned off." : "Emergency rule saved.",
    );

  const head = (
    <div className="fx-enter">
      <div className="mb-3 flex items-center gap-2 pt-1 text-xs text-muted sm:pt-3">
        Borrow <span aria-hidden>/</span> <b className="font-medium text-ink">{CASH.symbol} against your vault</b>
      </div>
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
        <h1 className="flex items-center gap-3.5 font-display text-[34px] leading-[0.95] tracking-[-0.01em] text-ink sm:text-[46px]">
          {CASH.symbol}
          <span className="h-[30px] w-0.5 bg-line-strong sm:h-[34px]" aria-hidden />
          <span className="text-muted">Your vault</span>
        </h1>
        <Badge>Variable rate</Badge>
      </div>
      <div className="mt-3">
        <GeoNotice />
      </div>
    </div>
  );

  return (
    <>
      {!me && (
        <>
          {head}
          <Notice>Connect a wallet to borrow.</Notice>
        </>
      )}

      {me && (
        <Suspense fallback={<CollateralBasket p={p} head={head} />}>
          <BasketFromUrl p={p} head={head} />
        </Suspense>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Take assets out" tip="Sends assets to your wallet. Locked assets are released only as far as your loan allows.">
          <AssetSelect
            label="Asset"
            assets={p.positions.map((x) => x.asset)}
            value={symbol}
            onChange={setSymbol}
            detail={(a) => {
              const debt = p.positions.find((x) => x.asset.symbol === a.symbol)?.debt ?? 0n;
              return debt > 0n ? <span className="text-warn">Loan ${fmtUsdc(debt)}</span> : null;
            }}
          />
          <div className="mt-3">
            <Row label="In your vault">
              {fmtAsset(pos.idle, asset.decimals)} free, {fmtAsset(pos.collateral, asset.decimals)} locked
            </Row>
            {pos.debt > 0n && (
              <Row label={`Loan against ${asset.name}`}>
                ${fmtUsdc(pos.debt)} · health {fmtHealth(pos.health)}
              </Row>
            )}
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end">
            <Field
              label={`Withdraw ${asset.name}`}
              inputMode="decimal"
              placeholder="0.0"
              suffix={asset.symbol}
              value={withdrawAmt}
              onChange={(e) => setWithdrawAmt(e.target.value)}
            />
            <Button variant="ghost" disabled={totalHeld === 0n} onClick={() => setWithdrawAmt(fmtAsset(totalHeld, asset.decimals, asset.decimals).replace(/,/g, ""))}>
              Max
            </Button>
            <Button variant="secondary" disabled={!viewer.canAct || !vault || withdraw === 0n || withdraw > totalHeld || tx.state.busy} onClick={doWithdraw}>
              Withdraw
            </Button>
          </div>
          {pos.debt > 0n && (
            <p className="mt-2 text-xs text-muted">With a loan open, you can withdraw only what the loan allows. Repay first to take everything.</p>
          )}
          <TxStatus state={tx.state} />
        </Card>

        {!personal && (
          <Card
            title="Emergency rule"
            tip="On payday, if this loan's health is at or below your threshold, this share of the salary buys its collateral. It acts only when a salary is claimed."
            badge={rule && ruleAsset ? <Badge tone={p.emergencyActive ? "warn" : "neutral"}>{p.emergencyActive ? "Active" : "Not triggered"}</Badge> : undefined}
          >
            {rule && ruleAsset && (
              <p className="mb-3 text-[13px] text-ink-soft">
                Rule: {ruleAsset.name} health ≤ {fmtHealth(rule.threshold)} → {fmtPct(rule.bps)} of salary, price limit {fmtPct(rule.slippageBps)}
              </p>
            )}
            <div className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_96px_110px]">
              <Select
                label="Protect the loan on"
                value={ruleSymbol}
                onChange={setRuleSymbol}
                options={BORROWABLE.map((a) => ({ value: a.symbol, label: a.name }))}
              />
              <Select
                label="Health at or below"
                value={threshold}
                onChange={setThreshold}
                options={[
                  { value: "1.25", label: "1.25 (late)" },
                  { value: "1.5", label: "1.50 (balanced)" },
                  { value: "2", label: "2.00 (early)" },
                ]}
              />
              <Field label="Salary share" inputMode="numeric" suffix="%" value={share} onChange={(e) => setShare(e.target.value)} />
              <Field
                label="Price limit"
                tip={`How far below a fresh reference price the emergency buy may fill, 0.5% to 10%. Below 0.5% the buy could never go through. If the price is too old (for example a stock on a weekend) or the market is further away, the buy is skipped and that share is paid to you in ${CASH.symbol} instead.`}
                inputMode="decimal"
                suffix="%"
                value={ruleSlippage}
                onChange={(e) => setRuleSlippage(e.target.value)}
                aria-invalid={!slippageOk}
                hint={slippageError ? <span className="font-semibold text-danger">{slippageError}</span> : undefined}
              />
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button disabled={!viewer.canAct || ruleBps <= 0 || ruleBps > 10000 || !slippageOk || tx.state.busy} onClick={() => saveRule(false)}>
                Save rule
              </Button>
              {rule && (
                <Button variant="secondary" disabled={!viewer.canAct || tx.state.busy} onClick={() => saveRule(true)}>
                  Turn off
                </Button>
              )}
            </div>
          </Card>
        )}
      </div>
    </>
  );
}

export default function BorrowPage() {
  if (BORROWABLE.length === 0) return <LaunchingSoon title="Borrow" what={`Borrow ${CASH.symbol} against your holdings instead of selling.`} />;
  return <BorrowPageInner />;
}
