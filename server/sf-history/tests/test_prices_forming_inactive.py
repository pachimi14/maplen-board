"""IMPL_PLAN_SH65 §3: `/sf-history/prices` treats "price-forming" only for a
monitored group that is still active (`is_active = 1`). An inactive group's
last DISCOVERY snapshot must not surface as `formingBands` nor fill gaps.

Reuses the fixture style / seed data of `test_prices_forming_bands.py`.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

import app as app_module
import db
from tests.test_prices_forming_bands import (
    HAT_LIVE_SNAPSHOT_PRICES,
    HAT_LIVE_SNAPSHOT_STEPS,
    SEED_BUCKET_START,
    _request,
    _write_items,
)


def _seed(db_path: Path, *, is_active: bool | None) -> None:
    """Item 1004811 with ONE confirmed point (upgrade 10 only, so every other
    band is a gap). `is_active=None` -> no monitored-group row at all."""
    conn = db.connect(db_path)
    db.apply_schema(conn)
    db.replace_4h_rows(
        conn, 1004811, 10,
        [{"price_at": SEED_BUCKET_START, "end_price": 1201149.099335, "source_hour_at": SEED_BUCKET_START, "generated_at": "2026-08-21T01:00:00Z"}],
    )
    db.upsert_hourly_rows(
        conn, 1004811, 10,
        [{"date": SEED_BUCKET_START, "endPrice": HAT_LIVE_SNAPSHOT_PRICES[10], "sumEnhanceCnt": 0}],
        "2026-08-21T00:00:00Z",
    )
    if is_active is not None:
        db.upsert_discovery_monitored_group(
            conn,
            representative_item_id=1004811,
            item_name="Arcane Umbra Thief Hat",
            equip_level_type="RANGE_200_TO_209",
            equip_type="BOSS_ARCANE_UMBRA_SET",
            equip_part_type="CAP",
            alias_item_ids=[1004811],
            aliases=[{"itemId": 1004811, "itemName": "Arcane Umbra Thief Hat"}],
            steps_consistent=True,
            is_active=is_active,
            now="2026-08-21T09:30:15Z",
        )
        for upgrade, step in HAT_LIVE_SNAPSHOT_STEPS.items():
            db.upsert_discovery_price_points(
                conn, 1004811, upgrade,
                [{"priceAt": "2026-08-21T09:30:00Z", "endAt": None, "price": HAT_LIVE_SNAPSHOT_PRICES[upgrade], "step": step}],
                "2026-08-21T09:30:05Z",
            )
    conn.close()


def _call(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, is_active: bool | None) -> dict:
    db_path = tmp_path / "x.sqlite"
    _seed(db_path, is_active=is_active)
    monkeypatch.setenv("SF_HISTORY_DB_PATH", str(db_path))
    monkeypatch.setenv("SF_HISTORY_ITEMS_PATH", str(_write_items(tmp_path)))
    app_module._items_cache = None
    app_module._items_cache_key = None
    response = app_module.prices(_request(), itemId="1004811")
    assert response.status_code == 200
    return json.loads(response.body)


def _confirmed_prices(body: dict) -> list:
    confirmed = [p for p in body["points"] if not p.get("provisional")]
    assert len(confirmed) == 1
    return confirmed[0]["prices"]


def test_inactive_group_has_no_forming_bands_and_no_fill(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    body = _call(tmp_path, monkeypatch, is_active=False)
    assert body["formingBands"] == []
    prices = _confirmed_prices(body)
    for upgrade in (0, 9, 19, 20, 21):
        assert prices[upgrade] is None, upgrade
    assert prices[10] == round(HAT_LIVE_SNAPSHOT_PRICES[10], 2)  # real value untouched


def test_active_group_keeps_forming_bands_and_fill(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    body = _call(tmp_path, monkeypatch, is_active=True)
    assert body["formingBands"] == [
        {"startStar": 1, "endStar": 10},
        {"startStar": 20, "endStar": 22},
    ]
    prices = _confirmed_prices(body)
    for upgrade in (0, 9, 19, 20, 21):
        assert prices[upgrade] == round(HAT_LIVE_SNAPSHOT_PRICES[upgrade], 2), upgrade


def test_item_without_monitored_group_unchanged(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    body = _call(tmp_path, monkeypatch, is_active=None)
    assert body["formingBands"] == []
    prices = _confirmed_prices(body)
    assert prices[0] is None
    assert prices[21] is None
