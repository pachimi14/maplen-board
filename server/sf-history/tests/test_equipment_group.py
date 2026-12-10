"""IMPL_PLAN_SH66 -- `/equipment` passes `group` through as-is, `null` when absent. Offline."""
from __future__ import annotations

import json
from pathlib import Path

import pytest
from starlette.requests import Request

import app as app_module
import db

GROUP = {"equipLevelType": "RANGE_200_TO_209", "equipType": "BOSS_ARCANE_UMBRA_SET", "equipPartType": "WEAPON"}


def _request() -> Request:
    return Request(
        {"type": "http", "method": "GET", "path": "/", "raw_path": b"/", "headers": [], "app": app_module.app}
    )


@pytest.fixture()
def _env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    items = {
        "generatedAt": "2026-08-05T00:00:00Z",
        "excluded": [],
        "items": [
            {"itemId": 1, "itemName": "With group", "aliasItemIds": [1], "aliases": [], "group": GROUP},
            {"itemId": 2, "itemName": "No group", "aliasItemIds": [2], "aliases": []},
        ],
    }
    items_path = tmp_path / "items.json"
    items_path.write_text(json.dumps(items), encoding="utf-8")
    db_path = tmp_path / "x.sqlite"
    conn = db.connect(db_path)
    db.apply_schema(conn)
    conn.close()
    monkeypatch.setenv("SF_HISTORY_DB_PATH", str(db_path))
    monkeypatch.setenv("SF_HISTORY_ITEMS_PATH", str(items_path))
    app_module._items_cache = None
    app_module._items_cache_key = None


def test_equipment_passes_group_through_and_null_when_absent(_env: None) -> None:
    body = json.loads(app_module.equipment(_request()).body)
    by_id = {it["itemId"]: it for it in body["items"]}
    assert by_id[1]["group"] == GROUP
    assert by_id[2]["group"] is None
