import { useTranslation } from "../../i18n/I18nContext.jsx";
import { formatAxisDate, formatCompactNeso, formatExactNeso } from "../domain/format.js";
import { buildRangeBar } from "../domain/postRevamp.js";
import { percentileText } from "./SummaryCards.jsx";

/**
 * IMPL_PLAN_SH75 §2-2: where today's price sits inside the pre-revamp period's
 * low..high. One horizontal bar: left end = low, right end = high, a thin tick
 * at the average, a blue mark + "今" at today's value (pinned to the edge, with
 * "高値の r 倍" / "安値の r 倍", when it is outside). Presentational only; the
 * wording of the position line is the existing `percentileText`.
 */
export default function RangeBarCard({ days, from, to, stats, current, percentile }) {
  const { t, language } = useTranslation();
  const bar = buildRangeBar({ low: stats.low, high: stats.high, average: stats.average, current });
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
      <div className="flex justify-between gap-2 text-xs tabular-nums text-slate-300">
        <span title={formatExactNeso(stats.low)}>{t("sfhistory.range.low", { value: formatCompactNeso(stats.low) })}</span>
        <span title={formatExactNeso(stats.average)}>{t("sfhistory.range.average", { value: formatCompactNeso(stats.average) })}</span>
        <span title={formatExactNeso(stats.high)}>{t("sfhistory.range.high", { value: formatCompactNeso(stats.high) })}</span>
      </div>
      <p className="mt-2 text-sm text-slate-200">
        {percentile != null ? percentileText(t, percentile) : "--"}
        {overText ? <span className="text-slate-400">{` (${overText})`}</span> : null}
      </p>
    </div>
  );
}
