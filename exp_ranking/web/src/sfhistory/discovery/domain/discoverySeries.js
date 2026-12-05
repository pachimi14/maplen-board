// IMPL_PLAN_SH51: pure helpers over `/sf-history/discovery/price-history`'s
// `points[{ date, prices[25], steps }]`. The expected-cost math is NOT
// implemented here -- `../../domain/series.js` (`buildExpectedSeries`,
// `computeCurrentExpected`) and `../../starforce.js` stay the only place that
// computes it (plan §0.3: "同期面を増やさない"). This file only picks the
// current point and reads its `steps`.
import { buildExpectedSeries, computeCurrentExpected } from "../../domain/series.js";

/** IMPL_PLAN_SH58 D3: the ONE place the new-equipment page's calculation
 * assumption lives -- success rates without Star Catch. Every expected-cost
 * call under `discovery/` goes through `discoveryExpectedSeries` /
 * `discoveryCurrentExpected` below, so the headline number, the chart and the
 * "if nobody enhances" line can never disagree about the assumption. */
export const DISCOVERY_EXPECTED_OPTIONS = Object.freeze({ withoutStarCatch: true });

export function discoveryExpectedSeries(points, startStar, targetStar) {
  return buildExpectedSeries(points, startStar, targetStar, DISCOVERY_EXPECTED_OPTIONS);
}

export function discoveryCurrentExpected(prices, startStar, targetStar) {
  return computeCurrentExpected(prices, startStar, targetStar, DISCOVERY_EXPECTED_OPTIONS);
}

const STEP_FORMING = "D";

/** IMPL_PLAN_SH51 §11: the price-history request is made ONLY when
 * `showExpected` is set and an item is selected -- otherwise there is no fetch
 * at all (not merely a hidden section). Since IMPL_PLAN_SH59 both
 * `#/starforce/discovery` and `#/starforce/discovery/expected` set it. */
export function shouldLoadPriceHistory(showExpected, selectedItemId) {
  return showExpected === true && selectedItemId != null;
}

/** The newest point of the payload (`points` is oldest-first), or `null`. */
export function latestPoint(points) {
  return Array.isArray(points) && points.length ? points[points.length - 1] : null;
}

/** The "current" expected cost: computed from the LAST point's 25 prices
 * through the existing `computeCurrentExpected` -- the same call
 * `buildExpectedSeries` makes per point, so the headline number and the
 * chart's last dot can never disagree (plan §3: no second source of "now").
 * `null` if there is no point or any required band is missing (never a
 * guessed value). */
export function currentExpectedFromPoints(points, startStar, targetStar) {
  const last = latestPoint(points);
  return last ? discoveryCurrentExpected(last.prices, startStar, targetStar) : null;
}

/** Contiguous ☆ (1-based, itemUpgrade + 1) ranges that are still in a
 * DISCOVERY (price-forming) step in a `steps` string ('D' / 'C' / '-'),
 * as `[{ startStar, endStar }]` -- the shape `domain/format.js#
 * formatFormingBandRanges` consumes. Mirrors the server's
 * `discovery.forming_star_ranges` grouping. Malformed input -> `[]`. */
export function formingRangesFromSteps(steps) {
  if (typeof steps !== "string") return [];
  const ranges = [];
  for (let upgrade = 0; upgrade < steps.length; upgrade += 1) {
    if (steps[upgrade] !== STEP_FORMING) continue;
    const star = upgrade + 1;
    const last = ranges[ranges.length - 1];
    if (last && last.endStar === star - 1) {
      last.endStar = star;
    } else {
      ranges.push({ startStar: star, endStar: star });
    }
  }
  return ranges;
}
