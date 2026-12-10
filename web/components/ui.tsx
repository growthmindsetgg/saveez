"use client";

import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type TextareaHTMLAttributes,
} from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { logoSrc } from "@/lib/asset-logos";
import { EXPLORER, type Asset } from "@/lib/contracts";
import type { TxState } from "@/lib/useTx";
import { SuccessCheck } from "./fx/game-ui";
import { LearnMore } from "./learn-more";
import { buttonClass, cardActionClass, cx, type ButtonSize, type ButtonVariant } from "./styles";

// Class helpers live in a plain module so server components can call them too.
export { buttonClass, cx, type ButtonSize, type ButtonVariant } from "./styles";

/* ------------------------------------------------------------------------------------------------
   Info tips: a small (i) button that explains a label. Hover (mouse) opens it after a short delay,
   keyboard focus opens it at once, a tap or click toggles it. Escape, an outside tap or blur closes
   it. Text only: no links or buttons inside.
------------------------------------------------------------------------------------------------ */

const OPEN_DELAY_MS = 150;
const CLOSE_DELAY_MS = 120; // time to move the pointer onto the bubble (WCAG 1.4.13 hoverable)
const WARM_MS = 400; // after one tip closes, the next opens at once
const GAP = 6;
const EDGE = 8;

let lastClosedAt = 0;
/** The one tip that is open, so opening another closes it. */
let openTip: { owner: object; close: () => void } | null = null;

type Place = { x: number; y: number; side: "top" | "bottom" };

export function InfoTip({
  label,
  children,
  side = "top",
  className = "",
}: {
  /** What this explains, for example "Health". Read out as "About Health". */
  label: string;
  /** One or two plain sentences. */
  children: ReactNode;
  side?: "top" | "bottom";
  className?: string;
}) {
  const descId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const pinned = useRef(false);
  const self = useRef({});
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<Place | null>(null);
  // A modal <dialog> sits in the top layer, so a bubble for a tip inside one must render inside it.
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    pinned.current = false;
    setOpen(false);
    setPlace(null);
    lastClosedAt = Date.now();
    if (openTip?.owner === self.current) openTip = null;
  }, []);

  const show = useCallback(
    (delay: number) => {
      window.clearTimeout(timer.current);
      const run = () => {
        if (openTip && openTip.owner !== self.current) openTip.close();
        openTip = { owner: self.current, close: hide };
        setHost(buttonRef.current?.closest<HTMLElement>("dialog[open]") ?? document.body);
        setOpen(true);
      };
      if (delay === 0 || Date.now() - lastClosedAt < WARM_MS) run();
      else timer.current = window.setTimeout(run, delay);
    },
    [hide],
  );

  const hideSoon = useCallback(() => {
    if (pinned.current) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(hide, CLOSE_DELAY_MS);
  }, [hide]);

  // Place the bubble above (or below) the button, inside the viewport.
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const b = buttonRef.current?.getBoundingClientRect();
      const t = bubbleRef.current;
      if (!b || !t) return;
      const w = t.offsetWidth;
      const h = t.offsetHeight;
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      const fitsTop = b.top - GAP - h >= EDGE;
      const fitsBottom = b.bottom + GAP + h <= vh - EDGE;
      const s = side === "top" ? (fitsTop || !fitsBottom ? "top" : "bottom") : fitsBottom || !fitsTop ? "bottom" : "top";
      // Neither side fits: keep the top edge inside the viewport.
      const y = Math.max(EDGE, s === "top" ? b.top - GAP - h : b.bottom + GAP);
      const x = Math.min(Math.max(b.left + b.width / 2 - w / 2, EDGE), Math.max(EDGE, vw - EDGE - w));
      // Inside a transformed <dialog>, fixed positions are relative to the dialog's box.
      const dlg = t.closest("dialog");
      const off = dlg && getComputedStyle(dlg).transform !== "none" ? dlg.getBoundingClientRect() : { left: 0, top: 0 };
      setPlace({ x: Math.round(x - off.left), y: Math.round(y - off.top), side: s });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, side]);

  // Escape and outside taps close it.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault(); // keeps a surrounding <dialog> sheet open
      e.stopPropagation();
      hide();
    };
    const onDown = (e: PointerEvent) => {
      const n = e.target as Node;
      if (buttonRef.current?.contains(n) || bubbleRef.current?.contains(n)) return;
      hide();
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDown, true);
    };
  }, [open, hide]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={`About ${label}`}
        aria-describedby={descId}
        aria-expanded={open}
        data-open={open || undefined}
        className={cx("infotip-btn", className)}
        onPointerEnter={(e) => e.pointerType === "mouse" && show(OPEN_DELAY_MS)}
        onPointerLeave={(e) => e.pointerType === "mouse" && hideSoon()}
        onFocus={(e) => e.currentTarget.matches(":focus-visible") && show(0)}
        onBlur={(e) => {
          if (pinned.current && bubbleRef.current?.contains(e.relatedTarget as Node | null)) return;
          hide();
        }}
        onClick={(e) => {
          e.preventDefault(); // inside a <label>, don't focus the field
          e.stopPropagation(); // don't sort a table column or follow a row link
          // A tap or click on an open tip closes it. Enter or Space (detail 0) toggles too, even when
          // keyboard focus opened it, so a keyboard user never needs Escape to close it.
          if (open && (pinned.current || e.detail === 0)) return hide();
          pinned.current = true;
          show(0);
        }}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
          <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.25" />
          <circle cx="8" cy="5.1" r="0.9" fill="currentColor" />
          <path d="M8 7.4v4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </button>
      <span id={descId} hidden>
        {children}
      </span>
      {open &&
        host &&
        createPortal(
          <div
            ref={bubbleRef}
            aria-hidden="true"
            data-side={place?.side ?? side}
            className="infotip"
            style={{ left: place?.x ?? 0, top: place?.y ?? 0, visibility: place ? "visible" : "hidden" }}
            onPointerEnter={(e) => e.pointerType === "mouse" && window.clearTimeout(timer.current)}
            onPointerLeave={(e) => e.pointerType === "mouse" && hideSoon()}
          >
            {children}
          </div>,
          host,
        )}
    </>
  );
}

/** A label followed by its (i), for stats, table headers and summary rows. Without a tip it is just the label. */
export function LabelTip({ label, tip, className = "" }: { label: string; tip?: ReactNode; className?: string }) {
  if (!tip) return <span className={className}>{label}</span>;
  return (
    // Long labels (section headings) may wrap; the (i) stays glued to the last word.
    <span className={className}>
      {label}
      {" "}
      <InfoTip label={label}>{tip}</InfoTip>
    </span>
  );
}

