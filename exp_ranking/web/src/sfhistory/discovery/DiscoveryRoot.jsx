import { useEffect, useMemo, useState } from "react";
import { SiteHeader } from "../../components/BoardHeader.jsx";
import { useTranslation } from "../../i18n/I18nContext.jsx";
import { useDashboardStore } from "../../taskManager/storage/useDashboardStore.js";
import { setDashboardThemeColor, setDashboardThemeDepth } from "../../taskManager/domain/dashboardModel.js";
import { discoverySource } from "./integrations/discoverySource.js";
import { formatCompactNeso, formatExactNeso, formatFormingBandRanges, formatTimestamp, formatTooltipDate } from "../domain/format.js";
import { buildExpectedSeries, computeCurrentExpected, defaultPresetForMaxStar, isValidStarRange } from "../domain/series.js";
import { currentExpectedFromPoints, formingRangesFromSteps, latestPoint, shouldLoadPriceHistory } from "./domain/discoverySeries.js";
import { cubeOrderFromCubes, defaultCubeSelection, formingCubeNamesFromSteps, shouldLoadCubePriceHistory } from "./domain/discoveryCubeSeries.js";
import { buildCubeSeries } from "../domain/cubeSeries.js";
import { requiredPriceStars } from "../starforce.js";
import {
  buildFutureBlanks,
  buildProjectedPoints,
  buildProjectionRows,
  classifyProjection,
  isProjectable,
  nextUtcMidnight,
  projectPricesAt,
  projectionTable,
  starRangesFromIndices,
} from "./domain/decayProjection.js";
import { isObservationStale } from "./domain/bands.js";
import { resolveCarriedSelection } from "../domain/selectionCarry.js";
import { getCarriedSelection, setCarriedSelection } from "../selectionStore.js";
import SfHistoryTabs from "../SfHistoryTabs.jsx";
import SfHistoryChart from "../components/SfHistoryChart.jsx";
import StarRangeSelector from "../components/StarRangeSelector.jsx";
import DiscoveryCubeTypeSelector from "./components/DiscoveryCubeTypeSelector.jsx";
import DiscoveryCubeTable from "./components/DiscoveryCubeTable.jsx";
import DiscoveryEquipmentSelector from "./components/DiscoveryEquipmentSelector.jsx";
import DiscoveryPriceTable from "./components/DiscoveryPriceTable.jsx";
import DiscoveryRecentList from "./components/DiscoveryRecentList.jsx";
import "../sfhistory.css";

// IMPL_PLAN_SH53: horizon of the dashed curve (D5), the table's hours (D6)
// and the curve's colour (distinct from the measured cyan line).
const PROJECTION_HORIZON_MINUTES = 360;
const PROJECTION_DEFAULT_STEP_MINUTES = 15;
const PROJECTION_HOURS = [1, 3, 6];
const PROJECTION_COLOR = "#fbbf24";

/** The "if nobody enhances" curve for one section: the main series with
 * blank future rows appended (so the chart has x positions for them) plus
 * the dashed overlay. `null` when there is nothing to draw. NOT a forecast. */
function buildProjection(measuredSeries, lastDate, current, granularityMinutes) {
  const stepMinutes = Number.isInteger(granularityMinutes) && granularityMinutes > 0 ? granularityMinutes : PROJECTION_DEFAULT_STEP_MINUTES;
  const rows = buildProjectionRows(lastDate, current, { stepMinutes, horizonMinutes: PROJECTION_HORIZON_MINUTES });
  if (rows.length < 2) return null;
  return {
    series: [...measuredSeries, ...buildFutureBlanks(rows)],
    extraSeries: [{ key: "projection", series: rows, color: PROJECTION_COLOR, strokeWidth: 1.5 }],
    table: projectionTable(lastDate, current, PROJECTION_HOURS),
  };
}

/** IMPL_PLAN_SH54: the SF section's line + table. `C` (formed) prices are
 * projected only while the day's data verifiably follows the formed rule
 * (decayProjection.js#classifyProjection); the line then stops at the next
 * 00:00 UTC re-set. Every price goes through the existing expected-cost
 * functions -- no expected-cost math lives here. `null` = show nothing. */
