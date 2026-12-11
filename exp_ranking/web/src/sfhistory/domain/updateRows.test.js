// IMPL_PLAN_SH72 §6 criteria 1-3 (thinning).
import { describe, expect, it } from "vitest";
import { selectUpdatePoints } from "./updateRows.js";
import { buildExpectedSeries } from "./series.js";
import { REVAMP_AT } from "../starforceRevamp.js";

const HOUR = 3_600_000;
const iso = (ms) => new Date(ms).toISOString().replace(".000Z", "Z");
const prices = (base) => Array.from({ length: 22 }, (_, i) => base + i * 100);
const at = (isoDate, hours) => iso(Date.parse(isoDate) + hours * HOUR);

function run(count, start, price) {
  return Array.from({ length: count }, (_, i) => ({ date: at(start, i * 4), prices: price }));
}

describe("selectUpdatePoints", () => {
  const before = run(5, "2026-12-09T00:00:00Z", prices(1000));

  it("pre-revamp points are returned as the very same objects in the same order", () => {
    const out = selectUpdatePoints(before, 0, 22);
    expect(out).toHaveLength(5);
    out.forEach((p, i) => expect(p).toBe(before[i]));
  });

  it("84 points at P1 then 3 at P2 -> exactly 2 update rows (12-10, 12-24), adjacent", () => {
    const p1 = run(84, "2026-12-10T00:00:00Z", prices(2000));
    const p2 = run(3, "2026-12-24T00:00:00Z", prices(3000));
    const out = selectUpdatePoints([...before, ...p1, ...p2], 0, 22);
    expect(out).toHaveLength(7);
    expect(out.slice(5).map((p) => p.date)).toEqual(["2026-12-10T00:00:00Z", "2026-12-24T00:00:00Z"]);
    expect(out.slice(5).every((p) => p.updateRow === true && p.closed === true)).toBe(true);
    expect(out.slice(0, 5).some((p) => p.updateRow)).toBe(false);
  });

  it("a change only outside the selected range's stars adds no row", () => {
    const p1 = run(84, "2026-12-10T00:00:00Z", prices(2000));
    const changed = prices(2000);
    changed[20] = 999999; // star 20 is not needed for 0->18
    const p2 = run(3, "2026-12-24T00:00:00Z", changed);
    const out = selectUpdatePoints([...before, ...p1, ...p2], 0, 18);
    expect(out.slice(5)).toHaveLength(1);
    // ...but it does for 0->22
    expect(selectUpdatePoints([...before, ...p1, ...p2], 0, 22).slice(5)).toHaveLength(2);
  });

  it("an off-cycle price change still makes a row; nothing is added after the last update row", () => {
    const a = run(3, "2026-12-10T00:00:00Z", prices(2000));
    const b = run(2, "2026-12-11T12:00:00Z", prices(2500));
    const out = selectUpdatePoints([...a, ...b], 0, 22);
    expect(out.map((p) => p.date)).toEqual(["2026-12-10T00:00:00Z", "2026-12-11T12:00:00Z"]);
  });

  it("the in-progress point loses closed:false / asOf only when it is itself an update row", () => {
    const a = run(2, "2026-12-10T00:00:00Z", prices(2000));
    const open = { date: "2026-12-10T08:00:00Z", prices: prices(2000), provisional: true, closed: false, asOf: "2026-12-10T09:00:00Z" };
    expect(selectUpdatePoints([...a, open], 0, 22)).toHaveLength(1); // same price: dropped
    const changedOpen = { ...open, prices: prices(2100) };
    const out = selectUpdatePoints([...a, changedOpen], 0, 22);
    expect(out[1]).toMatchObject({ closed: true, updateRow: true });
    expect(out[1].asOf).toBeUndefined();
  });

  it("empty period -> empty; period with no post-revamp point -> no update row", () => {
    expect(selectUpdatePoints([], 0, 22)).toEqual([]);
    expect(selectUpdatePoints(before, 0, 22).some((p) => p.updateRow)).toBe(false);
  });

  it("pre-revamp expected values are identical before and after thinning", () => {
    const pts = [...before, ...run(10, "2026-12-10T00:00:00Z", prices(2000))];
    const full = buildExpectedSeries(pts, 0, 22, { revampAt: REVAMP_AT }).slice(0, 5);
    const thin = buildExpectedSeries(selectUpdatePoints(pts, 0, 22), 0, 22, { revampAt: REVAMP_AT }).slice(0, 5);
    expect(thin).toEqual(full);
  });
});

// IMPL_PLAN_SH73: a post-revamp point whose required prices are not all numbers
// is dropped, never an update row and never the comparison base.
describe("selectUpdatePoints with gaps (SH-73)", () => {
  const full = (base) => Array.from({ length: 25 }, (_, i) => base + i * 100);
  const gap = (base) => full(base).map((v, i) => (i <= 21 ? null : v));
  const pt = (d, h, p) => ({ date: at(d, h), prices: p });
  const D = "2026-12-10T00:00:00Z";

  it("1. production-shaped Staff: gap points then an in-progress equal-price point -> 1 row", () => {
    const pts = [pt(D, 0, full(2000)), pt(D, 4, full(2000)), pt(D, 8, full(2000)), pt(D, 12, full(2000)), pt(D, 16, full(2000)),
      pt(D, 20, gap(2000)), pt(D, 24, gap(2000)), pt(D, 28, full(2000))];
    for (const target of [22, 25]) {
      const out = selectUpdatePoints(pts, 0, target);
      expect(out.map((p) => p.date)).toEqual([D]);
    }
  });

  it("2. price changes after the gap -> 2 rows, 2nd is the first complete point after the gap", () => {
    const pts = [pt(D, 0, full(2000)), pt(D, 20, gap(2000)), pt(D, 24, gap(2000)), pt(D, 28, full(3000)), pt(D, 32, full(3000))];
    const out = selectUpdatePoints(pts, 0, 22);
    expect(out.map((p) => p.date)).toEqual([D, at(D, 28)]);
  });

  it("3. first post-revamp point incomplete -> first row is the first complete point", () => {
    const pts = [pt(D, 0, gap(2000)), pt(D, 4, gap(2000)), pt(D, 8, full(2000)), pt(D, 12, full(2000))];
    const out = selectUpdatePoints(pts, 0, 22);
    expect(out.map((p) => p.date)).toEqual([at(D, 8)]);
    expect(out[0]).toMatchObject({ updateRow: true, closed: true });
  });

  it("4. no complete post-revamp point -> 0 rows (pre-revamp points kept)", () => {
    const before = run(2, "2026-12-09T00:00:00Z", prices(1000));
    const pts = [pt(D, 0, gap(2000)), pt(D, 4, gap(2000))];
    expect(selectUpdatePoints(pts, 0, 22)).toEqual([]);
    const out = selectUpdatePoints([...before, ...pts], 0, 22);
    expect(out).toHaveLength(2);
    expect(out.some((p) => p.updateRow)).toBe(false);
  });
});
