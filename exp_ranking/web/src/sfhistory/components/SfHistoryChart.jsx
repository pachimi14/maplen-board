import { formatChange } from "../domain/updateHistory.js";
import { CartesianGrid, Customized, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useTranslation } from "../../i18n/I18nContext.jsx";
import { withDeltas } from "../domain/series.js";
import { filledBandRange, isOpenPoint, revampBoundaryRow, withChartColumns } from "../domain/chartColumns.js";
import { computeYAxis, pickVisibleLabels } from "../domain/postRevamp.js";
import { REVAMP_AT } from "../starforceRevamp.js";
import {
  bucketDisplayDate,
  formatAxisDate,
  formatBucketRange,
  formatCompactNeso,
  formatExactNeso,
  formatSignedCompactNeso,
  formatTooltipDate,
  formatTooltipDateLocal,
} from "../domain/format.js";

// IMPL_PLAN_SH14 §2 (2026-08-05, user decision): reverts IMPL_PLAN_SH11 §2's
// viewer-local-time axis ticks / tooltip time line back to a fixed UTC --
// `data` itself (the `date` ISO strings) is unchanged, only unaffected by
// the choice of display zone as it always was. `formatAxisDate`/
// `formatTooltipDate` (domain/format.js) still take no `timeZone` option --
// the X axis below stays UTC-only by this plan's own choice (IMPL_PLAN_SH29
// §1: "軸ラベルは場所が狭いので UTC のみでよい" -- the axis has materially
// less width than a tooltip, and `minTickGap={24}` already thins ticks
// aggressively; a second stacked line per tick would either overlap or
// force ticks sparser than the single-line UTC axis already needs. This
// implementer's judgment call, made explicit here as the plan's §1 asked
// for regardless of which way it landed).
//
// IMPL_PLAN_SH29 §1 (2026-08-06, user decision): the tooltip now shows a
// *second* line under the UTC one -- the viewer's own local time, via the
// new `formatTooltipDateLocal` (domain/format.js), which is additive to
// `formatTooltipDate`/`bucketDisplayDate` here, not a replacement of either.
// UTC stays primary/authoritative (SH-14's decision, unchanged); local is
// always the smaller, secondary line, always zone-labeled (never shown
// unlabeled) -- see `ChartTooltipContent` below.
//
// IMPL_PLAN_SH18 §1/§3 (2026-08-05, user decision, reverses design §8's
// "ラベルは区間開始"): a row's own `date` (bucket start, still what
// `formatBucketRange`'s range note reads -- SH-17's range note is
// unchanged, plan (c)) is no longer what gets shown as *the* time -- see
// `bucketDisplayDate` (domain/format.js) for the "+4h, except the still-
// open bucket keeps `asOf`" rule this file now applies at both the axis
// (`withChartColumns`'s new `displayDate` column) and the tooltip
// (`ChartTooltipContent`'s `timeLabel`) below.

// IMPL_PLAN_SH5 §2: recharts LineChart, Expected only (design §12: no
// p50/p70/p90). ReferenceLine = period average; high/low are read off the
// summary cards rather than duplicated as extra chart lines (design's own
// "装飾控えめ" -- avoids clutter on a series that can already have gaps).
//
// IMPL_PLAN_SH9 §4 scope note: the line/dot/axis colors below stay a fixed
// cyan (#22d3ee) regardless of the 4-color theme picker -- a deliberate,
// documented choice (data-series color locked for readability/consistency
// across theme switches, same rationale many finance dashboards use), not
// an oversight. Only the surrounding chrome (backgrounds, borders, tabs,
// summary text -- sfhistory.css) responds to the picker.
//
// IMPL_PLAN_SH38 §1-2: the `<ReferenceArea className="sfh-filled-band">`
// band below (color: `--sfh-color-filled-band`, sfhistory.css) follows this
// same "fixed, not theme-color-branched" rule, for the same reason -- see
// that CSS variable's own comment.
/**
 * IMPL_PLAN_SH56: which extra series (if any) explains a row whose main
 * `expected` is null. `extraTooltips` = `[{ key, label, color }]` -- ONLY the
 * extra series that passed `tooltipLabel`, in `extraSeries` order. Returns
 * `{ label, color, expected, delta }` for the first one that has a value on
 * this row (columns `expected_<key>` / `delta_<key>` from
 * `mergeExtraSeriesColumns`), else `null`. A row with a main value always
 * gives `null` (the main series wins). Pure; no JSX.
 */
