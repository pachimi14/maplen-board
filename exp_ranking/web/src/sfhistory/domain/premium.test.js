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

// IMPL_PLAN_SH72 §6 criteria 4-5. Reference values: IMPL_PLAN_SH72 §1 table
// (independent exact-fraction calculation, prices of 2026-12-10).
import { buildPremiumTiers } from "./premium.js";

describe("buildPremiumTiers (SH-72 criteria 4-5)", () => {
  const eq = (id) => reference.equipment[id].prices;
  const cases = [
    { name: "Twilight Mark 0->22", prices: eq("1012757"), range: [0, 22], drawn: [true, true, false, true, true],
      values: [687364109.18, 742207299.73, 769628895.0, 824472085.55, 851893680.82] },
    { name: "Arcane Umbra Staff 0->22", prices: eq("1382265"), range: [0, 22], drawn: [false, true, true, true, true],
      values: [3721054915.66, 4017949954.58, 4166397474.05, 4463292512.97, 4611740032.43] },
    { name: "AbsoLab Pirate Shoes 0->22", prices: eq("1073035"), range: [0, 22], drawn: [true, true, true, true, true],
      values: [885964073.34, 956653357.25, 991997999.2, 1062687283.1, 1098031925.06] },
    { name: "Twilight Mark 0->18", prices: eq("1012757"), range: [0, 18], drawn: [true, true, false, true, true],
      values: [106697261.72, 114268003.25, 118053374.01, 125624115.54, 129409486.31] },
  ];
  for (const c of cases) {
    it(`${c.name}: 5 values within 1e-9 of the reference, dots as planned`, () => {
      const tiers = buildPremiumTiers(c.prices, ...c.range);
      c.values.forEach((v, k) => {
        // the plan's table is rounded to 0.01 NESO
        expect(Math.abs(tiers.values[k] - v)).toBeLessThanOrEqual(0.0051);
        expect(Math.abs(tiers.values[k] - v) / v).toBeLessThanOrEqual(REL);
      });
      expect(tiers.drawn).toEqual(c.drawn);
    });
  }
  it("target <= 15 -> null (no dots)", () => {
    expect(buildPremiumTiers(eq("1012757"), 0, 15)).toBeNull();
    expect(buildPremiumTiers(eq("1012757"), 0, 10)).toBeNull();
  });
  it("unknown steps -> null; the current step's value is the row's own expected", () => {
    const broken = [...eq("1012757")];
    broken[17] += 1;
    expect(buildPremiumTiers(broken, 0, 22)).toBeNull();
    const t = buildPremiumTiers(eq("1012757"), 0, 22);
    expect(t.values[2]).toBe(computeCurrentExpected(eq("1012757"), 0, 22, { revamp: true }));
  });
  it("no-upper item (Black Bean Mark 0->20): current lower step is not drawn", () => {
    const t = buildPremiumTiers(eq("1022232"), 0, 20);
    expect(t.drawn).toEqual([true, true, false, true, true]);
  });
});
