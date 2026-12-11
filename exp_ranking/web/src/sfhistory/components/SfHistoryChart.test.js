import { describe, expect, it } from "vitest";
import { buildPostModel, buildPostRows, extraTooltipPoint, mergeExtraSeriesColumns, shouldShowRevampLegend } from "./SfHistoryChart.jsx";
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

// IMPL_PLAN_SH75 §2-4: the post-revamp part of the SF tab's chart. The Cube /
// new-equipment callers pass no `postRevamp` and get no extra rows.
describe("buildPostModel", () => {
  const pre = [100, 150, 200].map((expected, i) => ({ date: `d${i}`, expected }));
  const col = (key, value, first = false, periodIndex = 0, start = "2026-12-10T00:00:00Z") => ({ key, periodIndex, first, start, value });

  it("no postRevamp columns / no pre-revamp values -> null", () => {
    expect(buildPostModel({ columns: [] }, pre)).toBeNull();
    expect(buildPostModel(undefined, pre)).toBeNull();
    expect(buildPostModel({ columns: [col("post:0:0", 5, true)] }, [{ date: "x", expected: null }])).toBeNull();
  });

  it("inside the band: plotted as is, the axis covers it, the dots inside the axis stay", () => {
    const model = buildPostModel({ columns: [col("post:0:0", 230, true), col("post:0:1", 230)], tiers: [{ label: "+10%", value: 250 }, { label: "+30%", value: 900 }] }, pre);
    expect(model.rows.map((row) => row.postValue)).toEqual([230, 230]);
    expect(model.current).toEqual({ value: 230, placement: "in", plotted: 230 });
    expect(model.axis.max).toBeGreaterThanOrEqual(250);
    expect(model.tiers.map((tier) => tier.label)).toEqual(["+10%"]);
    expect(model.revampKey).toBe("post:0:0");
    expect(model.lastKey).toBe("post:0:1");
  });

  it("above the band: the line is pinned to the axis top, the axis is not widened, the raw value stays for the tooltip", () => {
    const model = buildPostModel({ columns: [col("post:0:0", 900, true), col("post:0:1", 900)], tiers: [{ label: "+10%", value: 990 }] }, pre);
    expect(model.current.placement).toBe("high");
    expect(model.rows.every((row) => row.postValue === model.axis.max && row.postRaw === 900)).toBe(true);
    expect(model.axis.max).toBeLessThanOrEqual(300);
    expect(model.tiers).toEqual([]);
  });

  it("below the band: pinned to the axis bottom", () => {
    const model = buildPostModel({ columns: [col("post:0:0", 5, true)], tiers: [] }, pre);
    expect(model.current.placement).toBe("low");
    expect(model.rows[0].postValue).toBe(model.axis.min);
  });

  it("2nd+ price periods are listed (axis label), the 1st is not", () => {
    const model = buildPostModel({ columns: [col("post:0:0", 220, true), col("post:1:0", 240, true, 1, "2026-12-24T00:00:00Z"), col("post:1:1", 240, false, 1, "2026-12-24T00:00:00Z")], tiers: [] }, pre);
    expect(model.periodStarts).toEqual([{ key: "post:1:0", start: "2026-12-24T00:00:00Z" }]);
    expect(model.current.value).toBe(240);
  });
});

