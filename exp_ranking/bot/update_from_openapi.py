"""Write one day's ranking snapshot from the Open API (no ranking-API crawl).

Usage:
  python update_from_openapi.py --db <ranking.sqlite> [--dry-run]
                                [--snapshot-date YYYY-MM-DD] [--rps 9]
                                [--max-failures 0]

What it does
  1. Roster = every assetKey in the newest snapshot before the target day,
     plus every key in ``character_meta`` (new entrants registered by
     ``fetch_new_entrants.py``).
  2. GET ``characters/{assetKey}`` for each (<= 10 RPS), map with
     ``openapi_character``.
  3. Compute ``rank`` locally and ``rank_fluctuation`` against the previous
     snapshot day, then append the day through ``sqlite_storage``.

Rules
  * ``--db`` is required and has no default: it never falls back to the
    production DB path.
  * ``--dry-run`` reads the DB (read-only) and prints the plan. It does not
    read the API key and issues no request.
  * The API key is read only from env ``MSU_OPEN_API_KEY``. It is never
    logged, printed, or put in an exception message.
  * All-or-nothing by default: if more than ``--max-failures`` characters
    cannot be fetched, nothing is written and the exit code is 1. A day with
    holes would shift every rank below the hole, and existing guards
    (``snapshot_guard`` row-ratio check, ``daily_fetch`` G3) already treat a
    partial day as a failure. Missing values are never back-filled from older
    snapshots; with ``--max-failures N`` the failed characters are simply
    absent that day and are listed in the summary.
  * Refuses to write a day that already has rows (one writer per day).

Lateness guard: the ranking API serves the UTC 00:00 reset value all day, but
the Open API returns the value at fetch time. A run N minutes after the reset
would put N minutes of extra exp into the previous ranking day. So the run
fails (before any request when the START is late; before any write when the
FINISH is late) unless both are within ``--max-minutes-after-reset`` (default
90) of the UTC 00:00 reset of the day the run started. The check also applies
with ``--snapshot-date``; only ``--allow-late`` (recorded in the summary and
log) skips it. A finish after the next reset counts as late.

Rank order: ``(level desc, exp desc, previous-day rank asc, assetKey asc)``.
The first two keys reproduce the stored ranking-API ranks (0 inversions on
the 2026-11-29 snapshot); the last two only break exact ties deterministically.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import sqlite3
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

import requests

from models import SnapshotRow
from openapi_character import (
    MIN_LEVEL,
    OpenApiCharacter,
    OpenApiCharacterError,
    parse_character_response,
    to_snapshot_row,
)
from ranking_day import ranking_day_from_fetch
from sqlite_storage import append_snapshots, upsert_character_meta_bulk

logger = logging.getLogger(__name__)

OPENAPI_BASE = "https://openapi.msu.io/v1rc1/characters/"
API_KEY_ENV = "MSU_OPEN_API_KEY"
API_KEY_HEADER = "x-nxopen-api-key"

DEFAULT_RPS = 9.0
MAX_RPS = 10.0  # Test key limit; refuse anything above
DEFAULT_WORKERS = 6
MAX_ATTEMPTS = 5
DEFAULT_MAX_MINUTES_AFTER_RESET = 90.0
REQUEST_TIMEOUT_SEC = 30
BACKOFF_CAP_SEC = 30.0


class UpdateError(RuntimeError):
    """The run cannot produce a trustworthy day; nothing was written."""


class FatalApiError(UpdateError):
    """Authentication/authorization failed: stop the whole run immediately."""


class FetchFailure(Exception):
    """One character could not be fetched (message never contains the key)."""


# --------------------------------------------------------------------------
# rate limiting / HTTP
# --------------------------------------------------------------------------


class RateLimiter:
    """Hands out request slots at most ``rps`` per second across threads."""

    def __init__(
        self,
        rps: float,
        *,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        if not 0 < rps <= MAX_RPS:
            raise ValueError(f"rps must be in (0, {MAX_RPS}]")
        self._interval = 1.0 / rps
        self._clock = clock
        self._sleep = sleep
        self._lock = threading.Lock()
        self._next = clock()

    def wait(self) -> None:
        with self._lock:
            now = self._clock()
            slot = max(self._next, now)
            self._next = slot + self._interval
        delay = slot - now
        if delay > 0:
            self._sleep(delay)


class RunStats:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.requests = 0
        self.status_counts: dict[int, int] = {}

    def record(self, status: int) -> None:
        with self._lock:
            self.requests += 1
            self.status_counts[status] = self.status_counts.get(status, 0) + 1

    def record_transport_error(self) -> None:
        with self._lock:
            self.requests += 1
            self.status_counts[0] = self.status_counts.get(0, 0) + 1

    @property
    def n429(self) -> int:
        return self.status_counts.get(429, 0)


def read_api_key(environ: dict[str, str] | None = None) -> str:
    env = os.environ if environ is None else environ
    key = (env.get(API_KEY_ENV) or "").strip()
    if not key:
        raise UpdateError(f"environment variable {API_KEY_ENV} is not set")
    return key


def fetch_character(
    session: Any,
    api_key: str,
    asset_key: str,
    *,
    limiter: RateLimiter | None = None,
    stats: RunStats | None = None,
    sleep: Callable[[float], None] = time.sleep,
    max_attempts: int = MAX_ATTEMPTS,
) -> OpenApiCharacter:
    """One character, with retry on 429 / 5xx / transport errors.

    Raises ``FatalApiError`` on 401/403, ``FetchFailure`` when the character
    cannot be obtained. Messages carry the assetKey and status only.
    """
    last = "no attempt"
    for attempt in range(1, max_attempts + 1):
        if limiter is not None:
            limiter.wait()
        try:
            response = session.get(
                OPENAPI_BASE + asset_key,
                headers={API_KEY_HEADER: api_key},
                timeout=REQUEST_TIMEOUT_SEC,
            )
        except requests.RequestException as exc:
            if stats is not None:
                stats.record_transport_error()
            last = f"transport error {type(exc).__name__}"
            sleep(min(BACKOFF_CAP_SEC, 2.0 ** (attempt - 1)))
            continue

        status = int(response.status_code)
        if stats is not None:
            stats.record(status)
        if status in (401, 403):
            raise FatalApiError(f"Open API rejected the credentials (HTTP {status})")
        if status == 429 or status >= 500:
            last = f"HTTP {status}"
            wait = min(BACKOFF_CAP_SEC, 2.0 ** (attempt - 1))
            retry_after = response.headers.get("Retry-After") if hasattr(response, "headers") else None
            try:
                if retry_after is not None:
                    wait = min(BACKOFF_CAP_SEC, max(wait, float(retry_after)))
            except (TypeError, ValueError):
                pass
            sleep(wait)
            continue
        if status != 200:
            raise FetchFailure(f"{asset_key}: HTTP {status}")
        try:
            payload = response.json()
        except ValueError:
            last = "response is not JSON"
            sleep(min(BACKOFF_CAP_SEC, 2.0 ** (attempt - 1)))
            continue
        try:
            return parse_character_response(payload, expected_asset_key=asset_key)
        except OpenApiCharacterError as exc:
            raise FetchFailure(f"{asset_key}: {exc}") from exc
    raise FetchFailure(f"{asset_key}: gave up after {max_attempts} attempts ({last})")


def fetch_all(
    keys: list[str],
    fetch_one: Callable[[str], OpenApiCharacter],
    *,
    workers: int = DEFAULT_WORKERS,
    passes: int = 2,
) -> tuple[dict[str, OpenApiCharacter], dict[str, str]]:
    """Fetch every key; failed keys get ``passes - 1`` further sweeps.

    Returns ``(characters, failures)``. ``FatalApiError`` aborts the run.
    """
    done: dict[str, OpenApiCharacter] = {}
    failures: dict[str, str] = {}
    pending = list(keys)

    fatal: list[FatalApiError] = []

    def work(asset_key: str) -> tuple[str, OpenApiCharacter | None, str]:
        if fatal:  # credentials rejected: stop spending requests
            return asset_key, None, "skipped after fatal error"
        try:
            return asset_key, fetch_one(asset_key), ""
        except FatalApiError as exc:
            fatal.append(exc)
            return asset_key, None, "fatal"
        except FetchFailure as exc:
            return asset_key, None, str(exc)

    for sweep in range(1, max(1, passes) + 1):
        if not pending:
            break
        failures = {}
        with ThreadPoolExecutor(max_workers=workers) as pool:
            for asset_key, character, error in pool.map(work, pending):
                if character is not None:
                    done[asset_key] = character
                else:
                    failures[asset_key] = error
        if fatal:
            raise fatal[0]
        logger.info("sweep %d: ok=%d failed=%d", sweep, len(done), len(failures))
        pending = list(failures)
    return done, failures


# --------------------------------------------------------------------------
# roster / ranks
# --------------------------------------------------------------------------


def minutes_after_reset(moment: datetime, origin: datetime) -> float:
    """Minutes from the UTC 00:00 reset of ``origin``'s day to ``moment``."""
    o = origin.astimezone(timezone.utc)
    reset = o.replace(hour=0, minute=0, second=0, microsecond=0)
    return (moment.astimezone(timezone.utc) - reset).total_seconds() / 60.0


