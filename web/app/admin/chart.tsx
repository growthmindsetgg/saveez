/**
 * A 30-day bar chart as inline SVG (server rendered, no script, no chart library). Today's bar is the
 * chartreuse one. An optional second series is drawn as a line. The exact numbers are in a table
 * under the chart for screen readers and copying.
 */

export type Point = { day: string; value: number };

const W = 600;
const H = 150;
const PAD = { top: 10, right: 8, bottom: 22, left: 36 };
const fmt = new Intl.NumberFormat("en-US");
const shortDay = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
};

export function DayChart({ title, unit, bars, line, lineUnit }: { title: string; unit: string; bars: Point[]; line?: Point[]; lineUnit?: string }) {
  const max = Math.max(1, ...bars.map((p) => p.value), ...(line ?? []).map((p) => p.value));
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const step = innerW / Math.max(1, bars.length);
  const barW = Math.max(2, step * 0.68);
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const totalBars = bars.reduce((s, p) => s + p.value, 0);
  const label = `${title}: ${fmt.format(totalBars)} ${unit} over the last ${bars.length} days, at most ${fmt.format(Math.max(0, ...bars.map((p) => p.value)))} in a day.`;
  const linePoints = line?.map((p, i) => `${(PAD.left + i * step + step / 2).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");

  return (
    <figure className="min-w-0">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-[14px] font-extrabold tracking-[-0.01em] text-ink">{title}</span>
        <span className="flex items-center gap-3 text-[12px] text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="inline-block size-2.5 rounded-[3px] bg-cobalt" /> {unit}
          </span>
          {line && (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="inline-block h-0.5 w-3 bg-ink" /> {lineUnit}
            </span>
          )}
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="mt-2 block h-auto w-full">
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(max * f)} y2={y(max * f)} className="stroke-line" strokeWidth={1} />
            <text x={PAD.left - 6} y={y(max * f) + 4} textAnchor="end" className="fill-muted text-[12px] tabular-nums">
              {fmt.format(Math.round(max * f))}
            </text>
          </g>
        ))}
        {bars.map((p, i) => {
          const h = Math.max(p.value > 0 ? 1.5 : 0, (p.value / max) * innerH);
          const today = i === bars.length - 1;
          return (
            <rect
              key={p.day}
              x={PAD.left + i * step + (step - barW) / 2}
              y={PAD.top + innerH - h}
              width={barW}
              height={h}
              rx={1.5}
              className={today ? "fill-brand stroke-outline" : "fill-cobalt"}
              strokeWidth={today ? 1.5 : 0}
            >
              <title>{`${shortDay(p.day)}: ${fmt.format(p.value)} ${unit}${line ? `, ${fmt.format(line[i]?.value ?? 0)} ${lineUnit}` : ""}`}</title>
            </rect>
          );
        })}
        {linePoints && <polyline points={linePoints} fill="none" className="stroke-ink" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
        {[0, Math.floor((bars.length - 1) / 2), bars.length - 1].map((i) =>
          bars[i] ? (
            <text key={i} x={PAD.left + i * step + step / 2} y={H - 6} textAnchor={i === 0 ? "start" : i === bars.length - 1 ? "end" : "middle"} className="fill-muted text-[12px]">
              {i === bars.length - 1 ? "Today" : shortDay(bars[i].day)}
            </text>
          ) : null,
        )}
      </svg>
      <details className="mt-2 text-[12px] text-muted">
        <summary className="cursor-pointer select-none font-bold text-ink-soft hover:text-ink">Show numbers</summary>
        <div className="mt-2 max-h-56 overflow-auto rounded-[10px] border border-line">
          <table className="w-full text-left tabular-nums">
            <thead className="sticky top-0 bg-surface">
              <tr>
                <th className="px-2 py-1 font-bold">Day (UTC)</th>
                <th className="px-2 py-1 text-right font-bold">{unit}</th>
                {line && <th className="px-2 py-1 text-right font-bold">{lineUnit}</th>}
              </tr>
            </thead>
            <tbody>
              {[...bars].reverse().map((p) => (
                <tr key={p.day} className="border-t border-line-soft">
                  <td className="px-2 py-1">{p.day}</td>
                  <td className="px-2 py-1 text-right">{fmt.format(p.value)}</td>
                  {line && <td className="px-2 py-1 text-right">{fmt.format(line.find((q) => q.day === p.day)?.value ?? 0)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
