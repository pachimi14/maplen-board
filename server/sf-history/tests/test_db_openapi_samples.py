"""IMPL_PLAN_SH50: sf_openapi_price_samples + its db.py accessors."""

from __future__ import annotations

from pathlib import Path

import db


def _conn(tmp_path: Path):
    conn = db.connect(tmp_path / "x.sqlite")
    db.apply_schema(conn)
    return conn


def _sf(item_id=1, upgrade=5, at="2026-08-01T03:50:00Z", price=100.0, step="STEP_TYPE_CHANGE"):
    return {"kind": "SF", "itemId": item_id, "itemUpgrade": upgrade, "sampledAt": at, "price": price, "step": step}


def _cube(item_id=1, sub="RED", at="2026-08-01T03:50:00Z", price=7.0):
    return {"kind": "CUBE", "itemId": item_id, "cubeSubType": sub, "sampledAt": at, "price": price}


def test_table_columns(tmp_path: Path) -> None:
    conn = _conn(tmp_path)
    cols = [r[1] for r in conn.execute("PRAGMA table_info(sf_openapi_price_samples)").fetchall()]
    assert cols == [
        "sample_id", "kind", "item_id", "item_upgrade", "cube_sub_type",
        "sampled_at", "price", "step", "price_start_at", "applied_hour_at",
    ]


def test_apply_schema_is_idempotent_and_leaves_samples(tmp_path: Path) -> None:
    conn = _conn(tmp_path)
    db.insert_openapi_samples(conn, [_sf()])
    db.apply_schema(conn)
    assert db.count_openapi_samples(conn) == 1


def test_insert_and_list_roundtrip(tmp_path: Path) -> None:
    conn = _conn(tmp_path)
    assert db.insert_openapi_samples(conn, [_sf(), _cube()]) == 2
    rows = db.list_openapi_samples(conn)
    assert [r["kind"] for r in rows] == ["SF", "CUBE"]
    sf, cube_row = rows
    assert (sf["itemUpgrade"], sf["cubeSubType"], sf["price"], sf["step"]) == (5, "", 100.0, "STEP_TYPE_CHANGE")
    assert (cube_row["itemUpgrade"], cube_row["cubeSubType"], cube_row["appliedHourAt"]) == (-1, "RED", None)


def test_duplicate_sample_is_ignored_not_overwritten(tmp_path: Path) -> None:
    conn = _conn(tmp_path)
    assert db.insert_openapi_samples(conn, [_sf(price=100.0)]) == 1
    assert db.insert_openapi_samples(conn, [_sf(price=999.0)]) == 0
    assert db.list_openapi_samples(conn)[0]["price"] == 100.0


def test_list_window_is_half_open_and_ordered(tmp_path: Path) -> None:
    conn = _conn(tmp_path)
    db.insert_openapi_samples(
        conn,
        [_sf(at="2026-08-01T03:58:00Z"), _sf(at="2026-08-01T03:50:00Z"), _sf(at="2026-08-01T04:00:00Z")],
    )
    got = db.list_openapi_samples(conn, since="2026-08-01T03:50:00Z", until="2026-08-01T04:00:00Z")
    assert [r["sampledAt"] for r in got] == ["2026-08-01T03:50:00Z", "2026-08-01T03:58:00Z"]


def test_item_ids_with_samples(tmp_path: Path) -> None:
    conn = _conn(tmp_path)
    db.insert_openapi_samples(conn, [_sf(item_id=1), _cube(item_id=2), _sf(item_id=3, at="2026-08-01T01:00:00Z")])
    assert db.item_ids_with_openapi_samples(
        conn, since="2026-08-01T03:50:00Z", until="2026-08-01T04:00:00Z"
    ) == {1, 2}


def test_mark_applied_only_sets_null_once(tmp_path: Path) -> None:
    conn = _conn(tmp_path)
    db.insert_openapi_samples(conn, [_sf()])
    sid = db.list_openapi_samples(conn)[0]["sampleId"]
    db.mark_openapi_sample_applied(conn, sid, "2026-08-01T03:00:00Z")
    db.mark_openapi_sample_applied(conn, sid, "2026-08-01T02:00:00Z")
    assert db.list_openapi_samples(conn)[0]["appliedHourAt"] == "2026-08-01T03:00:00Z"
    assert db.openapi_applied_hours(conn) == {("SF", 1, 5, "", "2026-08-01T03:00:00Z")}


def test_insert_hourly_row_if_absent_sf_never_overwrites(tmp_path: Path) -> None:
    conn = _conn(tmp_path)
    db.upsert_hourly_rows(
        conn, 1, 5, [{"date": "2026-08-01T03:00:00Z", "endPrice": 50.0, "avgPrice": 1.0}], "2026-08-01T05:00:00Z"
    )
    kw = dict(kind="SF", item_id=1, item_upgrade=5, cube_sub_type="", price_at="2026-08-01T03:00:00Z", fetched_at="F")
    assert db.insert_openapi_hourly_row_if_absent(conn, end_price=999.0, **kw) is False
    assert conn.execute("SELECT end_price, avg_price FROM sf_price_history_hourly").fetchall() == [(50.0, 1.0)]
    kw["price_at"] = "2026-08-01T07:00:00Z"
    assert db.insert_openapi_hourly_row_if_absent(conn, end_price=60.0, **kw) is True
    row = conn.execute(
        "SELECT step, avg_price, max_price, min_price, end_price, sum_enhance_count, fetched_at "
        "FROM sf_price_history_hourly WHERE price_at = '2026-08-01T07:00:00Z'"
    ).fetchone()
    assert row == (2, None, None, None, 60.0, 0, "F")


def test_insert_hourly_row_if_absent_cube(tmp_path: Path) -> None:
    conn = _conn(tmp_path)
    kw = dict(kind="CUBE", item_id=1, item_upgrade=-1, cube_sub_type="RED", price_at="2026-08-01T07:00:00Z", fetched_at="F")
    assert db.insert_openapi_hourly_row_if_absent(conn, end_price=3.0, **kw) is True
    assert db.insert_openapi_hourly_row_if_absent(conn, end_price=4.0, **kw) is False
    assert conn.execute("SELECT cube_sub_type, end_price, step, sum_enhance_count FROM sf_cube_price_history_hourly").fetchall() == [("RED", 3.0, 2, 0)]
