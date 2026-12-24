import { useEffect, useMemo, useState } from "react";
import { SiteHeader } from "../components/BoardHeader.jsx";
import { useTranslation } from "../i18n/I18nContext.jsx";
import { useDashboardStore } from "../taskManager/storage/useDashboardStore.js";
import { setDashboardThemeColor, setDashboardThemeDepth } from "../taskManager/domain/dashboardModel.js";
import { comparisonDays, loadDiscovery, mergeDiscovery } from "./domain/discoveryArchive.js";
import { sfHistorySource } from "./integrations/sfHistorySource.js";
import { DEFAULT_PERIOD, PERIOD_DAYS, computeStats, currentPercentile, sliceByPeriod } from "./domain/series.js";
import {
  CUBE_GRADE_LABEL_KEYS,
  CUBE_TYPE_DISPLAY_NAMES,
  CUBE_TYPE_ORDER,
  DEFAULT_CUBE_GRADE,
  buildCubePostRevamp,
  buildCubeSeries,
  carryAdditionalCubeTypes,
  currentCubeGradeValue,
  cubeUpdateSeries,
  preRevampRows,
  resolveCubeColor,
} from "./domain/cubeSeries.js";
import { resolveCarriedSelection } from "./domain/selectionCarry.js";
import { getCarriedSelection, setCarriedSelection } from "./selectionStore.js";
import { REVAMP_AT } from "./starforceRevamp.js";
import SfHistoryTabs from "./SfHistoryTabs.jsx";
import EquipmentSelector from "./components/EquipmentSelector.jsx";
import EquipmentSetPicker from "./components/EquipmentSetPicker.jsx";
import CubeTypeSelector from "./components/CubeTypeSelector.jsx";
import CubeGradeSelector from "./components/CubeGradeSelector.jsx";
import CubeLegend from "./components/CubeLegend.jsx";
import PeriodTabs from "./components/PeriodTabs.jsx";
import SfHistoryChart from "./components/SfHistoryChart.jsx";
import UpdateHistory from "./components/UpdateHistory.jsx";
import archive from "./data/cubeUpdates.json";
import { updateHistory } from "./domain/updateHistory.js";
import ConclusionCard from "./components/ConclusionCard.jsx";
import RangeBarCard from "./components/RangeBarCard.jsx";
import WeekdayHeatmap from "./components/WeekdayHeatmap.jsx";
import "./sfhistory.css";

// IMPL_PLAN_SH44 §2-2: the main line's own stroke width and every
// additional line's stroke width -- plan (c) "メインが最も太い。追加は細い"
// -- kept as named constants (not inlined at the `<SfHistoryChart>` call
// below) so the "main > additional" inequality this plan's own acceptance
// criterion (c) depends on is visible at a glance, not buried in JSX props.
const MAIN_CUBE_LINE_WIDTH = 2.5;
const ADDITIONAL_CUBE_LINE_WIDTH = 1.5;

// IMPL_PLAN_SH41 §0/K2: White Cube has no data before this date -- a fact
// about the data (server: cube.py / update.py's own backfill start), not a
// UI constant this file invents. Shown only as a factual note (§3-2: "評価
// 語は書かない") when the White Cube tab is selected, never used to fill or
// clip a null value.
const WHITE_CUBE_DATA_START = "2026-06-11";

