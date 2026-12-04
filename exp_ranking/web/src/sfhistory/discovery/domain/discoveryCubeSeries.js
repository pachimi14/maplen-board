// IMPL_PLAN_SH52: thin adapters over `/sf-history/discovery/cube-price-history`'s
// `cubes[{ cubeItemId, cubeName }]` and `points[{ date, cubes[], steps }]`.
// NO price math lives here: the series itself is built by the existing
// `../../domain/cubeSeries.js#buildCubeSeries(points, cubeOrder, cubeType)`,
// fed `cubeOrderFromCubes(cubes)` and a cube itemId as the "cubeType".
// `cubes[]` is the single source of cube order (no separate cubeOrder field).
// Display names come from the server (`cubeName`), not a second table here.

const STEP_FORMING = "D";

/** Same condition as `./discoverySeries.js#shouldLoadPriceHistory`: the
 * cube-history request is made ONLY on `#/starforce/discovery/expected` with a
 * selected item -- never on the public `#/starforce/discovery`. */
export function shouldLoadCubePriceHistory(showExpected, selectedItemId) {
  return showExpected === true && selectedItemId != null;
}

/** `cubes[]` -> the `cubeOrder` argument of `buildCubeSeries` (cube itemIds). */
export function cubeOrderFromCubes(cubes) {
  return Array.isArray(cubes) ? cubes.map((cube) => cube.cubeItemId) : [];
}

/** The cube selected when the page opens: the first one, or `null`. */
export function defaultCubeSelection(cubes) {
  return Array.isArray(cubes) && cubes.length ? cubes[0].cubeItemId : null;
}

/** Names of the cubes whose latest point reads `D` (price still forming).
 * `steps` is index-aligned to `cubes`. Malformed input -> `[]`. */
export function formingCubeNamesFromSteps(latestPoint, cubes) {
  const steps = latestPoint?.steps;
  if (typeof steps !== "string" || !Array.isArray(cubes)) return [];
  return cubes.filter((_cube, index) => steps[index] === STEP_FORMING).map((cube) => cube.cubeName);
}
