"use client";

import { LaunchingSoon } from "@/components/app/launching-soon";
import { AssetSelect } from "@/components/asset-select";
import { LearnMore } from "@/components/learn-more";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { useViewer } from "@/components/providers";
import { useAccountState } from "@/lib/useAccount";
import {
  AddressLink,
  AssetIcon,
  Badge,
  Card,
  DimCents,
  Field,
  HealthMeter,
  LabelTip,
  Notice,
  PageHeader,
  RealBadge,
  Row,
  Stat,
  cx,
} from "@/components/ui";
import { apyPpm } from "@/lib/basket";
import { ADDR, BORROWABLE, BORROW_FEE_BPS, EXPLORER, SIP_FEE_BPS, feeLabel } from "@/lib/contracts";
import { WAD, ago, assetValue, fmtAsset, fmtPct, fmtPrice, fmtUsdc, parseUsdc } from "@/lib/format";
import { usePortfolio } from "@/lib/usePortfolio";
import { BRAND } from "@/lib/brand";
import { CASH, IS_TESTNET, NETWORK_NAME } from "@/lib/network";

const GAPS = [0, 10, 20, 30];

/** Where the reference price comes from, in words (a settable test feed on testnet, never "Chainlink" there). */
const PRICE_SOURCE = IS_TESTNET ? "test price feed" : "Chainlink feed";

function status(health: number) {
  if (!isFinite(health)) return { label: "No loan", tone: "text-muted" };
  if (health < 1) return { label: "Can be liquidated", tone: "text-danger" };
  if (health < 1.25) return { label: "Close to liquidation", tone: "text-warn" };
  return { label: "Healthy", tone: "text-grow" };
}

