"""IMPL_PLAN_SH50 §0.4: save point-in-time Open API prices as SAMPLES.

Intended to run under a systemd timer 10 / 6 / 2 minutes before the end of
every 4h bucket (UTC 00/04/08/12/16/20 -- `aggregate.bucket_start`), see
`deploy/sf-history-openapi-poll.timer.example`. For every tracked equipment
(`data/sf_history_items.json`, the same list `scripts/update.py` uses) it GETs
the official Open API `dynamicprice` endpoint ONCE -- that single response
carries every star band AND every cube -- and stores each band's/cube's
CURRENT price into `sf_openapi_price_samples`.

This script ONLY stores samples. It never writes `sf_price_history_hourly` /
`sf_cube_price_history_hourly` (that is `scripts/apply_openapi_bars.py`).

"古い値で埋めない" (IMPL_PLAN_SH50 §0.3): a sample is the price at the instant
it was fetched. `apply_openapi_bars.py` only ever uses samples taken in a
bucket's FINAL 10 minutes (`FINAL_WINDOW`); if none exists that bucket stays a
hole. So a failed run is not retried "later": the next timer firing (<= 4
minutes later) is the retry, and after the last firing (2 minutes before the
bucket end) any equipment that still has no in-window sample makes this script
exit non-zero, so systemd shows the unit as failed.

Parsing reuses `discovery.py`'s existing helpers (read-only imports).
`discovery.parse_dynamicprice_points` returns current AND previous points
without saying which is which, so the CURRENT point is taken through the same
`discovery._point_from_entry` applied to `entry["currentPrice"]` directly.
`price` is already `Open API price / 1e18` (`discovery.PRICE_DIVISOR`, equal to
`fetch_latest.PRICE_DIVISOR`) -- the unit of `end_price`; no further conversion.

★秘密情報: the API key is read ONLY from the `MSU_OPEN_API_KEY` environment
variable; it is never printed, logged, or written anywhere.

Usage:
    python scripts/poll_openapi_prices.py
    python scripts/poll_openapi_prices.py --db data/x.sqlite --items data/x.json
"""

from __future__ import annotations

import argparse
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import aggregate  # noqa: E402
import cube  # noqa: E402
import db  # noqa: E402
import discovery  # noqa: E402
import fetch_latest  # noqa: E402
import fetcher as fetcher_mod  # noqa: E402
import update  # noqa: E402  (load_items only)

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "sf_price_history.sqlite"
DEFAULT_ITEMS_PATH = update.DEFAULT_ITEMS_PATH

# A sample is usable for a bucket only if taken in [end - FINAL_WINDOW, end).
FINAL_WINDOW = timedelta(minutes=10)
# This run counts as the bucket's LAST one (completeness is then enforced) when
# it starts within this long before the bucket end. The timer fires at -10/-6/-2.
FINAL_RUN_WITHIN = timedelta(minutes=4)

# 34 requests per run; stay polite and well under any limit.
POLL_MIN_INTERVAL_SEC = 0.25
DEFAULT_MAX_REQUESTS = 100

SF_BAND_COUNT = discovery.JUDGE_UPGRADE_COUNT  # itemUpgrade 0..21 only (§0.4: no ★22+)

EXIT_MISSING_SAMPLES = 1
EXIT_ABORTED = 2


def format_iso(dt: datetime) -> str:
    return aggregate.format_iso_utc(dt)


def final_window_for(bucket_start_iso: str) -> tuple[str, str]:
    """``[start, end)`` ISO strings of the bucket's final-10-minutes window."""
    end = aggregate.parse_iso_utc(aggregate.bucket_end(bucket_start_iso))
    return format_iso(end - FINAL_WINDOW), format_iso(end)


def is_final_run(now: datetime) -> bool:
    start = aggregate.bucket_start(format_iso(now))
    end = aggregate.parse_iso_utc(aggregate.bucket_end(start))
    return now >= end - FINAL_RUN_WITHIN


