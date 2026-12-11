import { describe, expect, it } from "vitest";
import { buildLevelLines, extraTooltipPoint, mergeExtraSeriesColumns, shouldShowRevampLegend, withUpdateRowDisplay } from "./SfHistoryChart.jsx";
import { withChartColumns } from "../domain/chartColumns.js";

// IMPL_PLAN_SH44 §2-2/(j): unit coverage for the one new piece of logic
// this plan adds to the shared chart component -- everything else
// (`withChartColumns`/`withDeltas`/`filledBandRange`) is reused unmodified
// (already covered by `domain/chartColumns.test.js`/`domain/series.test.js`).
// This file can import a named export straight out of `SfHistoryChart.jsx`
// under the plain "node" vitest environment (no jsdom/testing-library)
// because importing a module never evaluates its JSX-returning function
// bodies -- `src/components/SiteHeader.test.js` already established this
// same pattern for `BoardHeader.jsx#resolveSiteNavHref`.
describe("mergeExtraSeriesColumns", () => {
  const mainRows = [
    { date: "2026-08-20T00:00:00Z", expected: 100, confirmed: 100, bridge: null },
    { date: "2026-08-20T04:00:00Z", expected: 110, confirmed: 110, bridge: null },
    { date: "2026-08-20T08:00:00Z", expected: null, confirmed: null, bridge: null },
  ];

  it("returns mainRows itself (not a copy) when extraRowsList is empty -- plan (j)", () => {
    expect(mergeExtraSeriesColumns(mainRows, [])).toBe(mainRows);
  });

  it("adds confirmed_<key>/bridge_<key> columns per extra series, matched by date", () => {
    const extraRowsList = [
      {
        key: "BLACK",
        rows: [
          { date: "2026-08-20T00:00:00Z", confirmed: 200, bridge: null },
          { date: "2026-08-20T04:00:00Z", confirmed: 210, bridge: null },
          { date: "2026-08-20T08:00:00Z", confirmed: null, bridge: null },
        ],
      },
      {
        key: "WHITE_ADDITIONAL",
        rows: [
          { date: "2026-08-20T00:00:00Z", confirmed: null, bridge: null },
          { date: "2026-08-20T04:00:00Z", confirmed: null, bridge: null },
          { date: "2026-08-20T08:00:00Z", confirmed: null, bridge: null },
        ],
      },
    ];
    const merged = mergeExtraSeriesColumns(mainRows, extraRowsList);
    expect(merged).toHaveLength(3);
    expect(merged[0]).toMatchObject({
      date: "2026-08-20T00:00:00Z",
      expected: 100,
      confirmed: 100,
      confirmed_BLACK: 200,
      bridge_BLACK: null,
      confirmed_WHITE_ADDITIONAL: null,
    });
    // K2 (plan (h)): a still-null cube slot (e.g. White Cube before its own
    // data start) stays null through the merge -- never 0, never filled.
    expect(merged[1].confirmed_WHITE_ADDITIONAL).toBeNull();
  });

  it("does not mutate mainRows' own row objects", () => {
    const extraRowsList = [{ key: "BLACK", rows: [{ date: "2026-08-20T00:00:00Z", confirmed: 200, bridge: null }] }];
    mergeExtraSeriesColumns(mainRows, extraRowsList);
    expect(mainRows[0]).not.toHaveProperty("confirmed_BLACK");
  });

  it("skips an extra row whose date has no match in mainRows (defensive only)", () => {
    const extraRowsList = [{ key: "BLACK", rows: [{ date: "1999-01-01T00:00:00Z", confirmed: 999, bridge: null }] }];
    const merged = mergeExtraSeriesColumns(mainRows, extraRowsList);
    expect(merged).toHaveLength(3);
    expect(merged.every((row) => !("confirmed_BLACK" in row) || row.confirmed_BLACK !== 999)).toBe(true);
  });

  it("preserves mainRows' own chronological order", () => {
    const merged = mergeExtraSeriesColumns(mainRows, [{ key: "BLACK", rows: [] }]);
    expect(merged.map((row) => row.date)).toEqual(mainRows.map((row) => row.date));
  });
});

