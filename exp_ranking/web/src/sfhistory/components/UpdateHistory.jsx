import { useLayoutEffect, useRef } from "react";
import { formatChange } from "../domain/updateHistory.js";

// Each update gets a column even when prices stay flat. Keep the latest
// update in view on narrow screens without squeezing the price labels.
export default function UpdateHistory({ rows, language, t, cube = false }) {
  const scroller = useRef(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [rows]);
  if (!rows.length) return null;
  const cost = new Intl.NumberFormat(language, { maximumFractionDigits: 0 });
  const points = rows.slice().reverse();
  const values = points.map(p => p.value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = Math.max(high - low, high * 0.1, 1);
  const y = value => 82 + 88 * ((low + high) / 2 - value) / span;
  return (
    <section className="rounded-xl border border-slate-700 px-3 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <h2 className="text-sm font-semibold text-slate-200">
          {t(cube ? "sfhistoryCube.updateTitle" : "sfhistory.updates.title")} (NESO)
        </h2>
        <span className="text-xs text-slate-400">{t("sfhistory.updates.change")} · UTC</span>
      </div>
      <div ref={scroller} className="overflow-x-auto">
        <ol className="relative flex list-none p-0 text-center text-xs tabular-nums" style={{ minWidth: 132 * points.length }}>
          {points.map(({ date, value, change }, index) => {
            const top = y(value);
            const prev = points[index - 1];
            const below = value < prev?.value || value < points[index + 1]?.value;
            return (
              <li key={date + ":" + index} className="relative flex-1" style={{ height: 212 }}>
                <div className="absolute left-1/2 border-l border-dashed border-slate-600" style={{ top, bottom: 42 }} />
                {prev && change != null ? (
                  <svg aria-hidden="true" className="absolute top-0" style={{ left: "-50%", width: "100%", height: 158 }}
                    viewBox="0 0 100 158" preserveAspectRatio="none">
                    <path d={`M0 ${y(prev.value)} L100 ${top}`} fill="none" stroke="#60a5fa" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
                  </svg>
                ) : null}
                <div className="absolute inset-x-0 bottom-0 border-t border-slate-600 pt-2 text-slate-300">
                  <time dateTime={date}>{date}</time>
                  <div className={change > 0 ? "text-rose-400" : change < 0 ? "text-sky-400" : "text-slate-400"}>
                    {formatChange(change, language)}
                  </div>
                </div>
                <strong className="absolute inset-x-0 z-10 text-slate-100" style={{ top: below ? top + 10 : top - 24 }}><span className="rounded bg-slate-900 px-1" style={{ color: "#f1f5f9" }}>{cost.format(value)}</span></strong>
                <span aria-hidden="true" className="absolute left-1/2 z-10 h-3 w-3 -translate-x-1/2 rounded-full border-2 border-slate-100 bg-blue-500" style={{ top: top - 6 }} />
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