/* ------------------------------------------------------------------------------------------------
   Layout
------------------------------------------------------------------------------------------------ */

export function PageHeader({
  title,
  lead,
  aside,
  crumb,
}: {
  title: ReactNode;
  /** One short line under the title. Never a paragraph. */
  lead?: ReactNode;
  aside?: ReactNode;
  /** A breadcrumb line above the title. */
  crumb?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 pb-1 pt-1 sm:pb-2 sm:pt-4">
      <div className="min-w-0">
        {crumb && <div className="mb-3 flex items-center gap-2 text-caption text-muted">{crumb}</div>}
        <h1 className="font-display text-display-2 text-ink">{title}</h1>
        {/* Balanced, so a short lead never leaves one word on its own line. */}
        {lead && <p className="mt-2 max-w-[90ch] text-pretty text-body text-muted">{lead}</p>}
      </div>
      {aside && <div className="flex flex-wrap items-center gap-2">{aside}</div>}
    </header>
  );
}

export type CardVariant = "flat" | "block" | "sunken" | "feature";

/**
 * A card (DIRECTION-V3 5.4):
 * - `flat` (default): surface, 1px hairline, radius 12, the faintest shadow. Almost every card.
 * - `block`: "the hero card": the same plus a slightly deeper soft shadow. One per screen (portfolio
 *   total, the active onboarding step). `feature` is the same thing under the audit's name.
 * - `sunken`: no border, sunken ground, for grouped secondary information.
 */
