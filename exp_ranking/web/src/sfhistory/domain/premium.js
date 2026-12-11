// IMPL_PLAN_SH67 §3: premium step ("プレミアム段階") derived from prices.
// Pure functions only -- no React, no fetch. `prices[s]` is the price of
// the step ☆s -> ☆(s+1) (same array `/sf-history/latest` returns).
//
// Steps 0..4 multiply the base price by 1.00 / 1.10 / 1.15 / 1.25 / 1.30.
// itemUpgrade 15..19 (lower band) and 20+ (upper band) carry separate steps;
// ☆14 and below are always base price. A step is never guessed: when the
// prices do not fit one step cleanly the result is `null` (unknown).
import { buildExpectedSeries, computeCurrentExpected } from "./series.js";
import { REVAMP_AT } from "../starforceRevamp.js";

export const PREMIUM_MULTIPLIERS = [1.0, 1.1, 1.15, 1.25, 1.3];
export const LOWER_BAND_START = 15; // itemUpgrade 15..19
export const UPPER_BAND_START = 20; // itemUpgrade 20+
/** base-price ratio ☆15->☆16 / ☆14->☆15 */
export const LOWER_BASE_RATIO = 2.0995;
/** base-price ratio ☆20->☆21 / ☆19->☆20 */
export const UPPER_BASE_RATIO = 1.05;
export const RATIO_TOLERANCE = 0.002; // relative
export const UNIT_TOLERANCE = 0.01; // NESO, for the "multiple of 100" check

const isPositive = (value) => typeof value === "number" && Number.isFinite(value) && value > 0;

function matchStep(ratio) {
  if (!Number.isFinite(ratio)) return null;
  for (let step = 0; step < PREMIUM_MULTIPLIERS.length; step += 1) {
    if (Math.abs(ratio / PREMIUM_MULTIPLIERS[step] - 1) <= RATIO_TOLERANCE) return step;
  }
  return null;
}

// every price in [from, to] must exist and be (price / multiplier) = multiple of 100
function bandIsClean(prices, from, to, step) {
  const multiplier = PREMIUM_MULTIPLIERS[step];
  for (let i = from; i <= to; i += 1) {
    const price = prices[i];
    if (!isPositive(price)) return false;
    const units = price / multiplier / 100;
    if (Math.abs(units - Math.round(units)) * 100 > UNIT_TOLERANCE) return false;
  }
  return true;
}

/**
 * @returns {{ lower: number|null, upper: number|null, hasUpper: boolean }}
 *  `lower`/`upper`: step 0..4, or `null` = unknown. `hasUpper === false`
 *  means the item has no itemUpgrade >= 20 at all (`upper` is then `null`
 *  but it is "none", not "unknown").
 */
export function detectPremiumSteps(prices) {
  const list = Array.isArray(prices) ? prices : [];
  const hasUpper = list.length > UPPER_BAND_START;
  let lower = null;
  if (isPositive(list[14]) && isPositive(list[15])) {
    const step = matchStep(list[15] / list[14] / LOWER_BASE_RATIO);
    const lastLower = Math.min(UPPER_BAND_START - 1, list.length - 1);
    if (step != null && bandIsClean(list, LOWER_BAND_START, Math.max(lastLower, LOWER_BAND_START), step)) lower = step;
  }
  let upper = null;
  if (hasUpper && lower != null && isPositive(list[19]) && isPositive(list[20])) {
    const ratio = (list[20] / list[19] / UPPER_BASE_RATIO) * PREMIUM_MULTIPLIERS[lower];
    const step = matchStep(ratio);
    if (step != null && bandIsClean(list, UPPER_BAND_START, list.length - 1, step)) upper = step;
  }
  return { lower, upper, hasUpper };
}

/**
 * Prices as they would be at the `selected` steps. itemUpgrade <= 14 are
 * untouched. A band whose selected step equals the current one is returned
 * as the original values (no arithmetic), so choosing the current step is
 * bit-identical to the current prices. A band whose current step is unknown
 * is left as is.
 * @param {(number|null)[]} prices
 * @param {{lower:number|null, upper:number|null}} current
 * @param {{lower:number|null, upper:number|null}} selected
 */
export function swapPremiumPrices(prices, current, selected) {
  return prices.map((price, index) => {
    if (index < LOWER_BAND_START || typeof price !== "number") return price;
    const band = index < UPPER_BAND_START ? "lower" : "upper";
    const from = current?.[band];
    const to = selected?.[band];
    if (from == null || to == null || from === to) return price;
    return (price / PREMIUM_MULTIPLIERS[from]) * PREMIUM_MULTIPLIERS[to];
  });
}

/**
 * IMPL_PLAN_SH72 §3: expected cost at each of the 5 premium steps for one
 * price row (lower and upper bands set to the same step, as the plan's
 * reference table does). Returns `null` when the range does not use premium
 * steps (target <= 15) or when the row's steps cannot be determined (never a
 * guess).
 *  - `values[k]`: expected at step k (number | null)
 *  - `drawn[k]`: whether a dot is drawn for step k. A step is NOT drawn when
 *    it is the row's own current step for every band the range uses (the dot
 *    would sit on the line); a row whose two bands differ draws all 5.
 */
export function buildPremiumTiers(prices, startStar, targetStar) {
  if (!(targetStar > LOWER_BAND_START) || !Array.isArray(prices)) return null;
  const steps = detectPremiumSteps(prices);
  const needsUpper = targetStar > UPPER_BAND_START && steps.hasUpper;
  if (steps.lower == null || (needsUpper && steps.upper == null)) return null;
  const values = PREMIUM_MULTIPLIERS.map((_, step) => {
    const swapped = swapPremiumPrices(prices, steps, { lower: step, upper: step });
    return computeCurrentExpected(swapped, startStar, targetStar, { revamp: true });
  });
  const drawn = values.map((value, step) => value != null && !(step === steps.lower && (!needsUpper || step === steps.upper)));
  return { values, drawn };
}

const BASE_STEPS = { lower: 0, upper: 0 };

/**
 * Expected-cost series at base price (step 0) for the same points the main
 * series uses (`points` = gap-filled `/sf-history/prices` points). Points
 * before `REVAMP_AT`, and points whose steps cannot be determined, get
 * `expected: null` (never substituted by the actual value). Returns `null`
 * when the range does not use premium steps (target <= 15).
 */
export function buildBasePriceSeries(points, startStar, targetStar) {
  if (!(targetStar > LOWER_BAND_START)) return null;
  const revampMs = Date.parse(REVAMP_AT);
  const swapped = points.map((point) => {
    const prices = point?.prices;
    if (!Array.isArray(prices) || !(Date.parse(point?.date) >= revampMs)) return { ...point, prices: [] };
    const steps = detectPremiumSteps(prices);
    const needsUpper = targetStar > UPPER_BAND_START && steps.hasUpper;
    if (steps.lower == null || (needsUpper && steps.upper == null)) return { ...point, prices: [] };
    return { ...point, prices: swapPremiumPrices(prices, steps, BASE_STEPS) };
  });
  return buildExpectedSeries(swapped, startStar, targetStar, { revampAt: REVAMP_AT }).map((row, i) => {
    const date = Date.parse(points[i]?.date);
    return date >= revampMs ? row : { ...row, expected: null };
  });
}

/** True when the base-price line differs from the main line on at least one point. */
export function baseLineDiffers(mainSeries, baseSeries) {
  if (!Array.isArray(baseSeries)) return false;
  return baseSeries.some((row, i) => row.expected != null && row.expected !== mainSeries[i]?.expected);
}
