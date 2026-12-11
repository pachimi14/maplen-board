// IMPL_PLAN_SH5 post-review fix (統括 P0, 2026-08-05): regression coverage
// for the "app went completely blank" defect. The defect was a *mounting/
// integration* bug (an async-derived piece of state reached a compute
// function before it was confirmed/well-formed), which `series.js`'s
// pure-function tests could not catch because they only ever called those
// functions with valid arguments directly. `buildScreenModel` is the
// extraction the review asked for: SfHistoryRoot.jsx calls this function
// instead of inlining the same gating logic, so these tests exercise the
// exact code path production uses -- without needing a DOM or
// @testing-library/react (explicitly not to be added, per the review).
import { describe, expect, it } from "vitest";
import { buildScreenModel, isRangeReady } from "./viewModel.js";
import { buildExpectedSeries, computeStats as computeStatsOf, currentPercentile as currentPercentileOf, defaultPresetForMaxStar } from "./series.js";
import { expectedStarforceCostRevamp } from "../starforceRevamp.js";
import reference from "../__fixtures__/premiumReference.json";

const READY_PRICES_POINTS = [{ date: "2026-01-01T00:00:00Z", prices: Array.from({ length: 22 }, (_, i) => 1000 + i * 10) }];
const READY_LATEST_PRICES = Array.from({ length: 22 }, (_, i) => 1000 + i * 10);

describe("isRangeReady", () => {
  it("rejects the initial null state (useState(null), before the equipment fetch resolves)", () => {
    expect(isRangeReady(null)).toBe(false);
    expect(isRangeReady(undefined)).toBe(false);
  });

  it("rejects a truthy but wrong-shaped object -- the exact defect: a `{ from, to }` preset object mistaken for a `{ startStar, targetStar }` range", () => {
    // This is not hypothetical: defaultPresetForMaxStar actually returned
    // this exact shape before the fix in series.js. A naive `if (!range)`
    // guard does NOT catch this (the object is truthy) -- isRangeReady
    // must, since it is the thing production code actually branches on.
    expect(isRangeReady({ from: 0, to: 17 })).toBe(false);
  });

  it("rejects a partially-filled range", () => {
    expect(isRangeReady({ startStar: 0, targetStar: undefined })).toBe(false);
    expect(isRangeReady({ startStar: undefined, targetStar: 17 })).toBe(false);
  });

  it("accepts a well-formed integer range", () => {
    expect(isRangeReady({ startStar: 0, targetStar: 17 })).toBe(true);
    expect(isRangeReady({ startStar: 19, targetStar: 21 })).toBe(true);
  });
});