/**
 * `#/starforce/cube-prices` (IMPL_PLAN_SH41): the 3rd `Enhance History` tab
 * -- same equipment picker as `#/starforce`, a cube-type picker (Red/Black/
 * Bonus Potential/White) instead of a star range, and the SAME chart/
 * summary/heatmap components SfHistoryRoot.jsx already uses.
 *
 * IMPL_PLAN_SH70: the screen follows the SF tab (SH-75) -- a conclusion card
 * (today's price of the selected potential grade vs. the pre-revamp average),
 * the pre-revamp range bar, and a chart of the pre-revamp line plus the
 * selected grade's update prices. Historical quotes come from the official
 * prospective history, with the current quote supplied by /latest.
 *
 * K1 (plan §0): cube prices are raw market prices, never an Expected-cost
 * calculation -- this file never imports `./starforce.js`, directly or
 * transitively (`domain/cubeSeries.js`'s own header comment has the same
 * guarantee for the one file it does route through).
 *
 * §3-1: every statistic (`sliceByPeriod`/`computeStats`/`currentPercentile`
 * from `domain/series.js`, `WeekdayHeatmap`'s own `buildWeekdayHeatmap`) and
 * every display component (`EquipmentSelector`/`PeriodTabs`/`ConclusionCard`/
 * `RangeBarCard`/`SfHistoryChart`/`WeekdayHeatmap`) is the exact same one SfHistoryRoot.jsx
 * uses, imported unmodified -- `domain/cubeSeries.js#buildCubeSeries` is the
 * one adapter that reshapes a cube point into the row shape those shared
 * functions already expect (see that file's own header for why it exists).
 * This file deliberately does NOT reuse `domain/viewModel.js#buildScreenModel`
 * -- that function is star-range-gated and calls into `starforce.js`
 * (K1), so reusing it here would be exactly the "starforce.js を使わないと
 * 実現できない" stop condition (plan §6-3) this page must not hit; the
 * (much simpler, no star-range) derivation below is this page's own, small
 * enough that duplicating `buildScreenModel`'s gating machinery for it would
 * add complexity, not remove it.
 *
 * No leading-gap fill (`domain/priceGapFill.js`) is used here -- plan §3-2:
 * "0として描かない。前の値で埋めない" -- `filledBands` is always `[]` for
 * this page (SfHistoryChart's own `filledBandRange` already renders nothing
 * for an empty list).
 */
