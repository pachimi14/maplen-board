// IMPL_PLAN_SH62 §1-1: expected star force cost under the 2026-12-10
// enhancement revamp. This is LT's own calculation -- ./starforce.js (the
// vendored maplenEnhancebot copy, old rules) is deliberately left untouched
// and is still what points BEFORE `REVAMP_AT` use.
//
// New rules: each attempt at star s pays `sfPrices[s]` and ends in exactly one
// of three outcomes -- success (s+1), major failure (back to star 10) or
// "keep" (stay at s). No drop, no Star Catch, no Chance Time, no safeguard.
import { STAR_FORCE_MAX, STAR_FORCE_MIN } from "./starforce.js";

/** The instant the new rules start applying (a point's ISO UTC `date`). */
export const REVAMP_AT = "2026-12-10T00:00:00Z";

const REVAMP_AT_MS = Date.parse(REVAMP_AT);

const BOOM_RESET_STAR = 10;

// Percent. Index s = star s -> star s+1. The remainder is "keep".
// (DECISION_LOG LULU-212 (3))
const SUCCESS_PERCENT = [
  99.75, 94.5, 89.25, 89.25, 84, 78.75, 73.5, 68.25, 63, 57.75, 42, 36.75, 36.75, 31.5, 21,
  15.75, 15.75, 15.75, 15.75, 15.75, 15.75, 15.75, 3.15, 2.1, 1.05,
];
const MAJOR_FAILURE_PERCENT = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  2.08, 2.08, 6.74, 6.74, 7.14, 7.14, 9.52, 19.37, 29.37, 39.58,
];

export const REVAMP_PROBABILITIES = SUCCESS_PERCENT.map((success, star) => ({
  success,
  majorFailure: MAJOR_FAILURE_PERCENT[star],
}));

/** True when `isoDate` (an ISO UTC string) is at or after `REVAMP_AT`. */
export function isRevampDate(isoDate) {
  const time = Date.parse(isoDate);
  return Number.isFinite(time) && time >= REVAMP_AT_MS;
}

function validateStarRange(startStar, targetStar) {
  if (
    !Number.isInteger(startStar) ||
    !Number.isInteger(targetStar) ||
    !(STAR_FORCE_MIN <= startStar && startStar < targetStar && targetStar <= STAR_FORCE_MAX)
  ) {
    throw new Error(`Star range must satisfy ${STAR_FORCE_MIN} <= start < target <= ${STAR_FORCE_MAX}`);
  }
}

/** Star levels whose price the expectation needs. A major failure can only
 * happen from star 15 up and sends the item to star 10, so a target above 15
 * also needs the prices from star 10 (or the start, if lower). */
export function requiredPriceStarsRevamp(startStar, targetStar) {
  validateStarRange(startStar, targetStar);
  const floor = targetStar > 15 ? Math.min(startStar, BOOM_RESET_STAR) : startStar;
  const out = [];
  for (let s = floor; s < targetStar; s++) out.push(s);
  return out;
}

/**
 * Expected total cost of going startStar -> targetStar.
 *
 * Let C(s) be the expected remaining cost from star s (C(target) = 0) and
 * X = C(10). From star s with price c, success a and major failure b:
 *   C(s) = c + a*C(s+1) + b*X + (1-a-b)*C(s)
 * Every C(s) is therefore linear in X: C(s) = A_s + B_s*X, computed backwards
 * from the target. X itself closes the loop at star 10 (X = A_10 + B_10*X).
 * When the target is <= 15 nothing can send the item back, so B stays 0.
 */
export function expectedStarforceCostRevamp({ startStar, targetStar, sfPrices }) {
  const required = requiredPriceStarsRevamp(startStar, targetStar);
  const missing = required.filter((s) => sfPrices?.[s] == null);
  if (missing.length) throw new Error(`Missing star force prices for star levels: ${missing}`);

  const floor = required[0];
  let a = 0; // A_{s+1}
  let b = 0; // B_{s+1}
  let a10 = 0;
  let b10 = 0;
  let aStart = 0;
  let bStart = 0;
  for (let s = targetStar - 1; s >= floor; s--) {
    const success = REVAMP_PROBABILITIES[s].success / 100;
    const major = REVAMP_PROBABILITIES[s].majorFailure / 100;
    const leave = success + major;
    const price = sfPrices[s];
    const nextA = (price + success * a) / leave;
    const nextB = (success * b + major) / leave;
    a = nextA;
    b = nextB;
    if (s === BOOM_RESET_STAR) {
      a10 = a;
      b10 = b;
    }
    if (s === startStar) {
      aStart = a;
      bStart = b;
    }
  }
  const x = targetStar > 15 ? a10 / (1 - b10) : 0;
  return aStart + bStart * x;
}
