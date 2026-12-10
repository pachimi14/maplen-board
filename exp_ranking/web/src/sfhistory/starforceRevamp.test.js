// IMPL_PLAN_SH62 §3 criteria 1-3 for the Dec 10 revamp cost model.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  REVAMP_AT,
  REVAMP_PROBABILITIES,
  expectedStarforceCostRevamp,
  isRevampDate,
  requiredPriceStarsRevamp,
} from "./starforceRevamp.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(join(__dirname, "__fixtures__", "sf_revamp_expected.json"), "utf8"));

function relError(actual, expected) {
  return Math.abs(actual - expected) / Math.abs(expected);
}

describe("expectedStarforceCostRevamp vs fixture (criterion 1)", () => {
  it("covers 11 ranges", () => {
    expect(fixture.cases.length).toBe(11);
  });

  for (const { start, target, expected } of fixture.cases) {
    it(`${start}->${target} within 1e-9 relative error`, () => {
      const actual = expectedStarforceCostRevamp({ startStar: start, targetStar: target, sfPrices: fixture.prices });
      expect(relError(actual, expected)).toBeLessThanOrEqual(1e-9);
    });
  }
});

describe("hand-calculation form (criterion 2)", () => {
  it("target <= 15: expected = sum of prices[s] / success rate[s]", () => {
    for (let start = 0; start < 15; start++) {
      for (let target = start + 1; target <= 15; target++) {
        let sum = 0;
        for (let s = start; s < target; s++) sum += fixture.prices[s] / (REVAMP_PROBABILITIES[s].success / 100);
        const actual = expectedStarforceCostRevamp({ startStar: start, targetStar: target, sfPrices: fixture.prices });
        expect(relError(actual, sum)).toBeLessThanOrEqual(1e-12);
      }
    }
  });

  it("probability table: 25 rows, success + major failure <= 100, major failure is 0 for stars 0-14", () => {
    expect(REVAMP_PROBABILITIES.length).toBe(25);
    REVAMP_PROBABILITIES.forEach((p, star) => {
      expect(p.success + p.majorFailure).toBeLessThanOrEqual(100);
      if (star <= 14) expect(p.majorFailure).toBe(0);
    });
  });

  it("throws on invalid ranges and missing prices", () => {
    expect(() => expectedStarforceCostRevamp({ startStar: 5, targetStar: 5, sfPrices: fixture.prices })).toThrow();
    expect(() => expectedStarforceCostRevamp({ startStar: 0, targetStar: 26, sfPrices: fixture.prices })).toThrow();
    const holey = [...fixture.prices];
    holey[12] = null;
    expect(() => expectedStarforceCostRevamp({ startStar: 12, targetStar: 14, sfPrices: holey })).toThrow();
  });
});

describe("requiredPriceStarsRevamp (criterion 3)", () => {
  it("returns the stars the expectation needs", () => {
    expect(requiredPriceStarsRevamp(12, 14)).toEqual([12, 13]);
    expect(requiredPriceStarsRevamp(12, 16)).toEqual([10, 11, 12, 13, 14, 15]);
    expect(requiredPriceStarsRevamp(0, 22)).toEqual(Array.from({ length: 22 }, (_, i) => i));
  });
});

describe("isRevampDate", () => {
  it("splits at 2026-12-10T00:00:00Z", () => {
    expect(REVAMP_AT).toBe("2026-12-10T00:00:00Z");
    expect(isRevampDate("2026-12-09T16:00:00Z")).toBe(false);
    expect(isRevampDate("2026-12-10T00:00:00Z")).toBe(true);
    expect(isRevampDate("2026-12-10T04:00:00Z")).toBe(true);
    expect(isRevampDate(undefined)).toBe(false);
  });
});
