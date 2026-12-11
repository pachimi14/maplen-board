import { useTranslation } from "../../i18n/I18nContext.jsx";
import { formatCompactNeso, formatExactNeso, formatTimestamp } from "../domain/format.js";
import { describeVsAverage } from "../domain/postRevamp.js";

/**
 * IMPL_PLAN_SH75 §2-1: the first card of the SF tab -- today's expected cost,
 * how it compares with the pre-revamp period average, and until when it holds.
 * Presentational only. `average`/`days` are `null` when the range has no
 * pre-revamp history (§2-6: the comparison row is then not drawn).
 * IMPL_PLAN_SH70: `title` (an already translated string) replaces the SF
 * "name ☆a→☆b の今の期待強化費" first line -- the Cube tab passes its own;
 * omitted, the card is exactly what it was.
 */
export default function ConclusionCard({ name, startStar, targetStar, title: titleOverride, currentStatus, currentExpected, currentUpdatedAt, nextUpdateAt, average, days }) {
  const { t, language } = useTranslation();
  const ready = currentStatus === "ready" && currentExpected != null;

  const title = titleOverride ?? t("sfhistory.now.title", { name, start: startStar, target: targetStar });
  if (!ready) {
    return (
      <div className="sfh-summary-card">
        <div className="sfh-summary-label">{title}</div>
        <div className="sfh-summary-value text-sm text-amber-400" title={t("sfhistory.summary.currentUnavailableHint")}>
          {t("sfhistory.summary.currentUnavailable")}
        </div>
      </div>
    );
  }

  const comparison = average != null && days != null ? describeVsAverage(currentExpected, average) : null;
  const vsParams = { days, average: average != null ? formatCompactNeso(average) : "" };
  const hasNext = typeof nextUpdateAt === "string" && Date.parse(nextUpdateAt) > Date.now();
  const stamp = typeof currentUpdatedAt === "string" ? formatTimestamp(currentUpdatedAt, { locale: language }) : "";

  return (
    <div className="sfh-summary-card">
      <div className="sfh-summary-label">{title}</div>
      <div className="sfh-summary-value text-3xl text-cyan-300" title={formatExactNeso(currentExpected)}>
        {formatCompactNeso(currentExpected)}
      </div>
      {comparison ? (
        <p className="mt-1 text-sm text-slate-200">
          {comparison.kind === "same" ? (
            t("sfhistory.now.vsSame", vsParams)
          ) : (
            <span className={comparison.kind === "higher" ? "sfh-delta-up" : "sfh-delta-down"}>
              {t(comparison.kind === "higher" ? "sfhistory.now.vsHigher" : "sfhistory.now.vsLower", { ...vsParams, percent: comparison.percent })}
            </span>
          )}
        </p>
      ) : null}
      {hasNext ? (
        <p className="mt-1 text-xs text-slate-400">{t("sfhistory.now.untilNext", { date: formatTimestamp(nextUpdateAt, { locale: language }) })}</p>
      ) : null}
      {stamp ? <div className="sfh-summary-stamp">{t("sfhistory.summary.currentAsOf", { timestamp: stamp })}</div> : null}
    </div>
  );
}
