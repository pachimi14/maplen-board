// IMPL_PLAN_SH75 §2 / §3-10: unit tests for domain/postRevamp.js.
import { describe, expect, it } from "vitest";
import reference from "../__fixtures__/premiumReference.json";
import {
  buildPostColumns,
  buildPostRevampPeriods,
  buildPremiumTable,
  buildRangeBar,
  computeYAxis,
  describeVsAverage,
  pickForRow,
  placeAverageLabel,
  pickVisibleLabels,
  postColumnCount,
  premiumStepLabel,
  selectedRowKey,
} from "./postRevamp.js";
import { computeCurrentExpected } from "./series.js";
import { detectPremiumSteps, swapPremiumPrices } from "./premium.js";

const REVAMP = "2026-12-10T00:00:00Z";
const row = (date, expected) => ({ date, expected });

describe("describeVsAverage (§2-1)", () => {
  it("higher: rounds the difference to whole percent", () => {
    expect(describeVsAverage(3721054915.66, 3530000000)).toEqual({ kind: "higher", percent: 5 });
    expect(describeVsAverage(1.06, 1)).toEqual({ kind: "higher", percent: 6 });
  });
  it("lower: 9% cheaper", () => {
    expect(describeVsAverage(577.61, 635.39)).toEqual({ kind: "lower", percent: 9 });
  });
  it("larger than 100%: Twilight 201%", () => {
    expect(describeVsAverage(769.63, 255.48)).toEqual({ kind: "higher", percent: 201 });
  });
  it("same: under 0.5% apart on either side", () => {
    expect(describeVsAverage(100.4, 100)).toEqual({ kind: "same" });
    expect(describeVsAverage(99.6, 100)).toEqual({ kind: "same" });
    expect(describeVsAverage(100, 100)).toEqual({ kind: "same" });
  });
  it("0.6% apart is already 1%", () => {
    expect(describeVsAverage(100.6, 100)).toEqual({ kind: "higher", percent: 1 });
  });
  it("unusable numbers -> null", () => {
    expect(describeVsAverage(null, 100)).toBeNull();
    expect(describeVsAverage(100, 0)).toBeNull();
    expect(describeVsAverage(100, Number.NaN)).toBeNull();
  });
});

describe("buildRangeBar (§2-2)", () => {
  it("inside: fractions of the bar, no overflow", () => {
    const bar = buildRangeBar({ low: 100, high: 200, average: 150, current: 120 });
    expect(bar).toEqual({ average: 0.5, current: 0.2, over: null, ratio: null });
  });
  it("above the high: pinned right, ratio = current / high", () => {
    const bar = buildRangeBar({ low: 180.68, high: 358.33, average: 255.48, current: 769.63 });
    expect(bar.current).toBe(1);
    expect(bar.over).toBe("above");
    expect(bar.ratio.toFixed(2)).toBe("2.15");
  });
  it("below the low: pinned left, ratio = current / low", () => {
    const bar = buildRangeBar({ low: 100, high: 200, average: 150, current: 50 });
    expect(bar).toMatchObject({ current: 0, over: "below", ratio: 0.5 });
  });
  it("unusable -> null", () => {
    expect(buildRangeBar({ low: null, high: 1, average: 1, current: 1 })).toBeNull();
  });
});

