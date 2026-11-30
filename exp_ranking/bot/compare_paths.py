"""Compare one day's snapshot produced by two paths (acceptance criterion #3).

Usage:
  python compare_paths.py --a <api_path.sqlite> --b <openapi_path.sqlite>
                          [--date YYYY-MM-DD] [--min-rank-match 0.99] [--samples 10]

Both DBs are opened read-only. The day defaults to the newest snapshot_date
present in both.

Gated (exit code 1 when violated):
  * exp decrease == 0: for a character present in both, the exp stored by the
    path that was FETCHED LATER (by ``fetched_at``) must not be below the exp
    stored by the earlier one. A later fetch may legitimately be higher (more
    time played); lower means one path is wrong.
  * level decrease == 0: same rule for level.
  * rank match rate >= --min-rank-match: both sides are first restricted to the
    characters present in both DBs and re-ranked 1..N in their own stored order;
    the rate is the share with the same position. This excludes the rank shift
    that an undiscovered new entrant (present in only one DB) causes for
    everyone below it. Those characters are reported separately
    (``only_in_a`` / ``only_in_b``), and the raw stored-rank match rate is shown
    as ``info_raw_rank_match_rate`` (it drops when entrants are undiscovered).

Helper mode (builds the starting point of the openapi path; see the
``openapi-parallel`` workflow):
  python compare_paths.py prepare --src <orig.sqlite> --dst <copy.sqlite>
                                  --date YYYY-MM-DD [--min-rows 10000]
  Copies ``src`` to ``dst`` (``src`` is opened read-only and never changed) and
  deletes only ``--date``'s ``ranking_snapshot`` rows from the copy. Fails if
  ``src`` has fewer than ``--min-rows`` rows for that day.

Informational only (best-effort columns, plan section 0.3.1): rank_fluctuation,
job display name, image_url, name.
"""

from __future__ import annotations

import argparse
import json
import math
import statistics
from datetime import datetime
import sqlite3
import sys
from pathlib import Path
from typing import Any

from job_names import format_job_name

Row = dict[str, Any]


def open_readonly(db_path: Path) -> sqlite3.Connection:
    if not Path(db_path).exists():
        raise SystemExit(f"database not found: {db_path}")
    uri = "file:" + Path(db_path).resolve().as_posix() + "?mode=ro"
    return sqlite3.connect(uri, uri=True)


def list_dates(db_path: Path) -> list[str]:
    with open_readonly(db_path) as conn:
        return [r[0] for r in conn.execute("SELECT DISTINCT snapshot_date FROM ranking_snapshot ORDER BY 1")]


def load_day(db_path: Path, snapshot_date: str) -> tuple[dict[str, Row], str]:
    """``({assetKey: row}, latest fetched_at)`` for one day; blank keys are skipped."""
    out: dict[str, Row] = {}
    fetched = ""
    with open_readonly(db_path) as conn:
        for rank, fluct, name, job, level, exp, image, key, fetched_at in conn.execute(
            """
            SELECT rank, rank_fluctuation, character_name, job_code, level, exp,
                   image_url, character_asset_key, fetched_at
            FROM ranking_snapshot WHERE snapshot_date = ? AND character_asset_key <> ''
            """,
            (snapshot_date,),
        ):
            out[str(key)] = {
                "rank": int(rank), "fluct": int(fluct), "name": name, "job": job,
                "level": int(level), "exp": int(exp), "image": image,
            }
            fetched = max(fetched, str(fetched_at or ""))
    return out, fetched


def _minutes_between(early: str, late: str) -> float | None:
    try:
        return round((datetime.fromisoformat(late) - datetime.fromisoformat(early)).total_seconds() / 60, 2)
    except ValueError:
        return None