// IMPL_PLAN_SH56: tooltip for a dashed "no-enhancement" extra series.
describe("tooltip columns for a series with tooltipLabel (SH-56)", () => {
  const main = [
    { date: "2026-12-04T00:00:00Z", expected: 500, confirmed: 500, bridge: null },
    { date: "2026-12-04T00:15:00Z", expected: null, confirmed: null, bridge: null },
  ];
  const extraRows = [
    { date: "2026-12-04T00:00:00Z", expected: 500, delta: null, confirmed: null, bridge: 500 },
    { date: "2026-12-04T00:15:00Z", expected: 1000, delta: -10, confirmed: null, bridge: 1000 },
  ];
  const tips = [{ key: "projection", label: "L", color: "#fbbf24" }];

  it("merge adds expected_/delta_ columns only for a series with tooltipLabel", () => {
    const withLabel = mergeExtraSeriesColumns(main, [{ key: "projection", rows: extraRows, tooltipLabel: "L" }]);
    expect(withLabel[1].expected_projection).toBe(1000);
    expect(withLabel[1].delta_projection).toBe(-10);
    const without = mergeExtraSeriesColumns(main, [{ key: "projection", rows: extraRows }]);
    expect("expected_projection" in without[1]).toBe(false);
    expect("delta_projection" in without[1]).toBe(false);
  });

  it("(1) main null + labelled series value 1000, delta -10 -> that point", () => {
    const rows = mergeExtraSeriesColumns(main, [{ key: "projection", rows: extraRows, tooltipLabel: "L" }]);
    expect(extraTooltipPoint(rows[1], tips)).toEqual({ label: "L", color: "#fbbf24", expected: 1000, delta: -10 });
  });
  it("(2) main non-null -> null (main wins)", () => {
    const rows = mergeExtraSeriesColumns(main, [{ key: "projection", rows: extraRows, tooltipLabel: "L" }]);
    expect(extraTooltipPoint(rows[0], tips)).toBeNull();
  });
  it("(3) no tooltipLabel -> no tips entry and null", () => {
    const rows = mergeExtraSeriesColumns(main, [{ key: "projection", rows: extraRows }]);
    expect(extraTooltipPoint(rows[1], [])).toBeNull();
  });
  it("(4) main and extra both null -> null", () => {
    const rows = mergeExtraSeriesColumns(main, [
      { key: "projection", rows: [extraRows[0], { ...extraRows[1], expected: null, delta: null }], tooltipLabel: "L" },
    ]);
    expect(extraTooltipPoint(rows[1], tips)).toBeNull();
  });
  it("(5) two labelled series with values -> the first in extraSeries order", () => {
    const rows = mergeExtraSeriesColumns(main, [
      { key: "a", rows: extraRows, tooltipLabel: "A" },
      { key: "b", rows: extraRows.map((r) => ({ ...r, expected: r.expected == null ? null : 7 })), tooltipLabel: "B" },
    ]);
    const point = extraTooltipPoint(rows[1], [
      { key: "a", label: "A", color: "red" },
      { key: "b", label: "B", color: "blue" },
    ]);
    expect(point.label).toBe("A");
    expect(point.expected).toBe(1000);
  });
});

describe("shouldShowRevampLegend", () => {
  const row = { date: "2026-12-10T00:00:00Z" };
  it("shows by default when a boundary row exists (SF tab unchanged)", () => {
    expect(shouldShowRevampLegend(row)).toBe(true);
  });
  it("is hidden when revampLegend is false (Cube tab)", () => {
    expect(shouldShowRevampLegend(row, false)).toBe(false);
  });
  it("is hidden when there is no boundary row", () => {
    expect(shouldShowRevampLegend(null)).toBe(false);
  });
});

// IMPL_PLAN_SH72 §2-1 / criterion 6: rows without `updateRow` (Cube tab, new
// equipment page) are untouched; an update row shows its own date.
describe("withUpdateRowDisplay", () => {
  it("returns the very same row objects when no row is an update row", () => {
    const rows = withChartColumns([
      { date: "2026-08-20T00:00:00Z", expected: 1, closed: true },
      { date: "2026-08-20T04:00:00Z", expected: 2, closed: true },
    ]);
    const out = withUpdateRowDisplay(rows);
    out.forEach((row, i) => expect(row).toBe(rows[i]));
  });

  it("an update row shows its own date, not the 4h bucket end; other rows keep theirs", () => {
    const rows = withChartColumns([
      { date: "2026-12-09T20:00:00Z", expected: 1, closed: true },
      { date: "2026-12-10T00:00:00Z", expected: 2, closed: true, updateRow: true },
    ]);
    const out = withUpdateRowDisplay(rows);
    expect(out[0]).toBe(rows[0]);
    expect(out[1].displayDate).toBe("2026-12-10T00:00:00Z");
    // the previous bucket's end is the same instant but a different string, so the category keys stay distinct
    expect(new Set(out.map((row) => row.displayDate)).size).toBe(2);
  });
});

// IMPL_PLAN_SH74 §2-2: horizontal lines are drawn only when the caller passes
// `levels`; every other caller gets no extra line.
describe("buildLevelLines", () => {
  it("no levels -> no lines (Cube tab, new equipment page)", () => {
    expect(buildLevelLines(undefined)).toEqual([]);
    expect(buildLevelLines(null)).toEqual([]);
  });

  it("tiers first in the given order, the current price last (drawn on top)", () => {
    const lines = buildLevelLines({ current: 5, currentStepLabel: "+0%", tiers: [{ label: "+10%", value: 6 }, { label: "+15%", value: 7 }] });
    expect(lines.map((line) => [line.kind, line.y, line.label])).toEqual([["tier", 6, "+10%"], ["tier", 7, "+15%"], ["current", 5, null]]);
    expect(new Set(lines.map((line) => line.key)).size).toBe(3);
  });

  it("no tiers (steps unknown) -> only the current line; non-finite values are skipped", () => {
    expect(buildLevelLines({ current: 5, tiers: [] }).map((line) => line.kind)).toEqual(["current"]);
    expect(buildLevelLines({ current: null, tiers: [{ label: "+10%", value: NaN }, { label: "+15%", value: 7 }] }).map((line) => line.y)).toEqual([7]);
  });
});
