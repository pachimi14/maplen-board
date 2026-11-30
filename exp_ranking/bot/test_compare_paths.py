"""Tests for compare_paths.py using tiny hand-built DBs."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path

import pytest

import compare_paths as C
from models import SnapshotRow
from sqlite_storage import append_snapshots

DAY = "2026-11-29"


def _db(tmp_path: Path, name: str, rows: list[tuple], fetched_at: str, day: str = DAY) -> Path:
    """rows = [(key, level, exp, job)] in rank order."""
    db = tmp_path / name
    append_snapshots(
        db,
        [SnapshotRow(day, i, 0, f"n-{k}", "", job, lvl, exp, f"img/{k}", k)
         for i, (k, lvl, exp, job) in enumerate(rows, start=1)],
        fetched_at,
    )
    return db


BASE = [("A", 250, 90, "JobCode_SHADOWER"), ("B", 240, 80, "JobCode_EUNWOL4"), ("C", 230, 70, "JobCode_HERO")]


def _report(a: Path, b: Path, date: str = DAY) -> dict:
    ra, fa = C.load_day(a, date)
    rb, fb = C.load_day(b, date)
    return C.compare(ra, rb, fa, fb)


def test_identical_days_pass(tmp_path: Path) -> None:
    a = _db(tmp_path, "a.sqlite", BASE, "2026-11-30T00:10:00+00:00")
    b = _db(tmp_path, "b.sqlite", BASE, "2026-11-30T00:30:00+00:00")
    r = _report(a, b)
    assert r["common"] == 3 and r["exp_decrease"] == 0 and r["rank_match_rate"] == 1.0
    assert C.verdict(r, 0.99) == []


def test_later_fetch_with_more_exp_is_allowed(tmp_path: Path) -> None:
    a = _db(tmp_path, "a.sqlite", BASE, "2026-11-30T00:10:00+00:00")
    more = [("A", 250, 95, "Shadower"), ("B", 240, 85, "Shade"), ("C", 230, 71, "Hero")]
    b = _db(tmp_path, "b.sqlite", more, "2026-11-30T00:30:00+00:00")
    r = _report(a, b)
    assert r["exp_decrease"] == 0 and r["exp_increase"] == 3 and r["earlier_fetch"] == "a"
    assert r["info_job_display_match_rate"] == 1.0  # legacy code vs Open API name


def test_exp_decrease_is_detected_in_the_later_fetch(tmp_path: Path) -> None:
    a = _db(tmp_path, "a.sqlite", BASE, "2026-11-30T00:10:00+00:00")
    low = [("A", 250, 89, "Shadower"), ("B", 240, 80, "Shade"), ("C", 230, 70, "Hero")]
    b = _db(tmp_path, "b.sqlite", low, "2026-11-30T00:30:00+00:00")
    r = _report(a, b)
    assert r["exp_decrease"] == 1 and r["exp_decrease_sample"][0]["assetKey"] == "A"
    assert any("exp decreased" in p for p in C.verdict(r, 0.99))


def test_direction_follows_fetched_at_not_argument_order(tmp_path: Path) -> None:
    early_db = _db(tmp_path, "e.sqlite", BASE, "2026-11-30T00:10:00+00:00")
    late = [("A", 250, 95, "x"), ("B", 240, 85, "x"), ("C", 230, 75, "x")]
    late_db = _db(tmp_path, "l.sqlite", late, "2026-11-30T00:30:00+00:00")
    # openapi path fetched FIRST (b), api path later (a): higher exp in a is fine
    r = _report(late_db, early_db)
    assert r["earlier_fetch"] == "b" and r["exp_decrease"] == 0


def test_level_decrease_is_detected(tmp_path: Path) -> None:
    a = _db(tmp_path, "a.sqlite", BASE, "2026-11-30T00:10:00+00:00")
    lower = [("A", 249, 90, "x"), ("B", 240, 80, "x"), ("C", 230, 70, "x")]
    b = _db(tmp_path, "b.sqlite", lower, "2026-11-30T00:30:00+00:00")
    r = _report(a, b)
    assert r["level_decrease"] == 1 and C.verdict(r, 0.99)


def test_rank_match_rate_and_unmatched_characters(tmp_path: Path) -> None:
    a = _db(tmp_path, "a.sqlite", BASE + [("D", 225, 5, "x")], "2026-11-30T00:10:00+00:00")
    swapped = [("B", 250, 90, "x"), ("A", 250, 90, "x"), ("C", 230, 70, "x")]  # A/B swap ranks
    b = _db(tmp_path, "b.sqlite", swapped, "2026-11-30T00:30:00+00:00")
    r = _report(a, b)
    assert r["common"] == 3 and r["only_in_a"] == 1 and r["only_in_b"] == 0
    assert r["rank_match"] == 1 and round(r["rank_match_rate"], 4) == round(1 / 3, 4)
    assert r["rank_mismatch_sample"]
    assert any("rank match" in p for p in C.verdict(r, 0.99))


def test_cli_default_date_exit_codes_and_read_only(tmp_path: Path, capsys) -> None:
    a = _db(tmp_path, "a.sqlite", BASE, "2026-11-30T00:10:00+00:00")
    b = _db(tmp_path, "b.sqlite", BASE, "2026-11-30T00:30:00+00:00")
    before = (a.read_bytes(), b.read_bytes())
    assert C.main(["--a", str(a), "--b", str(b)]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["snapshot_date"] == DAY and out["pass"] is True
    assert (a.read_bytes(), b.read_bytes()) == before


def test_cli_no_shared_date_is_exit_2(tmp_path: Path) -> None:
    a = _db(tmp_path, "a.sqlite", BASE, "t", day="2026-11-28")
    b = _db(tmp_path, "b.sqlite", BASE, "t", day="2026-11-29")
    assert C.main(["--a", str(a), "--b", str(b)]) == 2


def test_cli_failure_exit_1(tmp_path: Path, capsys) -> None:
    a = _db(tmp_path, "a.sqlite", BASE, "2026-11-30T00:10:00+00:00")
    low = [("A", 250, 1, "x"), ("B", 240, 80, "x"), ("C", 230, 70, "x")]
    b = _db(tmp_path, "b.sqlite", low, "2026-11-30T00:30:00+00:00")
    assert C.main(["--a", str(a), "--b", str(b)]) == 1


def test_undiscovered_entrant_shifts_raw_ranks_but_not_the_gated_rate(tmp_path: Path) -> None:
    # path A also holds X (a new entrant) at rank 1, so every raw rank is off by one
    a = _db(tmp_path, "a.sqlite", [("X", 260, 999, "x")] + BASE, "2026-11-30T00:10:00+00:00")
    b = _db(tmp_path, "b.sqlite", BASE, "2026-11-30T00:30:00+00:00")
    r = _report(a, b)
    assert r["only_in_a"] == 1
    assert r["info_raw_rank_match_rate"] == 0.0
    assert r["rank_match_rate"] == 1.0
    assert C.verdict(r, 0.99) == []


def test_exp_increase_distribution_and_fetch_gap(tmp_path: Path) -> None:
    base = [(f"K{i}", 250 - i, 1000, "x") for i in range(1, 6)]
    a = _db(tmp_path, "a.sqlite", base, "2026-11-30T00:10:00+00:00")
    # increases: 10, 20, 30, 40, 100 for K1..K5 ; K6 would be unchanged but absent
    later = [(k, lvl, 1000 + inc, j) for (k, lvl, _, j), inc in zip(base, [10, 20, 30, 40, 100])]
    b = _db(tmp_path, "b.sqlite", later, "2026-11-30T00:40:30+00:00")
    r = _report(a, b)
    st = r["exp_increase_stats"]
    assert (st["count"], st["sum"], st["median"], st["max"]) == (5, 200, 30, 100)
    assert st["p95"] == 100  # nearest rank: ceil(0.95*5)=5th value
    assert [t["assetKey"] for t in st["top"][:2]] == ["K5", "K4"]
    assert r["fetched_at_gap_minutes"] == 30.5
    assert C.verdict(r, 0.99) == []  # increases never fail the verdict


def test_exp_increase_stats_empty_and_p95_nearest_rank() -> None:
    assert C.increase_stats([], 3)["count"] == 0
    st = C.increase_stats([(f"k{i}", i) for i in range(1, 21)], 3)  # 1..20
    assert st["p95"] == 19 and st["median"] == 10.5 and [t["increase"] for t in st["top"]] == [20, 19, 18]


# ---- prepare_copy ---------------------------------------------------------

def _two_day_db(tmp_path: Path, n: int = 5) -> Path:
    rows = [(f"K{i}", 300 - i, 100, "x") for i in range(1, n + 1)]
    db = _db(tmp_path, "src.sqlite", rows, "t", day="2026-11-28")
    append_snapshots(
        db,
        [SnapshotRow(DAY, i, 0, f"n{i}", "", "x", 300 - i, 200, "", f"K{i}") for i in range(1, n + 1)],
        "t2",
    )
    return db


def test_prepare_copy_leaves_source_untouched_and_removes_only_the_date(tmp_path: Path) -> None:
    src = _two_day_db(tmp_path)
    before = src.read_bytes()
    dst = tmp_path / "out" / "copy.sqlite"
    out = C.prepare_copy(src, dst, DAY, min_rows=5)
    assert out == {"source_rows_for_date": 5, "removed_from_copy": 5, "copy_rows_total": 5}
    assert src.read_bytes() == before
    with sqlite3.connect(dst) as c:
        assert c.execute("SELECT DISTINCT snapshot_date FROM ranking_snapshot").fetchall() == [("2026-11-28",)]
    with sqlite3.connect(src) as c:
        assert c.execute("SELECT COUNT(*) FROM ranking_snapshot").fetchone() == (10,)


def test_prepare_copy_fails_when_the_day_is_not_there_yet(tmp_path: Path) -> None:
    src = _two_day_db(tmp_path)
    with pytest.raises(SystemExit, match="not in the source DB yet"):
        C.prepare_copy(src, tmp_path / "c.sqlite", DAY, min_rows=10_000)
    assert not (tmp_path / "c.sqlite").exists()


def test_prepare_copy_refuses_to_overwrite(tmp_path: Path) -> None:
    src = _two_day_db(tmp_path)
    (tmp_path / "c.sqlite").write_bytes(b"x")
    with pytest.raises(SystemExit):
        C.prepare_copy(src, tmp_path / "c.sqlite", DAY, min_rows=5)


def test_prepare_cli(tmp_path: Path, capsys) -> None:
    src = _two_day_db(tmp_path)
    assert C.main(["prepare", "--src", str(src), "--dst", str(tmp_path / "c.sqlite"),
                   "--date", DAY, "--min-rows", "5"]) == 0
    assert json.loads(capsys.readouterr().out)["removed_from_copy"] == 5
    assert C.main(["prepare", "--src", str(src), "--dst", str(tmp_path / "d.sqlite"), "--date", DAY]) == 1