def increase_stats(increases: list[tuple[str, int]], samples: int) -> dict[str, Any]:
    """Sum / median / p95 (nearest rank) / max of exp increases, plus the top ``samples``."""
    if not increases:
        return {"count": 0, "sum": 0, "median": None, "p95": None, "max": None, "top": []}
    amounts = sorted(v for _, v in increases)
    p95 = amounts[max(0, math.ceil(0.95 * len(amounts)) - 1)]
    top = sorted(increases, key=lambda kv: (-kv[1], kv[0]))[:samples]
    return {
        "count": len(amounts), "sum": sum(amounts), "median": statistics.median(amounts),
        "p95": p95, "max": amounts[-1], "top": [{"assetKey": k, "increase": v} for k, v in top],
    }


def compare(a: dict[str, Row], b: dict[str, Row], fetched_a: str, fetched_b: str, samples: int = 10) -> dict[str, Any]:
    # `earlier` is the side fetched first; ties are treated as a-first.
    a_first = fetched_a <= fetched_b
    common = sorted(set(a) & set(b))
    only_a = sorted(set(a) - set(b))
    only_b = sorted(set(b) - set(a))

    exp_dec: list[dict[str, Any]] = []
    lvl_dec: list[dict[str, Any]] = []
    exp_inc = lvl_diff = 0
    increases: list[tuple[str, int]] = []
    rank_ok = raw_rank_ok = fluct_ok = job_ok = image_ok = name_ok = 0
    rank_mismatch: list[dict[str, Any]] = []
    # position among the common characters, in each side's own stored order
    pos_a = {k: i for i, k in enumerate(sorted(common, key=lambda k: a[k]["rank"]), start=1)}
    pos_b = {k: i for i, k in enumerate(sorted(common, key=lambda k: b[k]["rank"]), start=1)}
    for key in common:
        ra, rb = a[key], b[key]
        early, late = (ra, rb) if a_first else (rb, ra)
        if late["exp"] < early["exp"]:
            exp_dec.append({"assetKey": key, "early_exp": early["exp"], "late_exp": late["exp"]})
        elif late["exp"] > early["exp"]:
            exp_inc += 1
            increases.append((key, late["exp"] - early["exp"]))
        if late["level"] < early["level"]:
            lvl_dec.append({"assetKey": key, "early_level": early["level"], "late_level": late["level"]})
        if ra["level"] != rb["level"]:
            lvl_diff += 1
        raw_rank_ok += ra["rank"] == rb["rank"]
        if pos_a[key] == pos_b[key]:
            rank_ok += 1
        elif len(rank_mismatch) < samples:
            rank_mismatch.append({
                "assetKey": key, "rank_a": ra["rank"], "rank_b": rb["rank"],
                "common_pos_a": pos_a[key], "common_pos_b": pos_b[key],
            })
        fluct_ok += ra["fluct"] == rb["fluct"]
        job_ok += format_job_name(ra["job"]) == format_job_name(rb["job"])
        image_ok += ra["image"] == rb["image"]
        name_ok += ra["name"] == rb["name"]

    n = len(common)
    rate = (lambda k: round(k / n, 6) if n else None)
    return {
        "rows_a": len(a), "rows_b": len(b), "common": n,
        "only_in_a": len(only_a), "only_in_b": len(only_b),
        "only_in_a_sample": only_a[:samples], "only_in_b_sample": only_b[:samples],
        "earlier_fetch": "a" if a_first else "b",
        "exp_decrease": len(exp_dec), "exp_decrease_sample": exp_dec[:samples],
        "exp_increase": exp_inc,
        "exp_increase_stats": increase_stats(increases, samples),
        "fetched_at_gap_minutes": (
            _minutes_between(fetched_a, fetched_b) if a_first else _minutes_between(fetched_b, fetched_a)
        ),
        "level_decrease": len(lvl_dec), "level_decrease_sample": lvl_dec[:samples],
        "level_differs": lvl_diff,
        "rank_match": rank_ok, "rank_match_rate": rate(rank_ok),
        "rank_mismatch_sample": rank_mismatch,
        "info_raw_rank_match_rate": rate(raw_rank_ok),
        "info_rank_fluctuation_match_rate": rate(fluct_ok),
        "info_job_display_match_rate": rate(job_ok),
        "info_image_url_match_rate": rate(image_ok),
        "info_name_match_rate": rate(name_ok),
    }


