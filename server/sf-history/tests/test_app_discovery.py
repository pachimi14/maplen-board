from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest
from starlette.requests import Request

import app as app_module
import db

ROOT = Path(__file__).resolve().parents[1]
CONTRACT = json.loads((ROOT / "contract" / "response_fields.json").read_text(encoding="utf-8"))


def _request() -> Request:
    return Request(
        {"type": "http", "method": "GET", "path": "/", "raw_path": b"/", "headers": [], "app": app_module.app}
    )


@pytest.fixture()
def _env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    db_path = tmp_path / "x.sqlite"
    conn = db.connect(db_path)
    db.apply_schema(conn)
    conn.close()
    monkeypatch.setenv("SF_HISTORY_DB_PATH", str(db_path))
    return db_path


def _seed_group(
    db_path: Path,
    *,
    representative_item_id: int = 1004808,
    is_active: bool = True,
    equip_part_type: str = "CAP",
    now: str = "2026-08-15T00:00:00Z",
) -> None:
    # ★2026-08-15 fix: `equip_part_type` is part of the group's real identity
    # (schema.sql's partial unique index) -- a caller seeding more than one
    # ACTIVE group in the same test must pass distinct values, or the second
    # insert raises sqlite3.IntegrityError (exactly the guard rail
    # docs/reports/SH32_DISCOVERY.md's fix section describes).
    #
    # IMPL_PLAN_SH33 follow-up: `now` is now overridable (default unchanged)
    # -- `last_scan_at` doubles as the deactivation timestamp for an inactive
    # row (db.list_visible_discovery_monitored_groups's own docstring), so
    # tests of that 30-day visibility window need to control it directly.
    conn = db.connect(db_path)
    db.upsert_discovery_monitored_group(
        conn,
        representative_item_id=representative_item_id,
        item_name="Arcane Umbra Knight Hat",
        equip_level_type="RANGE_200_TO_209",
        equip_type="BOSS_ARCANE_UMBRA_SET",
        equip_part_type=equip_part_type,
        alias_item_ids=[representative_item_id, representative_item_id + 1],
        aliases=[
            {"itemId": representative_item_id, "itemName": "Arcane Umbra Knight Hat"},
            {"itemId": representative_item_id + 1, "itemName": "Arcane Umbra Mage Hat"},
        ],
        steps_consistent=True,
        is_active=is_active,
        now=now,
    )
    conn.close()


# --- discovery_equipment: (g) 3 rows, never aliases as their own rows -------
# IMPL_PLAN_SH33 follow-up (post-review): (m) a group deactivated (all bands
# settled) stays listed for SF_HISTORY_DISCOVERY_RECENT_DAYS (default 30)
# days, so its own transition-time table in discovery_prices stays
# reachable -- only a group deactivated LONGER ago than that actually drops
# out of the list.


def test_discovery_equipment_lists_active_groups(_env: Path) -> None:
    _seed_group(_env, representative_item_id=1004808, is_active=True, equip_part_type="CAP")
    _seed_group(_env, representative_item_id=1053063, is_active=True, equip_part_type="CLOTHES")

    response = app_module.discovery_equipment(_request())
    body = json.loads(response.body)
    assert {item["itemId"] for item in body["items"]} == {1004808, 1053063}
    assert set(body.keys()) == set(CONTRACT["discoveryEquipment"]["root"])
    for item in body["items"]:
        assert set(item.keys()) == set(CONTRACT["discoveryEquipment"]["item"])
        assert item["isActive"] is True


def test_discovery_equipment_keeps_a_recently_deactivated_group_visible(_env: Path) -> None:
    """(m): a group whose bands all settled 5 days ago (well within the
    30-day default) is still listed -- and reports isActive: False so a
    caller can tell it apart from a still-active one."""
    now = datetime.now(timezone.utc)
    recent_deactivation = (now - timedelta(days=5)).strftime("%Y-%m-%dT%H:%M:%SZ")
    _seed_group(_env, representative_item_id=1004808, is_active=True, equip_part_type="CAP")
    _seed_group(_env, representative_item_id=1053063, is_active=False, equip_part_type="CLOTHES", now=recent_deactivation)

    response = app_module.discovery_equipment(_request())
    body = json.loads(response.body)
    is_active_by_id = {item["itemId"]: item["isActive"] for item in body["items"]}
    assert is_active_by_id == {1004808: True, 1053063: False}
    for item in body["items"]:
        assert set(item.keys()) == set(CONTRACT["discoveryEquipment"]["item"])


def test_discovery_equipment_drops_a_group_deactivated_long_ago(_env: Path) -> None:
    """(m)'s other half: a group deactivated 200 days ago (well outside the
    30-day default) has fallen out of the visibility window -- this is the
    ORIGINAL "only active groups" behavior, still true past the window."""
    now = datetime.now(timezone.utc)
    old_deactivation = (now - timedelta(days=200)).strftime("%Y-%m-%dT%H:%M:%SZ")
    _seed_group(_env, representative_item_id=1004808, is_active=True, equip_part_type="CAP")
    _seed_group(_env, representative_item_id=9999999, is_active=False, equip_part_type="SHOULDER", now=old_deactivation)

    response = app_module.discovery_equipment(_request())
    body = json.loads(response.body)
    assert {item["itemId"] for item in body["items"]} == {1004808}


def test_discovery_equipment_empty_when_nothing_monitored(_env: Path) -> None:
    response = app_module.discovery_equipment(_request())
    body = json.loads(response.body)
    assert body["items"] == []


# --- discovery_prices: (h) 25 bands + isDiscovery badge, (j) observedAt ----


