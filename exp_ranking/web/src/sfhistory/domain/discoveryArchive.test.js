import { expect, it } from "vitest";
import { loadDiscovery, mergeDiscovery, comparisonDays } from "./discoveryArchive.js";
import { buildScreenModel } from "./viewModel.js";
import { buildCubeSeries } from "./cubeSeries.js";
import { REVAMP_AT } from "../starforceRevamp.js";

const ordinary = { date: REVAMP_AT, prices: Array(22).fill(10000), closed: true };
const model = (archive, period, targetStar) => buildScreenModel({
  range: { startStar: 0, targetStar }, period,
  pricesState: { status: "ready", points: [ordinary], archive },
  latestState: { status: "ready", prices: Array(22).fill(12000), latestUpdatedAt: "2026-12-24T00:00:00Z" },
});

it.each([1113306, 1032330])("restores complete pre-revamp snapshots for %i", async (id) => {
  const archive = await loadDiscovery(id);
  for (const [type, count] of [["sf", 22], ["cube", 4]]) {
    expect(archive[type]).toHaveLength(58);
    for (const [i, row] of archive[type].entries()) {
      expect(Date.parse(row.date)).toBe(Date.parse(REVAMP_AT) - (58 - i) * 14400000);
      expect(row.values).toHaveLength(count);
      expect(row.values.every(Number.isFinite)).toBe(true);
      expect(row.steps).toHaveLength(count);
    }
    expect(archive[type].at(-1).asOf).toBe("2026-12-09T22:25:00Z");
  }
  for (const target of [17, 22]) {
    for (const days of [7, 30, 150]) {
      const result = model(archive, days + "D", target);
      expect(result.stats.count).toBe(days === 7 ? 42 : 58);
      expect(comparisonDays(result.chartSeries, days)).toBe(Math.min(10, days));
      expect(result.updates).toEqual(model(null, days + "D", target).updates);
      expect(result.chartSeries.at(-1).forming).toBe(true);
    }
  }
  const order = archive.cubeOrder.slice().reverse();
  const cubes = mergeDiscovery([], archive, order);
  for (const [i, type] of archive.cubeOrder.entries()) {
    const series = buildCubeSeries(cubes, order, type);
    expect(series.map((p) => p.expected)).toEqual(archive.cube.map((p) => p.values[i]));
    expect(series.map((p) => p.forming)).toEqual(archive.cube.map((p) => p.steps[i] === "STEP_TYPE_DISCOVERY"));
  }
});

it("preserves gaps, tiny values and ordinary points at matching instants", async () => {
  const archive = await loadDiscovery(1113306);
  const [first, next] = archive.sf;
  expect(mergeDiscovery([], archive)[0].prices[0]).toBe(1e-6);
  const gap = { ...first, values: Array(22).fill(null), asOf: null };
  const partial = { sf: [gap, next, { ...next, date: REVAMP_AT }] };
  const result = model(partial, "30D", 17);
  expect(result.chartSeries[0].expected).toBeNull();
  expect(result.chartSeries[1].expected).toBeGreaterThan(0);
  const winner = { ...ordinary, date: new Date(next.date).toISOString(), provisional: true };
  expect(mergeDiscovery([ordinary, winner], partial)).toEqual([
    expect.objectContaining({ date: first.date }), winner, ordinary,
  ]);
  expect(mergeDiscovery([], partial)).toHaveLength(2);
  const points = [ordinary];
  expect(mergeDiscovery(points, await loadDiscovery(1004811))).toBe(points);
});