export function extraTooltipPoint(row, extraTooltips) {
  if (!row || row.expected != null || !Array.isArray(extraTooltips)) return null;
  for (const { key, label, color } of extraTooltips) {
    const expected = row[`expected_${key}`];
    if (expected != null) return { label, color, expected, delta: row[`delta_${key}`] ?? null };
  }
  return null;
}

const formatMonthDay = (date) => `${date.getUTCMonth() + 1}/${date.getUTCDate()}`;
const POST_COLOR = "#3b82f6";
const POST_LABEL_COLOR = "#60a5fa";
const REVAMP_LINE_COLOR = "#f472b6";
const isPostKey = (value) => typeof value === "string" && value.startsWith("post:");
const finiteNumber = (value) => typeof value === "number" && Number.isFinite(value);

/**
 * IMPL_PLAN_SH75 §2-4: the rows appended after the pre-revamp rows for the
 * blue line. `columns` = `buildPostColumns`'s output; `plot(value)` = the value
 * actually drawn (pinned to the axis edge when it is off the axis). `date` is
 * the period start; `displayDate` (the axis key) is unique per column.
 */
export function buildPostRows(columns, plot = (value) => value) {
  return columns.map((column) => ({
    date: column.start,
    displayDate: column.key,
    postValue: plot(column.value),
    postRaw: column.value,
    postChange: column.change,
    postStart: column.start,
    postFirst: column.first,
    postPeriodIndex: column.periodIndex,
  }));
}

/**
 * IMPL_PLAN_SH75 §2-4: everything the chart needs to draw the post-revamp part,
 * from `postRevamp = { columns, tiers: [{ label, value }] }` and the pre-revamp
 * rows. `axis` = `computeYAxis` of the pre-revamp range + every post value;
 * `plot` pins an off-axis value to the edge; `tiers` = only the dots inside the
 * axis; `current` = the last column's value and where it sits (`in`/`high`/`low`).
 * Returns `null` without columns / pre-revamp values.
 */
export function buildPostModel(postRevamp, preRows) {
  const columns = Array.isArray(postRevamp?.columns) ? postRevamp.columns : [];
  const pre = preRows.map((row) => row.expected).filter(finiteNumber);
  if (!columns.length || !pre.length) return null;
  // IMPL_PLAN_SH70: overlaid extra lines (`confirmed_<key>` / `bridge_<key>`
  // columns, only the Cube tab has them) must not be clipped by the fixed axis.
  // The axis, where the current price sits (in / pinned) and the "x times the
  // pre-revamp high/low" ratio all come from the main line exactly as on the SF
  // tab; the axis is only extended afterwards if an overlaid line leaves it.
  // No extra lines -> identical.
  const overlay = [];
  for (const row of preRows) {
    for (const key of Object.keys(row)) {
      if ((key.startsWith("confirmed_") || key.startsWith("bridge_")) && finiteNumber(row[key])) overlay.push(row[key]);
    }
  }
  const tiers = (Array.isArray(postRevamp.tiers) ? postRevamp.tiers : []).filter((tier) => finiteNumber(tier?.value));
  const columnValues = [...new Set(columns.map((column) => column.value))];
  const values = [...columnValues, ...tiers.map((tier) => tier.value)];
  const low = Math.min(...pre);
  const high = Math.max(...pre);
  const baseAxis = computeYAxis({ low, high, values });
  let axis = baseAxis;
  if (overlay.length) {
    const overlayLow = Math.min(...overlay);
    const overlayHigh = Math.max(...overlay);
    if (overlayLow < baseAxis.min || overlayHigh > baseAxis.max) {
      const inside = values.filter((_, index) => baseAxis.placement[index] === "in");
      const widened = computeYAxis({ low: Math.min(low, overlayLow), high: Math.max(high, overlayHigh), values: inside });
      // A value that was pinned to the old edge but now lies inside the extended
      // axis is drawn at its real height ("in"); one still outside stays pinned.
      const placement = values.map((value, index) => {
        if (baseAxis.placement[index] === "in") return "in";
        return value > widened.max ? "high" : value < widened.min ? "low" : "in";
      });
      axis = { ...widened, placement };
    }
  }
  const placementOf = new Map(columnValues.map((value, index) => [value, axis.placement[index]]));
  const plot = (value) => (placementOf.get(value) === "high" ? axis.max : placementOf.get(value) === "low" ? axis.min : value);
  const currentValue = columns[columns.length - 1].value;
  return {
    axis,
    low,
    high,
    rows: buildPostRows(columns, plot),
    tiers: tiers.filter((_, index) => axis.placement[columnValues.length + index] === "in"),
    current: { value: currentValue, placement: placementOf.get(currentValue) ?? "in", plotted: plot(currentValue) },
    revampKey: columns[0].key,
    periodStarts: columns.filter((column) => column.first && column.periodIndex > 0).map((column) => ({ key: column.key, start: column.start })),
    lastKey: columns[columns.length - 1].key,
  };
}