export function Card({
  title,
  badge,
  action,
  children,
  className = "",
  variant,
  tone = "surface",
  tip,
  flush = false,
}: {
  title?: string;
  badge?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Loudness level. Default "flat". "feature" is an alias of "block". */
  variant?: CardVariant;
  /** Older prop, kept so existing pages compile. "surface" and "ink" render flat, "feature" renders as variant="block". `variant` wins when both are set. */
  tone?: "surface" | "ink" | "feature";
  /** A short explanation behind an (i) after the title. */
  tip?: ReactNode;
  /** No inner padding, for a table that runs edge to edge. */
  flush?: boolean;
}) {
  const v = variant ?? (tone === "feature" ? "block" : "flat");
  const level = v === "feature" ? "block" : v;
  return (
    <section
      data-variant={level === "flat" ? undefined : level}
      className={cx(
        "min-w-0 rounded-lg",
        // Satin face, shade-side bottom hairline and a two-part contact shadow (FINISH-LAYER R1); the block
        // variant reads data-variant="block" for the deeper shadow.
        level === "sunken" ? "bg-sunken" : "surface-card",
        flush ? "overflow-hidden" : "p-4 sm:p-5",
        className,
      )}
    >
      {(title || action) && (
        <div className={cx("flex flex-wrap items-center justify-between gap-2", flush ? "px-4 pt-4 sm:px-5" : "mb-4")}>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {title && (
              <h2 className={cx("font-semibold text-ink", level === "block" ? "text-heading" : "text-subhead")}>
                <LabelTip label={title} tip={tip} />
              </h2>
            )}
            {badge}
          </div>
          {/* ml-auto: if a narrow phone pushes the action onto its own line, it stays on the right. */}
          {action && <div className="ml-auto flex max-w-full min-w-0 items-center">{action}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** The card-header action ("Edit plan", "Repay"), as the shared small button (styles.ts cardActionClass). */
export function TextLink({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={cx(cardActionClass, className)}>{children}</span>;
}

/* ------------------------------------------------------------------------------------------------
   Badges
------------------------------------------------------------------------------------------------ */

/** Marks anything that is sample data or a stand-in, so nothing illustrative passes as real. */
export function MockBadge({ children = "Sample" }: { children?: ReactNode }) {
  return <Badge tone="warn">{children}</Badge>;
}

export function RealBadge({ children = "Real" }: { children?: ReactNode }) {
  return <Badge tone="grow">{children}</Badge>;
}

/**
 * Testnet honesty marker (audit BR-1, DIRECTION-V3 8.4): a neutral badge with the amber dot, on cards
 * fed by test contracts. Replaces "Test deployment"; never removed, and never a "Real" badge on testnet.
 */
export function TestDataBadge({ children = "Test data" }: { children?: ReactNode }) {
  return (
    <Badge tone="neutral">
      <i aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn-dot" />
      {children}
    </Badge>
  );
}

/**
 * A small status label (DIRECTION-V3 6.4): 20px pill, 12px 500, sentence case, never all caps. Count
 * badges use the default neutral tone. "info" is cobalt on cobalt-soft; "brand" is an older name that
 * now renders as info (chartreuse never sits on a light surface). `dot` adds a leading 6px dot for
 * live states.
 */
export function Badge({
  tone = "neutral",
  dot = false,
  children,
}: {
  tone?: "neutral" | "info" | "brand" | "grow" | "warn" | "danger";
  dot?: boolean;
  children: ReactNode;
}) {
  const styles = {
    neutral: "bg-sunken text-ink-soft",
    info: "bg-cobalt-soft text-brand-ink",
    brand: "bg-cobalt-soft text-brand-ink",
    grow: "bg-grow-soft text-grow",
    warn: "bg-warn-soft text-warn",
    danger: "bg-danger-soft text-danger",
  }[tone];
  return (
    <span className={cx("inline-flex h-5 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-caption font-medium", styles)}>
      {dot && <i aria-hidden className={cx("h-1.5 w-1.5 shrink-0 rounded-full", tone === "warn" ? "bg-warn-dot" : "bg-current")} />}
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------------------------------------
   Figures
------------------------------------------------------------------------------------------------ */

/** "$12,480.32" with the cents in a quieter grey, as in the big figures. */
export function DimCents({ text }: { text: string }) {
  const i = text.lastIndexOf(".");
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <span className="text-cents">{text.slice(i)}</span>
    </>
  );
}

/** Inside a ReviewPanel every Money renders static: numbers on a review or confirm step never animate. */
const StaticFigures = createContext(false);

const COUNT_MS = 400;

/**
 * A money figure. By default it counts up (400ms) the first time it appears and when it changes:
 * keep that for the one hero figure (the portfolio total). Pass `static` everywhere else: tables,
 * review and confirm steps, transaction results. Inside a ReviewPanel it is always static. With
 * reduced motion it never counts.
 *
 * The true value is always what React renders (and what assistive tech reads). The count-up only
 * rewrites the text of those same DOM nodes from requestAnimationFrame, with no React state per frame.
 */
export function Money({
  value,
  decimals = 2,
  prefix = "$",
  dimCents = false,
  static: isStatic = false,
}: {
  value: bigint | undefined;
  decimals?: number;
  prefix?: string;
  /** Show the cents in a quieter grey (big figures only). */
  dimCents?: boolean;
  /** Render the value at once, no count-up. Use on review, confirm and result screens and in tables. */
  static?: boolean;
}) {
  const inReview = useContext(StaticFigures);
  const target = value === undefined ? undefined : Number(value) / 1e6;
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(0);
  const noCount = isStatic || inReview;

  const format = useCallback(
    (n: number) => `${prefix}${n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`,
    [prefix, decimals],
  );

  useLayoutEffect(() => {
    if (target === undefined) return;
    const el = ref.current;
    const start = shown.current;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!el || noCount || reduce || start === target) {
      shown.current = target;
      return;
    }
    // The text nodes React rendered for the final value. Only their nodeValue changes, so React keeps
    // owning them and its next render lands on the same nodes.
    const write = (n: number) => {
      const text = format(n);
      const first = el.firstChild;
      const cents = el.lastElementChild?.firstChild;
      const dot = text.lastIndexOf(".");
      if (dimCents && dot >= 0 && first && first.nodeType === Node.TEXT_NODE && cents && cents.nodeType === Node.TEXT_NODE) {
        first.nodeValue = text.slice(0, dot);
        cents.nodeValue = text.slice(dot);
      } else if (!dimCents && first && first.nodeType === Node.TEXT_NODE && el.childNodes.length === 1) {
        first.nodeValue = text;
      }
    };
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / COUNT_MS);
      const eased = 1 - Math.pow(1 - k, 4);
      const n = start + (target - start) * eased;
      shown.current = n;
      write(n);
      if (k < 1) raf = requestAnimationFrame(step);
      else shown.current = target;
    };
    write(start);
    raf = requestAnimationFrame(step);
    // Interrupted by a new value: the next run starts from the number on screen (shown.current).
    return () => cancelAnimationFrame(raf);
  }, [target, noCount, dimCents, format]);

  if (target === undefined)
    return (
      <>
        <span aria-hidden className="skeleton inline-block min-w-20">
          0
        </span>
        <span className="sr-only">Loading</span>
      </>
    );
  const text = format(target);
  return (
    <span ref={ref} className="tabular-nums">
      {dimCents ? <DimCents text={text} /> : text}
    </span>
  );
}

/**
 * A labelled figure. `hint` is a visible sub-line (keep it to a few words, for example "Liquidation at
 * 1.00"); `tip` is the explanation behind the (i) after the label.
 */
export function Stat({
  label,
  value,
  hint,
  big = false,
  tip,
  tone,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  big?: boolean;
  tip?: ReactNode;
  /** Colour of the value: "brand" for the one figure that matters most, "grow" for a healthy loan. */
  tone?: "brand" | "grow" | "warn" | "danger";
}) {
  const color = tone === "brand" ? "text-brand-ink" : tone === "grow" ? "text-grow" : tone === "warn" ? "text-warn" : tone === "danger" ? "text-danger" : "text-ink";
  return (
    <div className="min-w-0">
      <div className="text-balance text-caption font-medium text-muted">
        <LabelTip label={label} tip={tip} />
      </div>
      {/* Never truncated: a long balance wraps to a second line instead of losing digits. */}
      <div className={cx("figure break-words", color, big ? "mt-2 text-display-2" : "mt-1 text-title")}>{value}</div>
      {hint && <div className="mt-1 text-balance text-caption text-muted">{hint}</div>}
    </div>
  );
}

/** "▲ 4.9%" on grow-soft, "▼ 1.2%" on danger-soft, neutral on sunken for zero. Never colour alone. */
export function DeltaPill({ value, children }: { value: number; children: ReactNode }) {
  const up = value > 0;
  const down = value < 0;
  return (
    <span
      className={cx(
        "inline-flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-1.5 text-caption font-medium tabular-nums",
        up ? "bg-grow-soft text-grow" : down ? "bg-danger-soft text-danger" : "bg-sunken text-ink-soft",
      )}
    >
      <span aria-hidden>{up ? "▲" : down ? "▼" : "•"}</span>
      <span className="sr-only">{up ? "Up " : down ? "Down " : ""}</span>
      {children}
    </span>
  );
}

/**
 * A KPI tile (DIRECTION-V3 6.6): a 16px quiet icon and a muted label, the figure, a muted subline that
 * says what it compares to, and an optional delta pill. `hero` makes the figure display-1 and lets the
 * tile span two columns in a grid.
 */
export function KpiTile({
  label,
  value,
  sub,
  delta,
  icon,
  tip,
  hero = false,
  material = "satin",
  aside,
  className = "",
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  delta?: ReactNode;
  icon?: ReactNode;
  tip?: ReactNode;
  hero?: boolean;
  /**
   * "satin" (default): the paper card. "vault": the screen's one ink showpiece (FINISH-LAYER R5): satin
   * metal, a static reflection window on the right and a hover sweep that never crosses a number.
   */
  material?: "satin" | "vault";
  /** Content for the vault card's right side (the plan dots), inside the shine window. */
  aside?: ReactNode;
  className?: string;
}) {
  const vault = material === "vault";
  return (
    <section
      className={cx(
        "flex min-h-28 min-w-0 flex-col px-5 py-4",
        vault ? "vault focus-on-ink" : "surface-card rounded-lg",
        hero && "sm:col-span-2",
        className,
      )}
    >
      {vault && (
        <span aria-hidden className="vault-shine">
          <i />
        </span>
      )}
      <div className="flex min-w-0 items-center gap-2 text-small font-medium text-muted">
        {icon && (
          <span aria-hidden className="grid h-4 w-4 shrink-0 place-items-center text-icon-quiet">
            {icon}
          </span>
        )}
        <LabelTip label={label} tip={tip} />
      </div>
      <div className={cx("figure mt-2 break-words text-ink", hero ? "text-display-1" : "text-title")}>{value}</div>
      {/* The vault card: the delta pill sits right under the figure, so the sub line gets the whole figure column
          (the left 55%; the shine window and the plan dots own the right) and does not break in two. */}
      {vault && delta && <div className="mt-2 flex">{delta}</div>}
      {(sub || (delta && !vault)) && (
        <div className={cx("mt-auto flex flex-wrap items-center justify-between gap-2 pt-2 text-caption text-muted", vault && "sm:max-w-[55%]")}>
          <div className={cx("min-w-0 flex-1", vault ? "text-balance" : "text-pretty")}>{sub}</div>
          {!vault && delta}
        </div>
      )}
      {aside && <div className="vault-aside mt-4 sm:mt-0">{aside}</div>}
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------
   Controls
------------------------------------------------------------------------------------------------ */

export function Button({
  variant = "primary",
  size = "md",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** React 19 passes ref as a prop: lets a page fire confetti from the button that was confirmed. */
  ref?: Ref<HTMLButtonElement>;
}) {
  return <button {...props} className={buttonClass(variant, size, className)} />;
}

/** An amount shown next to a field; clicking it puts that amount in the field. */
export function FillAmount({ onFill, children, label }: { onFill: () => void; children: ReactNode; label?: string }) {
  return (
    <button
      type="button"
      onClick={onFill}
      aria-label={label}
      className="hit font-medium text-brand-ink underline decoration-dotted underline-offset-2 transition-colors hover:decoration-solid"
    >
      {children}
    </button>
  );
}

/**
 * Input block (DIRECTION-V3 6.2): a 1px functional edge (line-strong, 3:1 in both themes), radius 8.
 * Focus turns the edge cobalt (the 3:1 indicator) with a soft 3px halo around the whole field, suffix
 * included. No offset ring on fields.
 */
const INPUT_SHELL =
  "flex items-center rounded-md border border-line-strong bg-surface transition-[border-color,box-shadow] duration-150 hover:border-ink-soft focus-within:border-focus focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--focus)_18%,transparent)] has-[:focus-visible]:outline-none";

/** Label row for a form control: the <label> names the control, the (i) sits beside it, outside the label. */
export function FieldLabel({ htmlFor, label, tip, className = "" }: { htmlFor: string; label: string; tip?: ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1 text-small font-medium", className || "text-ink-soft")}>
      <label htmlFor={htmlFor}>{label}</label>
      {tip && <InfoTip label={label}>{tip}</InfoTip>}
    </span>
  );
}

/** Input classes: 16px on phones (no iOS zoom), 14px from the small breakpoint up. */
export const INPUT_TEXT = "text-base sm:text-sm";

export function Field({
  label,
  suffix,
  hint,
  tip,
  id,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  suffix?: string;
  /** Visible line under the field: amount feedback and errors only. */
  hint?: ReactNode;
  /** Explanation behind an (i) after the label. */
  tip?: ReactNode;
}) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const hintId = `${inputId}-hint`;
  return (
    <div className="block min-w-0">
      <FieldLabel htmlFor={inputId} label={label} tip={tip} />
      <span className={cx("mt-1.5", INPUT_SHELL)}>
        <input
          {...props}
          id={inputId}
          aria-describedby={hint ? hintId : props["aria-describedby"]}
          className={cx("min-h-12 w-full min-w-0 rounded-md bg-transparent px-3 font-medium tabular-nums text-ink outline-none placeholder:font-normal placeholder:text-faint", INPUT_TEXT)}
        />
        {suffix && <span className="whitespace-nowrap pr-3 text-small text-muted">{suffix}</span>}
      </span>
      {hint && (
        <span id={hintId} className="mt-1.5 block text-caption text-muted">
          {hint}
        </span>
      )}
    </div>
  );
}

/** Multi-line text in the same outlined block as Field. */
export function TextArea({
  label,
  hint,
  tip,
  id,
  rows = 3,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; hint?: ReactNode; tip?: ReactNode }) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const hintId = `${inputId}-hint`;
  return (
    <div className="block min-w-0">
      <FieldLabel htmlFor={inputId} label={label} tip={tip} />
      <span className={cx("mt-1.5", INPUT_SHELL)}>
        <textarea
          {...props}
          id={inputId}
          rows={rows}
          aria-describedby={hint ? hintId : props["aria-describedby"]}
          className={cx("w-full min-w-0 resize-y rounded-md bg-transparent px-3.5 py-3 text-ink outline-none placeholder:text-faint", INPUT_TEXT)}
        />
      </span>
      {hint && (
        <span id={hintId} className="mt-1.5 block text-caption text-muted">
          {hint}
        </span>
      )}
    </div>
  );
}

export function Select({
  label,
  value,
  onChange,
  options,
  tip,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  tip?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="block min-w-0">
      <FieldLabel htmlFor={id} label={label} tip={tip} />
      <span className="relative mt-1.5 block">
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={cx(
            "min-h-12 w-full min-w-0 cursor-pointer appearance-none truncate rounded-md border border-line-strong bg-surface pl-3 pr-9 font-medium text-ink transition-[border-color,box-shadow] duration-150 hover:border-ink-soft focus-visible:border-focus focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--focus)_18%,transparent)] focus-visible:outline-none sm:min-h-10",
            INPUT_TEXT,
          )}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <svg aria-hidden viewBox="0 0 20 20" className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-icon-quiet">
          <path d="M5 7.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    </div>
  );
}

/**
 * Selected-state tone for Segmented, PillTabs and Chip (DIRECTION-V3 6.3 and 6.4).
 * - "ink" (default): for chips and pill tabs, the primary fill (ink on light, near-white on dark). For
 *   Segmented, the calm surface thumb on the sunken track.
 * - "strong": the primary fill on a Segmented too. Only the main mode switch of a screen (Once /
 *   Recurring on Invest, Market / Limit on Sell). "brand" is the older name for it.
 * - "quiet": the surface thumb with a hairline. Navigation-like switches.
 * Chartreuse is never a selected state.
 */
export type SelectTone = "ink" | "strong" | "brand" | "quiet";

const ON_PRIMARY =
  "lacquer-hi border-transparent bg-primary text-on-primary [&_.text-muted]:text-on-primary/75 [&_.text-faint]:text-on-primary/75 [&_.text-ink-soft]:text-on-primary [&_.text-ink]:text-on-primary [&_.text-brand-ink]:text-on-primary";
const THUMB = "border-transparent bg-thumb text-ink shadow-thumb";
const SELECTED: Record<SelectTone, string> = {
  ink: ON_PRIMARY,
  strong: ON_PRIMARY,
  brand: ON_PRIMARY,
  quiet: THUMB,
};
/** Segmented: the default and "quiet" tones are the surface thumb; "strong" (and "brand") are primary. */
const SEGMENT_THUMB: Record<SelectTone, string> = { ink: THUMB, quiet: THUMB, strong: ON_PRIMARY, brand: ON_PRIMARY };

/** A row of mutually exclusive choices with a sliding highlight. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  ariaLabel,
  compact = false,
  tone = "ink",
}: {
  value: T;
  onChange: (v: T) => void;
  /** `ariaLabel` names an option for screen readers when its text is ambiguous (1m vs 1M). */
  options: { value: T; label: string; ariaLabel?: string }[];
  label?: string;
  /** Names the group when there is no visible label. */
  ariaLabel?: string;
  /** Tighter segments for many short options (chart timeframes) so labels never truncate on phones. */
  compact?: boolean;
  /** Selected-state tone. Default: the surface thumb; "strong" only for the main mode switch of a screen. */
  tone?: SelectTone;
}) {
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  const strong = tone === "strong" || tone === "brand";
  const selectedText = strong ? "text-on-primary" : "text-ink";
  return (
    <div>
      {label && <span className="mb-1.5 block text-small font-medium text-ink-soft">{label}</span>}
      <div
        role="radiogroup"
        aria-label={ariaLabel ?? label}
        className="relative grid rounded-md bg-sunken p-0.5"
        style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
      >
        {/* The thumb slides under the chosen option (transform only, 180ms). */}
        <span
          aria-hidden
          className={cx(
            "absolute inset-y-0.5 rounded-sm border transition-transform duration-[180ms] ease-in-out motion-reduce:transition-none",
            SEGMENT_THUMB[tone],
          )}
          style={{
            width: `calc((100% - 4px) / ${options.length})`,
            left: "2px",
            transform: `translateX(${index * 100}%)`,
          }}
        />
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            aria-label={o.ariaLabel}
            title={compact ? undefined : o.label}
            onClick={() => onChange(o.value)}
            className={cx(
              "relative z-10 min-h-11 whitespace-nowrap rounded-sm text-small font-medium transition-colors duration-150 sm:min-h-8",
              compact ? "px-0.5 sm:px-3" : "truncate px-3",
              o.value === value ? selectedText : "text-muted hover:text-ink",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Pill tabs. The active tab follows `tone` (default ink); inactive tabs are plain text. */
export function PillTabs<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  tone = "ink",
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  ariaLabel: string;
  /** Selected-state tone. Default "ink" (the primary fill). */
  tone?: SelectTone;
}) {
  return (
    <div role="tablist" aria-label={ariaLabel} className="inline-flex flex-wrap gap-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          onClick={() => onChange(o.value)}
          className={cx(
            "press-flat min-h-11 whitespace-nowrap rounded-md border px-3 text-small font-medium transition-colors duration-150 sm:min-h-8",
            o.value === value ? SELECTED[tone] : "border-transparent text-ink-soft hover:bg-hover hover:text-ink",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A toggle chip (amount presets, day pickers, filters). Selected follows `tone` (default ink). */
export function Chip({
  active,
  size = "md",
  tone = "ink",
  className = "",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  active?: boolean;
  size?: "sm" | "md";
  /** Selected-state tone. Default "ink" (the primary fill). */
  tone?: SelectTone;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      {...props}
      className={cx(
        // Flat: no shadow, 1px edge in every state so selecting never shifts the layout. Nested muted or
        // accent text follows the selected colours.
        "press-flat inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border font-medium disabled:cursor-not-allowed disabled:opacity-60",
        size === "sm" ? "min-h-11 px-2.5 text-caption sm:min-h-7" : "min-h-11 px-3 text-small sm:min-h-8",
        active ? SELECTED[tone] : "border-line-strong bg-surface text-ink hover:bg-hover disabled:hover:bg-surface",
        className,
      )}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------------------------------------
   Asset logos: one circle system. Each real logo is a small local file (lib/asset-logos.ts,
   public/logos) already drawn for the circle, shown in its own colours on a light plate (light in both
   themes, so dark marks never vanish) under a 1px inner ring. Tickers without a logo get a designed
   disc: the ticker set in the brand sans, sized by length so 1 to 4 characters never look cramped.
------------------------------------------------------------------------------------------------ */

const LOGO_SIZES = [16, 20, 24, 32, 40] as const;
const snap = (n: number) => LOGO_SIZES.reduce((best, s) => (Math.abs(s - n) < Math.abs(best - n) ? s : best), 32);
/** Fallback type size in a 40-unit circle, by character count. */
const MARK_UNITS = [0, 18, 15, 12, 10.5] as const;
/** Smallest readable fallback type in CSS px; longer tickers drop to their first letter below it. */
const MARK_MIN_PX = 6.5;
/** Labels that are not tickers. */
const MARK_ALIAS: Record<string, string> = { USDG: "$", USDC: "$" };

function markText(key: string, px: number) {
  const full = (MARK_ALIAS[key] ?? key.replace(/[^A-Za-z0-9$]/g, "").toUpperCase()).slice(0, 4) || "?";
  const units = (t: string) => MARK_UNITS[t.length] ?? MARK_UNITS[4];
  const text = (units(full) * px) / 40 >= MARK_MIN_PX ? full : full.slice(0, 1);
  return { text, units: units(text) };
}

/**
 * Round asset logo. `icon` (or `asset.icon`) is the real Robinhood ticker, so testnet tokens show the
 * real logo. Decorative by default (the name is always next to it); pass `alt` when it stands alone.
 */
export function AssetIcon({ asset, icon, size = 32, alt, eager = false }: { asset?: Asset; icon?: string; size?: number; alt?: string; eager?: boolean }) {
  const key = icon ?? asset?.icon ?? "";
  const px = snap(size);
  const src = logoSrc(key);
  const label = alt ? { role: "img" as const, "aria-label": alt } : { "aria-hidden": true as const };
  // A faint 1px inner ring on top of the artwork, so logos on their own brand disc get the same edge.
  const ring = <span aria-hidden className="pointer-events-none absolute inset-0 rounded-full shadow-[inset_0_0_0_1px_var(--logo-ring)]" />;

  if (src)
    return (
      <span {...label} className="relative inline-block shrink-0 overflow-hidden rounded-full bg-logo-plate" style={{ width: px, height: px }}>
        {/* Tiny static files from public/logos: next/image would add a request per size for no gain. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" width={px} height={px} loading={eager ? "eager" : "lazy"} decoding="async" draggable={false} className="block size-full select-none" />
        {ring}
      </span>
    );

  const mark = markText(key, px);
  return (
    <span {...label} className="relative inline-block shrink-0 rounded-full bg-logo-mark text-logo-mark-fg" style={{ width: px, height: px }}>
      <svg viewBox="0 0 40 40" width={px} height={px} className="block" aria-hidden>
        <text
          x="20"
          y="20.5"
          textAnchor="middle"
          dominantBaseline="central"
          fill="currentColor"
          fontSize={mark.units}
          fontWeight={650}
          letterSpacing={mark.text.length > 2 ? "-0.03em" : "-0.01em"}
          className="font-sans"
        >
          {mark.text}
        </text>
      </svg>
      {ring}
    </span>
  );
}

/** Overlapping logos for "borrowed against NVIDIA and Apple". Largest first, at most three, then "+N". */
export function AssetStack({ assets, size = 20 }: { assets: Asset[]; size?: 16 | 20 | 24 | 32 }) {
  const overlap = size >= 32 ? 10 : size >= 24 ? 8 : 6;
  const shown = assets.slice(0, 3);
  const extra = assets.length - shown.length;
  return (
    <span className="inline-flex items-center" role="img" aria-label={assets.map((a) => a.name).join(", ")}>
      {shown.map((a, i) => (
        <span
          key={a.symbol}
          className="inline-flex rounded-full"
          style={{ marginLeft: i === 0 ? 0 : -overlap, boxShadow: i === 0 ? undefined : "0 0 0 2px var(--surface)" }}
        >
          <AssetIcon asset={a} size={size} />
        </span>
      ))}
      {extra > 0 && (
        <span
          className="inline-grid place-items-center rounded-full bg-mark text-[10px] font-semibold text-mark-fg"
          style={{ width: size, height: size, marginLeft: -overlap, boxShadow: "0 0 0 2px var(--surface), inset 0 0 0 1px var(--logo-ring)" }}
        >
          +{extra}
        </span>
      )}
    </span>
  );
}

/* ------------------------------------------------------------------------------------------------
   Bars and meters
------------------------------------------------------------------------------------------------ */

/** Stacked bar showing how a total splits across parts. */
export function SplitBar({ parts, height = 8 }: { parts: { key: string; value: number; color: string; label?: string }[]; height?: number }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  return (
    <div
      // DIRECTION-V3 6.7.2: radius 4, 2px gaps between parts, no border. Callers put the numbers in a
      // legend, so the lighter ramp steps never carry meaning on their own.
      className="flex w-full gap-[2px] overflow-hidden rounded-xs"
      style={{ height }}
      role="img"
      aria-label={parts
        .filter((p) => p.value > 0 && p.label)
        .map((p) => `${p.label} ${total > 0 ? Math.round((p.value / total) * 100) : 0}%`)
        .join(", ") || "Split"}
    >
      {total > 0 ? (
        parts
          .filter((p) => p.value > 0)
          .map((p) => (
            <span key={p.key} className="h-full min-w-0" style={{ flexGrow: (p.value / total) * 100, flexBasis: 0, backgroundColor: p.color, backgroundImage: "var(--gloss-pill)" }} />
          ))
      ) : (
        <span className="h-full w-full bg-sunken" />
      )}
    </div>
  );
}

/** The one-hue data ramp for split bars (split-1..4 map to data-1, 2, 3 and 5 in globals.css). */
export const SPLIT_COLORS = ["var(--split-1)", "var(--split-2)", "var(--split-3)", "var(--split-4)"];
/** Colour for part `i`. With `n` parts above four, the ramp blends evenly from darkest to lightest. */
export const splitColor = (i: number, n?: number) =>
  n && n > SPLIT_COLORS.length
    ? `color-mix(in srgb, var(--split-1) ${Math.round(100 - (i / (n - 1)) * 100)}%, var(--split-4))`
    : SPLIT_COLORS[Math.min(i, SPLIT_COLORS.length - 1)];

const H_MIN = 0.8;
const H_MAX = 3;
const hPos = (h: number) => Math.max(0, Math.min(100, ((h - H_MIN) / (H_MAX - H_MIN)) * 100));

/** Loan health on a gauge: red zone up to 1.00, amber to 1.25, green fill up to the current value. */
export function HealthMeter({ health, compact = false }: { health: number | undefined; compact?: boolean }) {
  const has = health !== undefined && isFinite(health);
  const pct = has ? Math.max(2, hPos(health!)) : 0;
  const fill = !has ? "bg-press" : health! < 1 ? "bg-danger" : health! < 1.25 ? "bg-warn" : "bg-grow";
  const label = !has ? "No loan" : health! < 1 ? "Can be liquidated" : health! < 1.25 ? "Close to liquidation" : "Healthy";
  const liq = hPos(1);
  const warn = hPos(1.25);
  return (
    <div>
      <div
        className="relative h-2 rounded-full bg-sunken"
        role="meter"
        aria-label="Loan health"
        aria-valuemin={H_MIN}
        aria-valuemax={H_MAX}
        aria-valuenow={has ? Math.min(health!, H_MAX) : undefined}
        aria-valuetext={has ? `${health!.toFixed(2)}, ${label}` : "No loan"}
      >
        <span className="absolute inset-y-0 left-0 rounded-l-full bg-zone-danger" style={{ width: `${liq}%` }} />
        <span className="absolute inset-y-0 bg-zone-warn" style={{ left: `${liq}%`, width: `${warn - liq}%` }} />
        {has && (
          <span
            className={cx("gloss-pill absolute inset-y-0 rounded-full transition-colors duration-200", fill)}
            style={{ left: `${warn}%`, width: `${Math.max(0, pct - warn)}%` }}
          />
        )}
        <span className="absolute -top-1 h-4 w-0.5 rounded-full bg-ink" style={{ left: `${liq}%` }} />
        {has && (
          <span
            className="absolute -top-0.5 h-3 w-3 rounded-full bg-surface shadow-[0_0_0_2px_var(--ink)]"
            style={{ left: `calc(${pct}% - 6px)` }}
          />
        )}
      </div>
      {!compact && (
        <div className="mt-2 flex justify-between text-caption font-medium text-muted">
          <span>Liquidation 1.00</span>
          <span>
            {has && <span className="tabular-nums">Health {health!.toFixed(2)} · </span>}
            <span className={cx(!has ? "" : health! < 1 ? "text-danger" : health! < 1.25 ? "text-warn" : "text-grow")}>{label}</span>
          </span>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
   Status
------------------------------------------------------------------------------------------------ */

export function Spinner() {
  return (
    <span
      aria-hidden
      className="inline-block h-4 w-4 animate-[var(--animate-spin-slow)] rounded-full border-2 border-current border-t-transparent"
    />
  );
}

/** Flat status box: a soft tinted ground with a faint edge in its own colour. Never animated in. */
const STATUS_BOX = "mt-3 rounded-lg border border-current/20 px-3.5 py-2.5 text-small font-medium";

/**
 * Transaction progress. `done` is only set by useTx after every receipt came back successful, so the
 * check mark (which draws itself) only ever appears on a confirmed transaction.
 *
 * Screen readers: two live regions (polite for progress and success, alert for errors) are always
 * rendered and only their text changes, so the first "Confirm in your wallet" is announced too (a
 * region that arrives already filled is often skipped). They stay in place, so a TxStatus inside the
 * chat dock (aria-modal) or a <dialog> is still heard. They are visually hidden and absolutely
 * positioned, so they add no box, flex or grid gap; the visible box has no role, so nothing is read twice.
 */
export function TxStatus({ state }: { state: TxState }) {
  const polite = state.busy ? `${state.step}. Confirm in your wallet.` : !state.error && state.done ? state.done : "";
  const urgent = !state.busy && state.error ? state.error : "";
  const regions = (
    <>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {polite}
      </div>
      <div className="sr-only" role="alert" aria-atomic="true">
        {urgent}
      </div>
    </>
  );

  let box: ReactNode = null;
  if (state.busy)
    box = (
      <p className={cx(STATUS_BOX, "flex items-center gap-2 bg-sunken text-ink")}>
        <Spinner /> {state.step}. Confirm in your wallet.
      </p>
    );
  else if (state.error)
    box = (
      <p className={cx(STATUS_BOX, "break-words bg-danger-soft text-danger")}>
        {state.error}
        {/* Something was already sent in this run (an earlier step, or the step that then timed out): link it, so
            "it may still confirm" can be checked (lib/txError.ts explainTxError). */}
        {(state.hashes?.length ?? 0) > 0 &&
          state.hashes!.map((h, i) => (
            <Fragment key={h}>
              {" "}
              <a className="font-semibold underline underline-offset-2" href={`${EXPLORER}/tx/${h}`} target="_blank" rel="noreferrer">
                {state.hashes!.length > 1 ? `View step ${i + 1}` : "View transaction"}
              </a>
            </Fragment>
          ))}
        {/* The jurisdiction gate (lib/tx-eligibility.ts) stopped it for a missing attestation: show the way forward. */}
        {state.blocked === "attestation" && (
          <>
            {" "}
            <Link href="/start" className="font-semibold underline decoration-2 underline-offset-4">
              Confirm on the start page
            </Link>
          </>
        )}
      </p>
    );
  else if (state.done)
    box = (
      <p className={cx(STATUS_BOX, "flex items-center gap-2.5 bg-grow-soft text-grow")}>
        <span className="shrink-0">
          <SuccessCheck size={24} />
        </span>
        <span className="min-w-0">
          {state.done}{" "}
          {state.hash && (
            <a className="font-semibold underline underline-offset-2" href={`${EXPLORER}/tx/${state.hash}`} target="_blank" rel="noreferrer">
              View transaction
            </a>
          )}
        </span>
      </p>
    );
  return (
    <>
      {regions}
      {box}
    </>
  );
}

function NoticeIcon({ tone }: { tone: "info" | "warn" | "danger" | "grow" }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" width="16" height="16" className="mt-px shrink-0" focusable="false">
      {tone === "grow" ? (
        <>
          <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M5 8.2l2 2 4-4.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" />
        </>
      ) : tone === "info" ? (
        <>
          <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="8" cy="5" r="1" fill="currentColor" />
          <path d="M8 7.3v4.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </>
      ) : (
        <>
          <path d="M8 1.8l6.6 12H1.4z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M8 6.2v3.6" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <circle cx="8" cy="11.8" r="0.95" fill="currentColor" />
        </>
      )}
    </svg>
  );
}

/**
 * An in-page notice (Flat): a soft tinted ground, a faint edge in its own colour, a 16px status icon.
 * Legal and safety notices may be restyled, never removed or hidden.
 */
export function Notice({
  tone = "info",
  icon = true,
  children,
}: {
  tone?: "info" | "warn" | "danger" | "grow";
  /** Show the 16px status icon. Default true. */
  icon?: boolean;
  children: ReactNode;
}) {
  const styles = {
    info: "border-line bg-sunken text-ink",
    warn: "border-current/20 bg-warn-soft text-warn",
    danger: "border-current/20 bg-danger-soft text-danger",
    grow: "border-current/20 bg-grow-soft text-grow",
  }[tone];
  return (
    <div className={cx("flex gap-2.5 rounded-lg border px-3.5 py-3 text-small", styles)}>
      {icon && <NoticeIcon tone={tone} />}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** The loan risk line. Always visible wherever someone can borrow. */
export function RiskNote({ compact = false }: { compact?: boolean }) {
  if (compact)
    return (
      <p className="text-center text-caption text-muted">
        If prices fall far, part of your collateral can be sold to repay your loan. Not investment advice.
      </p>
    );
  return (
    <p className="text-caption text-muted">
      <span className="font-medium text-warn">Liquidation risk:</span> if prices fall far enough, part of your collateral can be sold to repay
      your loan. Not investment advice. <LearnMore href="/docs#borrowing">How borrowing works</LearnMore>
    </p>
  );
}

/** A label and value line (summaries, details). Inside a ReviewPanel use ReviewRow or the `items` prop. */
export function Row({ label, children, tip }: { label: ReactNode; children: ReactNode; tip?: ReactNode }) {
  return (
    <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-0.5 border-b border-line-soft py-2 text-small last:border-0">
      <span className="shrink-0 text-muted">{typeof label === "string" ? <LabelTip label={label} tip={tip} /> : label}</span>
      <span className="ml-auto min-w-0 max-w-full flex-[1_1_auto] break-words text-right tabular-nums text-ink">{children}</span>
    </div>
  );
}

/** One line of a ReviewPanel. */
export type ReviewItem = {
  /** What it is: "You pay", "You get at least", "Fee", "Network". */
  label: ReactNode;
  /** The figure or fact, always shown in full. */
  value: ReactNode;
  /** Explanation behind an (i) after a string label. */
  tip?: ReactNode;
  /** A short muted line under the value ("0.15% of each buy"). */
  hint?: ReactNode;
  /** The line that matters most (usually what you pay or get): bold and slightly larger. */
  emphasis?: boolean;
  tone?: "grow" | "warn" | "danger";
};

/** A ReviewPanel line as a component, for panels built from children. */
export function ReviewRow({ label, value, tip, hint, emphasis = false, tone }: ReviewItem) {
  const color = tone === "grow" ? "text-grow" : tone === "warn" ? "text-warn" : tone === "danger" ? "text-danger" : "text-ink";
  return (
    // When the value does not fit beside the label, it moves under it (right aligned) instead of
    // squeezing into a narrow column of broken lines.
    <div className="flex min-h-10 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-line py-2.5 last:border-0">
      <dt className={cx("shrink-0 text-small", emphasis ? "font-medium text-ink" : "text-muted")}>
        {typeof label === "string" ? <LabelTip label={label} tip={tip} /> : label}
      </dt>
      <dd className="ml-auto min-w-0 max-w-full flex-[1_1_auto] text-right">
        <span className={cx("break-words tabular-nums", color, emphasis ? "figure text-subhead" : "text-small font-medium")}>{value}</span>
        {/* w-0 min-w-full: the hint wraps to the value's column and never decides whether the row has to stack. */}
        {hint && <span className="mt-0.5 block w-0 min-w-full text-balance text-caption text-muted">{hint}</span>}
      </dd>
    </div>
  );
}

/**
 * The commit pattern for every money action (docs/design/DECISIONS.md 3): an inline summary of what
 * you pay, what you get, fees and network, placed directly above ONE primary button. No extra confirm
 * screen. Flat: a sunken panel with no border (it sits inside a card, so it never gets an outline).
 *
 * Values are never hidden, truncated or animated in: every Money inside renders static, and the
 * panel itself has no entrance animation.
 */
export function ReviewPanel({
  title,
  items,
  children,
  note,
  className = "",
}: {
  /** Optional heading, for example "Review". */
  title?: ReactNode;
  /** The lines, in reading order. */
  items?: ReviewItem[];
  /** Extra ReviewRow elements after `items`. */
  children?: ReactNode;
  /** A muted line under the rows (price guard, risk line). */
  note?: ReactNode;
  className?: string;
}) {
  return (
    <StaticFigures.Provider value={true}>
      <section className={cx("rounded-md bg-sunken px-4 py-1", className)}>
        {title && <h3 className="pb-1 pt-3 text-small font-semibold text-ink">{title}</h3>}
        <dl>
          {items?.map((it, i) => <ReviewRow key={i} {...it} />)}
          {children}
        </dl>
        {note && <p className="border-t border-line py-2.5 text-caption text-muted">{note}</p>}
      </section>
    </StaticFigures.Provider>
  );
}

/** "from → to" for the before and after summary of an action. */
export function BeforeAfter({ from, to, tone }: { from: ReactNode; to?: ReactNode; tone?: "grow" | "warn" | "danger" | "brand" }) {
  if (to === undefined) return <span className="tabular-nums">{from}</span>;
  const color = tone === "grow" ? "text-grow" : tone === "warn" ? "text-warn" : tone === "danger" ? "text-danger" : tone === "brand" ? "text-brand-ink" : "text-ink";
  return (
    <span className="inline-flex items-center gap-2 tabular-nums">
      <span className="text-muted">{from}</span>
      <span className="text-caption text-muted" aria-hidden>
        →
      </span>
      <span className="sr-only">to</span>
      <span className={cx("font-semibold", color)}>{to}</span>
    </span>
  );
}

export function AddressLink({ address, label }: { address: string; label?: string }) {
  return (
    <a
      // Monospace only for a raw address; a sentence label ("Your vault on the explorer") reads as normal text.
      className={cx("hit text-caption text-brand-ink underline decoration-brand-ink/30 underline-offset-2 transition-colors hover:decoration-brand-ink", !label && "font-mono")}
      href={`${EXPLORER}/address/${address}`}
      target="_blank"
      rel="noreferrer"
    >
      {label ?? `${address.slice(0, 8)}…${address.slice(-6)}`}
    </a>
  );
}

/**
 * An empty state (DIRECTION-V3 6.8): no border, a 40px sunken circle with a quiet glyph, an optional
 * 15px title, one or two muted lines and at most one action. Centred by default; `align="start"` for a
 * left-aligned column. Never dashed borders, halftone or illustrations.
 */
export function Empty({
  children,
  title,
  action,
  align = "center",
}: {
  /** One or two plain sentences. */
  children: ReactNode;
  /** Optional headline (15px). */
  title?: ReactNode;
  /** Optional single action, usually one Button or a buttonClass() link. */
  action?: ReactNode;
  align?: "start" | "center";
}) {
  const center = align === "center";
  return (
    <div className={cx("flex flex-col px-4 py-10 sm:px-6", center ? "items-center text-center" : "items-start text-left")}>
      {/* A satin disc in two hairline rings (globals.css .empty-mark): quiet, no illustration. */}
      <span aria-hidden className={cx("empty-mark grid h-10 w-10 place-items-center rounded-full text-icon-quiet", center ? "my-2" : "my-2 ml-2")}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 8.5 12 4l8 4.5v7L12 20l-8-4.5v-7Z" />
          <path d="M4 8.5 12 13l8-4.5M12 13v7" />
        </svg>
      </span>
      {title && <p className="mt-4 text-balance text-[15px] font-semibold leading-[22px] text-ink">{title}</p>}
      <div className={cx("max-w-[44ch] text-balance text-small text-muted", title ? "mt-1" : "mt-4")}>{children}</div>
      {action && <div className="mt-5 flex">{action}</div>}
    </div>
  );
}

/**
 * A grey placeholder in the shape of the content that is loading. Give ONE skeleton per loading group
 * a `label` ("Loading market data") so screen readers hear it once; the rest stay silent.
 */
export function Skeleton({ className = "", label }: { className?: string; label?: string }) {
  if (!label) return <span aria-hidden className={cx("skeleton block", className)} />;
  return (
    <span role="status" className={cx("skeleton block", className)}>
      <span className="sr-only">{label}</span>
    </span>
  );
}