describe("buildScreenModel: must never throw, regardless of how unconfirmed/malformed the async state is", () => {
  it("initial mount: range=null, pricesState/latestState idle (exactly SfHistoryRoot's useState initial values) -- does not throw, everything is empty/null", () => {
    expect(() =>
      buildScreenModel({
        range: null,
        period: "150D",
        pricesState: { status: "idle", points: [] },
        latestState: { status: "idle", prices: null },
      }),
    ).not.toThrow();

    const model = buildScreenModel({
      range: null,
      period: "150D",
      pricesState: { status: "idle", points: [] },
      latestState: { status: "idle", prices: null },
    });
    expect(model.fullSeries).toEqual([]);
    expect(model.periodSeries).toEqual([]);
    expect(model.currentExpected).toBeNull();
    expect(model.percentile).toBeNull();
    expect(model.stats).toEqual({ average: null, high: null, low: null, count: 0 });
  });

  it("REPRODUCES THE REPORTED CRASH: `latest` resolves to \"ready\" before `range` is well-formed (a `{ from, to }` object, the pre-fix defaultPresetForMaxStar shape) -- must not throw, and currentExpected must stay null rather than being computed from garbage", () => {
    const malformedRange = { from: 0, to: 22 }; // what defaultPresetForMaxStar used to return
    expect(() =>
      buildScreenModel({
        range: malformedRange,
        period: "150D",
        pricesState: { status: "idle", points: [] }, // prices not resolved yet
        latestState: { status: "ready", prices: READY_LATEST_PRICES }, // latest resolved first (the actual race)
      }),
    ).not.toThrow();

    const model = buildScreenModel({
      range: malformedRange,
      period: "150D",
      pricesState: { status: "idle", points: [] },
      latestState: { status: "ready", prices: READY_LATEST_PRICES },
    });
    expect(model.currentExpected).toBeNull();
  });

  it("prices resolves to \"ready\" before range is well-formed -- must not throw", () => {
    const malformedRange = { from: 0, to: 17 };
    expect(() =>
      buildScreenModel({
        range: malformedRange,
        period: "150D",
        pricesState: { status: "ready", points: READY_PRICES_POINTS },
        latestState: { status: "idle", prices: null },
      }),
    ).not.toThrow();
  });

  it("`latest` failing (upstream unavailable, design §6) leaves currentExpected null rather than throwing or falling back to history", () => {
    const range = { startStar: 19, targetStar: 21 };
    const model = buildScreenModel({
      range,
      period: "150D",
      pricesState: { status: "ready", points: READY_PRICES_POINTS },
      latestState: { status: "error", prices: null },
    });
    expect(model.currentExpected).toBeNull();
  });

  it("`prices` failing (load error) leaves fullSeries/periodSeries empty rather than throwing", () => {
    const range = { startStar: 19, targetStar: 21 };
    const model = buildScreenModel({
      range,
      period: "150D",
      pricesState: { status: "error", points: [] },
      latestState: { status: "ready", prices: READY_LATEST_PRICES },
    });
    expect(model.fullSeries).toEqual([]);
    expect(model.periodSeries).toEqual([]);
  });

  it("switching equipment mid-flight: an in-flight range from the previous item plus a fresh idle pricesState for the new item -- does not throw", () => {
    // Simulates the moment right after `selectedItemId` changes: the price
    // effect has just reset pricesState to idle/loading for the new item,
    // but `range` (from the previous item) may momentarily be invalid for
    // the new item's maxStar before the re-clamp effect runs.
    const staleRangeFromPreviousItem = { startStar: 19, targetStar: 21 }; // may exceed the new item's maxStar
    expect(() =>
      buildScreenModel({
        range: staleRangeFromPreviousItem,
        period: "150D",
        pricesState: { status: "loading", points: [] },
        latestState: { status: "loading", prices: null },
      }),
    ).not.toThrow();
  });

  it("everything ready and well-formed: computes real values (positive case, proves the guards don't over-suppress valid data)", () => {
    const range = { startStar: 0, targetStar: 17 };
    const model = buildScreenModel({
      range,
      period: "150D",
      pricesState: { status: "ready", points: READY_PRICES_POINTS },
      latestState: { status: "ready", prices: READY_LATEST_PRICES },
    });
    expect(model.fullSeries).toHaveLength(1);
    expect(model.fullSeries[0].expected).not.toBeNull();
    expect(model.currentExpected).not.toBeNull();
    expect(model.percentile).not.toBeNull();
    expect(model.stats.count).toBe(1);
  });

  it("the real defaultPresetForMaxStar output is directly usable as `range` (integration check between the two fixed pieces)", () => {
    const range = defaultPresetForMaxStar(22);
    expect(isRangeReady(range)).toBe(true);
    expect(() =>
      buildScreenModel({
        range,
        period: "150D",
        pricesState: { status: "ready", points: READY_PRICES_POINTS },
        latestState: { status: "ready", prices: READY_LATEST_PRICES },
      }),
    ).not.toThrow();
  });
});