export default function CubePricesRoot() {
  const { t, language } = useTranslation();

  // Same shared dashboard theme source as SfHistoryRoot.jsx / DiscoveryRoot.jsx
  // (App.jsx's `usesDashboardTheme` -- see that file's own comment) -- no
  // third theme store invented for this route.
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
  const [selectedAlias, setSelectedAlias] = useState(null); // { itemId, itemName } -- see SfHistoryRoot.jsx's own note
  const [cubeType, setCubeType] = useState(CUBE_TYPE_ORDER[0]);
  // IMPL_PLAN_SH44 §2-1: the 0-3 ADDITIONAL cube types overlaid on top of
  // `cubeType` (the MAIN one, unchanged state above). Always `[]` on first
  // render (plan (a): "初期は追加ゼロ") -- nothing below ever seeds it from
  // anywhere else.
  const [additionalCubeTypes, setAdditionalCubeTypes] = useState([]);
  const [period, setPeriod] = useState(DEFAULT_PERIOD);
  // IMPL_PLAN_SH70 §3 (A): the potential grade whose current price is shown.
  const [grade, setGrade] = useState(DEFAULT_CUBE_GRADE);

  const [cubePricesState, setCubePricesState] = useState({ status: "idle", points: [], cubeOrder: null, endDate: null });
  const [latestState, setLatestState] = useState({ status: "idle", cubeGrades: null, cubeOrder: null, latestUpdatedAt: null, nextUpdateAt: null });

  useEffect(() => {
    let cancelled = false;
    sfHistorySource.loadEquipment().then((result) => {
      if (cancelled) return;
      if (!result.ok || !result.items.length) {
        setEquipmentState({ status: "error", items: [] });
        return;
      }
      setEquipmentState({ status: "ready", items: result.items });
      // IMPL_PLAN_SH42 §2 (B): same carry-over as SfHistoryRoot.jsx's own
      // equipment-load effect -- see that file's comment. Falls back to
      // this page's own pre-existing default (items[0]) when nothing was
      // carried, or the carried item isn't in this page's own list.
      const carried = resolveCarriedSelection(result.items, getCarriedSelection());
      const picked = carried ? result.items.find((item) => item.itemId === carried.itemId) : result.items[0];
      const alias = carried?.alias ?? { itemId: picked.itemId, itemName: picked.itemName };
      setSelectedItemId(picked.itemId);
      setSelectedAlias(alias);
      setCarriedSelection(picked.itemId, alias);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedItem = useMemo(
    () => equipmentState.items.find((item) => item.itemId === selectedItemId) ?? null,
    [equipmentState.items, selectedItemId],
  );

  function handleSelectEquipment(candidate) {
    setSelectedItemId(candidate.representativeItemId);
    const alias = { itemId: candidate.itemId, itemName: candidate.itemName };
    setSelectedAlias(alias);
    // IMPL_PLAN_SH42 §2 (B): carries over to SF/New Equipment too.
    setCarriedSelection(candidate.representativeItemId, alias);
  }

  // IMPL_PLAN_SH44 §2-1(k): carries the full displayed comparison set
  // across a MAIN switch -- see `carryAdditionalCubeTypes`'s own header
  // (domain/cubeSeries.js) for the full decision + rationale.
  function handleCubeTypeChange(newCubeType) {
    setAdditionalCubeTypes((previousAdditional) => carryAdditionalCubeTypes(cubeType, previousAdditional, newCubeType));
    setCubeType(newCubeType);
  }

  function handleToggleAdditionalCubeType(candidateCubeType) {
    setAdditionalCubeTypes((previousAdditional) =>
      previousAdditional.includes(candidateCubeType)
        ? previousAdditional.filter((existing) => existing !== candidateCubeType)
        : [...previousAdditional, candidateCubeType],
    );
  }

  // IMPL_PLAN_SH44 §2-2(e)/(f): one fixed hex per cube type, resolved once
  // per theme-depth change (`resolveCubeColor`, domain/cubeSeries.js -- see
  // that function's own header for the full "depth-branched, theme-color-
  // NON-following" rationale). The SAME map feeds `CubeLegend`'s swatches
  // (both the main entry and the now-integrated additional-toggle entries,
  // IMPL_PLAN_SH45) and `SfHistoryChart`'s own line `stroke` props below --
  // one source, so a color can never drift between the legend/chart.
  const colorByType = useMemo(() => {
    const map = {};
    for (const type of CUBE_TYPE_ORDER) map[type] = resolveCubeColor(type, theme.themeDepth);
    return map;
  }, [theme.themeDepth]);

  useEffect(() => {
    if (selectedItemId == null) return;
    let cancelled = false;
    setCubePricesState((prev) => ({ ...prev, status: "loading" }));
    Promise.all([sfHistorySource.loadCubePrices(selectedItemId), loadDiscovery(selectedItemId)]).then(([result, discovery]) => {
      if (cancelled) return;
      if (!result.ok) {
        setCubePricesState({ status: "error", points: [], cubeOrder: null, endDate: null });
        return;
      }
      setCubePricesState({ status: "ready", points: mergeDiscovery(result.points, discovery, result.cubeOrder), cubeOrder: result.cubeOrder, endDate: result.endDate });
    });
    return () => {
      cancelled = true;
    };
  }, [selectedItemId]);

  useEffect(() => {
    if (selectedItemId == null) return;
    let cancelled = false;
    setLatestState((prev) => ({ ...prev, status: "loading" }));
    sfHistorySource.loadLatest(selectedItemId).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setLatestState({ status: "error", cubeGrades: null, cubeOrder: null, latestUpdatedAt: null, nextUpdateAt: null });
        return;
      }
      setLatestState({
        status: "ready",
        cubeGrades: result.cubeGrades,
        cubeOrder: result.cubeOrder,
        latestUpdatedAt: result.latestUpdatedAt,
        nextUpdateAt: result.nextUpdateAt,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [selectedItemId]);

  const cubePricesReady = cubePricesState.status === "ready";
  const fullSeries = useMemo(
    () => (cubePricesReady ? buildCubeSeries(cubePricesState.points, cubePricesState.cubeOrder, cubeType) : []),
    [cubePricesReady, cubePricesState.points, cubePricesState.cubeOrder, cubeType],
  );
  // IMPL_PLAN_SH70 §2-2: the line, the statistics, the range bar and the weekday
  // heatmap all use the last N days BEFORE the revamp.
  const periodSeries = useMemo(() => sliceByPeriod(preRevampRows(fullSeries, REVAMP_AT), period), [fullSeries, period]);
  const stats = useMemo(() => computeStats(periodSeries), [periodSeries]);
  const hasPreRevampHistory = periodSeries.some((row) => row.expected != null);

  const currentExpected = latestState.status === "ready"
    ? currentCubeGradeValue(latestState.cubeGrades, latestState.cubeOrder, cubeType, grade)
    : null;
  const percentile = useMemo(() => currentPercentile(periodSeries, currentExpected), [periodSeries, currentExpected]);
  const gradeLabel = t(CUBE_GRADE_LABEL_KEYS[grade]);
  const updates = useMemo(() => {
    const history = cubeUpdateSeries(archive, selectedItemId, cubeType, grade);
    return updateHistory(history, currentExpected, latestState.latestUpdatedAt);
  }, [selectedItemId, cubeType, grade, currentExpected, latestState.latestUpdatedAt]);
  const postRevamp = useMemo(
    () => (hasPreRevampHistory
      ? buildCubePostRevamp(currentExpected, periodSeries.length, {
        revampAt: REVAMP_AT,
        updates,
        labels: {
          legendPre: t("sfhistoryCube.legendPre", { cube: CUBE_TYPE_DISPLAY_NAMES[cubeType] }),
          legendPost: t("sfhistoryCube.legendPost", { grade: gradeLabel }),
          tooltipKey: "sfhistoryCube.tooltipPost",
        },
      })
      : undefined),
    [hasPreRevampHistory, currentExpected, periodSeries.length, cubeType, gradeLabel, t, updates],
  );
  // "今 {value}" beside every cube name in the legend (selected grade).
  const currentByType = useMemo(() => {
    const map = {};
    if (latestState.status !== "ready") return map;
    for (const type of CUBE_TYPE_ORDER) map[type] = currentCubeGradeValue(latestState.cubeGrades, latestState.cubeOrder, type, grade);
    return map;
  }, [latestState, grade]);

  // IMPL_PLAN_SH44 §2-2: one period-sliced series per ADDITIONAL cube type,
  // built the exact same way `fullSeries`/`periodSeries` above build the
  // MAIN one (`buildCubeSeries` -> `sliceByPeriod`, same `cubePricesState.
  // points`/`cubeOrder`/`period`) -- this is what guarantees every cube
  // type's own series shares the identical `date` sequence
  // `SfHistoryChart`'s `mergeExtraSeriesColumns` relies on (see that
  // function's own header). Statistics/heatmap never read this -- plan §4:
  // "追加のキューブの統計は出さない" -- only the chart's `extraSeries` prop
  // below does.
  const extraSeriesForChart = useMemo(() => {
    if (!cubePricesReady || !additionalCubeTypes.length) return [];
    return additionalCubeTypes.map((type) => {
      const series = sliceByPeriod(preRevampRows(buildCubeSeries(cubePricesState.points, cubePricesState.cubeOrder, type), REVAMP_AT), period);
      return { key: type, series, color: colorByType[type], strokeWidth: ADDITIONAL_CUBE_LINE_WIDTH };
    });
  }, [cubePricesReady, cubePricesState.points, cubePricesState.cubeOrder, additionalCubeTypes, period, colorByType]);

  return (
    <div className="site-theme sfh-root min-h-screen">
      <SiteHeader active="sfhistory" theme={theme} onThemeChange={handleThemeChange} />
      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 md:px-8">
        <SfHistoryTabs active="cubePrices" />

        <p className="max-w-3xl text-sm text-slate-400">{t("sfhistoryCube.pageDescription")}</p>

        {equipmentState.status === "loading" ? (
          <p className="text-sm text-slate-400">{t("sfhistory.loading")}</p>
        ) : equipmentState.status === "error" ? (
          <p className="text-sm text-amber-400">{t("sfhistory.equipment.loadError")}</p>
        ) : selectedItem ? (
          <>
            <EquipmentSetPicker
              items={equipmentState.items}
              selectedItemId={selectedItemId}
              onSelect={handleSelectEquipment}
            />
            <div className="flex flex-wrap items-end gap-6">
              <div className="flex flex-col gap-2">
                <EquipmentSelector
                  items={equipmentState.items}
                  selectedItemId={selectedAlias?.itemId ?? selectedItemId}
                  selectedItemName={selectedAlias?.itemName ?? selectedItem.itemName}
                  onSelect={handleSelectEquipment}
                />
              </div>
              <CubeTypeSelector value={cubeType} onChange={handleCubeTypeChange} />
              <CubeGradeSelector value={grade} onChange={setGrade} />
            </div>

            {/* IMPL_PLAN_SH70 §2-2: the conclusion first -- today's price of the
                selected grade, how it compares with the pre-revamp average, and
                until when it holds. */}
            <ConclusionCard
              title={t("sfhistoryCube.nowTitle", {
                name: selectedAlias?.itemName ?? selectedItem.itemName,
                cube: CUBE_TYPE_DISPLAY_NAMES[cubeType],
                grade: gradeLabel,
              })}
              currentStatus={latestState.status}
              currentExpected={currentExpected}
              currentUpdatedAt={latestState.latestUpdatedAt}
              nextUpdateAt={latestState.nextUpdateAt}
              average={hasPreRevampHistory && stats.count > 0 ? stats.average : null}
              days={hasPreRevampHistory ? comparisonDays(periodSeries, PERIOD_DAYS[period]) : null}
            />
            {!hasPreRevampHistory || currentExpected == null ? <UpdateHistory rows={updates} language={language} t={t} cube /> : null}

            {(periodSeries.some((row) => row.forming) || extraSeriesForChart.some(({ series }) => series.some((row) => row.forming))) && (
              <p className="text-sm text-slate-400">{t("sfhistory.discoveryHistoryNote")}</p>
            )}
            <PeriodTabs value={period} onChange={setPeriod} label={t("sfhistory.period.compareLabel")} />

            {/* K2/§3-2: White Cube has no history before this date -- a
                factual note, not an evaluation, shown only while that tab is
                selected. */}
            {cubeType === "WHITE_ADDITIONAL" ? (
              <p className="text-sm text-slate-400">{t("sfhistoryCube.whiteCubeNote", { date: fullSeries[0]?.discovery ? fullSeries[0].date.slice(0, 10) : WHITE_CUBE_DATA_START })}</p>
            ) : null}

            {/* IMPL_PLAN_SH44 §3/§4(i): stats/heatmap below are the MAIN
                cube type's own, never blended with any additional
                selection -- this note is what makes that explicit on
                screen, the same "factual note, not an evaluation" register
                as the White Cube note above. */}
            <p className="sfh-field-label">{t("sfhistoryCube.statsScope", { cube: CUBE_TYPE_DISPLAY_NAMES[cubeType] })}</p>

            {latestState.status === "ready" && currentExpected != null && stats.count > 0 ? (
              <RangeBarCard
                days={comparisonDays(periodSeries, PERIOD_DAYS[period])}
                from={periodSeries[0].date}
                to={periodSeries[periodSeries.length - 1].date}
                stats={stats}
                current={currentExpected}
                percentile={percentile}
              />
            ) : null}

            {/* IMPL_PLAN_SH45: the legend, directly above the chart it
                describes, IS the comparison control now (see CubeLegend.jsx's
                own header) -- a separate component from SfHistoryChart.jsx
                itself, so SfHistoryChart's own JSX output for a plain
                single-series call (SF History) is untouched by this plan. */}
            <CubeLegend
              mainCubeType={cubeType}
              additionalCubeTypes={additionalCubeTypes}
              colorByType={colorByType}
              currentByType={currentByType}
              onToggleAdditional={handleToggleAdditionalCubeType}
            />

            <div className="sfh-summary-card">
              {cubePricesState.status === "error" ? (
                <p className="py-8 text-center text-sm text-amber-400">{t("sfhistory.chart.loadError")}</p>
              ) : cubePricesState.status !== "ready" ? (
                <p className="py-8 text-center text-sm text-slate-500">{t("sfhistory.loading")}</p>
              ) : (
                // No `filledBands` for cube prices (K1: no gap-filling --
                // plan §3-2) -- SfHistoryChart's own `filledBandRange`
                // already renders nothing at all for an empty array.
                //
                // IMPL_PLAN_SH44 §2-2: `mainColor`/`mainStrokeWidth`/
                // `extraSeries` are all new, optional props (plan (j):
                // SfHistoryRoot.jsx's own <SfHistoryChart> call, 2 lines
                // below `import`, still passes none of them).
                <SfHistoryChart
                  series={periodSeries}
                  average={stats.average}
                  filledBands={[]}
                  mainColor={colorByType[cubeType]}
                  mainStrokeWidth={MAIN_CUBE_LINE_WIDTH}
                  extraSeries={extraSeriesForChart}
                  postRevamp={postRevamp}
                />
              )}
              {cubePricesReady && !hasPreRevampHistory ? <p className="mt-1 text-xs text-slate-500">{t("sfhistoryCube.noPreRevamp")}</p> : null}
            </div>

            <WeekdayHeatmap series={periodSeries} />
          </>
        ) : null}
      </main>
    </div>
  );
}
