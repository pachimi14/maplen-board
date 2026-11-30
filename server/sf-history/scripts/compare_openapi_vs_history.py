"""IMPL_PLAN_SH50 §3 criterion 1: does the Open API price taken just before a
bucket ends match the official history API's closing value for that bucket?

For every (series, completed 4h bucket) it takes the SAME sample
`apply_openapi_bars.py` would use (the latest one in the bucket's final 10
minutes) and compares its price with `end_price` of the hourly row at the
bucket's LAST hour (``price_at`` = bucket start + 3h) -- the value the history
API delivered (via the PC relay). It reports, over all comparable pairs:

    count / exact-match rate / median relative difference / max / count > 1%

Not compared (counted separately):
  - hourly rows that came from Open API samples (`applied_hour_at`) -- those ARE
    the sample, comparing them to itself proves nothing;
  - buckets/series with no hourly row at the last hour yet (history not delivered);
  - DISCOVERY-step samples (no counterpart in the history API).

Relative difference = |sample - history| / |history| (history 0: 0 if the
sample is also 0, else infinity). The database is opened READ-ONLY.

Exit status: 0 = every compared pair within 1%, 1 = at least one pair > 1%
(the plan's stop condition -- report the distribution), 2 = nothing comparable.

Usage:
    python scripts/compare_openapi_vs_history.py --db data/sf_price_history.sqlite
    python scripts/compare_openapi_vs_history.py --db ... --since 2026-08-02T00:00:00Z
"""

from __future__ import annotations

import argparse
import math
import sqlite3
import statistics
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import db  # noqa: E402
import discovery  # noqa: E402
import apply_openapi_bars as apply  # noqa: E402

DEFAULT_DB_PATH = apply.DEFAULT_DB_PATH
THRESHOLD = 0.01  # plan §3 criterion 1: every pair within 1%
WORST_SHOWN = 5


def open_readonly(db_path: Path) -> sqlite3.Connection:
    uri = Path(db_path).resolve().as_uri() + "?mode=ro"
    return sqlite3.connect(uri, uri=True)


def relative_difference(sample_price: float, history_price: float) -> float:
    if history_price == 0:
        return 0.0 if sample_price == 0 else math.inf
    return abs(sample_price - history_price) / abs(history_price)


def _history_end_price(conn: sqlite3.Connection, series: apply._SeriesKey, price_at: str) -> float | None:
    kind, item_id, item_upgrade, sub_type = series
    if kind == "SF":
        cur = conn.execute(
            "SELECT end_price FROM sf_price_history_hourly WHERE item_id = ? AND item_upgrade = ? AND price_at = ?",
            (item_id, item_upgrade, price_at),
        )
    else:
        cur = conn.execute(
            "SELECT end_price FROM sf_cube_price_history_hourly WHERE item_id = ? AND cube_sub_type = ? AND price_at = ?",
            (item_id, sub_type, price_at),
        )
    row = cur.fetchone()
    return None if row is None else float(row[0])


def _summary(diffs: list[float]) -> dict[str, Any]:
    n = len(diffs)
    if n == 0:
        return {"count": 0, "exact": 0, "exactRate": None, "median": None, "max": None, "over1pct": 0}
    exact = sum(1 for d in diffs if d == 0.0)
    return {
        "count": n,
        "exact": exact,
        "exactRate": exact / n,
        "median": statistics.median(diffs),
        "max": max(diffs),
        "over1pct": sum(1 for d in diffs if d > THRESHOLD),
    }


def run_compare(
    *,
    conn: sqlite3.Connection,
    now: datetime | None = None,
    since: str | None = None,
    until: str | None = None,
) -> dict[str, Any]:
    if now is None:
        now = datetime.now(timezone.utc)
    now = now.astimezone(timezone.utc)

    samples = db.list_openapi_samples(conn, since=since, until=until)
    chosen = apply.select_final_window_samples(samples, now=now)
    applied = db.openapi_applied_hours(conn)

    diffs: list[float] = []
    by_kind: dict[str, list[float]] = {"SF": [], "CUBE": []}
    worst: list[dict[str, Any]] = []
    excluded_applied = no_history_row = skipped_discovery = 0

    for (series, bucket), sample in chosen.items():
        if sample["step"] == discovery.DISCOVERY_STEP:
            skipped_discovery += 1
            continue
        hour_at = apply.last_hour_of_bucket(bucket)
        if (*series, hour_at) in applied:
            excluded_applied += 1
            continue
        history = _history_end_price(conn, series, hour_at)
        if history is None:
            no_history_row += 1
            continue
        diff = relative_difference(sample["price"], history)
        diffs.append(diff)
        by_kind[series[0]].append(diff)
        worst.append(
            {"series": series, "bucket": bucket, "sample": sample["price"], "history": history, "relDiff": diff}
        )

    worst.sort(key=lambda w: w["relDiff"], reverse=True)
    return {
        "overall": _summary(diffs),
        "SF": _summary(by_kind["SF"]),
        "CUBE": _summary(by_kind["CUBE"]),
        "excludedApplied": excluded_applied,
        "noHistoryRow": no_history_row,
        "skippedDiscovery": skipped_discovery,
        "worst": worst[:WORST_SHOWN],
    }


def _fmt_summary(label: str, s: dict[str, Any]) -> str:
    if s["count"] == 0:
        return f"{label}: count=0"
    return (
        f"{label}: count={s['count']} exact={s['exact']} ({s['exactRate'] * 100:.2f}%) "
        f"median={s['median']:.3e} max={s['max']:.3e} over1pct={s['over1pct']}"
    )


def format_report(result: dict[str, Any]) -> str:
    lines = [
        _fmt_summary("overall", result["overall"]),
        _fmt_summary("  SF", result["SF"]),
        _fmt_summary("  CUBE", result["CUBE"]),
        f"not compared: appliedFromOpenApi={result['excludedApplied']} "
        f"noHistoryRow={result['noHistoryRow']} discoveryStep={result['skippedDiscovery']}",
    ]
    if result["worst"]:
        lines.append(f"largest relative differences (top {len(result['worst'])}):")
        for w in result["worst"]:
            kind, item_id, upgrade, sub = w["series"]
            band = f"star={upgrade}" if kind == "SF" else f"cube={sub}"
            lines.append(
                f"  {kind} item={item_id} {band} bucket={w['bucket']} "
                f"sample={w['sample']!r} history={w['history']!r} rel={w['relDiff']:.3e}"
            )
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=DEFAULT_DB_PATH)
    parser.add_argument("--since", help="only samples taken at or after this ISO UTC time")
    parser.add_argument("--until", help="only samples taken before this ISO UTC time")
    args = parser.parse_args()

    try:
        conn = open_readonly(args.db)
        result = run_compare(conn=conn, since=args.since, until=args.until)
        conn.close()
    except sqlite3.OperationalError as exc:
        print(f"compare_openapi_vs_history: database error: {exc}", file=sys.stderr)
        return 2

    print(format_report(result))
    if result["overall"]["count"] == 0:
        return 2
    return 1 if result["overall"]["over1pct"] > 0 else 0


if __name__ == "__main__":
    raise SystemExit(main())
