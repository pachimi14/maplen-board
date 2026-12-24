"""Append one UTC update to the Cube chart archive.

Run after a price reset (example: python scripts/export_cube_update.py 2026-12-24).
Uses the official hourly prospective history, never the grade-less daily DB.
The file is replaced only after every equipment/type/grade has been verified.
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import date, datetime, time, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import cube  # noqa: E402
import fetcher  # noqa: E402

TARGET = ROOT.parents[1] / "exp_ranking/web/src/sfhistory/data/cubeUpdates.json"


def quote(client, item_id, subtype, grade, start):
    stamp = int(start.timestamp())
    status, data, _ = client.get(fetcher.HISTORY_URL, {
        "itemId": item_id,
        "itemUpgradeType": "UPGRADE_PROSPECTIVE",
        "itemUpgradeSubType": subtype,
        "itemUpgrade": int(grade),
        "period": 2,
        "minTimestamp": stamp,
        "maxTimestamp": stamp + 3600,
    }, endpoint="history-prospective")
    key = (str(item_id), subtype, grade)
    if status != 200 or not data or (
        str(data.get("itemId")), data.get("itemUpgradeSubType"), str(data.get("itemUpgrade"))
    ) != key or data.get("itemUpgradeType") != "UPGRADE_PROSPECTIVE":
        raise ValueError(f"History response mismatch: {key}, status {status}")
    for point in data["points"]:
        if point["date"] == start.strftime("%Y-%m-%dT00:00:00Z"):
            value = point["endPrice"]
            if type(value) in (int, float) and value > 0:
                return value
    raise ValueError(f"No opening quote: {key} {start}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("update", type=date.fromisoformat)
    start = datetime.combine(parser.parse_args().update, time.min, tzinfo=timezone.utc)
    if datetime.now(timezone.utc).timestamp() < start.timestamp() + 3600:
        parser.error("Wait for the first hour of the update to close")
    day = start.strftime("%Y-%m-%dT00:00:00Z")
    archive = json.loads(TARGET.read_text(encoding="utf-8"))
    if archive["cubeOrder"] != list(cube.CUBE_SUB_TYPES):
        parser.error("Archive cube order mismatch")
    if any(row["date"] == day for row in archive["updates"]):
        parser.error("Date already archived")
    items = json.loads((ROOT / "data/sf_history_items.json").read_text(encoding="utf-8"))["items"]
    count = len(items) * len(cube.CUBE_GRADE_KEYS) * len(cube.CUBE_SUB_TYPES)
    client = fetcher.Fetcher(max_requests=fetcher.derive_max_requests(count))
    prices = {}
    for item in items:
        item_id = item["itemId"]
        prices[str(item_id)] = [
            [quote(client, item_id, subtype, grade, start) for subtype in cube.CUBE_SUB_TYPES]
            for grade in cube.CUBE_GRADE_KEYS
        ]
    archive["updates"].append({"date": day, "prices": prices})
    archive["updates"].sort(key=lambda row: row["date"])
    tmp = TARGET.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(archive, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf-8")
    tmp.replace(TARGET)


if __name__ == "__main__":
    main()
