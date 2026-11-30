"""IMPL_PLAN_SH50 §0.4: turn Open API price SAMPLES into hourly rows (-> 4h bars).

For every (series, completed 4h bucket) this takes the LATEST sample taken in
the bucket's FINAL 10 minutes (`poll_openapi_prices.final_window_for`) and
writes ONE row into `sf_price_history_hourly` / `sf_cube_price_history_hourly`
at ``price_at = the bucket's last hour`` (bucket start + 3h), then calls the
existing `aggregate.update_combo_incremental` / `cube_aggregate.update_combo_
incremental` to derive the 4h bar. Neither of those files is changed.

"古い値で埋めない" (IMPL_PLAN_SH50 §0.3, accept criterion 2): if a series has
NO sample in the bucket's final 10 minutes, NOTHING is written for it -- the
bucket stays a hole (detectable, and repairable from the history API on the PC).
A sample from earlier in the bucket is never used as a stand-in.

What is written (and what is not):
  - only series that ALREADY have a row in the hourly table
    (`db.distinct_hourly_combinations` / `db.distinct_cube_hourly_combinations`):
    unknown combinations and stars >= 22 are never created;
  - never a `STEP_TYPE_DISCOVERY` price (if the latest in-window sample is a
    DISCOVERY one, the bucket stays a hole -- no fallback to an earlier sample);
  - values: end_price = sample price (already Open API price / 1e18; no further
    conversion), step = 2, avg/max/min = NULL, sum_enhance_count = 0,
    fetched_at = the sample's fetch time;
  - `INSERT OR IGNORE`: an existing hourly row is NEVER overwritten (so a real
    history value, if present, always wins). The sample is only marked
    (`applied_hour_at`) when its row was actually inserted.

Only completed buckets (end <= now) are handled; samples are looked at from
`--lookback-hours` ago (aligned down to a bucket start). The step is idempotent.
Not wired into any timer by this commit (IMPL_PLAN_SH50 §5 commit 3).

Usage:
    python scripts/apply_openapi_bars.py --db data/x.sqlite --dry-run
    python scripts/apply_openapi_bars.py --db data/x.sqlite
"""

from __future__ import annotations

import argparse
import sqlite3
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import aggregate  # noqa: E402
import cube_aggregate  # noqa: E402
import db  # noqa: E402
import discovery  # noqa: E402
import poll_openapi_prices as poll  # noqa: E402

DEFAULT_DB_PATH = poll.DEFAULT_DB_PATH
DEFAULT_LOOKBACK_HOURS = 48

_SeriesKey = tuple[str, int, int, str]  # (kind, item_id, item_upgrade, cube_sub_type)


def last_hour_of_bucket(bucket_start_iso: str) -> str:
    return aggregate.format_iso_utc(
        aggregate.parse_iso_utc(bucket_start_iso) + timedelta(hours=aggregate.BUCKET_HOURS - 1)
    )


def select_final_window_samples(
    samples: list[dict[str, Any]], *, now: datetime
) -> dict[tuple[_SeriesKey, str], dict[str, Any]]:
    """{(series, bucket_start): the latest sample inside that bucket's final
    10 minutes}. Samples outside the final window, and buckets that have not
    ended by ``now``, contribute nothing. ``samples`` must be ordered by
    ``sampledAt`` ascending (`db.list_openapi_samples`)."""
    chosen: dict[tuple[_SeriesKey, str], dict[str, Any]] = {}
    for sample in samples:
        bucket = aggregate.bucket_start(sample["sampledAt"])
        if aggregate.parse_iso_utc(aggregate.bucket_end(bucket)) > now:
            continue
        window_start, window_end = poll.final_window_for(bucket)
        if not (window_start <= sample["sampledAt"] < window_end):
            continue
        series: _SeriesKey = (sample["kind"], sample["itemId"], sample["itemUpgrade"], sample["cubeSubType"])
        chosen[(series, bucket)] = sample  # ascending order -> the latest wins
    return chosen


def _hourly_exists(conn: sqlite3.Connection, series: _SeriesKey, price_at: str) -> bool:
    kind, item_id, item_upgrade, sub_type = series
    if kind == "SF":
        cur = conn.execute(
            "SELECT 1 FROM sf_price_history_hourly WHERE item_id = ? AND item_upgrade = ? AND price_at = ?",
            (item_id, item_upgrade, price_at),
        )
    else:
        cur = conn.execute(
            "SELECT 1 FROM sf_cube_price_history_hourly WHERE item_id = ? AND cube_sub_type = ? AND price_at = ?",
            (item_id, sub_type, price_at),
        )
    return cur.fetchone() is not None


