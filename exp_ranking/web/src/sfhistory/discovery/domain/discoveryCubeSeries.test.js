import { describe, expect, it } from "vitest";
import { buildCubeSeries } from "../../domain/cubeSeries.js";
import {
  cubeOrderFromCubes,
  defaultCubeSelection,
  formingCubeNamesFromSteps,
  shouldLoadCubePriceHistory,
} from "./discoveryCubeSeries.js";

const cubes = [
  { cubeItemId: 2711000, cubeName: "Occult Cube" },
  { cubeItemId: 5062009, cubeName: "Red Cube" },
  { cubeItemId: 5062503, cubeName: "White Cube" },
];

describe("shouldLoadCubePriceHistory", () => {
  it("is true only on the expected route with a selected item", () => {
    expect(shouldLoadCubePriceHistory(true, 1113306)).toBe(true);
    expect(shouldLoadCubePriceHistory(false, 1113306)).toBe(false);
    expect(shouldLoadCubePriceHistory(true, null)).toBe(false);
    expect(shouldLoadCubePriceHistory(undefined, 1113306)).toBe(false);
  });
});

describe("cubeOrderFromCubes / defaultCubeSelection", () => {
  it("maps cubes to their itemIds in order, tolerates bad input", () => {
    expect(cubeOrderFromCubes(cubes)).toEqual([2711000, 5062009, 5062503]);
    expect(cubeOrderFromCubes(null)).toEqual([]);
    expect(defaultCubeSelection(cubes)).toBe(2711000);
    expect(defaultCubeSelection([])).toBeNull();
    expect(defaultCubeSelection(undefined)).toBeNull();
  });
});

describe("formingCubeNamesFromSteps", () => {
  it("returns the names whose step char is D, index-aligned to cubes", () => {
    expect(formingCubeNamesFromSteps({ steps: "D-D" }, cubes)).toEqual(["Occult Cube", "White Cube"]);
    expect(formingCubeNamesFromSteps({ steps: "CCC" }, cubes)).toEqual([]);
    expect(formingCubeNamesFromSteps(null, cubes)).toEqual([]);
    expect(formingCubeNamesFromSteps({ steps: 3 }, cubes)).toEqual([]);
  });
});

describe("buildCubeSeries on the discovery shape (D1: used unchanged)", () => {
  const points = [
    { date: "a", cubes: [1e-6, 10, null], steps: "DC-" },
    { date: "b", cubes: [2, 20, 30], steps: "DCD" },
  ];
  it("selects a column by cube itemId and keeps the floor / null as-is", () => {
    const order = cubeOrderFromCubes(cubes);
    expect(buildCubeSeries(points, order, 2711000).map((p) => p.expected)).toEqual([1e-6, 2]);
    expect(buildCubeSeries(points, order, 5062503).map((p) => p.expected)).toEqual([null, 30]);
    expect(buildCubeSeries(points, order, 9999999).map((p) => p.expected)).toEqual([null, null]);
    expect(buildCubeSeries(points, order, 5062009)[0]).toMatchObject({ provisional: false, asOf: null, closed: true });
  });
});
