import { REVAMP_AT } from "../starforceRevamp.js";

const origin = Date.parse(REVAMP_AT);
const cycle = 14 * 86400000;

// A scheduled reset counts even when prices stay flat. Keep unscheduled
// changes too. Never carry a quote into a cycle with no observations.
export function updateHistory(series, current, updatedAt) {
  const start = Date.parse(updatedAt);
  const live = Number.isFinite(current) && start >= origin;
  const rows = [];
  function add(time, value, official = false) {
    const period = Math.floor((time - origin) / cycle);
    const prev = rows.at(-1);
    if (!official && prev?.period === period && prev.value === value) return;
    const comparable = prev && period - prev.period <= 1 && prev.value > 0;
    rows.push({
      period, value,
      date: new Date(time).toISOString().slice(0, 10),
      change: comparable ? (value - prev.value) / prev.value : null,
    });
  }

  for (const point of series) {
    const time = Date.parse(point.date);
    if (!(time >= origin) || point.closed === false || point.provisional || !Number.isFinite(point.expected)) continue;
    if (live && time >= start) continue;
    add(time, point.expected);
  }
  if (live) add(start, current, true);
  return rows.reverse();
}

export function chronologicalPeriods(updates) {
  return updates.slice().reverse().map(({ date, value, change }) => ({
    start: date + "T00:00:00Z", value, change,
  }));
}

export function formatChange(change, language) {
  if (change == null) return "—";
  return new Intl.NumberFormat(language, {
    style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 2,
  }).format(change);
}
