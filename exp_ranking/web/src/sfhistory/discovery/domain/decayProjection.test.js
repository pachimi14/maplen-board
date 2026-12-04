import { describe, expect, it } from "vitest";
import { computeCurrentExpected } from "../../domain/series.js";
import { expectedStarforceCostExact, requiredPriceStars } from "../../starforce.js";
import {
  DECAY_PER_MINUTE,
  PRICE_FLOOR,
  FORMED_DROP_PER_HOUR,
  buildFutureBlanks,
  buildProjectedPoints,
  buildProjectionRows,
  classifyProjection,
  formedDayBase,
  formedDropPerHour,
  nextDayStarts,
  priceAt2300,
  isProjectable,
  minutesToFloor,
  nextUtcMidnight,
  projectPricesAt,
  projectedValue,
  starRangesFromIndices,
  projectionTable,
} from "./decayProjection.js";

describe("projectedValue / minutesToFloor (acceptance 1, 2)", () => {
  it("halves in ~69 min, x0.5472 in 60 min, clamps at the floor", () => {
    expect(DECAY_PER_MINUTE).toBe(0.99);
    expect(Math.abs(projectedValue(1000, 69) - 500)).toBeLessThanOrEqual(1);
    expect(Math.abs(projectedValue(1000, 60) - 547.2)).toBeLessThanOrEqual(0.5);
    expect(projectedValue(1000, 2100)).toBe(PRICE_FLOOR); // plan said 1440: 1000*0.99^1440 = 5.2e-4, not the floor
  });
  it("null / non-positive input -> null", () => {
    expect(projectedValue(null, 10)).toBeNull();
    expect(projectedValue(0, 10)).toBeNull();
    expect(projectedValue(-5, 10)).toBeNull();
  });
  it("Black Cube 138,650 reaches the floor at ~42.5h (LULU-193)", () => {
    const minutes = minutesToFloor(138650);
    expect(Math.abs(minutes / 60 - 42.5)).toBeLessThanOrEqual(0.05);
    expect(projectedValue(138650, 60)).toBeCloseTo(75863, 0);
    expect(projectedValue(138650, 360)).toBeCloseTo(3720.4, 1);
    expect(projectedValue(138650, 1440)).toBeCloseTo(0.0719, 3);
    expect(minutesToFloor(PRICE_FLOOR)).toBe(0);
    expect(minutesToFloor(null)).toBeNull();
  });
});

describe("buildProjectionRows / buildFutureBlanks (acceptance 3)", () => {
  const last = "2026-12-04T10:07:00Z";
  const rows = buildProjectionRows(last, 1000, { stepMinutes: 15, horizonMinutes: 360 });
  it("starts at the measured point, has horizon/step + 1 rows, all open", () => {
    expect(rows[0]).toEqual({ date: last, expected: 1000, closed: false });
    expect(rows).toHaveLength(360 / 15 + 1);
    expect(rows.every((row) => row.closed === false)).toBe(true);
  });
  it("dates advance by exactly stepMinutes (not snapped to 5-min boundaries)", () => {
    expect(rows[1].date).toBe("2026-12-04T10:22:00Z");
    for (let i = 1; i < rows.length; i += 1) {
      expect(Date.parse(rows[i].date) - Date.parse(rows[i - 1].date)).toBe(15 * 60000);
      expect(rows[i].date).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    }
    expect(rows[4].expected).toBeCloseTo(1000 * 0.99 ** 60, 9);
  });
  it("future blanks drop the first row and are null / closed", () => {
    const blanks = buildFutureBlanks(rows);
    expect(blanks).toHaveLength(rows.length - 1);
    expect(blanks[0]).toEqual({ date: rows[1].date, expected: null, closed: true });
  });
  it("bad input -> []", () => {
    expect(buildProjectionRows(last, null, { stepMinutes: 15, horizonMinutes: 60 })).toEqual([]);
    expect(buildProjectionRows("nope", 5, { stepMinutes: 15, horizonMinutes: 60 })).toEqual([]);
    expect(buildProjectionRows(last, 5, { stepMinutes: 0, horizonMinutes: 60 })).toEqual([]);
  });
});

