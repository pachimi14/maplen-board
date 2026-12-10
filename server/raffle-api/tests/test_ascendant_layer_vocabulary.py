from __future__ import annotations

import json
from pathlib import Path

import pytest

from normalizer import S12_ASCENDANT_TIER_BY_BOSS as ASCENDANT_TIER_BY_BOSS, TARGET_BOSSES, _ascendant_for_boss, normalize_live_history
from contracts import CreateJobRequest

# Real-layer-name regression guard (docs/IMPL_PLAN_RAFFLE_ASCENDANT_MATCH.md).
#
# The fixture is a machine snapshot of the official Ascendant `contents.layerName`
# vocabulary actually observed in production (10 entries). It is intentionally NOT
# hand-authored so that `_ascendant_for_boss` regressions against the real layer-name
# vocabulary are caught even when synthetic unit-test fixtures stay green -- this is the
# same class of defect as LULU-119 (external vocabulary vs. code-side expectations going
# unchecked), just for Ascendant layer names instead of item tier0/tier1.
BOSS_CODE_TO_DISPLAY_NAME = {code: name for name, code in TARGET_BOSSES.items()}


def _load_layer_names() -> list[str]:
    root = Path(__file__).resolve().parents[3]
    path = root / "testdata" / "raffle" / "v1" / "ascendant-layers.json"
    return json.loads(path.read_text(encoding="utf-8"))["ascendantLayerNames"]


LAYER_NAMES = _load_layer_names()
RAFFLED_AT = "2026-12-10T00:00:00Z"


def _synthetic_layers_and_histories(layer_names: list[str]) -> tuple[dict[str, dict], list[dict]]:
    layers_by_id: dict[str, dict] = {}
    histories: list[dict] = []
    for index, layer_name in enumerate(layer_names):
        layer_id = f"ascendant-{index}"
        layers_by_id[layer_id] = {"contents": {"groupName": "Ascendant Tier Raffle", "layerName": layer_name}}
        histories.append({"layerId": layer_id, "raffledAt": "2026-08-20T00:00:00Z", "prizes": []})
    return layers_by_id, histories


def test_vocabulary_fixture_has_expected_size() -> None:
    assert len(LAYER_NAMES) == 10


@pytest.mark.parametrize(("boss_code", "raw_difficulty"), list(ASCENDANT_TIER_BY_BOSS.keys()))
def test_every_tier_table_entry_resolves_uniquely_against_the_real_layer_vocabulary(
    boss_code: str, raw_difficulty: str
) -> None:
    layers_by_id, histories = _synthetic_layers_and_histories(LAYER_NAMES)
    boss_layer_id = "boss-under-test"
    layers_by_id[boss_layer_id] = {"boss": {"bossName": BOSS_CODE_TO_DISPLAY_NAME[boss_code], "difficulty": raw_difficulty}}
    boss_history = {"layerId": boss_layer_id}

    ascendant, missing_tier = _ascendant_for_boss(histories, layers_by_id, boss_history, RAFFLED_AT)

    expected_tier = ASCENDANT_TIER_BY_BOSS[(boss_code, raw_difficulty)]
    assert missing_tier is None, f"{boss_code}/{raw_difficulty} (expected tier {expected_tier!r}) did not resolve uniquely against the real layer vocabulary"
    assert ascendant is not None


def test_hard_will_clear_selects_hard_will_ascendant_not_chaos_guardian() -> None:
    # Regression fixed for LULU-1xx: the Eternal tier was split into
    # "Ascendant Tier 7" and "Ascendant Tier 9" per boss. A Hard
    # Will clear must resolve to the Hard Will variant, never the Chaos Guardian one.
    layers_by_id, histories = _synthetic_layers_and_histories(LAYER_NAMES)
    boss_layer_id = "boss-under-test"
    layers_by_id[boss_layer_id] = {"boss": {"bossName": "Will", "difficulty": "DIFFICULTY_HARD"}}
    boss_history = {"layerId": boss_layer_id}

    ascendant, missing_tier = _ascendant_for_boss(histories, layers_by_id, boss_history, RAFFLED_AT)

    assert missing_tier is None
    resolved_layer = layers_by_id[ascendant["layerId"]]
    assert resolved_layer["contents"]["layerName"] == "Ascendant Tier 7"


def test_unresolvable_ascendant_tier_raises_a_visible_warning_instead_of_a_silent_zero() -> None:
    request = CreateJobRequest.model_validate({
        "raffledAt": "2026-08-20T00:00:00Z",
        "characters": [{"memberId": "m1", "assetKey": "CHARfixture001"}],
    })
    histories = {
        "m1": [{
            "raffledAt": request.raffledAt,
            "layerId": 205044,
            "clearInformations": [{"clearedAt": "2026-08-20T14:00:00Z", "partyCount": 1}],
            "prizes": [{"itemId": 1, "winCount": {"value": "100"}}],
        }],
    }
    # No Ascendant-tier history at all: the target tier ("Ascendant Tier 7") can never
    # resolve, so this must surface as a warning rather than a silently-zeroed reward.
    layers = [{"layerId": 205044, "boss": {"bossName": "Will", "difficulty": "DIFFICULTY_HARD", "raffleLayerName": "Hard Will"}}]

    result = normalize_live_history(request, histories, layers, {})

    clear = result["clears"][0]
    assert clear["members"][0]["powerCrystalAmount"] == "0"
    assert clear["members"][0]["ascendantNeso"] == "0"
    assert {"code": "ascendant_not_found", "boss": "WILL", "bossDifficulty": "HARD", "expectedTier": "Ascendant Tier 7"} in result["warnings"]