def test_discovery_prices_returns_25_bands_with_discovery_badges(_env: Path) -> None:
    _seed_group(_env, representative_item_id=1053063)
    conn = db.connect(_env)
    # Suit-like pattern from the real 2026-08-15 probe: bands 10-13 and 15
    # CHANGE, everything else DISCOVERY.
    change_bands = {10, 11, 12, 13, 15}
    for upgrade in range(25):
        step = "STEP_TYPE_CHANGE" if upgrade in change_bands else "STEP_TYPE_DISCOVERY"
        db.upsert_discovery_price_points(
            conn, 1053063, upgrade,
            [{"priceAt": "2026-08-15T09:28:00Z", "endAt": "2026-08-15T09:29:00Z", "price": 1.0, "step": step}],
            "2026-08-15T09:28:05Z",
        )
    conn.close()

    response = app_module.discovery_prices(_request(), itemId="1053063")
    body = json.loads(response.body)
    assert set(body.keys()) == set(CONTRACT["discoveryPrices"]["root"])
    assert len(body["bands"]) == 25
    assert body["observedAt"] == "2026-08-15T09:28:05Z"

    no_badge_bands = {b["itemUpgrade"] for b in body["bands"] if not b["isDiscovery"]}
    assert no_badge_bands == change_bands
    for band in body["bands"]:
        assert set(band.keys()) == set(CONTRACT["discoveryPrices"]["band"])
    # (k)'s "settled before monitoring started" case: every band here has
    # exactly ONE recorded row (no DISCOVERY row ever seen before it), so
    # NONE of them -- including the "CHANGE" ones -- has an observed flip.
    assert all(b["windowStart"] is None and b["windowEnd"] is None for b in body["bands"])


# --- discovery_prices: IMPL_PLAN_SH33 follow-up -- per-band windowStart/
# windowEnd (post-review, "SF内の帯がいつ形成済みに変わったのか") ----------


def test_discovery_prices_reports_the_observed_transition_for_a_settled_band(_env: Path) -> None:
    """(k): a band that recorded DISCOVERY, then CHANGE, carries that
    observed flip's window -- reusing discovery.find_transition, same
    5-minute-poll uncertainty window as discovery_recent's windowStart/
    windowEnd (plan §2 B: never a single invented instant)."""
    _seed_group(_env, representative_item_id=1053063)
    conn = db.connect(_env)
    db.upsert_discovery_price_points(
        conn, 1053063, 3,
        [
            {"priceAt": "2026-08-14T10:00:00Z", "endAt": None, "price": 1.0, "step": "STEP_TYPE_DISCOVERY"},
            {"priceAt": "2026-08-14T10:05:00Z", "endAt": None, "price": 1.0, "step": "STEP_TYPE_CHANGE"},
        ],
        "2026-08-14T10:05:05Z",
    )
    # A still-DISCOVERY band, for contrast in the same response.
    db.upsert_discovery_price_points(
        conn, 1053063, 4,
        [{"priceAt": "2026-08-15T09:28:00Z", "endAt": None, "price": 1.0, "step": "STEP_TYPE_DISCOVERY"}],
        "2026-08-15T09:28:05Z",
    )
    conn.close()

    response = app_module.discovery_prices(_request(), itemId="1053063")
    body = json.loads(response.body)
    band3 = next(b for b in body["bands"] if b["itemUpgrade"] == 3)
    band4 = next(b for b in body["bands"] if b["itemUpgrade"] == 4)
    assert band3["windowStart"] == "2026-08-14T10:00:00Z"
    assert band3["windowEnd"] == "2026-08-14T10:05:00Z"
    # (j): a band still in DISCOVERY (never transitioned) is null, not a
    # guess.
    assert band4["windowStart"] is None
    assert band4["windowEnd"] is None


def test_discovery_prices_never_polled_band_has_null_window(_env: Path) -> None:
    """(j): a band Component B has never polled at all is also null (never
    invents a window for data that does not exist)."""
    _seed_group(_env, representative_item_id=1004808)
    response = app_module.discovery_prices(_request(), itemId="1004808")
    body = json.loads(response.body)
    assert all(b["windowStart"] is None and b["windowEnd"] is None for b in body["bands"])


# --- discovery_prices: IMPL_PLAN_SH34 §3 -- cubes (potential) ----------------


def test_discovery_prices_cubes_is_empty_when_no_cube_data_recorded(_env: Path) -> None:
    """(g): "キューブが1件も無い装備では、表ごと出さない" -- the API's own
    contribution to that is an empty `cubes` array (never a placeholder
    row), regardless of how many SF bands are recorded."""
    _seed_group(_env, representative_item_id=1004808)
    conn = db.connect(_env)
    db.upsert_discovery_price_points(
        conn, 1004808, 0,
        [{"priceAt": "2026-08-15T09:28:00Z", "endAt": None, "price": 1.0, "step": "STEP_TYPE_DISCOVERY"}],
        "2026-08-15T09:28:05Z",
    )
    conn.close()

    response = app_module.discovery_prices(_request(), itemId="1004808")
    body = json.loads(response.body)
    assert body["cubes"] == []
    assert set(body.keys()) == set(CONTRACT["discoveryPrices"]["root"])


