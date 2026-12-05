import { describe, expect, it } from "vitest";
import { buildExpectedSeries, computeCurrentExpected } from "../../domain/series.js";
import { effectiveProbabilities, expectedStarforceCostExact } from "../../starforce.js";
import {
  currentExpectedFromPoints,
  DISCOVERY_EXPECTED_OPTIONS,
  discoveryCurrentExpected,
  discoveryExpectedSeries,
  formingRangesFromSteps,
  latestPoint,
  shouldLoadPriceHistory,
} from "./discoverySeries.js";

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
    // IMPL_PLAN_SH58: was buildExpectedSeries(POINTS, 0, 17) (with Star Catch);
    // the page's assumption is now without Star Catch, so the chart's last dot
    // is the discovery series, not the default one.
    const series = discoveryExpectedSeries(POINTS, 0, 17);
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

// IMPL_PLAN_SH58 ˜3 (criteria 2-6). Expected values below are written out by
// hand / copied from the plan, never produced by the function under test.
const REAL_PRICES = [159.655718, 319.31146099999995, 478.967209, 638.6229539999999, 798.278701, 957.9344480000001, 1117.5901920000001, 1277.2459390000001, 1436.9016840000002, 1596.5574310000002, 211344.265969, 257048.299875, 307772.25703100004, 363617.69016299996, 424680.440416, 1225049.081152, 1225049.081152, 640059.083886, 722856.3741489999, 0.000001, 0.000001, 0.000001, 0.000001, 0.000001, 0.000001];

function relErr(actual, expected) {
  return Math.abs(actual - expected) / Math.abs(expected);
}

describe("discovery expected cost is calculated without Star Catch (IMPL_PLAN_SH58)", () => {
  it("the assumption lives in one frozen constant", () => {
    expect(DISCOVERY_EXPECTED_OPTIONS).toEqual({ withoutStarCatch: true });
    expect(Object.isFrozen(DISCOVERY_EXPECTED_OPTIONS)).toBe(true);
  });

  it.each([
    [15, 17, 23150795.840792336],
    [15, 22, 581561009.4121649],
    [0, 17, 41208888.79440329],
    [0, 22, 599619102.365775],
  ])("real prices (Estella Earrings, 2026-12-05T00:00Z): %i -> %i = %d (rel err <= 1e-9)", (a, b, expected) => {
    expect(relErr(discoveryCurrentExpected(REAL_PRICES, a, b), expected)).toBeLessThanOrEqual(1e-9);
  });

  it("hand calculation: every band 1,000,000, 0 -> 11 = sum of 1,000,000 / success rate", () => {
    const prices = Array.from({ length: 25 }, () => 1000000);
    const successRates = [0.95, 0.9, 0.85, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55, 0.5];
    // below star 11 a failure never lowers the star, so each step is geometric: 1 / p tries.
    const expected = successRates.reduce((sum, p) => sum + 1000000 / p, 0);
    expect(expected).toBeCloseTo(15551898.6517, 3);
    expect(relErr(discoveryCurrentExpected(prices, 0, 11), expected)).toBeLessThanOrEqual(1e-9);
  });

  it("probability table, all 25 stars, without Star Catch (tolerance 0.0001)", () => {
    const table = [
      ...[0.95, 0.9, 0.85, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55, 0.5].map((s) => [s, +(1 - s).toFixed(2), 0, 0]),
      [0.45, 0, 0.55, 0],
      [0.4, 0, 0.594, 0.006],
      [0.35, 0, 0.637, 0.013],
      [0.3, 0, 0.686, 0.014],
      [0.3, 0.679, 0, 0.021],
      [0.3, 0, 0.679, 0.021],
      [0.3, 0, 0.679, 0.021],
      [0.3, 0, 0.672, 0.028],
      [0.3, 0, 0.672, 0.028],
      [0.3, 0.63, 0, 0.07],
      [0.3, 0, 0.63, 0.07],
      [0.03, 0, 0.776, 0.194],
      [0.02, 0, 0.686, 0.294],
      [0.01, 0, 0.594, 0.396],
    ];
    expect(table).toHaveLength(25);
    table.forEach(([success, keep, drop, boom], star) => {
      const probs = effectiveProbabilities(star, DISCOVERY_EXPECTED_OPTIONS);
      expect(Math.abs(probs.success - success), `star ${star} success`).toBeLessThanOrEqual(1e-4);
      expect(Math.abs(probs.keep - keep), `star ${star} keep`).toBeLessThanOrEqual(1e-4);
      expect(Math.abs(probs.drop - drop), `star ${star} drop`).toBeLessThanOrEqual(1e-4);
      expect(Math.abs(probs.boom - boom), `star ${star} boom`).toBeLessThanOrEqual(1e-4);
    });
  });

  it("headline number and chart's last dot share the assumption (toBe)", () => {
    const points = [{ date: "2026-12-05T00:00:00Z", prices: REAL_PRICES }];
    for (const [a, b] of [[0, 17], [15, 17], [15, 22], [0, 22]]) {
      const series = discoveryExpectedSeries(points, a, b);
      expect(currentExpectedFromPoints(points, a, b)).toBe(series[series.length - 1].expected);
    }
  });

  it("the assumption is really in effect: 15 -> 22 is 1.39-1.40x the with-Star-Catch value", () => {
    const ratio = discoveryCurrentExpected(REAL_PRICES, 15, 22) / computeCurrentExpected(REAL_PRICES, 15, 22);
    expect(ratio).toBeGreaterThanOrEqual(1.39);
    expect(ratio).toBeLessThanOrEqual(1.4);
  });
});