/**
 * IMPL_PLAN_SH75 §2-4: the blue point + "今 ..." label at the right edge and the
 * hollow premium-tier dots with their names (a name within 12px of the last
 * drawn one is skipped). Drawn through `<Customized>`, which hands over the
 * chart's axis scales.
 */
function PostMarks({ xAxisMap, yAxisMap, lastKey, currentY, currentLabel, labelBelow, tiers }) {
  const xScale = Object.values(xAxisMap ?? {})[0]?.scale;
  const yScale = Object.values(yAxisMap ?? {})[0]?.scale;
  if (!xScale || !yScale) return null;
  const x = xScale(lastKey);
  const cy = yScale(currentY);
  if (!finiteNumber(x) || !finiteNumber(cy)) return null;
  const tierYs = tiers.map((tier) => yScale(tier.value));
  const shown = pickVisibleLabels(tierYs);
  const textProps = { fontSize: 11, paintOrder: "stroke", stroke: "#0f172a", strokeWidth: 3, strokeLinejoin: "round" };
  return (
    <g className="sfh-post-marks">
      {tiers.map((tier, index) => (
        <g key={tier.label}>
          <circle cx={x} cy={tierYs[index]} r={3} fill="#0f172a" stroke="#e2e8f0" strokeWidth={1.5} />
          {shown[index] ? (
            <text x={x + 7} y={tierYs[index] + 4} fill="#cbd5e1" {...textProps}>
              {tier.label}
            </text>
          ) : null}
        </g>
      ))}
      <circle cx={x} cy={cy} r={4.5} fill={POST_COLOR} stroke="#e2e8f0" strokeWidth={1.5} />
      <text x={x - 8} y={labelBelow ? cy + 16 : cy - 8} textAnchor="end" fill={POST_LABEL_COLOR} fontWeight={600} {...textProps}>
        {currentLabel}
      </text>
    </g>
  );
}