def test_season_12_vocabulary_is_ascendant_tier_1_to_10() -> None:
    assert LAYER_NAMES == [f"Ascendant Tier {number}" for number in range(1, 11)]


def test_tier_table_covers_exactly_the_eight_season_12_targets() -> None:
    assert ASCENDANT_TIER_BY_BOSS == {
        ("LUCID", "DIFFICULTY_NORMAL"): "Ascendant Tier 3",
        ("WILL", "DIFFICULTY_EASY"): "Ascendant Tier 4",
        ("LUCID", "DIFFICULTY_HARD"): "Ascendant Tier 5",
        ("WILL", "DIFFICULTY_NORMAL"): "Ascendant Tier 6",
        ("WILL", "DIFFICULTY_HARD"): "Ascendant Tier 7",
        ("SLIME", "DIFFICULTY_CHAOS"): "Ascendant Tier 9",
        ("GLOOM", "DIFFICULTY_NORMAL"): "Ascendant Tier 8",
        ("GLOOM", "DIFFICULTY_CHAOS"): "Ascendant Tier 10",
    }


@pytest.mark.parametrize(("boss_code", "raw_difficulty"), [key for key in ASCENDANT_TIER_BY_BOSS if key != ("GLOOM", "DIFFICULTY_CHAOS")])
def test_member_with_only_ascendant_tier_10_never_links_to_any_target_clear(boss_code: str, raw_difficulty: str) -> None:
    # "Ascendant Tier 1" is a string prefix of "Ascendant Tier 10"; Tier 10 is Gloom Chaos only and
    # must never be linked to any other boss.
    layers_by_id, histories = _synthetic_layers_and_histories(["Ascendant Tier 10"])
    layers_by_id["boss-under-test"] = {"boss": {"bossName": BOSS_CODE_TO_DISPLAY_NAME[boss_code], "difficulty": raw_difficulty}}

    ascendant, missing_tier = _ascendant_for_boss(histories, layers_by_id, {"layerId": "boss-under-test"}, RAFFLED_AT)

    assert ascendant is None
    assert missing_tier == ASCENDANT_TIER_BY_BOSS[(boss_code, raw_difficulty)]


@pytest.mark.parametrize(("boss_code", "raw_difficulty"), list(ASCENDANT_TIER_BY_BOSS.keys()))
def test_old_season_layer_names_no_longer_resolve(boss_code: str, raw_difficulty: str) -> None:
    old_names = ["Mystic Ascendant", "Divine Ascendant", "Luminous Ascendant", "Glorious Ascendant", "Eternal Ascendant Hard Will", "Eternal Ascendant Chaos Guardian"]
    layers_by_id, histories = _synthetic_layers_and_histories(old_names)
    layers_by_id["boss-under-test"] = {"boss": {"bossName": BOSS_CODE_TO_DISPLAY_NAME[boss_code], "difficulty": raw_difficulty}}

    ascendant, missing_tier = _ascendant_for_boss(histories, layers_by_id, {"layerId": "boss-under-test"}, RAFFLED_AT)

    assert ascendant is None
    assert missing_tier is not None


# Pinned Season 12 table (S13-1). The web test (contract.test.js) pins the same eight entries.
PINNED_SEASON_12_TABLE = {
    ("LUCID", "DIFFICULTY_NORMAL"): "Ascendant Tier 3",
    ("WILL", "DIFFICULTY_EASY"): "Ascendant Tier 4",
    ("LUCID", "DIFFICULTY_HARD"): "Ascendant Tier 5",
    ("WILL", "DIFFICULTY_NORMAL"): "Ascendant Tier 6",
    ("WILL", "DIFFICULTY_HARD"): "Ascendant Tier 7",
    ("SLIME", "DIFFICULTY_CHAOS"): "Ascendant Tier 9",
    ("GLOOM", "DIFFICULTY_NORMAL"): "Ascendant Tier 8",
    ("GLOOM", "DIFFICULTY_CHAOS"): "Ascendant Tier 10",
}


