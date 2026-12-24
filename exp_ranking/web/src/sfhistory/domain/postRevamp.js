// IMPL_PLAN_SH75 §2: pure helpers for the SF tab's "now vs. before the revamp"
// view. No React, no fetch, no i18n -- components decide the wording.
import { buildPremiumTiers, detectPremiumSteps, PREMIUM_MULTIPLIERS, UPPER_BAND_START } from "./premium.js";

const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);
const sameValue = (a, b) => a === b || Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 1e-9;

/** IMPL_PLAN_SH75 §2-5: "+10%" for premium step 1. */
export function premiumStepLabel(step) {
  return `+${Math.round((PREMIUM_MULTIPLIERS[step] - 1) * 100)}%`;
}

/**
 * §2-1: how the current expected cost compares with the pre-revamp period
 * average. `percent` = round(|current / average - 1| * 100); under 0.5% apart
 * is "same". `null` when either number is unusable.
 * @returns {{kind:"higher"|"lower", percent:number}|{kind:"same"}|null}
 */
export function describeVsAverage(current, average) {
  if (!isFiniteNumber(current) || !isFiniteNumber(average) || average <= 0) return null;
  const diff = current / average - 1;
  if (Math.abs(diff) < 0.005) return { kind: "same" };
  return { kind: diff > 0 ? "higher" : "lower", percent: Math.round(Math.abs(diff) * 100) };
}

/**
 * §2-2: where the marks sit on the low..high bar (fractions 0..1). `current`
 * is pinned to the near edge when it is outside; `over` then says which side
 * and `ratio` = current / high ("above") or current / low ("below").
 * `null` when low/high are unusable.
 */
export function buildRangeBar({ low, high, average, current }) {
  if (!isFiniteNumber(low) || !isFiniteNumber(high) || !isFiniteNumber(current)) return null;
  const span = high - low;
  const frac = (value) => (span > 0 ? Math.min(1, Math.max(0, (value - low) / span)) : 0.5);
  let over = null;
  let ratio = null;
  if (current > high) {
    over = "above";
    ratio = current / high;
  } else if (current < low && low > 0) {
    over = "below";
    ratio = current / low;
  }
  return { average: isFiniteNumber(average) ? frac(average) : null, current: frac(current), over, ratio };
}

/**
 * §2-4: the price periods after the revamp. Walks the post-revamp rows of
 * `fullSeries` that have an expected value (`expected != null`) in time order
 * and starts a new period wherever the value changes. The last period's value
 * is `currentExpected`; when the history's last value differs from it, one
 * more period (the current price) is added. `[]` without a current value.
 * @returns {{start:string, value:number}[]}
 */
export function buildPostRevampPeriods(fullSeries, currentExpected, { revampAt, currentStart } = {}) {
  if (!isFiniteNumber(currentExpected)) return [];
  const revampMs = Date.parse(revampAt);
  const rows = (Array.isArray(fullSeries) ? fullSeries : [])
    .filter((row) => row && row.expected != null && Date.parse(row.date) >= revampMs)
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  const periods = [];
  for (const row of rows) {
    const last = periods[periods.length - 1];
    if (!last || !sameValue(last.value, row.expected)) periods.push({ start: row.date, value: row.expected });
  }
  const fallbackStart = typeof currentStart === "string" ? currentStart : rows.length ? rows[rows.length - 1].date : revampAt;
  if (!periods.length) return [{ start: fallbackStart, value: currentExpected }];
  const last = periods[periods.length - 1];
  if (sameValue(last.value, currentExpected)) {
    last.value = currentExpected;
  } else {
    const start = Date.parse(fallbackStart) > Date.parse(last.start) ? fallbackStart : last.start;
    periods.push({ start, value: currentExpected });
  }
  return periods;
}

/** `ceil(n / 4)` columns (about a fifth of the whole chart), at least one per period. */
export function postColumnCount(preRowCount, periodCount) {
  return Math.max(Math.ceil(Math.max(0, preRowCount) / 4), periodCount);
}

/**
 * §2-4: the columns appended to the chart's category axis after the revamp
 * line. `k` columns are split evenly across the periods (any remainder goes to
 * the earliest periods). `key` is unique per column (the axis dataKey).
 * @returns {{key:string, periodIndex:number, first:boolean, start:string, value:number}[]}
 */
export function buildPostColumns(periods, preRowCount) {
  if (!periods.length) return [];
  const k = postColumnCount(preRowCount, periods.length);
  const base = Math.floor(k / periods.length);
  const extra = k % periods.length;
  const columns = [];
  periods.forEach((period, periodIndex) => {
    const count = base + (periodIndex < extra ? 1 : 0);
    for (let j = 0; j < count; j += 1) {
      columns.push({ key: `post:${periodIndex}:${j}`, periodIndex, first: j === 0, start: period.start, value: period.value, change: period.change });
    }
  });
  return columns;
}

function niceStep(raw) {
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
}