function ChartTooltipContent({ active, payload, average, t, language, pointKind = "bucket", extraTooltips = [], postTooltipKey = "sfhistory.chart.tooltipPostRevamp" }) {
  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload;
  if (!point) return null;
  if (point.postStart != null) {
    return (
      <div className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm shadow-lg">
        <div className="text-slate-400">{t(postTooltipKey, { date: formatAxisDate(point.postStart, { locale: language }) })}</div>
        <div className="mt-0.5 font-bold tabular-nums" style={{ color: POST_LABEL_COLOR }}>{formatExactNeso(point.postRaw)}</div>
        <div>{t("sfhistory.updates.change")} {formatChange(point.postChange, language)}</div>
      </div>
    );
  }
  // IMPL_PLAN_SH56: a row whose MAIN value is null (e.g. a future point on the
  // "if nobody enhances" dashed line) can still be explained by an extra
  // series that asked for it via `tooltipLabel`.
  const extra = point.expected == null ? extraTooltipPoint(point, extraTooltips) : null;
  if (extra) {
    const when = pointKind === "instant" ? point.date : bucketDisplayDate(point);
    const extraTime = formatTooltipDate(when, { locale: language });
    const extraLocalTime = formatTooltipDateLocal(when, { locale: language });
    return (
      <div className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm shadow-lg">
        {extraTime != null ? (
          <div className="text-slate-400">
            <div>{extraTime}</div>
            {extraLocalTime ? <div className="text-[11px] text-slate-500">{extraLocalTime}</div> : null}
          </div>
        ) : null}
        <div className="mt-0.5 text-xs text-slate-300">{extra.label}</div>
        <div className="font-bold tabular-nums" style={{ color: extra.color }}>
          {formatExactNeso(extra.expected)}
        </div>
        {extra.delta != null ? (
          <div className={`mt-1 tabular-nums ${extra.delta >= 0 ? "sfh-delta-up" : "sfh-delta-down"}`}>
            {t("sfhistory.chart.tooltipDeltaFromPrev", { delta: formatSignedCompactNeso(extra.delta) })}
          </div>
        ) : null}
      </div>
    );
  }
  if (point.expected == null) return null;
  const diffFromAverage = average != null ? point.expected - average : null;
  // IMPL_PLAN_SH17 §4-1 (revises IMPL_PLAN_SH16's own §1/§4 fix, per the
  // 2026-08-05 user decision): `point.asOf` is only ever present on the
  // still-open ("未終了") bucket's point (server-side: app.py only attaches
  // it there). When present, it is the *time* to show -- the current
  // instant the value is as-of, even though the point's *position* stays at
  // the bucket's own start (`point.date`, unchanged). Either way there is
  // always a real time to show -- SH-16's "time missing entirely" fix is
  // preserved.
  //
  // IMPL_PLAN_SH14 §2: still rendered in UTC (+ weekday) via
  // `formatTooltipDate`'s `{ locale }`, unchanged from SH8/SH14.
  //
  // IMPL_PLAN_SH18 §3 (2026-08-05, user decision, reverses design §8):
  // every other point kind (confirmed, elapsed-but-unaggregated) no
  // longer shows `point.date` (its own bucket *start*) here -- it shows
  // the bucket's *end* instead, via `bucketDisplayDate(point)` (same
  // `asOf` result as SH-17 for a still-open point; see that function's own
  // doc comment for the full three-way rule and its future-time guard).
  const dateOptions = { locale: language };
  // IMPL_PLAN_SH51 §1-1: an "instant" point is one real timestamp -- shown
  // as-is, with no 4h bucket range (the default "bucket" path is unchanged).
  const isInstant = pointKind === "instant";
  const timeLabel = formatTooltipDate(isInstant ? point.date : bucketDisplayDate(point), dateOptions);
  // IMPL_PLAN_SH29 §1: same instant as `timeLabel` above, read on the
  // viewer's own local clock instead -- rendered directly under it (smaller,
  // dimmer) so UTC stays the primary/authoritative reading (SH-14) while
  // the local time is always available right next to it, always explicitly
  // zone-labeled (`formatTooltipDateLocal` -> `formatTimeZoneLabel`, never
  // an unlabeled local time).
  const localTimeLabel = formatTooltipDateLocal(isInstant ? point.date : bucketDisplayDate(point), dateOptions);
  // IMPL_PLAN_SH17 §4-2: replaces SH-7's static `tooltipBucketNote`/
  // `tooltipProvisional` pair with the bucket's own `HH:MM–HH:MM` range,
  // always derived from `point.date` (the bucket-start position, never
  // `asOf`) -- this is what explains *why* the point sits where it does.
  // `point.asOf` presence is the sole "is this still open" signal (only the
  // unified in-progress point ever carries it, per app.py); a completed-
  // but-unaggregated bucket (also `provisional`, but no `asOf`) gets the
  // same plain range as a confirmed bucket -- it already fully elapsed, it
  // just hasn't been persisted to the 4h table yet.
  const bucketRange = isInstant ? null : formatBucketRange(point.date);
  const isOpenBucket = point.asOf != null;
  return (
    <div className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm shadow-lg">
      {timeLabel != null ? (
        <div className="text-slate-400">
          <div>{timeLabel}</div>
          {/* IMPL_PLAN_SH29 §1: the secondary local-time line -- UTC above
              stays primary. */}
          {localTimeLabel ? <div className="text-[11px] text-slate-500">{localTimeLabel}</div> : null}
        </div>
      ) : null}
      <div className="mt-0.5 font-bold text-cyan-300 tabular-nums">{formatExactNeso(point.expected)}</div>
      {/* IMPL_PLAN_SH12 §2: `.sfh-delta-up`/`.sfh-delta-down` (sfhistory.css)
          instead of Tailwind's `text-rose-400`/`text-emerald-400` -- the
          latter silently failed to resolve inside `.sfh-root` and fell
          through to `--theme-focus`, making a price *increase* render in
          the same color as the Expected value on every non-green theme. */}
      {point.delta != null ? (
        <div className={`mt-1 tabular-nums ${point.delta >= 0 ? "sfh-delta-up" : "sfh-delta-down"}`}>
          {t("sfhistory.chart.tooltipDeltaFromPrev", { delta: formatSignedCompactNeso(point.delta) })}
        </div>
      ) : null}
      {diffFromAverage != null ? (
        <div className={`mt-1 tabular-nums ${diffFromAverage >= 0 ? "sfh-delta-up" : "sfh-delta-down"}`}>
          {t("sfhistory.chart.tooltipDeltaFromAverage", { delta: formatSignedCompactNeso(diffFromAverage) })}
        </div>
      ) : null}
      {bucketRange != null ? (
        <div className={`mt-1.5 text-xs ${isOpenBucket ? "text-amber-400" : "text-slate-500"}`}>
          {t(isOpenBucket ? "sfhistory.chart.tooltipBucketRangeOpen" : "sfhistory.chart.tooltipBucketRange", {
            start: bucketRange.start,
            end: bucketRange.end,
          })}
        </div>
      ) : null}
    </div>
  );
}

