// IMPL_PLAN_SH67 §5: reference values in __fixtures__/premiumReference.json
// come from an independent exact-fraction calculation -- never regenerate
// them from this implementation.
import { describe, expect, it } from "vitest";
import reference from "../__fixtures__/premiumReference.json";
import { baseLineDiffers, buildBasePriceSeries, detectPremiumSteps, swapPremiumPrices } from "./premium.js";
import { computeCurrentExpected } from "./series.js";

const REL = 1e-9;
const closeTo = (actual, expected) => expect(Math.abs(actual - expected) / expected).toBeLessThanOrEqual(REL);
const twilight = reference.equipment["1012757"].prices;

describe("detectPremiumSteps (§5-1)", () => {
  for (const [id, item] of Object.entries(reference.equipment)) {
    it(`${item.name} -> ${JSON.stringify(item.detected)}`, () => {
      expect(detectPremiumSteps(item.prices)).toEqual(item.detected);
    });
  }
});

describe("detectPremiumSteps unknown cases (§5-2)", () => {
  const unknown = { lower: null, upper: null, hasUpper: true };
  it("prices[15] x 1.05 -> both unknown", () => {
    const p = [...twilight];
    p[15] *= 1.05;
    expect(detectPremiumSteps(p)).toEqual(unknown);
  });
  it("prices[17] + 1 -> both unknown", () => {
    const p = [...twilight];
    p[17] += 1;
    expect(detectPremiumSteps(p)).toEqual(unknown);
  });
  it("prices[16] null -> both unknown", () => {
    const p = [...twilight];
    p[16] = null;
    expect(detectPremiumSteps(p)).toEqual(unknown);
  });
  it("prices[21] + 1 -> lower 2, upper unknown", () => {
    const p = [...twilight];
    p[21] += 1;
    expect(detectPremiumSteps(p)).toEqual({ lower: 2, upper: null, hasUpper: true });
  });
  it("non-array / short input is unknown, not a guess", () => {
    expect(detectPremiumSteps(null)).toEqual({ lower: null, upper: null, hasUpper: false });
    expect(detectPremiumSteps([1, 2, 3])).toEqual({ lower: null, upper: null, hasUpper: false });
  });
});

describe("swapPremiumPrices + expected (§5-3, §5-4)", () => {
  for (const row of reference.expected) {
    const item = reference.equipment[String(row.itemId)];
    const label = `${item.name} ${row.startStar}->${row.targetStar} (${row.selected.lower}, ${row.selected.upper ?? "-"})`;
    it(label, () => {
      const swapped = swapPremiumPrices(item.prices, item.detected, row.selected);
      const value = computeCurrentExpected(swapped, row.startStar, row.targetStar, { revamp: true });
      closeTo(value, row.expected);
      closeTo(swapped[15], row.step15);
      if (row.step20 != null) closeTo(swapped[20], row.step20);
      if (row.isCurrent) {
        expect(value).toBe(computeCurrentExpected(item.prices, row.startStar, row.targetStar, { revamp: true }));
      }
    });
  }
  it("itemUpgrade <= 14 is untouched", () => {
    const swapped = swapPremiumPrices(twilight, { lower: 2, upper: 2 }, { lower: 4, upper: 4 });
    expect(swapped.slice(0, 15)).toEqual(twilight.slice(0, 15));
  });
});

describe("buildBasePriceSeries (§5-5)", () => {
  const { baseSeries } = reference;
  const points = [
    { date: baseSeries.before, prices: twilight },
    { date: baseSeries.date, prices: twilight },
  ];
  it("0->17 and 0->22 at base price; before the revamp -> null", () => {
    closeTo(buildBasePriceSeries(points, 0, 17)[1].expected, baseSeries.to17);
    closeTo(buildBasePriceSeries(points, 0, 22)[1].expected, baseSeries.to22);
    expect(buildBasePriceSeries(points, 0, 22)[0].expected).toBeNull();
  });
  it("unknown steps -> null (never the actual value)", () => {
    const broken = [...twilight];
    broken[17] += 1;
    expect(buildBasePriceSeries([{ date: baseSeries.date, prices: broken }], 0, 22)[0].expected).toBeNull();
  });
  it("target <= 15 -> no series", () => {
    expect(buildBasePriceSeries(points, 0, 15)).toBeNull();
  });
  it("step-0 item: base series === main values", () => {
    const staff = reference.equipment["1382265"].prices;
    const pts = [{ date: baseSeries.date, prices: staff }];
    const base = buildBasePriceSeries(pts, 0, 22);
    expect(base[0].expected).toBe(computeCurrentExpected(staff, 0, 22, { revamp: true }));
    expect(baseLineDiffers([{ expected: base[0].expected }], base)).toBe(false);
  });
  it("baseLineDiffers is true when values differ", () => {
    const base = buildBasePriceSeries(points, 0, 22);
    expect(baseLineDiffers([{ expected: 1 }, { expected: 2 }], base)).toBe(true);
    expect(baseLineDiffers([], null)).toBe(false);
  });
});