def verdict(report: dict[str, Any], min_rank_match: float) -> list[str]:
    """Reasons the comparison fails criterion #3 (empty list = pass)."""
    problems: list[str] = []
    if report["common"] == 0:
        problems.append("no common characters")
        return problems
    if report["exp_decrease"]:
        problems.append(f"exp decreased for {report['exp_decrease']} characters")
    if report["level_decrease"]:
        problems.append(f"level decreased for {report['level_decrease']} characters")
    if report["rank_match_rate"] < min_rank_match:
        problems.append(f"rank match {report['rank_match_rate']:.4%} < {min_rank_match:.2%}")
    return problems


def prepare_copy(src: Path, dst: Path, snapshot_date: str, min_rows: int = 10_000) -> dict[str, int]:
    """Copy ``src`` to ``dst`` and drop ``snapshot_date``'s rows from the copy only."""
    src, dst = Path(src), Path(dst)
    with open_readonly(src) as conn:
        have = int(conn.execute(
            "SELECT COUNT(*) FROM ranking_snapshot WHERE snapshot_date = ?", (snapshot_date,)
        ).fetchone()[0])
        if have < min_rows:
            raise SystemExit(
                f"source has {have} rows for {snapshot_date} (< {min_rows}): "
                "the legacy path's snapshot for that day is not in the source DB yet"
            )
        if dst.exists():
            raise SystemExit(f"destination already exists: {dst}")
        dst.parent.mkdir(parents=True, exist_ok=True)
        out = sqlite3.connect(dst)
        try:
            conn.backup(out)
            removed = out.execute(
                "DELETE FROM ranking_snapshot WHERE snapshot_date = ?", (snapshot_date,)
            ).rowcount
            out.commit()
            remaining = int(out.execute("SELECT COUNT(*) FROM ranking_snapshot").fetchone()[0])
        finally:
            out.close()
    return {"source_rows_for_date": have, "removed_from_copy": removed, "copy_rows_total": remaining}


def prepare_main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="compare_paths.py prepare")
    parser.add_argument("--src", required=True)
    parser.add_argument("--dst", required=True)
    parser.add_argument("--date", required=True)
    parser.add_argument("--min-rows", type=int, default=10_000)
    args = parser.parse_args(argv)
    try:
        print(json.dumps(prepare_copy(Path(args.src), Path(args.dst), args.date, args.min_rows)))
    except SystemExit as exc:
        print(f"FAILED: {exc}", file=sys.stderr)
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    if argv is None:
        argv = sys.argv[1:]
    if argv and argv[0] == "prepare":
        return prepare_main(argv[1:])
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--a", required=True, help="DB of path A (e.g. ranking-API / main.py)")
    parser.add_argument("--b", required=True, help="DB of path B (e.g. openapi)")
    parser.add_argument("--date", help="snapshot_date to compare (default: newest in both)")
    parser.add_argument("--min-rank-match", type=float, default=0.99)
    parser.add_argument("--samples", type=int, default=10)
    args = parser.parse_args(argv)

    date = args.date
    if not date:
        shared = sorted(set(list_dates(Path(args.a))) & set(list_dates(Path(args.b))))
        if not shared:
            print("no snapshot_date present in both databases", file=sys.stderr)
            return 2
        date = shared[-1]
    a, fetched_a = load_day(Path(args.a), date)
    b, fetched_b = load_day(Path(args.b), date)
    report = compare(a, b, fetched_a, fetched_b, args.samples)
    report["snapshot_date"] = date
    report["fetched_at_a"], report["fetched_at_b"] = fetched_a, fetched_b
    problems = verdict(report, args.min_rank_match)
    report["pass"] = not problems
    report["problems"] = problems
    print(json.dumps(report, ensure_ascii=False, indent=1))
    return 0 if not problems else 1


if __name__ == "__main__":
    sys.exit(main())