// IMPL_PLAN_SH37 §3/§7(a)(e)(f)(h): `buildScreenModel` now also fills a
// band's leading null run before computing `fullSeries`, and exposes
// `filledBands` (scoped to the CURRENTLY selected span).
describe("buildScreenModel: IMPL_PLAN_SH37 leading-gap fill + filledBands", () => {
  it("(a) fills a leading gap so a span that previously had a null Expected at the earliest point now computes one", () => {
    const missingLeadingStar = [
      { date: "d0", prices: [null, ...Array.from({ length: 21 }, (_, i) => 1000 + i * 10)] },
      { date: "d1", prices: Array.from({ length: 22 }, (_, i) => 1000 + i * 10) },
    ];
    const range = { startStar: 0, targetStar: 17 };
    const before = buildExpectedSeries(missingLeadingStar, 0, 17);
    expect(before[0].expected).toBeNull(); // proves the span WOULD be null without SH-37's fill

    const model = buildScreenModel({
      range,
      period: "150D",
      pricesState: { status: "ready", points: missingLeadingStar },
      latestState: { status: "idle", prices: null },
    });
    expect(model.fullSeries[0].expected).not.toBeNull();
  });

  it("(e) ★byte-for-byte unchanged for a fully-populated item (every band has history from the start)", () => {
    const range = { startStar: 0, targetStar: 17 };
    const withoutFill = buildExpectedSeries(READY_PRICES_POINTS, 0, 17);
    const model = buildScreenModel({
      range,
      period: "150D",
      pricesState: { status: "ready", points: READY_PRICES_POINTS },
      latestState: { status: "idle", prices: null },
    });
    expect(model.fullSeries).toEqual(withoutFill);
    expect(model.filledBands).toEqual([]);
  });

  it("(h) filledBands is [] when nothing was filled for the currently selected span", () => {
    const range = { startStar: 0, targetStar: 17 };
    const model = buildScreenModel({
      range,
      period: "150D",
      pricesState: { status: "ready", points: READY_PRICES_POINTS },
      latestState: { status: "idle", prices: null },
    });
    expect(model.filledBands).toEqual([]);
  });

  it("(h) filledBands only reports bands the CURRENTLY selected span actually requires -- a gap outside the span is not reported", () => {
    // Star index 18 (☆19) has a leading gap; a 0->17 span (needs stars
    // 0..16 only) never touches it, so it must not appear here even
    // though the SAME points array has an unrelated leading gap at ☆19.
    const points = [
      { date: "d0", prices: flatPricesWithGapAt(18) },
      { date: "d1", prices: flatPrices() },
    ];
    const modelNarrow = buildScreenModel({
      range: { startStar: 0, targetStar: 17 },
      period: "150D",
      pricesState: { status: "ready", points },
      latestState: { status: "idle", prices: null },
    });
    expect(modelNarrow.filledBands).toEqual([]);

    const modelWide = buildScreenModel({
      range: { startStar: 0, targetStar: 22 },
      period: "150D",
      pricesState: { status: "ready", points },
      latestState: { status: "idle", prices: null },
    });
    expect(modelWide.filledBands.map((b) => b.upgrade)).toEqual([18]);
  });

  it("(f) coexists with an already-filled band (simulating SH-36's server-side forming-price fill, which never leaves a null slot behind) -- SH-37's own fill is then simply a no-op for that band", () => {
    // Every slot already non-null (as SH-36's server-side fill would leave
    // a currently-forming band) -- SH-37 must not alter it, and must not
    // report it as filled.
    const points = [
      { date: "d0", prices: flatPrices() },
      { date: "d1", prices: flatPrices(1100) },
    ];
    const model = buildScreenModel({
      range: { startStar: 0, targetStar: 22 },
      period: "150D",
      pricesState: { status: "ready", points },
      latestState: { status: "idle", prices: null },
    });
    expect(model.filledBands).toEqual([]);
    expect(model.fullSeries).toEqual(buildExpectedSeries(points, 0, 22));
  });
});

function flatPrices(base = 1000) {
  return Array.from({ length: 22 }, (_, i) => base + i * 100);
}

function flatPricesWithGapAt(index) {
  const prices = flatPrices();
  prices[index] = null;
  return prices;
}

describe("buildScreenModel revamp switch (IMPL_PLAN_SH62)", () => {
  const prices = Array.from({ length: 25 }, (_, i) => 100000 + i * 50000);
  const points = [
    { date: "2026-12-09T16:00:00Z", prices },
    { date: "2026-12-10T00:00:00Z", prices },
  ];
  it("series switches at 2026-12-10T00:00Z and the current value uses the revamp rules", () => {
    const model = buildScreenModel({
      range: { startStar: 0, targetStar: 22 },
      period: "150D",
      pricesState: { status: "ready", points },
      latestState: { status: "ready", prices },
    });
    const old = buildExpectedSeries(points, 0, 22);
    expect(model.fullSeries[0].expected).toBe(old[0].expected);
    expect(model.fullSeries[1].expected).toBe(
      expectedStarforceCostRevamp({ startStar: 0, targetStar: 22, sfPrices: prices }),
    );
    expect(model.currentExpected).toBe(model.fullSeries[1].expected);
  });
});

