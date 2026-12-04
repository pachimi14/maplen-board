// IMPL_PLAN_SH53: pure helpers for the "if nobody enhances" decay curve on
// `#/starforce/discovery/expected`. DOM-free, fetch-free.
//
// THIS IS NOT A FORECAST. An upward spike (someone enhanced) is player
// behaviour and cannot be predicted; every value here is conditional on "no
// one enhances". The real price can only be at or above it. Callers must
// never label it a forecast / prediction (that would understate cost).

/** Per-minute multiplier of a `step = D` (price-forming) dynamic price.
 * Source: LULU-193, measured 2026-12-04 -- median per-minute ratio 0.990000
 * (p99 also 0.990000; 5,454 SF-band + 3,010 cube intervals), log-linear fit
 * R^2 = 1.0000 (all 6 cubes), half-life 68.97 min. This is a MEASURED value,
 * not a guess, and may change on re-measurement. It applies ONLY to `D`;
 * the `C` (formed) rate is unconfirmed (LULU-193) and must never be
 * extrapolated from this. */
export const DECAY_PER_MINUTE = 0.99;

/** The upstream price floor (1e-06). No other web module defines it (tests
 * use a local copy); this is the single definition from SH-53 on. */
export const PRICE_FLOOR = 1e-6;

const STEP_FORMING = "D";
const MS_PER_MINUTE = 60000;

/** `max(current * 0.99^minutes, PRICE_FLOOR)`; `null` if `current` is not a
 * positive finite number. */
export function projectedValue(current, minutes) {
  if (typeof current !== "number" || !Number.isFinite(current) || current <= 0) return null;
  return Math.max(current * DECAY_PER_MINUTE ** minutes, PRICE_FLOOR);
}

/** Minutes until `current` reaches the floor (0 if already at/below it);
 * `null` for a null / non-finite input. */
export function minutesToFloor(current) {
  if (typeof current !== "number" || !Number.isFinite(current)) return null;
  if (current <= PRICE_FLOOR) return 0;
  return Math.log(PRICE_FLOOR / current) / Math.log(DECAY_PER_MINUTE);
}

function addMinutesIso(isoDate, minutes) {
  const ms = Date.parse(isoDate);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + minutes * MS_PER_MINUTE).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** Rows `[{ date, expected, closed: false }]`, the first being `lastDate` /
 * `current` itself (the join with the last measured point), then every
 * `stepMinutes` up to `horizonMinutes`. All `closed: false` so the existing
 * chart draws them dashed. `[]` for unusable input. */
export function buildProjectionRows(lastDate, current, { stepMinutes, horizonMinutes }) {
  if (!Number.isInteger(stepMinutes) || stepMinutes <= 0 || !Number.isFinite(horizonMinutes)) return [];
  if (projectedValue(current, 0) == null || addMinutesIso(lastDate, 0) == null) return [];
  const rows = [{ date: lastDate, expected: current, closed: false }];
  for (let minutes = stepMinutes; minutes <= horizonMinutes; minutes += stepMinutes) {
    rows.push({ date: addMinutesIso(lastDate, minutes), expected: projectedValue(current, minutes), closed: false });
  }
  return rows;
}

/** The rows to append to the MAIN series so the chart has an x position for
 * each future point: every projection row except the first, with
 * `expected: null, closed: true` (so the solid line stops at the last
 * measured point). */
export function buildFutureBlanks(rows) {
  return rows.slice(1).map((row) => ({ date: row.date, expected: null, closed: true }));
}

/** `{ rows: [{ hours, date, value }], floorAt: { minutes, date } | null }`. */
export function projectionTable(lastDate, current, hoursList) {
  const rows = hoursList.map((hours) => ({
    hours,
    date: addMinutesIso(lastDate, hours * 60),
    value: projectedValue(current, hours * 60),
  }));
  const minutes = minutesToFloor(current);
  const date = minutes == null ? null : addMinutesIso(lastDate, Math.ceil(minutes));
  return { rows, floorAt: minutes == null || date == null ? null : { minutes, date } };
}

/** True only when `steps` is a string and EVERY index in `indices` is in
 * range and reads `"D"`. Any `C` / `-` / out-of-range -> false (never
 * extrapolate a formed price). */
export function isProjectable(steps, indices) {
  if (typeof steps !== "string" || !Array.isArray(indices) || indices.length === 0) return false;
  return indices.every((index) => Number.isInteger(index) && index >= 0 && index < steps.length && steps[index] === STEP_FORMING);
}

// ---------------------------------------------------------------------------
// IMPL_PLAN_SH54/SH55: formed (`step = C`) prices. Still NOT a forecast -- a
// conditional "if nobody enhances" line at the day's base pace (formedDayBase).

