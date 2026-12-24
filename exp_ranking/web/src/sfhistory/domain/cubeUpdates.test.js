import { expect, it } from "vitest";
import archive from "../data/cubeUpdates.json";
import { buildCubePostRevamp, cubeUpdateSeries, CUBE_GRADE_ORDER, CUBE_TYPE_ORDER } from "./cubeSeries.js";
import { updateHistory } from "./updateHistory.js";

it("keeps each grade and type independent, and never substitutes another equipment's price", () => {
  expect(cubeUpdateSeries(archive, 1012757, "RED", "LEGENDARY").slice(0, 2).map(p => p.expected))
    .toEqual([133170, 144750]);
  expect(cubeUpdateSeries(archive, 1012757, "RED", "RARE")[0].expected).toBe(46400);
  expect(cubeUpdateSeries(archive, 1012757, "BLACK", "EPIC")[0].expected).toBe(97900);
  expect(cubeUpdateSeries(archive, -1, "BLACK", "EPIC")).toEqual([]);
});

it("contains complete, positive price matrices in chronological order", () => {
  expect(archive.cubeOrder).toEqual(CUBE_TYPE_ORDER);
  expect(archive.updates.length).toBeGreaterThanOrEqual(2);
  let previous = 0;
  for (const update of archive.updates) {
    expect(Date.parse(update.date)).toBeGreaterThan(previous);
    previous = Date.parse(update.date);
    expect(Object.keys(update.prices).length).toBeGreaterThanOrEqual(38);
    for (const matrix of Object.values(update.prices)) {
      expect(matrix).toHaveLength(CUBE_GRADE_ORDER.length);
      for (const row of matrix) {
        expect(row).toHaveLength(CUBE_TYPE_ORDER.length);
        expect(row.every(p => Number.isFinite(p) && p > 0)).toBe(true);
      }
    }
  }
});

it("merges the current update exactly once and draws older prices first", () => {
  const series = cubeUpdateSeries(archive, 1012757, "RED", "LEGENDARY").slice(0, 2);
  const updates = updateHistory(series, 144750, series[1].date);
  expect(updates).toHaveLength(2);
  expect(updates[0].change).toBeCloseTo(0.08695652);
  const { columns } = buildCubePostRevamp(144750, 180, { updates });
  expect(columns.filter(c => c.first).map(c => c.value)).toEqual([133170, 144750]);
  expect(updates[0].value).toBe(144750);
});
