import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "../../i18n/I18nContext.jsx";
import { formatAxisDate, formatCompactNeso, formatExactNeso } from "../domain/format.js";
import { buildRangeBar, placeAverageLabel } from "../domain/postRevamp.js";
import { describeCurrentPercentile } from "../domain/series.js";

// IMPL_PLAN_SH15 §2: `describeCurrentPercentile` (domain/series.js) turns the
// `currentPercentile` number into the "この期間の N% より安い" / "最も安い" /
// "最も高い" wording; this only picks which of the three i18n keys to render.
// (Moved here from SummaryCards.jsx by IMPL_PLAN_SH70, this card being its only user.)
export function percentileText(t, percentile) {
  const described = describeCurrentPercentile(percentile);
  if (described == null) return "--";
  if (described.kind === "lowest") return t("sfhistory.summary.percentileLowest");
  if (described.kind === "highest") return t("sfhistory.summary.percentileHighest");
  return t("sfhistory.summary.percentileCheaperThan", { percent: described.percent });
}

/**
 * IMPL_PLAN_SH75 §2-2: where today's price sits inside the pre-revamp period's
 * low..high. One horizontal bar: left end = low, right end = high, a thin tick
 * at the average, a blue mark + "今" at today's value (pinned to the edge, with
 * "高値の r 倍" / "安値の r 倍", when it is outside). Presentational only; the
 * wording of the position line is the existing `percentileText`.
 */
export default function RangeBarCard({ days, from, to, stats, current, percentile }) {
  const { t, language } = useTranslation();
  const rowRef = useRef(null);
  const lowRef = useRef(null);
  const avgRef = useRef(null);
  const highRef = useRef(null);
  const [avgLeft, setAvgLeft] = useState(null);
  const bar = buildRangeBar({ low: stats.low, high: stats.high, average: stats.average, current });
  // The average label sits under the average tick (the bar has 12px of
  // margin each side, so the tick is at 12 + fraction * (width - 24)); it is
  // measured after layout and nudged inward only if it would touch the
  // low / high labels.
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row || !bar || bar.average == null) return undefined;
    const measure = () => {
      const rowWidth = row.clientWidth;
      setAvgLeft(placeAverageLabel({
        centerPx: 12 + bar.average * (rowWidth - 24),
        avgWidth: avgRef.current.offsetWidth,
        rowWidth,
        lowWidth: lowRef.current.offsetWidth,
        highWidth: highRef.current.offsetWidth,
      }));
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(row);
    return () => observer?.disconnect();
  });
  if (!bar) return null;
  const pct = (fraction) => `${(fraction * 100).toFixed(2)}%`;
  const overText = bar.over
    ? t(bar.over === "above" ? "sfhistory.range.aboveHigh" : "sfhistory.range.belowLow", { ratio: bar.ratio.toFixed(2) })
    : null;
  const date = (iso) => formatAxisDate(iso, { locale: language });

  return (
    <div className="sfh-summary-card">
      <div className="sfh-summary-label">{t("sfhistory.range.title", { days, from: date(from), to: date(to) })}</div>
      <div className="relative mx-3 mt-6 mb-2 h-2 rounded-full" style={{ background: "rgba(148,163,184,0.35)" }} data-testid="range-bar">
        {bar.average != null ? (
          <span className="absolute top-[-4px] h-4 w-0.5 -translate-x-1/2 rounded" style={{ left: pct(bar.average), background: "#e2e8f0" }} />
        ) : null}
        <span className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ left: pct(bar.current) }}>
          <span className="block h-3.5 w-3.5 rounded-full border-2" style={{ background: "#3b82f6", borderColor: "#e2e8f0" }} />
          <span className="absolute bottom-full left-1/2 mb-0.5 -translate-x-1/2 text-xs font-semibold" style={{ color: "#60a5fa" }}>{t("sfhistory.range.now")}</span>
        </span>
      </div>
      <div ref={rowRef} className="relative h-4 text-xs tabular-nums text-slate-300">
        <span ref={lowRef} className="absolute left-0 whitespace-nowrap" title={formatExactNeso(stats.low)}>{t("sfhistory.range.low", { value: formatCompactNeso(stats.low) })}</span>
        <span ref={avgRef} className="absolute whitespace-nowrap" style={{ left: avgLeft ?? 0, visibility: avgLeft == null ? "hidden" : "visible" }} title={formatExactNeso(stats.average)}>{t("sfhistory.range.average", { value: formatCompactNeso(stats.average) })}</span>
        <span ref={highRef} className="absolute right-0 whitespace-nowrap" title={formatExactNeso(stats.high)}>{t("sfhistory.range.high", { value: formatCompactNeso(stats.high) })}</span>
      </div>
      <p className="mt-2 text-sm text-slate-200">
        {percentile != null ? percentileText(t, percentile) : "--"}
        {overText ? <span className="text-slate-400">{` (${overText})`}</span> : null}
      </p>
    </div>
  );
}