def run_apply(
    *,
    db_path: Path,
    now: datetime | None = None,
    lookback_hours: int = DEFAULT_LOOKBACK_HOURS,
    dry_run: bool = False,
) -> dict[str, Any]:
    if now is None:
        now = datetime.now(timezone.utc)
    now = now.astimezone(timezone.utc)

    conn = db.connect(db_path)
    if not dry_run:
        db.apply_schema(conn)

    since = aggregate.bucket_start(aggregate.format_iso_utc(now - timedelta(hours=lookback_hours)))
    samples = db.list_openapi_samples(conn, since=since)
    chosen = select_final_window_samples(samples, now=now)

    sf_combos = set(db.distinct_hourly_combinations(conn))
    cube_combos = set(db.distinct_cube_hourly_combinations(conn))

    result: dict[str, Any] = {
        "buckets": len({bucket for (_s, bucket) in chosen}),
        "candidates": len(chosen),
        "inserted": 0,
        "alreadyPresent": 0,
        "skippedDiscovery": 0,
        "skippedUnknownCombo": 0,
        "combosAggregated": 0,
        "fourHourRowsWritten": 0,
        "dryRun": dry_run,
    }

    touched: set[_SeriesKey] = set()  # series whose 4h bars must be (re)derived
    for (series, bucket), sample in sorted(chosen.items(), key=lambda kv: (kv[0][1], kv[0][0])):
        kind, item_id, item_upgrade, sub_type = series
        if sample["step"] == discovery.DISCOVERY_STEP:
            result["skippedDiscovery"] += 1
            continue
        known = (item_id, item_upgrade) in sf_combos if kind == "SF" else (item_id, sub_type) in cube_combos
        if not known:
            result["skippedUnknownCombo"] += 1
            continue

        hour_at = last_hour_of_bucket(bucket)
        if dry_run:
            if _hourly_exists(conn, series, hour_at):
                result["alreadyPresent"] += 1
            else:
                result["inserted"] += 1
            continue

        inserted = db.insert_openapi_hourly_row_if_absent(
            conn,
            kind=kind,
            item_id=item_id,
            item_upgrade=item_upgrade,
            cube_sub_type=sub_type,
            price_at=hour_at,
            end_price=sample["price"],
            fetched_at=sample["sampledAt"],
        )
        if inserted:
            db.mark_openapi_sample_applied(conn, sample["sampleId"], hour_at)
            result["inserted"] += 1
            touched.add(series)
        else:
            result["alreadyPresent"] += 1
            # A row of OURS written by an earlier (possibly interrupted) run
            # still needs its 4h bar derived -- idempotent re-derivation.
            if sample["appliedHourAt"] == hour_at:
                touched.add(series)

    if dry_run:
        conn.close()
        return result

    conn.commit()  # hourly rows + applied marks land together, before any 4h work

    generated_at = aggregate.format_iso_utc(now)
    for kind, item_id, item_upgrade, sub_type in sorted(touched):
        if kind == "SF":
            written = aggregate.update_combo_incremental(
                conn, item_id, item_upgrade, now=now, generated_at=generated_at
            )
        else:
            written = cube_aggregate.update_combo_incremental(
                conn, item_id, sub_type, now=now, generated_at=generated_at
            )
        result["combosAggregated"] += 1
        result["fourHourRowsWritten"] += written

    conn.close()
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=DEFAULT_DB_PATH)
    parser.add_argument("--lookback-hours", type=int, default=DEFAULT_LOOKBACK_HOURS)
    parser.add_argument("--dry-run", action="store_true", help="report what would be written; write nothing")
    args = parser.parse_args()

    try:
        result = run_apply(db_path=args.db, lookback_hours=args.lookback_hours, dry_run=args.dry_run)
    except sqlite3.OperationalError as exc:
        print(f"apply_openapi_bars: database error: {exc}", file=sys.stderr)
        return 2

    print(
        f"apply_openapi_bars: dryRun={result['dryRun']} buckets={result['buckets']} "
        f"candidates={result['candidates']} inserted={result['inserted']} "
        f"alreadyPresent={result['alreadyPresent']} skippedDiscovery={result['skippedDiscovery']} "
        f"skippedUnknownCombo={result['skippedUnknownCombo']} combosAggregated={result['combosAggregated']} "
        f"fourHourRowsWritten={result['fourHourRowsWritten']}",
        file=sys.stderr,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
