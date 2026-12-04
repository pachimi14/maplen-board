from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pytest

import db
import fetcher as fetcher_mod
import poll_discovery


def _dynamicprice_payload(*, upgrades: list[int], cube_item_ids: list[int] | None = None) -> dict[str, Any]:
    starforce = {
        str(u): {
            "currentPrice": {
                "price": str(int(1e18)),
                "startDate": "2026-08-15T09:28:00Z",
                "endDate": "2026-08-15T09:29:00Z",
                "step": "STEP_TYPE_DISCOVERY",
            },
            "previousPrice": {
                "price": str(int(2e18)),
                "startDate": "2026-08-15T09:27:00Z",
                "endDate": "2026-08-15T09:28:00Z",
                "step": "STEP_TYPE_DISCOVERY",
            },
        }
        for u in upgrades
    }
    payload: dict[str, Any] = {"data": {"currentPrices": {"starforce": starforce}}}
    if cube_item_ids:
        # IMPL_PLAN_SH34 §2-1: the SAME response also carries `potential`
        # (this is what confirms (a) -- no second request is ever made to
        # get this, it rides along on the exact same fetcher.get() call).
        potential = {
            str(cid): {
                "currentPrice": {
                    "price": str(int(1e18)),
                    "startDate": "2026-08-16T15:09:00Z",
                    "endDate": "2026-08-16T15:10:00Z",
                    "step": "STEP_TYPE_DISCOVERY",
                },
                "previousPrice": {
                    "price": str(int(2e18)),
                    "startDate": "2026-08-16T15:08:00Z",
                    "endDate": "2026-08-16T15:09:00Z",
                    "step": "STEP_TYPE_DISCOVERY",
                },
            }
            for cid in cube_item_ids
        }
        payload["data"]["currentPrices"]["potential"] = potential
    return payload


class FakeResponse:
    def __init__(self, status_code: int, payload: dict[str, Any] | None):
        self.status_code = status_code
        self._payload = payload
        self.text = "" if payload is None else json.dumps(payload)

    def json(self) -> dict[str, Any]:
        if self._payload is None:
            raise ValueError("no json body")
        return self._payload


class FakeSession:
    def __init__(self, payload_by_item_id: dict[int, dict[str, Any] | None]) -> None:
        self._payload_by_item_id = payload_by_item_id
        self.headers: dict[str, str] = {}
        self.get_calls: list[str] = []

    def get(self, url: str, params: dict[str, Any], timeout: float) -> FakeResponse:
        self.get_calls.append(url)
        item_id = int(url.rstrip("/").split("/")[-2])
        payload = self._payload_by_item_id.get(item_id)
        if payload is None:
            return FakeResponse(500, None)
        return FakeResponse(200, payload)


def _seed_active_group(conn, *, representative_item_id: int, aliases: list[int], equip_part_type: str = "CAP") -> None:
    # ★2026-08-15 fix: `equip_part_type` is part of the group's real identity
    # (schema.sql's partial unique index) -- a caller seeding more than one
    # ACTIVE group in the same test must pass distinct values.
    db.upsert_discovery_monitored_group(
        conn,
        representative_item_id=representative_item_id,
        item_name=f"Item {representative_item_id}",
        equip_level_type="RANGE_200_TO_209",
        equip_type="BOSS_X",
        equip_part_type=equip_part_type,
        alias_item_ids=aliases,
        aliases=[{"itemId": a, "itemName": f"Item {a}"} for a in aliases],
        steps_consistent=True,
        is_active=True,
        now="2026-08-15T00:00:00Z",
    )


def _make_fetcher(session: FakeSession, **kwargs: Any) -> fetcher_mod.Fetcher:
    return fetcher_mod.Fetcher(session=session, min_interval_sec=0.0, **kwargs)  # type: ignore[arg-type]


# --- (l): zero monitored groups -> zero requests ------------------------------


def test_poll_makes_no_requests_when_no_monitored_groups(tmp_path: Path) -> None:
    db_path = tmp_path / "x.sqlite"
    conn = db.connect(db_path)
    db.apply_schema(conn)
    conn.close()

    session = FakeSession({})
    ftr = _make_fetcher(session)
    result = poll_discovery.run_poll(db_path=db_path, fetcher=ftr)

    assert result == {
        "monitoredGroups": 0,
        "polled": 0,
        "failed": 0,
        "referencePolled": 0,  # IMPL_PLAN_SH57
        "referenceFailed": 0,
        "rowsWritten": 0,
        "requestsMade": 0,
        "total429": 0,
    }
    assert session.get_calls == []


# --- (g-2): exactly N requests -- representatives only, never aliases --------