def open_readonly(db_path: Path) -> sqlite3.Connection:
    uri = "file:" + Path(db_path).resolve().as_posix() + "?mode=ro"
    return sqlite3.connect(uri, uri=True)


def load_roster(
    db_path: Path, snapshot_date: str
) -> tuple[list[str], str | None, dict[str, int], int]:
    """Return ``(roster, previous_date, previous_ranks, rows_on_target_date)``."""
    with open_readonly(db_path) as conn:
        existing = int(
            conn.execute(
                "SELECT COUNT(*) FROM ranking_snapshot WHERE snapshot_date = ?",
                (snapshot_date,),
            ).fetchone()[0]
        )
        row = conn.execute(
            "SELECT MAX(snapshot_date) FROM ranking_snapshot WHERE snapshot_date < ?",
            (snapshot_date,),
        ).fetchone()
        previous_date = str(row[0]) if row and row[0] else None
        previous_ranks: dict[str, int] = {}
        if previous_date:
            previous_ranks = {
                str(k): int(r)
                for k, r in conn.execute(
                    """
                    SELECT character_asset_key, rank FROM ranking_snapshot
                    WHERE snapshot_date = ? AND character_asset_key <> ''
                    """,
                    (previous_date,),
                )
            }
        meta_keys = {
            str(k)
            for (k,) in conn.execute(
                "SELECT character_asset_key FROM character_meta WHERE character_asset_key <> ''"
            )
        }
    roster = sorted(set(previous_ranks) | meta_keys)
    return roster, previous_date, previous_ranks, existing


