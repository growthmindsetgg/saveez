"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AssetIcon, INPUT_TEXT, cx } from "@/components/ui";
import { logoSrc } from "@/lib/asset-logos";
import type { Asset } from "@/lib/contracts";

/** Second line under the name: the Robinhood ticker, and whether it can back a loan. */
const subtitle = (a: Asset) => `${a.symbol}${a.borrowable ? "" : " · invest only"}`;

const GROUPS: { kind: Asset["kind"]; label: string }[] = [
  { kind: "stock", label: "Stocks" },
  { kind: "fund", label: "ETFs" },
];

/** Lists longer than this get a type-ahead search box at the top of the menu. */
const SEARCH_FROM = 6;

const matches = (a: Asset, q: string) => {
  if (!q) return true;
  const s = q.toLowerCase();
  return a.name.toLowerCase().includes(s) || a.symbol.toLowerCase().includes(s) || a.realTicker.toLowerCase().includes(s);
};

/**
 * Dropdown for picking one asset, grouped into stocks and ETFs, with each asset's logo.
 * `detail` adds something on the right of each row, such as a price or a loan marker.
 *
 * Longer lists get a search box (role="combobox") above the list: typing filters by name or ticker,
 * the arrow keys move through the matches (aria-activedescendant), Enter picks, Escape closes and
 * puts focus back on the trigger. Typing a letter on the closed trigger opens the menu with it.
 * Shorter lists keep the plain listbox, driven from the trigger.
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
  const [query, setQuery] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const baseId = useId();
  const listId = `${baseId}-list`;
  const optionId = (symbol: string) => `${baseId}-opt-${symbol}`;
  const searchable = assets.length > SEARCH_FROM;
  const shown = GROUPS.map((g) => ({ ...g, items: assets.filter((a) => a.kind === g.kind && matches(a, query.trim())) }));
  const ordered = shown.flatMap((g) => g.items);
  const selected = assets.find((a) => a.symbol === value) ?? assets[0];
  const activeAsset = ordered[active];

  // Warm the logo cache once, so opening the menu never shows empty discs while logos load (they are ~1 KB each).
  const logoKey = assets.map((a) => a.icon).join(",");
  useEffect(() => {
    for (const icon of logoKey.split(",")) {
      const src = logoSrc(icon);
      if (src) new Image().src = src;
    }
  }, [logoKey]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  // Focus the search box when the menu opens, and keep the highlighted option in view.
  useEffect(() => {
    if (open && searchable) search.current?.focus();
  }, [open, searchable]);
  useEffect(() => {
    if (!open || !activeAsset) return;
    const el = list.current?.querySelector<HTMLElement>(`[data-symbol="${activeAsset.symbol}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [open, activeAsset]);

  function show(seed = "") {
    setQuery(seed);
    const start = seed ? 0 : GROUPS.flatMap((g) => assets.filter((a) => a.kind === g.kind)).findIndex((a) => a.symbol === selected?.symbol);
    setActive(Math.max(0, start));
    setOpen(true);
  }

  function close(refocus: boolean) {
    setOpen(false);
    setQuery("");
    if (refocus) trigger.current?.focus();
  }

  function pick(a: Asset) {
    onChange(a.symbol);
    close(true);
  }

  function move(e: React.KeyboardEvent, typing: boolean) {
    if (e.key === "Escape") {
      if (open) {
        // Close only the menu, not a sheet or dialog around it.
        e.preventDefault();
        e.stopPropagation();
        close(true);
      }
      return;
    }
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        show();
      } else if (searchable && e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // A letter on the closed trigger starts a search with it.
        e.preventDefault();
        show(e.key);
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(ordered.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === "Home" && !typing) {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End" && !typing) {
      e.preventDefault();
      setActive(Math.max(0, ordered.length - 1));
    } else if (e.key === "Enter" || (e.key === " " && !typing)) {
      // While typing, Space is a space ("S&P 500"), never a pick.
      e.preventDefault();
      if (activeAsset) pick(activeAsset);
    } else if (e.key === "Tab") {
      close(false);
    }
  }

  if (!selected) return null;

  return (
    <div ref={root} className={cx("relative w-full", open && "z-40")}>
      <span className="text-small font-medium text-ink-soft">{label}</span>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={`${label}: ${selected.name}`}
        onClick={() => (open ? close(false) : show())}
        onKeyDown={(e) => move(e, false)}
        className="press-flat mt-1.5 flex min-h-13 w-full items-center gap-3 rounded-md border border-line-strong bg-surface px-3 text-left transition-colors duration-150 hover:border-ink-soft hover:bg-hover"
      >
        <AssetIcon asset={selected} size={32} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body font-semibold text-ink">{selected.name}</span>
          <span className="block truncate text-caption text-muted">{subtitle(selected)}</span>
        </span>
        {detail && <span className="figure shrink-0 text-small text-ink">{detail(selected)}</span>}
        <svg
          aria-hidden
          viewBox="0 0 20 20"
          className={cx("h-4 w-4 shrink-0 text-ink transition-transform duration-200 motion-reduce:transition-none", open && "rotate-180")}
        >
          <path d="M5 7.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" />
        </svg>
      </button>

      {open && (
        <div className="absolute left-0 right-0 z-30 mt-2 origin-top animate-[var(--animate-pop)] rounded-lg border border-line bg-popover shadow-md">
          {searchable && (
            <div className="border-b border-line p-2">
              <label htmlFor={`${baseId}-search`} className="sr-only">
                Search {label.toLowerCase()}
              </label>
              <input
                ref={search}
                id={`${baseId}-search`}
                type="text"
                role="combobox"
                aria-expanded="true"
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={activeAsset ? optionId(activeAsset.symbol) : undefined}
                autoComplete="off"
                spellCheck={false}
                placeholder="Search by name or ticker"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
                onKeyDown={(e) => move(e, true)}
                className={cx(
                  "min-h-11 w-full rounded-md border border-line-strong bg-surface px-3 text-ink placeholder:text-faint focus:border-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
                  INPUT_TEXT,
                )}
              />
            </div>
          )}
          {ordered.length === 0 && (
            <p className="px-4 py-3 text-small text-muted" role="status">
              No match for &ldquo;{query.trim()}&rdquo;. Try a name or a ticker like {assets[0]?.symbol}.
            </p>
          )}
          <div ref={list} id={listId} role="listbox" aria-label={label} className={cx("max-h-80 overflow-auto", ordered.length > 0 && "p-1.5")}>
            {shown.map((g) => {
              if (g.items.length === 0) return null;
              return (
                <div key={g.kind} role="group" aria-label={g.label}>
                  <div aria-hidden className="px-2.5 pb-1 pt-2 text-caption font-medium text-muted">
                    {g.label}
                  </div>
                  {g.items.map((a) => {
                    const i = ordered.indexOf(a);
                    const isSelected = a.symbol === selected.symbol;
                    return (
                      <div
                        key={a.symbol}
                        id={optionId(a.symbol)}
                        data-symbol={a.symbol}
                        role="option"
                        aria-selected={isSelected}
                        onMouseEnter={() => setActive(i)}
                        // Keep focus in the search box while clicking an option.
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => pick(a)}
                        className={cx(
                          "flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-2.5 py-1.5 transition-colors duration-150",
                          i === active ? "bg-sunken" : "hover:bg-hover",
                        )}
                      >
                        <AssetIcon asset={a} size={24} eager />
                        <span className="min-w-0 flex-1">
                          <span className={cx("block truncate text-small text-ink", isSelected ? "font-semibold" : "font-medium")}>{a.name}</span>
                          <span className="block text-caption text-muted">{subtitle(a)}</span>
                        </span>
                        {detail && <span className="figure shrink-0 text-caption text-muted">{detail(a)}</span>}
                        <svg aria-hidden viewBox="0 0 20 20" className={cx("h-4 w-4 shrink-0 text-ink", !isSelected && "invisible")}>
                          <path d="M4.5 10.5l3.5 3.5 7.5-8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="square" />
                        </svg>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
