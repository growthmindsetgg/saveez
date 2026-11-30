"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AssetIcon, cx } from "@/components/ui";
import type { Asset } from "@/lib/contracts";

/** Second line under the name: the Robinhood ticker, and whether it can back a loan. */
const subtitle = (a: Asset) => `${a.symbol}${a.borrowable ? "" : " · invest only"}`;

const GROUPS: { kind: Asset["kind"]; label: string }[] = [
  { kind: "stock", label: "Stocks" },
  { kind: "fund", label: "ETFs" },
];

/**
 * Dropdown for picking one asset, grouped into stocks and ETFs, with each asset's logo.
 * `detail` adds something on the right of each row, such as a price or a loan marker.
 */
export function AssetSelect({
  assets,
  value,
  onChange,
  label,
  detail,
}: {
  assets: Asset[];
  value: string;
  onChange: (symbol: string) => void;
  label: string;
  detail?: (asset: Asset) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const ordered = GROUPS.flatMap((g) => assets.filter((a) => a.kind === g.kind));
  const selected = assets.find((a) => a.symbol === value) ?? assets[0];

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  function show() {
    setActive(Math.max(0, ordered.findIndex((a) => a.symbol === selected?.symbol)));
    setOpen(true);
  }

  function pick(a: Asset) {
    onChange(a.symbol);
    setOpen(false);
  }

  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Escape") return setOpen(false);
    if (!open && (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      return show();
    }
    if (!open) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(ordered.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (ordered[active]) pick(ordered[active]);
    }
  }

  if (!selected) return null;

  return (
    <div ref={root} className={cx("relative w-full max-w-sm", open && "z-40")} onKeyDown={onKey}>
      <span className="text-[13px] font-bold text-ink-soft">{label}</span>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={`${label}: ${selected.name}`}
        onClick={() => (open ? setOpen(false) : show())}
        className="press mt-1.5 flex min-h-[52px] w-full items-center gap-3 rounded-[12px] border-2 border-outline bg-popover px-3 text-left shadow-hard-1 hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <AssetIcon asset={selected} size={32} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-extrabold">{selected.name}</span>
          <span className="block truncate text-xs text-muted">{subtitle(selected)}</span>
        </span>
        {detail && <span className="shrink-0 text-[13px] font-bold tabular-nums text-ink">{detail(selected)}</span>}
        <svg aria-hidden viewBox="0 0 20 20" className={cx("h-4 w-4 shrink-0 text-ink transition-transform duration-200", open && "rotate-180")}>
          <path d="M5 7.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="square" />
        </svg>
      </button>

      {open && (
        <div
          id={listId}
          role="listbox"
          aria-label={label}
          className="absolute left-0 right-0 z-30 mt-2.5 max-h-80 origin-top animate-[var(--animate-pop)] overflow-auto rounded-[14px] border-2 border-outline bg-popover p-1.5 shadow-hard-2"
        >
          {GROUPS.map((g) => {
            const items = assets.filter((a) => a.kind === g.kind);
            if (items.length === 0) return null;
            return (
              <div key={g.kind} role="group" aria-label={g.label}>
                <div className="px-2.5 pb-1 pt-2 text-xs font-bold text-muted">{g.label}</div>
                {items.map((a) => {
                  const i = ordered.indexOf(a);
                  const isSelected = a.symbol === selected.symbol;
                  return (
                    <div
                      key={a.symbol}
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setActive(i)}
                      onClick={() => pick(a)}
                      className={cx(
                        "flex min-h-11 cursor-pointer items-center gap-3 rounded-[10px] border-2 px-2.5 py-1.5 transition-colors duration-150",
                        isSelected
                          ? "border-outline bg-brand text-on-brand"
                          : i === active
                            ? "border-transparent bg-brand-soft"
                            : "border-transparent",
                      )}
                    >
                      <AssetIcon asset={a} size={24} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-bold">{a.name}</span>
                        <span className={cx("block text-xs font-normal", isSelected ? "text-on-brand/75" : "text-muted")}>{subtitle(a)}</span>
                      </span>
                      {detail && (
                        <span className={cx("shrink-0 text-xs font-semibold tabular-nums", isSelected ? "text-on-brand" : "text-muted")}>{detail(a)}</span>
                      )}
                      {isSelected && (
                        <svg aria-hidden viewBox="0 0 20 20" className="h-4 w-4 shrink-0 text-on-brand">
                          <path d="M4.5 10.5l3.5 3.5 7.5-8" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="square" />
                        </svg>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