describe("projectionTable", () => {
  it("gives +1/3/6/12/24h values and an absolute floor time", () => {
    const table = projectionTable("2026-12-04T00:00:00Z", 138650, [1, 3, 6, 12, 24]);
    expect(table.rows.map((row) => row.hours)).toEqual([1, 3, 6, 12, 24]);
    expect(table.rows[0].date).toBe("2026-12-04T01:00:00Z");
    expect(table.rows[0].value).toBeCloseTo(75863, 0);
    expect(table.floorAt.minutes).toBeGreaterThan(2550);
    expect(Date.parse(table.floorAt.date) - Date.parse("2026-12-04T00:00:00Z")).toBe(Math.ceil(table.floorAt.minutes) * 60000);
  });
  it("null current -> null values and no floor time", () => {
    const table = projectionTable("2026-12-04T00:00:00Z", null, [1]);
    expect(table.rows[0].value).toBeNull();
    expect(table.floorAt).toBeNull();
  });
});

describe("isProjectable (acceptance 5)", () => {
  it("only when every needed index is D", () => {
    expect(isProjectable("DDDDD", [0, 2, 4])).toBe(true);
    expect(isProjectable("DDCDD", [0, 2, 4])).toBe(false);
    expect(isProjectable("DDCDD", [0, 1])).toBe(true);
    expect(isProjectable(null, [0])).toBe(false);
    expect(isProjectable("DDD", [0, 3])).toBe(false);
    expect(isProjectable("DD-", [2])).toBe(false);
    expect(isProjectable("DDD", [])).toBe(false);
  });
});

describe("linearity of expectedStarforceCostExact in the prices (acceptance 4, D3's premise)", () => {
  const prices = Array.from({ length: 25 }, (_, band) => (band + 1) * 1234567.891);
  const k = 0.99 ** 60;
  const scaled = prices.map((price) => price * k);
  for (const [startStar, targetStar] of [[0, 17], [0, 22], [10, 22], [15, 21], [20, 25]]) {
    it(`E(k * prices) = k * E(prices) for ${startStar}->${targetStar} (rel err <= 1e-12)`, () => {
      const base = expectedStarforceCostExact({ startStar, targetStar, sfPrices: prices });
      const shrunk = expectedStarforceCostExact({ startStar, targetStar, sfPrices: scaled });
      expect(Math.abs(shrunk / base - k) / k).toBeLessThanOrEqual(1e-12);
    });
  }
});

