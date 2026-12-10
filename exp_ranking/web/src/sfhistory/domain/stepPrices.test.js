import { describe, expect, it } from "vitest";
import { buildStepPriceRows } from "./stepPrices.js";

const STAFF_PRICES = [
  146300, 307300, 483900, 677500, 889200, 1120400, 1372500, 1647000, 1945600, 2269800,
  2985400, 3731800, 4664700, 5830900, 7288600, 15302300, 16067400, 16870800, 17714300,
  18600000, 19530000, 20506500.000000004,
];

describe("buildStepPriceRows", () => {
  it("returns one row per star for maxStar 22", () => {
    const rows = buildStepPriceRows(STAFF_PRICES, 22);
    expect(rows).toHaveLength(22);
    expect(rows[0]).toEqual({ step: 0, star: 1, price: 146300 });
    expect(rows[21].step).toBe(21);
    expect(rows[21].star).toBe(22);
    expect(rows[21].price).toBe(20506500.000000004);
  });

  it("never shows rows beyond maxStar", () => {
    expect(buildStepPriceRows(STAFF_PRICES, 20)).toHaveLength(20);
  });

  it("keeps the row and uses null for a missing or non-numeric price", () => {
    const rows = buildStepPriceRows([100, null, "x"], 4);
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => row.price)).toEqual([100, null, null, null]);
  });

  it("treats a non-array as no prices", () => {
    const rows = buildStepPriceRows(null, 3);
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.price === null)).toBe(true);
  });

  it("returns no rows for a missing maxStar", () => {
    expect(buildStepPriceRows(STAFF_PRICES, undefined)).toEqual([]);
  });
});