// IMPL_PLAN_SH70: overlaid extra lines (Cube tab) widen the axis so they are not clipped;
// without them nothing changes.
describe("buildPostModel with overlaid extra lines", () => {
  const col = (key, value, first = false) => ({ key, periodIndex: 0, first, start: "2026-12-10T00:00:00Z", value });
  const pre = [100, 150, 200].map((expected, i) => ({ date: `d${i}`, expected }));

  it("an extra line above the main range pushes the axis up; the ratio basis stays the main high", () => {
    const withExtra = pre.map((row, i) => ({ ...row, [`confirmed_X`]: [400, 500, 600][i], bridge_X: null }));
    const plain = buildPostModel({ columns: [col("post:0:0", 230, true)], tiers: [] }, pre);
    const model = buildPostModel({ columns: [col("post:0:0", 230, true)], tiers: [] }, withExtra);
    expect(model.axis.max).toBeGreaterThanOrEqual(600);
    expect(plain.axis.max).toBeLessThan(600);
    expect(model.high).toBe(200);
    expect(model.low).toBe(100);
  });

  it("an extra line inside the main axis changes nothing (axis, pinning and ratio basis stay the main line's)", () => {
    const inside = pre.map((row) => ({ ...row, confirmed_X: 120, bridge_X: null }));
    const plain = buildPostModel({ columns: [col("post:0:0", 900, true)], tiers: [] }, pre);
    const model = buildPostModel({ columns: [col("post:0:0", 900, true)], tiers: [] }, inside);
    expect(model.axis).toEqual(plain.axis);
    expect(model.current).toEqual(plain.current);
  });

  it("an extra line above the axis extends it but a pinned current price keeps its placement", () => {
    const above = pre.map((row) => ({ ...row, confirmed_X: 400 }));
    const model = buildPostModel({ columns: [col("post:0:0", 900, true)], tiers: [] }, above);
    expect(model.current.placement).toBe("high");
    expect(model.axis.max).toBeGreaterThanOrEqual(400);
    expect(model.current.plotted).toBe(model.axis.max);
  });

  it("a pinned current price that fits the extended axis is drawn at its real height (Black 30D legendary + White overlay)", () => {
    // main range 86,970..185,642 (limit 234,978), current 244,490, White overlay max 218,757 -> axis 250K
    const rows = [86970, 150000, 185642].map((expected, i) => ({ date: `d${i}`, expected, confirmed_WHITE: [150000, 218757, 200000][i] }));
    const plain = buildPostModel({ columns: [col("post:0:0", 244490, true)], tiers: [] }, rows.map(({ confirmed_WHITE, ...r }) => r));
    expect(plain.current.placement).toBe("high");
    const model = buildPostModel({ columns: [col("post:0:0", 244490, true)], tiers: [] }, rows);
    expect(model.axis.max).toBeGreaterThanOrEqual(244490);
    expect(model.current.placement).toBe("in");
    expect(model.current.plotted).toBe(244490);
    expect(model.rows[0].postValue).toBe(244490);
  });

  it("a tier dot that fits the extended axis is kept, one that does not is dropped", () => {
    const rows = [100, 150, 200].map((expected, i) => ({ date: `d${i}`, expected, confirmed_X: [150, 400, 300][i] }));
    const model = buildPostModel({ columns: [col("post:0:0", 230, true)], tiers: [{ label: "+10%", value: 380 }, { label: "+30%", value: 9000 }] }, rows);
    expect(model.tiers.map((tier) => tier.label)).toEqual(["+10%"]);
  });

  it("an extended axis that still does not reach the current price keeps it pinned", () => {
    const rows = [100, 150, 200].map((expected, i) => ({ date: `d${i}`, expected, confirmed_X: [150, 400, 300][i] }));
    const model = buildPostModel({ columns: [col("post:0:0", 9000, true)], tiers: [] }, rows);
    expect(model.current.placement).toBe("high");
    expect(model.current.plotted).toBe(model.axis.max);
  });

  it("rows without extra columns give exactly the same model as before", () => {
    const a = buildPostModel({ columns: [col("post:0:0", 900, true)], tiers: [] }, pre);
    expect(a.axis.max).toBeLessThanOrEqual(300);
    expect(a.current.placement).toBe("high");
  });
});

describe("buildPostRows", () => {
  it("one unique axis key per column; the period start is the row date", () => {
    const rows = buildPostRows([{ key: "post:0:0", periodIndex: 0, first: true, start: "S", value: 7 }, { key: "post:0:1", periodIndex: 0, first: false, start: "S", value: 7 }]);
    expect(rows.map((row) => row.displayDate)).toEqual(["post:0:0", "post:0:1"]);
    expect(rows.every((row) => row.date === "S" && row.postValue === 7 && row.postStart === "S")).toBe(true);
  });
});
