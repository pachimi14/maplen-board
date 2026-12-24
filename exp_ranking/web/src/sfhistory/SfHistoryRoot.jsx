import { useEffect, useMemo, useState } from "react";
import { SiteHeader } from "../components/BoardHeader.jsx";
import { useTranslation } from "../i18n/I18nContext.jsx";
import { useDashboardStore } from "../taskManager/storage/useDashboardStore.js";
import { setDashboardThemeColor, setDashboardThemeDepth } from "../taskManager/domain/dashboardModel.js";
import { comparisonDays, loadDiscovery } from "./domain/discoveryArchive.js";
import { sfHistorySource } from "./integrations/sfHistorySource.js";
import { DEFAULT_INITIAL_ITEM_ID, DEFAULT_PERIOD, defaultPresetForMaxStar, isValidStarRange, PERIOD_DAYS, selectInitialItem } from "./domain/series.js";
import { buildScreenModel, isRangeReady } from "./domain/viewModel.js";
import { detectPremiumSteps, swapPremiumPrices } from "./domain/premium.js";
import { pickForRow, premiumStepLabel } from "./domain/postRevamp.js";
import { reconcilePremiumPick } from "./domain/premiumPick.js";
import { formatBandRange, formatFormingBandRanges, formatTimestamp, formatTooltipDate, groupFilledBands } from "./domain/format.js";
import { guessPrefetchItemId, resolveCarriedSelection } from "./domain/selectionCarry.js";
import { getCarriedSelection, setCarriedSelection } from "./selectionStore.js";
import SfHistoryTabs from "./SfHistoryTabs.jsx";
import EquipmentSelector from "./components/EquipmentSelector.jsx";
import EquipmentSetPicker from "./components/EquipmentSetPicker.jsx";
import StarRangeSelector from "./components/StarRangeSelector.jsx";
import PeriodTabs from "./components/PeriodTabs.jsx";
import SfHistoryChart from "./components/SfHistoryChart.jsx";
import UpdateHistory from "./components/UpdateHistory.jsx";
import ConclusionCard from "./components/ConclusionCard.jsx";
import RangeBarCard from "./components/RangeBarCard.jsx";
import StepPriceTable from "./components/StepPriceTable.jsx";
import PremiumTable from "./components/PremiumTable.jsx";
import "./sfhistory.css";

/**
 * `#/starforce` (IMPL_PLAN_SH5 §0/§2): pick a piece of gear and a star
 * range, see the Expected-cost history and where the current value sits
 * against it. All computation is client-side (design §4/§8.3 -- no Worker,
 * no cancellation, no memoization beyond React's own memo: measured 32ms
 * for 900 points, ~30x under the 1s stop-condition budget).
 */
