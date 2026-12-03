"use client";

import { cx } from "@/components/ui";
import { cardActionClass, cardGhostClass } from "@/components/styles";
import type { ChecklistStep } from "@/lib/business";

function Tick() {
  return (
    <svg viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="square" aria-hidden>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

/**
 * First steps for a business: register, fund the treasury, add the team, run payroll (Flat). The
 * payroll page orders its sections the same way. Each open step has a link that scrolls to the part
 * of the page that does it (`onGo`). Hidden by the page once every step is done.
 */
export function BusinessChecklist({
  steps,
  done,
  total,
  next,
  onGo,
}: {
  steps: ChecklistStep[];
  done: number;
  total: number;
  next: ChecklistStep["id"] | null;
  onGo: (id: ChecklistStep["id"]) => void;
}) {
  const share = total ? Math.round((done / total) * 100) : 0;
  return (
    <section aria-labelledby="first-steps-title" className="min-w-0 rounded-lg border border-line bg-surface p-4 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="first-steps-title" className="text-subhead font-semibold text-ink">
          Get payroll running
        </h2>
        <span className="text-small tabular-nums text-muted">
          {done} of {total} done
        </span>
      </div>
      <p className="mt-1 max-w-[60ch] text-small text-muted">Only funding and paying move money, and you confirm each one in your wallet.</p>
      <div
        className="mt-3 h-2 overflow-hidden rounded-xs bg-sunken"
        role="progressbar"
        aria-label="First steps done"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
      >
        <div className="h-full rounded-xs bg-ink" style={{ width: `${share}%` }} />
      </div>
      <ol className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {steps.map((s, i) => {
          const isNext = s.id === next;
          return (
            <li key={s.id} className="flex items-start gap-3">
              <span
                className={cx(
                  "grid h-7 w-7 shrink-0 place-items-center rounded-sm text-caption font-semibold tabular-nums",
                  s.done ? "bg-grow-soft text-grow" : isNext ? "bg-ink text-canvas" : "border border-line-strong text-muted",
                )}
              >
                {s.done ? (
                  <>
                    <Tick />
                    <span className="sr-only">Done:</span>
                  </>
                ) : (
                  i + 1
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className={cx("text-small font-semibold", s.done ? "text-muted" : "text-ink")}>{s.title}</div>
                {!s.done && <p className="mt-0.5 text-caption text-muted">{s.text}</p>}
                {!s.done && !s.unavailable && (
                  <button
                    type="button"
                    onClick={() => onGo(s.id)}
                    className={isNext ? cx(cardActionClass, "mt-2") : cx(cardGhostClass, "card-action -ml-3 mt-1 gap-1.5 pr-2.5")}
                  >
                    {isNext ? "Do this now" : "Go there"}
                    <span className="sr-only">: {s.title}</span>
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