def compute_ranks(
    characters: list[OpenApiCharacter], previous_ranks: dict[str, int]
) -> list[tuple[OpenApiCharacter, int, int]]:
    """``[(character, rank, rank_fluctuation)]`` ordered by rank (1..N, no gaps).

    ``rank_fluctuation = previous_rank - rank`` (positive = moved up), 0 for a
    character absent from the previous day.
    """
    unranked = float("inf")
    ordered = sorted(
        characters,
        key=lambda c: (-c.level, -c.exp, previous_ranks.get(c.asset_key, unranked), c.asset_key),
    )
    out: list[tuple[OpenApiCharacter, int, int]] = []
    for rank, character in enumerate(ordered, start=1):
        prev = previous_ranks.get(character.asset_key)
        out.append((character, rank, (prev - rank) if prev is not None else 0))
    return out


def build_rows(
    characters: dict[str, OpenApiCharacter],
    previous_ranks: dict[str, int],
    snapshot_date: str,
) -> tuple[list[SnapshotRow], int]:
    """Rows for the day; characters below Lv225 are excluded (count returned)."""
    eligible = [c for c in characters.values() if c.level >= MIN_LEVEL]
    rows = [
        to_snapshot_row(c, snapshot_date=snapshot_date, rank=rank, rank_fluctuation=fluct)
        for c, rank, fluct in compute_ranks(eligible, previous_ranks)
    ]
    return rows, len(characters) - len(eligible)


# --------------------------------------------------------------------------
# orchestration
# --------------------------------------------------------------------------


