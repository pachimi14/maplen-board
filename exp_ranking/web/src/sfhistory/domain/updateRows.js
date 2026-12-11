// IMPL_PLAN_SH73: post-revamp points whose required prices are not all numbers
// (fetch gaps) are dropped, and never become the comparison base.
// IMPL_PLAN_SH72 §2: after the 2026-12-10 revamp the price only changes at an
// update (every 2 weeks), but the server still returns a point every 4 hours.
// The SF chart draws one row per price update instead. This is a pure thinning
// of the points; it never adds a row (nothing after the last update row).
//
// Points before REVAMP_AT are returned untouched (same objects, same order).
// Of the points at or after it, the first is always kept, and a later one is
// kept only when a price the selected range needs (`requiredPriceStarsRevamp`)
// differs from the previous kept one. A kept post-revamp point is returned as
// a copy marked `updateRow: true`, `closed: true` (never the dashed
// in-progress segment) and without `asOf` (its time is its own `date`).
import { REVAMP_AT, requiredPriceStarsRevamp } from "../starforceRevamp.js";

const REVAMP_AT_MS = Date.parse(REVAMP_AT);

function samePrices(a, b, required) {
  return required.every((star) => (a?.[star] ?? null) === (b?.[star] ?? null));
}

function isComplete(prices, required) {
  return required.every((star) => typeof prices?.[star] === "number" && Number.isFinite(prices[star]));
}

/**
 * @param {Array<{date:string, prices:(number|null)[]}>} points ascending by date
 * @returns {Array} the points to draw (same length or shorter)
 */
export function selectUpdatePoints(points, startStar, targetStar) {
  const required = requiredPriceStarsRevamp(startStar, targetStar);
  const out = [];
  let last = null;
  for (const point of points) {
    if (!(Date.parse(point?.date) >= REVAMP_AT_MS)) {
      out.push(point);
      continue;
    }
    // IMPL_PLAN_SH73: a point missing any required price is a fetch gap, not
    // a price update: drop it and keep comparing against the last complete row.
    if (!isComplete(point?.prices, required)) continue;
    if (last != null && samePrices(last.prices, point?.prices, required)) continue;
    const { asOf: _asOf, ...rest } = point;
    last = { ...rest, closed: true, updateRow: true };
    out.push(last);
  }
  return out;
}
