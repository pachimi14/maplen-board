"""Tests for update_from_openapi.py. Fixtures only; no network is ever touched."""

from __future__ import annotations

import sqlite3
from datetime import datetime, timezone
from pathlib import Path

import pytest
import requests

import update_from_openapi as U
from models import SnapshotRow
from openapi_character import OpenApiCharacter
from sqlite_storage import append_snapshots, init_db, upsert_character_meta


def _char(key: str, level: int = 230, exp: int = 1000, world: str = "Ain", job: str = "Hero") -> OpenApiCharacter:
    return OpenApiCharacter(
        asset_key=key, name=f"n-{key}", level=level, exp=exp,
        class_code="Warrior", job_code=job, image_url=f"https://img/{key}.png", world_id=world,
    )


def _seed(db: Path, day: str, spec: list[tuple[str, int, int]]) -> None:
    """spec = [(assetKey, level, exp)] already in rank order."""
    rows = [
        SnapshotRow(day, i, 0, f"n-{k}", "ClassCode_X", "JobCode_HERO", lvl, exp, "", k)
        for i, (k, lvl, exp) in enumerate(spec, start=1)
    ]
    append_snapshots(db, rows, "2026-01-01T00:00:00+00:00")


def _fixed_now(day_utc: str):
    return lambda: datetime.fromisoformat(day_utc).replace(tzinfo=timezone.utc)


def _rows(db: Path, day: str):
    with sqlite3.connect(db) as c:
        return c.execute(
            "SELECT rank, character_asset_key, level, exp, rank_fluctuation, job_code, image_url "
            "FROM ranking_snapshot WHERE snapshot_date=? ORDER BY rank", (day,)).fetchall()


# ---- ranks ---------------------------------------------------------------

def test_rank_order_level_then_exp_then_prev_rank_then_key() -> None:
    chars = [
        _char("A", 230, 5), _char("B", 231, 1), _char("C", 230, 9),
        _char("D", 230, 5), _char("E", 230, 5),
    ]
    prev = {"E": 1, "D": 2}  # A has no previous rank -> after ranked ties
    out = U.compute_ranks(chars, prev)
    assert [c.asset_key for c, _, _ in out] == ["B", "C", "E", "D", "A"]
    assert [r for _, r, _ in out] == [1, 2, 3, 4, 5]


def test_rank_fluctuation_is_previous_minus_current_and_zero_for_new() -> None:
    chars = [_char("A", 230, 9), _char("B", 230, 5), _char("N", 230, 1)]
    out = {c.asset_key: f for c, _, f in U.compute_ranks(chars, {"A": 2, "B": 1})}
    assert out == {"A": 1, "B": -1, "N": 0}


def test_build_rows_excludes_below_min_level() -> None:
    chars = {"A": _char("A", 230), "L": _char("L", 224)}
    rows, below = U.build_rows(chars, {}, "2026-11-30")
    assert [r.character_asset_key for r in rows] == ["A"] and below == 1


# ---- roster ---------------------------------------------------------------

def test_roster_is_previous_day_plus_meta(tmp_path: Path) -> None:
    db = tmp_path / "t.sqlite"
    _seed(db, "2026-11-28", [("A", 230, 9), ("B", 230, 5)])
    upsert_character_meta(db, "N", "", "2026-11-29T00:00:00+00:00")
    roster, prev_date, prev_ranks, existing = U.load_roster(db, "2026-11-29")
    assert roster == ["A", "B", "N"] and prev_date == "2026-11-28"
    assert prev_ranks == {"A": 1, "B": 2} and existing == 0


# ---- dry-run --------------------------------------------------------------

def test_dry_run_makes_no_request_reads_no_key_and_writes_nothing(tmp_path: Path, monkeypatch) -> None:
    db = tmp_path / "t.sqlite"
    _seed(db, "2026-11-28", [("A", 230, 9)])
    before = db.read_bytes()

    def boom(*a, **k):
        raise AssertionError("network/session must not be touched in --dry-run")

    monkeypatch.setattr(requests.Session, "request", boom)
    monkeypatch.setattr(requests, "Session", boom)
    monkeypatch.delenv(U.API_KEY_ENV, raising=False)  # would raise if read
    assert U.main(["--db", str(db), "--dry-run", "--snapshot-date", "2026-11-29"]) == 0
    assert db.read_bytes() == before


def test_db_flag_is_required() -> None:
    with pytest.raises(SystemExit):
        U.main(["--dry-run"])


