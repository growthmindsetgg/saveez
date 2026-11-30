"use client";

import { useId, type ReactNode } from "react";
import { Chip, cx } from "@/components/ui";
import { CASH } from "@/lib/network";

/** Quick amounts offered under every cash (USDG) amount field on Invest. */
export const QUICK_AMOUNTS = ["10", "25", "50", "100"] as const;

/**
 * A big cash (USDG) amount field with quick-pick chips. The figure is plain text the person types: it never
 * animates. `invalid` outlines it in the danger colour and gives it one small shake (the fx-shake
 * class does nothing under reduced motion); `hint` is the line under it (estimate, wallet balance, error).
 */
export function AmountInput({
  label,
  value,
  onChange,
  hint,
  invalid = false,
  quick = QUICK_AMOUNTS,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: ReactNode;
  invalid?: boolean;
  quick?: readonly string[];
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const normalized = value.trim().replace(/\.0+$/, "");
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="text-[13px] font-bold text-ink-soft">
        {label}
      </label>
      <span
        // Adding fx-shake when the amount turns invalid plays the shake once (no remount, so focus stays).
        className={cx(
          "mt-1.5 flex items-center rounded-[14px] border-2 bg-popover pl-4 transition-colors duration-150 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus",
          invalid ? "fx-shake border-danger" : "border-outline",
        )}
      >
        <span aria-hidden className="text-[26px] font-extrabold text-muted">
          $
        </span>
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={invalid || undefined}
          aria-describedby={hint ? hintId : undefined}
          className="min-h-14 w-full min-w-0 bg-transparent px-1.5 text-[28px] font-extrabold tabular-nums tracking-[-0.02em] text-ink outline-none placeholder:text-icon-quiet"
        />
        <span className="pr-4 text-[13px] font-bold text-muted">{CASH.symbol}</span>
      </span>
      <div className="mt-2.5 flex flex-wrap gap-2" role="group" aria-label={`Quick amounts for ${label.toLowerCase()}`}>
        {quick.map((v) => (
          <Chip key={v} active={normalized === v} onClick={() => onChange(v)} className="tabular-nums">
            ${v}
          </Chip>
        ))}
      </div>
      {hint && (
        <div id={hintId} className="mt-2 text-xs leading-relaxed text-muted">
          {hint}
        </div>
      )}
    </div>
  );
}
