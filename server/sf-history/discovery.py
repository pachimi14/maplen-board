"""IMPL_PLAN_SH32: DISCOVERY (bonus period) detection/parsing helpers.

Pure functions only -- no network, no SQLite, no filesystem -- so this module
is directly unit-testable offline (`tests/test_discovery.py`). The I/O
(`scripts/scan_discovery.py` Component A, `scripts/poll_discovery.py`
Component B, `app.py`'s `/sf-history/discovery/*` routes Component C) all
import this and `db.py`'s new `sf_discovery_*` accessors, but this file
itself never touches either.

Source shape (plan §0 F1/F4, confirmed live 2026-08-15 -- see the completion
report): the official Open API `dynamicprice` response's
`data.currentPrices.starforce` is a string-keyed object, star 0..24
currently, each entry:

    {"currentPrice": {"price": "...", "startDate": ..., "endDate": ...,
                       "createDate": ..., "step": "STEP_TYPE_DISCOVERY"
                                                  | "STEP_TYPE_CHANGE"},
     "previousPrice": {...same shape...} | absent}

`step` is the ground truth for "is this band in a DISCOVERY (bonus) period
right now" (F1) -- price is NOT a usable proxy (F5: DISCOVERY prices are not
monotonic). This module never assumes the key set is exactly 0..24 (plan §5
condition (b) failure mode / IMPL_PLAN_SH23 precedent): any key that parses
as `int` is kept, `UPGRADE_COUNT`/`JUDGE_UPGRADE_COUNT` only bound what is
*read out* into the fixed-length lists this module returns.
"""

from __future__ import annotations

from typing import Any

# plan §1: judgment range (itemUpgrade 0..21, i.e. ☆1..22) is narrower than
# display range (itemUpgrade 0..24, i.e. ☆1..25) -- ☆23-25 are real bands
# (itemUpgrade 22..24 DO exist, F10) but are deliberately excluded from the
# "is this equipment worth monitoring" judgment (§1: "まだ誰も到達していない
# だけで、新装備かどうかと無関係"), never from the price *display* once an
# equipment IS monitored (§1 table, §5(h)).
UPGRADE_COUNT = 25  # itemUpgrade 0..24 -- display range (§1)
JUDGE_UPGRADE_COUNT = 22  # itemUpgrade 0..21 -- judgment range (§1)

DISCOVERY_STEP = "STEP_TYPE_DISCOVERY"
CHANGE_STEP = "STEP_TYPE_CHANGE"

# Same conversion this codebase already applies to this exact upstream
# endpoint's `price` field (fetch_latest.py's `PRICE_DIVISOR` /
# `parse_openapi_payload`) -- duplicated here as a constant, not re-derived,
# so both modules stay in obvious lockstep if it is ever revisited. Do NOT
# apply this to `sf_price_history_hourly`/`_4h`'s `end_price` -- that is a
# different upstream field, already unconverted-scale (schema.sql's comment).
PRICE_DIVISOR = 1e18


class InvalidDynamicPricePayload(ValueError):
    """Raised when a `dynamicprice` response has no usable `starforce` map."""


def _starforce_map(payload: dict[str, Any]) -> dict[str, Any]:
    data = payload.get("data")
    if not isinstance(data, dict):
        data = payload
    current_prices = data.get("currentPrices")
    starforce = current_prices.get("starforce") if isinstance(current_prices, dict) else None
    if not isinstance(starforce, dict) or not starforce:
        raise InvalidDynamicPricePayload("payload missing data.currentPrices.starforce")
    return starforce


def _numbered_entries(starforce: dict[str, Any]) -> list[tuple[int, Any]]:
    numbered: list[tuple[int, Any]] = []
    for key, entry in starforce.items():
        try:
            numbered.append((int(key), entry))
        except (TypeError, ValueError):
            continue
    numbered.sort(key=lambda pair: pair[0])
    return numbered