def test_missing_db_is_an_error_not_a_creation(tmp_path: Path) -> None:
    assert U.main(["--db", str(tmp_path / "nope.sqlite"), "--dry-run"]) == 1
    assert not (tmp_path / "nope.sqlite").exists()


# ---- full run -------------------------------------------------------------

def _roster_db(tmp_path: Path) -> Path:
    db = tmp_path / "t.sqlite"
    _seed(db, "2026-11-28", [("A", 240, 50), ("B", 230, 40), ("C", 230, 30)])
    upsert_character_meta(db, "N", "", "2026-11-29T00:00:00+00:00")
    return db


def test_full_run_writes_ranks_and_keeps_history_untouched(tmp_path: Path) -> None:
    db = _roster_db(tmp_path)
    history_before = _rows(db, "2026-11-28")
    data = {"A": _char("A", 240, 80), "B": _char("B", 231, 1), "C": _char("C", 232, 45),
            "N": _char("N", 225, 7, world="Fang", job="Shade")}
    out = U.run(db, fetch_one=data.__getitem__, now=_fixed_now("2026-11-30T00:10:00"), workers=2)
    assert out["snapshot_date"] == "2026-11-29" and out["rows_written"] == 4
    rows = _rows(db, "2026-11-29")
    assert [(r[0], r[1]) for r in rows] == [(1, "A"), (2, "C"), (3, "B"), (4, "N")]
    assert [r[4] for r in rows] == [0, 1, -1, 0]  # C 3->2, B 2->3, N is new
    assert _rows(db, "2026-11-28") == history_before
    assert [r[5] for r in rows][-1] == "Shade"
    with sqlite3.connect(db) as c:
        assert c.execute("SELECT world_id FROM character_meta WHERE character_asset_key='N'").fetchone() == ("Fang",)


def test_snapshot_date_follows_ranking_day(tmp_path: Path) -> None:
    db = _roster_db(tmp_path)
    data = {k: _char(k, 230, i) for i, k in enumerate("ABCN")}
    out = U.run(db, fetch_one=data.__getitem__, now=_fixed_now("2026-12-01T00:10:00"), workers=1)
    assert out["snapshot_date"] == "2026-11-30"


def test_failures_write_nothing_by_default(tmp_path: Path) -> None:
    db = _roster_db(tmp_path)

    def fetch(k: str) -> OpenApiCharacter:
        if k == "C":
            raise U.FetchFailure("C: HTTP 404")
        return _char(k)

    with pytest.raises(U.UpdateError, match="nothing was written"):
        U.run(db, fetch_one=fetch, now=_fixed_now("2026-11-30T00:10:00"), workers=1)
    assert _rows(db, "2026-11-29") == []


def test_max_failures_allows_a_hole_and_never_backfills(tmp_path: Path) -> None:
    db = _roster_db(tmp_path)

    def fetch(k: str) -> OpenApiCharacter:
        if k == "C":
            raise U.FetchFailure("C: HTTP 404")
        return _char(k, 230, {"A": 9, "B": 8, "N": 7}[k])

    out = U.run(db, fetch_one=fetch, max_failures=1, now=_fixed_now("2026-11-30T00:10:00"), workers=1)
    assert out["failed"] == 1 and out["rows_written"] == 3
    assert "C" not in [r[1] for r in _rows(db, "2026-11-29")]  # absent, not copied from 11-28


def test_failed_key_gets_a_second_sweep(tmp_path: Path) -> None:
    db = _roster_db(tmp_path)
    calls: dict[str, int] = {}

    def fetch(k: str) -> OpenApiCharacter:
        calls[k] = calls.get(k, 0) + 1
        if k == "B" and calls[k] == 1:
            raise U.FetchFailure("B: flaky")
        return _char(k, 230, 5)

    out = U.run(db, fetch_one=fetch, now=_fixed_now("2026-11-30T00:10:00"), workers=1)
    assert out["failed"] == 0 and calls["B"] == 2


def test_refuses_a_day_that_already_has_rows(tmp_path: Path) -> None:
    db = _roster_db(tmp_path)
    _seed(db, "2026-11-29", [("A", 240, 80)])
    with pytest.raises(U.UpdateError, match="already has"):
        U.run(db, fetch_one=lambda k: _char(k), now=_fixed_now("2026-11-30T00:10:00"))


