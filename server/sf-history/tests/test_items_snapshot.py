"""Checks the committed item list itself (data/sf_history_items.json). No network (IMPL_PLAN_SH64 section 4)."""
import json
from pathlib import Path

ITEMS_PATH = Path(__file__).resolve().parent.parent / "data" / "sf_history_items.json"
ADDED_IDS = (1032330, 1113306, 1122430, 1122443)


def _items():
    with open(ITEMS_PATH, encoding="utf-8") as f:
        return json.load(f)["items"]


def test_item_count_is_38():
    assert len(_items()) == 38


def test_item_ids_are_unique():
    ids = [it["itemId"] for it in _items()]
    assert len(ids) == len(set(ids))


def test_alias_ids_do_not_overlap_between_entries():
    seen = {}
    for it in _items():
        for alias_id in it["aliasItemIds"]:
            assert alias_id not in seen, (alias_id, seen.get(alias_id), it["itemId"])
            seen[alias_id] = it["itemId"]


def test_every_entry_has_required_keys_and_own_id_in_aliases():
    for it in _items():
        for key in ("itemId", "itemName", "aliasItemIds", "maxStar", "aliases"):
            assert key in it, (it.get("itemId"), key)
        assert it["itemId"] in it["aliasItemIds"], it["itemId"]


def test_four_added_items_present_with_max_star_22_and_single_alias():
    by_id = {it["itemId"]: it for it in _items()}
    for item_id in ADDED_IDS:
        assert item_id in by_id, item_id
        assert by_id[item_id]["maxStar"] == 22, item_id
        assert by_id[item_id]["aliasItemIds"] == [item_id], item_id


def test_max_star_is_20_or_22_everywhere():
    for it in _items():
        assert it["maxStar"] in (20, 22), (it["itemId"], it["maxStar"])
