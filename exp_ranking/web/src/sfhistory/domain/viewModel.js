// IMPL_PLAN_SH5 post-review fix (統括 P0, 2026-08-05): `SfHistoryRoot.jsx`
// crashed the whole app because a piece of async-derived state (`range`)
// reached `computeCurrentExpected`/`buildExpectedSeries` while it was
// still unconfirmed/malformed. `starforce.js`'s `validateStarRange` threw
// (correctly -- that file is not touched, per the review), and because
// the throw happened during render, React unmounted the whole tree.
//
// `buildScreenModel` is the single place that decides whether the confirmed
// async state (`range`, `pricesState`, `latestState`) is *actually* usable
// before calling into `expectedStarforceCostExact`/`requiredPriceStars`
// (via series.js). SfHistoryRoot.jsx calls this function -- it does not
// duplicate this gating logic inline -- so this file's tests are testing
// the exact code path production uses, without needing a DOM or
// @testing-library/react (design/plan: no new npm dependency).
import { buildExpectedSeries, computeCurrentExpected, computeStats, currentPercentile, sliceByPeriod } from "./series.js";
import { fillLeadingPriceGaps } from "./priceGapFill.js";
import { requiredPriceStars } from "../starforce.js";
import { REVAMP_AT } from "../starforceRevamp.js";
import { buildPremiumTiers, detectPremiumSteps, PREMIUM_MULTIPLIERS, UPPER_BAND_START } from "./premium.js";

const REVAMP_AT_MS = Date.parse(REVAMP_AT);
const stepLabel = (step) => `+${Math.round((PREMIUM_MULTIPLIERS[step] - 1) * 100)}%`;

/**
 * IMPL_PLAN_SH74 §2-2: the horizontal lines drawn over the SF chart.
 * `current` = today's expected cost (the current-value card's number);
 * `tiers` = the premium steps whose line is drawn (`buildPremiumTiers`'s
 * `drawn`, lowest first) -- empty when the steps cannot be determined or the
 * range does not use premium steps. `currentStepLabel` is set only when the
 * current price sits on one step for every band the range uses.
 * Returns `null` when there is no current value.
 */
function buildLevels(latestPrices, range, currentExpected) {
  if (currentExpected == null) return null;
  const tiers = buildPremiumTiers(latestPrices, range.startStar, range.targetStar);
  let currentStepLabel = null;
  if (tiers) {
    const steps = detectPremiumSteps(latestPrices);
    const needsUpper = range.targetStar > UPPER_BAND_START && steps.hasUpper;
    if (!needsUpper || steps.upper === steps.lower) currentStepLabel = stepLabel(steps.lower);
  }
  return {
    current: currentExpected,
    currentStepLabel,
    tiers: tiers ? tiers.values.map((value, step) => ({ label: stepLabel(step), value })).filter((_, step) => tiers.drawn[step]) : [],
  };
}

/**
 * `range` is only "ready" to feed into a starforce.js-backed function once
 * it is a real `{ startStar, targetStar }` pair of integers. `range` starts
 * as `null` (useState(null)) and is later set from async results -- this
 * must reject `null`, `undefined`, and any wrong-shaped object (e.g. a
 * `{ from, to }` preset object passed by mistake, which is truthy and would
 * otherwise slip past a naive `if (!range)` check) just as reliably as it
 * accepts a well-formed range.
 */
export function isRangeReady(range) {
  return Boolean(range) && Number.isInteger(range.startStar) && Number.isInteger(range.targetStar);
}

/**
 * Builds everything SfHistoryRoot needs to render, from the same
 * async-derived state shapes the component holds (`range`, `period`,
 * `pricesState`, `latestState`). Never calls `buildExpectedSeries` /
 * `computeCurrentExpected` unless the state they depend on is both
 * *present* (status === "ready") and *well-formed* (`isRangeReady`) --
 * this is what makes the initial render (before the equipment fetch
 * resolves), an equipment switch mid-flight, a `latest` failure, and a
 * malformed `range` all safe to render instead of throwing.
 */
export function buildScreenModel({ range, period, pricesState, latestState }) {
  const rangeReady = isRangeReady(range);
  const pricesReady = pricesState?.status === "ready";

  // IMPL_PLAN_SH37 §3: `pricesState.points` is run through
  // `fillLeadingPriceGaps` (domain/priceGapFill.js) BEFORE
  // `buildExpectedSeries` sees it -- a band's leading null run only, never
  // a mid-series gap (see that module's own header). Byte-for-byte no-op
  // whenever no band has a leading gap (plan §7(e)).
  const { points: filledPoints, filledBands: allFilledBands } = pricesReady
    ? fillLeadingPriceGaps(pricesState.points)
    : { points: [], filledBands: [] };

  const fullSeries = rangeReady && pricesReady
    ? buildExpectedSeries(filledPoints, range.startStar, range.targetStar, { revampAt: REVAMP_AT })
    : [];

  const periodSeries = sliceByPeriod(fullSeries, period);

  const currentExpected = rangeReady && latestState?.status === "ready"
    ? computeCurrentExpected(latestState.prices, range.startStar, range.targetStar, { revamp: true })
    : null;

  // IMPL_PLAN_SH37 §7(h): only the bands the CURRENTLY selected span
  // actually needs (`requiredPriceStars`, the exact set
  // `buildExpectedSeries`'s own missing-data gating uses) -- never every
  // band the item has ever had a leading gap in. This is what makes "no
  // filled interval in view -> no note" true per selected range, not just
  // per item (e.g. a 0->17 view never mentions a ☆19-only gap).
  const filledBands = rangeReady
    ? allFilledBands.filter((band) => requiredPriceStars(range.startStar, range.targetStar).includes(band.upgrade))
    : [];

  // IMPL_PLAN_SH74 §2-1: the chart line is the PRE-revamp rows only (old rules;
  // the price after the revamp changes once per update, so it is shown as
  // horizontal lines instead). The period is the last N days of those rows, and
  // the statistics, the average line and the "current position" come from the
  // same rows. `periodSeries` (every 4h point of the last N days) is kept for
  // the weekday heatmap.
  const chartSeries = sliceByPeriod(fullSeries.filter((row) => Date.parse(row.date) < REVAMP_AT_MS), period);
  const hasPreRevampHistory = chartSeries.some((row) => row.expected != null);
  const chartStats = computeStats(chartSeries);
  const chartPercentile = currentPercentile(chartSeries, currentExpected);
  const levels = rangeReady && latestState?.status === "ready" ? buildLevels(latestState.prices, range, currentExpected) : null;

  return { fullSeries, periodSeries, chartSeries, stats: chartStats, currentExpected, percentile: chartPercentile, filledBands, levels, hasPreRevampHistory };
}
