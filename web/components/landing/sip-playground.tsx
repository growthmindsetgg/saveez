"use client";

import { useId, useMemo, useState } from "react";
import { AssetIcon, Chip, Notice, Segmented } from "@/components/ui";

export type PlaygroundAsset = { symbol: string; name: string; icon: string };

type Freq = "week" | "month";

const RATES = [0, 6, 8, 10] as const;
const PER_YEAR: Record<Freq, number> = { week: 52, month: 12 };

const usd = (n: number, cents = false) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 })}`;

/**
 * Value at the end of each year for a fixed buy every period, compounding at an assumed yearly rate.
 * Each buy pays the recurring fee first (`feeBps`), so the line is after fees.
 */
function project(amount: number, freq: Freq, years: number, ratePct: number, feeBps: number) {
  const n = PER_YEAR[freq];
  const i = Math.pow(1 + ratePct / 100, 1 / n) - 1;
  const net = amount * (1 - feeBps / 10_000);
  const rows: { year: number; paid: number; value: number }[] = [];
  let value = 0;
  for (let y = 1; y <= years; y++) {
    for (let k = 0; k < n; k++) value = value * (1 + i) + net;
    rows.push({ year: y, paid: amount * n * y, value });
  }
  return rows;
}

const RANGE = "block h-11 w-full cursor-pointer";
const LABEL = "text-small font-medium text-ink";

/**
 * The landing calculator (DIRECTION-V3 7.2): one card, controls on the left, numbers and a two-bar
 * chart on the right (what you put in, hatched; the illustrated value, cobalt), ending on the warning.
 * Numbers update at once and never animate in.
 */
export function SipPlayground({ assets, feeBps, feeText }: { assets: PlaygroundAsset[]; feeBps: number; feeText: string }) {
  const uid = useId();
  // An SVG id that is safe inside url(#...): letters, digits, dashes only.
  const hatch = `hatch-${uid.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [symbol, setSymbol] = useState(assets[0]?.symbol ?? "");
  const [freq, setFreq] = useState<Freq>("week");
  const [amount, setAmount] = useState(25);
  const [years, setYears] = useState(5);
  const [rate, setRate] = useState<number>(8);

  const asset = assets.find((a) => a.symbol === symbol) ?? assets[0];
  const rows = useMemo(() => project(amount, freq, years, rate, feeBps), [amount, freq, years, rate, feeBps]);
  const last = rows[rows.length - 1];
  const buys = PER_YEAR[freq] * years;
  const fees = buys * amount * (feeBps / 10_000);

  const max = Math.max(...rows.map((r) => r.value), 1);
  const W = 600;
  const H = 220;
  const gap = rows.length > 20 ? 4 : 8;
  const bw = (W - gap * (rows.length - 1)) / rows.length;
  const unit = freq === "week" ? "week" : "month";

  return (
    <div className="grid min-w-0 overflow-hidden rounded-lg border border-line bg-surface shadow-sm lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
      {/* Controls */}
      <div className="min-w-0 space-y-6 p-5 sm:p-6">
        <fieldset>
          <legend className={LABEL}>Pick something to buy</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {assets.map((a) => (
              <Chip key={a.symbol} active={a.symbol === symbol} onClick={() => setSymbol(a.symbol)} className="pl-1.5">
                <AssetIcon icon={a.icon} size={24} />
                {a.name}
              </Chip>
            ))}
          </div>
        </fieldset>

        <div>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <label htmlFor={`${uid}-amt`} className={LABEL}>
              How much, how often
            </label>
            <div className="w-48">
              <Segmented
                value={freq}
                onChange={setFreq}
                ariaLabel="How often"
                options={[
                  { value: "week", label: "Weekly" },
                  { value: "month", label: "Monthly" },
                ]}
              />
            </div>
          </div>
          <div className="figure mt-3 text-display-2 text-ink" aria-hidden>
            {usd(amount)}
            <span className="ml-1 font-sans text-body font-medium tracking-normal text-muted">/ {unit}</span>
          </div>
          <input
            id={`${uid}-amt`}
            type="range"
            min={5}
            max={500}
            step={5}
            value={amount}
            onChange={(e) => setAmount(Number(e.target.value))}
            aria-valuetext={`${usd(amount)} every ${unit}`}
            className={RANGE}
          />
        </div>

        <div>
          <label htmlFor={`${uid}-yrs`} className={`${LABEL} flex items-baseline justify-between`}>
            For how long
            <span className="figure">
              {years} {years === 1 ? "year" : "years"}
            </span>
          </label>
          <input
            id={`${uid}-yrs`}
            type="range"
            min={1}
            max={30}
            step={1}
            value={years}
            onChange={(e) => setYears(Number(e.target.value))}
            aria-valuetext={`${years} ${years === 1 ? "year" : "years"}`}
            className={RANGE}
          />
        </div>

        <fieldset>
          <legend className={LABEL}>Assumed yearly growth</legend>
          <div className="mt-2 grid grid-cols-4 gap-2">
            {RATES.map((r) => (
              <Chip key={r} active={rate === r} onClick={() => setRate(r)} className="justify-center tabular-nums">
                {r}%
              </Chip>
            ))}
          </div>
          <p className="mt-2 text-caption text-muted">
            You choose the rate. It is the same for every asset and is not a forecast for {asset?.name ?? "any asset"}. 0% shows just what you put in.
          </p>
        </fieldset>
      </div>

      {/* Result */}
      <div className="min-w-0 border-t border-line p-5 sm:p-6 lg:border-l lg:border-t-0">
        <div className="flex items-center gap-2.5 text-small font-medium text-ink-soft">
          {asset && <AssetIcon icon={asset.icon} size={24} />}
          <span className="min-w-0">
            {usd(amount)} every {unit} into {asset?.name}, for {years} {years === 1 ? "year" : "years"}
          </span>
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-4">
          <div className="min-w-0">
            <dt className="text-caption font-medium text-muted">You put in</dt>
            <dd className="figure mt-1 break-words text-title text-ink sm:text-display-2">{usd(last.paid)}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-caption font-medium text-muted">Illustrated value at {rate}%</dt>
            <dd className="figure mt-1 break-words text-title text-ink sm:text-display-2">{usd(last.value)}</dd>
          </div>
        </dl>
        <p className="mt-2 text-caption text-muted tabular-nums">
          After {usd(fees, true)} in fees ({feeText} on each recurring buy, {buys.toLocaleString("en-US")} buys). Prices can also fall.
        </p>

        <figure className="mt-6">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            className="block h-44 w-full sm:h-56"
            role="img"
            aria-label={`Bar chart, one bar per year. After year ${years}: put in ${usd(last.paid)}, illustrated value ${usd(last.value)}.`}
          >
            <defs>
              <pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="6" height="6" fill="var(--data-5)" />
                <line x1="0" y1="0" x2="0" y2="6" stroke="var(--data-3)" strokeWidth="2" />
              </pattern>
            </defs>
            {[0.25, 0.5, 0.75].map((g) => (
              <line key={g} x1={0} x2={W} y1={H - H * g} y2={H - H * g} stroke="var(--chart-grid)" strokeWidth={1} strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
            ))}
            {rows.map((r, idx) => {
              const x = idx * (bw + gap);
              const half = Math.max(1, (bw - 2) / 2);
              const total = (r.value / max) * H;
              const paid = (r.paid / max) * H;
              return (
                <g key={r.year}>
                  <rect x={x} y={H - paid} width={half} height={paid} fill={`url(#${hatch})`} />
                  <rect x={x + half + 2} y={H - total} width={half} height={total} fill="var(--data-1)" />
                </g>
              );
            })}
          </svg>
          <figcaption className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-caption text-muted">
            <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <svg aria-hidden width="12" height="12" viewBox="0 0 12 12" className="rounded-xs">
                  <rect width="12" height="12" fill={`url(#${hatch})`} />
                </svg>{" "}
                You put in
              </span>
              <span className="inline-flex items-center gap-1.5">
                <i aria-hidden className="h-3 w-3 rounded-xs bg-data-1" /> Illustrated value
              </span>
            </span>
            <span className="tabular-nums">Year 1 to {years}</span>
          </figcaption>
        </figure>

        <div className="mt-6">
          <Notice tone="warn">Illustration, not a promise. Past returns do not predict future returns. Not investment advice.</Notice>
        </div>
      </div>
    </div>
  );
}