function buildSfProjection({ points, range, measuredSeries, granularityMinutes, formatRanges }) {
  const last = latestPoint(points);
  if (!last || !range) return null;
  const { startStar, targetStar } = range;
  const cls = classifyProjection(points, requiredPriceStars(startStar, targetStar));
  if (cls.mode === "missing") return null;
  if (cls.mode === "unverified") return { unavailable: true, ranges: formatRanges(cls.unverified) };
  // Re-set only a short while ago: too little of the day to verify the rule
  // (an early enhancement would otherwise slip through) -> no line yet.
  if (cls.mode === "pending") return { unavailable: true, pending: true, ranges: formatRanges(cls.pending) };
  const formed = cls.mode === "formed";
  const untilIso = formed ? nextUtcMidnight(last.date) : undefined;
  if (formed && untilIso == null) return null;
  const stepMinutes = Number.isInteger(granularityMinutes) && granularityMinutes > 0 ? granularityMinutes : PROJECTION_DEFAULT_STEP_MINUTES;
  const projected = buildProjectedPoints(last, cls.opens, { stepMinutes, horizonMinutes: PROJECTION_HORIZON_MINUTES, untilIso });
  const rows = buildExpectedSeries(projected, startStar, targetStar);
  if (rows.length < 2 || rows[0].expected == null) return null;
  const valueAt = (minutes) => computeCurrentExpected(projectPricesAt(last, cls.opens, minutes), startStar, targetStar);
  const resetMinutes = formed ? (Date.parse(untilIso) - Date.parse(last.date)) / 60000 : Infinity;
  const tableRows = PROJECTION_HOURS.filter((hours) => hours * 60 < resetMinutes).map((hours) => ({
    hours,
    date: new Date(Date.parse(last.date) + hours * 3600000).toISOString().replace(/\.\d{3}Z$/, "Z"),
    value: valueAt(hours * 60),
  }));
  return {
    series: [...measuredSeries, ...buildFutureBlanks(rows)],
    extraSeries: [{ key: "projection", series: rows, color: PROJECTION_COLOR, strokeWidth: 1.5 }],
    table: {
      rows: tableRows,
      floorAt: formed ? null : projectionTable(last.date, rows[0].expected, []).floorAt,
      reset: formed ? { date: untilIso, value: rows[rows.length - 1].expected } : null,
    },
    formed: formed ? { ranges: formatRanges(cls.formed), resetDate: untilIso } : null,
  };
}

