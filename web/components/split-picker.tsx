"use client";

import { useId, useState } from "react";
import { AssetIcon, Chip, Field, cx } from "@/components/ui";
import type { Asset } from "@/lib/contracts";
import { MAX_SPLIT_ASSETS, nudgeWeight, toggleAsset, weightsOf, type Split } from "@/lib/split";

/** Share presets. No hints and nothing pre-selected beyond what the caller passes (audit PY-1). */
const SHARES = [
  { pct: 0, label: "None" },
  { pct: 10, label: "10%" },
  { pct: 20, label: "20%" },
];

// Only "stock" and "fund" occur on Robinhood Chain; the other two keys stay because the type still names them.
const KIND_LABEL: Record<Asset["kind"], string> = { stock: "Stock", fund: "ETF", commodity: "Commodity", crypto: "Crypto" };

const STEP_BUTTON =
  "press-flat grid h-11 w-11 place-items-center rounded-md border border-line-strong bg-surface text-body font-semibold leading-none text-ink hover:bg-hover disabled:cursor-not-allowed disabled:text-faint sm:h-8 sm:w-8";

/**
 * One way to choose a payday split, used by Claim (normal pay) and Collect (private pay):
 * 1. whether to invest a share at all (None, 10%, 20% or a custom percent). Optional: callers start at
 *    0% (None) unless the person saved an every-payday plan,
 * 2. which assets (tap to add, up to 6; none is chosen for the person),
 * 3. split evenly, or adjust each asset's share of the invested part.
 */
export function SplitPicker({
  value,
  onChange,
  assets,
  label = "Invest part of this pay? (optional)",
}: {
  value: Split;
  onChange: (s: Split) => void;
  assets: Asset[];
  label?: string;
}) {
  const labelId = useId();
  const [customOpen, setCustomOpen] = useState(false);
  const custom = customOpen || !SHARES.some((s) => s.pct === value.pct);
  const [adjust, setAdjust] = useState(!!value.weights);
  const weights = weightsOf(value);
  const chosen = value.symbols.map((s) => assets.find((a) => a.symbol === s)).filter((a): a is Asset => !!a);

  return (
    <div className="space-y-6">
      <div>
        <h3 id={labelId} className="text-small font-semibold text-ink">
          {label}
        </h3>
        <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-labelledby={labelId}>
          {SHARES.map((s) => (
            <Chip
              key={s.pct}
              active={!custom && value.pct === s.pct}
              onClick={() => {
                setCustomOpen(false);
                onChange({ ...value, pct: s.pct });
              }}
            >
              {s.label}
            </Chip>
          ))}
          <Chip active={custom} onClick={() => setCustomOpen(true)}>
            Custom
          </Chip>
          {custom && (
            <div className="w-28">
              <Field
                label="Share"
                inputMode="decimal"
                placeholder="15"
                suffix="%"
                value={value.pct ? String(value.pct) : ""}
                onChange={(e) => {
                  const pct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                  onChange({ ...value, pct });
                }}
              />
            </div>
          )}
        </div>
        {value.pct === 0 && <p className="mt-2 text-caption text-muted">All of it is paid to you as cash.</p>}
      </div>

      {value.pct > 0 && (
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-small font-semibold text-ink">Spread it across</h3>
            <span className="text-caption tabular-nums text-muted">
              {value.symbols.length} of up to {MAX_SPLIT_ASSETS} chosen
            </span>
          </div>
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Assets to buy">
            {assets.map((a) => {
              const on = value.symbols.includes(a.symbol);
              const full = !on && value.symbols.length >= MAX_SPLIT_ASSETS;
              return (
                <button
                  key={a.symbol}
                  type="button"
                  aria-pressed={on}
                  disabled={full}
                  onClick={() => onChange(toggleAsset(value, a.symbol))}
                  aria-label={full ? `${a.name}. Up to ${MAX_SPLIT_ASSETS} assets per payday.` : undefined}
                  className={cx(
                    "press-flat flex min-h-11 items-center gap-2 rounded-md border py-1 pl-1 pr-3 text-small font-semibold disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-9",
                    on ? "border-ink bg-ink text-canvas" : "border-line-strong bg-surface text-ink hover:bg-hover",
                  )}
                >
                  <AssetIcon asset={a} size={24} />
                  {a.name}
                  {on && (
                    <svg aria-hidden viewBox="0 0 20 20" className="h-3.5 w-3.5">
                      <path d="M4.5 10.5l3.5 3.5 7.5-8" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="square" />
                    </svg>
                  )}
                  <span className={cx("text-caption font-medium", on ? "text-canvas/75" : "text-muted")}>
                    {KIND_LABEL[a.kind]}
                    {a.borrowable ? "" : " · invest only"}
                  </span>
                </button>
              );
            })}
          </div>
          {chosen.length === 0 && <p className="mt-2 text-caption text-muted">Tap the stocks or funds this share should buy.</p>}

          {chosen.length > 0 && (
            <div className="mt-4 rounded-md bg-sunken px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-small font-medium text-muted">{adjust ? "Your split" : "Split evenly"}</span>
                {chosen.length > 1 && (
                  <button
                    type="button"
                    className="min-h-11 text-caption font-semibold text-ink underline underline-offset-4 transition-colors hover:text-brand-ink sm:min-h-9"
                    onClick={() => {
                      if (adjust) onChange({ ...value, weights: undefined });
                      setAdjust(!adjust);
                    }}
                  >
                    {adjust ? "Back to even" : "Adjust"}
                  </button>
                )}
              </div>
              <div className="mt-2 space-y-1.5">
                {chosen.map((a) => {
                  const w = weights[a.symbol] ?? 0;
                  return (
                    <div key={a.symbol} className="flex items-center justify-between gap-3 text-small">
                      <span className="flex min-w-0 items-center gap-2">
                        <AssetIcon asset={a} size={20} /> <span className="truncate">{a.name}</span>
                      </span>
                      <span className="flex items-center gap-1.5">
                        {adjust && (
                          <button type="button" aria-label={`Less ${a.name}`} disabled={w <= 0} onClick={() => onChange(nudgeWeight(value, a.symbol, -5))} className={STEP_BUTTON}>
                            <span aria-hidden>−</span>
                          </button>
                        )}
                        <span className="whitespace-nowrap text-right tabular-nums">
                          {Math.round(w)}% · {((value.pct * w) / 100).toFixed(1)}% of pay
                        </span>
                        {adjust && (
                          <button type="button" aria-label={`More ${a.name}`} disabled={w >= 100} onClick={() => onChange(nudgeWeight(value, a.symbol, 5))} className={STEP_BUTTON}>
                            <span aria-hidden>+</span>
                          </button>
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