describe("buildScreenModel update rows and premium dots (IMPL_PLAN_SH72)", () => {
  const twilight = reference.equipment["1012757"].prices;
  const staff = reference.equipment["1382265"].prices;
  const HOUR = 3_600_000;
  const iso = (ms) => new Date(ms).toISOString().replace(".000Z", "Z");
  const run = (count, start, prices) =>
    Array.from({ length: count }, (_, i) => ({ date: iso(Date.parse(start) + i * 4 * HOUR), prices }));
  const scaled = (prices, factor) => prices.map((p) => (typeof p === "number" ? p * factor : p));
  const build = (points, { range = { startStar: 0, targetStar: 22 }, period = "30D", latest = twilight } = {}) =>
    buildScreenModel({
      range,
      period,
      pricesState: { status: "ready", points },
      latestState: { status: "ready", prices: latest },
    });
  const before = (prices) => run(6, "2026-12-09T00:00:00Z", prices);

  it("84 post-revamp points at one price -> one update row (12-10); pre-revamp rows identical to the 4h series", () => {
    const points = [...before(twilight), ...run(84, "2026-12-10T00:00:00Z", twilight)];
    const model = build(points);
    expect(model.chartSeries).toHaveLength(7);
    expect(model.chartSeries[6]).toMatchObject({ date: "2026-12-10T00:00:00Z", updateRow: true, closed: true });
    expect(model.chartSeries.slice(0, 6)).toEqual(model.periodSeries.slice(0, 6));
    expect(model.periodSeries).toHaveLength(90); // heatmap input keeps every 4h point
  });

  it("statistics come from the drawn rows: pre-revamp-only period is unchanged, a post-revamp period counts 1 per update", () => {
    const pre = build(before(twilight));
    expect(pre.stats.count).toBe(6);
    expect(pre.stats.average).toBe(computeStatsOf(pre.periodSeries).average);
    expect(pre.percentile).toBe(currentPercentileOf(pre.periodSeries, pre.currentExpected));
    const post = build([...before(twilight), ...run(84, "2026-12-10T00:00:00Z", twilight)]);
    expect(post.stats.count).toBe(7);
  });

  it("two updates (84 @ P1, 3 @ P2) -> 2 update rows, adjacent; last row is the 12-24 update (nothing after it)", () => {
    const model = build([...before(twilight), ...run(84, "2026-12-10T00:00:00Z", twilight), ...run(3, "2026-12-24T00:00:00Z", scaled(twilight, 1.2))]);
    const updates = model.chartSeries.filter((row) => row.updateRow);
    expect(updates.map((row) => row.date)).toEqual(["2026-12-10T00:00:00Z", "2026-12-24T00:00:00Z"]);
    expect(model.chartSeries.at(-1).date).toBe("2026-12-24T00:00:00Z");
  });

  it("update rows carry 5 tier values and dots (Twilight: +15% not drawn); non-update rows carry none", () => {
    const model = build([...before(twilight), ...run(3, "2026-12-10T00:00:00Z", twilight)]);
    const row = model.chartSeries.at(-1);
    expect(row.premiumValues).toHaveLength(5);
    expect([0, 1, 2, 3, 4].map((k) => row[`tier_${k}`] != null)).toEqual([true, true, false, true, true]);
    expect(model.premiumDotsVisible).toBe(true);
    expect(model.chartSeries[0].tier_0).toBeUndefined();
  });

  it("Staff (step 0): +0% not drawn; target <= 15 -> no dots at all", () => {
    const staffModel = build([...before(staff), ...run(2, "2026-12-10T00:00:00Z", staff)], { latest: staff });
    expect(staffModel.chartSeries.at(-1).tier_0).toBeNull();
    expect(staffModel.chartSeries.at(-1).tier_1).not.toBeNull();
    const low = build([...before(twilight), ...run(2, "2026-12-10T00:00:00Z", twilight)], { range: { startStar: 0, targetStar: 15 } });
    expect(low.premiumDotsVisible).toBe(false);
    expect(low.chartSeries.every((row) => [0, 1, 2, 3, 4].every((k) => row[`tier_${k}`] == null))).toBe(true);
  });

  it("a period with no post-revamp point has no update row; prices not ready -> empty", () => {
    expect(build(before(twilight)).chartSeries.some((row) => row.updateRow)).toBe(false);
    const idle = buildScreenModel({ range: { startStar: 0, targetStar: 22 }, period: "30D", pricesState: { status: "loading" }, latestState: null });
    expect(idle.chartSeries).toEqual([]);
    expect(idle.premiumDotsVisible).toBe(false);
  });
});