/** Hourly drop of a `C` (formed) price, as a fraction of its value at 00:00
 * UTC: `p(h) = open * (1 - FORMED_DROP_PER_HOUR * h)`, `h` = hours since
 * 00:00 UTC. Source: LULU-195, measured 2026-12-04 -- straight-line fit slope
 * 0.012503/h with residual 0.0000%; using 0.0125 the projection error is
 * <= +0.0089% (always above the measurement = conservative). A MEASURED
 * value, not a guess; 1 item, 2 bands, 3 days. The rule is re-set every
 * 00:00 UTC (never extrapolate across it). */
export const FORMED_DROP_PER_HOUR = 0.0125;

/** SH-57 R1 (LULU-199/LULU-200): the hourly drop of a formed price as a
 * fraction of the day's first value, per star (`star` is 1-based). ☆1-☆14 fall
 * `15, 16, 17, 17, 18, 19, 20, 20, 21, 22, 24, 25, 27, 28` % per day; ☆15+ fall
 * 30% per day (= FORMED_DROP_PER_HOUR). Median agreement to 4 decimals on
 * ~120k (star x day) hourly samples of 34 ordinary items. */
const FORMED_DAILY_DROP_PERCENT = [15, 16, 17, 17, 18, 19, 20, 20, 21, 22, 24, 25, 27, 28];
export function formedDropPerHour(star) {
  if (Number.isInteger(star) && star >= 1 && star <= FORMED_DAILY_DROP_PERCENT.length) return FORMED_DAILY_DROP_PERCENT[star - 1] / 100 / 24;
  return FORMED_DROP_PER_HOUR;
}

const MS_PER_HOUR = 3600000;

