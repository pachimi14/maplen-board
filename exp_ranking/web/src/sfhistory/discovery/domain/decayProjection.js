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