def parse_samples(payload: dict[str, Any], item_id: int, sampled_at: str) -> list[dict[str, Any]]:
    """Every CURRENT price in one `dynamicprice` response, as sample dicts for
    `db.insert_openapi_samples`: star bands 0..21 and the 4 tracked cubes.
    Raises `discovery.InvalidDynamicPricePayload` if there is no `starforce`
    map at all. Bands/cubes with no usable current price are simply absent."""
    samples: list[dict[str, Any]] = []

    starforce = discovery._starforce_map(payload)
    for upgrade, entry in discovery._numbered_entries(starforce):
        if not (0 <= upgrade < SF_BAND_COUNT) or not isinstance(entry, dict):
            continue
        point = discovery._point_from_entry(entry.get("currentPrice"))
        if point is None:
            continue
        samples.append(
            {
                "kind": "SF",
                "itemId": item_id,
                "itemUpgrade": upgrade,
                "sampledAt": sampled_at,
                "price": point["price"],
                "step": point["step"],
                "priceStartAt": point["priceAt"],
            }
        )

    data = payload.get("data")
    if not isinstance(data, dict):
        data = payload
    current_prices = data.get("currentPrices")
    potential = current_prices.get("potential") if isinstance(current_prices, dict) else None
    if isinstance(potential, dict):
        for sub_type in cube.CUBE_SUB_TYPES:
            entry = potential.get(str(cube.CUBE_ITEM_ID_BY_SUB_TYPE[sub_type]))
            if not isinstance(entry, dict):
                continue
            point = discovery._point_from_entry(entry.get("currentPrice"))
            if point is None:
                continue
            samples.append(
                {
                    "kind": "CUBE",
                    "itemId": item_id,
                    "cubeSubType": sub_type,
                    "sampledAt": sampled_at,
                    "price": point["price"],
                    "step": point["step"],
                    "priceStartAt": point["priceAt"],
                }
            )
    return samples


