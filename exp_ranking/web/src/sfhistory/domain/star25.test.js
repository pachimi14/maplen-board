// IMPL_PLAN_SH71 §4 criterion 1: ☆0->25 (and ☆23+ targets) against values
// from an independent exact-fraction solve (never regenerate them from this
// implementation). Prices are the 2026-12-10 official current prices.
import { describe, expect, it } from "vitest";
import reference from "../__fixtures__/sh71_star25_expected.json";
import { detectPremiumSteps, swapPremiumPrices } from "./premium.js";
import { computeCurrentExpected } from "./series.js";
import { formatCompactNeso } from "./format.js";

describe("SH-71 star 25 expected values (10 reference cases, relative error <= 1e-9)", () => {
  it("has 10 cases", () => expect(reference.cases.length).toBe(10));
  for (const c of reference.cases) {
    it(`${c.name} (${c.selected}) ☆${c.start}->${c.target}`, () => {
      const prices = reference.prices[c.name];
      expect(prices.length).toBe(25);
      const detected = detectPremiumSteps(prices);
      expect([detected.lower, detected.upper]).toEqual(c.current);
      const swapped = swapPremiumPrices(prices, detected, { lower: c.selected[0], upper: c.selected[1] });
      const actual = computeCurrentExpected(swapped, c.start, c.target, { revamp: true });
      expect(Math.abs(actual - c.expected) / c.expected).toBeLessThanOrEqual(1e-9);
    });
  }
});

describe("formatCompactNeso trillions (SH-71 §3-2)", () => {
  it("shows T from 1e12", () => {
    expect(formatCompactNeso(15_802_026_416_801.31)).toBe("15.80T");
    expect(formatCompactNeso(1e12)).toBe("1.00T");
    expect(formatCompactNeso(-3_272_236_556_354.75)).toBe("-3.27T");
  });
  it("is unchanged below 1e12", () => {
    expect(formatCompactNeso(999_999_999_999)).toBe("1000.00B");
    expect(formatCompactNeso(3_721_054_915.66)).toBe("3.72B");
  });
});