describe("buildPostRevampPeriods (§2-4 period split)", () => {
  const pre = [row("2026-12-09T20:00:00Z", 100)];
  it("one period: every post row has the same value; the last value is the current expected", () => {
    const series = [...pre, row("2026-12-10T00:00:00Z", 500), row("2026-12-10T04:00:00Z", 500), row("2026-12-10T08:00:00Z", 500)];
    const periods = buildPostRevampPeriods(series, 500, { revampAt: REVAMP });
    expect(periods).toEqual([{ start: "2026-12-10T00:00:00Z", value: 500 }]);
  });
  it("two periods: split where the value changes; rows without a value are skipped", () => {
    const series = [
      ...pre,
      row("2026-12-10T00:00:00Z", 500),
      row("2026-12-10T04:00:00Z", null),
      row("2026-12-10T08:00:00Z", 500),
      row("2026-12-24T00:00:00Z", 700),
      row("2026-12-24T04:00:00Z", 700),
    ];
    const periods = buildPostRevampPeriods(series, 700, { revampAt: REVAMP });
    expect(periods).toEqual([
      { start: "2026-12-10T00:00:00Z", value: 500 },
      { start: "2026-12-24T00:00:00Z", value: 700 },
    ]);
  });
  it("the history's last value differs from the current expected: one more period is added", () => {
    const series = [...pre, row("2026-12-10T00:00:00Z", 500), row("2026-12-10T04:00:00Z", 500)];
    const periods = buildPostRevampPeriods(series, 520, { revampAt: REVAMP, currentStart: "2026-12-10T06:00:00Z" });
    expect(periods).toEqual([
      { start: "2026-12-10T00:00:00Z", value: 500 },
      { start: "2026-12-10T06:00:00Z", value: 520 },
    ]);
  });
  it("last value equal up to float noise: the period takes the exact current expected", () => {
    const series = [...pre, row("2026-12-10T00:00:00Z", 500 * (1 + 1e-13))];
    const periods = buildPostRevampPeriods(series, 500, { revampAt: REVAMP });
    expect(periods).toEqual([{ start: "2026-12-10T00:00:00Z", value: 500 }]);
  });
  it("no post rows at all: a single current period; no current value: nothing", () => {
    expect(buildPostRevampPeriods(pre, 500, { revampAt: REVAMP, currentStart: "2026-12-11T00:00:00Z" })).toEqual([
      { start: "2026-12-11T00:00:00Z", value: 500 },
    ]);
    expect(buildPostRevampPeriods(pre, null, { revampAt: REVAMP })).toEqual([]);
  });
});

describe("buildPostColumns (§2-4 widths)", () => {
  it("k = ceil(n / 4): 42 -> 11, 180 -> 45, 891 -> 223", () => {
    expect(postColumnCount(42, 1)).toBe(11);
    expect(postColumnCount(180, 1)).toBe(45);
    expect(postColumnCount(891, 1)).toBe(223);
  });
  it("one period: all k columns carry its value, only the first is `first`", () => {
    const columns = buildPostColumns([{ start: "s", value: 9 }], 180);
    expect(columns).toHaveLength(45);
    expect(columns.every((c) => c.value === 9 && c.periodIndex === 0)).toBe(true);
    expect(columns.filter((c) => c.first)).toHaveLength(1);
    expect(new Set(columns.map((c) => c.key)).size).toBe(45);
  });
  it("two periods split k evenly (remainder to the earliest)", () => {
    const columns = buildPostColumns([{ start: "a", value: 1 }, { start: "b", value: 2 }], 180);
    expect(columns.filter((c) => c.periodIndex === 0)).toHaveLength(23);
    expect(columns.filter((c) => c.periodIndex === 1)).toHaveLength(22);
    expect(columns.filter((c) => c.first).map((c) => c.start)).toEqual(["a", "b"]);
  });
  it("never fewer than one column per period; no periods -> none", () => {
    expect(buildPostColumns([{ start: "a", value: 1 }, { start: "b", value: 2 }], 1)).toHaveLength(2);
    expect(buildPostColumns([], 100)).toEqual([]);
  });
});

describe("computeYAxis (§2-4 vertical axis)", () => {
  it("inside: the axis widens to include the post values", () => {
    const axis = computeYAxis({ low: 2.61e9, high: 4.07e9, values: [3.72e9, 4.02e9, 4.17e9, 4.46e9, 4.61e9] });
    expect(axis.placement).toEqual(["in", "in", "in", "in", "in"]);
    expect(axis.max).toBeGreaterThanOrEqual(4.61e9);
    expect(axis.min).toBeLessThanOrEqual(2.61e9);
    expect(axis.ticks[0]).toBe(axis.min);
    expect(axis.ticks.at(-1)).toBe(axis.max);
  });
  it("outside above (Twilight 30D): the axis is not widened and the value is flagged high", () => {
    const axis = computeYAxis({ low: 180.68e6, high: 358.33e6, values: [769.63e6, 687.36e6] });
    expect(axis.placement).toEqual(["high", "high"]);
    expect(axis.max).toBeLessThanOrEqual(447.16e6);
    expect(axis.max).toBeGreaterThanOrEqual(358.33e6);
  });
  it("outside below: flagged low, axis not widened downwards", () => {
    const axis = computeYAxis({ low: 100, high: 200, values: [10] });
    expect(axis.placement).toEqual(["low"]);
    expect(axis.min).toBeGreaterThanOrEqual(50);
  });
  it("mixed: only the values inside widen the axis; the limit itself counts as inside", () => {
    const axis = computeYAxis({ low: 100, high: 200, values: [250, 400] });
    expect(axis.placement).toEqual(["in", "high"]);
    expect(axis.max).toBeGreaterThanOrEqual(250);
    expect(axis.max).toBeLessThan(400);
  });
  it("flat line does not collapse the axis", () => {
    const axis = computeYAxis({ low: 100, high: 100, values: [] });
    expect(axis.max).toBeGreaterThan(axis.min);
  });
});

