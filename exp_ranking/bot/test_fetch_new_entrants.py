"""Tests for fetch_new_entrants.py. A fake ranking stands in for the API."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest

import fetch_new_entrants as F
from models import SnapshotRow
from sqlite_storage import append_snapshots, init_db, load_character_meta, upsert_character_meta


class FakeRanking:
    """``levels`` is the full descending level list; page p = rows 10(p-1)+1..10p."""

    def __init__(self, levels: list[int]) -> None:
        self.levels = levels
        self.requests: list[int] = []

    def __call__(self, page: int) -> list[dict]:
        self.requests.append(page)
        start = (page - 1) * 10
        return [
            {"rank": i + 1, "level": lvl, "characterAssetKey": f"K{i + 1}"}
            for i, lvl in enumerate(self.levels[start:start + 10], start=start)
        ]


def _ranking(n_225plus: int, total: int = 20000) -> FakeRanking:
    levels = [300 - min(i // 100, 70) for i in range(n_225plus)]  # all >= 225, non-increasing
    levels += [224] * (total - n_225plus)
    return FakeRanking(levels)


def _db(tmp_path: Path, known_upto: int) -> Path:
    db = tmp_path / "t.sqlite"
    rows = [
        SnapshotRow("2026-11-28", i, 0, f"n{i}", "", "", 230, 1000 - i, "", f"K{i}")
        for i in range(1, known_upto + 1)
    ]
    append_snapshots(db, rows, "t")
    return db


@pytest.mark.parametrize("n", [1, 9, 10, 11, 5555, 10792, 19999])
def test_boundary_search_is_exact(n: int) -> None:
    fake = _ranking(n)
    page, requests = F.find_boundary_page(fake)
    assert page == (n // 10) + 1  # first page holding rank n+1 (a Lv224 row)
    assert requests <= 12


def test_unreachable_boundary_raises() -> None:
    fake = FakeRanking([300] * 20000)
    with pytest.raises(F.EntrantsError):
        F.find_boundary_page(fake)


def test_registers_unknown_lv225_only_and_skips_known(tmp_path: Path) -> None:
    fake = _ranking(10_795)  # boundary page 1080 holds ranks 10791..10800
    db = _db(tmp_path, known_upto=10_790)
    out = F.run(db, pages=20, fetch_page=fake)
    assert out["boundary_page"] == 1080
    assert out["new_entrants"] == 5  # K10791..K10795; K10796.. are Lv224
    assert out["registered"] == 5
    assert set(load_character_meta(db)) == set()  # world is blank -> not in the world map
    with sqlite3.connect(db) as c:
        keys = {r[0] for r in c.execute("SELECT character_asset_key FROM character_meta")}
    assert keys == {f"K{i}" for i in range(10_791, 10_796)}
    assert out["window_may_be_too_small"] is False


def test_only_tail_pages_are_requested(tmp_path: Path) -> None:
    fake = _ranking(10_795)
    out = F.run(_db(tmp_path, 10_790), pages=20, fetch_page=fake)
    assert out["requests"] == len(fake.requests) <= 12 + 21
    assert set(range(1060, 1081)) <= set(fake.requests)  # boundary-20 .. boundary


def test_second_run_registers_nothing(tmp_path: Path) -> None:
    fake = _ranking(10_795)
    db = _db(tmp_path, 10_790)
    F.run(db, pages=20, fetch_page=fake)
    assert F.run(db, pages=20, fetch_page=fake)["new_entrants"] == 0


def test_dry_run_registers_nothing(tmp_path: Path) -> None:
    db = _db(tmp_path, 10_790)
    out = F.run(db, pages=20, dry_run=True, fetch_page=_ranking(10_795))
    assert out["new_entrants"] == 5 and out["registered"] == 0
    with sqlite3.connect(db) as c:
        assert c.execute("SELECT COUNT(*) FROM character_meta").fetchone() == (0,)


def test_known_via_character_meta_counts_as_known(tmp_path: Path) -> None:
    db = _db(tmp_path, 10_790)
    upsert_character_meta(db, "K10791", "Ain", "t")
    assert F.run(db, pages=20, fetch_page=_ranking(10_795))["new_entrants"] == 4


def test_flags_a_window_that_is_too_small(tmp_path: Path) -> None:
    db = _db(tmp_path, 10_000)  # 795 unknown spread far beyond a 3-page window
    out = F.run(db, pages=3, dry_run=True, fetch_page=_ranking(10_795))
    assert out["window_may_be_too_small"] is True


def test_failed_page_registers_nothing(tmp_path: Path) -> None:
    fake = _ranking(10_795)

    def flaky(page: int):
        if page == 1075:
            raise F.EntrantsError("boom")
        return fake(page)

    db = _db(tmp_path, 10_790)
    with pytest.raises(F.EntrantsError):
        F.run(db, pages=20, fetch_page=flaky)
    with sqlite3.connect(db) as c:
        assert c.execute("SELECT COUNT(*) FROM character_meta").fetchone() == (0,)


def test_db_flag_required_and_missing_db_not_created(tmp_path: Path) -> None:
    with pytest.raises(SystemExit):
        F.main([])
    assert F.main(["--db", str(tmp_path / "x.sqlite")]) == 1
    assert not (tmp_path / "x.sqlite").exists()


def test_main_dry_run_makes_no_network_call(tmp_path: Path, monkeypatch) -> None:
    # main() with a real fetcher would import main.py's session; here the maker is replaced.
    db = _db(tmp_path, 10_790)
    monkeypatch.setattr(F, "make_page_fetcher", lambda **k: _ranking(10_795))
    assert F.main(["--db", str(db), "--dry-run", "--pages", "5"]) == 0