def test_poll_hits_only_representatives_never_aliases(tmp_path: Path) -> None:
    db_path = tmp_path / "x.sqlite"
    conn = db.connect(db_path)
    db.apply_schema(conn)
    _seed_active_group(conn, representative_item_id=1004808, aliases=[1004808, 1004809, 1004810, 1004811, 1004812], equip_part_type="CAP")
    _seed_active_group(conn, representative_item_id=1053063, aliases=[1053063, 1053064], equip_part_type="CLOTHES")
    _seed_active_group(conn, representative_item_id=1152196, aliases=[1152196], equip_part_type="SHOULDER")
    conn.close()

    payload = _dynamicprice_payload(upgrades=[0, 1])
    session = FakeSession({1004808: payload, 1053063: payload, 1152196: payload})
    ftr = _make_fetcher(session)

    result = poll_discovery.run_poll(db_path=db_path, fetcher=ftr)

    assert result["monitoredGroups"] == 3
    assert result["polled"] == 3
    assert result["failed"] == 0
    assert result["requestsMade"] == 3  # (g-2): exactly one call per representative
    called_item_ids = {int(u.rstrip("/").split("/")[-2]) for u in session.get_calls}
    assert called_item_ids == {1004808, 1053063, 1152196}  # never 1004809/1053064/etc.


# --- (d)/(e): 25-band + previousPrice, upsert never duplicates ---------------


def test_poll_writes_current_and_previous_for_every_present_band(tmp_path: Path) -> None:
    db_path = tmp_path / "x.sqlite"
    conn = db.connect(db_path)
    db.apply_schema(conn)
    _seed_active_group(conn, representative_item_id=1004808, aliases=[1004808])
    conn.close()

    payload = _dynamicprice_payload(upgrades=list(range(25)))
    session = FakeSession({1004808: payload})
    ftr = _make_fetcher(session)

    result = poll_discovery.run_poll(db_path=db_path, fetcher=ftr)
    assert result["rowsWritten"] == 25 * 2  # current + previous per band

    conn = db.connect(db_path)
    bands, observed_at = db.latest_discovery_bands_for_item(conn, 1004808)
    assert len(bands) == 25
    assert observed_at is not None
    conn.close()


def test_poll_upsert_is_idempotent_across_runs(tmp_path: Path) -> None:
    """(e): polling the exact same upstream window twice must not add rows."""
    db_path = tmp_path / "x.sqlite"
    conn = db.connect(db_path)
    db.apply_schema(conn)
    _seed_active_group(conn, representative_item_id=1004808, aliases=[1004808])
    conn.close()

    payload = _dynamicprice_payload(upgrades=[0])
    session = FakeSession({1004808: payload})
    ftr = _make_fetcher(session)
    poll_discovery.run_poll(db_path=db_path, fetcher=ftr)
    poll_discovery.run_poll(db_path=db_path, fetcher=ftr)  # same startDates -- same upsert keys

    conn = db.connect(db_path)
    count = conn.execute("SELECT COUNT(*) FROM sf_discovery_price_history WHERE item_id = 1004808").fetchone()[0]
    assert count == 2  # current window + previous window, not 4
    conn.close()


# --- partial failure ----------------------------------------------------------


def test_poll_counts_a_failed_representative_and_keeps_going(tmp_path: Path) -> None:
    db_path = tmp_path / "x.sqlite"
    conn = db.connect(db_path)
    db.apply_schema(conn)
    _seed_active_group(conn, representative_item_id=1001, aliases=[1001], equip_part_type="CAP")
    _seed_active_group(conn, representative_item_id=1002, aliases=[1002], equip_part_type="CLOTHES")
    conn.close()

    payload = _dynamicprice_payload(upgrades=[0])
    session = FakeSession({1001: payload, 1002: None})  # 1002 -> simulated HTTP 500
    ftr = _make_fetcher(session)

    result = poll_discovery.run_poll(db_path=db_path, fetcher=ftr)
    assert result["polled"] == 1
    assert result["failed"] == 1
    assert result["requestsMade"] == 2  # both were attempted -- partial success, not abort


# --- IMPL_PLAN_SH34 §2-1: cube (potential) recording -------------------------
# (a): the accept criterion this whole plan hinges on -- writing cube data
# must never add a request. Every test below re-asserts requestsMade against
# the SAME expectation the pre-SH34 tests above already established.


CUBE_ITEM_IDS = [2711000, 2730000, 5062009, 5062010, 5062500, 5062503]  # G4 -- test data only, not hardcoded in prod code