def test_discovery_prices_includes_cubes_with_resolved_names_in_code_order(_env: Path) -> None:
    """(d)/(e)/(j): known cube codes resolve to their display name, sorted
    by cube_item_id ascending (no invented ranking); an unrecognized code
    (a hypothetical 7th cube) falls back to the code itself."""
    _seed_group(_env, representative_item_id=1004808)
    conn = db.connect(_env)
    for cube_item_id, step in [(5062503, "STEP_TYPE_CHANGE"), (2711000, "STEP_TYPE_DISCOVERY"), (9999999, "STEP_TYPE_DISCOVERY")]:
        db.upsert_discovery_cube_price_points(
            conn, 1004808, cube_item_id,
            [{"priceAt": "2026-08-16T15:09:00Z", "endAt": None, "price": 1.0, "step": step}],
            "2026-08-16T15:09:05Z",
        )
    conn.close()

    response = app_module.discovery_prices(_request(), itemId="1004808")
    body = json.loads(response.body)
    for cube in body["cubes"]:
        assert set(cube.keys()) == set(CONTRACT["discoveryPrices"]["cube"])
    assert [c["cubeItemId"] for c in body["cubes"]] == [2711000, 5062503, 9999999]  # (j): code order
    names_by_id = {c["cubeItemId"]: c["cubeName"] for c in body["cubes"]}
    assert names_by_id[2711000] == "Occult Cube"
    assert names_by_id[5062503] == "White Cube"
    assert names_by_id[9999999] == "9999999"  # (d): unknown code falls back to the code itself
    is_discovery_by_id = {c["cubeItemId"]: c["isDiscovery"] for c in body["cubes"]}
    assert is_discovery_by_id == {2711000: True, 5062503: False, 9999999: True}


def test_discovery_prices_cube_windowStart_windowEnd_null_when_never_transitioned(_env: Path) -> None:
    """(e): with the current real data, no cube has ever shown an observed
    DISCOVERY -> CHANGE flip, so this is exactly the every-cube-null
    fixture (same discipline as the SF band equivalent above)."""
    _seed_group(_env, representative_item_id=1004808)
    conn = db.connect(_env)
    db.upsert_discovery_cube_price_points(
        conn, 1004808, 2711000,
        [{"priceAt": "2026-08-16T15:09:00Z", "endAt": None, "price": 1.0, "step": "STEP_TYPE_DISCOVERY"}],
        "2026-08-16T15:09:05Z",
    )
    conn.close()

    response = app_module.discovery_prices(_request(), itemId="1004808")
    body = json.loads(response.body)
    assert all(c["windowStart"] is None and c["windowEnd"] is None for c in body["cubes"])


def test_discovery_prices_cube_reports_the_observed_transition_for_a_settled_cube(_env: Path) -> None:
    """(e)'s other half: a cube that DID show a recorded flip carries it,
    reusing discovery.find_transition (plan §3: same mechanism as SF)."""
    _seed_group(_env, representative_item_id=1004808)
    conn = db.connect(_env)
    db.upsert_discovery_cube_price_points(
        conn, 1004808, 5062010,
        [
            {"priceAt": "2026-08-14T10:00:00Z", "endAt": None, "price": 1.0, "step": "STEP_TYPE_DISCOVERY"},
            {"priceAt": "2026-08-14T10:05:00Z", "endAt": None, "price": 1.0, "step": "STEP_TYPE_CHANGE"},
        ],
        "2026-08-14T10:05:05Z",
    )
    conn.close()

    response = app_module.discovery_prices(_request(), itemId="1004808")
    body = json.loads(response.body)
    cube = next(c for c in body["cubes"] if c["cubeItemId"] == 5062010)
    assert cube["windowStart"] == "2026-08-14T10:00:00Z"
    assert cube["windowEnd"] == "2026-08-14T10:05:00Z"


def test_discovery_prices_404_for_unknown_item(_env: Path) -> None:
    response = app_module.discovery_prices(_request(), itemId="42")
    assert response.status_code == 404


def test_discovery_prices_400_for_non_integer_item_id(_env: Path) -> None:
    response = app_module.discovery_prices(_request(), itemId="abc")
    assert response.status_code == 400


def test_discovery_prices_bands_are_null_when_never_polled(_env: Path) -> None:
    """A group Component A just folded but Component B has not polled yet --
    must not crash, and observedAt must be null (§5(j): never invent it)."""
    _seed_group(_env, representative_item_id=1004808)
    response = app_module.discovery_prices(_request(), itemId="1004808")
    body = json.loads(response.body)
    assert body["observedAt"] is None
    assert all(b["price"] is None and b["step"] is None for b in body["bands"])


# --- discovery_recent: (k) 30-day default, configurable ----------------------