// IMPL_PLAN_SH19 §1/§4 (2026-08-05 P0 fix): `isOpenPoint`/`withChartColumns`
// moved to `domain/chartColumns.js` (pure, DOM-free -- see that file's own
// header comment for the full `closed`-vs-`provisional` rationale and why
// this needed to be independently unit-testable). Only the JSX-dependent
// `ProvisionalDot` marker stays here.
//
// IMPL_PLAN_SH7 §4 (updated by SH19 §4 to key off `closed`, see
// `domain/chartColumns.js#isOpenPoint`): only the *marker* for the
// still-open point is drawn (a hollow/open circle -- "中抜き"), never for
// anything else on the `bridge` series (its other end is the last confirmed
// point, already rendered, undotted, by the solid `confirmed` line below).
//
// IMPL_PLAN_SH44 §2-2 (g): `color` is now a prop (default "#22d3ee", the
// exact literal this component always used before this plan) so the same
// marker can be reused for an overlaid cube line's own dashed segment,
// still keyed off the same `closed`-based `isOpenPoint` -- "4本それぞれで
// 未終了足が破線になる" falls out of this for free, since every cube type's
// series is built from the very same points (`domain/cubeSeries.js#
// buildCubeSeries`) and therefore carries the same `closed` flag at the
// same index (see that function's own header).
function ProvisionalDot({ cx, cy, payload, color = "#22d3ee" }) {
  if (!isOpenPoint(payload) || cx == null || cy == null) return null;
  return <circle cx={cx} cy={cy} r={4} fill="none" stroke={color} strokeWidth={2} />;
}

/**
 * IMPL_PLAN_SH44 §2-2: merges N additional, already `withChartColumns`-
 * processed row arrays into `mainRows`' own row objects, keyed by the
 * shared `date` field -- each additional array's own `confirmed`/`bridge`
 * columns land under `confirmed_${key}`/`bridge_${key}` on the matching
 * `mainRows` row, so a single recharts `data` array can drive one <Line>
 * pair per series while `mainRows`' own fields (what the 2 pre-existing
 * <Line>s and `ChartTooltipContent` already read: `expected`/`delta`/
 * `confirmed`/`bridge`/`displayDate`/...) are completely untouched.
 *
 * Never re-runs `isOpenPoint`/`withChartColumns` itself (`domain/
 * chartColumns.js`'s own computation is unchanged by this plan, per plan
 * §5) -- callers already ran that SAME, unmodified function once per
 * series; this only zips the already-computed *results* together.
 *
 * `extraRowsList` entries whose `date` has no match in `mainRows` are
 * skipped, not thrown on -- defensive only: every one of this plan's own
 * callers derives every series (main and extra) from the very same
 * `/sf-history/cube-prices` `points` array via `buildCubeSeries`
 * (`domain/cubeSeries.js`), so the `date` sequence is identical across all
 * of them in practice.
 *
 * `extraRowsList.length === 0` returns `mainRows` itself, unchanged (not a
 * copy) -- this is what keeps `SfHistoryChart`'s existing call sites (no
 * `extraSeries` prop passed at all) on the exact same `data` array shape
 * this component has always produced (plan (j)).
 */
export function mergeExtraSeriesColumns(mainRows, extraRowsList) {
  if (!extraRowsList.length) return mainRows;
  const byDate = new Map(mainRows.map((row) => [row.date, { ...row }]));
  for (const { key, rows, tooltipLabel } of extraRowsList) {
    for (const row of rows) {
      const target = byDate.get(row.date);
      if (!target) continue;
      target[`confirmed_${key}`] = row.confirmed;
      target[`bridge_${key}`] = row.bridge;
      // IMPL_PLAN_SH56: only a series that asked for a tooltip gets the
      // extra value/delta columns -- every other caller's rows are unchanged.
      if (tooltipLabel != null) {
        target[`expected_${key}`] = row.expected;
        target[`delta_${key}`] = row.delta;
      }
    }
  }
  return Array.from(byDate.values());
}

