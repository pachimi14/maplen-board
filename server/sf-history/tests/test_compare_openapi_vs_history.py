"""IMPL_PLAN_SH50: scripts/compare_openapi_vs_history.py."""

from __future__ import annotations

import math
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

import pytest

import compare_openapi_vs_history as cmp
import db

NOW = datetime(2026, 8, 2, 0, 0, tzinfo=timezone.utc)
STEP = "STEP_TYPE_CHANGE"


def _conn(tmp_path: Path):
    conn = db.connect(tmp_path / "x.sqlite")
    db.apply_schema(conn)
    return conn


def _sample(at: str, price: float, *, upgrade=5, item_id=1, step=STEP):
    return {"kind": "SF", "itemId": item_id, "itemUpgrade": upgrade, "sampledAt": at, "price": price, "step": step}


def _hist(conn, hour: str, price: float, *, upgrade=5, item_id=1):
    db.upsert_hourly_rows(conn, item_id, upgrade, [{"date": hour, "endPrice": price}], "F")


def test_relative_difference() -> None:
    assert cmp.relative_difference(100.0, 100.0) == 0.0
    assert cmp.relative_difference(101.0, 100.0) == pytest.approx(0.01)
    assert cmp.relative_difference(0.0, 0.0) == 0.0
    assert cmp.relative_difference(1.0, 0.0) == math.inf


def test_distribution_over_buckets(tmp_path: Path) -> None:
    conn = _conn(tmp_path)
    # bucket 00-04: exact; 04-08: +0.5%; 08-12: +2% (over the threshold)
    db.insert_openapi_samples(conn, [
        _sample("2026-08-01T03:58:00Z", 100.0),
        _sample("2026-08-01T07:58:00Z", 100.5),
        _sample("2026-08-01T11:58:00Z", 102.0),
    ])
    _hist(conn, "2026-08-01T03:00:00Z", 100.0)
    _hist(conn, "2026-08-01T07:00:00Z", 100.0)
    _hist(conn, "2026-08-01T11:00:00Z", 100.0)
    r = cmp.run_compare(conn=conn, now=NOW)["overall"]
    assert (r["count"], r["exact"], r["over1pct"]) == (3, 1, 1)
    assert r["exactRate"] == pytest.approx(1 / 3)
    assert r["median"] == pytest.approx(0.005)
    assert r["max"] == pytest.approx(0.02)


def test_uses_the_latest_final_window_sample_only(tmp_path: Path) -> None:
    conn = _conn(tmp_path)
    db.insert_openapi_samples(conn, [
        _sample("2026-08-01T03:30:00Z", 50.0),   # outside the window
        _sample("2026-08-01T03:50:00Z", 70.0),
        _sample("2026-08-01T03:58:00Z", 100.0),
    ])
    _hist(conn, "2026-08-01T03:00:00Z", 100.0)
    r = cmp.run_compare(conn=conn, now=NOW)["overall"]
    assert (r["count"], r["exact"]) == (1, 1)


def test_applied_rows_are_excluded_from_the_comparison(tmp_path: Path) -> None:
    conn = _conn(tmp_path)
    db.insert_openapi_samples(conn, [_sample("2026-08-01T03:58:00Z", 100.0), _sample("2026-08-01T07:58:00Z", 100.0)])
    _hist(conn, "2026-08-01T03:00:00Z", 100.0)
    _hist(conn, "2026-08-01T07:00:00Z", 100.0)
    # the 03:00 row was written by apply from this very sample
    sid = db.list_openapi_samples(conn)[0]["sampleId"]
    db.mark_openapi_sample_applied(conn, sid, "2026-08-01T03:00:00Z")
    conn.commit()
    result = cmp.run_compare(conn=conn, now=NOW)
    assert result["overall"]["count"] == 1
    assert result["excludedApplied"] == 1


def test_no_history_row_and_discovery_are_counted_not_compared(tmp_path: Path) -> None:
    conn = _conn(tmp_path)
    db.insert_openapi_samples(conn, [
        _sample("2026-08-01T03:58:00Z", 100.0),                       # no history row
        _sample("2026-08-01T07:58:00Z", 100.0, step="STEP_TYPE_DISCOVERY"),
    ])
    _hist(conn, "2026-08-01T07:00:00Z", 1.0)
    result = cmp.run_compare(conn=conn, now=NOW)
    assert result["overall"]["count"] == 0
    assert (result["noHistoryRow"], result["skippedDiscovery"]) == (1, 1)


def test_cube_pairs_are_reported_separately(tmp_path: Path) -> None:
    conn = _conn(tmp_path)
    db.insert_openapi_samples(conn, [{"kind": "CUBE", "itemId": 1, "cubeSubType": "RED", "sampledAt": "2026-08-01T03:58:00Z", "price": 9.0, "step": STEP}])
    db.upsert_cube_hourly_rows(conn, 1, "RED", [{"date": "2026-08-01T03:00:00Z", "endPrice": 9.0}], "F")
    result = cmp.run_compare(conn=conn, now=NOW)
    assert (result["SF"]["count"], result["CUBE"]["count"], result["CUBE"]["exact"]) == (0, 1, 1)


def test_in_progress_bucket_is_not_compared(tmp_path: Path) -> None:
    conn = _conn(tmp_path)
    db.insert_openapi_samples(conn, [_sample("2026-08-01T03:58:00Z", 100.0)])
    _hist(conn, "2026-08-01T03:00:00Z", 100.0)
    assert cmp.run_compare(conn=conn, now=datetime(2026, 8, 1, 3, 59, tzinfo=timezone.utc))["overall"]["count"] == 0


def test_report_is_printable_and_lists_worst(tmp_path: Path) -> None:
    conn = _conn(tmp_path)
    db.insert_openapi_samples(conn, [_sample("2026-08-01T03:58:00Z", 110.0)])
    _hist(conn, "2026-08-01T03:00:00Z", 100.0)
    text = cmp.format_report(cmp.run_compare(conn=conn, now=NOW))
    assert "overall: count=1" in text and "over1pct=1" in text and "star=5" in text


def test_database_is_opened_read_only(tmp_path: Path) -> None:
    conn = _conn(tmp_path)
    db.insert_openapi_samples(conn, [_sample("2026-08-01T03:58:00Z", 100.0)])
    conn.close()
    ro = cmp.open_readonly(tmp_path / "x.sqlite")
    with pytest.raises(sqlite3.OperationalError):
        ro.execute("DELETE FROM sf_openapi_price_samples")
    ro.close()


def test_does_not_modify_the_database(tmp_path: Path) -> None:
    conn = _conn(tmp_path)
    db.insert_openapi_samples(conn, [_sample("2026-08-01T03:58:00Z", 100.0)])
    _hist(conn, "2026-08-01T03:00:00Z", 100.0)
    conn.close()
    ro = cmp.open_readonly(tmp_path / "x.sqlite")
    before = ro.execute("SELECT * FROM sf_openapi_price_samples").fetchall()
    cmp.run_compare(conn=ro, now=NOW)
    assert ro.execute("SELECT * FROM sf_openapi_price_samples").fetchall() == before
