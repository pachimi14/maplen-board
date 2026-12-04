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
// IMPL_PLAN_SH54: formed (`step = C`) prices. Still NOT a forecast -- a
// conditional "if nobody enhances" line, drawn only while the day's measured
// data verifiably follows the rule below.

/** Hourly drop of a `C` (formed) price, as a fraction of its value at 00:00
 * UTC: `p(h) = open * (1 - FORMED_DROP_PER_HOUR * h)`, `h` = hours since
 * 00:00 UTC. Source: LULU-195, measured 2026-12-04 -- straight-line fit slope
 * 0.012503/h with residual 0.0000%; using 0.0125 the projection error is
 * <= +0.0089% (always above the measurement = conservative). A MEASURED
 * value, not a guess; 1 item, 2 bands, 3 days. The rule is re-set every
 * 00:00 UTC (never extrapolate across it). */
export const FORMED_DROP_PER_HOUR = 0.0125;

/** Max relative difference between a measured `C` price and the rule for the
 * day's every point (LULU-195: no-enhancement days <= 0.0089%, days with an
 * enhancement 16-39% off). Any point outside this -> that star is
 * "unverified" and no line is drawn for ranges depending on it. */
export const FORMED_RULE_TOLERANCE = 0.001;

/** Minimum minutes between the day's first point and the latest point before
 * a formed price counts as verified. With a single point (or a short span)
 * the day open is back-computed from the very point being checked, so the
 * rule check passes trivially -- and after an enhancement the price keeps
 * its ORIGINAL absolute slope, so a jump of factor J right after the re-set
 * stays within FORMED_RULE_TOLERANCE until the span reaches 60 min:
 * 0.0125 * (J - 1) / J * 1h >= 0.001 detects J >= ~1.087 (observed jumps:
 * x1.151 and x1.387). Shorter spans are "pending", never drawn. */
export const FORMED_RULE_MIN_SPAN_MINUTES = 60;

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

/** The 00:00 UTC value (`open`) of band `index` if the latest point's UTC
 * day follows the formed rule at EVERY point of that day (only that day's
 * points are looked at); otherwise `null`. */
export function formedDayOpen(points, index) {
  if (!Array.isArray(points) || points.length === 0) return null;
  const last = points[points.length - 1];
  const dayStart = utcDayStartMs(last?.date);
  if (dayStart == null) return null;
  const day = points.filter((point) => utcDayStartMs(point?.date) === dayStart && Date.parse(point.date) <= Date.parse(last.date));
  if (day.length === 0) return null;
  const hoursOf = (point) => (Date.parse(point.date) - dayStart) / MS_PER_HOUR;
  for (const point of day) {
    if (typeof point.steps !== "string" || point.steps[index] !== "C" || !isPositiveFinite(point.prices?.[index])) return null;
  }
  const first = day[0];
  const factor = 1 - FORMED_DROP_PER_HOUR * hoursOf(first);
  if (!(factor > 0)) return null;
  const open = first.prices[index] / factor;
  for (const point of day) {
    const rule = open * (1 - FORMED_DROP_PER_HOUR * hoursOf(point));
    if (!(rule > 0) || Math.abs(point.prices[index] - rule) / rule > FORMED_RULE_TOLERANCE) return null;
  }
  return open;
}

/** Minutes from the first point of the latest point's UTC day to the latest
 * point; `0` for no usable data. */
export function formedDaySpanMinutes(points) {
  if (!Array.isArray(points) || points.length === 0) return 0;
  const last = points[points.length - 1];
  const dayStart = utcDayStartMs(last?.date);
  if (dayStart == null) return 0;
  const first = points.find((point) => utcDayStartMs(point?.date) === dayStart);
  return first ? (Date.parse(last.date) - Date.parse(first.date)) / 60000 : 0;
}

