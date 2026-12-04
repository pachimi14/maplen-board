import { describe, expect, it } from "vitest";
import { expectedStarforceCostExact } from "../../starforce.js";
import {
  DECAY_PER_MINUTE,
  PRICE_FLOOR,
  buildFutureBlanks,
  buildProjectionRows,
  isProjectable,
  minutesToFloor,
  projectedValue,
  projectionTable,
} from "./decayProjection.js";

describe("projectedValue / minutesToFloor (acceptance 1, 2)", () => {
  it("halves in ~69 min, x0.5472 in 60 min, clamps at the floor", () => {
    expect(DECAY_PER_MINUTE).toBe(0.99);
    expect(Math.abs(projectedValue(1000, 69) - 500)).toBeLessThanOrEqual(1);
    expect(Math.abs(projectedValue(1000, 60) - 547.2)).toBeLessThanOrEqual(0.5);
    expect(projectedValue(1000, 2100)).toBe(PRICE_FLOOR); // plan said 1440: 1000*0.99^1440 = 5.2e-4, not the floor
  });
  it("null / non-positive input -> null", () => {
    expect(projectedValue(null, 10)).toBeNull();
    expect(projectedValue(0, 10)).toBeNull();
    expect(projectedValue(-5, 10)).toBeNull();
  });
  it("Black Cube 138,650 reaches the floor at ~42.5h (LULU-193)", () => {
    const minutes = minutesToFloor(138650);
    expect(Math.abs(minutes / 60 - 42.5)).toBeLessThanOrEqual(0.05);
    expect(projectedValue(138650, 60)).toBeCloseTo(75863, 0);
    expect(projectedValue(138650, 360)).toBeCloseTo(3720.4, 1);
    expect(projectedValue(138650, 1440)).toBeCloseTo(0.0719, 3);
    expect(minutesToFloor(PRICE_FLOOR)).toBe(0);
    expect(minutesToFloor(null)).toBeNull();
  });
});

describe("buildProjectionRows / buildFutureBlanks (acceptance 3)", () => {
  const last = "2026-12-04T10:07:00Z";
  const rows = buildProjectionRows(last, 1000, { stepMinutes: 15, horizonMinutes: 360 });
  it("starts at the measured point, has horizon/step + 1 rows, all open", () => {
    expect(rows[0]).toEqual({ date: last, expected: 1000, closed: false });
    expect(rows).toHaveLength(360 / 15 + 1);
    expect(rows.every((row) => row.closed === false)).toBe(true);
  });
  it("dates advance by exactly stepMinutes (not snapped to 5-min boundaries)", () => {
    expect(rows[1].date).toBe("2026-12-04T10:22:00Z");
    for (let i = 1; i < rows.length; i += 1) {
      expect(Date.parse(rows[i].date) - Date.parse(rows[i - 1].date)).toBe(15 * 60000);
      expect(rows[i].date).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    }
    expect(rows[4].expected).toBeCloseTo(1000 * 0.99 ** 60, 9);
  });
  it("future blanks drop the first row and are null / closed", () => {
    const blanks = buildFutureBlanks(rows);
    expect(blanks).toHaveLength(rows.length - 1);
    expect(blanks[0]).toEqual({ date: rows[1].date, expected: null, closed: true });
  });
  it("bad input -> []", () => {
    expect(buildProjectionRows(last, null, { stepMinutes: 15, horizonMinutes: 60 })).toEqual([]);
    expect(buildProjectionRows("nope", 5, { stepMinutes: 15, horizonMinutes: 60 })).toEqual([]);
    expect(buildProjectionRows(last, 5, { stepMinutes: 0, horizonMinutes: 60 })).toEqual([]);
  });
});

describe("projectionTable", () => {
  it("gives +1/3/6/12/24h values and an absolute floor time", () => {
    const table = projectionTable("2026-12-04T00:00:00Z", 138650, [1, 3, 6, 12, 24]);
    expect(table.rows.map((row) => row.hours)).toEqual([1, 3, 6, 12, 24]);
    expect(table.rows[0].date).toBe("2026-12-04T01:00:00Z");
    expect(table.rows[0].value).toBeCloseTo(75863, 0);
    expect(table.floorAt.minutes).toBeGreaterThan(2550);
    expect(Date.parse(table.floorAt.date) - Date.parse("2026-12-04T00:00:00Z")).toBe(Math.ceil(table.floorAt.minutes) * 60000);
  });
  it("null current -> null values and no floor time", () => {
    const table = projectionTable("2026-12-04T00:00:00Z", null, [1]);
    expect(table.rows[0].value).toBeNull();
    expect(table.floorAt).toBeNull();
  });
});

describe("isProjectable (acceptance 5)", () => {
  it("only when every needed index is D", () => {
    expect(isProjectable("DDDDD", [0, 2, 4])).toBe(true);
    expect(isProjectable("DDCDD", [0, 2, 4])).toBe(false);
    expect(isProjectable("DDCDD", [0, 1])).toBe(true);
    expect(isProjectable(null, [0])).toBe(false);
    expect(isProjectable("DDD", [0, 3])).toBe(false);
    expect(isProjectable("DD-", [2])).toBe(false);
    expect(isProjectable("DDD", [])).toBe(false);
  });
});

describe("linearity of expectedStarforceCostExact in the prices (acceptance 4, D3's premise)", () => {
  const prices = Array.from({ length: 25 }, (_, band) => (band + 1) * 1234567.891);
  const k = 0.99 ** 60;
  const scaled = prices.map((price) => price * k);
  for (const [startStar, targetStar] of [[0, 17], [0, 22], [10, 22], [15, 21], [20, 25]]) {
    it(`E(k * prices) = k * E(prices) for ${startStar}->${targetStar} (rel err <= 1e-12)`, () => {
      const base = expectedStarforceCostExact({ startStar, targetStar, sfPrices: prices });
      const shrunk = expectedStarforceCostExact({ startStar, targetStar, sfPrices: scaled });
      expect(Math.abs(shrunk / base - k) / k).toBeLessThanOrEqual(1e-12);
    });
  }
});