def run(
    db_path: Path,
    *,
    snapshot_date: str | None = None,
    dry_run: bool = False,
    rps: float = DEFAULT_RPS,
    workers: int = DEFAULT_WORKERS,
    max_failures: int = 0,
    max_minutes_after_reset: float = DEFAULT_MAX_MINUTES_AFTER_RESET,
    allow_late: bool = False,
    now: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
    fetch_one: Callable[[str], OpenApiCharacter] | None = None,
) -> dict[str, Any]:
    """``fetch_one`` is the test seam; production builds it from a requests session."""
    if not Path(db_path).exists():
        raise UpdateError(f"database not found: {db_path}")
    started = now()
    target_date = snapshot_date or ranking_day_from_fetch(started)
    roster, previous_date, previous_ranks, existing = load_roster(db_path, target_date)

    summary: dict[str, Any] = {
        "snapshot_date": target_date,
        "previous_date": previous_date,
        "roster": len(roster),
        "existing_rows_for_date": existing,
        "dry_run": dry_run,
        "max_minutes_after_reset": max_minutes_after_reset,
        "allow_late": allow_late,
        "start_minutes_after_reset": round(minutes_after_reset(started, started), 1),
    }
    start_late = summary["start_minutes_after_reset"] > max_minutes_after_reset
    summary["lateness_guard_would_pass_now"] = not start_late or allow_late
    if existing:
        raise UpdateError(
            f"snapshot_date {target_date} already has {existing} rows; "
            "refusing to write a second path into the same day"
        )
    if not roster:
        raise UpdateError("roster is empty (no previous snapshot and no character_meta)")
    if start_late and not allow_late and not dry_run:
        raise UpdateError(
            f"started {summary['start_minutes_after_reset']} min after the UTC reset "
            f"(> --max-minutes-after-reset {max_minutes_after_reset:g}); no request was made. "
            "Pass --allow-late only for a throwaway comparison DB."
        )
    if start_late and allow_late:
        logger.warning("--allow-late: started %s min after the reset; this day's exp is NOT reset-aligned",
                       summary["start_minutes_after_reset"])
    if dry_run:
        summary["estimated_minutes"] = round(len(roster) / rps / 60, 1)
        return summary

    stats = RunStats()
    if fetch_one is None:
        api_key = read_api_key()
        limiter = RateLimiter(rps)
        local = threading.local()

        def fetch_one(asset_key: str) -> OpenApiCharacter:  # noqa: F811
            session = getattr(local, "session", None)
            if session is None:
                session = local.session = requests.Session()
            return fetch_character(session, api_key, asset_key, limiter=limiter, stats=stats)

    t0 = time.monotonic()
    characters, failures = fetch_all(roster, fetch_one, workers=workers)
    summary["duration_sec"] = round(time.monotonic() - t0, 1)
    summary["requests"] = stats.requests
    summary["status_counts"] = {str(k): v for k, v in sorted(stats.status_counts.items())}
    summary["n429"] = stats.n429
    summary["fetched"] = len(characters)
    summary["failed"] = len(failures)
    summary["failed_keys"] = sorted(failures)[:50]

    logger.info("fetch summary: %s", json.dumps(summary, ensure_ascii=False))
    finished = now()
    summary["end_minutes_after_reset"] = round(minutes_after_reset(finished, started), 1)
    end_late = summary["end_minutes_after_reset"] > max_minutes_after_reset
    if end_late and not allow_late:
        raise UpdateError(
            f"finished {summary['end_minutes_after_reset']} min after the UTC reset "
            f"(> --max-minutes-after-reset {max_minutes_after_reset:g}); nothing was written."
        )
    if end_late:
        logger.warning("--allow-late: finished %s min after the reset", summary["end_minutes_after_reset"])
    if snapshot_date is None and ranking_day_from_fetch(finished) != target_date:
        raise UpdateError(
            f"the run crossed the UTC day boundary ({target_date} -> "
            f"{ranking_day_from_fetch(finished)}); values fetched after the reset "
            "belong to the next ranking day. Nothing was written; rerun."
        )
    if len(failures) > max_failures:
        raise UpdateError(
            f"{len(failures)} characters failed (> --max-failures {max_failures}); "
            f"nothing was written. First failures: {sorted(failures.items())[:5]}"
        )

    rows, below_min = build_rows(characters, previous_ranks, target_date)
    summary["below_min_level_excluded"] = below_min
    fetched_at = finished.isoformat(timespec="seconds")
    saved, skipped = append_snapshots(Path(db_path), rows, fetched_at)
    if saved != len(rows) or skipped:
        raise UpdateError(f"append_snapshots saved={saved} skipped={skipped} of {len(rows)}")
    summary["rows_written"] = saved
    summary["meta_world_upserts"] = upsert_character_meta_bulk(
        Path(db_path),
        [(c.asset_key, c.world_id) for c in characters.values() if c.level >= MIN_LEVEL],
        fetched_at,
    )
    return summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--db", required=True, help="target SQLite DB (no default; never implied)")
    parser.add_argument("--dry-run", action="store_true", help="plan only; no API key read, no request")
    parser.add_argument("--snapshot-date", help="override the ranking day (default: UTC date of now minus 1)")
    parser.add_argument("--rps", type=float, default=DEFAULT_RPS)
    parser.add_argument("--workers", type=int, default=DEFAULT_WORKERS)
    parser.add_argument("--max-failures", type=int, default=0)
    parser.add_argument("--max-minutes-after-reset", type=float, default=DEFAULT_MAX_MINUTES_AFTER_RESET)
    parser.add_argument("--allow-late", action="store_true",
                        help="skip the lateness guard (throwaway comparison DBs only)")
    args = parser.parse_args(argv)
    if not 0 < args.rps <= MAX_RPS:
        parser.error(f"--rps must be in (0, {MAX_RPS}]")

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    try:
        summary = run(
            Path(args.db),
            snapshot_date=args.snapshot_date,
            dry_run=args.dry_run,
            rps=args.rps,
            workers=args.workers,
            max_failures=args.max_failures,
            max_minutes_after_reset=args.max_minutes_after_reset,
            allow_late=args.allow_late,
        )
    except UpdateError as exc:
        logger.error("FAILED: %s", exc)
        return 1
    print(json.dumps(summary, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
