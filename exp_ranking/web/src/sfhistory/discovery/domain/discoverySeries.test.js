import { describe, expect, it } from "vitest";
import { buildExpectedSeries } from "../../domain/series.js";
import { expectedStarforceCostExact } from "../../starforce.js";
import { currentExpectedFromPoints, formingRangesFromSteps, latestPoint, shouldLoadPriceHistory } from "./discoverySeries.js";

const FLOOR = 1e-6;

// 25 realistic-ish band prices (neso); the high bands sit at the decay floor.
function prices25(seed = 1) {
  return Array.from({ length: 25 }, (_, band) => (band >= 22 ? FLOOR : (band + 1) * 1234567.891 * seed));
}

const POINTS = [
  { date: "2026-12-03T00:14:00Z", prices: prices25(1), steps: "C".repeat(22) + "DDD" },
  { date: "2026-12-03T00:29:00Z", prices: prices25(1.1), steps: "C".repeat(22) + "DDD" },
];

describe("discoverySeries (IMPL_PLAN_SH51)", () => {
  it("series from points matches expectedStarforceCostExact on the same 25 values (rel err <= 1e-12)", () => {
    const last = POINTS[POINTS.length - 1];
    const direct = expectedStarforceCostExact({ startStar: 0, targetStar: 21, sfPrices: last.prices });
    const series = buildExpectedSeries(POINTS, 0, 21);
    const fromSeries = series[series.length - 1].expected;
    expect(Math.abs(fromSeries - direct) / direct).toBeLessThanOrEqual(1e-12);
    expect(series.map((row) => row.date)).toEqual(POINTS.map((point) => point.date));
  });

  it("current expected is the last point's value through the same path", () => {
    const series = buildExpectedSeries(POINTS, 0, 17);
    expect(currentExpectedFromPoints(POINTS, 0, 17)).toBe(series[series.length - 1].expected);
  });

  it("current expected is null for no points or a missing required band", () => {
    expect(currentExpectedFromPoints([], 0, 17)).toBeNull();
    const missing = [{ date: "x", prices: prices25().map((v, i) => (i === 5 ? null : v)), steps: "" }];
    expect(currentExpectedFromPoints(missing, 0, 17)).toBeNull();
  });

  it("the floor is a real price: a floor value is used, not treated as missing", () => {
    const onlyFloor = [{ date: "x", prices: Array.from({ length: 25 }, () => FLOOR), steps: "" }];
    expect(currentExpectedFromPoints(onlyFloor, 0, 17)).not.toBeNull();
  });

  it("price-history is fetched only on the expected route with a selected item", () => {
    expect(shouldLoadPriceHistory(false, 1113306)).toBe(false);
    expect(shouldLoadPriceHistory(undefined, 1113306)).toBe(false);
    expect(shouldLoadPriceHistory(true, null)).toBe(false);
    expect(shouldLoadPriceHistory(true, 1113306)).toBe(true);
  });

  it("latestPoint returns the last point or null", () => {
    expect(latestPoint(POINTS)).toBe(POINTS[1]);
    expect(latestPoint([])).toBeNull();
    expect(latestPoint(undefined)).toBeNull();
  });

  it("formingRangesFromSteps groups contiguous D bands as 1-based stars", () => {
    expect(formingRangesFromSteps("DDD" + "C".repeat(16) + "DDD" + "---")).toEqual([
      { startStar: 1, endStar: 3 },
      { startStar: 20, endStar: 22 },
    ]);
    expect(formingRangesFromSteps("C".repeat(25))).toEqual([]);
    expect(formingRangesFromSteps("-".repeat(25))).toEqual([]);
    expect(formingRangesFromSteps(undefined)).toEqual([]);
  });
});