// ---------------------------------------------------------------------------
// IMPL_PLAN_SH54
const OPEN = 1200000;
// SH-57: the formedDayBase / classifyProjection fixtures sit on index 15 (☆16, rate 0.0125/h);
// below ☆15 the per-star rate of formedDropPerHour applies. Expected numbers are unchanged.
const STAR_INDEX = 15;
const pricesAt = (price) => [...Array(STAR_INDEX).fill(null), price];
const stepsAt = (step) => "-".repeat(STAR_INDEX) + step;
const MIN = 60000;
// "base column": 2026-12-03 00:14 .. 12:14 every 15 min (49 points) on the rule.
function baseColumn({ index = STAR_INDEX, steps = "C", mutate } = {}) {
  const start = Date.parse("2026-12-03T00:00:00Z");
  return Array.from({ length: 49 }, (_, k) => {
    const ms = start + (14 + 15 * k) * MIN;
    const h = (ms - start) / 3600000;
    let price = OPEN * (1 - 0.0125 * h);
    if (mutate) price = mutate(price, k);
    const prices = Array(index + 1).fill(null);
    prices[index] = price;
    return { date: new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z"), prices, steps: "-".repeat(index) + steps };
  });
}

describe("constants (SH-54 D1)", () => {
  it("are the LULU-195 values", () => {
    expect(FORMED_DROP_PER_HOUR).toBe(0.0125);
  });
});

describe("nextUtcMidnight (acceptance 3)", () => {
  it("is the next 00:00:00Z", () => {
    expect(nextUtcMidnight("2026-12-03T12:14:00Z")).toBe("2026-12-04T00:00:00Z");
    expect(nextUtcMidnight("2026-12-03T23:59:00Z")).toBe("2026-12-04T00:00:00Z");
    expect(nextUtcMidnight("2026-12-04T00:00:00Z")).toBe("2026-12-05T00:00:00Z");
    expect(nextUtcMidnight("nope")).toBeNull();
  });
});

describe("projectPricesAt (acceptance 4)", () => {
  const last = { date: "2026-12-03T12:14:00Z", prices: [1016500, 20000], steps: "CD" };
  const bases = { 0: 15000 };
  it("C falls linearly from the measured value; D decays x0.99/min", () => {
    for (const [minutes, expected] of [[60, 1001500], [180, 971500], [360, 926500], [706, 840000]]) {
      expect(Math.abs(projectPricesAt(last, bases, minutes)[0] - expected)).toBeLessThanOrEqual(0.01);
    }
    expect(Math.abs(projectPricesAt(last, bases, 60)[1] - 10943.13)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(projectPricesAt(last, bases, 360)[1] - 536.66)).toBeLessThanOrEqual(0.01);
  });
  it("C without a base / '-' / null pass through unchanged", () => {
    const passed = projectPricesAt({ prices: [5, 6, null], steps: "C-D" }, {}, 60);
    expect(passed).toEqual([5, 6, null]);
  });
});

describe("buildProjectedPoints (acceptance 5)", () => {
  const col = baseColumn();
  const last = col[col.length - 1];
  const until = "2026-12-04T00:00:00Z";
  const points = buildProjectedPoints(last, { [STAR_INDEX]: 15000 }, { stepMinutes: 15, untilIso: until });
  it("ends exactly at untilIso, never past it, all open, starts at the latest point", () => {
    expect(points[points.length - 1].date).toBe(until);
    expect(points.filter((p) => Date.parse(p.date) > Date.parse(until))).toHaveLength(0);
    expect(points.every((p) => p.closed === false)).toBe(true);
    expect(points[0].prices).toEqual(last.prices);
    expect(points[0].date).toBe(last.date);
    expect(Math.abs(points[points.length - 1].prices[STAR_INDEX] - 840000)).toBeLessThanOrEqual(1);
  });
  it("without untilIso uses the horizon (SH-53 compatible 24 steps)", () => {
    const rows = buildProjectedPoints({ date: "2026-12-04T10:07:00Z", prices: [100], steps: "D" }, {}, { stepMinutes: 15, horizonMinutes: 360 });
    expect(rows).toHaveLength(25);
    expect(rows[24].date).toBe("2026-12-04T16:07:00Z");
  });
});

describe("classifyProjection (SH-55)", () => {
  it("forming / formed / missing", () => {
    const d = [{ date: "2026-12-03T12:14:00Z", prices: [10, 20], steps: "DD" }];
    expect(classifyProjection(d, [0, 1]).mode).toBe("forming");
    const formed = classifyProjection(baseColumn(), [STAR_INDEX]);
    expect(formed.mode).toBe("formed");
    expect(formed.formed).toEqual([STAR_INDEX]);
    expect(Math.abs(formed.bases[STAR_INDEX] - 15000)).toBeLessThanOrEqual(0.01);
    const dash = [{ date: "2026-12-03T12:14:00Z", prices: [10, null], steps: "D-" }];
    expect(classifyProjection(dash, [0, 1]).mode).toBe("missing");
    expect(classifyProjection(dash, [0, 5]).mode).toBe("missing");
    expect(classifyProjection([], [0]).mode).toBe("missing");
  });
  it("no verification any more: an enhanced day is still formed (plan series B, C, D and a single point)", () => {
    for (const series of [SERIES_B, SERIES_C, SERIES_D, SERIES_A.slice(0, 1)]) {
      expect(classifyProjection(series, [STAR_INDEX]).mode).toBe("formed");
    }
  });
  it("a C that cannot get a base (bad price) is missing", () => {
    expect(classifyProjection([{ date: "2026-12-04T00:14:00Z", prices: [-5], steps: "C" }], [0]).mode).toBe("missing");
  });
});

describe("linear decomposition and SH-53 agreement (acceptance 7, 8)", () => {
  const stepsMixed = "D".repeat(15) + "CC" + "D".repeat(8);
  const prices = Array.from({ length: 25 }, (_, i) => 150000 + i * 91234.5);
  const opens = { 15: 15000, 16: 21000 }; // NESO/hour base paces
  const last = { date: "2026-12-03T05:00:00Z", prices, steps: stepsMixed };
  for (const [startStar, targetStar] of [[0, 22], [0, 17], [19, 25]]) {
    for (const minutes of [60, 180, 360]) {
      it(`C + D split matches for ${startStar}->${targetStar} at ${minutes} min (<1e-9)`, () => {
        const whole = computeCurrentExpected(projectPricesAt(last, opens, minutes), startStar, targetStar);
        const atT = projectPricesAt(last, opens, minutes);
        const onlyC = atT.map((p, i) => (stepsMixed[i] === "C" ? p : 0));
        const onlyD = prices.map((p, i) => (stepsMixed[i] === "D" ? p : 0));
        const split =
          computeCurrentExpected(onlyC, startStar, targetStar) + computeCurrentExpected(onlyD, startStar, targetStar) * DECAY_PER_MINUTE ** minutes;
        expect(Math.abs(whole - split) / whole).toBeLessThan(1e-9);
      });
    }
  }
  const allD = { date: "2026-12-03T05:00:00Z", prices, steps: "D".repeat(25) };
  for (const [startStar, targetStar] of [[0, 15], [0, 10], [5, 12], [10, 16]]) {
    for (const minutes of [60, 180, 360]) {
      it(`per-price projection equals projectedValue(current) for all-D ${startStar}->${targetStar} at ${minutes} min (<1e-9)`, () => {
        expect(requiredPriceStars(startStar, targetStar).length).toBeGreaterThan(0);
        const now = computeCurrentExpected(prices, startStar, targetStar);
        const perPrice = computeCurrentExpected(projectPricesAt(allD, {}, minutes), startStar, targetStar);
        expect(Math.abs(perPrice - projectedValue(now, minutes)) / perPrice).toBeLessThan(1e-9);
      });
    }
  }
});

describe("starRangesFromIndices (acceptance 9)", () => {
  it("merges contiguous indices into star ranges", () => {
    expect(starRangesFromIndices([15, 16])).toEqual([{ startStar: 16, endStar: 17 }]);
    expect(starRangesFromIndices([15, 17])).toEqual([
      { startStar: 16, endStar: 16 },
      { startStar: 18, endStar: 18 },
    ]);
    expect(starRangesFromIndices([])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// SH-55: formedDayBase. Hand-written series (values from the plan, not the formula).
function dayAt(list, steps = "C") {
  return list.map(([hhmm, price]) => ({ date: `2026-12-04T${hhmm}:00Z`, prices: pricesAt(price), steps: stepsAt(steps) }));
}
const SERIES_A = dayAt([["00:14", 1196500], ["00:29", 1192750], ["00:44", 1189000], ["12:14", 1016500]]);
const SERIES_B = dayAt([
  ["00:14", 1196500], ["00:29", 1192750], ["00:44", 1189000], ["00:59", 1185250], ["01:14", 1181500],
  ["01:29", 1360000], ["01:44", 1356250], ["01:59", 1352500],
]);
const SERIES_C = [...SERIES_B.slice(0, 5), ...dayAt([["01:29", 1600000], ["01:44", 1591500], ["01:59", 1583000]])];
const SERIES_D = dayAt([["00:14", 1377511.25], ["00:29", 1373761.25], ["00:44", 1370011.25]]);

describe("formedDayBase (SH-55 acceptance 1-7)", () => {
  it("A: no enhancement -> 15,000/h, also from a single point", () => {
    expect(Math.abs(formedDayBase(SERIES_A, STAR_INDEX) - 15000)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(formedDayBase(SERIES_A.slice(0, 1), STAR_INDEX) - 15000)).toBeLessThanOrEqual(0.01);
  });
  it("B: after an enhancement (rise ignored) -> 15,000/h", () => {
    expect(Math.abs(formedDayBase(SERIES_B, STAR_INDEX) - 15000)).toBeLessThanOrEqual(0.01);
  });
  it("C: a faster stretch after the enhancement does not drag the base", () => {
    expect(Math.abs(formedDayBase(SERIES_C, STAR_INDEX) - 15000)).toBeLessThanOrEqual(0.01);
  });
  it("D: enhancement before the first record -> one point over-estimates (KNOWN accepted risk), two points fix it", () => {
    expect(Math.abs(formedDayBase(SERIES_D.slice(0, 1), STAR_INDEX) - 17269.26)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(formedDayBase(SERIES_D.slice(0, 2), STAR_INDEX) - 15000)).toBeLessThanOrEqual(0.01);
  });
  it("uses only the trailing C run (D -> C part-way through the day)", () => {
    const mixed = [
      { date: "2026-12-04T00:14:00Z", prices: pricesAt(5), steps: stepsAt("D") },
      { date: "2026-12-04T00:29:00Z", prices: pricesAt(9), steps: stepsAt("D") },
      ...dayAt([["00:44", 1189000], ["00:59", 1185250]]),
    ];
    expect(Math.abs(formedDayBase(mixed, STAR_INDEX) - 15000)).toBeLessThanOrEqual(0.01);
    expect(formedDayBase([...SERIES_A.slice(0, 2), { date: "2026-12-04T00:59:00Z", prices: pricesAt(7), steps: stepsAt("D") }], STAR_INDEX)).toBeNull();
  });
  it("rises / flat pairs are not counted as drops (first term only)", () => {
    const rising = dayAt([["00:14", 1196500], ["00:29", 1200000]]);
    expect(Math.abs(formedDayBase(rising, STAR_INDEX) - 15000)).toBeLessThanOrEqual(0.01);
    const flat = dayAt([["00:14", 1196500], ["00:29", 1196500]]);
    expect(Math.abs(formedDayBase(flat, STAR_INDEX) - 15000)).toBeLessThanOrEqual(0.01);
  });
  it("ignores the previous UTC day; bad input -> null", () => {
    const prev = [{ date: "2026-12-03T23:59:00Z", prices: pricesAt(1), steps: stepsAt("C") }];
    expect(Math.abs(formedDayBase([...prev, ...SERIES_A.slice(0, 1)], STAR_INDEX) - 15000)).toBeLessThanOrEqual(0.01);
    expect(formedDayBase([], STAR_INDEX)).toBeNull();
    expect(formedDayBase(SERIES_A, 3)).toBeNull();
  });
});

describe("projection from the plan series (SH-55 acceptance 1, 3, 4)", () => {
  const project = (series, minutes) => {
    const cls = classifyProjection(series, [STAR_INDEX]);
    return projectPricesAt(series[series.length - 1], cls.bases, minutes)[STAR_INDEX];
  };
  it("A at 12:14: +60 / +180 / +360 / +706 min", () => {
    const a = dayAt([["00:14", 1196500], ["12:14", 1016500]]);
    // base from min(first term 15,000; drop between the two points 15,000 ~ 180,000 / 12h)
    for (const [minutes, expected] of [[60, 1001500], [180, 971500], [360, 926500], [706, 840000]]) {
      expect(Math.abs(project(a, minutes) - expected)).toBeLessThanOrEqual(0.01);
    }
  });
  it("B at 01:59: +60 min and to 00:00 UTC (+1,321 min)", () => {
    expect(Math.abs(project(SERIES_B, 60) - 1337500)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(project(SERIES_B, 1321) - 1022250)).toBeLessThanOrEqual(0.01);
  });
  it("C at 01:59: +60 min and to 00:00 UTC", () => {
    expect(Math.abs(project(SERIES_C, 60) - 1568000)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(project(SERIES_C, 1321) - 1252750)).toBeLessThanOrEqual(0.01);
  });
});

// ---------------------------------------------------------------------------
// IMPL_PLAN_SH57. Hand-written real-data series from the plan (§3 accept 2, 3).
describe("formedDropPerHour (SH-57 R1, accept 1)", () => {
  it("per-star rates; ☆15+ is 0.0125", () => {
    const near = (a, b) => Math.abs(a - b) <= 1e-12;
    expect(near(formedDropPerHour(1), 0.15 / 24)).toBe(true);
    expect(near(formedDropPerHour(10), 0.22 / 24)).toBe(true);
    expect(near(formedDropPerHour(11), 0.24 / 24)).toBe(true);
    expect(near(formedDropPerHour(14), 0.28 / 24)).toBe(true);
    for (const star of [15, 16, 22, 25]) expect(near(formedDropPerHour(star), 0.0125)).toBe(true);
  });
  it("a low star's own rate reaches formedDayBase: ☆14 (index 13), one point at 12:00", () => {
    // Day open 1,000,000; ☆14 falls 28% of the open per day, so at 12:00 it is
    // 1,000,000 - 280,000 * 12/24 = 860,000 and the pace is 280,000 / 24 = 11,666.67 NESO/h.
    // (With the old 1.25%/h the same point would give 12,647 -- the test tells them apart.)
    const point = { date: "2026-12-04T12:00:00Z", prices: [...Array(13).fill(null), 860000], steps: "-".repeat(13) + "C" };
    expect(Math.abs(formedDayBase([point], 13) - 11666.67)).toBeLessThanOrEqual(0.01);
  });
});

function sfPoint(date, byIndex) {
  const prices = Array(25).fill(null);
  const steps = Array(25).fill("-");
  for (const [index, value] of Object.entries(byIndex)) {
    prices[index] = value;
    steps[index] = "C";
  }
  return { date, prices, steps: steps.join("") };
}
// accept 2: 12-03 -> 12-04, the reference (Wisp) above. ☆14..☆17 = index 13..16.
const REF_2 = [
  sfPoint("2026-12-03T21:00:00Z", { 13: 950220.642077, 14: 770134.751537, 15: 1189091.793977, 16: 1371561.122976 }),
  sfPoint("2026-12-03T22:00:00Z", { 13: 939362.750314, 14: 758501.296075, 15: 1173886.01656, 16: 1356355.345559 }),
];
const OWN_2 = [
  sfPoint("2026-12-03T21:54:00Z", { 15: 883202.23828, 16: 883202.23828 }),
  sfPoint("2026-12-03T21:59:00Z", { 15: 881935.090162, 16: 881935.090162 }),
];
// accept 3: 11-30 -> 12-01, our own item above.
const REF_3 = [
  sfPoint("2026-11-30T21:00:00Z", { 15: 1445700.114657, 16: 1608624.231926 }),
  sfPoint("2026-11-30T22:00:00Z", { 15: 1428100.287174, 16: 1591024.404443 }),
];
const OWN_3 = [
  sfPoint("2026-11-30T10:19:00Z", { 15: 1815746.552122, 16: 1756580.968934 }),
  sfPoint("2026-11-30T10:24:00Z", { 15: 1813769.230115, 16: 1754603.646926 }),
  sfPoint("2026-11-30T21:54:00Z", { 15: 1540898.793066, 16: 1481733.209877 }),
  sfPoint("2026-11-30T21:59:00Z", { 15: 1538921.471058, 16: 1479755.88787 }),
];
const near = (a, b, tol) => Math.abs(a - b) <= tol;

describe("nextDayStarts (SH-57 D5-D7, accept 2-6)", () => {
  it("accept 2: reference above -> start = the reference's 23:00 value (actual 1,158,680.2 / 1,341,149.6)", () => {
    const r = nextDayStarts({ points: OWN_2, formedIndices: [15, 16], referencePoints: REF_2 });
    expect(near(r.starts[15], 1158680.24, 0.01)).toBe(true);
    expect(near(r.starts[16], 1341149.57, 0.01)).toBe(true);
    expect(r.resetIso).toBe("2026-12-04T00:00:00Z");
    expect(r.resetMinutes).toBe(121);
  });
  it("accept 3: our own item above -> start = our own 23:00 value for ☆16, the reference's for ☆17", () => {
    const r = nextDayStarts({ points: OWN_3, formedIndices: [15, 16], referencePoints: REF_3 });
    expect(near(r.starts[15], 1514798, 5)).toBe(true); // actual 1,515,193.6
    expect(near(r.starts[16], 1573424.58, 0.01)).toBe(true);
  });
  it("accept 4 (R3): a reference ☆17 far below does not lower ☆17 under ☆16", () => {
    const ref = [
      sfPoint("2026-12-03T21:00:00Z", { 13: 950220.642077, 14: 770134.751537, 15: 1189091.793977, 16: 100000 }),
      sfPoint("2026-12-03T22:00:00Z", { 13: 939362.750314, 14: 758501.296075, 15: 1173886.01656, 16: 99000 }),
    ];
    const r = nextDayStarts({ points: OWN_2, formedIndices: [15, 16], referencePoints: ref });
    expect(near(r.starts[16], 1158680.24, 0.01)).toBe(true);
    expect(near(r.starts[15], 1158680.24, 0.01)).toBe(true);
  });
  it("accept 5 (R2): points after 23:00 (even tripled) do not change the starts", () => {
    const tripled = (point) => sfPoint("2026-12-03T23:30:00Z", Object.fromEntries(point.steps.split("").flatMap((c, i) => (c === "C" ? [[i, point.prices[i] * 3]] : []))));
    const r = nextDayStarts({
      points: [...OWN_2, tripled(OWN_2[1])],
      formedIndices: [15, 16],
      referencePoints: [...REF_2, tripled(REF_2[1])],
    });
    expect(near(r.starts[15], 1158680.24, 0.01)).toBe(true);
    expect(near(r.starts[16], 1341149.57, 0.01)).toBe(true);
  });
  it("accept 6: cannot extend -> null", () => {
    const args = { points: OWN_2, formedIndices: [15, 16] };
    expect(nextDayStarts({ ...args, referencePoints: [] })).toBeNull();
    expect(nextDayStarts({ ...args, referencePoints: undefined })).toBeNull();
    const prevDay = REF_2.map((p) => ({ ...p, date: p.date.replace("12-03", "12-02") }));
    expect(nextDayStarts({ ...args, referencePoints: prevDay })).toBeNull();
    const late = [REF_2[0], { ...REF_2[1], date: "2026-12-03T21:30:00Z" }]; // 29 min before ours: still fine
    expect(nextDayStarts({ ...args, referencePoints: late })).not.toBeNull();
    const gap31 = [REF_2[0], { ...REF_2[1], date: "2026-12-03T21:28:00Z" }]; // 31 min before 21:59
    expect(nextDayStarts({ ...args, referencePoints: gap31 })).toBeNull();
    const dash = REF_2.map((p) => sfPoint(p.date, { 13: p.prices[13], 14: p.prices[14], 16: p.prices[16] })); // ☆16 is "-"
    expect(nextDayStarts({ ...args, referencePoints: dash })).toBeNull();
  });
  it("priceAt2300: no point on or before 23:00 of that day -> null", () => {
    expect(priceAt2300([sfPoint("2026-12-04T23:30:00Z", { 15: 1000 })], 15)).toBeNull();
  });
});

describe("projectPricesAt / buildProjectedPoints with nextDay (SH-57 D8, accept 7)", () => {
  const last = { date: "2026-12-03T22:00:00Z", prices: [1000000, 5000], steps: "CD" };
  // ☆16-like rate: use index 15 for the 0.0125 rate
  const lastAt15 = { date: "2026-12-03T22:00:00Z", prices: [...Array(15).fill(null), 900000, 5000], steps: "-".repeat(15) + "CD" };
  const nextDay = { resetMinutes: 120, starts: { 15: 1000000 } };
  it("0 / 1 / 12 / 24 hours after the re-set; D unchanged", () => {
    for (const [hours, expected] of [[0, 1000000], [1, 987500], [12, 850000], [24, 700000]]) {
      expect(near(projectPricesAt(lastAt15, { 15: 15000 }, 120 + hours * 60, nextDay)[15], expected, 0.01)).toBe(true);
    }
    for (const minutes of [60, 120, 600, 1500]) {
      expect(projectPricesAt(lastAt15, { 15: 15000 }, minutes, nextDay)[16]).toBe(projectPricesAt(lastAt15, { 15: 15000 }, minutes)[16]);
    }
  });
  it("without nextDay, and before the re-set, the output is the old one", () => {
    expect(projectPricesAt(lastAt15, { 15: 15000 }, 60, nextDay)).toEqual(projectPricesAt(lastAt15, { 15: 15000 }, 60));
    expect(near(projectPricesAt(lastAt15, { 15: 15000 }, 600)[15], 900000 - 15000 * 10, 0.01)).toBe(true);
  });
  it("buildProjectedPoints carries the exact first 00:00 UTC point (off-grid too) and ends at the second", () => {
    const points = buildProjectedPoints(lastAt15, { 15: 15000 }, { stepMinutes: 25, untilIso: "2026-12-05T00:00:00Z", nextDay });
    const reset = points.find((p) => p.date === "2026-12-04T00:00:00Z");
    expect(reset).toBeDefined();
    expect(near(reset.prices[15], 1000000, 0.01)).toBe(true);
    expect(points[points.length - 1].date).toBe("2026-12-05T00:00:00Z");
    expect(near(points[points.length - 1].prices[15], 700000, 0.01)).toBe(true);
    const dates = points.map((p) => Date.parse(p.date));
    expect([...dates].sort((a, b) => a - b)).toEqual(dates);
    // on-grid: no duplicate
    const grid = buildProjectedPoints(lastAt15, { 15: 15000 }, { stepMinutes: 15, untilIso: "2026-12-05T00:00:00Z", nextDay });
    expect(grid.filter((p) => p.date === "2026-12-04T00:00:00Z")).toHaveLength(1);
    // without nextDay: identical to the old call
    expect(buildProjectedPoints(last, { 0: 15000 }, { stepMinutes: 15, untilIso: "2026-12-04T00:00:00Z" }).length).toBe(9);
  });
});
