"use client";

import { useId, useMemo, useState, type CSSProperties } from "react";
import { LevelChip, ProgressRing, StreakFlame, BadgeIcon } from "@/components/fx/game-ui";
import { AssetIcon } from "@/components/ui";
import { cx } from "@/components/styles";
import { BADGES, XP, levelFor, titleFor, xpFor, type GameInput } from "@/lib/game";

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

export function SipPlayground({ assets, feeBps, feeText }: { assets: PlaygroundAsset[]; feeBps: number; feeText: string }) {
  const uid = useId();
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

  // The gamified preview uses the same rules as the app (lib/game), as if every buy runs.
  const game: GameInput = { assetsHeld: 1, activePlans: 1, sipRuns: buys, streak: buys, vaultUsd: last.value, gifts: 0, borrowed: false, earning: false };
  const lvl = levelFor(xpFor(game));
  const unlocked = BADGES.filter((b) => b.earned(game));

  const max = Math.max(...rows.map((r) => r.value), 1);
  const W = 600;
  const H = 220;
  const gap = rows.length > 20 ? 4 : 8;
  const bw = (W - gap * (rows.length - 1)) / rows.length;
  const unit = freq === "week" ? "week" : "month";

  return (
    <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
      {/* Controls */}
      <div className="min-w-0 space-y-6 rounded-[18px] border-2 border-outline bg-surface p-4 shadow-hard-2 sm:p-6">
        <fieldset>
          <legend className="text-[13px] font-bold text-ink">1. Pick something to buy</legend>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {assets.map((a) => {
              const on = a.symbol === symbol;
              return (
                <button
                  key={a.symbol}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setSymbol(a.symbol)}
                  className={cx(
                    "press inline-flex min-h-11 items-center gap-2 rounded-[12px] border-2 border-outline pl-1.5 pr-3 text-[13px] font-bold",
                    on ? "bg-brand text-on-brand shadow-hard-1" : "bg-popover text-ink hover:bg-brand-soft",
                  )}
                >
                  <AssetIcon icon={a.icon} size={24} />
                  {a.name}
                </button>
              );
            })}
          </div>
        </fieldset>

        <div>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <label htmlFor={`${uid}-amt`} className="text-[13px] font-bold text-ink">
              2. How much, how often
            </label>
            <div role="radiogroup" aria-label="How often" className="inline-flex rounded-[12px] border-2 border-outline bg-sunken p-[3px]">
              {(["week", "month"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  role="radio"
                  aria-checked={freq === f}
                  onClick={() => setFreq(f)}
                  className={cx(
                    "min-h-11 rounded-[9px] px-3.5 text-[13px] font-bold transition-colors duration-200 sm:min-h-9",
                    freq === f ? "bg-ink text-canvas" : "text-muted hover:text-ink",
                  )}
                >
                  {f === "week" ? "Weekly" : "Monthly"}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-2 font-display text-[34px] leading-none tabular-nums" aria-hidden>
            {usd(amount)}
            <span className="ml-1 font-sans text-[14px] font-bold tracking-normal text-muted">/ {unit}</span>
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
          <label htmlFor={`${uid}-yrs`} className="flex items-baseline justify-between text-[13px] font-bold text-ink">
            3. For how long
            <span className="tabular-nums">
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
          <legend className="text-[13px] font-bold text-ink">4. Assumed yearly growth</legend>
          <div className="mt-2.5 grid grid-cols-4 gap-2">
            {RATES.map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={rate === r}
                onClick={() => setRate(r)}
                className={cx(
                  "press min-h-11 rounded-[12px] border-2 border-outline text-[14px] font-extrabold tabular-nums",
                  rate === r ? "bg-cobalt text-on-cobalt shadow-hard-1" : "bg-popover text-ink hover:bg-brand-soft",
                )}
              >
                {r}%
              </button>
            ))}
          </div>
          <p className="mt-2 text-[12px] leading-relaxed text-muted">
            You choose the rate. It is the same for every asset and is not a forecast for {asset?.name ?? "any asset"}. 0% shows just what you put in.
          </p>
        </fieldset>
      </div>

      {/* Result */}
      <div className="flex min-w-0 flex-col gap-4">
        <div className="rounded-[18px] border-2 border-outline bg-surface p-4 shadow-hard-2 sm:p-6">
          <div className="flex items-center gap-2.5 text-[13px] font-bold text-ink-soft">
            {asset && <AssetIcon icon={asset.icon} size={24} />}
            <span className="min-w-0">
              {usd(amount)} every {unit} into {asset?.name}, for {years} {years === 1 ? "year" : "years"}
            </span>
          </div>

          <dl className="mt-4 grid grid-cols-2 gap-4">
            <div className="min-w-0">
              <dt className="text-[12px] font-semibold text-muted">You put in</dt>
              <dd className="mt-1 truncate font-display text-[length:clamp(20px,5.6vw,30px)] leading-none tabular-nums">{usd(last.paid)}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[12px] font-semibold text-muted">Illustrated value at {rate}%</dt>
              <dd className="mt-1 truncate font-display text-[length:clamp(20px,5.6vw,30px)] leading-none text-brand-ink tabular-nums">{usd(last.value)}</dd>
            </div>
          </dl>
          <p className="mt-2 text-[12px] text-muted tabular-nums">
            After {usd(fees, true)} in fees ({feeText} on each recurring buy). Prices can also fall.
          </p>

          <figure className="mt-5">
            <svg
              viewBox={`0 0 ${W} ${H}`}
              preserveAspectRatio="none"
              className="block h-[180px] w-full sm:h-[220px]"
              role="img"
              aria-label={`Bar chart, one bar per year. After year ${years}: put in ${usd(last.paid)}, illustrated value ${usd(last.value)}.`}
            >
              {[0.25, 0.5, 0.75].map((g) => (
                <line key={g} x1={0} x2={W} y1={H - H * g} y2={H - H * g} stroke="var(--chart-grid)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
              ))}
              {rows.map((r, idx) => {
                const x = idx * (bw + gap);
                const total: CSSProperties = { transform: `scaleY(${r.value / max})` };
                const paid: CSSProperties = { transform: `scaleY(${Math.min(r.paid, r.value) / max})` };
                return (
                  <g key={r.year}>
                    <rect
                      x={x}
                      y={0}
                      width={bw}
                      height={H}
                      fill="var(--brand)"
                      stroke="var(--outline)"
                      strokeWidth={2}
                      vectorEffect="non-scaling-stroke"
                      className="origin-bottom transition-transform duration-300 ease-[var(--ease-out)] [transform-box:fill-box] motion-reduce:transition-none"
                      style={total}
                    />
                    <rect
                      x={x}
                      y={0}
                      width={bw}
                      height={H}
                      fill="var(--cobalt)"
                      stroke="var(--outline)"
                      strokeWidth={2}
                      vectorEffect="non-scaling-stroke"
                      className="origin-bottom transition-transform duration-300 ease-[var(--ease-out)] [transform-box:fill-box] motion-reduce:transition-none"
                      style={paid}
                    />
                  </g>
                );
              })}
              <line x1={0} x2={W} y1={H - 1} y2={H - 1} stroke="var(--outline)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            </svg>
            <figcaption className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[12px] font-semibold text-muted">
              <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="inline-flex items-center gap-1.5">
                  <i aria-hidden className="h-3 w-3 rounded-[3px] border-2 border-outline bg-cobalt" /> You put in
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <i aria-hidden className="h-3 w-3 rounded-[3px] border-2 border-outline bg-brand" /> Illustrated growth
                </span>
              </span>
              <span className="tabular-nums">
                Year 1 to {years}
              </span>
            </figcaption>
          </figure>

          <p className="mt-4 rounded-[12px] border-2 border-outline bg-warn-soft px-3.5 py-2.5 text-[12.5px] font-semibold leading-relaxed text-warn">
            Illustration, not a promise. Past returns do not predict future returns. Not investment advice.
          </p>
        </div>

        {/* Gamified preview */}
        <div className="rounded-[18px] border-2 border-outline bg-cobalt p-4 text-on-cobalt shadow-hard-2 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-bold">If every buy runs</span>
            <LevelChip level={lvl.level} title={titleFor(lvl.level)} />
          </div>
          <div className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-4">
            <div className="relative rounded-full bg-surface text-ink">
              <ProgressRing value={lvl.progress} size={84} label={`Progress to level ${lvl.level + 1}`}>
                <span className="text-[11px] font-extrabold leading-tight tabular-nums">
                  Lv {lvl.level + 1}
                  <br />
                  {Math.round(lvl.progress * 100)}%
                </span>
              </ProgressRing>
              <span key={buys} aria-hidden className="fx-float-up pointer-events-none absolute motion-reduce:hidden -top-3 right-0 rounded-[8px] border-2 border-outline bg-brand px-1.5 text-[11px] font-extrabold text-on-brand">
                +{XP.perRun + XP.perStreak} XP a buy
              </span>
            </div>
            <div className="min-w-0 rounded-[14px] bg-surface p-3 text-ink">
              <StreakFlame streak={buys} unit={`${unit}ly buys`} />
            </div>
          </div>
          <p className="mt-3 text-[13px] font-semibold leading-relaxed tabular-nums">
            {buys.toLocaleString("en-US")} buys = a {buys.toLocaleString("en-US")}-{unit} streak, {lvl.xp.toLocaleString("en-US")} XP and {unlocked.length} of {BADGES.length} badges.
          </p>
          <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Badges this plan would unlock">
            {unlocked.map((b, i) => (
              <li
                key={b.id}
                className="fx-pop inline-flex h-9 items-center gap-1.5 rounded-[10px] border-2 border-outline bg-brand pl-1.5 pr-2.5 text-[12px] font-bold text-on-brand"
                style={{ "--i": i } as CSSProperties}
              >
                <BadgeIcon icon={b.icon} size={18} />
                {b.name}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[11.5px] opacity-90">Preview only. In the app, XP and badges come from what is really in your vault.</p>
        </div>
      </div>
    </div>
  );
}