def parse_dynamicprice_steps(payload: dict[str, Any]) -> list[str | None]:
    """The `step` of every band's CURRENT price, as a fixed-length
    `UPGRADE_COUNT` (25) list (index = itemUpgrade). `None` where the band is
    missing, unparseable, or out of `[0, UPGRADE_COUNT)`.

    This is what Component A's scan reads to judge/record a snapshot -- it
    never looks at `price` (F5: not a usable proxy).
    """
    starforce = _starforce_map(payload)
    steps: list[str | None] = [None] * UPGRADE_COUNT
    for upgrade, entry in _numbered_entries(starforce):
        if not (0 <= upgrade < UPGRADE_COUNT):
            continue
        current = entry.get("currentPrice") if isinstance(entry, dict) else None
        if isinstance(current, dict):
            step = current.get("step")
            steps[upgrade] = step if isinstance(step, str) else None
    return steps


def _point_from_entry(entry: dict[str, Any] | None) -> dict[str, Any] | None:
    if not isinstance(entry, dict):
        return None
    raw_price = entry.get("price")
    step = entry.get("step")
    if raw_price is None or not isinstance(step, str):
        return None
    try:
        price = float(raw_price) / PRICE_DIVISOR
    except (TypeError, ValueError):
        return None
    price_at = entry.get("startDate")
    return {
        "priceAt": price_at if isinstance(price_at, str) and price_at else None,
        "endAt": entry.get("endDate") if isinstance(entry.get("endDate"), str) else None,
        "price": price,
        "step": step,
    }


def _points_for_entry(entry: dict[str, Any] | None) -> list[dict[str, Any]]:
    """The CURRENT + (distinct) PREVIOUS point pair for one band/cube entry
    -- shared by `parse_dynamicprice_points` and (IMPL_PLAN_SH34)
    `parse_dynamicprice_cube_points`, both of which read the identical
    `{currentPrice, previousPrice}` entry shape, just from a different map
    (`starforce` vs `potential`, G1: same 2-value `step`)."""
    if not isinstance(entry, dict):
        return []
    points: list[dict[str, Any]] = []
    current_point = _point_from_entry(entry.get("currentPrice"))
    if current_point is not None and current_point["priceAt"] is not None:
        points.append(current_point)
    previous_point = _point_from_entry(entry.get("previousPrice"))
    if (
        previous_point is not None
        and previous_point["priceAt"] is not None
        and previous_point["priceAt"] != (current_point or {}).get("priceAt")
    ):
        points.append(previous_point)
    return points


def parse_dynamicprice_points(payload: dict[str, Any]) -> dict[int, list[dict[str, Any]]]:
    """Component B's read: for every band (itemUpgrade -> points), both the
    `currentPrice` and `previousPrice` windows (plan §2 B: "1回で2点得られる"
    -- "同じ (itemId, itemUpgrade, startDate) は1行" is enforced by the
    caller's upsert, not here). A point missing `priceAt` (no usable
    `startDate`) is dropped -- it can never form a upsert key.

    Bands with neither a usable current nor previous point are simply absent
    from the returned dict (never an empty list) -- callers should treat a
    missing key as "nothing to write for this band this poll".
    """
    starforce = _starforce_map(payload)
    result: dict[int, list[dict[str, Any]]] = {}
    for upgrade, entry in _numbered_entries(starforce):
        if not (0 <= upgrade < UPGRADE_COUNT) or not isinstance(entry, dict):
            continue
        points = _points_for_entry(entry)
        if points:
            result[upgrade] = points
    return result


# --- IMPL_PLAN_SH34 §2-2 (revised, 統括 2026-08-17): cube (potential) display
# names -- a static 6-entry table, NOT resolved via Navigator metadata (that
# design was retracted as over-engineering for a set the user judged will
# not grow: "キューブは6種しかありません...将来増える前提で組む必要はない").
# Confirmed live via the official Open API (2026-08-16 probe, item 1004811):
# `data.currentPrices.potential` is keyed by exactly these 6 cube itemIds.
CUBE_NAMES: dict[int, str] = {
    2711000: "Occult Cube",
    2730000: "Bonus Occult Cube",
    5062009: "Red Cube",
    5062010: "Black Cube",
    5062500: "Bonus Potential Cube",
    5062503: "White Cube",
}


