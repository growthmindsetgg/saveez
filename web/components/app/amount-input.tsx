"use client";

import { useId, type ReactNode } from "react";
import { Chip, cx } from "@/components/ui";
import { CASH } from "@/lib/network";

/** Quick amounts offered under every cash (USDG) amount field on Invest. */
export const QUICK_AMOUNTS = ["10", "25", "50", "100"] as const;

/**
 * A big amount field with quick-pick chips (Flat: 1px functional edge, no shadow). The figure is plain
 * text the person types: it never animates. `invalid` outlines it in the danger colour and gives it one
 * small shake (the fx-shake class does nothing under reduced motion); `hint` is the line under it
 * (estimate, wallet balance, error).
 *
 * Two modes:
 * - Cash (no `unit`, the default): a "$" prefix, and the cash token named once in the line under the
 *   field ("Paid in tUSDG."), so the field never shows "$" and the token at the same time (audit IN-8).
 *   The note stays when the caller passes an error hint. `unitNote={false}` hides it, or pass other words.
 * - Unit (`unit="tAAPL"`, "shares" ...): no "$" prefix, the unit sits at the end of the field as a muted
 *   suffix, quick chips show the bare number, and there is no built-in note unless `unitNote` is given.
 *
 * `quick={[]}` renders no chip group.
 */
export function AmountInput({
  label,
  value,
  onChange,
  hint,
  invalid = false,
  quick = QUICK_AMOUNTS,
  unit,
  unitNote,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: ReactNode;
  invalid?: boolean;
  quick?: readonly string[];
  /** What the amount is counted in when it is not dollars, for example a token symbol. Leave out for cash. */
  unit?: string;
  /** The line naming the token. Cash mode default: "Paid in {CASH.symbol}."; `false` hides it. */
  unitNote?: ReactNode | false;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const normalized = value.trim().replace(/\.0+$/, "");
  const cash = unit === undefined;
  const note = unitNote === false ? null : (unitNote ?? (cash ? `Paid in ${CASH.symbol}.` : null));
  const hasHint = !!hint || !!note;
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="text-small font-medium text-ink-soft">
        {label}
      </label>
      <span
        // Adding fx-shake when the amount turns invalid plays the shake once (no remount, so focus stays).
        className={cx(
          "mt-1.5 flex items-center rounded-md border bg-surface transition-colors duration-150 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus",
          cash ? "pl-4" : "pl-1",
          invalid ? "fx-shake border-danger" : "border-line-strong hover:border-ink-soft focus-within:border-ink",
        )}
      >
        {cash && (
          <span aria-hidden className="figure text-title text-muted">
            $
          </span>
        )}
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={invalid || undefined}
          aria-describedby={hasHint ? hintId : undefined}
          className="figure min-h-16 w-full min-w-0 bg-transparent px-2 text-display-2 text-ink outline-none placeholder:text-faint"
        />
        {!cash && <span className="whitespace-nowrap pr-4 text-subhead font-medium text-muted">{unit}</span>}
      </span>
      {quick.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={`Quick amounts for ${label.toLowerCase()}`}>
          {quick.map((v) => (
            <Chip key={v} active={normalized === v} onClick={() => onChange(v)} className="tabular-nums">
              {cash ? `$${v}` : v}
            </Chip>
          ))}
        </div>
      )}
      {hasHint && (
        <div id={hintId} className="mt-2 text-caption text-muted">
          {hint}
          {hint && note ? " " : null}
          {note}
        </div>
      )}
    </div>
  );
}