/**
 * §2-4 vertical axis. `low`/`high` = the pre-revamp line's range; `values` =
 * the post-revamp numbers (current price, premium dots). A value within
 * [low - 0.5 span, high + 0.5 span] (floored at 0) widens the axis; one
 * outside does not (`placement` "high"/"low" -- the caller pins it to the
 * edge). The axis is rounded outward to a 1/2/5 step so its ends are ticks.
 * @returns {{min:number, max:number, ticks:number[], placement:("in"|"high"|"low")[]}}
 */
export function computeYAxis({ low, high, values }) {
  const span = high - low;
  const upLimit = high + 0.5 * span;
  const downLimit = Math.max(0, low - 0.5 * span);
  const placement = values.map((value) => {
    if (!isFiniteNumber(value)) return "in";
    if (value > upLimit) return "high";
    if (value < downLimit) return "low";
    return "in";
  });
  let dataMin = low;
  let dataMax = high;
  values.forEach((value, index) => {
    if (placement[index] !== "in" || !isFiniteNumber(value)) return;
    dataMin = Math.min(dataMin, value);
    dataMax = Math.max(dataMax, value);
  });
  if (!(dataMax > dataMin)) {
    const pad = Math.abs(dataMax) * 0.05 || 1;
    dataMin -= pad;
    dataMax += pad;
  }
  const step = niceStep((dataMax - dataMin) / 4);
  const round = (value) => Number(value.toPrecision(12));
  let min = round(Math.floor(round(dataMin / step)) * step);
  if (dataMin >= 0 && min < 0) min = 0;
  const max = round(Math.ceil(round(dataMax / step)) * step);
  const ticks = [];
  for (let value = min; value <= max + step * 1e-6; value = round(value + step)) ticks.push(value);
  return { min, max, ticks, placement };
}

/**
 * §2-4: of the premium-tier labels (given by pixel y), which are drawn.
 * Goes top to bottom (smaller y first); a label within `gap` px of the last
 * drawn one is skipped (its dot is still drawn by the caller).
 * @param {number[]} ys
 * @returns {boolean[]} same order as `ys`
 */
export function pickVisibleLabels(ys, gap = 12) {
  const order = ys.map((y, index) => ({ y, index })).sort((a, b) => a.y - b.y);
  const shown = ys.map(() => false);
  let lastY = null;
  for (const { y, index } of order) {
    if (lastY != null && y - lastY <= gap) continue;
    shown[index] = true;
    lastY = y;
  }
  return shown;
}

/**
 * §2-5: the rows of the premium table. `null` when the range does not use
 * premium steps (target <= 15) or the steps cannot be determined.
 *  - `current`: the current price + which step(s) it sits on
 *    (`{kind:"same", step}` or `{kind:"split", lower, upper}`)
 *  - `steps[k]`: expected with both bands at step k; `isCurrent` marks the
 *    step the current price already sits on (the tiers' "not drawn" test).
 */
export function buildPremiumTable(prices, startStar, targetStar, currentExpected) {
  const tiers = buildPremiumTiers(prices, startStar, targetStar);
  if (!tiers) return null;
  const steps = detectPremiumSteps(prices);
  const needsUpper = targetStar > UPPER_BAND_START && steps.hasUpper;
  const same = !needsUpper || steps.upper === steps.lower;
  return {
    current: {
      value: currentExpected ?? null,
      label: same ? { kind: "same", step: steps.lower } : { kind: "split", lower: steps.lower, upper: steps.upper },
    },
    steps: tiers.values.map((value, step) => ({
      step,
      value,
      isCurrent: value != null && !tiers.drawn[step],
    })),
  };
}

/**
 * §2-5: the `{lower, upper}` pick for pressing row `rowKey` ("current" or a
 * step number). Both bands move to the same step (an unknown/absent upper
 * band stays as it is).
 */
export function pickForRow(steps, rowKey) {
  if (rowKey === "current") return { lower: steps.lower, upper: steps.upper };
  return { lower: rowKey, upper: steps.upper == null ? null : rowKey };
}

/** Which row of the premium table is highlighted for `selected`. */
export function selectedRowKey(steps, selected) {
  const matches = (pick) => selected.lower === pick.lower && selected.upper === pick.upper;
  if (matches(pickForRow(steps, "current"))) return "current";
  for (let step = 0; step < PREMIUM_MULTIPLIERS.length; step += 1) {
    if (matches(pickForRow(steps, step))) return step;
  }
  return null;
}

/**
 * IMPL_PLAN_SH75 §2-2: left edge (px, within a row of `rowWidth`) of the
 * "平均" label so it is centred under the average tick (`centerPx`) but never
 * overlaps the low label (left end, `lowWidth`) or the high label (right end,
 * `highWidth`); it is moved inward by the minimum, with a `gap` between labels.
 * If there is no room at all it stays between the two as far as possible.
 */
export function placeAverageLabel({ centerPx, avgWidth, rowWidth, lowWidth, highWidth, gap = 8 }) {
  const wanted = centerPx - avgWidth / 2;
  const min = lowWidth + gap;
  const max = rowWidth - highWidth - gap - avgWidth;
  if (max < min) return Math.max(0, Math.min(rowWidth - avgWidth, (min + max) / 2));
  return Math.min(max, Math.max(min, wanted));
}
