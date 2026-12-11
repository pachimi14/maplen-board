// IMPL_PLAN_SH63 §1: one row per upgrade step for the star force tab's
// "cost per star" table. `prices[s]` is the price of the step ☆s -> ☆(s+1)
// (the same array `/sf-history/latest` returns and the current-value card
// reads). Rows are always `maxStar` long: a missing / non-numeric entry
// becomes `price: null` (rendered `--`) rather than dropping the row, and
// entries beyond `maxStar` are never shown. No i18n, no formatting here.

/** @returns {{ step: number, star: number, price: number | null }[]} */
export function buildStepPriceRows(prices, maxStar) {
  const count = Number.isInteger(maxStar) && maxStar > 0 ? maxStar : 0;
  const list = Array.isArray(prices) ? prices : [];
  const rows = [];
  for (let step = 0; step < count; step += 1) {
    const value = list[step];
    rows.push({
      step,
      star: step + 1,
      price: typeof value === "number" && Number.isFinite(value) ? value : null,
    });
  }
  return rows;
}