/** Classifies the bands (`indices`, e.g. `requiredPriceStars(...)`) a range
 * depends on, from the latest point's `steps`:
 *  - "missing": an index out of range / not `D` or `C` / price null (wins)
 *  - "unverified": some `C` fails `formedDayOpen`
 *  - "pending": every `C` passes but the day's data spans less than
 *    FORMED_RULE_MIN_SPAN_MINUTES (cannot be verified yet; not drawn)
 *  - "formed": has `C`, all verified and spanning >= 60 min (`opens[index]` = day open)
 *  - "forming": all `D` */
export function classifyProjection(points, indices) {
  const result = { mode: "missing", formed: [], unverified: [], pending: [], opens: {} };
  const spanOk = formedDaySpanMinutes(points) >= FORMED_RULE_MIN_SPAN_MINUTES;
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
      const open = formedDayOpen(points, index);
      if (open == null) result.unverified.push(index);
      else if (!spanOk) result.pending.push(index);
      else {
        result.formed.push(index);
        result.opens[index] = open;
      }
    }
  }
  result.mode = missing ? "missing" : result.unverified.length ? "unverified" : result.pending.length ? "pending" : result.formed.length ? "formed" : "forming";
  return result;
}

/** The price vector `minutes` after `lastPoint`, one price at a time:
 * `D` -> `projectedValue`; `C` with a verified `opens[i]` -> the latest
 * measured value minus `FORMED_DROP_PER_HOUR * open * hours` (floored);
 * anything else passes through unchanged. */
export function projectPricesAt(lastPoint, opens, minutes) {
  const steps = lastPoint?.steps;
  return (lastPoint?.prices ?? []).map((price, index) => {
    if (price == null || typeof steps !== "string") return price;
    if (steps[index] === "D") return projectedValue(price, minutes) ?? price;
    if (steps[index] === "C" && opens?.[index] != null) {
      return Math.max(price - FORMED_DROP_PER_HOUR * opens[index] * (minutes / 60), PRICE_FLOOR);
    }
    return price;
  });
}

/** `[{ date, prices, steps, closed: false }]`: the latest point itself first,
 * then every `stepMinutes` up to `horizonMinutes` -- or, with `untilIso`,
 * up to and exactly ending at `untilIso` (never past it). */
export function buildProjectedPoints(lastPoint, opens, { stepMinutes, horizonMinutes, untilIso }) {
  if (!lastPoint || !Number.isInteger(stepMinutes) || stepMinutes <= 0 || addMinutesIso(lastPoint.date, 0) == null) return [];
  const make = (date, minutes) => ({ date, prices: projectPricesAt(lastPoint, opens, minutes), steps: lastPoint.steps, closed: false });
  const out = [{ date: lastPoint.date, prices: lastPoint.prices, steps: lastPoint.steps, closed: false }];
  let total = horizonMinutes;
  if (untilIso != null) {
    total = (Date.parse(untilIso) - Date.parse(lastPoint.date)) / 60000;
    if (!Number.isFinite(total) || total <= 0) return out;
  }
  if (!Number.isFinite(total)) return out;
  for (let minutes = stepMinutes; minutes < total; minutes += stepMinutes) out.push(make(addMinutesIso(lastPoint.date, minutes), minutes));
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
 *  - first term: `FORMED_DROP_PER_HOUR * first.price / (1 - FORMED_DROP_PER_HOUR * h_first)`,
 *    i.e. 1.25% of the day's open back-computed from the first point of the run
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
  const denominator = 1 - FORMED_DROP_PER_HOUR * hoursOf(run[0]);
  if (!(denominator > 0)) return null;
  let base = (FORMED_DROP_PER_HOUR * run[0].prices[index]) / denominator;
  for (let k = 0; k + 1 < run.length; k += 1) {
    const dh = hoursOf(run[k + 1]) - hoursOf(run[k]);
    const drop = run[k].prices[index] - run[k + 1].prices[index];
    if (dh > 0 && drop > 0) base = Math.min(base, drop / dh);
  }
  return Number.isFinite(base) && base > 0 ? base : null;
}