describe("pickVisibleLabels (§2-4 name collisions)", () => {
  it("top to bottom; a label within 12px of the last drawn one is skipped", () => {
    expect(pickVisibleLabels([100, 108, 130, 141, 160])).toEqual([true, false, true, false, true]);
  });
  it("order of the input does not matter; exactly 12px apart is skipped, 13px is drawn", () => {
    expect(pickVisibleLabels([112, 100, 125])).toEqual([false, true, true]);
  });
});

describe("premium table (§2-5)", () => {
  const staff = reference.equipment[Object.keys(reference.equipment)[0]];
  const prices = staff.prices;
  const steps = detectPremiumSteps(prices);
  const current = computeCurrentExpected(prices, 0, 22, { revamp: true });

  it("rows: the current price + five steps, current marked on its own step", () => {
    const table = buildPremiumTable(prices, 0, 22, current);
    expect(table.current.value).toBe(current);
    expect(table.current.label).toEqual({ kind: "same", step: steps.lower });
    expect(table.steps.map((s) => s.step)).toEqual([0, 1, 2, 3, 4]);
    expect(table.steps.filter((s) => s.isCurrent).map((s) => s.step)).toEqual([steps.lower]);
    expect(table.steps[steps.lower].value).toBe(current);
  });
  it("target <= 15 or unknown steps -> null", () => {
    expect(buildPremiumTable(prices, 0, 15, current)).toBeNull();
    const broken = [...prices];
    broken[17] += 1;
    expect(buildPremiumTable(broken, 0, 22, current)).toBeNull();
  });
  it("two bands on different steps: label is split, no row is marked current", () => {
    const mixed = swapPremiumPrices(prices, steps, { lower: 1, upper: 3 });
    const table = buildPremiumTable(mixed, 0, 22, computeCurrentExpected(mixed, 0, 22, { revamp: true }));
    expect(table.current.label).toEqual({ kind: "split", lower: 1, upper: 3 });
    expect(table.steps.some((s) => s.isCurrent)).toBe(false);
  });
  it("pick <-> row round trip", () => {
    expect(pickForRow(steps, "current")).toEqual({ lower: steps.lower, upper: steps.upper });
    expect(pickForRow(steps, 3)).toEqual({ lower: 3, upper: 3 });
    expect(selectedRowKey(steps, pickForRow(steps, 3))).toBe(steps.lower === 3 ? "current" : 3);
    expect(selectedRowKey(steps, pickForRow(steps, "current"))).toBe("current");
    expect(selectedRowKey(steps, { lower: 1, upper: 4 })).toBeNull();
  });
  it("an item without ☆20+ prices: pick keeps upper null", () => {
    const steps2 = { lower: 2, upper: null, hasUpper: false };
    expect(pickForRow(steps2, 4)).toEqual({ lower: 4, upper: null });
    expect(selectedRowKey(steps2, { lower: 4, upper: null })).toBe(4);
  });
  it("premiumStepLabel", () => {
    expect([0, 1, 2, 3, 4].map(premiumStepLabel)).toEqual(["+0%", "+10%", "+15%", "+25%", "+30%"]);
  });
});

describe("placeAverageLabel (§2-2)", () => {
  const base = { avgWidth: 80, rowWidth: 300, lowWidth: 60, highWidth: 60, gap: 8 };
  it("centred under the tick when there is room", () => {
    expect(placeAverageLabel({ ...base, centerPx: 150 })).toBe(110);
  });
  it("tick near the left end: pushed right of the low label, by the minimum", () => {
    expect(placeAverageLabel({ ...base, centerPx: 20 })).toBe(68);
  });
  it("tick near the right end: pushed left of the high label", () => {
    expect(placeAverageLabel({ ...base, centerPx: 290 })).toBe(300 - 60 - 8 - 80);
  });
  it("no room at all: stays between the two labels, inside the row", () => {
    const left = placeAverageLabel({ ...base, rowWidth: 180, centerPx: 90 });
    expect(left).toBeGreaterThanOrEqual(0);
    expect(left + 80).toBeLessThanOrEqual(180);
  });
});