def test_run_crossing_utc_midnight_writes_nothing(tmp_path: Path) -> None:
    db = _roster_db(tmp_path)
    times = iter(["2026-11-30T23:50:00", "2026-12-01T00:05:00"])
    now = lambda: datetime.fromisoformat(next(times)).replace(tzinfo=timezone.utc)  # noqa: E731
    with pytest.raises(U.UpdateError, match="crossed the UTC day"):
        U.run(db, fetch_one=lambda k: _char(k), now=now, workers=1, allow_late=True)
    with sqlite3.connect(db) as c:
        assert c.execute("SELECT COUNT(*) FROM ranking_snapshot WHERE snapshot_date='2026-11-29'").fetchone() == (0,)
        assert c.execute("SELECT COUNT(*) FROM ranking_snapshot WHERE snapshot_date='2026-11-30'").fetchone() == (0,)


def test_below_min_level_character_is_not_written(tmp_path: Path) -> None:
    db = _roster_db(tmp_path)
    data = {k: _char(k, 230, i) for i, k in enumerate("ABC")}
    data["N"] = _char("N", 224)
    out = U.run(db, fetch_one=data.__getitem__, now=_fixed_now("2026-11-30T00:10:00"), workers=1)
    assert out["below_min_level_excluded"] == 1 and out["rows_written"] == 3


# ---- HTTP layer -----------------------------------------------------------

class _Resp:
    def __init__(self, status: int, body=None, headers=None):
        self.status_code, self._body, self.headers = status, body, headers or {}

    def json(self):
        if self._body is None:
            raise ValueError("not json")
        return self._body


class _Session:
    def __init__(self, *responses):
        self.responses, self.calls = list(responses), []

    def get(self, url, headers=None, timeout=None):
        self.calls.append((url, dict(headers or {})))
        r = self.responses.pop(0)
        if isinstance(r, Exception):
            raise r
        return r


def _ok(key: str = "CHARx") -> _Resp:
    return _Resp(200, {"data": {"character": {
        "assetKey": key, "image": {"imageUrl": "u"},
        "common": {"name": "n", "level": 230, "exp": "10", "world": {"name": "Ain"},
                   "job": {"className": "Thief", "jobName": "Shadower"}}}}})


def test_fetch_character_retries_429_then_succeeds() -> None:
    sleeps: list[float] = []
    s = _Session(_Resp(429, headers={"Retry-After": "3"}), _Resp(503), _ok())
    stats = U.RunStats()
    ch = U.fetch_character(s, "SECRETKEY", "CHARx", stats=stats, sleep=sleeps.append)
    assert ch.exp == 10 and stats.n429 == 1 and stats.requests == 3
    assert sleeps[0] >= 3
    assert s.calls[0][0] == U.OPENAPI_BASE + "CHARx"
    assert s.calls[0][1] == {U.API_KEY_HEADER: "SECRETKEY"}


def test_fetch_character_404_fails_without_retry() -> None:
    s = _Session(_Resp(404))
    with pytest.raises(U.FetchFailure, match="HTTP 404"):
        U.fetch_character(s, "K", "CHARx", sleep=lambda _: None)
    assert len(s.calls) == 1


def test_fetch_character_gives_up_after_max_attempts() -> None:
    s = _Session(*[requests.ConnectionError("x")] * 3)
    with pytest.raises(U.FetchFailure, match="gave up"):
        U.fetch_character(s, "K", "CHARx", sleep=lambda _: None, max_attempts=3)


def test_unparseable_exp_is_a_failure_not_a_default() -> None:
    bad = _ok()
    bad._body["data"]["character"]["common"]["exp"] = "abc"
    with pytest.raises(U.FetchFailure):
        U.fetch_character(_Session(bad), "K", "CHARx", sleep=lambda _: None)


def test_auth_failure_is_fatal_and_key_is_never_in_messages() -> None:
    with pytest.raises(U.FatalApiError) as e:
        U.fetch_character(_Session(_Resp(401)), "SECRETKEY", "CHARx", sleep=lambda _: None)
    assert "SECRETKEY" not in str(e.value)


def test_fatal_aborts_the_whole_run_and_stops_spending_requests() -> None:
    calls = []

    def fetch(k: str):
        calls.append(k)
        raise U.FatalApiError("HTTP 401")

    with pytest.raises(U.FatalApiError):
        U.fetch_all([f"K{i}" for i in range(50)], fetch, workers=1)
    assert len(calls) == 1


