"""Tests for openapi_character.py (pure mapping, no network).

The fixture is trimmed from a real public response (fields we never read, and
the owner wallet, are dropped).
"""

from __future__ import annotations

import copy

import pytest

from job_names import format_job_name
from models import SnapshotRow
from openapi_character import (
    OpenApiCharacterError,
    parse_character_response,
    to_snapshot_row,
)

ASSET = "CHARd0jb40dgurmc73cmegqg"
IMAGE = (
    "https://gamedatahub-static.msu.io/msu/platform/charimages/static/"
    "MGEzYTI1MjUwMjk5.png"
)


def _payload() -> dict:
    return {
        "success": True,
        "data": {
            "character": {
                "assetKey": ASSET,
                "image": {"imageUrl": IMAGE},
                "common": {
                    "name": "Benjapol",
                    "level": 271,
                    "world": {"code": 0, "name": "Ain"},
                    "job": {
                        "classCode": 8,
                        "className": "Thief",
                        "jobCode": 423,
                        "jobName": "Shadower",
                    },
                    "exp": "3288077158360",
                    "totalExp": "15799068841129",
                    "expr": "20.811",
                },
            }
        },
    }


def test_maps_all_columns() -> None:
    ch = parse_character_response(_payload(), expected_asset_key=ASSET)
    assert ch.asset_key == ASSET
    assert ch.name == "Benjapol"
    assert ch.level == 271
    assert ch.exp == 3_288_077_158_360
    assert ch.world_id == "Ain"
    assert ch.image_url == IMAGE
    assert ch.job_code == "Shadower"
    assert ch.class_code == "Thief"


def test_total_exp_is_never_used() -> None:
    p = _payload()
    p["data"]["character"]["common"]["totalExp"] = "999"
    assert parse_character_response(p).exp == 3_288_077_158_360


def test_exp_keeps_full_precision_beyond_float() -> None:
    p = _payload()
    p["data"]["character"]["common"]["exp"] = "9007199254740993"  # 2**53 + 1
    assert parse_character_response(p).exp == 9_007_199_254_740_993


def test_to_snapshot_row() -> None:
    ch = parse_character_response(_payload())
    row = to_snapshot_row(ch, snapshot_date="2026-11-30", rank=5, rank_fluctuation=-2)
    assert row == SnapshotRow(
        snapshot_date="2026-11-30",
        rank=5,
        rank_fluctuation=-2,
        character_name="Benjapol",
        class_code="Thief",
        job_code="Shadower",
        level=271,
        exp=3_288_077_158_360,
        image_url=IMAGE,
        character_asset_key=ASSET,
    )


@pytest.mark.parametrize(
    "mutate",
    [
        lambda c: c["common"].pop("exp"),
        lambda c: c["common"].__setitem__("exp", None),
        lambda c: c["common"].__setitem__("exp", "12.5"),
        lambda c: c["common"].__setitem__("exp", "-3"),
        lambda c: c["common"].__setitem__("exp", ""),
        lambda c: c["common"].__setitem__("exp", True),
        lambda c: c["common"].pop("level"),
        lambda c: c["common"].__setitem__("level", "abc"),
        lambda c: c["common"].__setitem__("level", 0),
        lambda c: c["common"].pop("name"),
        lambda c: c.pop("assetKey"),
    ],
)
def test_strict_fields_reject_bad_values(mutate) -> None:
    p = _payload()
    mutate(p["data"]["character"])
    with pytest.raises(OpenApiCharacterError):
        parse_character_response(p)


@pytest.mark.parametrize("payload", [None, [], {}, {"data": {}}, {"data": {"character": []}}])
def test_malformed_envelope_rejected(payload) -> None:
    with pytest.raises(OpenApiCharacterError):
        parse_character_response(payload)


def test_asset_key_mismatch_rejected() -> None:
    with pytest.raises(OpenApiCharacterError):
        parse_character_response(_payload(), expected_asset_key="CHARother")


def test_best_effort_fields_never_reject() -> None:
    p = _payload()
    c = p["data"]["character"]
    del c["image"]
    del c["common"]["world"]
    c["common"]["job"] = None
    ch = parse_character_response(p)
    assert (ch.image_url, ch.world_id, ch.job_code, ch.class_code) == ("", "", "", "")
    assert ch.exp == 3_288_077_158_360  # strict fields untouched


def test_input_is_not_mutated() -> None:
    p = _payload()
    before = copy.deepcopy(p)
    parse_character_response(p)
    assert p == before


# P0-3: display names for the Open API jobName values measured in Phase 0.
@pytest.mark.parametrize(
    ("job_name", "display"),
    [
        ("Shade", "Shade"),
        ("Dawn Warrior", "Dawn Warrior"),
        ("Arch Mage F/P", "Arch Mage(Fire / Poison)"),  # same canonical text as the legacy code
        ("Arch Mage I/L", "Arch Mage(Ice / Lightning)"),
        ("Bishop", "Bishop"),
        ("Marksman", "Marksman"),
        ("Corsair", "Corsair"),
        ("Shadower", "Shadower"),
        ("Luminous", "Luminous"),
        ("Aran", "Aran"),
        ("Bowmaster", "Bowmaster"),
        ("Night Lord", "Night Lord"),
        ("Blade Master", "Blade Master"),
    ],
)
def test_openapi_job_names_resolve_to_display(job_name: str, display: str) -> None:
    assert format_job_name(job_name) == display


def test_openapi_job_display_equals_legacy_display() -> None:
    legacy = {
        "JobCode_EUNWOL4": "Shade",
        "JobCode_SOULEMASTER": "Dawn Warrior",
        "JobCode_FP_ARCH_MAGE": "Arch Mage F/P",
        "JobCode_IL_ARCH_MAGE": "Arch Mage I/L",
        "JobCode_NIGHTLORD": "Night Lord",
    }
    for legacy_code, openapi_name in legacy.items():
        assert format_job_name(openapi_name) == format_job_name(legacy_code)