def test_poll_writes_cube_points_from_the_same_response_with_no_extra_request(tmp_path: Path) -> None:
    db_path = tmp_path / "x.sqlite"
    conn = db.connect(db_path)
    db.apply_schema(conn)
    _seed_active_group(conn, representative_item_id=1004811, aliases=[1004811], equip_part_type="CAP")
    conn.close()

    payload = _dynamicprice_payload(upgrades=[0], cube_item_ids=CUBE_ITEM_IDS)
    session = FakeSession({1004811: payload})
    ftr = _make_fetcher(session)

    result = poll_discovery.run_poll(db_path=db_path, fetcher=ftr)
    assert result["requestsMade"] == 1  # (a): unchanged -- one GET, same as a starforce-only poll
    assert result["rowsWritten"] == (1 * 2) + (6 * 2)  # 1 band + 6 cubes, current+previous each

    conn = db.connect(db_path)
    cubes, observed_at = db.latest_discovery_cubes_for_item(conn, 1004811)
    assert set(cubes.keys()) == set(CUBE_ITEM_IDS)
    assert observed_at is not None
    conn.close()


def test_poll_cube_upsert_is_idempotent_across_runs(tmp_path: Path) -> None:
    """(c): polling the exact same upstream window twice must not add rows."""
    db_path = tmp_path / "x.sqlite"
    conn = db.connect(db_path)
    db.apply_schema(conn)
    _seed_active_group(conn, representative_item_id=1004811, aliases=[1004811])
    conn.close()

    payload = _dynamicprice_payload(upgrades=[0], cube_item_ids=CUBE_ITEM_IDS)
    session = FakeSession({1004811: payload})
    ftr = _make_fetcher(session)
    poll_discovery.run_poll(db_path=db_path, fetcher=ftr)
    poll_discovery.run_poll(db_path=db_path, fetcher=ftr)  # same startDates -- same upsert keys

    conn = db.connect(db_path)
    count = conn.execute("SELECT COUNT(*) FROM sf_discovery_cube_price_history WHERE item_id = 1004811").fetchone()[0]
    assert count == 2 * len(CUBE_ITEM_IDS)  # current + previous per cube, not doubled
    conn.close()


def test_poll_with_no_potential_in_the_response_writes_zero_cube_rows(tmp_path: Path) -> None:
    """(d)/G6: a response without a `potential` map at all (e.g. an older
    upstream shape) must not crash the poll -- it simply writes zero cube
    rows, exactly like before this plan."""
    db_path = tmp_path / "x.sqlite"
    conn = db.connect(db_path)
    db.apply_schema(conn)
    _seed_active_group(conn, representative_item_id=1004808, aliases=[1004808])
    conn.close()

    payload = _dynamicprice_payload(upgrades=[0])  # no cube_item_ids -- no `potential` key at all
    session = FakeSession({1004808: payload})
    ftr = _make_fetcher(session)
    result = poll_discovery.run_poll(db_path=db_path, fetcher=ftr)
    assert result["rowsWritten"] == 2  # starforce only, unchanged from the pre-SH34 behavior

    conn = db.connect(db_path)
    count = conn.execute("SELECT COUNT(*) FROM sf_discovery_cube_price_history").fetchone()[0]
    assert count == 0
    conn.close()


def test_poll_writes_an_unrecognized_cube_id_too(tmp_path: Path) -> None:
    """(d): a 7th (or otherwise unknown) cube itemId is still recorded --
    naming (discovery.CUBE_NAMES) is a separate, app.py-level display
    concern; the poll/storage layer never filters by a known-cube set."""
    db_path = tmp_path / "x.sqlite"
    conn = db.connect(db_path)
    db.apply_schema(conn)
    _seed_active_group(conn, representative_item_id=1004811, aliases=[1004811])
    conn.close()

    payload = _dynamicprice_payload(upgrades=[0], cube_item_ids=[9999999])
    session = FakeSession({1004811: payload})
    ftr = _make_fetcher(session)
    poll_discovery.run_poll(db_path=db_path, fetcher=ftr)

    conn = db.connect(db_path)
    cubes, _ = db.latest_discovery_cubes_for_item(conn, 1004811)
    assert set(cubes.keys()) == {9999999}
    conn.close()


# --- IMPL_PLAN_SH57: reference item (discovery.REFERENCE_ITEMS) --------------

REF_REP = 1032330  # a key of discovery.REFERENCE_ITEMS
REF_ID = 1032241  # its value's itemId


def _ref_setup(tmp_path: Path, *, with_mapped_group: bool = True) -> Path:
    db_path = tmp_path / "x.sqlite"
    conn = db.connect(db_path)
    db.apply_schema(conn)
    if with_mapped_group:
        _seed_active_group(conn, representative_item_id=REF_REP, aliases=[REF_REP], equip_part_type="EARRINGS")
    _seed_active_group(conn, representative_item_id=1113306, aliases=[1113306], equip_part_type="RING")
    conn.close()
    return db_path


