import { describe, expect, it } from "vitest";
import { buildSfProjection } from "./sfProjection.js";
import { currentExpectedFromPoints } from "./discoverySeries.js";
import { normalizeDiscoveryReferencePriceHistoryPayload } from "../integrations/discoverySource.js";
import { requiredPriceStars } from "../../starforce.js";

// SH-57: buildSfProjection with / without a reference series. ☆16 -> ☆17 needs
// the bands ☆11..☆17 (index 10..16); every one is a formed `C` here, each at a
// fixed multiple of the ☆16 price.
function point(date, price15) {
  const prices = Array(25).fill(null);
  const steps = Array(25).fill("-");
  for (let index = 10; index <= 16; index += 1) {
    prices[index] = price15 * (1 + 0.01 * (index - 15));
    steps[index] = "C";
  }
  return { date, prices, steps: steps.join("") };
}
const own = [point("2026-12-03T21:54:00Z", 883202.23828), point("2026-12-03T21:59:00Z", 881935.090162)];
const ref = [point("2026-12-03T21:00:00Z", 1189091.793977), point("2026-12-03T22:00:00Z", 1173886.01656)];
const base = {
  points: own,
  range: { startStar: 16, targetStar: 17 },
  measuredSeries: [],
  granularityMinutes: 15,
  formatRanges: () => "☆16",
  tooltipLabel: "x",
};

describe("buildSfProjection (SH-57)", () => {
  it("indices used by the range", () => {
    expect(requiredPriceStars(16, 17)).toEqual([10, 11, 12, 13, 14, 15, 16]);
  });
  it("no reference: stops at the first 00:00 UTC, table and note exactly as before", () => {
    const p = buildSfProjection(base);
    expect(p.series[p.series.length - 1].date).toBe("2026-12-04T00:00:00Z");
    expect(p.table.timeline).toBeUndefined();
    expect(p.table.reset.date).toBe("2026-12-04T00:00:00Z");
    expect(p.formed.reference).toBeUndefined();
    const sameWithEmpty = buildSfProjection({ ...base, referencePoints: [], referenceName: null });
    expect(sameWithEmpty).toEqual(p);
  });
  it("with a reference: the line runs to the second 00:00 UTC, jumps at the first, and the table has the three re-set rows", () => {
    const p = buildSfProjection({ ...base, referencePoints: ref, referenceName: "Will o' the Wisps" });
    const rows = p.extraSeries[0].series;
    expect(rows[rows.length - 1].date).toBe("2026-12-05T00:00:00Z");
    const atReset = rows.find((r) => r.date === "2026-12-04T00:00:00Z");
    const before = rows[rows.indexOf(atReset) - 1];
    expect(atReset.expected).toBeGreaterThan(before.expected); // the re-set raises it
    // after the re-set every band falls, so the cost falls until the second re-set
    const after = rows.slice(rows.indexOf(atReset));
    expect(after.every((r, i) => i === 0 || r.expected < after[i - 1].expected)).toBe(true);
    const keys = p.table.timeline.map((r) => r.key);
    expect(keys).toEqual(["after-1", "before-reset", "after-reset", "after-3", "after-6", "before-reset-2"]);
    const dates = p.table.timeline.map((r) => Date.parse(r.date));
    expect([...dates].sort((a, b) => a - b)).toEqual(dates);
    expect(p.formed.reference).toBe("Will o' the Wisps");
    expect(p.formed.resetDate).toBe("2026-12-04T00:00:00Z");
    expect(p.series.length).toBe(rows.length - 1);
  });
  it("a reference that does not line up (31 minutes) -> the old output", () => {
    const stale = [ref[0], { ...ref[1], date: "2026-12-03T21:28:00Z" }];
    expect(buildSfProjection({ ...base, referencePoints: stale, referenceName: "Will o' the Wisps" })).toEqual(buildSfProjection(base));
  });
});

describe("normalizeDiscoveryReferencePriceHistoryPayload (SH-57)", () => {
  it("reference null -> ok with no points; wrong itemId -> invalidFormat", () => {
    const ok = normalizeDiscoveryReferencePriceHistoryPayload({ itemId: 5, reference: null, granularityMinutes: 15, points: [] }, 5);
    expect(ok).toMatchObject({ ok: true, reference: null, points: [] });
    expect(normalizeDiscoveryReferencePriceHistoryPayload({ itemId: 6, reference: null, points: [] }, 5).ok).toBe(false);
    const full = normalizeDiscoveryReferencePriceHistoryPayload(
      { itemId: 5, reference: { itemId: 9, itemName: "W" }, granularityMinutes: 15, points: [{ date: "2026-12-04T00:00:00Z", prices: [1, null], steps: "C-" }] },
      5,
    );
    expect(full.reference).toEqual({ itemId: 9, itemName: "W" });
    expect(full.points[0].prices).toEqual([1, null]);
  });
});

// IMPL_PLAN_SH58 criterion 5: the line starts from the same number as the headline.
describe("buildSfProjection assumption (SH-58)", () => {
  it("the line's first point equals the headline current expected (rel err <= 1e-12)", () => {
    const p = buildSfProjection(base);
    const headline = currentExpectedFromPoints(own, 16, 17);
    const first = p.extraSeries[0].series[0].expected;
    expect(Math.abs(first - headline) / headline).toBeLessThanOrEqual(1e-12);
  });
});