function utcDayStartMs(isoDate) {
  const ms = Date.parse(isoDate);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function toIsoNoMs(ms) {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** `00:00:00Z` of the UTC day after `isoDate`'s; `null` if unparseable. */
export function nextUtcMidnight(isoDate) {
  const start = utcDayStartMs(isoDate);
  return start == null ? null : toIsoNoMs(start + 24 * MS_PER_HOUR);
}

function isPositiveFinite(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** Classifies the bands (`indices`, e.g. `requiredPriceStars(...)`) a range
 * depends on, from the latest point's `steps`:
 *  - "missing": an index out of range / not `D` or `C` / price null / a `C`
 *    with no usable base pace (wins)
 *  - "formed": has `C` (`formed` = their indices, `bases[index]` = the day's
 *    base pace in NESO/hour, see formedDayBase)
 *  - "forming": all `D` */
export function classifyProjection(points, indices) {
  const result = { mode: "missing", formed: [], bases: {} };
  const last = Array.isArray(points) && points.length ? points[points.length - 1] : null;
  if (!last || typeof last.steps !== "string" || !Array.isArray(last.prices) || !Array.isArray(indices) || indices.length === 0) return result;
  const sorted = [...indices].sort((a, b) => a - b);
  let missing = false;
  for (const index of sorted) {
    const step = Number.isInteger(index) && index >= 0 && index < last.steps.length ? last.steps[index] : null;
    if ((step !== "D" && step !== "C") || last.prices[index] == null) {
      missing = true;
      continue;
    }
    if (step === "C") {
      const base = formedDayBase(points, index);
      if (base == null) missing = true;
      else {
        result.formed.push(index);
        result.bases[index] = base;
      }
    }
  }
  result.mode = missing ? "missing" : result.formed.length ? "formed" : "forming";
  return result;
}

/** The price vector `minutes` after `lastPoint`, one price at a time:
 * `D` -> `projectedValue`; `C` with a `bases[i]` (NESO/hour) -> the latest
 * measured value minus `base * hours` (floored at PRICE_FLOOR); anything else
 * passes through unchanged. With `nextDay = { resetMinutes, starts }`
 * (SH-57, see nextDayStarts), a `C` band with `starts[i]` at or after
 * `resetMinutes` follows D8 instead. Without `nextDay` the output is exactly
 * the pre-SH-57 one. */
export function projectPricesAt(lastPoint, bases, minutes, nextDay) {
  const steps = lastPoint?.steps;
  const afterReset = nextDay != null && Number.isFinite(nextDay.resetMinutes) && minutes >= nextDay.resetMinutes;
  return (lastPoint?.prices ?? []).map((price, index) => {
    if (price == null || typeof steps !== "string") return price;
    if (steps[index] === "D") return projectedValue(price, minutes) ?? price;
    if (steps[index] === "C" && bases?.[index] != null) {
      // SH-57 D8: after the 00:00 UTC re-set a formed star restarts from its
      // new first value and falls at its own per-star rate for the whole day.
      const start = afterReset ? nextDay.starts?.[index] : null;
      if (start != null) {
        const hoursSinceReset = (minutes - nextDay.resetMinutes) / 60;
        return Math.max(start * (1 - formedDropPerHour(index + 1) * hoursSinceReset), PRICE_FLOOR);
      }
      return Math.max(price - bases[index] * (minutes / 60), PRICE_FLOOR);
    }
    return price;
  });
}

/** `[{ date, prices, steps, closed: false }]`: the latest point itself first,
 * then every `stepMinutes` up to `horizonMinutes` -- or, with `untilIso`,
 * up to and exactly ending at `untilIso` (never past it). */
export function buildProjectedPoints(lastPoint, bases, { stepMinutes, horizonMinutes, untilIso, nextDay }) {
  if (!lastPoint || !Number.isInteger(stepMinutes) || stepMinutes <= 0 || addMinutesIso(lastPoint.date, 0) == null) return [];
  const make = (date, minutes) => ({ date, prices: projectPricesAt(lastPoint, bases, minutes, nextDay), steps: lastPoint.steps, closed: false });
  const out = [{ date: lastPoint.date, prices: lastPoint.prices, steps: lastPoint.steps, closed: false }];
  let total = horizonMinutes;
  if (untilIso != null) {
    total = (Date.parse(untilIso) - Date.parse(lastPoint.date)) / 60000;
    if (!Number.isFinite(total) || total <= 0) return out;
  }
  if (!Number.isFinite(total)) return out;
  // SH-57: with `nextDay`, the first 00:00 UTC is always a point of its own
  // (carrying the re-set value), even when it is off the step grid.
  const resetMinutes = nextDay != null && Number.isFinite(nextDay.resetMinutes) ? nextDay.resetMinutes : null;
  const needsResetPoint = resetMinutes != null && resetMinutes > 0 && resetMinutes < total && resetMinutes % stepMinutes !== 0;
  let resetDone = !needsResetPoint;
  for (let minutes = stepMinutes; minutes < total; minutes += stepMinutes) {
    if (!resetDone && minutes > resetMinutes) {
      out.push(make(addMinutesIso(lastPoint.date, resetMinutes), resetMinutes));
      resetDone = true;
    }
    out.push(make(addMinutesIso(lastPoint.date, minutes), minutes));
  }
  if (!resetDone) out.push(make(addMinutesIso(lastPoint.date, resetMinutes), resetMinutes));
  if (untilIso != null) out.push(make(untilIso, total));
  else if (total >= stepMinutes && total % stepMinutes === 0) out.push(make(addMinutesIso(lastPoint.date, total), total));
  return out;
}

/** Band indices -> `[{ startStar, endStar }]` (☆ = index + 1, contiguous
 * indices merged) -- the shape `domain/format.js#formatFormingBandRanges`
 * takes. */
export function starRangesFromIndices(indices) {
  const ranges = [];
  for (const index of [...(indices ?? [])].sort((a, b) => a - b)) {
    const star = index + 1;
    const last = ranges[ranges.length - 1];
    if (last && last.endStar === star - 1) last.endStar = star;
    else ranges.push({ startStar: star, endStar: star });
  }
  return ranges;
}

/** SH-55: the day's base pace (NESO per hour) of a formed (`C`) band --
 * `min(first term, slowest observed per-step drop)`:
 *  - first term: `r * first.price / (1 - r * h_first)` with `r = formedDropPerHour(star)`
 *    (SH-57: per-star rate; ☆15+ = FORMED_DROP_PER_HOUR),
 *    i.e. `r` of the day's open back-computed from the first point of the run
 *    (exact for a day with no enhancement before that point);
 *  - slowest drop: `(p_i - p_{i+1}) / dh` over consecutive points where the
 *    price FELL (a rise = an enhancement, flat = ignored).
 * The run = the latest point's UTC day, walking back from the latest point
 * while the band is `C` with a positive finite price. After an enhancement
 * the band keeps the same amount-per-hour pace (LULU-195 addendum, LULU-197),
 * possibly with a temporarily faster stretch on top, so the slowest pace of
 * the day is the base. Known accepted risk (SH-55 D7): with only the first
 * point after a large early enhancement the first term is too high until the
 * second point arrives. `null` if the latest point is not a usable `C`. */
export function formedDayBase(points, index) {
  if (!Array.isArray(points) || points.length === 0) return null;
  const last = points[points.length - 1];
  const dayStart = utcDayStartMs(last?.date);
  if (dayStart == null) return null;
  const run = [];
  for (let k = points.length - 1; k >= 0; k -= 1) {
    const point = points[k];
    if (utcDayStartMs(point?.date) !== dayStart) break;
    if (typeof point.steps !== "string" || point.steps[index] !== "C" || !isPositiveFinite(point.prices?.[index])) break;
    run.unshift(point);
  }
  if (run.length === 0 || run[run.length - 1] !== last) return null;
  const hoursOf = (point) => (Date.parse(point.date) - dayStart) / MS_PER_HOUR;
  const rate = formedDropPerHour(index + 1);
  const denominator = 1 - rate * hoursOf(run[0]);
  if (!(denominator > 0)) return null;
  let base = (rate * run[0].prices[index]) / denominator;
  for (let k = 0; k + 1 < run.length; k += 1) {
    const dh = hoursOf(run[k + 1]) - hoursOf(run[k]);
    const drop = run[k].prices[index] - run[k + 1].prices[index];
    if (dh > 0 && drop > 0) base = Math.min(base, drop / dh);
  }
  return Number.isFinite(base) && base > 0 ? base : null;
}

// ---------------------------------------------------------------------------
// IMPL_PLAN_SH57 (LULU-199/LULU-200): the next 00:00 UTC re-set. Still NOT a
// forecast -- "if nobody enhances" any more than before, and for the
// reference item too (which IS enhanced often, so the real price after the
// re-set is usually higher than this line).

const MS_PER_MINUTE_RESET = 60000;
/** D7: the reference series' last point must be this close to ours. */
const REFERENCE_MAX_GAP_MS = 30 * MS_PER_MINUTE_RESET;

/** SH-57 D5 / R2: the price of formed band `index` at 23:00 UTC of the latest
 * point's UTC day, if nobody enhanced: `p_k - pace * (23 - hour_k)`, `k` = the
 * last point of that day at or before 23:00 (R2: 23:00-24:00 does not carry
 * over), `pace` = formedDayBase of the series up to `k`. `null` if there is no
 * such point, the band is not a usable `C` there, or the result is not > 0. */
export function priceAt2300(points, index) {
  if (!Array.isArray(points) || points.length === 0) return null;
  const dayStart = utcDayStartMs(points[points.length - 1]?.date);
  if (dayStart == null) return null;
  const cutoff = dayStart + 23 * MS_PER_HOUR;
  let k = -1;
  for (let i = points.length - 1; i >= 0; i -= 1) {
    const ms = Date.parse(points[i]?.date);
    if (Number.isFinite(ms) && ms >= dayStart && ms <= cutoff) {
      k = i;
      break;
    }
  }
  if (k < 0) return null;
  const pace = formedDayBase(points.slice(0, k + 1), index);
  const price = points[k].prices?.[index];
  if (pace == null || !isPositiveFinite(price)) return null;
  const value = price - pace * ((cutoff - Date.parse(points[k].date)) / MS_PER_HOUR);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** SH-57 D6/D7: the first value of tomorrow (00:00 UTC) for each formed band
 * (`formedIndices`, 0-based) of the displayed item, from R3/R4:
 * `start[s] = max(own p23 of formed bands j <= s, reference p23 of formed
 * bands j <= s)`. Returns `{ resetMinutes, resetIso, starts: { [index]: number } }`
 * (`resetMinutes` counted from the latest point), or `null` when the line
 * cannot be extended: no reference series; its last point on another UTC day or
 * more than 30 minutes from ours; or any formed band whose own reference band is
 * not a computable `C`. */
export function nextDayStarts({ points, formedIndices, referencePoints }) {
  if (!Array.isArray(points) || points.length === 0 || !Array.isArray(referencePoints) || referencePoints.length === 0) return null;
  if (!Array.isArray(formedIndices) || formedIndices.length === 0) return null;
  const last = points[points.length - 1];
  const refLast = referencePoints[referencePoints.length - 1];
  const dayStart = utcDayStartMs(last?.date);
  if (dayStart == null || utcDayStartMs(refLast?.date) !== dayStart) return null;
  if (Math.abs(Date.parse(last.date) - Date.parse(refLast.date)) > REFERENCE_MAX_GAP_MS) return null;
  if (typeof last.steps !== "string" || typeof refLast.steps !== "string") return null;

  const cache = { own: new Map(), ref: new Map() };
  const p23 = (kind, series, index) => {
    if (!cache[kind].has(index)) cache[kind].set(index, priceAt2300(series, index));
    return cache[kind].get(index);
  };
  const starts = {};
  for (const s of [...formedIndices].sort((a, b) => a - b)) {
    if (refLast.steps[s] !== "C" || p23("ref", referencePoints, s) == null) return null;
    let best = 0;
    for (let j = 0; j <= s; j += 1) {
      if (last.steps[j] === "C") best = Math.max(best, p23("own", points, j) ?? 0);
      if (refLast.steps[j] === "C") best = Math.max(best, p23("ref", referencePoints, j) ?? 0);
    }
    if (!(best > 0)) return null;
    starts[s] = best;
  }
  const resetIso = nextUtcMidnight(last.date);
  return { resetMinutes: (Date.parse(resetIso) - Date.parse(last.date)) / MS_PER_MINUTE_RESET, resetIso, starts };
}