# Pinned Season 13 table (S13-2), written as literals and never derived from the implementation.
# The web test (contract.test.js) pins the same ten entries.
PINNED_SEASON_13_TABLE = {
    ("LUCID", "DIFFICULTY_NORMAL"): "Ascendant Tier 1",
    ("WILL", "DIFFICULTY_EASY"): "Ascendant Tier 2",
    ("LUCID", "DIFFICULTY_HARD"): "Ascendant Tier 3",
    ("WILL", "DIFFICULTY_NORMAL"): "Ascendant Tier 4",
    ("WILL", "DIFFICULTY_HARD"): "Ascendant Tier 5",
    ("SLIME", "DIFFICULTY_CHAOS"): "Ascendant Tier 6",
    ("GLOOM", "DIFFICULTY_NORMAL"): "Ascendant Tier 7",
    ("VERUS", "DIFFICULTY_NORMAL"): "Ascendant Tier 8",
    ("GLOOM", "DIFFICULTY_CHAOS"): "Ascendant Tier 9",
    ("VERUS", "DIFFICULTY_HARD"): "Ascendant Tier 10",
}


@pytest.mark.parametrize("raffled_at", ["2026-11-19T00:00:00Z", "2026-12-10T00:00:00Z", "2026-12-16T23:59:59Z"])
def test_season_selector_returns_the_season_12_table_before_the_switch(raffled_at: str) -> None:
    from normalizer import ascendant_tier_table

    assert ascendant_tier_table(raffled_at) == PINNED_SEASON_12_TABLE
    assert len(ascendant_tier_table(raffled_at)) == 8


@pytest.mark.parametrize("raffled_at", ["2026-12-17T00:00:00Z", "2026-12-24T00:00:00Z", "2027-01-07T00:00:00Z"])
def test_season_selector_returns_the_season_13_table_from_the_switch(raffled_at: str) -> None:
    from normalizer import ascendant_tier_table

    assert ascendant_tier_table(raffled_at) == PINNED_SEASON_13_TABLE
    assert len(ascendant_tier_table(raffled_at)) == 10


def test_classification_version_is_7() -> None:
    from normalizer import CLASSIFICATION_VERSION

    assert CLASSIFICATION_VERSION == 7


def test_verus_hilla_is_a_target_boss_without_a_coin() -> None:
    from normalizer import TARGET_BOSSES, TARGET_COINS

    assert TARGET_BOSSES["Verus Hilla"] == "VERUS"
    assert "VERUS" not in TARGET_COINS


@pytest.mark.parametrize(("boss_code", "raw_difficulty"), list(PINNED_SEASON_13_TABLE.keys()))
def test_season_13_boss_resolves_its_exact_tier_layer(boss_code: str, raw_difficulty: str) -> None:
    expected_tier = PINNED_SEASON_13_TABLE[(boss_code, raw_difficulty)]
    layers_by_id, histories = _synthetic_layers_and_histories([f"Ascendant Tier {number}" for number in range(1, 11)])
    layers_by_id["boss-under-test"] = {"boss": {"bossName": BOSS_CODE_TO_DISPLAY_NAME[boss_code], "difficulty": raw_difficulty}}

    ascendant, missing_tier = _ascendant_for_boss(histories, layers_by_id, {"layerId": "boss-under-test"}, "2026-12-17T00:00:00Z")

    assert missing_tier is None
    assert layers_by_id[ascendant["layerId"]]["contents"]["layerName"] == expected_tier


def test_season_13_tier_1_never_resolves_via_tier_10() -> None:
    # "Ascendant Tier 1" (Lucid Normal) is a string prefix of "Ascendant Tier 10" (Verus Hard, a
    # configured tier in Season 13): a member with only Tier 10 must not be linked to Lucid Normal.
    layers_by_id, histories = _synthetic_layers_and_histories(["Ascendant Tier 10"])
    layers_by_id["boss-under-test"] = {"boss": {"bossName": "Lucid", "difficulty": "DIFFICULTY_NORMAL"}}

    ascendant, missing_tier = _ascendant_for_boss(histories, layers_by_id, {"layerId": "boss-under-test"}, "2026-12-17T00:00:00Z")

    assert ascendant is None
    assert missing_tier == "Ascendant Tier 1"


def test_season_12_rounds_never_resolve_verus_hilla() -> None:
    layers_by_id, histories = _synthetic_layers_and_histories(["Ascendant Tier 8"])
    layers_by_id["boss-under-test"] = {"boss": {"bossName": "Verus Hilla", "difficulty": "DIFFICULTY_NORMAL"}}

    ascendant, missing_tier = _ascendant_for_boss(histories, layers_by_id, {"layerId": "boss-under-test"}, "2026-12-10T00:00:00Z")

    assert (ascendant, missing_tier) == (None, None)


@pytest.mark.parametrize("raffled_at", [None, "", "2026-12-10", "2026-12-10T00:00:00", "2026-12-10T00:00:00+00:00", "not a date", 20261210])
def test_season_selector_requires_a_well_formed_raffled_at(raffled_at: object) -> None:
    # S13-2: a missing/malformed raffledAt must not silently select a season's table.
    from normalizer import ascendant_tier_table

    with pytest.raises(ValueError):
        ascendant_tier_table(raffled_at)  # type: ignore[arg-type]