/** Dollars with thousands separators and two decimals, for display only. */
const usd2 = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A folded section for reference details (addresses, price freshness), read only when wanted (audit BR-6). */
function Folded({ title, badge, children }: { title: string; badge?: ReactNode; children: ReactNode }) {
  return (
    <details className="group rounded-lg border border-line bg-surface">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-4 py-3 sm:px-6 [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-subhead font-semibold text-ink">{title}</span>
          {badge}
        </span>
        <svg aria-hidden viewBox="0 0 20 20" className="h-4 w-4 shrink-0 text-ink transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none">
          <path d="M5 7.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" />
        </svg>
      </summary>
      <div className="border-t border-line px-4 py-3 sm:px-6 sm:pb-5">{children}</div>
    </details>
  );
}

function RiskPageInner() {
  const personal = useAccountState().mode === "personal";
  const viewer = useViewer();
  const p = usePortfolio(viewer.address);
  const [symbol, setSymbol] = useState(BORROWABLE[0].symbol);
  const [simCollateral, setSimCollateral] = useState("1000");
  const [simLoan, setSimLoan] = useState("300");
  const [customGap, setCustomGap] = useState(40);
  const [now, setNow] = useState(0);

  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    tick();
    const id = setInterval(tick, 10_000);
    return () => clearInterval(id);
  }, []);

  const pos = p.positions.find((x) => x.asset.symbol === symbol) ?? p.positions[0];
  const asset = pos.asset;
  const price = pos.price ?? 0n;
  const hasLoan = pos.debt > 0n;
  const lltv = Number(asset.lltv) / 1e18;
  // Morpho's liquidation bonus for this limit: min(15%, 1 / (1 - 0.3 * (1 - limit)) - 1)
  const bonusPct = Math.min(15, (1 / (1 - 0.3 * (1 - lltv)) - 1) * 100);

  // Real position if there is a loan, otherwise the example the visitor types in.
  const collateralValue = hasLoan ? assetValue(pos.collateral, price, asset.decimals) : parseUsdc(simCollateral);
  const debt = hasLoan ? pos.debt : parseUsdc(simLoan);
  const maxDebt = (collateralValue * asset.lltv) / WAD;
  const borrowLimit = (maxDebt * p.borrowCapBps) / 10_000n;
  const health = debt > 0n ? Number((maxDebt * 10_000n) / debt) / 10_000 : Infinity;
  const ltv = collateralValue > 0n ? Number((debt * 10_000n) / collateralValue) / 100 : 0;
  const liquidationPrice = isFinite(health) && health > 0 ? Number(price) / 1e8 / health : 0;
  const dropToLiquidation = isFinite(health) ? Math.max(0, (1 - 1 / health) * 100) : 100;
  const defaultSurvives = (1 - Number(p.borrowCapBps) / 10_000) * 100;
  // Morpho compounds every second, so the APY (not the simple rate) is the real yearly cost.
  const morphoApy = pos.ratePerSecond !== undefined ? apyPpm(pos.ratePerSecond) / 10_000 : undefined;
  const feePct = Number(BORROW_FEE_BPS) / 100;
  const apy = morphoApy !== undefined ? morphoApy + feePct : undefined;
  const yearlyCost = apy !== undefined ? (Number(debt) / 1e6) * (apy / 100) : undefined;

  const scenario = (gapPct: number) => {
    const h = health * (1 - gapPct / 100);
    const value = Math.floor((Number(collateralValue) / 1e6) * (1 - gapPct / 100) * 100) / 100;
    return { gapPct, health: h, value, price: (Number(price) / 1e8) * (1 - gapPct / 100), ...status(h) };
  };

  return (
    <>
      <PageHeader
        crumb={
          <>
            <Link href="/borrow" className="hit hover:text-ink">
              Borrow
            </Link>
            <span aria-hidden>/</span>
            <b className="font-medium text-ink">Risk</b>
          </>
        }
        title="Risk"
        lead="What could happen to a loan, what it costs, and how to keep it safe."
      />

      <div className="max-w-md">
        <AssetSelect label="Collateral asset" assets={BORROWABLE} value={symbol} onChange={setSymbol} />
        <p className="mt-2 text-caption text-muted">
          <LabelTip label="One loan per asset" tip="Each asset is its own loan. Pick one to see its numbers." />
        </p>
      </div>

      {/* Reading order (audit BR-6): the loan, then what a price gap does to it, then cost and limits. */}
      <Card title="Your loan">
        <p className="text-small text-muted">
          {hasLoan
            ? `Showing your position: ${fmtAsset(pos.collateral, asset.decimals)} ${asset.symbol} locked as collateral.`
            : `You have no loan against ${asset.name}. The numbers below use the example you type in.`}
        </p>
        {!hasLoan && (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Example: collateral worth" inputMode="decimal" suffix={CASH.symbol} value={simCollateral} onChange={(e) => setSimCollateral(e.target.value)} />
            <Field label="Example: amount borrowed" inputMode="decimal" suffix={CASH.symbol} value={simLoan} onChange={(e) => setSimLoan(e.target.value)} />
          </div>
        )}
        <div className="mt-6 grid grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-4">
          <Stat label="Loan" value={<DimCents text={`$${fmtUsdc(debt)}`} />} />
          <Stat label="Collateral value" value={<DimCents text={`$${fmtUsdc(collateralValue)}`} />} />
          <Stat
            label="Health"
            tip="How safe the loan is. At 1.00, part of the collateral can be sold to repay it."
            tone={!isFinite(health) ? undefined : health < 1 ? "danger" : health < 1.25 ? "warn" : "grow"}
            value={isFinite(health) ? health.toFixed(2) : "No loan"}
            hint="Liquidation at 1.00"
          />
          <Stat
            label="Loan to value"
            tip="Your loan as a share of your collateral's value."
            value={`${ltv.toFixed(1)}%`}
            hint={`Liquidation starts at ${(lltv * 100).toFixed(1)}%`}
          />
        </div>
        <div className="mt-6">
          <HealthMeter health={isFinite(health) ? health : undefined} />
        </div>
        {debt > 0n && (
          <p className="mt-4 text-small text-ink-soft">
            This loan survives a price fall of up to <span className="figure text-ink">{dropToLiquidation.toFixed(1)}%</span>. To make it safer, repay any
            amount or lock more collateral on Borrow. There is no repayment date.
          </p>
        )}
      </Card>

      <Card
        flush
        title="Stress test: price gap"
        tip="Stock markets close at night and at weekends, and the token's price feed pauses with them. Prices can reopen much lower in one step."
      >
        <div className="mt-3 overflow-x-auto border-t border-line">
          <table className="dtable min-w-[32rem]">
            <thead>
              <tr>
                <th scope="col">Price gap</th>
                <th scope="col" className="r">
                  New price
                </th>
                <th scope="col" className="r">
                  Collateral value
                </th>
                <th scope="col" className="r">
                  Health
                </th>
                <th scope="col" className="r">
                  Result
                </th>
              </tr>
            </thead>
            <tbody>
              {[...GAPS, customGap].map((g, i) => {
                const s = scenario(g);
                return (
                  <tr key={i}>
                    <td className="font-medium">
                      {g === 0 ? "Today" : `Down ${g}%`}
                      {i === GAPS.length && <span className="ml-1 text-caption font-normal text-muted">(your pick)</span>}
                    </td>
                    <td className="r">${usd2(s.price)}</td>
                    <td className="r">${usd2(s.value)}</td>
                    <td className="r">{isFinite(s.health) ? s.health.toFixed(2) : "No loan"}</td>
                    <td className={cx("r font-medium", s.tone)}>{s.label}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="border-t border-line px-4 py-4 sm:px-6">
          <div className="flex items-baseline justify-between">
            <label htmlFor="gap" className="text-small text-ink-soft">
              Try your own gap
            </label>
            <span className="figure text-title text-ink">Down {customGap}%</span>
          </div>
          <input id="gap" type="range" min={0} max={80} step={1} value={customGap} onChange={(e) => setCustomGap(Number(e.target.value))} className="mt-2 h-11 w-full" />
        </div>
      </Card>

      <div className="grid gap-4 sm:gap-6 lg:grid-cols-2 lg:items-start">
        {/* Cost and limits in one card (audit BR-6). */}
        <Card title="Cost and limits">
          <Row
            label="Borrow rate"
            tip={`Morpho's rate is set by the market and goes to lenders. The ${BRAND.name} fee is a fixed yearly share of the loan, paid before the loan when you repay.`}
          >
            {apy !== undefined ? `${apy.toFixed(2)}% a year, variable` : "…"}
          </Row>
          <Row label="Morpho interest, compounding">{morphoApy !== undefined ? `${morphoApy.toFixed(2)}%` : "…"}</Row>
          <Row label={`${BRAND.name} fee`}>{BORROW_FEE_BPS > 0n ? `${feeLabel(BORROW_FEE_BPS)} a year, paid when you repay` : "None"}</Row>
          <Row label="Cost of this loan">{yearlyCost !== undefined ? `About $${usd2(yearlyCost)} a year` : "…"}</Row>
          <Row
            label="Borrow limit"
            tip={`You start at half the market maximum, room for a ${defaultSurvives.toFixed(0)}% fall. You can raise it to 85%.`}
          >
            ${fmtUsdc(borrowLimit)} <span className="text-muted">({fmtPct(p.borrowCapBps)} of max)</span>
          </Row>
          <Row label="Max before liquidation">${fmtUsdc(maxDebt)}</Row>
          <Row label="Market cash" tip={`${CASH.symbol} the market can lend right now.`}>
            ${fmtUsdc(pos.liquidity)}
          </Row>
          <Row label={`${BRAND.name} fee on recurring buys`}>{feeLabel(SIP_FEE_BPS)}, fixed</Row>
        </Card>

        <div className="grid gap-4 sm:gap-6">
          <Card title="Liquidation">
            <Row label={`${asset.name} price now`}>${fmtPrice(pos.price)}</Row>
            <Row label="Liquidation price">{debt > 0n ? `$${usd2(liquidationPrice)}` : "No loan"}</Row>
            <Row label="Price drop that triggers it">{debt > 0n ? `${dropToLiquidation.toFixed(1)}%` : "No loan"}</Row>
            <Row label="Liquidation penalty" tip="Extra collateral a liquidator takes when your loan is liquidated.">
              About {bonusPct.toFixed(1)}%
            </Row>
            <p className="mt-3 text-caption text-warn">
              At the liquidation price, part of your collateral can be sold to repay the loan, without notice. Repaying some or locking more before then keeps
              it safe.
            </p>
          </Card>

          <Card title="Ways to keep a loan safe">
            <ul className="grid gap-2 text-small text-ink-soft">
              <li>Repay any amount on Borrow, at any time. No penalty and no repayment date.</li>
              {personal ? (
                <li>Lock more of this asset, for example after a recurring buy. New buys stay free until you lock them.</li>
              ) : (
                <>
                  <li>Lock each payday share of this asset. New buys stay free until you lock them.</li>
                  <li>Turn on the emergency rule (optional): when health is low, a share of your next salary buys more collateral.</li>
                </>
              )}
            </ul>
          </Card>
        </div>
      </div>

      <Card title="Stress test: paused transfers" tip="The issuer can pause token transfers, for example during a corporate action.">
        <Row label={`${asset.symbol} transfers right now`}>
          {pos.transfersPaused === undefined ? "…" : pos.transfersPaused ? <span className="text-warn">Paused by the issuer</span> : <span className="text-grow">Working</span>}
        </Row>
        <div className="mt-4 grid gap-6 sm:grid-cols-2">
          <div>
            <h3 className="text-small font-semibold text-grow">Still works during a pause</h3>
            <ul className="mt-2 grid gap-1.5 text-small text-ink-soft">
              <li>Repaying your loan (it only moves {CASH.symbol})</li>
              {!personal && <li>Claiming salary: that asset&apos;s share is skipped and paid in {CASH.symbol}</li>}
              <li>Borrowing more against collateral already locked</li>
            </ul>
          </div>
          <div>
            <h3 className="text-small font-semibold text-danger">Does not work during a pause</h3>
            <ul className="mt-2 grid gap-1.5 text-small text-ink-soft">
              <li>Adding collateral, so {personal ? "new buys" : "payday"} cannot make the loan safer</li>
              <li>Withdrawing the asset</li>
              <li>Buying it {personal ? "with a recurring plan" : "with a share of pay or a recurring plan"}</li>
            </ul>
          </div>
        </div>
        <div className="mt-4">
          <Notice tone="danger">
            <strong className="font-semibold">Worst case:</strong> a pause during a price fall. Liquidation can follow the moment transfers resume.
            Repaying {CASH.symbol} still works.
          </Notice>
        </div>
      </Card>

      {/* Reference details, folded (audit BR-6). */}
      <div className="grid gap-4 sm:gap-6 lg:grid-cols-2 lg:items-start">
        <Folded title="Price freshness">
          <p className="pb-2 text-caption text-muted">
            {IS_TESTNET
              ? "On the test network, prices come from test price feeds that the team moves by hand, so they can be old."
              : "Robinhood stock prices freeze while markets are closed (nights, weekends, holidays). Treat health as stale then."}
          </p>
          <Row label={`${asset.name} reference price`}>${fmtPrice(pos.price)}</Row>
          <Row label="Last updated">{pos.priceUpdatedAt !== undefined && now ? ago(pos.priceUpdatedAt, now) : "…"}</Row>
          <Row label="Market status">
            {pos.feedFrozen === undefined ? "…" : pos.feedFrozen ? <span className="text-warn">Closed, price is frozen</span> : <span className="text-grow">Open</span>}
          </Row>
        </Folded>

        {/* Testnet honesty (audit BR-1): the markets there are test markets, so never "Real". */}
        <Folded title="Market" badge={IS_TESTNET ? <Badge tone="warn">Test deployment</Badge> : <RealBadge>Real Morpho contracts</RealBadge>}>
          <p className="pb-2 text-caption text-muted">
            Your vault borrows directly from this Morpho market. Its oracle reads the token&apos;s {PRICE_SOURCE}.
            {IS_TESTNET ? " On the test network this is a test market with test money." : ""}
          </p>
          <Row label="Lending protocol">
            Morpho on {NETWORK_NAME} <AddressLink address={ADDR.morpho} />
          </Row>
          <Row label="Market">
            <span className="inline-flex items-center gap-2">
              <AssetIcon asset={asset} size={16} />
              {asset.symbol} / {CASH.symbol}
            </span>
          </Row>
          <Row label="Market id">
            <span className="break-all font-mono text-caption">{asset.marketId}</span>
          </Row>
          <Row label="Liquidation LTV" tip="The loan to value at which liquidation starts.">
            {(lltv * 100).toFixed(1)}%
          </Row>
          <Row label="Interest rate model">Morpho adaptive curve</Row>
          <Row label="Collateral token">
            <AddressLink address={asset.token} />
          </Row>
          <Row label="Loan token">
            {CASH.symbol} <AddressLink address={ADDR.usdc} />
          </Row>
          <Row label={`${BRAND.name} adapter`}>
            <AddressLink address={asset.adapter} />
          </Row>
        </Folded>
      </div>

      <p className="text-caption text-muted">
        <LearnMore href="/docs#borrowing">How borrowing works</LearnMore> ·{" "}
        <LearnMore href="/docs#contracts">All addresses</LearnMore> · Verify on{" "}
        <a className="hit font-semibold text-brand-ink underline decoration-brand-ink/30 underline-offset-2 hover:decoration-brand-ink" href={EXPLORER} target="_blank" rel="noreferrer">
          the explorer
        </a>
      </p>
    </>
  );
}

export default function RiskPage() {
  if (BORROWABLE.length === 0) return <LaunchingSoon title="Risk" what="See how price moves affect a loan." />;
  return <RiskPageInner />;
}
