"""Discover new Lv225+ characters from the END of the ranking API (PC, on demand).

Usage:
  python fetch_new_entrants.py --db <ranking.sqlite> [--pages 20] [--dry-run]

A character that just reached Lv225 has the smallest exp, so it appears at the
tail of the ranking. Instead of crawling ~1,080 pages, this:

  1. binary-searches the boundary page (first page containing a Level < 225),
  2. fetches the ``--pages`` pages before it plus the boundary page itself,
  3. registers every Lv225+ assetKey not yet known (any snapshot day, or
     ``character_meta``) in ``character_meta`` with an empty world.

The next ``update_from_openapi.py`` run takes its roster from there and fills
the world from the Open API. This script never writes ``ranking_snapshot``.

Reuses ``main._fetch_ranking_page`` / ``main._make_session`` unchanged
(``main.py`` is not modified). All pages are fetched before anything is
written, so a failed fetch registers nothing.

If a new entrant shows up on the earliest fetched page, the tail window may be
too small; the summary sets ``window_may_be_too_small`` and a warning is
logged (acceptance criterion #5 of IMPL_PLAN_ranking-openapi.md).
"""

from __future__ import annotations

import argparse
import json
import logging
import sqlite3
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from navigator import extract_asset_key
from sqlite_storage import init_db, upsert_character_meta
from utils import normalize_int

logger = logging.getLogger(__name__)

MIN_LEVEL = 225
MAX_PAGE = 2000  # the ranking API cuts off at rank 20000 (page 2000), below Lv225
DEFAULT_PAGES = 20
DEFAULT_DELAY_SEC = 0.5
MAX_FETCH_ATTEMPTS = 5

FetchPage = Callable[[int], list[dict[str, Any]]]


class EntrantsError(RuntimeError):
    """The tail could not be read reliably; nothing was registered."""


def make_page_fetcher(
    *,
    delay_sec: float = DEFAULT_DELAY_SEC,
    sleep: Callable[[float], None] = time.sleep,
    attempts: int = MAX_FETCH_ATTEMPTS,
) -> FetchPage:
    """Build a page fetcher on the existing ranking-API helpers, with retry."""
    import main as bot_main  # imported lazily: heavy, and not needed by tests

    session = bot_main._make_session()

    def fetch(page: int) -> list[dict[str, Any]]:
        last = 0
        for attempt in range(1, attempts + 1):
            sleep(delay_sec)
            try:
                status, entries, _ = bot_main._fetch_ranking_page(session, page)
            except Exception as exc:  # noqa: BLE001 - network layer, retried below
                last = -1
                logger.warning("page %d attempt %d: %s", page, attempt, type(exc).__name__)
            else:
                if status == 200 and entries:
                    return entries
                last = status
                logger.warning("page %d attempt %d: http=%s entries=%d", page, attempt, status, len(entries))
            sleep(min(60.0, 5.0 * attempt))
        raise EntrantsError(f"ranking page {page} failed after {attempts} attempts (last http={last})")

    return fetch


def _min_level(entries: list[dict[str, Any]]) -> int:
    return min(normalize_int(e.get("level")) for e in entries)


def find_boundary_page(fetch_page: FetchPage) -> tuple[int, int]:
    """First page whose rows include a Level < 225. Returns ``(page, requests)``.

    The ranking is sorted by level desc, so "page has a row below 225" is
    monotone in the page number and a binary search is exact.
    """
    calls = 0

    def has_below(page: int) -> bool:
        nonlocal calls
        calls += 1
        return _min_level(fetch_page(page)) < MIN_LEVEL

    if not has_below(MAX_PAGE):
        raise EntrantsError(f"page {MAX_PAGE} is still Lv{MIN_LEVEL}+; boundary not reachable")
    lo, hi = 1, MAX_PAGE  # invariant: hi has a row below 225
    while lo < hi:
        mid = (lo + hi) // 2
        if has_below(mid):
            hi = mid
        else:
            lo = mid + 1
    return lo, calls


def load_known_keys(db_path: Path) -> set[str]:
    uri = "file:" + Path(db_path).resolve().as_posix() + "?mode=ro"
    with sqlite3.connect(uri, uri=True) as conn:
        keys = {
            str(k)
            for (k,) in conn.execute(
                "SELECT DISTINCT character_asset_key FROM ranking_snapshot WHERE character_asset_key <> ''"
            )
        }
        keys |= {
            str(k)
            for (k,) in conn.execute(
                "SELECT character_asset_key FROM character_meta WHERE character_asset_key <> ''"
            )
        }
    return keys


def run(
    db_path: Path,
    *,
    pages: int = DEFAULT_PAGES,
    dry_run: bool = False,
    fetch_page: FetchPage | None = None,
    now: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
) -> dict[str, Any]:
    if pages < 1:
        raise EntrantsError("--pages must be >= 1")
    if not Path(db_path).exists():
        raise EntrantsError(f"database not found: {db_path}")
    known = load_known_keys(db_path)
    fetch_page = fetch_page or make_page_fetcher()

    boundary, search_requests = find_boundary_page(fetch_page)
    first = max(1, boundary - pages)
    tail: dict[int, list[dict[str, Any]]] = {}
    for page in range(first, boundary + 1):
        tail[page] = fetch_page(page)

    entrants: dict[str, int] = {}  # assetKey -> page it was seen on
    for page, entries in tail.items():
        for entry in entries:
            key = extract_asset_key(entry)
            if not key or key in known or key in entrants:
                continue
            if normalize_int(entry.get("level")) < MIN_LEVEL:
                continue
            entrants[key] = page

    by_page: dict[str, int] = {}
    for page in entrants.values():
        by_page[str(page)] = by_page.get(str(page), 0) + 1
    too_small = first > 1 and any(page == first for page in entrants.values())
    if too_small:
        logger.warning(
            "new entrants found on the earliest fetched page %d; "
            "rerun with a larger --pages", first
        )

    summary: dict[str, Any] = {
        "dry_run": dry_run,
        "boundary_page": boundary,
        "pages_requested": pages,
        "first_page": first,
        "requests": search_requests + len(tail),
        "known_keys": len(known),
        "new_entrants": len(entrants),
        "new_entrants_by_page": by_page,
        "window_may_be_too_small": too_small,
        "registered": 0,
    }
    if entrants and not dry_run:
        init_db(Path(db_path))
        stamp = now().isoformat(timespec="seconds")
        for key in sorted(entrants):
            upsert_character_meta(Path(db_path), key, "", stamp)
        summary["registered"] = len(entrants)
    return summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--db", required=True, help="target SQLite DB (no default)")
    parser.add_argument("--pages", type=int, default=DEFAULT_PAGES, help="tail pages before the boundary (default 20)")
    parser.add_argument("--dry-run", action="store_true", help="fetch and report; register nothing")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    try:
        summary = run(Path(args.db), pages=args.pages, dry_run=args.dry_run)
    except EntrantsError as exc:
        logger.error("FAILED: %s", exc)
        return 1
    print(json.dumps(summary, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
