"""IMPL_PLAN_SH50: scripts/apply_openapi_bars.py."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import aggregate
import apply_openapi_bars as apply
import cube_aggregate
import db

UTC = timezone.utc
NOW = datetime(2026, 8, 1, 4, 5, tzinfo=UTC)  # bucket 2026-08-01T00:00Z (ends 04:00) is complete
BUCKET = "2026-08-01T00:00:00Z"
LAST_HOUR = "2026-08-01T03:00:00Z"
STEP = "STEP_TYPE_CHANGE"


def _setup(tmp_path: Path, *, sf=((1, 5),), cubes=((1, "RED"),)):
    """DB with a previous complete bucket (2026-07-31T20:00Z) for each series,
    and its 4h bar already derived -- the 'existing rows' that must not change."""
    db_path = tmp_path / "x.sqlite"
    conn = db.connect(db_path)
    db.apply_schema(conn)
    for item_id, upgrade in sf:
        db.upsert_hourly_rows(
            conn, item_id, upgrade,
            [{"date": "2026-07-31T22:00:00Z", "endPrice": 40.0}, {"date": "2026-07-31T23:00:00Z", "endPrice": 41.0}],
            "F",
        )
    for item_id, sub in cubes:
        db.upsert_cube_hourly_rows(conn, item_id, sub, [{"date": "2026-07-31T23:00:00Z", "endPrice": 9.0}], "F")
    aggregate.rebuild_all(conn, now=NOW)
    cube_aggregate.rebuild_all(conn, now=NOW)
    return db_path, conn


def _sf_sample(at: str, price: float, *, item_id=1, upgrade=5, step=STEP) -> dict[str, Any]:
    return {"kind": "SF", "itemId": item_id, "itemUpgrade": upgrade, "sampledAt": at, "price": price, "step": step}


def _cube_sample(at: str, price: float, *, item_id=1, sub="RED", step=STEP) -> dict[str, Any]:
    return {"kind": "CUBE", "itemId": item_id, "cubeSubType": sub, "sampledAt": at, "price": price, "step": step}


def _dump(conn) -> dict[str, list]:
    return {
        t: conn.execute(f"SELECT * FROM {t} ORDER BY 1, 2, 3").fetchall()
        for t in (
            "sf_price_history_hourly", "sf_price_history_4h",
            "sf_cube_price_history_hourly", "sf_cube_price_history_4h",
        )
    }


def test_no_row_is_written_when_no_sample_in_the_final_ten_minutes(tmp_path: Path) -> None:
    """IMPL_PLAN_SH50 accept criterion 2: 古い値で埋めない. Samples exist in the
    bucket -- including one a second before the final window and a newer one
    that belongs to the NEXT bucket -- but none in [03:50, 04:00): 0 rows."""
    db_path, conn = _setup(tmp_path)
    db.insert_openapi_samples(
        conn,
        [
            _sf_sample("2026-08-01T00:10:00Z", 100.0),
            _sf_sample("2026-08-01T03:00:00Z", 101.0),
            _sf_sample("2026-08-01T03:49:59Z", 102.0),
            _sf_sample("2026-08-01T04:00:00Z", 103.0),  # next bucket's sample
            _cube_sample("2026-08-01T03:49:59Z", 5.0),
        ],
    )
    before = _dump(conn)
    result = apply.run_apply(db_path=db_path, now=NOW)
    assert (result["candidates"], result["inserted"], result["combosAggregated"]) == (0, 0, 0)
    assert _dump(conn) == before
    assert conn.execute("SELECT COUNT(*) FROM sf_price_history_hourly WHERE price_at >= ?", (BUCKET,)).fetchone()[0] == 0
    assert conn.execute("SELECT COUNT(*) FROM sf_price_history_4h WHERE price_at >= ?", (BUCKET,)).fetchone()[0] == 0
    assert db.openapi_applied_hours(conn) == set()


def test_latest_in_window_sample_becomes_one_last_hour_row_and_a_4h_bar(tmp_path: Path) -> None:
    db_path, conn = _setup(tmp_path)
    db.insert_openapi_samples(
        conn,
        [
            _sf_sample("2026-08-01T03:30:00Z", 90.0),   # before the window: never used
            _sf_sample("2026-08-01T03:50:00Z", 100.0),
            _sf_sample("2026-08-01T03:54:00Z", 110.0),
            _sf_sample("2026-08-01T03:58:00Z", 120.0),
        ],
    )
    result = apply.run_apply(db_path=db_path, now=NOW)
    assert (result["candidates"], result["inserted"], result["combosAggregated"]) == (1, 1, 1)
    rows = conn.execute(
        "SELECT price_at, step, avg_price, max_price, min_price, end_price, sum_enhance_count, fetched_at "
        "FROM sf_price_history_hourly WHERE price_at >= ?", (BUCKET,)
    ).fetchall()
    assert rows == [(LAST_HOUR, 2, None, None, None, 120.0, 0, "2026-08-01T03:58:00Z")]
    assert conn.execute(
        "SELECT price_at, end_price, source_hour_at FROM sf_price_history_4h WHERE price_at >= ?", (BUCKET,)
    ).fetchall() == [(BUCKET, 120.0, LAST_HOUR)]
    assert db.openapi_applied_hours(conn) == {("SF", 1, 5, "", LAST_HOUR)}


def test_the_only_in_window_sample_is_used_even_if_it_is_the_earliest_slot(tmp_path: Path) -> None:
    db_path, conn = _setup(tmp_path)
    db.insert_openapi_samples(conn, [_sf_sample("2026-08-01T03:50:00Z", 100.0), _sf_sample("2026-08-01T03:00:00Z", 1.0)])
    apply.run_apply(db_path=db_path, now=NOW)
    assert conn.execute("SELECT end_price FROM sf_price_history_hourly WHERE price_at = ?", (LAST_HOUR,)).fetchone() == (100.0,)


def test_cube_series_is_written_and_aggregated(tmp_path: Path) -> None:
    db_path, conn = _setup(tmp_path)
    db.insert_openapi_samples(conn, [_cube_sample("2026-08-01T03:58:00Z", 7.5)])
    result = apply.run_apply(db_path=db_path, now=NOW)
    assert result["inserted"] == 1
    assert conn.execute(
        "SELECT price_at, step, avg_price, end_price, sum_enhance_count FROM sf_cube_price_history_hourly WHERE price_at >= ?",
        (BUCKET,),
    ).fetchall() == [(LAST_HOUR, 2, None, 7.5, 0)]
    assert conn.execute(
        "SELECT price_at, end_price, source_hour_at FROM sf_cube_price_history_4h WHERE price_at >= ?", (BUCKET,)
    ).fetchall() == [(BUCKET, 7.5, LAST_HOUR)]


def test_unknown_combinations_are_never_created(tmp_path: Path) -> None:
    db_path, conn = _setup(tmp_path)
    db.insert_openapi_samples(
        conn,
        [
            _sf_sample("2026-08-01T03:58:00Z", 1.0, upgrade=22),      # star >= 22
            _sf_sample("2026-08-01T03:58:00Z", 1.0, item_id=999),     # unknown equipment
            _cube_sample("2026-08-01T03:58:00Z", 1.0, sub="BLACK"),   # cube combo with no hourly row
        ],
    )
    before = _dump(conn)
    result = apply.run_apply(db_path=db_path, now=NOW)
    assert (result["skippedUnknownCombo"], result["inserted"]) == (3, 0)
    assert _dump(conn) == before


def test_discovery_step_is_skipped_and_does_not_fall_back_to_an_earlier_sample(tmp_path: Path) -> None:
    db_path, conn = _setup(tmp_path)
    db.insert_openapi_samples(
        conn,
        [
            _sf_sample("2026-08-01T03:50:00Z", 100.0, step=STEP),
            _sf_sample("2026-08-01T03:58:00Z", 999.0, step=discovery_step()),
        ],
    )
    before = _dump(conn)
    result = apply.run_apply(db_path=db_path, now=NOW)
    assert (result["skippedDiscovery"], result["inserted"]) == (1, 0)
    assert _dump(conn) == before


def test_existing_hourly_row_is_never_overwritten_and_sample_stays_unmarked(tmp_path: Path) -> None:
    db_path, conn = _setup(tmp_path)
    db.upsert_hourly_rows(conn, 1, 5, [{"date": LAST_HOUR, "endPrice": 55.0, "avgPrice": 1.0}], "REAL")
    aggregate.rebuild_all(conn, now=NOW)
    db.insert_openapi_samples(conn, [_sf_sample("2026-08-01T03:58:00Z", 120.0)])
    before = _dump(conn)
    result = apply.run_apply(db_path=db_path, now=NOW)
    assert (result["inserted"], result["alreadyPresent"], result["combosAggregated"]) == (0, 1, 0)
    assert _dump(conn) == before
    assert db.openapi_applied_hours(conn) == set()


def test_in_progress_bucket_is_not_applied(tmp_path: Path) -> None:
    db_path, conn = _setup(tmp_path)
    db.insert_openapi_samples(conn, [_sf_sample("2026-08-01T03:58:00Z", 120.0)])
    before = _dump(conn)
    result = apply.run_apply(db_path=db_path, now=datetime(2026, 8, 1, 3, 59, tzinfo=UTC))
    assert result["candidates"] == 0
    assert _dump(conn) == before


def test_existing_rows_are_unchanged_and_rerun_is_idempotent(tmp_path: Path) -> None:
    db_path, conn = _setup(tmp_path)
    before = _dump(conn)
    db.insert_openapi_samples(conn, [_sf_sample("2026-08-01T03:58:00Z", 120.0), _cube_sample("2026-08-01T03:58:00Z", 7.5)])
    apply.run_apply(db_path=db_path, now=NOW)
    after = _dump(conn)
    for table, rows in before.items():
        assert [r for r in after[table] if r in rows] == rows  # every pre-existing row byte-identical
        assert len(after[table]) == len(rows) + 1
    second = apply.run_apply(db_path=db_path, now=NOW)
    assert (second["inserted"], second["alreadyPresent"]) == (0, 2)
    assert _dump(conn) == after


def test_rerun_rederives_the_4h_bar_of_an_already_applied_row(tmp_path: Path) -> None:
    """Interrupted run: the hourly row + mark landed but the 4h bar did not."""
    db_path, conn = _setup(tmp_path)
    db.insert_openapi_samples(conn, [_sf_sample("2026-08-01T03:58:00Z", 120.0)])
    apply.run_apply(db_path=db_path, now=NOW)
    conn.execute("DELETE FROM sf_price_history_4h WHERE price_at = ?", (BUCKET,))
    conn.commit()
    apply.run_apply(db_path=db_path, now=NOW)
    assert conn.execute("SELECT end_price FROM sf_price_history_4h WHERE price_at = ?", (BUCKET,)).fetchone() == (120.0,)


def test_dry_run_writes_nothing(tmp_path: Path) -> None:
    db_path, conn = _setup(tmp_path)
    db.insert_openapi_samples(conn, [_sf_sample("2026-08-01T03:58:00Z", 120.0)])
    before = _dump(conn)
    result = apply.run_apply(db_path=db_path, now=NOW, dry_run=True)
    assert (result["dryRun"], result["inserted"]) == (True, 1)
    assert _dump(conn) == before
    assert db.openapi_applied_hours(conn) == set()


def test_lookback_ignores_older_buckets(tmp_path: Path) -> None:
    db_path, conn = _setup(tmp_path)
    db.insert_openapi_samples(conn, [_sf_sample("2026-08-01T03:58:00Z", 120.0)])
    result = apply.run_apply(db_path=db_path, now=datetime(2026, 8, 5, 0, 0, tzinfo=UTC), lookback_hours=24)
    assert result["candidates"] == 0


def discovery_step() -> str:
    import discovery

    return discovery.DISCOVERY_STEP