function ProjectionBlock({ projection, available, unavailableKey = "sfhistoryDiscovery.projection.unavailable", unavailableVars }) {
  const { t, language } = useTranslation();
  if (!available) return <p className="text-sm text-slate-400">{t(unavailableKey, unavailableVars)}</p>;
  if (!projection) return null;
  const { rows, floorAt, reset } = projection.table;
  const noteText = projection.formed
    ? t("sfhistoryDiscovery.projection.noteFormed", {
        ranges: projection.formed.ranges,
        timestamp: formatTimestamp(projection.formed.resetDate, { locale: language }),
      })
    : t("sfhistoryDiscovery.projection.note");
  return (
    <div className="space-y-2">
      <h3 className="text-base font-semibold text-slate-100">{t("sfhistoryDiscovery.projection.title")}</h3>
      <p className="text-sm text-slate-400">{noteText}</p>
      <div className="sfh-summary-card overflow-x-auto">
        <table className="w-full text-sm">
          <tbody className="divide-y divide-slate-800">
            {rows.map((row) => (
              <tr key={row.hours}>
                <td className="py-1.5 pr-3 text-slate-300">{t("sfhistoryDiscovery.projection.after", { hours: row.hours })}</td>
                <td className="py-1.5 pr-3 text-slate-400">{formatTimestamp(row.date, { locale: language })}</td>
                <td className="py-1.5 text-right tabular-nums text-slate-100" title={row.value != null ? formatExactNeso(row.value) : undefined}>
                  {row.value != null ? formatCompactNeso(row.value) : "--"}
                </td>
              </tr>
            ))}
            {reset ? (
              <tr>
                <td className="py-1.5 pr-3 text-slate-300">{t("sfhistoryDiscovery.projection.beforeReset")}</td>
                <td className="py-1.5 pr-3 text-slate-400">{formatTimestamp(reset.date, { locale: language })}</td>
                <td className="py-1.5 text-right tabular-nums text-slate-100" title={reset.value != null ? formatExactNeso(reset.value) : undefined}>
                  {reset.value != null ? formatCompactNeso(reset.value) : "--"}
                </td>
              </tr>
            ) : null}
            {floorAt ? (
              <tr>
                <td colSpan={3} className="py-1.5 text-slate-300">
                  {t("sfhistoryDiscovery.projection.toFloor", { timestamp: formatTimestamp(floorAt.date, { locale: language }) })}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * `#/starforce/discovery` (IMPL_PLAN_SH32 §2 C): a dedicated page for
 * equipment currently in a DISCOVERY (bonus) period -- reads ONLY what
 * Component A (scripts/scan_discovery.py) and Component B
 * (scripts/poll_discovery.py) have already written; this page's own
 * requests never reach the official upstream (plan §5(i)).
 *
 * Deliberately its own root component/route, not folded into
 * SfHistoryRoot.jsx -- plan §4: "既存の #/starforce は1ピクセルも変えない".
 * Reuses the same shared dashboard theme SfHistoryRoot.jsx already opts
 * into (App.jsx's `usesDashboardTheme` -- see that file's own comment) so
 * this new route does not need a third theme source invented for it.
 */
export default function DiscoveryRoot({ showExpected = false }) {
  const { t, language } = useTranslation();

  const dashboardStore = useDashboardStore();
  const theme = useMemo(
    () => ({ themeColor: dashboardStore.state.themeColor, themeDepth: dashboardStore.state.themeDepth }),
    [dashboardStore.state.themeColor, dashboardStore.state.themeDepth],
  );
  const handleThemeChange = (next) => {
    dashboardStore.update((state) => setDashboardThemeDepth(setDashboardThemeColor(state, next.themeColor), next.themeDepth));
  };

  const [equipmentState, setEquipmentState] = useState({ status: "loading", items: [] });
  const [selectedItemId, setSelectedItemId] = useState(null);
  const [selectedAlias, setSelectedAlias] = useState(null); // { itemId, itemName } -- the exact row picked (may be an alias)
  const [pricesState, setPricesState] = useState({ status: "idle", itemName: null, upgradeCount: 25, observedAt: null, bands: [], cubes: [] });
  // IMPL_PLAN_SH51: the 5-min-poll price history (server defaults for
  // granularity/days -- this page never picks them).
  const [historyState, setHistoryState] = useState({ status: "idle", points: [], maxStar: null, granularityMinutes: null });
  // IMPL_PLAN_SH52: the 5-min-poll CUBE price history (same expected-route
  // gate as the star-force history above).
  const [cubeHistoryState, setCubeHistoryState] = useState({ status: "idle", cubes: [], points: [], granularityMinutes: null });
  const [selectedCubeItemId, setSelectedCubeItemId] = useState(null);
  const [range, setRange] = useState(null); // { startStar, targetStar }
  const [recentState, setRecentState] = useState({ status: "loading", days: null, items: [] });

  useEffect(() => {
    let cancelled = false;
    discoverySource.loadEquipment().then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setEquipmentState({ status: "error", items: [] });
        return;
      }
      setEquipmentState({ status: "ready", items: result.items });
      if (result.items.length) {
        // IMPL_PLAN_SH42 §2 (B)/(e): New Equipment only ever has the 3
        // monitored items -- resolveCarriedSelection returns null (falls
        // back to this page's own pre-existing items[0] default) whenever
        // whatever was carried from SF/Cube isn't one of them, which is the
        // common case and must not break this page (SH-26 "穏当に劣化する").
        const carried = resolveCarriedSelection(result.items, getCarriedSelection());
        const picked = carried ? result.items.find((item) => item.itemId === carried.itemId) : result.items[0];
        const alias = carried?.alias ?? { itemId: picked.itemId, itemName: picked.itemName };
        setSelectedItemId(picked.itemId);
        setSelectedAlias(alias);
        setCarriedSelection(picked.itemId, alias);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    discoverySource.loadRecent().then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setRecentState({ status: "error", days: null, items: [] });
        return;
      }
      setRecentState({ status: "ready", days: result.days, items: result.items });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (selectedItemId == null) return;
    let cancelled = false;
    setPricesState((prev) => ({ ...prev, status: "loading" }));
    discoverySource.loadPrices(selectedItemId).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setPricesState({ status: "error", itemName: null, upgradeCount: 25, observedAt: null, bands: [], cubes: [] });
        return;
      }
      setPricesState({
        status: "ready",
        itemName: result.itemName,
        upgradeCount: result.upgradeCount,
        observedAt: result.observedAt,
        bands: result.bands,
        cubes: result.cubes,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [selectedItemId]);

  useEffect(() => {
    // IMPL_PLAN_SH51 §11: no fetch at all unless this is the expected-cost
    // route (not merely hidden after fetching).
    if (!shouldLoadPriceHistory(showExpected, selectedItemId)) return;
    let cancelled = false;
    setHistoryState({ status: "loading", points: [], maxStar: null });
    discoverySource.loadPriceHistory(selectedItemId).then((result) => {
      if (cancelled) return;
      if (!result.ok && result.code === "notFound") {
        // not currently monitored -> nothing to draw (same "no data" copy)
        setHistoryState({ status: "ready", points: [], maxStar: null });
        setRange(null);
        return;
      }
      if (!result.ok) {
        setHistoryState({ status: "error", points: [], maxStar: null });
        return;
      }
      setHistoryState({ status: "ready", points: result.points, maxStar: result.maxStar, granularityMinutes: result.granularityMinutes });
      // design §7.1: never open on a range beyond the data-derived maxStar.
      setRange((prev) =>
        prev && result.maxStar != null && isValidStarRange(prev.startStar, prev.targetStar, result.maxStar)
          ? prev
          : result.maxStar != null
            ? defaultPresetForMaxStar(result.maxStar)
            : null,
      );
    });
    return () => {
      cancelled = true;
    };
  }, [showExpected, selectedItemId]);

  useEffect(() => {
    // IMPL_PLAN_SH52: no request at all unless this is the expected-cost
    // route (same gate as the star-force history effect above).
    if (!shouldLoadCubePriceHistory(showExpected, selectedItemId)) return;
    let cancelled = false;
    setCubeHistoryState({ status: "loading", cubes: [], points: [] });
    discoverySource.loadCubePriceHistory(selectedItemId).then((result) => {
      if (cancelled) return;
      if (!result.ok && result.code === "notFound") {
        setCubeHistoryState({ status: "ready", cubes: [], points: [] });
        return;
      }
      if (!result.ok) {
        setCubeHistoryState({ status: "error", cubes: [], points: [] });
        return;
      }
      setCubeHistoryState({ status: "ready", cubes: result.cubes, points: result.points, granularityMinutes: result.granularityMinutes });
      setSelectedCubeItemId((prev) =>
        result.cubes.some((cube) => cube.cubeItemId === prev) ? prev : defaultCubeSelection(result.cubes),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [showExpected, selectedItemId]);

  const cubeSeries = useMemo(
    () =>
      cubeHistoryState.status === "ready" && selectedCubeItemId != null
        ? buildCubeSeries(cubeHistoryState.points, cubeOrderFromCubes(cubeHistoryState.cubes), selectedCubeItemId)
        : [],
    [cubeHistoryState, selectedCubeItemId],
  );

  const cubeFormingNote = useMemo(() => {
    const names = formingCubeNamesFromSteps(latestPoint(cubeHistoryState.points), cubeHistoryState.cubes);
    return names.length ? t("sfhistoryDiscovery.cubeHistory.formingNote", { cubes: names.join(", ") }) : null;
  }, [cubeHistoryState.points, cubeHistoryState.cubes, t]);

  const historySeries = useMemo(
    () => (range && historyState.status === "ready" ? buildExpectedSeries(historyState.points, range.startStar, range.targetStar) : []),
    [historyState, range],
  );
  const historyCurrentExpected = useMemo(
    () => (range && historyState.status === "ready" ? currentExpectedFromPoints(historyState.points, range.startStar, range.targetStar) : null),
    [historyState, range],
  );
  const historyFormingNote = useMemo(() => {
    const ranges = formatFormingBandRanges(formingRangesFromSteps(latestPoint(historyState.points)?.steps), (startStar, endStar) =>
      startStar === endStar
        ? t("sfhistory.formingBands.rangeSingle", { star: startStar })
        : t("sfhistory.formingBands.range", { start: startStar, end: endStar }),
    );
    return ranges.length ? t("sfhistory.formingBands.note", { ranges: ranges.join(" / ") }) : null;
  }, [historyState.points, t]);

  // IMPL_PLAN_SH53/SH54: "if nobody enhances" line for the SF section. `D`
  // prices use x0.99/min; verified `C` prices fall straight until the next
  // 00:00 UTC re-set (decayProjection.js). Unverified `C` -> no line.
  const historyProjection = useMemo(
    () =>
      historyState.status === "ready"
        ? buildSfProjection({
            points: historyState.points,
            range,
            measuredSeries: historySeries,
            granularityMinutes: historyState.granularityMinutes,
            formatRanges: (indices) =>
              formatFormingBandRanges(starRangesFromIndices(indices), (startStar, endStar) =>
                startStar === endStar
                  ? t("sfhistory.formingBands.rangeSingle", { star: startStar })
                  : t("sfhistory.formingBands.range", { start: startStar, end: endStar }),
              ).join(" / "),
          })
        : null,
    [historyState, range, historySeries, t],
  );
  const historyProjectionDrawn = historyProjection != null && !historyProjection.unavailable;

  const selectedCubeIndex = useMemo(
    () => cubeOrderFromCubes(cubeHistoryState.cubes).indexOf(selectedCubeItemId),
    [cubeHistoryState.cubes, selectedCubeItemId],
  );
  // IMPL_PLAN_SH53: cube section -- only when the selected cube's price is `D`.
  const cubeProjectable = useMemo(
    () => cubeHistoryState.status === "ready" && isProjectable(latestPoint(cubeHistoryState.points)?.steps, [selectedCubeIndex]),
    [cubeHistoryState, selectedCubeIndex],
  );

  const cubeProjection = useMemo(() => {
    const last = latestPoint(cubeHistoryState.points);
    const current = cubeProjectable && last ? last.cubes?.[selectedCubeIndex] ?? null : null;
    return current != null ? buildProjection(cubeSeries, last.date, current, cubeHistoryState.granularityMinutes) : null;
  }, [cubeProjectable, cubeHistoryState, cubeSeries, selectedCubeIndex]);

  const selectedItem = useMemo(
    () => equipmentState.items.find((item) => item.itemId === selectedItemId) ?? null,
    [equipmentState.items, selectedItemId],
  );

  function handleSelectEquipment(candidate) {
    setSelectedItemId(candidate.representativeItemId);
    const alias = { itemId: candidate.itemId, itemName: candidate.itemName };
    setSelectedAlias(alias);
    // IMPL_PLAN_SH42 §2 (B): carries over to SF/Cube too.
    setCarriedSelection(candidate.representativeItemId, alias);
  }

  const stale = pricesState.status === "ready" && isObservationStale(pricesState.observedAt);

  return (
    <div className="site-theme sfh-root min-h-screen">
      <SiteHeader active="sfhistory" theme={theme} onThemeChange={handleThemeChange} />
      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 md:px-8">
        {/* IMPL_PLAN_SH33 §3 (A): same tab bar as SfHistoryRoot.jsx, active
            on this page's own tab. */}
        <SfHistoryTabs active="discovery" />

        {/* Post-review follow-up (実機レビュー): no <h1> here -- the tab bar
            right above already reads "New Equipment" (SfHistoryTabs.jsx),
            so a second, page-level heading repeating that same name added
            nothing. `sfhistoryDiscovery.pageTitle` is removed outright (not
            emptied) -- see the i18n locale files' own diff. */}
        <p className="max-w-3xl text-sm text-slate-400">{t("sfhistoryDiscovery.pageDescription")}</p>

        {equipmentState.status === "loading" ? (
          <p className="text-sm text-slate-400">{t("sfhistoryDiscovery.loading")}</p>
        ) : equipmentState.status === "error" ? (
          <p className="text-sm text-amber-400">{t("sfhistoryDiscovery.equipment.loadError")}</p>
        ) : equipmentState.items.length === 0 ? (
          <p className="text-sm text-slate-400">{t("sfhistoryDiscovery.equipment.empty")}</p>
        ) : (
          <>
            <DiscoveryEquipmentSelector
              items={equipmentState.items}
              selectedItemId={selectedAlias?.itemId ?? selectedItemId}
              selectedItemName={selectedAlias?.itemName ?? selectedItem?.itemName}
              onSelect={handleSelectEquipment}
            />

            {selectedItem && selectedItem.stepsConsistent === false ? (
              <p className="text-sm text-amber-400">{t("sfhistoryDiscovery.equipment.inconsistentWarning")}</p>
            ) : null}

            <div className="sfh-summary-card">
              {pricesState.status === "error" ? (
                <p className="py-8 text-center text-sm text-amber-400">{t("sfhistoryDiscovery.prices.loadError")}</p>
              ) : pricesState.status !== "ready" ? (
                <p className="py-8 text-center text-sm text-slate-500">{t("sfhistoryDiscovery.loading")}</p>
              ) : (
                <>
                  <div className="mb-3 text-sm">
                    {pricesState.observedAt ? (
                      <span className={stale ? "text-amber-400" : "text-slate-400"}>
                        {t("sfhistoryDiscovery.prices.observedAt", {
                          timestamp: formatTooltipDate(pricesState.observedAt, { locale: language }),
                        })}
                        {stale ? ` ${t("sfhistoryDiscovery.prices.observedAtStale")}` : ""}
                      </span>
                    ) : (
                      <span className="text-slate-500">{t("sfhistoryDiscovery.prices.neverPolled")}</span>
                    )}
                  </div>
                  <DiscoveryPriceTable bands={pricesState.bands} upgradeCount={pricesState.upgradeCount} />
                  <DiscoveryCubeTable cubes={pricesState.cubes} />
                </>
              )}
            </div>

            {/* IMPL_PLAN_SH51: expected cost + its history, from the 5-min
                poll. Computed by the existing buildExpectedSeries/
                computeCurrentExpected (no second implementation). */}
            {showExpected ? (
            <section className="space-y-3">
              <h2 className="text-lg font-semibold text-slate-100">{t("sfhistoryDiscovery.history.title")}</h2>
              {historyState.status === "error" ? (
                <p className="text-sm text-amber-400">{t("sfhistoryDiscovery.history.loadError")}</p>
              ) : historyState.status !== "ready" ? (
                <p className="text-sm text-slate-500">{t("sfhistoryDiscovery.loading")}</p>
              ) : historyState.maxStar == null || !range || historyState.points.length === 0 ? (
                <p className="text-sm text-slate-400">{t("sfhistoryDiscovery.history.noData")}</p>
              ) : (
                <>
                  <StarRangeSelector
                    maxStar={historyState.maxStar}
                    startStar={range.startStar}
                    targetStar={range.targetStar}
                    onChange={setRange}
                  />
                  {historyFormingNote != null ? <p className="text-sm text-slate-400">{historyFormingNote}</p> : null}
                  <div className="sfh-summary-card">
                    <div className="sfh-summary-label">{t("sfhistory.summary.current")}</div>
                    <div
                      className="sfh-summary-value"
                      title={historyCurrentExpected != null ? formatExactNeso(historyCurrentExpected) : undefined}
                    >
                      {historyCurrentExpected != null ? formatCompactNeso(historyCurrentExpected) : "--"}
                    </div>
                    {historyCurrentExpected != null ? (
                      <div className="sfh-summary-stamp">
                        {t("sfhistory.summary.currentAsOf", {
                          timestamp: formatTimestamp(latestPoint(historyState.points).date, { locale: language }),
                        })}
                      </div>
                    ) : null}
                  </div>
                  <div className="sfh-summary-card">
                    <SfHistoryChart
                      series={historyProjectionDrawn ? historyProjection.series : historySeries}
                      extraSeries={historyProjectionDrawn ? historyProjection.extraSeries : undefined}
                      pointKind="instant"
                    />
                  </div>
                  <ProjectionBlock
                    projection={historyProjectionDrawn ? historyProjection : null}
                    available={!historyProjection?.unavailable}
                    unavailableKey={
                      historyProjection?.pending
                        ? "sfhistoryDiscovery.projection.pending"
                        : "sfhistoryDiscovery.projection.unavailable"
                    }
                    unavailableVars={{ ranges: historyProjection?.ranges }}
                  />
                </>
              )}
            </section>
            ) : null}

            {/* IMPL_PLAN_SH52: per-cube price history from the same poll.
                Series via the existing buildCubeSeries (no second one). */}
            {showExpected ? (
            <section className="space-y-3">
              <h2 className="text-lg font-semibold text-slate-100">{t("sfhistoryDiscovery.cubeHistory.title")}</h2>
              {cubeHistoryState.status === "error" ? (
                <p className="text-sm text-amber-400">{t("sfhistoryDiscovery.cubeHistory.loadError")}</p>
              ) : cubeHistoryState.status !== "ready" ? (
                <p className="text-sm text-slate-500">{t("sfhistoryDiscovery.loading")}</p>
              ) : cubeHistoryState.cubes.length === 0 || cubeHistoryState.points.length === 0 ? (
                <p className="text-sm text-slate-400">{t("sfhistoryDiscovery.cubeHistory.noData")}</p>
              ) : (
                <>
                  <DiscoveryCubeTypeSelector
                    cubes={cubeHistoryState.cubes}
                    value={selectedCubeItemId}
                    onChange={setSelectedCubeItemId}
                  />
                  {cubeFormingNote != null ? <p className="text-sm text-slate-400">{cubeFormingNote}</p> : null}
                  <div className="sfh-summary-card">
                    <SfHistoryChart
                      series={cubeProjection?.series ?? cubeSeries}
                      extraSeries={cubeProjection?.extraSeries}
                      pointKind="instant"
                    />
                  </div>
                  <ProjectionBlock projection={cubeProjection} available={cubeProjectable} unavailableKey="sfhistoryDiscovery.projection.unavailableCube" />
                </>
              )}
            </section>
            ) : null}
          </>
        )}

        <section>
          <h2 className="text-lg font-semibold text-slate-100">{t("sfhistoryDiscovery.recent.title")}</h2>
          {/* IMPL_PLAN_SH33 follow-up (post-review): explains WHY this list
              exists -- not "these items ended" (equipment-level framing the
              user found off-target) but "an item stays reachable, with its
              own per-band settling-time table, for `days` days after it
              fully settles" (plan §5(m)). Only rendered once `recentState.
              days` is known (ready/error both still resolve a numeric
              `days` -- `idle`/`loading` do not, so this never shows a
              placeholder "{{days}}" before the real value loads). */}
          {typeof recentState.days === "number" ? (
            <p className="mt-0.5 text-sm text-slate-400">{t("sfhistoryDiscovery.recent.subtitle", { days: recentState.days })}</p>
          ) : null}
          <div className="sfh-summary-card mt-2">
            {recentState.status === "error" ? (
              <p className="py-4 text-sm text-amber-400">{t("sfhistoryDiscovery.recent.loadError")}</p>
            ) : recentState.status !== "ready" ? (
              <p className="py-4 text-sm text-slate-500">{t("sfhistoryDiscovery.loading")}</p>
            ) : (
              <DiscoveryRecentList items={recentState.items} days={recentState.days} />
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