export default function SfHistoryRoot() {
  const { t, language } = useTranslation();

  // IMPL_PLAN_SH9 §4: reuses TaskManagerRoot's own theme storage
  // (`useDashboardStore` + `setDashboardThemeColor`/`setDashboardThemeDepth`
  // from taskManager/domain/dashboardModel.js) rather than inventing a
  // second theme store -- "新しい仕組みを発明しない". Read-only import of an
  // already-exported hook/pair of functions; no taskManager/ file is
  // modified by this slice.
  //
  // IMPL_PLAN_SH10 §1-2: the actual `document.documentElement.dataset`
  // write is App.jsx's sole responsibility (its one dataset-write effect
  // now treats the `starforce` route the same as the Task Manager trio,
  // reading from this same `useDashboardStore`). This component only reads
  // the store for its own picker UI (`theme` below, passed to
  // `SiteHeader`) and writes to it on user interaction
  // (`handleThemeChange`); it does not touch the dataset itself, so there
  // is exactly one place in the app that does. This also resolves SH-9's
  // known first-navigation race (App.jsx's effect now reads the same
  // source this page does, so there is nothing for it to clobber).
  const dashboardStore = useDashboardStore();
  const theme = useMemo(
    () => ({ themeColor: dashboardStore.state.themeColor, themeDepth: dashboardStore.state.themeDepth }),
    [dashboardStore.state.themeColor, dashboardStore.state.themeDepth],
  );
  const handleThemeChange = (next) => {
    dashboardStore.update((state) => setDashboardThemeDepth(setDashboardThemeColor(state, next.themeColor), next.themeDepth));
  };

  const [equipmentState, setEquipmentState] = useState({ status: "loading", items: [] });
  // IMPL_PLAN_SH46 §3 (B): seeded with a GUESS (carried selection's itemId,
  // else SH-26's DEFAULT_INITIAL_ITEM_ID) instead of `null`, so the
  // prices/latest effects below (both keyed on this state) start
  // in parallel with the loadEquipment effect right below, rather than
  // waiting for it to resolve first. Never the final, authoritative value
  // -- see `guessPrefetchItemId`'s own header (domain/selectionCarry.js)
  // for why the loadEquipment effect's existing `setSelectedItemId(picked.
  // itemId)` call (unchanged by this plan) always corrects a wrong guess.
  const [selectedItemId, setSelectedItemId] = useState(() =>
    guessPrefetchItemId(getCarriedSelection(), DEFAULT_INITIAL_ITEM_ID),
  ); // representative id -- drives prices/latest
  // IMPL_PLAN_SH9 §3-3: the exact alias row the user picked (may differ from
  // `selectedItemId`'s own representative name/id -- see EquipmentSelector's
  // header comment). Drives the search box's closed-state text and the
  // "shared group" note below; never used for API calls.
  const [selectedAlias, setSelectedAlias] = useState(null); // { itemId, itemName }
  const [range, setRange] = useState(null); // { startStar, targetStar }
  const [period, setPeriod] = useState(DEFAULT_PERIOD); // IMPL_PLAN_SH27 §1

  const [pricesState, setPricesState] = useState({ status: "idle", points: [], priceVersion: null, endDate: null, formingBands: [] });
  const [latestState, setLatestState] = useState({ status: "idle", prices: null, latestUpdatedAt: null, nextUpdateAt: null });

  // Load the equipment list once. Picks an initial item + a maxStar-valid
  // default range (design §7.1: never open on an invalid range).
  useEffect(() => {
    let cancelled = false;
    sfHistorySource.loadEquipment().then((result) => {
      if (cancelled) return;
      if (!result.ok || !result.items.length) {
        setEquipmentState({ status: "error", items: [] });
        return;
      }
      setEquipmentState({ status: "ready", items: result.items });
      // IMPL_PLAN_SH42 §2 (B): open on whatever equipment was carried from
      // the Cube/New Equipment tab, if it's still present in this page's
      // own items -- falls back to the pre-existing SH-26 default
      // (DEFAULT_INITIAL_ITEM_ID / Arcane Umbra Staff) otherwise, which is
      // also exactly what runs on a fresh page load (the carried store is
      // empty then -- plan §2/(f): "#/starforce を直接開いたときの初期選択
      // は従来どおり").
      const carried = resolveCarriedSelection(result.items, getCarriedSelection());
      const picked = carried
        ? result.items.find((item) => item.itemId === carried.itemId)
        : selectInitialItem(result.items);
      const alias = carried?.alias ?? { itemId: picked.itemId, itemName: picked.itemName };
      setSelectedItemId(picked.itemId);
      setSelectedAlias(alias);
      setCarriedSelection(picked.itemId, alias);
      setRange(defaultPresetForMaxStar(picked.maxStar));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedItem = useMemo(
    () => equipmentState.items.find((item) => item.itemId === selectedItemId) ?? null,
    [equipmentState.items, selectedItemId],
  );

  // IMPL_PLAN_SH9 §3-3: `candidate.representativeItemId` (not
  // `candidate.itemId`) is what drives prices/latest -- picking an alias
  // never fetches a different item's numbers, only displays its name
  // (`selectedAlias`, read by the "shared group" note below).
  function handleSelectEquipment(candidate) {
    setSelectedItemId(candidate.representativeItemId);
    const alias = { itemId: candidate.itemId, itemName: candidate.itemName };
    setSelectedAlias(alias);
    // IMPL_PLAN_SH42 §2 (B): an explicit pick carries over to the Cube/New
    // Equipment tab too, same as the default pick above.
    setCarriedSelection(candidate.representativeItemId, alias);
  }

  // design §7.1: if switching equipment makes the current range invalid
  // for the new item's maxStar (e.g. 19->21 on a maxStar=20 device), clamp
  // to a valid default instead of letting the chart render all-null.
  //
  // Uses `isRangeReady` (not a bare `!range` truthiness check) so that a
  // malformed-but-truthy `range` (the exact shape of the crash this effect
  // now also guards against -- see domain/viewModel.js's header) is
  // re-clamped here too, rather than only being caught downstream in
  // buildScreenModel.
  useEffect(() => {
    if (!selectedItem) return;
    if (!isRangeReady(range) || !isValidStarRange(range.startStar, range.targetStar, selectedItem.maxStar)) {
      setRange(defaultPresetForMaxStar(selectedItem.maxStar));
    }
  }, [selectedItem, range]);

  useEffect(() => {
    if (selectedItemId == null) return;
    let cancelled = false;
    setPricesState((prev) => ({ ...prev, status: "loading" }));
    Promise.all([sfHistorySource.loadPrices(selectedItemId), loadDiscovery(selectedItemId)]).then(([result, archive]) => {
      if (cancelled) return;
      if (!result.ok) {
        setPricesState({ status: "error", points: [], priceVersion: null, endDate: null, formingBands: [] });
        return;
      }
      // IMPL_PLAN_SH36 §4: `formingBands` passes straight through --
      // `[]` for every item that is not DISCOVERY-monitored (plan §6(g)).
      setPricesState({
        status: "ready",
        points: result.points,
        archive,
        priceVersion: result.priceVersion,
        endDate: result.endDate,
        formingBands: result.formingBands,
      });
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
        setLatestState({ status: "error", prices: null, latestUpdatedAt: null, nextUpdateAt: null });
        return;
      }
      setLatestState({ status: "ready", prices: result.prices, latestUpdatedAt: result.latestUpdatedAt, nextUpdateAt: result.nextUpdateAt });
    });
    return () => {
      cancelled = true;
    };
  }, [selectedItemId]);

  // Post-review fix (統括 P0): all derived-from-async-state computation
  // goes through this single pure function (domain/viewModel.js) instead
  // of being inlined here across several useMemos. That function is the
  // one domain/viewModel.test.js exercises directly (including the exact
  // "range is truthy but malformed" / "one async piece resolved before
  // another" scenarios that crashed this screen) -- keeping the gating
  // logic in one place, called from here, is what makes those tests a
  // real regression guard on production code rather than a parallel
  // reimplementation that could silently drift from what SfHistoryRoot
  // actually does.
  const { updates, chartSeries, stats, currentExpected, percentile, filledBands, postColumns, premiumTable, hasPreRevampHistory } = useMemo(
    () => buildScreenModel({ range, period, pricesState, latestState }),
    [range, period, pricesState, latestState],
  );

  // IMPL_PLAN_SH36 §4: which ☆ ranges (if any) are currently price-forming
  // for the selected item -- `pricesState.formingBands` is `[]` for every
  // item that is not DISCOVERY-monitored (plan §6(g)), which is exactly
  // when `formingBandsNote` below is `null` and the note does not render
  // (plan §6(h): "形成中の帯が無ければ出ない"). Structure only comes from
  // `formatFormingBandRanges` (domain/format.js, i18n-free) -- the actual
  // wording is picked here via `t()`, same "domain decides shape, component
  // decides words" split `describeCurrentPercentile`/`SummaryCards` already
  // use.
  const formingBandsNote = useMemo(() => {
    const ranges = formatFormingBandRanges(pricesState.formingBands, formatBandRange);
    return ranges.length ? t("sfhistory.formingBands.note", { ranges: ranges.join(" / ") }) : null;
  }, [pricesState.formingBands, t]);

  // IMPL_PLAN_SH37 §3/§4/§7(g)(h): a SEPARATE note from `formingBandsNote`
  // above -- that one is about bands CURRENTLY forming (SH-36, unmodified);
  // this one is about bands that finished forming BEFORE the currently
  // selected span's own history began (`filledBands`, already scoped to
  // the selected range by `buildScreenModel`). Rendered as its own list of
  // sentences (never joined into `formingBandsNote`'s string, plan §4:
  // "両方出る場合に混ざらない") -- one line per contiguous star-range +
  // shared `untilDate` group, since two bands that finished forming at
  // different times must not be flattened into one misleading date.
  const filledBandNotes = useMemo(() => {
    return groupFilledBands(filledBands).map((group) => {
      const range = formatBandRange(group.startStar, group.endStar);
      return t("sfhistory.filledBands.note", { range, until: formatTooltipDate(group.untilDate, { locale: language }) });
    });
  }, [filledBands, t, language]);

  // IMPL_PLAN_SH67 §4-1: premium steps are derived from the current prices.
  // The selection is screen-only state tagged with the context it was made
  // in (item, range, current steps). When that context changes the pick is
  // dropped (render-phase adjustment below, `reconcilePremiumPick`), so
  // returning to an earlier context starts from the current steps again.
  const premiumSteps = useMemo(
    () => (latestState.status === "ready" ? detectPremiumSteps(latestState.prices) : null),
    [latestState],
  );
  const [premiumPick, setPremiumPick] = useState(null); // { key, lower, upper }
  const premiumKey = isRangeReady(range) && premiumSteps
    ? `${selectedItemId}|${range.startStar}|${range.targetStar}|${premiumSteps.lower}|${premiumSteps.upper}`
    : null;
  const keptPremiumPick = reconcilePremiumPick(premiumPick, premiumKey);
  if (keptPremiumPick !== premiumPick) setPremiumPick(keptPremiumPick);
  const premiumSelected = premiumSteps && premiumPick && premiumPick.key === premiumKey
    ? { lower: premiumPick.lower, upper: premiumPick.upper }
    : premiumSteps && { lower: premiumSteps.lower, upper: premiumSteps.upper };
  const premiumChanged = Boolean(premiumSteps) && premiumSteps.lower != null && (
    premiumSelected.lower !== premiumSteps.lower || premiumSelected.upper !== premiumSteps.upper
  );
  const showPremiumPanel = premiumSteps != null && isRangeReady(range) && range.targetStar >= 16;
  const premiumPrices = premiumChanged ? swapPremiumPrices(latestState.prices, premiumSteps, premiumSelected) : null;

  // IMPL_PLAN_SH75 §2-4: what the chart draws after the revamp line -- the
  // blue price columns and the premium-step dots (the steps that differ from
  // the current price; same `drawn` test `buildPremiumTiers` has always used).
  const postRevamp = useMemo(
    () => (postColumns.length
      ? {
        columns: postColumns,
        tiers: (premiumTable?.steps ?? [])
          .filter((row) => row.value != null && !row.isCurrent)
          .map((row) => ({ label: premiumStepLabel(row.step), value: row.value })),
      }
      : undefined),
    [postColumns, premiumTable],
  );
  const pricesReady = pricesState.status === "ready";
  const showHistory = pricesReady && hasPreRevampHistory;

  return (
    <div className="site-theme sfh-root min-h-screen">
      <SiteHeader active="sfhistory" theme={theme} onThemeChange={handleThemeChange} />
      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 md:px-8">
        {/* IMPL_PLAN_SH33 §3 (A): in-page tab bar to `#/starforce/discovery`
            and back -- both pages render the same component (§5(g): "両
            ページに同じタブが出る"). */}
        <SfHistoryTabs active="sfHistory" />

        {/* IMPL_PLAN_SH42 §3 (C): no <h1> here -- the tab bar right above
            already reads "Enhance History" (SfHistoryTabs.jsx), so a
            second, page-level heading repeating that same name added
            nothing (same reasoning DiscoveryRoot.jsx's own comment already
            gives for dropping its own page title, SH-33 follow-up).
            `sfhistory.pageTitle` is removed outright (not emptied) -- see
            the i18n locale files' own diff. Description stays. */}
        <p className="max-w-3xl text-sm text-slate-400">{t("sfhistory.pageDescription")}</p>

        {equipmentState.status === "loading" ? (
          <p className="text-sm text-slate-400">{t("sfhistory.loading")}</p>
        ) : equipmentState.status === "error" ? (
          <p className="text-sm text-amber-400">{t("sfhistory.equipment.loadError")}</p>
        ) : selectedItem && isRangeReady(range) ? (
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
              <StarRangeSelector
                maxStar={selectedItem.maxStar}
                startStar={range.startStar}
                targetStar={range.targetStar}
                onChange={setRange}
              />
            </div>

            {/* IMPL_PLAN_SH75 §2-1: the conclusion first -- today's expected cost,
                how it compares with the pre-revamp average, until when it holds. */}
            <ConclusionCard
              name={selectedAlias?.itemName ?? selectedItem.itemName}
              startStar={range.startStar}
              targetStar={range.targetStar}
              currentStatus={latestState.status}
              currentExpected={currentExpected}
              currentUpdatedAt={latestState.latestUpdatedAt}
              nextUpdateAt={latestState.nextUpdateAt}
              average={showHistory && stats.count > 0 ? stats.average : null}
              days={showHistory ? comparisonDays(chartSeries, PERIOD_DAYS[period]) : null}
            />

            {pricesReady && !postRevamp ? <UpdateHistory rows={updates} language={language} t={t} /> : null}

            {/* IMPL_PLAN_SH36 §4: states ONLY which ☆ ranges are currently
                price-forming -- no evaluation/warning/recommendation wording
                (plan §1/§6(i)). Renders nothing at all when there is nothing
                forming (`formingBandsNote` is `null`). */}
            {(chartSeries.some((row) => row.forming)) && (
              <p className="text-sm text-slate-400">{t("sfhistory.discoveryHistoryNote")}</p>
            )}
            {formingBandsNote != null ? (
              <p className="text-sm text-slate-400">{formingBandsNote}</p>
            ) : null}

            {/* IMPL_PLAN_SH37 §3/§4: states ONLY which ☆ ranges had a
                leading gap filled and until when -- no evaluation/warning
                wording (plan §4: "事実だけを書く"). Renders nothing when
                nothing was filled for the currently selected span
                (`filledBandNotes` is `[]`, plan §7(h)). A separate block
                from `formingBandsNote` above (plan §4: "両方出る場合に混ざら
                ない") -- one line per group. */}
            {filledBandNotes.length ? (
              <div className="space-y-0.5">
                {filledBandNotes.map((note, index) => (
                  <p key={index} className="text-sm text-slate-400">
                    {note}
                  </p>
                ))}
              </div>
            ) : null}

            {/* IMPL_PLAN_SH75 §2-2/§2-3/§2-6: the comparison period, the width
                card and the chart exist only for ranges that have history from
                before the revamp. */}
            {pricesState.status === "error" ? (
              <div className="sfh-summary-card">
                <p className="py-8 text-center text-sm text-amber-400">{t("sfhistory.chart.loadError")}</p>
              </div>
            ) : !pricesReady ? (
              <div className="sfh-summary-card">
                <p className="py-8 text-center text-sm text-slate-500">{t("sfhistory.loading")}</p>
              </div>
            ) : hasPreRevampHistory ? (
              <>
                <PeriodTabs value={period} onChange={setPeriod} label={t("sfhistory.period.compareLabel")} />
                {latestState.status === "ready" && currentExpected != null && stats.count > 0 ? (
                  <RangeBarCard
                    days={comparisonDays(chartSeries, PERIOD_DAYS[period])}
                    from={chartSeries[0].date}
                    to={chartSeries[chartSeries.length - 1].date}
                    stats={stats}
                    current={currentExpected}
                    percentile={percentile}
                  />
                ) : null}
                <div className="sfh-summary-card">
                  {/* IMPL_PLAN_SH38 §1/§2: `filledBands` (already scoped to the
                      selected range by `buildScreenModel`) shades the matching
                      x-range. IMPL_PLAN_SH75 §2-4: the light-blue line is the
                      pre-revamp history; the blue line exists only to the right
                      of the revamp line (`postRevamp`). */}
                  <SfHistoryChart series={chartSeries} average={stats.average} filledBands={filledBands} postRevamp={postRevamp} />
                </div>
              </>
            ) : (
              <p className="py-2 text-sm text-slate-500">{t("sfhistory.chart.noPreRevamp")}</p>
            )}

            {showPremiumPanel ? (
              <PremiumTable
                table={premiumTable}
                steps={premiumSteps}
                selected={premiumSelected}
                onPick={(rowKey) => {
                  const next = pickForRow(premiumSteps, rowKey);
                  setPremiumPick({ key: premiumKey, lower: next.lower, upper: next.upper });
                }}
              />
            ) : null}

            {/* IMPL_PLAN_SH63 D5: per-star price table below the chart. Reads the
                same `latestState` the current-value card uses (no extra request);
                while it is not ready the existing loading / unavailable strings
                stand in. */}
            <div className="sfh-summary-card">
              <h2 className="text-sm font-semibold text-slate-200">{t("sfhistory.priceTable.title")}</h2>
              {latestState.status === "ready" ? (
                <>
                  {typeof latestState.latestUpdatedAt === "string" ? (
                    <p className="mt-0.5 mb-2 text-xs text-slate-500">
                      {t("sfhistory.summary.currentAsOf", {
                        timestamp: formatTimestamp(latestState.latestUpdatedAt, { locale: language }),
                      })}
                    </p>
                  ) : null}
                  <StepPriceTable
                    prices={premiumChanged ? premiumPrices : latestState.prices}
                    maxStar={selectedItem.maxStar}
                    note={premiumChanged ? t("sfhistory.premium.tableNote") : undefined}
                  />
                </>
              ) : latestState.status === "error" ? (
                <p className="py-4 text-center text-sm text-amber-400">{t("sfhistory.summary.currentUnavailable")}</p>
              ) : (
                <p className="py-4 text-center text-sm text-slate-500">{t("sfhistory.loading")}</p>
              )}
            </div>

            {/* IMPL_PLAN_SH62 D6 (2026-12-10, user decision): the weekday-by-hour
                table is removed from this tab -- the revamped prices move once per
                two weeks and no longer depend on weekday or hour. The component,
                `weekdayStats.js` and the `sfhistory.heatmap.*` strings stay: the
                cube tab still uses them. */}
          </>
        ) : null}
      </main>
    </div>
  );
}
