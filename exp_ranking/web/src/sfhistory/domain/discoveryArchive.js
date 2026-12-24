import { REVAMP_AT } from "../starforceRevamp.js";

const archives = {
  1113306: () => import("../data/discovery-1113306.json"),
  1032330: () => import("../data/discovery-1032330.json"),
};

export async function loadDiscovery(itemId) {
  const load = archives[itemId];
  if (!load) return null;
  try {
    return (await load()).default;
  } catch (error) {
    // A failed optional chunk must not hide current prices.
    console.warn("Discovery history unavailable", error);
    return null;
  }
}

// Merge SF only after filling ordinary prices. Never infer a missing observation.
export function mergeDiscovery(points, archive, cubeOrder = null) {
  if (!archive) return points;
  const byTime = new Map();
  const indices = cubeOrder?.map((type) => archive.cubeOrder.indexOf(type));
  const align = (values) => indices ? indices.map((i) => values[i] ?? null) : values;
  for (const row of indices ? archive.cube : archive.sf) {
    const time = Date.parse(row.date);
    if (!(time < Date.parse(REVAMP_AT))) continue;
    byTime.set(time, {
      date: row.date, asOf: row.asOf, closed: true, discovery: true,
      steps: align(row.steps), [indices ? "cubes" : "prices"]: align(row.values),
    });
  }
  for (const point of points) byTime.set(Date.parse(point.date), point);
  return [...byTime.entries()].sort(([a], [b]) => a - b).map(([, point]) => point);
}

export function discoveryInfo(point, indices) {
  if (!point.discovery) return {};
  return {
    discovery: true,
    observedAt: point.asOf,
    forming: indices.some((i) => point.steps[i] === "STEP_TYPE_DISCOVERY"),
  };
}

export function comparisonDays(series, requested) {
  if (!series.some((row) => row.discovery)) return requested;
  const start = Date.parse(series[0].date);
  const end = Date.parse(series.at(-1).date) + 4 * 3600000;
  return Math.min(requested, Math.ceil((end - start) / 86400000));
}