def cube_display_name(cube_item_id: int) -> str:
    """This cube's display name, or -- plan §2-2's one remaining fallback --
    the code itself (stringified) if `cube_item_id` is not in `CUBE_NAMES`.
    Never a guessed/derived name: this is the "画面を壊さないための1行", not
    an attempt to support an unknown cube's name."""
    return CUBE_NAMES.get(cube_item_id, str(cube_item_id))


def parse_dynamicprice_cube_points(payload: dict[str, Any]) -> dict[int, list[dict[str, Any]]]:
    """IMPL_PLAN_SH34 §2-1 Component B: the `potential` sibling of
    `parse_dynamicprice_points`, keyed by CUBE itemId (e.g. 2711000) rather
    than itemUpgrade -- `data.currentPrices.potential` is itself keyed by
    each cube's own itemId (string-formatted), with the identical
    `{currentPrice, previousPrice}` shape `starforce` entries have (G1).

    Unlike `_starforce_map`, a MISSING/malformed `potential` map is not an
    error here -- returns `{}` -- this read is purely additive (G6: a field
    this codebase's `poll_discovery.py` already receives on every
    `dynamicprice` response but has always discarded), so it must never make
    the existing `starforce` parse fail or `poll_discovery.py` abort.
    """
    data = payload.get("data")
    if not isinstance(data, dict):
        data = payload
    current_prices = data.get("currentPrices")
    potential = current_prices.get("potential") if isinstance(current_prices, dict) else None
    if not isinstance(potential, dict):
        return {}

    result: dict[int, list[dict[str, Any]]] = {}
    for key, entry in potential.items():
        try:
            cube_item_id = int(key)
        except (TypeError, ValueError):
            continue
        points = _points_for_entry(entry)
        if points:
            result[cube_item_id] = points
    return result


def pick_representative_item(items: list[dict[str, Any]]) -> dict[str, Any] | None:
    """★2026-08-15 VPS fix (統括 検収差し戻し): the SAME rule as
    maplenEnhancebot's `item_catalog.py::pick_representative_item` ("Pick the
    item with the highest weekly enhancement count") -- re-implemented here,
    not imported, because `server/sf-history/` is deployed to the VPS on its
    own (`/home/botuser/apps/lulumi-tools-sf-history/`), with no
    maplenEnhancebot checkout alongside it. `scripts/scan_discovery.py` used
    to `import item_catalog` for exactly this one-line rule and crashed on
    the VPS with `ModuleNotFoundError` the moment it ran there -- a rule this
    small (plan §2 A-1: "別の規則を発明しない", satisfied here by copying the
    *same* rule text, not inventing a different one) is not worth a
    cross-repo runtime dependency.

    One addition beyond maplenEnhancebot's version: a DETERMINISTIC tie-break
    (ascending `itemId`) when `weekCount` ties. Plain `max()` (what
    maplenEnhancebot's own one-liner uses) returns whichever tied candidate
    the input happens to list first -- fine for that script's one-shot
    catalog generation, but not here: `representative_item_id` is meant to
    stay FIXED once chosen (commit 6dd4966's fix), so the pick itself must
    not depend on the API's arbitrary same-count ordering (plan §5(v)).
    """
    if not items:
        return None
    return min(items, key=lambda item: (-int(item.get("weekCount") or 0), int(item["itemId"])))


def is_monitored(steps: list[str | None]) -> bool:
    """plan §1: does this item have a DISCOVERY band in the JUDGE range
    (itemUpgrade 0..21)? ☆23-25 (itemUpgrade 22..24) are never consulted --
    §5(c)'s accept criterion.
    """
    return any(steps[i] == DISCOVERY_STEP for i in range(min(JUDGE_UPGRADE_COUNT, len(steps))))