def test_read_api_key_only_from_env() -> None:
    assert U.read_api_key({U.API_KEY_ENV: " abc "}) == "abc"
    with pytest.raises(U.UpdateError) as e:
        U.read_api_key({})
    assert "abc" not in str(e.value)


def test_rate_limiter_spaces_requests() -> None:
    t = [0.0]
    slept: list[float] = []

    def sleep(d: float) -> None:
        slept.append(d)
        t[0] += d

    lim = U.RateLimiter(10, clock=lambda: t[0], sleep=sleep)
    for _ in range(5):
        lim.wait()
    assert t[0] == pytest.approx(0.4)


def test_rate_limiter_rejects_above_10_rps() -> None:
    with pytest.raises(ValueError):
        U.RateLimiter(10.5)


def test_bulk_meta_upsert_skips_blank_world_and_keeps_known(tmp_path: Path) -> None:
    from sqlite_storage import load_character_meta, upsert_character_meta_bulk

    db = tmp_path / "t.sqlite"
    init_db(db)
    assert upsert_character_meta_bulk(db, [("A", "Ain"), ("B", "")], "t1") == 1
    assert upsert_character_meta_bulk(db, [("A", ""), ("B", "Fang")], "t2") == 1
    assert load_character_meta(db) == {"A": "Ain", "B": "Fang"}


# ---- lateness guard -------------------------------------------------------

def _seq_now(*stamps: str):
    it = iter(stamps)
    last = [None]

    def now():
        try:
            last[0] = datetime.fromisoformat(next(it)).replace(tzinfo=timezone.utc)
        except StopIteration:
            pass
        return last[0]

    return now


def _count_calls():
    calls: list[str] = []

    def fetch(k: str) -> OpenApiCharacter:
        calls.append(k)
        return _char(k)

    return calls, fetch


def test_late_start_makes_no_request_and_leaves_db_unchanged(tmp_path: Path) -> None:
    db = _roster_db(tmp_path)
    before = db.read_bytes()
    calls, fetch = _count_calls()
    with pytest.raises(U.UpdateError, match="no request was made"):
        U.run(db, fetch_one=fetch, now=_fixed_now("2026-11-30T15:00:00"))
    assert calls == [] and db.read_bytes() == before


def test_late_start_is_checked_even_with_explicit_snapshot_date(tmp_path: Path) -> None:
    db = _roster_db(tmp_path)
    calls, fetch = _count_calls()
    with pytest.raises(U.UpdateError):
        U.run(db, snapshot_date="2026-11-29", fetch_one=fetch, now=_fixed_now("2026-11-30T03:00:00"))
    assert calls == []


def test_late_finish_writes_nothing(tmp_path: Path) -> None:
    db = _roster_db(tmp_path)
    calls, fetch = _count_calls()
    with pytest.raises(U.UpdateError, match="finished 100.0 min"):
        U.run(db, fetch_one=fetch, now=_seq_now("2026-11-30T00:10:00", "2026-11-30T01:40:00"), workers=1)
    assert calls and _rows(db, "2026-11-29") == []


def test_allow_late_passes_and_is_recorded(tmp_path: Path) -> None:
    db = _roster_db(tmp_path)
    out = U.run(db, snapshot_date="2026-11-29", allow_late=True, fetch_one=lambda k: _char(k),
                now=_seq_now("2026-11-30T15:00:00", "2026-11-30T15:20:00"), workers=1)
    assert out["allow_late"] is True and out["rows_written"] == 4
    assert out["start_minutes_after_reset"] == 900.0 and out["end_minutes_after_reset"] == 920.0


def test_default_passes_for_0005_start_0025_finish(tmp_path: Path) -> None:
    db = _roster_db(tmp_path)
    out = U.run(db, fetch_one=lambda k: _char(k),
                now=_seq_now("2026-11-30T00:05:00", "2026-11-30T00:25:00"), workers=1)
    assert out["start_minutes_after_reset"] == 5.0 and out["end_minutes_after_reset"] == 25.0
    assert out["allow_late"] is False and out["rows_written"] == 4


def test_dry_run_reports_whether_the_guard_would_pass(tmp_path: Path) -> None:
    db = _roster_db(tmp_path)
    ok = U.run(db, dry_run=True, now=_fixed_now("2026-11-30T00:30:00"))
    assert ok["lateness_guard_would_pass_now"] is True
    late = U.run(db, dry_run=True, now=_fixed_now("2026-11-30T12:00:00"))
    assert late["lateness_guard_would_pass_now"] is False and late["start_minutes_after_reset"] == 720.0