// IMPL_PLAN_SH38 §0/§1: a band's leading-gap fill (SH-37,
// `priceGapFill.js`, read via `filledBands` -- see `domain/chartColumns.js#
// filledBandRange`'s own header for why the union is always one contiguous
// range) gets a THIRD, separate channel -- a background `<ReferenceArea>`,
// deliberately NOT the dashed line (§0: "同じ線種に2つ目の意味を載せない";
// the dashed line stays exactly what SH-19 fixed it to mean: the one
// still-open, not-yet-ended 4-hour bucket). The two can and do appear
// together on the same chart (e.g. Hat 0->22: the filled band ends 8/20,
// the dashed segment is the chart's own last point) -- they read as
// distinct because they are on different visual channels (fill vs. stroke)
// entirely, not different styles of the same channel.
// IMPL_PLAN_SH44 §2-2: `mainColor`/`mainStrokeWidth`/`extraSeries` are new,
// all with the exact defaults this component's 2 <Line>s have always
// hardcoded ("#22d3ee" / 2 / no extra lines at all) -- every existing call
// site (SfHistoryRoot.jsx's own SF History chart, and this component's own
// pre-SH44 tests) omits all 3, so its rendered output is byte-for-byte
// unchanged (plan (j): "単系列で呼んだときの SF History の描画が1ピクセルも
// 変わらない"). `extraSeries` is `[{ key, series, color, strokeWidth }]` --
// each entry gets its own confirmed/dashed <Line> pair, merged onto the
// same `data` array via `mergeExtraSeriesColumns` above so every line
// shares one x-axis; this component itself does not know or care that its
// only caller for a non-empty `extraSeries` is the cube-prices page
// (`CubePricesRoot.jsx`) comparing multiple cube sub-types -- it is a
// generic "overlay more lines on the same chart" capability, not
// cube-specific.
// The SF tab's expected-value legend is only right for the SF tab; the Cube
// tab passes `revampLegend={false}` to keep the vertical line but show its own
// note instead. Default `true` leaves every other caller unchanged.
export function shouldShowRevampLegend(revampRow, revampLegend = true) {
  return Boolean(revampRow) && revampLegend !== false;
}

