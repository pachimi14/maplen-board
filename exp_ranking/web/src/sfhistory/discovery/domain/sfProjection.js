// IMPL_PLAN_SH53/SH54/SH55/SH57: the SF section's "if nobody enhances" line
// and table, moved out of DiscoveryRoot.jsx (unchanged logic) so it can be
// unit-tested without the React tree. NOT a forecast.
import { formatCompactNeso } from "../../domain/format.js";
import { buildExpectedSeries, computeCurrentExpected } from "../../domain/series.js";
import { requiredPriceStars } from "../../starforce.js";
import { latestPoint } from "./discoverySeries.js";
import {
  buildFutureBlanks,
  buildProjectedPoints,
  classifyProjection,
  nextDayStarts,
  nextUtcMidnight,
  projectPricesAt,
  projectionTable,
} from "./decayProjection.js";

// IMPL_PLAN_SH53: horizon of the dashed curve (D5), the table's hours (D6)
// and the curve's colour (distinct from the measured cyan line).
export const PROJECTION_HORIZON_MINUTES = 360;
export const PROJECTION_DEFAULT_STEP_MINUTES = 15;
export const PROJECTION_HOURS = [1, 3, 6];
export const PROJECTION_COLOR = "#fbbf24";

/** IMPL_PLAN_SH54/SH55: the SF section's line + table. `C` (formed) prices fall
 * at the day's base pace (decayProjection.js#formedDayBase); the line then
 * stops at the next 00:00 UTC re-set. Only `missing` data draws nothing. Every price goes through the existing expected-cost
 * functions -- no expected-cost math lives here. `null` = show nothing. */
export function buildSfProjection({ points, range, measuredSeries, granularityMinutes, formatRanges, tooltipLabel, referencePoints, referenceName }) {
  const last = latestPoint(points);
  if (!last || !range) return null;
  const { startStar, targetStar } = range;
  const cls = classifyProjection(points, requiredPriceStars(startStar, targetStar));
  if (cls.mode === "missing") return null;
  const formed = cls.mode === "formed";
  const firstResetIso = formed ? nextUtcMidnight(last.date) : undefined;
  if (formed && firstResetIso == null) return null;
  // IMPL_PLAN_SH57: with a reference series that lines up (D7) the line goes
  // on past the first 00:00 UTC re-set, up to the second one. Anything missing
  // -> `nextDay` is null and everything below is exactly the old behaviour.
  const nextDay = formed && referenceName ? nextDayStarts({ points, formedIndices: cls.formed, referencePoints }) : null;
  const untilIso = nextDay ? nextUtcMidnight(firstResetIso) : firstResetIso;
  const stepMinutes = Number.isInteger(granularityMinutes) && granularityMinutes > 0 ? granularityMinutes : PROJECTION_DEFAULT_STEP_MINUTES;
  const projected = buildProjectedPoints(last, cls.bases, { stepMinutes, horizonMinutes: PROJECTION_HORIZON_MINUTES, untilIso, nextDay: nextDay ?? undefined });
  const rows = buildExpectedSeries(projected, startStar, targetStar);
  if (rows.length < 2 || rows[0].expected == null) return null;
  const valueAt = (minutes, withNextDay = nextDay) => computeCurrentExpected(projectPricesAt(last, cls.bases, minutes, withNextDay ?? undefined), startStar, targetStar);
  const resetMinutes = formed ? (Date.parse(firstResetIso) - Date.parse(last.date)) / 60000 : Infinity;
  if (nextDay) {
    // D9: every "N hours later" row, then the three re-set rows, in time order.
    const at = (minutes) => new Date(Date.parse(last.date) + minutes * 60000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const timeline = [
      ...PROJECTION_HOURS.map((hours) => ({ order: 1, key: `after-${hours}`, labelKey: "sfhistoryDiscovery.projection.after", vars: { hours }, date: at(hours * 60), value: valueAt(hours * 60) })),
      { order: 0, key: "before-reset", labelKey: "sfhistoryDiscovery.projection.beforeReset", date: firstResetIso, value: valueAt(resetMinutes, null) },
      { order: 1, key: "after-reset", labelKey: "sfhistoryDiscovery.projection.afterReset", date: firstResetIso, value: valueAt(resetMinutes) },
      { order: 2, key: "before-reset-2", labelKey: "sfhistoryDiscovery.projection.beforeReset", date: untilIso, value: rows[rows.length - 1].expected },
    ].sort((a, b) => Date.parse(a.date) - Date.parse(b.date) || a.order - b.order);
    return {
      series: [...measuredSeries, ...buildFutureBlanks(rows)],
      extraSeries: [{ key: "projection", series: rows, color: PROJECTION_COLOR, strokeWidth: 1.5, tooltipLabel }],
      table: { rows: [], timeline, floorAt: null, reset: null },
      formed: { ranges: formatRanges(cls.formed), resetDate: firstResetIso, reference: referenceName },
    };
  }
  const tableRows = PROJECTION_HOURS.filter((hours) => hours * 60 < resetMinutes).map((hours) => ({
    hours,
    date: new Date(Date.parse(last.date) + hours * 3600000).toISOString().replace(/\.\d{3}Z$/, "Z"),
    value: valueAt(hours * 60),
  }));
  return {
    series: [...measuredSeries, ...buildFutureBlanks(rows)],
    extraSeries: [{ key: "projection", series: rows, color: PROJECTION_COLOR, strokeWidth: 1.5, tooltipLabel }],
    table: {
      rows: tableRows,
      floorAt: formed ? null : projectionTable(last.date, rows[0].expected, []).floorAt,
      reset: formed ? { date: untilIso, value: rows[rows.length - 1].expected } : null,
    },
    formed: formed ? { ranges: formatRanges(cls.formed), resetDate: untilIso } : null,
  };
}
