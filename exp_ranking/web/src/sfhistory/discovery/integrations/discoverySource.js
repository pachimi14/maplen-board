// IMPL_PLAN_SH32 §2 C: fetch wrapper for GET /sf-history/discovery/*. Same
// factory/normalizer shape as ../../integrations/sfHistorySource.js (design
// §5.1's "同型" precedent) -- a separate module rather than extending that
// file, so the existing #/starforce page's own fetch paths stay byte-for-
// -byte untouched (plan §4: "既存の #/starforce は1ピクセルも変えない").
//
// Same base URL / same "stay a CORS simple request" constraint as
// sfHistorySource.js (this is the same backend service, api.lulumi-tools.com
// -- server/sf-history/app.py's own preflight-405 note applies here too: no
// custom headers, GET only).
export const DEFAULT_DISCOVERY_API_BASE = "https://api.lulumi-tools.com";

function toFiniteOrNull(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function toNonEmptyStringOrNull(value) {
  return typeof value === "string" && value ? value : null;
}

/** `/sf-history/discovery/equipment` -> the monitored-group list (plan
 * §5(g): one row per ACTIVE representative -- job-variant aliases are
 * already folded server-side, never a separate row per alias here). */
export function normalizeDiscoveryEquipmentPayload(payload) {
  if (!payload || !Array.isArray(payload.items)) {
    return { ok: false, code: "invalidFormat", items: [] };
  }
  const items = payload.items
    .filter((row) => Number.isInteger(row?.itemId))
    .map((row) => {
      const itemName = typeof row.itemName === "string" && row.itemName ? row.itemName : String(row.itemId);
      const aliases = Array.isArray(row.aliases) && row.aliases.length
        ? row.aliases
            .filter((alias) => Number.isInteger(alias?.itemId))
            .map((alias) => ({
              itemId: alias.itemId,
              itemName: typeof alias.itemName === "string" && alias.itemName ? alias.itemName : String(alias.itemId),
            }))
        : [{ itemId: row.itemId, itemName }];
      return {
        itemId: row.itemId,
        itemName,
        aliasItemIds: Array.isArray(row.aliasItemIds) && row.aliasItemIds.length
          ? row.aliasItemIds.filter((id) => Number.isInteger(id))
          : [row.itemId],
        aliases,
        stepsConsistent: row.stepsConsistent !== false,
        lastScanAt: toNonEmptyStringOrNull(row.lastScanAt),
        // IMPL_PLAN_SH33 follow-up (post-review, (m)): the server now keeps
        // a fully-settled group listed for SF_HISTORY_DISCOVERY_RECENT_DAYS
        // days past deactivation (so its own price table stays reachable)
        // -- `isActive` is how a caller tells that case apart from a still-
        // actively-monitored one. Defaults `true` for a payload that omits
        // it (should not happen against a real server, but never silently
        // mislabels a group "inactive" it has no evidence for).
        isActive: row.isActive !== false,
      };
    });
  return { ok: true, code: "ok", items };
}

/** `/sf-history/discovery/prices?itemId=` -> the ☆1-25 band list for one
 * monitored representative (plan §1/§5(h)/(j)). */
export function normalizeDiscoveryPricesPayload(payload, expectedItemId) {
  const empty = { itemName: null, upgradeCount: 0, observedAt: null, bands: [], cubes: [] };
  if (!payload || payload.itemId !== expectedItemId || !Array.isArray(payload.bands)) {
    return { ok: false, code: "invalidFormat", ...empty };
  }
  const bands = payload.bands
    .filter((band) => Number.isInteger(band?.itemUpgrade))
    .map((band) => ({
      itemUpgrade: band.itemUpgrade,
      price: toFiniteOrNull(band.price),
      step: toNonEmptyStringOrNull(band.step),
      priceAt: toNonEmptyStringOrNull(band.priceAt),
      isDiscovery: band.isDiscovery === true,
      // IMPL_PLAN_SH33 follow-up (post-review): this band's own observed
      // DISCOVERY -> CHANGE flip (discovery.find_transition's 5-minute-poll
      // window) -- null when never observed (still DISCOVERY, or already
      // CHANGE in the very first row ever recorded -- settled before
      // monitoring started). Same field names/shape as
      // normalizeDiscoveryRecentPayload's own windowStart/windowEnd below.
      windowStart: toNonEmptyStringOrNull(band.windowStart),
      windowEnd: toNonEmptyStringOrNull(band.windowEnd),
    }));
  // IMPL_PLAN_SH34 §3/§4: `cubes` is a SEPARATE list (never merged into
  // `bands`) -- not a fixed-length list like `bands` (an item with no
  // recorded cube data at all normalizes to `[]`, which is exactly the
  // signal `DiscoveryCubeTable.jsx` uses to render nothing, plan §4:
  // "キューブが1件も無い装備では、表ごと出さない"). `cubeName` is never
  // translated here (server-resolved, plan §2-2: English in all locales,
  // same as an equipment name) -- a missing/blank one still falls back to
  // the code itself defensively, same discipline `itemName` above uses.
  const cubes = Array.isArray(payload.cubes)
    ? payload.cubes
        .filter((cube) => Number.isInteger(cube?.cubeItemId))
        .map((cube) => ({
          cubeItemId: cube.cubeItemId,
          cubeName: typeof cube.cubeName === "string" && cube.cubeName ? cube.cubeName : String(cube.cubeItemId),
          price: toFiniteOrNull(cube.price),
          step: toNonEmptyStringOrNull(cube.step),
          priceAt: toNonEmptyStringOrNull(cube.priceAt),
          isDiscovery: cube.isDiscovery === true,
          windowStart: toNonEmptyStringOrNull(cube.windowStart),
          windowEnd: toNonEmptyStringOrNull(cube.windowEnd),
        }))
    : [];
  return {
    ok: true,
    code: "ok",
    itemName: toNonEmptyStringOrNull(payload.itemName),
    upgradeCount: Number.isInteger(payload.upgradeCount) ? payload.upgradeCount : bands.length,
    observedAt: toNonEmptyStringOrNull(payload.observedAt),
    bands,
    cubes,
  };
}

/** `/sf-history/discovery/recent[?days=]` -> bands that recently flipped
 * DISCOVERY -> CHANGE (plan §5(k)). */
export function normalizeDiscoveryRecentPayload(payload) {
  if (!payload || !Array.isArray(payload.items)) {
    return { ok: false, code: "invalidFormat", days: null, items: [] };
  }
  const items = payload.items
    .filter((row) => Number.isInteger(row?.itemId) && Number.isInteger(row?.itemUpgrade))
    .map((row) => ({
      itemId: row.itemId,
      itemName: typeof row.itemName === "string" && row.itemName ? row.itemName : String(row.itemId),
      itemUpgrade: row.itemUpgrade,
      windowStart: toNonEmptyStringOrNull(row.windowStart),
      windowEnd: toNonEmptyStringOrNull(row.windowEnd),
    }));
  return { ok: true, code: "ok", days: Number.isInteger(payload.days) ? payload.days : null, items };
}

/** IMPL_PLAN_SH51: `/sf-history/discovery/price-history` -> cross-band
 * snapshots in the same `points[{ date, prices[], ... }]` shape
 * `/sf-history/prices` uses, so `domain/series.js#buildExpectedSeries`
 * consumes `points` unchanged. `prices[i]` stays `null` where the band has
 * no row; the price floor (1e-06) is a REAL number and passes through as
 * one (never nulled). `maxStar` is data-derived server-side (`null` when no
 * band ever rose above the floor). `itemId`/`upgradeCount` are request-echo
 * fields nothing downstream reads (see contract.test.js). */
export function normalizeDiscoveryPriceHistoryPayload(payload, expectedItemId) {
  const empty = { itemName: null, granularityMinutes: null, days: null, startDate: null, endDate: null, maxStar: null, points: [] };
  if (!payload || payload.itemId !== expectedItemId || !Array.isArray(payload.points)) {
    return { ok: false, code: "invalidFormat", ...empty };
  }
  const points = payload.points
    .filter((point) => typeof point?.date === "string" && Array.isArray(point?.prices))
    .map((point) => ({
      date: point.date,
      prices: point.prices.map(toFiniteOrNull),
      steps: typeof point.steps === "string" ? point.steps : "",
    }));
  return {
    ok: true,
    code: "ok",
    itemName: toNonEmptyStringOrNull(payload.itemName),
    granularityMinutes: Number.isInteger(payload.granularityMinutes) ? payload.granularityMinutes : null,
    days: Number.isInteger(payload.days) ? payload.days : null,
    startDate: toNonEmptyStringOrNull(payload.startDate),
    endDate: toNonEmptyStringOrNull(payload.endDate),
    maxStar: Number.isInteger(payload.maxStar) ? payload.maxStar : null,
    points,
  };
}

/** IMPL_PLAN_SH52: `/sf-history/discovery/cube-price-history` -> cross-cube
 * snapshots `points[{ date, cubes[], steps }]` -- the shape
 * `domain/cubeSeries.js#buildCubeSeries` consumes unchanged. `cubes[]` (the
 * `[{ cubeItemId, cubeName }]` list) is the single source of cube order;
 * `points[i].cubes[j]` belongs to `cubes[j]`. A slot stays `null` where that
 * cube has no row; the price floor (1e-06) is a REAL number and passes
 * through as one (never nulled). */
export function normalizeDiscoveryCubePriceHistoryPayload(payload, expectedItemId) {
  const empty = { itemName: null, granularityMinutes: null, days: null, startDate: null, endDate: null, cubes: [], points: [] };
  if (!payload || payload.itemId !== expectedItemId || !Array.isArray(payload.points) || !Array.isArray(payload.cubes)) {
    return { ok: false, code: "invalidFormat", ...empty };
  }
  const cubes = payload.cubes
    .filter((cube) => Number.isInteger(cube?.cubeItemId))
    .map((cube) => ({
      cubeItemId: cube.cubeItemId,
      cubeName: typeof cube.cubeName === "string" && cube.cubeName ? cube.cubeName : String(cube.cubeItemId),
    }));
  if (cubes.length !== payload.cubes.length) {
    // a dropped cube would shift every index after it -- refuse, never misalign
    return { ok: false, code: "invalidFormat", ...empty };
  }
  const points = payload.points
    .filter((point) => typeof point?.date === "string" && Array.isArray(point?.cubes))
    .map((point) => ({
      date: point.date,
      cubes: point.cubes.map(toFiniteOrNull),
      steps: typeof point.steps === "string" ? point.steps : "",
    }));
  return {
    ok: true,
    code: "ok",
    itemName: toNonEmptyStringOrNull(payload.itemName),
    granularityMinutes: Number.isInteger(payload.granularityMinutes) ? payload.granularityMinutes : null,
    days: Number.isInteger(payload.days) ? payload.days : null,
    startDate: toNonEmptyStringOrNull(payload.startDate),
    endDate: toNonEmptyStringOrNull(payload.endDate),
    cubes,
    points,
  };
}

/** IMPL_PLAN_SH57: `/sf-history/discovery/reference-price-history` -> the
 * reference equipment's recent points (same `points[{ date, prices[], steps }]`
 * shape as the price history) plus `reference: { itemId, itemName } | null`
 * (`null` = this item has no reference; `points` is then `[]`). */
export function normalizeDiscoveryReferencePriceHistoryPayload(payload, expectedItemId) {
  const empty = { reference: null, granularityMinutes: null, points: [] };
  if (!payload || payload.itemId !== expectedItemId || !Array.isArray(payload.points)) {
    return { ok: false, code: "invalidFormat", ...empty };
  }
  const reference =
    Number.isInteger(payload.reference?.itemId) && typeof payload.reference?.itemName === "string" && payload.reference.itemName
      ? { itemId: payload.reference.itemId, itemName: payload.reference.itemName }
      : null;
  const points = payload.points
    .filter((point) => typeof point?.date === "string" && Array.isArray(point?.prices))
    .map((point) => ({
      date: point.date,
      prices: point.prices.map(toFiniteOrNull),
      steps: typeof point.steps === "string" ? point.steps : "",
    }));
  return {
    ok: true,
    code: "ok",
    reference,
    granularityMinutes: Number.isInteger(payload.granularityMinutes) ? payload.granularityMinutes : null,
    points,
  };
}

export function createDiscoverySource({
  baseUrl = import.meta.env.VITE_SF_HISTORY_API_BASE || DEFAULT_DISCOVERY_API_BASE,
  fetchImpl = (...args) => fetch(...args),
} = {}) {
  return {
    async loadEquipment({ signal } = {}) {
      try {
        const response = await fetchImpl(`${baseUrl}/sf-history/discovery/equipment`, { signal });
        if (!response.ok) return { ok: false, code: "httpError", items: [] };
        return normalizeDiscoveryEquipmentPayload(await response.json());
      } catch (error) {
        return { ok: false, code: error?.name === "AbortError" ? "aborted" : "networkError", items: [] };
      }
    },

    async loadPrices(itemId, { signal } = {}) {
      const empty = { itemName: null, upgradeCount: 0, observedAt: null, bands: [], cubes: [] };
      try {
        const response = await fetchImpl(`${baseUrl}/sf-history/discovery/prices?itemId=${encodeURIComponent(itemId)}`, { signal });
        if (!response.ok) {
          return { ok: false, code: response.status === 404 ? "notFound" : "httpError", ...empty };
        }
        return normalizeDiscoveryPricesPayload(await response.json(), itemId);
      } catch (error) {
        return { ok: false, code: error?.name === "AbortError" ? "aborted" : "networkError", ...empty };
      }
    },

    /** IMPL_PLAN_SH51: `granularityMinutes`/`days` are sent only when given
     * (the server's own defaults, 15 / 14, apply otherwise). */
    async loadPriceHistory(itemId, { granularityMinutes, days, signal } = {}) {
      const empty = { itemName: null, granularityMinutes: null, days: null, startDate: null, endDate: null, maxStar: null, points: [] };
      const params = [`itemId=${encodeURIComponent(itemId)}`];
      if (Number.isInteger(granularityMinutes)) params.push(`granularityMinutes=${granularityMinutes}`);
      if (Number.isInteger(days)) params.push(`days=${days}`);
      try {
        const response = await fetchImpl(`${baseUrl}/sf-history/discovery/price-history?${params.join("&")}`, { signal });
        if (!response.ok) {
          return { ok: false, code: response.status === 404 ? "notFound" : "httpError", ...empty };
        }
        return normalizeDiscoveryPriceHistoryPayload(await response.json(), itemId);
      } catch (error) {
        return { ok: false, code: error?.name === "AbortError" ? "aborted" : "networkError", ...empty };
      }
    },

    /** IMPL_PLAN_SH52: same request shape as `loadPriceHistory` above. */
    async loadCubePriceHistory(itemId, { granularityMinutes, days, signal } = {}) {
      const empty = { itemName: null, granularityMinutes: null, days: null, startDate: null, endDate: null, cubes: [], points: [] };
      const params = [`itemId=${encodeURIComponent(itemId)}`];
      if (Number.isInteger(granularityMinutes)) params.push(`granularityMinutes=${granularityMinutes}`);
      if (Number.isInteger(days)) params.push(`days=${days}`);
      try {
        const response = await fetchImpl(`${baseUrl}/sf-history/discovery/cube-price-history?${params.join("&")}`, { signal });
        if (!response.ok) {
          return { ok: false, code: response.status === 404 ? "notFound" : "httpError", ...empty };
        }
        return normalizeDiscoveryCubePriceHistoryPayload(await response.json(), itemId);
      } catch (error) {
        return { ok: false, code: error?.name === "AbortError" ? "aborted" : "networkError", ...empty };
      }
    },

    /** IMPL_PLAN_SH57: same request shape as `loadPriceHistory` (granularity
     * only; the server fixes the 24-hour window). */
    async loadReferencePriceHistory(itemId, { granularityMinutes, signal } = {}) {
      const empty = { reference: null, granularityMinutes: null, points: [] };
      const params = [`itemId=${encodeURIComponent(itemId)}`];
      if (Number.isInteger(granularityMinutes)) params.push(`granularityMinutes=${granularityMinutes}`);
      try {
        const response = await fetchImpl(`${baseUrl}/sf-history/discovery/reference-price-history?${params.join("&")}`, { signal });
        if (!response.ok) {
          return { ok: false, code: response.status === 404 ? "notFound" : "httpError", ...empty };
        }
        return normalizeDiscoveryReferencePriceHistoryPayload(await response.json(), itemId);
      } catch (error) {
        return { ok: false, code: error?.name === "AbortError" ? "aborted" : "networkError", ...empty };
      }
    },

    async loadRecent({ days, signal } = {}) {
      const query = Number.isInteger(days) && days > 0 ? `?days=${days}` : "";
      try {
        const response = await fetchImpl(`${baseUrl}/sf-history/discovery/recent${query}`, { signal });
        if (!response.ok) return { ok: false, code: "httpError", days: null, items: [] };
        return normalizeDiscoveryRecentPayload(await response.json());
      } catch (error) {
        return { ok: false, code: error?.name === "AbortError" ? "aborted" : "networkError", days: null, items: [] };
      }
    },
  };
}

export const discoverySource = createDiscoverySource();