def steps_consistent(member_steps: dict[int, list[str | None]]) -> bool:
    """plan §2 A-1: does every group member's full (display-range, 0..24)
    step list match every other member's, band for band? An empty/singleton
    input is trivially consistent.

    This checks the FULL display range (not just the judge range) -- a
    mismatch anywhere in 0..24 is exactly the "F7 stopped holding" signal
    IMPL_PLAN_SH32 §2 A-1 wants detected, even if it happens to fall in a
    band that judgment itself ignores.
    """
    lists = list(member_steps.values())
    if len(lists) <= 1:
        return True
    first = lists[0]
    return all(candidate == first for candidate in lists[1:])


# --- IMPL_PLAN_SH36 §3: unformed-band (still price-forming) handling -------
# `bands` below is always `db.latest_discovery_bands_for_item`'s own shape
# (item_upgrade -> {"price", "step", ...}) -- these two functions are pure
# (no I/O), so they are directly unit-testable, and are the ONE place that
# decides "is this band forming" for both `app.py`'s `/sf-history/prices`
# fill and (indirectly, via `db.max_star_by_item`) maxStar. Judgment is
# always by `step` (plan §3/§6(e): "判定は step で。価格のしきい値で判定し
# ない") -- a band whose current price happens to read as a degenerate
# placeholder (e.g. `0.000001`, observed for bands beyond an item's real
# reachable cap) is still treated exactly the same as any other DISCOVERY
# band: neither function here inspects `price` to decide anything, only to
# read it out once `step` has already answered "is this forming". Not
# limited to any specific item (plan §6(e): "将来どの装備でも同じ経路で動く
# こと") -- both take a plain `bands` dict, never an itemId.


def forming_band_current_prices(
    bands: dict[int, dict[str, Any]], *, upgrade_count: int
) -> dict[int, float]:
    """Every band (within ``[0, upgrade_count)``) whose CURRENT step is
    DISCOVERY, mapped to its own CURRENT (real, upstream-reported) price --
    IMPL_PLAN_SH36 §3: "履歴のある帯は実履歴、履歴の無い帯は現在価格を全期間
    の定数として使う" starts here (the "現在価格" side). A band absent from
    ``bands`` (never polled) is simply absent from the result -- never
    guessed at.
    """
    return {
        upgrade: band["price"]
        for upgrade, band in bands.items()
        if (
            0 <= upgrade < upgrade_count
            and band.get("step") == DISCOVERY_STEP
            and band.get("price") is not None
        )
    }


def forming_star_ranges(
    bands: dict[int, dict[str, Any]], *, upgrade_count: int
) -> list[tuple[int, int]]:
    """Contiguous ☆ (1-based, ``itemUpgrade + 1``) ranges currently in a
    DISCOVERY (price-forming) period, restricted to ``itemUpgrade <
    upgrade_count`` -- IMPL_PLAN_SH36 §4: the ``formingBands`` note's own
    data source (e.g. ``[(1, 10), (20, 22)]`` for "☆1〜10 / ☆20〜22").
    Returns ``[]`` when nothing is forming within range (plan §4/§6(h): "形成
    中の帯が無ければ出ない" is a frontend concern this empty list enables).
    """
    forming_upgrades = sorted(
        upgrade
        for upgrade, band in bands.items()
        if 0 <= upgrade < upgrade_count and band.get("step") == DISCOVERY_STEP
    )
    ranges: list[tuple[int, int]] = []
    for upgrade in forming_upgrades:
        star = upgrade + 1
        if ranges and ranges[-1][1] == star - 1:
            ranges[-1] = (ranges[-1][0], star)
        else:
            ranges.append((star, star))
    return ranges


