import { expect, it } from "vitest";
import { updateHistory } from "./updateHistory.js";

const point = (date, expected) => ({ date: date + "T00:00:00Z", expected });
const first = point("2026-12-10", 100);
const second = point("2026-12-24", 100);

it("groups repeated quotes but preserves flat resets, including the live reset", () => {
  const rows = updateHistory([point("2026-12-09", 5), first, point("2026-12-15", 100), second], 100, "2027-01-07T00:00:00Z");
  expect(rows.map(r => [r.date, r.change])).toEqual([
    ["2027-01-07", 0], ["2026-12-24", 0], ["2026-12-10", null],
  ]);
});

it("uses the live price once and preserves mid-cycle adjustments", () => {
  const rows = updateHistory([first, point("2026-12-17", 120), second], 90, second.date);
  expect(rows.map(r => r.change)).toEqual([-0.25, 0.2, null]);
});

it("does not compare across missing cycles or use unconfirmed data", () => {
  const rows = updateHistory([first, { ...second, provisional: true }, point("2026-12-25", null),
    { ...second, closed: false }, point("2027-01-07", 75)]);
  expect(rows.map(r => r.change)).toEqual([null, null]);
});

it("handles missing history and zero denominators", () => {
  expect(updateHistory([], 100, null)).toEqual([]);
  expect(updateHistory([point("2026-12-10", 0)], 100, second.date)[0].change).toBeNull();
});