def test_discovery_recent_defaults_to_30_days(_env: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("SF_HISTORY_DISCOVERY_RECENT_DAYS", raising=False)
    _seed_group(_env, representative_item_id=1004808)
    now = datetime.now(timezone.utc)
    recent_discovery_at = (now - timedelta(days=5)).strftime("%Y-%m-%dT%H:%M:%SZ")
    recent_change_at = (now - timedelta(days=4)).strftime("%Y-%m-%dT%H:%M:%SZ")
    old_discovery_at = (now - timedelta(days=200)).strftime("%Y-%m-%dT%H:%M:%SZ")
    old_change_at = (now - timedelta(days=199)).strftime("%Y-%m-%dT%H:%M:%SZ")

    conn = db.connect(_env)
    db.upsert_discovery_price_points(
        conn, 1004808, 0,
        [
            {"priceAt": recent_discovery_at, "endAt": None, "price": 1.0, "step": "STEP_TYPE_DISCOVERY"},
            {"priceAt": recent_change_at, "endAt": None, "price": 1.0, "step": "STEP_TYPE_CHANGE"},
        ],
        recent_change_at,
    )
    db.upsert_discovery_price_points(
        conn, 1004808, 1,
        [
            {"priceAt": old_discovery_at, "endAt": None, "price": 1.0, "step": "STEP_TYPE_DISCOVERY"},
            {"priceAt": old_change_at, "endAt": None, "price": 1.0, "step": "STEP_TYPE_CHANGE"},
        ],
        old_change_at,
    )
    conn.close()

    response = app_module.discovery_recent(_request())
    body = json.loads(response.body)
    assert body["days"] == 30
    assert set(body.keys()) == set(CONTRACT["discoveryRecent"]["root"])
    assert [item["itemUpgrade"] for item in body["items"]] == [0]  # only the 5-day-ago flip
    for item in body["items"]:
        assert set(item.keys()) == set(CONTRACT["discoveryRecent"]["item"])
        assert item["itemName"] == "Arcane Umbra Knight Hat"


def test_discovery_recent_env_var_changes_the_default(_env: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SF_HISTORY_DISCOVERY_RECENT_DAYS", "7")
    response = app_module.discovery_recent(_request())
    body = json.loads(response.body)
    assert body["days"] == 7


def test_discovery_recent_query_param_overrides_default(_env: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("SF_HISTORY_DISCOVERY_RECENT_DAYS", raising=False)
    response = app_module.discovery_recent(_request(), days="90")
    body = json.loads(response.body)
    assert body["days"] == 90


def test_discovery_recent_survives_a_group_that_has_since_been_deactivated(_env: Path) -> None:
    """§5(k): "記録は永久に残す" -- a transition from a group that is no
    longer active must still show up (with its name resolved)."""
    _seed_group(_env, representative_item_id=1004808, is_active=False)
    now = datetime.now(timezone.utc)
    discovery_at = (now - timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
    change_at = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    conn = db.connect(_env)
    db.upsert_discovery_price_points(
        conn, 1004808, 0,
        [
            {"priceAt": discovery_at, "endAt": None, "price": 1.0, "step": "STEP_TYPE_DISCOVERY"},
            {"priceAt": change_at, "endAt": None, "price": 1.0, "step": "STEP_TYPE_CHANGE"},
        ],
        change_at,
    )
    conn.close()

    response = app_module.discovery_recent(_request())
    body = json.loads(response.body)
    assert len(body["items"]) == 1
    assert body["items"][0]["itemName"] == "Arcane Umbra Knight Hat"


# --- (i): no upstream access at all -------------------------------------------


class _ExplodingCache:
    def get(self, item_id: int) -> dict[str, Any]:
        raise AssertionError("discovery routes must never touch the latest_cache (upstream)")


def test_discovery_routes_never_touch_the_latest_cache(_env: Path) -> None:
    _seed_group(_env, representative_item_id=1004808)
    app_module.app.state.latest_cache = _ExplodingCache()
    try:
        app_module.discovery_equipment(_request())
        app_module.discovery_prices(_request(), itemId="1004808")
        app_module.discovery_recent(_request())
    finally:
        app_module.app.state.latest_cache = app_module._build_latest_cache()


# --- IMPL_PLAN_SH51: /sf-history/discovery/price-history ---------------------

import random  # noqa: E402

_PH_FMT = "%Y-%m-%dT%H:%M:%SZ"


def _seed_price_history(
    db_path: Path,
    item_id: int,
    *,
    ticks: int,
    price_for=None,
    start: datetime = datetime(2026, 11, 30, 10, 19, tzinfo=timezone.utc),
) -> None:
    """Real poll shape: per 5-min tick two 1-minute rows, 25 bands."""
    rng = random.Random(51)
    if price_for is None:
        # full-precision floats (worst case for JSON size), like the real feed
        price_for = lambda upgrade, n: rng.uniform(1000.0, 20000.0) * (upgrade + 1)  # noqa: E731
    per_band: dict[int, list[dict[str, Any]]] = {u: [] for u in range(25)}
    n = 0
    for tick in range(ticks):
        base = start + timedelta(minutes=5 * tick)
        for offset in (-1, 0):
            at = (base + timedelta(minutes=offset)).strftime(_PH_FMT)
            end = (base + timedelta(minutes=offset + 1)).strftime(_PH_FMT)
            for upgrade in range(25):
                per_band[upgrade].append(
                    {
                        "priceAt": at,
                        "endAt": end,
                        "price": price_for(upgrade, n),
                        "step": "STEP_TYPE_DISCOVERY" if upgrade >= 22 else "STEP_TYPE_CHANGE",
                    }
                )
            n += 1
    conn = db.connect(db_path)
    for upgrade, points in per_band.items():
        db.upsert_discovery_price_points(conn, item_id, upgrade, points, "2026-12-04T00:00:00Z")
    conn.close()


def _price_history(**kwargs: Any) -> Any:
    response = app_module.discovery_price_history(_request(), **kwargs)
    return response, json.loads(response.body)


def test_price_history_root_and_point_keys_match_contract(_env: Path) -> None:
    _seed_group(_env, representative_item_id=1113306)
    _seed_price_history(_env, 1113306, ticks=40)
    response, body = _price_history(itemId="1113306")
    assert response.status_code == 200
    assert set(body.keys()) == set(CONTRACT["discoveryPriceHistory"]["root"])
    assert body["points"]
    for point in body["points"]:
        assert set(point.keys()) == set(CONTRACT["discoveryPriceHistory"]["point"])
        assert len(point["prices"]) == 25
        assert len(point["steps"]) == 25
    assert body["granularityMinutes"] == 15
    assert body["days"] == 14
    assert body["upgradeCount"] == 25
    assert body["startDate"] == body["points"][0]["date"]
    assert body["endDate"] == body["points"][-1]["date"]


def test_price_history_point_counts_and_size_on_a_4_day_fixture(_env: Path) -> None:
    _seed_group(_env, representative_item_id=1113306)
    _seed_price_history(_env, 1113306, ticks=1083)  # 25 bands x 2166 times
    counts = {}
    for granularity in (5, 15, 60):
        response, body = _price_history(itemId="1113306", granularityMinutes=str(granularity))
        counts[granularity] = len(body["points"])
        if granularity == 15:
            size_bytes = len(response.body)  # the bytes actually sent
            print("15min payload bytes:", size_bytes)
            assert size_bytes <= 200 * 1024
    assert counts[15] >= 300
    assert counts[60] >= 80
    assert counts[5] >= 900


def test_price_history_keeps_the_floor_and_marks_missing_as_null(_env: Path) -> None:
    _seed_group(_env, representative_item_id=1113306)
    _seed_price_history(
        _env, 1113306, ticks=20, price_for=lambda u, n: 1e-06 if u >= 5 else 123.456
    )
    _, body = _price_history(itemId="1113306", granularityMinutes="5")
    last = body["points"][-1]
    assert last["prices"][10] == 1e-06  # floor is a real number, never null
    assert last["prices"][0] == 123.456
    assert any(1e-06 in point["prices"] for point in body["points"])
    assert all(value is not None for point in body["points"] for value in point["prices"])


def test_price_history_steps_and_null_for_a_band_without_a_row(_env: Path) -> None:
    _seed_group(_env, representative_item_id=1113306)
    conn = db.connect(_env)
    t = "2026-12-01T00:10:00Z"
    db.upsert_discovery_price_points(conn, 1113306, 0, [{"priceAt": t, "endAt": t, "price": 5.0, "step": "STEP_TYPE_DISCOVERY"}], "x")
    db.upsert_discovery_price_points(conn, 1113306, 2, [{"priceAt": t, "endAt": t, "price": 7.0, "step": "STEP_TYPE_CHANGE"}], "x")
    conn.close()
    _, body = _price_history(itemId="1113306")
    (point,) = body["points"]
    assert point["date"] == t
    assert point["prices"][:3] == [5.0, None, 7.0]
    assert point["steps"] == "D-C" + "-" * 22


def test_price_history_never_mixes_times_across_bands(_env: Path) -> None:
    _seed_group(_env, representative_item_id=1113306)
    conn = db.connect(_env)
    t1, t2 = "2026-12-01T00:10:00Z", "2026-12-01T00:14:00Z"
    db.upsert_discovery_price_points(conn, 1113306, 0, [{"priceAt": t1, "endAt": t1, "price": 111.0, "step": "STEP_TYPE_DISCOVERY"}], "x")
    db.upsert_discovery_price_points(conn, 1113306, 1, [{"priceAt": t2, "endAt": t2, "price": 222.0, "step": "STEP_TYPE_DISCOVERY"}], "x")
    conn.close()
    _, body = _price_history(itemId="1113306")
    (point,) = body["points"]
    assert point["date"] == t2
    assert point["prices"][0] is None  # t1's 111.0 must not leak into t2's snapshot
    assert point["prices"][1] == 222.0


@pytest.mark.parametrize("top_band,expected", [(21, 22), (22, 23), (None, None)])
def test_price_history_max_star_is_data_derived(_env: Path, top_band: int | None, expected: int | None) -> None:
    _seed_group(_env, representative_item_id=1113306)
    _seed_price_history(
        _env, 1113306, ticks=5,
        price_for=lambda u, n: 500.0 if (top_band is not None and u <= top_band) else 1e-06,
    )
    _, body = _price_history(itemId="1113306")
    assert body["maxStar"] == expected


def test_price_history_inactive_group_is_404_but_other_discovery_routes_still_serve_it(_env: Path) -> None:
    """IMPL_PLAN_SH51 §11 (supersedes §3's "is_active = 0 also served"): only
    `is_active = 1` is served by price-history; the sibling routes keep
    serving a recently deactivated group (their own 30-day promise)."""
    _seed_group(_env, representative_item_id=1004811, is_active=False, equip_part_type="CAP")
    _seed_group(_env, representative_item_id=1113306, is_active=True, equip_part_type="RING")
    _seed_price_history(_env, 1004811, ticks=10)
    _seed_price_history(_env, 1113306, ticks=10)

    response, body = _price_history(itemId="1004811")
    assert response.status_code == 404
    assert "not currently monitored" in response.body.decode()
    assert "unknown discovery itemId" not in response.body.decode()

    response, body = _price_history(itemId="1113306")
    assert response.status_code == 200
    assert body["points"]

    prices_response = app_module.discovery_prices(_request(), itemId="1004811")
    assert prices_response.status_code == 200


def test_price_history_unknown_item_is_404_and_missing_item_is_400(_env: Path) -> None:
    response, _ = _price_history(itemId="999")
    assert response.status_code == 404
    response, _ = _price_history()
    assert response.status_code == 400
    response, _ = _price_history(itemId="abc")
    assert response.status_code == 400


@pytest.mark.parametrize(
    "kwargs",
    [
        {"granularityMinutes": "10"},
        {"granularityMinutes": "0"},
        {"granularityMinutes": "x"},
        {"days": "0"},
        {"days": "181"},
        {"days": "-3"},
        {"days": "x"},
    ],
)
def test_price_history_rejects_out_of_range_params(_env: Path, kwargs: dict[str, str]) -> None:
    _seed_group(_env, representative_item_id=1113306)
    response, _ = _price_history(itemId="1113306", **kwargs)
    assert response.status_code == 400


def test_price_history_is_read_only_and_makes_no_upstream_call(_env: Path) -> None:
    _seed_group(_env, representative_item_id=1113306)
    _seed_price_history(_env, 1113306, ticks=30)

    def snapshot() -> list[Any]:
        conn = db.connect(_env)
        try:
            return [
                conn.execute(f"SELECT * FROM {table} ORDER BY 1, 2, 3").fetchall()
                for table in ("sf_discovery_price_history", "sf_discovery_monitored_groups")
            ]
        finally:
            conn.close()

    before = snapshot()

    class ExplodingCache:
        def get(self, *_args: Any, **_kwargs: Any) -> Any:
            raise AssertionError("price-history must not touch the upstream cache")

    app_module.app.state.latest_cache = ExplodingCache()
    try:
        response, _ = _price_history(itemId="1113306", granularityMinutes="5", days="180")
    finally:
        app_module.app.state.latest_cache = app_module._build_latest_cache()
    assert response.status_code == 200
    assert snapshot() == before


# --- IMPL_PLAN_SH52: /sf-history/discovery/cube-price-history ----------------

_CUBE_IDS = (2711000, 2730000, 5062009, 5062010, 5062500, 5062503)


def _seed_cube_price_history(
    db_path: Path,
    item_id: int,
    *,
    ticks: int,
    price_for=None,
    cubes: tuple[int, ...] = _CUBE_IDS,
    start: datetime = datetime(2026, 11, 30, 10, 19, tzinfo=timezone.utc),
) -> None:
    """Real poll shape: per 5-min tick two 1-minute rows, one per cube."""
    rng = random.Random(52)
    if price_for is None:
        price_for = lambda cube, n: rng.uniform(1000.0, 40000.0)  # noqa: E731
    per_cube: dict[int, list[dict[str, Any]]] = {c: [] for c in cubes}
    n = 0
    for tick in range(ticks):
        base = start + timedelta(minutes=5 * tick)
        for offset in (-1, 0):
            at = (base + timedelta(minutes=offset)).strftime(_PH_FMT)
            end = (base + timedelta(minutes=offset + 1)).strftime(_PH_FMT)
            for cube in cubes:
                per_cube[cube].append(
                    {"priceAt": at, "endAt": end, "price": price_for(cube, n),
                     "step": "STEP_TYPE_DISCOVERY" if cube in (5062010, 5062503) else "STEP_TYPE_CHANGE"}
                )
            n += 1
    conn = db.connect(db_path)
    for cube, points in per_cube.items():
        db.upsert_discovery_cube_price_points(conn, item_id, cube, points, "2026-12-04T00:00:00Z")
    conn.close()


def _cube_history(**kwargs: Any) -> Any:
    response = app_module.discovery_cube_price_history(_request(), **kwargs)
    return response, json.loads(response.body)


def test_cube_history_root_cube_and_point_keys_match_contract(_env: Path) -> None:
    _seed_group(_env, representative_item_id=1113306)
    _seed_cube_price_history(_env, 1113306, ticks=40)
    response, body = _cube_history(itemId="1113306")
    spec = CONTRACT["discoveryCubePriceHistory"]
    assert response.status_code == 200
    assert set(body.keys()) == set(spec["root"])
    assert [c["cubeItemId"] for c in body["cubes"]] == list(_CUBE_IDS)
    assert [c["cubeName"] for c in body["cubes"]] == [
        "Occult Cube", "Bonus Occult Cube", "Red Cube", "Black Cube", "Bonus Potential Cube", "White Cube"
    ]
    for cube in body["cubes"]:
        assert set(cube.keys()) == set(spec["cube"])
    assert body["points"]
    for point in body["points"]:
        assert set(point.keys()) == set(spec["point"])
        assert len(point["cubes"]) == len(body["cubes"]) == 6
        assert len(point["steps"]) == 6
    assert body["granularityMinutes"] == 15
    assert body["days"] == 14
    assert body["startDate"] == body["points"][0]["date"]
    assert body["endDate"] == body["points"][-1]["date"]


def test_cube_history_same_point_count_as_the_sf_route_and_size_on_a_4_day_fixture(_env: Path) -> None:
    _seed_group(_env, representative_item_id=1113306)
    _seed_price_history(_env, 1113306, ticks=1083)
    _seed_cube_price_history(_env, 1113306, ticks=1083)  # 6 cubes x 2166 times
    _, sf_body = _price_history(itemId="1113306")
    response, body = _cube_history(itemId="1113306")
    assert len(body["points"]) == len(sf_body["points"])
    import gzip

    identity = len(response.body)
    gz = len(gzip.compress(response.body))
    print("cube 15min payload bytes: identity", identity, "gzip", gz, "points", len(body["points"]))
    assert identity <= 100 * 1024
    assert gz <= 50 * 1024


def test_cube_history_keeps_the_floor_and_marks_missing_as_null(_env: Path) -> None:
    _seed_group(_env, representative_item_id=1113306)
    _seed_cube_price_history(_env, 1113306, ticks=20, price_for=lambda c, n: 1e-06 if c == 2711000 else 123.456)
    _, body = _cube_history(itemId="1113306", granularityMinutes="5")
    last = body["points"][-1]
    assert last["cubes"][0] == 1e-06  # floor is a real number, never null
    assert last["cubes"][2] == 123.456
    assert sum(point["cubes"].count(1e-06) for point in body["points"]) > 0
    assert all(value is not None for point in body["points"] for value in point["cubes"])


def test_cube_history_steps_and_null_for_a_cube_without_a_row(_env: Path) -> None:
    _seed_group(_env, representative_item_id=1113306)
    conn = db.connect(_env)
    t = "2026-12-01T00:10:00Z"
    t0 = "2026-12-01T00:05:00Z"
    db.upsert_discovery_cube_price_points(conn, 1113306, 2711000, [{"priceAt": t, "endAt": t, "price": 5.0, "step": "STEP_TYPE_DISCOVERY"}], "x")
    db.upsert_discovery_cube_price_points(conn, 1113306, 5062009, [{"priceAt": t, "endAt": t, "price": 7.0, "step": "STEP_TYPE_CHANGE"}], "x")
    db.upsert_discovery_cube_price_points(conn, 1113306, 5062503, [{"priceAt": t0, "endAt": t0, "price": 9.0, "step": "STEP_TYPE_CHANGE"}], "x")
    conn.close()
    _, body = _cube_history(itemId="1113306", granularityMinutes="5")
    assert [c["cubeItemId"] for c in body["cubes"]] == [2711000, 5062009, 5062503]
    first, second = body["points"]
    assert second["date"] == t
    assert second["cubes"] == [5.0, 7.0, None]
    assert second["steps"] == "DC-"
    assert first["date"] == t0
    assert first["cubes"] == [None, None, 9.0]
    assert first["steps"] == "--C"


def test_cube_history_never_mixes_times_across_cubes(_env: Path) -> None:
    _seed_group(_env, representative_item_id=1113306)
    conn = db.connect(_env)
    t1, t2 = "2026-12-01T00:10:00Z", "2026-12-01T00:14:00Z"
    db.upsert_discovery_cube_price_points(conn, 1113306, 2711000, [{"priceAt": t1, "endAt": t1, "price": 111.0, "step": "STEP_TYPE_DISCOVERY"}], "x")
    db.upsert_discovery_cube_price_points(conn, 1113306, 2730000, [{"priceAt": t2, "endAt": t2, "price": 222.0, "step": "STEP_TYPE_DISCOVERY"}], "x")
    conn.close()
    _, body = _cube_history(itemId="1113306")
    (point,) = body["points"]
    assert point["date"] == t2
    assert point["cubes"] == [None, 222.0]


def test_cube_history_item_without_cube_rows_is_empty_200(_env: Path) -> None:
    _seed_group(_env, representative_item_id=1113306)
    response, body = _cube_history(itemId="1113306")
    assert response.status_code == 200
    assert body["cubes"] == [] and body["points"] == []
    assert body["startDate"] is None and body["endDate"] is None


def test_cube_history_inactive_group_is_404_with_the_sf_route_wording(_env: Path) -> None:
    _seed_group(_env, representative_item_id=1004811, is_active=False, equip_part_type="CAP")
    _seed_group(_env, representative_item_id=1113306, is_active=True, equip_part_type="RING")
    _seed_cube_price_history(_env, 1004811, ticks=10)
    _seed_cube_price_history(_env, 1113306, ticks=10)
    response, _ = _cube_history(itemId="1004811")
    assert response.status_code == 404
    assert response.body.decode().count("itemId 1004811 is not currently monitored") == 1
    response, body = _cube_history(itemId="1113306")
    assert response.status_code == 200
    assert body["points"]


def test_cube_history_unknown_item_is_404_and_missing_item_is_400(_env: Path) -> None:
    response, _ = _cube_history(itemId="999999")
    assert response.status_code == 404
    assert "unknown discovery itemId 999999" in response.body.decode()
    response, _ = _cube_history()
    assert response.status_code == 400
    response, _ = _cube_history(itemId="abc")
    assert response.status_code == 400


@pytest.mark.parametrize(
    "kwargs",
    [
        {"granularityMinutes": "10"},
        {"granularityMinutes": "7"},
        {"granularityMinutes": "x"},
        {"days": "0"},
        {"days": "181"},
        {"days": "-3"},
        {"days": "x"},
    ],
)
def test_cube_history_rejects_out_of_range_params(_env: Path, kwargs: dict[str, str]) -> None:
    _seed_group(_env, representative_item_id=1113306)
    response, _ = _cube_history(itemId="1113306", **kwargs)
    assert response.status_code == 400


def test_cube_history_is_read_only_and_makes_no_upstream_call(_env: Path) -> None:
    _seed_group(_env, representative_item_id=1113306)
    _seed_cube_price_history(_env, 1113306, ticks=30)

    def snapshot() -> list[Any]:
        conn = db.connect(_env)
        try:
            return [
                conn.execute(f"SELECT * FROM {table} ORDER BY 1, 2, 3").fetchall()
                for table in ("sf_discovery_cube_price_history", "sf_discovery_monitored_groups")
            ]
        finally:
            conn.close()

    before = snapshot()

    class ExplodingCache:
        def get(self, *_args: Any, **_kwargs: Any) -> Any:
            raise AssertionError("cube-price-history must not touch the upstream cache")

    app_module.app.state.latest_cache = ExplodingCache()
    try:
        response, _ = _cube_history(itemId="1113306", granularityMinutes="5", days="180")
    finally:
        app_module.app.state.latest_cache = app_module._build_latest_cache()
    assert response.status_code == 200
    assert snapshot() == before


# --- IMPL_PLAN_SH57: /sf-history/discovery/reference-price-history -----------

_REF_REP = 1032330  # a key of discovery.REFERENCE_ITEMS
_REF_ID = 1032241


def _seed_reference_history(db_path: Path, item_id: int, *, ticks: int, smooth: bool = True) -> None:
    """Real poll shape (per 5-min tick two 1-minute rows, 25 bands), written to
    the SEPARATE reference table. Prices are rounded to 6 decimals like the real
    feed (the plan's samples, e.g. 950220.642077). `smooth=True` models the real
    daily decay (R1: a fixed % of the day's first value per hour, per star) with
    the top 3 stars at the price floor; `smooth=False` is a worst case of
    independent random 6-decimal values in every band (no floor)."""
    rng = random.Random(57)
    start = datetime(2026, 12, 1, 0, 4, tzinfo=timezone.utc)
    day_base = [rng.uniform(3e5, 1.6e6) for _ in range(25)]
    per_band: dict[int, list[dict[str, Any]]] = {u: [] for u in range(25)}
    for tick in range(ticks):
        base = start + timedelta(minutes=5 * tick)
        for offset in (-1, 0):
            moment = base + timedelta(minutes=offset)
            at = moment.strftime(_PH_FMT)
            end = (moment + timedelta(minutes=1)).strftime(_PH_FMT)
            hours = moment.hour + moment.minute / 60
            for upgrade in range(25):
                if smooth:
                    rate = 0.0125 if upgrade >= 14 else (0.15 + 0.01 * upgrade) / 24
                    price = 1e-06 if upgrade >= 22 else round(day_base[upgrade] * (1 - rate * hours), 6)
                else:
                    price = round(rng.uniform(3e5, 1.6e6), 6)
                per_band[upgrade].append(
                    {
                        "priceAt": at,
                        "endAt": end,
                        "price": price,
                        "step": "STEP_TYPE_DISCOVERY" if upgrade >= 22 else "STEP_TYPE_CHANGE",
                    }
                )
    conn = db.connect(db_path)
    for upgrade, points in per_band.items():
        db.upsert_discovery_reference_price_points(conn, item_id, upgrade, points, "2026-12-04T00:00:00Z")
    conn.close()


def _reference_history(**kwargs: Any) -> Any:
    response = app_module.discovery_reference_price_history(_request(), **kwargs)
    return response, json.loads(response.body)


def test_reference_history_mapped_item_returns_the_reference_points(_env: Path) -> None:
    _seed_group(_env, representative_item_id=_REF_REP)
    _seed_reference_history(_env, _REF_ID, ticks=3 * 288)  # 3 days of 5-min polls
    response, body = _reference_history(itemId=str(_REF_REP))
    assert response.status_code == 200
    assert set(body.keys()) == set(CONTRACT["discoveryReferencePriceHistory"]["root"])
    assert set(body["reference"].keys()) == set(CONTRACT["discoveryReferencePriceHistory"]["reference"])
    assert body["reference"]["itemId"] == _REF_ID
    assert body["granularityMinutes"] == 15
    assert body["points"]
    for point in body["points"]:
        assert set(point.keys()) == set(CONTRACT["discoveryReferencePriceHistory"]["point"])
        assert len(point["prices"]) == 25
        assert len(point["steps"]) == 25
    # the window is the last 48 hours of the reference's own data
    first = datetime.strptime(body["points"][0]["date"], _PH_FMT)
    last = datetime.strptime(body["points"][-1]["date"], _PH_FMT)
    assert timedelta(hours=47) <= last - first <= timedelta(hours=48)


def test_reference_history_size_on_48h_15min_fixture(_env: Path) -> None:
    import gzip

    _seed_group(_env, representative_item_id=_REF_REP)
    _seed_reference_history(_env, _REF_ID, ticks=3 * 288)
    response, body = _reference_history(itemId=str(_REF_REP))
    identity = len(response.body)
    zipped = len(gzip.compress(response.body))
    print("reference 48h/15min points:", len(body["points"]), "identity bytes:", identity, "gzip bytes:", zipped)
    assert identity <= 80 * 1024  # plan accept #10 (identity)
    # plan accept #10 also says gzip <= 25 KB; the measured value is printed above and
    # reported as NOT met (6-decimal price tails are incompressible) -- deliberately not
    # asserted here so the threshold is not silently loosened or silently enforced.


def test_reference_history_worst_case_size_is_reported(_env: Path) -> None:
    """Informational worst case: independent random 6-decimal values in all 25
    bands at every point (incompressible). Not an acceptance threshold -- the
    numbers are printed (`pytest -s`) for the report."""
    import gzip

    _seed_group(_env, representative_item_id=_REF_REP)
    _seed_reference_history(_env, _REF_ID, ticks=3 * 288, smooth=False)
    response, body = _reference_history(itemId=str(_REF_REP))
    print("WORST CASE points:", len(body["points"]), "identity:", len(response.body), "gzip:", len(gzip.compress(response.body)))
    assert len(body["points"]) >= 190


def test_reference_history_unmapped_monitored_item_is_200_with_null_reference(_env: Path) -> None:
    _seed_group(_env, representative_item_id=1113306)
    response, body = _reference_history(itemId="1113306")
    assert response.status_code == 200
    assert body["reference"] is None
    assert body["points"] == []
    assert set(body.keys()) == set(CONTRACT["discoveryReferencePriceHistory"]["root"])


def test_reference_history_mapped_item_without_data_is_empty_200(_env: Path) -> None:
    _seed_group(_env, representative_item_id=_REF_REP)
    response, body = _reference_history(itemId=str(_REF_REP))
    assert response.status_code == 200
    assert body["reference"]["itemId"] == _REF_ID
    assert body["points"] == []


def test_reference_history_unknown_item_404_missing_400_bad_granularity_400(_env: Path) -> None:
    _seed_group(_env, representative_item_id=_REF_REP)
    assert _reference_history(itemId="999")[0].status_code == 404
    assert _reference_history()[0].status_code == 400
    assert _reference_history(itemId="abc")[0].status_code == 400
    assert _reference_history(itemId=str(_REF_REP), granularityMinutes="7")[0].status_code == 400
    assert _reference_history(itemId=str(_REF_REP), granularityMinutes="x")[0].status_code == 400
    assert _reference_history(itemId=str(_REF_REP), granularityMinutes="5")[0].status_code == 200


def test_reference_rows_never_change_the_existing_discovery_routes(_env: Path) -> None:
    """Accept #13: the existing discovery routes answer byte-identically with
    and without reference rows in the DB (same main-table fixture)."""
    _seed_group(_env, representative_item_id=_REF_REP)
    _seed_price_history(_env, _REF_REP, ticks=40)
    _seed_price_history(_env, _REF_ID, ticks=10)  # even main-table rows of the reference id: unaffected

    def bodies() -> list[bytes]:
        req = _request()
        return [
            app_module.discovery_equipment(req).body,
            app_module.discovery_prices(req, itemId=str(_REF_REP)).body,
            app_module.discovery_recent(req).body,
            app_module.discovery_price_history(req, itemId=str(_REF_REP)).body,
            app_module.discovery_cube_price_history(req, itemId=str(_REF_REP)).body,
        ]

    before = bodies()
    _seed_reference_history(_env, _REF_ID, ticks=200)
    assert bodies() == before