def find_transition(rows: list[tuple[str, str]]) -> tuple[str, str] | None:
    """Given one band's `(price_at, step)` rows (ANY order), find the DISCOVERY
    -> CHANGE flip: the LAST `price_at` (chronologically) that was still
    DISCOVERY, and the FIRST `price_at` after it that is CHANGE (plan §5(f)).

    Returns `(last_discovery_price_at, first_change_price_at)` -- the
    5-minute-poll uncertainty window plan §2 B insists on keeping explicit
    ("遷移の時刻は「5分の幅」までしか特定できない") -- or `None` if no such
    flip is present in `rows` (still fully DISCOVERY, fully CHANGE from the
    first row we ever saw, or too little data). Relies on `price_at` sorting
    lexicographically the same as chronologically (fixed-width ISO8601 UTC
    "...Z", same assumption `aggregate.compute_buckets` already makes).
    """
    ordered = sorted(rows, key=lambda row: row[0])
    last_discovery_at: str | None = None
    for price_at, step in ordered:
        if step == DISCOVERY_STEP:
            last_discovery_at = price_at
        elif step == CHANGE_STEP and last_discovery_at is not None:
            return (last_discovery_at, price_at)
    return None


# --- IMPL_PLAN_SH51: price-history read helpers (pure) -----------------------

# The price floor the upstream dynamic-price decay bottoms out at. It is a REAL
# price (a band nobody enhances decays continuously down to it -- plan §0.2
# fact 3), never a missing-data marker: it is returned as a number, never
# collapsed to null. The ONE definition -- app.py / db.py import it from here.
PRICE_FLOOR = 1e-06

# One char per band in a price-history point's `steps` string.
STEP_CODE_DISCOVERY = "D"
STEP_CODE_CHANGE = "C"
STEP_CODE_MISSING = "-"

# Allow-list (never an arbitrary integer: the response size / compute cost of
# an arbitrary granularity would be unbounded -- plan §3).
PRICE_HISTORY_GRANULARITIES = (5, 15, 60)
PRICE_HISTORY_DEFAULT_GRANULARITY = 15
PRICE_HISTORY_DEFAULT_DAYS = 14
PRICE_HISTORY_MAX_DAYS = 180

# IMPL_PLAN_SH57 D2: the ONE place the "new equipment -> reference equipment"
# mapping lives (the web never holds it). Key = a monitored representative
# itemId; value = the reference equipment whose 5-minute prices are recorded
# alongside it. 1032241 is the representative of the group that contains
# Will o' the Wisps (1032136).
REFERENCE_ITEMS: dict[int, dict[str, Any]] = {
    1032330: {"itemId": 1032241, "itemName": "Will o' the Wisps"},
}
REFERENCE_RETENTION_DAYS = 14
REFERENCE_WINDOW_HOURS = 48


def step_code(step: str) -> str:
    """'D' / 'C' for the two known step types. An unknown step is raised, never
    guessed (plan §5 stop condition 3)."""
    if step == DISCOVERY_STEP:
        return STEP_CODE_DISCOVERY
    if step == CHANGE_STEP:
        return STEP_CODE_CHANGE
    raise ValueError(f"unknown discovery step type: {step!r}")


def _price_at_epoch_minutes(price_at: str) -> int:
    from datetime import datetime, timezone

    parsed = datetime.strptime(price_at, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    return int(parsed.timestamp() // 60)


def select_bucket_representatives(price_ats: list[str], granularity_minutes: int) -> list[str]:
    """Reduce a list of REAL `price_at` timestamps to one per
    `granularity_minutes` bucket: the NEWEST `price_at` inside each bucket
    (same "latest row in the bucket" rule as `aggregate.py`). The returned
    values are always members of `price_ats` -- no rounded/invented time.
    Ascending order. Buckets are aligned to the epoch (UTC)."""
    newest: dict[int, str] = {}
    for price_at in price_ats:
        bucket = _price_at_epoch_minutes(price_at) // granularity_minutes
        current = newest.get(bucket)
        if current is None or price_at > current:
            newest[bucket] = price_at
    return sorted(newest.values())