export default function SfHistoryChart({ series, average, filledBands, mainColor = "#22d3ee", mainStrokeWidth = 2, extraSeries = [], pointKind = "bucket", revampAt, revampLegend = true, postRevamp }) {
  // IMPL_PLAN_SH70: `postRevamp.labels` = { legendPre, legendPost (already
  // translated strings), tooltipKey (i18n key taking {{date}}) } lets the Cube
  // tab word the legend/tooltip as prices, not expected costs. Omitted -> the
  // SF tab's own wording.
  const { t, language } = useTranslation();
  const mainData = withChartColumns(withDeltas(series), { pointKind });
  const extraRowsList = extraSeries.map(({ key, series: extraSeriesRows, color, strokeWidth, tooltipLabel }) => ({
    key,
    color,
    strokeWidth: strokeWidth ?? 1.5,
    rows: withChartColumns(withDeltas(extraSeriesRows), { pointKind }),
    ...(tooltipLabel != null ? { tooltipLabel } : {}),
  }));
  const extraTooltips = extraRowsList
    .filter((entry) => entry.tooltipLabel != null)
    .map(({ key, tooltipLabel, color }) => ({ key, label: tooltipLabel, color }));
  const mainMerged = mergeExtraSeriesColumns(mainData, extraRowsList);
  // IMPL_PLAN_SH75 §2-4: only the SF tab passes `postRevamp`; everyone else
  // gets `post === null` and `data === mainMerged` (the same array as before).
  const post = postRevamp ? buildPostModel(postRevamp, mainMerged) : null;
  const data = post ? [...mainMerged, ...post.rows] : mainMerged;

  if (!data.length) {
    return <div className="flex h-64 items-center justify-center text-sm text-slate-500">{t("sfhistory.chart.empty")}</div>;
  }

  // `null` whenever there is nothing to shade in the currently visible
  // period slice (no filled band in view at all, or the fill entirely
  // precedes it) -- `filledBandRange`'s own header has the full contiguity
  // rationale. Drives both the `<ReferenceArea>` below and the paired
  // legend line (plan (g): "帯が無いときは網掛けの凡例を出さない").
  const bandRange = filledBandRange(mainMerged, filledBands);
  // IMPL_PLAN_SH62 §1-3: only when the caller passes `revampAt` (the SF tab
  // does; the cube / new-equipment pages do not) AND the visible rows span
  // both sides of it.
  const revampRow = revampBoundaryRow(data, revampAt);
  const showRevampLegend = shouldShowRevampLegend(revampRow, revampLegend);

  // IMPL_PLAN_SH75 §2-4: "今 X", or with an arrow + the ratio to the
  // pre-revamp high/low when the price is off the axis (pinned to its edge).
  let currentLabelText = "";
  if (post) {
    const value = formatCompactNeso(post.current.value);
    currentLabelText = post.current.placement === "high"
      ? t("sfhistory.chart.postNowAbove", { value, ratio: (post.current.value / post.high).toFixed(2) })
      : post.current.placement === "low"
        ? t("sfhistory.chart.postNowBelow", { value, ratio: (post.current.value / post.low).toFixed(2) })
        : t("sfhistory.chart.postNow", { value });
  }
  const revampAtDate = new Date(REVAMP_AT);

  return (
    <div>
      <div className="h-64 md:h-80">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 12, right: post ? 44 : 16, left: 8, bottom: 4 }}>
            {/* Rendered FIRST (before the grid/axes/lines below) so every
                other layer -- grid, average reference line, the data lines
                and their dots, the tooltip cursor -- draws on TOP of the
                band, never the other way around (plan (d): "帯が線とデータ
                点を隠していない"). No `y1`/`y2` -- omitting both makes
                `ReferenceArea` span the axis's full vertical range, i.e. a
                full-height vertical band, exactly like `ReferenceLine`
                above already does for `average` on the y-axis. */}
            {bandRange ? (
              <ReferenceArea
                className="sfh-filled-band"
                x1={bandRange.x1}
                x2={bandRange.x2}
                stroke="none"
                fillOpacity={1}
                isFront={false}
              />
            ) : null}
            <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
            {/* IMPL_PLAN_SH18 §3: `displayDate` (withChartColumns), not the
                raw `date` (bucket start) -- see that function's doc comment. */}
            <XAxis
              dataKey="displayDate"
              tickFormatter={(value) => (isPostKey(value) ? "" : formatAxisDate(value, { locale: language }))}
              tick={{ fill: "#94a3b8", fontSize: 11 }}
              minTickGap={24}
              axisLine={{ stroke: "#334155" }}
            />
            <YAxis
              domain={post ? [post.axis.min, post.axis.max] : ["auto", "auto"]}
              ticks={post ? post.axis.ticks : undefined}
              tickFormatter={formatCompactNeso}
              tick={{ fill: "#94a3b8", fontSize: 11 }}
              width={56}
              axisLine={{ stroke: "#334155" }}
            />
            {revampRow ? (
              <ReferenceLine x={revampRow.displayDate} stroke="#f472b6" strokeOpacity={0.8} />
            ) : null}
            {average != null && !post ? (
              <ReferenceLine y={average} stroke="#fbbf24" strokeDasharray="4 4" strokeOpacity={0.7} />
            ) : null}
            {/* IMPL_PLAN_SH75 §2-4: the revamp line at the first post-revamp
                column (label at its foot) and, for 2nd+ price periods, the
                period's start date under the axis. Only with `postRevamp`. */}
            {post ? (
              <ReferenceLine
                x={post.revampKey}
                stroke={REVAMP_LINE_COLOR}
                strokeOpacity={0.8}
                label={({ viewBox }) => (
                  <text x={viewBox.x + 4} y={viewBox.y + viewBox.height - 6} fill={REVAMP_LINE_COLOR} fontSize={11} paintOrder="stroke" stroke="#0f172a" strokeWidth={3}>
                    {t("sfhistory.chart.revampMarker", { date: formatMonthDay(revampAtDate) })}
                  </text>
                )}
              />
            ) : null}
            {post
              ? post.periodStarts.map((period) => (
                <ReferenceLine
                  key={period.key}
                  x={period.key}
                  stroke="transparent"
                  label={({ viewBox }) => (
                    <text x={viewBox.x} y={viewBox.y + viewBox.height + 14} textAnchor="middle" fill="#94a3b8" fontSize={11}>
                      {formatAxisDate(period.start, { locale: language })}
                    </text>
                  )}
                />
              ))
              : null}
            <Tooltip content={<ChartTooltipContent average={average} t={t} language={language} pointKind={pointKind} extraTooltips={extraTooltips} postTooltipKey={postRevamp?.labels?.tooltipKey} />} />
            <Line
              type="monotone"
              dataKey="confirmed"
              stroke={mainColor}
              strokeWidth={mainStrokeWidth}
              dot={false}
              activeDot={{ r: 4, fill: mainColor, stroke: "#083344", strokeWidth: 2 }}
              connectNulls={false}
              isAnimationActive={false}
            />
            {/* IMPL_PLAN_SH7 §4 (updated by SH19 §4): dashed connector +
                hollow marker for the last-closed -> still-open segment
                only. */}
            <Line
              type="monotone"
              dataKey="bridge"
              stroke={mainColor}
              strokeWidth={mainStrokeWidth}
              strokeDasharray="5 4"
              dot={<ProvisionalDot color={mainColor} />}
              activeDot={{ r: 5, fill: "transparent", stroke: mainColor, strokeWidth: 2 }}
              connectNulls={false}
              isAnimationActive={false}
              legendType="none"
            />
            {/* IMPL_PLAN_SH44 §2-2 (b)(c)(g): one confirmed/dashed <Line>
                pair per additional cube type, always thinner than the main
                pair above (plan (c): caller passes `strokeWidth` < `mainStrokeWidth`,
                this component does not itself enforce the inequality --
                CubePricesRoot.jsx's own header documents the exact values
                used). `legendType="none"` on both, same as the main bridge
                line above -- this component still renders no built-in
                recharts <Legend/>; the cube-vs-color legend is a separate,
                cube-specific component (`CubeLegend.jsx`) rendered by the
                caller, not this shared one (plan (j): keeps this file's own
                JSX output, for a call with no `extraSeries`, identical to
                before this plan). */}
            {extraRowsList.map(({ key, color, strokeWidth }) => (
              <Line
                key={`confirmed_${key}`}
                type="monotone"
                dataKey={`confirmed_${key}`}
                stroke={color}
                strokeWidth={strokeWidth}
                dot={false}
                activeDot={{ r: 3, fill: color, stroke: "#083344", strokeWidth: 1.5 }}
                connectNulls={false}
                isAnimationActive={false}
                legendType="none"
              />
            ))}
            {extraRowsList.map(({ key, color, strokeWidth }) => (
              <Line
                key={`bridge_${key}`}
                type="monotone"
                dataKey={`bridge_${key}`}
                stroke={color}
                strokeWidth={strokeWidth}
                strokeDasharray="5 4"
                dot={<ProvisionalDot color={color} />}
                activeDot={{ r: 4, fill: "transparent", stroke: color, strokeWidth: 1.5 }}
                connectNulls={false}
                isAnimationActive={false}
                legendType="none"
              />
            ))}
            {post ? (
              <Line
                type="stepAfter"
                dataKey="postValue"
                stroke={POST_COLOR}
                strokeWidth={2.5}
                dot={({ cx, cy, payload }) => payload?.postFirst && finiteNumber(cx) && finiteNumber(cy)
                  ? <circle key={payload.displayDate} cx={cx} cy={cy} r={4} fill={POST_COLOR} stroke="#e2e8f0" strokeWidth={1.5} />
                  : <g key={payload?.displayDate} />}
                activeDot={{ r: 4, fill: POST_COLOR, stroke: "#e2e8f0", strokeWidth: 1.5 }}
                connectNulls={false}
                isAnimationActive={false}
                legendType="none"
              />
            ) : null}
            {post ? (
              <Customized
                component={
                  <PostMarks
                    lastKey={post.lastKey}
                    currentY={post.current.plotted}
                    currentLabel={currentLabelText}
                    labelBelow={post.current.placement === "high"}
                    tiers={post.tiers}
                  />
                }
              />
            ) : null}
          </LineChart>
        </ResponsiveContainer>
      </div>
      {/* IMPL_PLAN_SH38 §1-3: paired with the dashed-line legend below --
          "網掛け＝価格形成中の帯を含む区間 / 破線＝まだ終了していない4時間
          足". Gated on `bandRange` (not merely `filledBands.length`) so a
          filled band that finished entirely BEFORE the currently visible
          period slice never shows a legend line for a band that is not
          actually drawn (plan (g)). This is a SEPARATE line from
          `provisionalLegend` below -- the existing dashed-line legend text
          is unchanged by this plan (plan (f)). */}
      {post ? (
        <p className="mt-1 text-xs text-slate-400">
          <span style={{ color: mainColor }}>{postRevamp?.labels?.legendPre ?? t("sfhistory.chart.legendPre")}</span>
          {" / "}
          <span style={{ color: POST_LABEL_COLOR }}>{postRevamp?.labels?.legendPost ?? t("sfhistory.chart.legendPost")}</span>
        </p>
      ) : null}
      {bandRange ? <p className="mt-1 text-xs text-slate-500">{t("sfhistory.chart.filledBandLegend")}</p> : null}
      {/* IMPL_PLAN_SH19 §1/§4: gated on `closed === false` (isOpenPoint), not
          `provisional` -- the legend text itself ("...current, still-open
          4-hour bucket") only describes the one still-open point, not an
          elapsed-but-unaggregated one. */}
      {showRevampLegend ? <p className="mt-1 text-xs text-slate-500">{t("sfhistory.chart.revampLegend")}</p> : null}
      {data.some((row) => isOpenPoint(row)) ? (
        <p className="mt-1 text-xs text-slate-500">{t("sfhistory.chart.provisionalLegend")}</p>
      ) : null}
    </div>
  );
}
