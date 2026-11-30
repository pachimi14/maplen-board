"""IMPL_PLAN_SH50: scripts/poll_openapi_prices.py (offline, fake session only)."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pytest

import cube
import db
import fetcher as fetcher_mod
import poll_openapi_prices as poll

UTC = timezone.utc


def _entry(price: float, step: str = "STEP_TYPE_CHANGE", start: str = "2026-08-01T03:58:00Z") -> dict[str, Any]:
    return {
        "currentPrice": {"price": str(int(price * 1e18)), "startDate": start, "endDate": "x", "step": step},
        "previousPrice": {"price": str(int(1 * 1e18)), "startDate": "2026-08-01T03:57:00Z", "endDate": "y", "step": step},
    }


def _payload(*, bands: int = 25, cubes: list[int] | None = None, price: float = 10.0) -> dict[str, Any]:
    if cubes is None:
        cubes = [2711000, 2730000, *cube.CUBE_ITEM_ID_BY_SUB_TYPE.values()]
    return {
        "data": {
            "currentPrices": {
                "starforce": {str(u): _entry(price + u) for u in range(bands)},
                "potential": {str(c): _entry(5.0) for c in cubes},
            }
        }
    }


class FakeResponse:
    def __init__(self, status_code: int, payload: dict[str, Any] | None):
        self.status_code = status_code
        self._payload = payload
        self.text = ""

    def json(self) -> dict[str, Any]:
        if self._payload is None:
            raise ValueError("no json")
        return self._payload


class FakeSession:
    def __init__(self, payloads: dict[int, dict[str, Any] | None]) -> None:
        self.payloads = payloads
        self.headers: dict[str, str] = {}
        self.calls: list[str] = []

    def get(self, url: str, params: dict[str, Any], timeout: float) -> FakeResponse:
        self.calls.append(url)
        item_id = int(url.rstrip("/").split("/")[-2])
        payload = self.payloads.get(item_id)
        return FakeResponse(200, payload) if payload is not None else FakeResponse(500, None)


def _fetcher(session: FakeSession) -> fetcher_mod.Fetcher:
    return fetcher_mod.Fetcher(session=session, min_interval_sec=0.0)  # type: ignore[arg-type]


def _items(*ids: int) -> list[dict[str, Any]]:
    return [{"itemId": i} for i in ids]


def _dt(h: int, m: int, s: int = 0) -> datetime:
    return datetime(2026, 8, 1, h, m, s, tzinfo=UTC)


def test_parse_samples_keeps_only_bands_0_to_21_and_four_cubes() -> None:
    samples = poll.parse_samples(_payload(), 7, "2026-08-01T03:50:00Z")
    sf = [s for s in samples if s["kind"] == "SF"]
    cubes_ = [s for s in samples if s["kind"] == "CUBE"]
    assert sorted(s["itemUpgrade"] for s in sf) == list(range(22))
    assert sorted(s["cubeSubType"] for s in cubes_) == sorted(cube.CUBE_SUB_TYPES)


def test_parse_samples_uses_current_price_divided_by_1e18() -> None:
    samples = poll.parse_samples(_payload(price=10.0), 7, "T")
    band3 = next(s for s in samples if s["kind"] == "SF" and s["itemUpgrade"] == 3)
    assert band3["price"] == pytest.approx(13.0)  # current (10+3), not previous (1.0)
    assert band3["step"] == "STEP_TYPE_CHANGE"
    assert band3["priceStartAt"] == "2026-08-01T03:58:00Z"


def test_parse_samples_skips_band_without_usable_current_price() -> None:
    payload = _payload(bands=3)
    del payload["data"]["currentPrices"]["starforce"]["1"]["currentPrice"]
    samples = poll.parse_samples(payload, 7, "T")
    assert sorted(s["itemUpgrade"] for s in samples if s["kind"] == "SF") == [0, 2]


def test_parse_samples_without_starforce_raises() -> None:
    with pytest.raises(poll.discovery.InvalidDynamicPricePayload):
        poll.parse_samples({"data": {"currentPrices": {}}}, 7, "T")


def test_parse_samples_without_potential_yields_only_sf() -> None:
    payload = _payload(bands=2)
    del payload["data"]["currentPrices"]["potential"]
    assert {s["kind"] for s in poll.parse_samples(payload, 7, "T")} == {"SF"}


def test_run_poll_stores_samples_one_request_per_item_and_no_hourly_rows(tmp_path: Path) -> None:
    db_path = tmp_path / "x.sqlite"
    session = FakeSession({1: _payload(), 2: _payload()})
    result = poll.run_poll(db_path=db_path, fetcher=_fetcher(session), items=_items(1, 2), now=_dt(3, 50))
    assert len(session.calls) == 2
    assert result["samplesWritten"] == 2 * (22 + 4)
    conn = db.connect(db_path)
    assert db.count_openapi_samples(conn) == 52
    assert db.count_hourly_rows(conn) == 0
    assert db.count_cube_hourly_rows(conn) == 0
    assert {r["sampledAt"] for r in db.list_openapi_samples(conn)} == {"2026-08-01T03:50:00Z"}


def test_run_poll_counts_failed_item_and_continues(tmp_path: Path) -> None:
    session = FakeSession({1: None, 2: _payload()})
    result = poll.run_poll(db_path=tmp_path / "x.sqlite", fetcher=_fetcher(session), items=_items(1, 2), now=_dt(3, 50))
    assert result["failedItems"] == [1]
    assert result["samplesWritten"] == 26
    assert result["itemsWithoutSample"] == []  # not a final run -> not enforced


def test_final_run_flags_equipment_with_no_sample_in_the_final_window(tmp_path: Path) -> None:
    session = FakeSession({1: None, 2: _payload()})
    result = poll.run_poll(db_path=tmp_path / "x.sqlite", fetcher=_fetcher(session), items=_items(1, 2), now=_dt(3, 58))
    assert result["final"] is True
    assert result["itemsWithoutSample"] == [1]


def test_final_run_accepts_an_earlier_in_window_sample(tmp_path: Path) -> None:
    db_path = tmp_path / "x.sqlite"
    poll.run_poll(db_path=db_path, fetcher=_fetcher(FakeSession({1: _payload()})), items=_items(1), now=_dt(3, 50))
    result = poll.run_poll(db_path=db_path, fetcher=_fetcher(FakeSession({1: None})), items=_items(1), now=_dt(3, 58))
    assert result["failedItems"] == [1]
    assert result["itemsWithoutSample"] == []


def test_final_run_does_not_accept_a_sample_from_before_the_window(tmp_path: Path) -> None:
    db_path = tmp_path / "x.sqlite"
    poll.run_poll(db_path=db_path, fetcher=_fetcher(FakeSession({1: _payload()})), items=_items(1), now=_dt(3, 40))
    result = poll.run_poll(db_path=db_path, fetcher=_fetcher(FakeSession({1: None})), items=_items(1), now=_dt(3, 58))
    assert result["itemsWithoutSample"] == [1]


@pytest.mark.parametrize(
    "h,m,expected",
    [(3, 50, False), (3, 54, False), (3, 55, False), (3, 56, True), (3, 58, True), (7, 58, True), (0, 2, False), (23, 58, True)],
)
def test_is_final_run(h: int, m: int, expected: bool) -> None:
    assert poll.is_final_run(_dt(h, m)) is expected


def test_final_window_for_is_last_ten_minutes() -> None:
    assert poll.final_window_for("2026-08-01T00:00:00Z") == ("2026-08-01T03:50:00Z", "2026-08-01T04:00:00Z")
    assert poll.final_window_for("2026-08-01T20:00:00Z") == ("2026-08-01T23:50:00Z", "2026-08-02T00:00:00Z")


def test_run_poll_reports_stored_combinations_absent_from_response(tmp_path: Path) -> None:
    db_path = tmp_path / "x.sqlite"
    conn = db.connect(db_path)
    db.apply_schema(conn)
    db.upsert_hourly_rows(conn, 1, 30, [{"date": "2026-08-01T00:00:00Z", "endPrice": 1.0}], "F")  # band 30: never returned
    db.upsert_hourly_rows(conn, 1, 3, [{"date": "2026-08-01T00:00:00Z", "endPrice": 1.0}], "F")
    conn.close()
    result = poll.run_poll(db_path=db_path, fetcher=_fetcher(FakeSession({1: _payload()})), items=_items(1), now=_dt(3, 50))
    assert result["combosNotInResponse"] == 1


def test_run_poll_never_touches_existing_hourly_rows(tmp_path: Path) -> None:
    db_path = tmp_path / "x.sqlite"
    conn = db.connect(db_path)
    db.apply_schema(conn)
    db.upsert_hourly_rows(conn, 1, 3, [{"date": "2026-08-01T03:00:00Z", "endPrice": 1.0}], "F")
    before = conn.execute("SELECT * FROM sf_price_history_hourly").fetchall()
    conn.close()
    poll.run_poll(db_path=db_path, fetcher=_fetcher(FakeSession({1: _payload()})), items=_items(1), now=_dt(3, 58))
    conn = db.connect(db_path)
    assert conn.execute("SELECT * FROM sf_price_history_hourly").fetchall() == before


def test_main_without_api_key_aborts_without_requests(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    items_path = tmp_path / "items.json"
    items_path.write_text(json.dumps({"items": _items(1)}), encoding="utf-8")
    import sys

    argv = sys.argv
    sys.argv = ["poll", "--db", str(tmp_path / "x.sqlite"), "--items", str(items_path)]
    try:
        assert poll.main() == poll.EXIT_ABORTED
    finally:
        sys.argv = argv
    assert "MSU_OPEN_API_KEY is not set" in capsys.readouterr().err


def _seed_two_bands(db_path: Path) -> None:
    conn = db.connect(db_path)
    db.apply_schema(conn)
    for upgrade in (3, 4):
        db.upsert_hourly_rows(conn, 1, upgrade, [{"date": "2026-08-01T00:00:00Z", "endPrice": 1.0}], "F")
    db.upsert_cube_hourly_rows(conn, 1, "RED", [{"date": "2026-08-01T00:00:00Z", "endPrice": 1.0}], "F")
    conn.close()


def _payload_missing_band(band: int) -> dict[str, Any]:
    payload = _payload()
    del payload["data"]["currentPrices"]["starforce"][str(band)]
    return payload


def test_final_run_flags_a_stored_band_missing_while_the_equipment_is_present(tmp_path: Path) -> None:
    db_path = tmp_path / "x.sqlite"
    _seed_two_bands(db_path)
    result = poll.run_poll(db_path=db_path, fetcher=_fetcher(FakeSession({1: _payload_missing_band(4)})), items=_items(1), now=_dt(3, 58))
    assert result["itemsWithoutSample"] == []
    assert result["combosWithoutSample"] == [("SF", 1, "4")]


def test_final_run_flags_a_missing_cube(tmp_path: Path) -> None:
    db_path = tmp_path / "x.sqlite"
    _seed_two_bands(db_path)
    payload = _payload(cubes=[2711000])
    result = poll.run_poll(db_path=db_path, fetcher=_fetcher(FakeSession({1: payload})), items=_items(1), now=_dt(3, 58))
    assert result["combosWithoutSample"] == [("CUBE", 1, "RED")]


def test_non_final_run_does_not_report_combination_holes(tmp_path: Path) -> None:
    db_path = tmp_path / "x.sqlite"
    _seed_two_bands(db_path)
    result = poll.run_poll(db_path=db_path, fetcher=_fetcher(FakeSession({1: _payload_missing_band(4)})), items=_items(1), now=_dt(3, 50))
    assert result["combosWithoutSample"] == []


def test_empty_hourly_tables_mean_zero_combination_holes(tmp_path: Path) -> None:
    result = poll.run_poll(db_path=tmp_path / "new.sqlite", fetcher=_fetcher(FakeSession({1: _payload()})), items=_items(1), now=_dt(3, 58))
    assert result["combosWithoutSample"] == []


def _run_main(monkeypatch, tmp_path: Path, now: datetime, payload: dict[str, Any]) -> int:
    import sys

    _seed_two_bands(tmp_path / "x.sqlite")
    items_path = tmp_path / "items.json"
    items_path.write_text(json.dumps({"items": _items(1)}), encoding="utf-8")
    monkeypatch.setenv("MSU_OPEN_API_KEY", "synthetic-test-value")
    real_run = poll.run_poll
    monkeypatch.setattr(
        poll, "run_poll",
        lambda **kw: real_run(**{**kw, "fetcher": _fetcher(FakeSession({1: payload})), "now": now}),
    )
    monkeypatch.setattr(sys, "argv", ["poll", "--db", str(tmp_path / "x.sqlite"), "--items", str(items_path)])
    return poll.main()


def test_main_exits_1_on_final_run_with_a_band_hole_and_prints_breakdown(monkeypatch, tmp_path: Path, capsys) -> None:
    assert _run_main(monkeypatch, tmp_path, _dt(3, 58), _payload_missing_band(4)) == poll.EXIT_MISSING_SAMPLES
    err = capsys.readouterr().err
    assert "combosWithoutSample=1" in err
    assert "SF/item=1/4" in err
    assert "synthetic-test-value" not in err


def test_main_exits_0_on_non_final_run_with_the_same_hole(monkeypatch, tmp_path: Path) -> None:
    assert _run_main(monkeypatch, tmp_path, _dt(3, 50), _payload_missing_band(4)) == 0