def test_poll_reference_adds_exactly_one_request_and_records_into_the_separate_table(tmp_path: Path) -> None:
    payload = _dynamicprice_payload(upgrades=[0, 1])
    # baseline: the same representatives without a mapped one -> 1 request
    (tmp_path / "a").mkdir()
    base_path = _ref_setup(tmp_path / "a", with_mapped_group=False)
    base = poll_discovery.run_poll(db_path=base_path, fetcher=_make_fetcher(FakeSession({1113306: payload})))
    assert base["requestsMade"] == 1
    assert base["referencePolled"] == 0 and base["referenceFailed"] == 0

    (tmp_path / "b").mkdir()
    db_path = _ref_setup(tmp_path / "b")
    session = FakeSession({REF_REP: payload, 1113306: payload, REF_ID: payload})
    # `now` near the payload's fixed 2026-08-15 dates, so the 14-day prune keeps them
    fixture_now = datetime(2026, 8, 16, tzinfo=timezone.utc)
    result = poll_discovery.run_poll(db_path=db_path, fetcher=_make_fetcher(session), now=fixture_now)
    assert result["requestsMade"] == 3  # 2 representatives + exactly 1 reference
    assert result["polled"] == 2 and result["failed"] == 0
    assert result["referencePolled"] == 1 and result["referenceFailed"] == 0
    assert result["rowsWritten"] == 2 * (2 * 2)  # reference rows are NOT counted in rowsWritten
    assert [int(u.rstrip("/").split("/")[-2]) for u in session.get_calls] == [REF_REP, 1113306, REF_ID]

    conn = db.connect(db_path)
    ref_rows = conn.execute("SELECT COUNT(*) FROM sf_discovery_reference_price_history WHERE item_id = ?", (REF_ID,)).fetchone()[0]
    assert ref_rows == 4
    assert conn.execute("SELECT COUNT(*) FROM sf_discovery_price_history WHERE item_id = ?", (REF_ID,)).fetchone()[0] == 0
    conn.close()


def test_poll_reference_failure_does_not_change_the_representatives_result(tmp_path: Path) -> None:
    payload = _dynamicprice_payload(upgrades=[0, 1])
    (tmp_path / "ok").mkdir()
    (tmp_path / "ng").mkdir()
    ok = poll_discovery.run_poll(
        db_path=_ref_setup(tmp_path / "ok"),
        fetcher=_make_fetcher(FakeSession({REF_REP: payload, 1113306: payload, REF_ID: payload})),
    )
    ng = poll_discovery.run_poll(
        db_path=_ref_setup(tmp_path / "ng"),
        fetcher=_make_fetcher(FakeSession({REF_REP: payload, 1113306: payload, REF_ID: None})),  # reference -> HTTP 500
    )
    assert ng["referencePolled"] == 0 and ng["referenceFailed"] == 1
    for key in ("monitoredGroups", "polled", "failed", "rowsWritten"):
        assert ng[key] == ok[key]


def test_poll_reference_invalid_payload_is_counted_not_raised(tmp_path: Path) -> None:
    payload = _dynamicprice_payload(upgrades=[0])
    db_path = _ref_setup(tmp_path)
    session = FakeSession({REF_REP: payload, 1113306: payload, REF_ID: {"data": {}}})
    result = poll_discovery.run_poll(db_path=db_path, fetcher=_make_fetcher(session))
    assert result["referenceFailed"] == 1
    assert result["polled"] == 2


def test_poll_reference_deletes_only_rows_older_than_14_days(tmp_path: Path) -> None:
    from datetime import datetime, timezone

    payload = _dynamicprice_payload(upgrades=[0])
    db_path = _ref_setup(tmp_path)
    now = datetime(2026, 12, 4, 12, 0, tzinfo=timezone.utc)
    conn = db.connect(db_path)
    old = {"priceAt": "2026-11-20T11:59:00Z", "endAt": None, "price": 1.0, "step": "STEP_TYPE_CHANGE"}  # 14d 1min before
    keep = {"priceAt": "2026-11-20T12:01:00Z", "endAt": None, "price": 1.0, "step": "STEP_TYPE_CHANGE"}
    db.upsert_discovery_reference_price_points(conn, REF_ID, 0, [old, keep], "2026-12-04T00:00:00Z")
    db.upsert_discovery_price_points(conn, 1113306, 0, [old], "2026-12-04T00:00:00Z")  # main table, same old date
    conn.close()

    session = FakeSession({REF_REP: payload, 1113306: payload, REF_ID: payload})
    poll_discovery.run_poll(db_path=db_path, fetcher=_make_fetcher(session), now=now)

    conn = db.connect(db_path)
    ref_ats = {r[0] for r in conn.execute("SELECT price_at FROM sf_discovery_reference_price_history WHERE price_at < '2026-12-01'")}
    assert ref_ats == {"2026-11-20T12:01:00Z"}  # exactly the old one (1 row) was deleted
    main_old = conn.execute("SELECT COUNT(*) FROM sf_discovery_price_history WHERE price_at = '2026-11-20T11:59:00Z'").fetchone()[0]
    assert main_old == 1  # the main table is never pruned here
    conn.close()