def run_poll(
    *,
    db_path: Path,
    fetcher: fetcher_mod.Fetcher,
    items: list[dict[str, Any]],
    now: datetime | None = None,
    final: bool | None = None,
) -> dict[str, Any]:
    """Poll every tracked equipment once and store the samples.

    ``final``: ``None`` = decide from ``now`` (`is_final_run`); tests/CLI can
    force it. On a final run, ``itemsWithoutSample`` lists every equipment with
    no sample in the bucket's final window (the caller turns that into a
    non-zero exit).
    """
    if now is None:
        now = datetime.now(timezone.utc)
    now = now.astimezone(timezone.utc)
    sampled_at = format_iso(now)
    if final is None:
        final = is_final_run(now)

    conn = db.connect(db_path)
    db.apply_schema(conn)

    expected_sf = db.distinct_hourly_combinations(conn)
    expected_cube = db.distinct_cube_hourly_combinations(conn)
    sf_by_item: dict[int, set[int]] = {}
    for item_id, upgrade in expected_sf:
        sf_by_item.setdefault(item_id, set()).add(upgrade)
    cube_by_item: dict[int, set[str]] = {}
    for item_id, sub_type in expected_cube:
        cube_by_item.setdefault(item_id, set()).add(sub_type)

    item_ids = [int(item["itemId"]) for item in items]
    failed_items: list[int] = []
    samples_written = 0
    combos_not_in_response = 0

    for item_id in item_ids:
        url = fetch_latest.OPEN_API_URL_TEMPLATE.format(item_id=item_id)
        try:
            status, payload, _text = fetcher.get(url, {}, endpoint="dynamicprice", note=f"openapi poll item={item_id}")
        except requests.RequestException as exc:
            failed_items.append(item_id)
            print(f"poll_openapi_prices: request failed for item={item_id}: {type(exc).__name__}", file=sys.stderr)
            continue
        if status != 200 or payload is None:
            failed_items.append(item_id)
            print(f"poll_openapi_prices: HTTP {status} for item={item_id}", file=sys.stderr)
            continue
        try:
            samples = parse_samples(payload, item_id, sampled_at)
        except discovery.InvalidDynamicPricePayload as exc:
            failed_items.append(item_id)
            print(f"poll_openapi_prices: payload invalid for item={item_id}: {exc}", file=sys.stderr)
            continue

        samples_written += db.insert_openapi_samples(conn, samples)

        got_sf = {s["itemUpgrade"] for s in samples if s["kind"] == "SF"}
        got_cube = {s["cubeSubType"] for s in samples if s["kind"] == "CUBE"}
        absent = len(sf_by_item.get(item_id, set()) - got_sf) + len(cube_by_item.get(item_id, set()) - got_cube)
        if absent:
            combos_not_in_response += absent
            print(
                f"poll_openapi_prices: item={item_id} has {absent} stored combination(s) "
                "absent from the response",
                file=sys.stderr,
            )

    items_without_sample: list[int] = []
    combos_without_sample: list[tuple[str, int, str]] = []
    if final:
        bucket = aggregate.bucket_start(sampled_at)
        window_start, window_end = final_window_for(bucket)
        have = db.item_ids_with_openapi_samples(conn, since=window_start, until=window_end)
        items_without_sample = [i for i in item_ids if i not in have]
        # Combination level: every STORED combination (hourly table) must have
        # at least one sample in the final window, else that band is a hole.
        have_keys: set[tuple[str, int, str]] = set()
        for sample in db.list_openapi_samples(conn, since=window_start, until=window_end):
            band = str(sample["itemUpgrade"]) if sample["kind"] == "SF" else sample["cubeSubType"]
            have_keys.add((sample["kind"], sample["itemId"], band))
        for item_id, upgrade in expected_sf:
            if ("SF", item_id, str(upgrade)) not in have_keys:
                combos_without_sample.append(("SF", item_id, str(upgrade)))
        for item_id, sub_type in expected_cube:
            if ("CUBE", item_id, sub_type) not in have_keys:
                combos_without_sample.append(("CUBE", item_id, sub_type))

    conn.close()

    return {
        "items": len(item_ids),
        "failedItems": failed_items,
        "samplesWritten": samples_written,
        "combosNotInResponse": combos_not_in_response,
        "final": final,
        "itemsWithoutSample": items_without_sample,
        "combosWithoutSample": combos_without_sample,
        "requestsMade": fetcher.total_requests,
        "total429": fetcher.total_429,
        "sampledAt": sampled_at,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=DEFAULT_DB_PATH)
    parser.add_argument("--items", type=Path, default=DEFAULT_ITEMS_PATH)
    parser.add_argument("--max-requests", type=int, default=DEFAULT_MAX_REQUESTS)
    parser.add_argument(
        "--final",
        action="store_true",
        help="treat this run as the bucket's last one regardless of the clock",
    )
    args = parser.parse_args()

    api_key = os.getenv("MSU_OPEN_API_KEY", "")  # ★秘密情報 -- never logged
    if not api_key:
        print("poll_openapi_prices: MSU_OPEN_API_KEY is not set -- cannot query the Open API. Aborting.", file=sys.stderr)
        return EXIT_ABORTED

    items = update.load_items(args.items)

    ftr = fetcher_mod.Fetcher(min_interval_sec=POLL_MIN_INTERVAL_SEC, max_requests=args.max_requests)
    ftr.session.headers["x-nxopen-api-key"] = api_key
    ftr.session.headers["Content-Type"] = "application/json"

    try:
        result = run_poll(db_path=args.db, fetcher=ftr, items=items, final=True if args.final else None)
    except (
        fetcher_mod.RequestBudgetExceededError,
        fetcher_mod.ConsecutiveTooManyRequestsError,
        fetcher_mod.TotalTooManyRequestsExceededError,
    ) as exc:
        print(f"poll_openapi_prices: stopped early: {type(exc).__name__}: {exc}", file=sys.stderr)
        return EXIT_ABORTED

    print(
        f"poll_openapi_prices: sampledAt={result['sampledAt']} items={result['items']} "
        f"failed={len(result['failedItems'])} samplesWritten={result['samplesWritten']} "
        f"combosNotInResponse={result['combosNotInResponse']} final={result['final']} "
        f"combosWithoutSample={len(result['combosWithoutSample'])} "
        f"requests={result['requestsMade']} x429={result['total429']}",
        file=sys.stderr,
    )
    if result["itemsWithoutSample"]:
        print(
            "poll_openapi_prices: FINAL RUN but these equipment have NO sample in the bucket's "
            f"last 10 minutes (that bucket stays a hole): {result['itemsWithoutSample']}",
            file=sys.stderr,
        )
        return EXIT_MISSING_SAMPLES
    if result["combosWithoutSample"]:
        shown = result["combosWithoutSample"][:10]
        detail = ", ".join(f"{k}/item={i}/{b}" for k, i, b in shown)
        more = len(result["combosWithoutSample"]) - len(shown)
        print(
            "poll_openapi_prices: FINAL RUN but "
            f"{len(result['combosWithoutSample'])} stored combination(s) have NO sample in the bucket's "
            f"last 10 minutes (holes): {detail}" + (f" (+{more} more)" if more > 0 else ""),
            file=sys.stderr,
        )
        return EXIT_MISSING_SAMPLES
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
