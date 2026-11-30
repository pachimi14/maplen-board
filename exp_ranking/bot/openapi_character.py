"""Map one Open API ``characters/{assetKey}`` response onto a ``SnapshotRow``.

Pure functions only: no network, no DB, no clock. The caller owns the HTTP
call (see ``update_from_openapi.py``).

Strictness (IMPL_PLAN_ranking-openapi.md section 0.3.1):

* ``exp`` / ``level`` are strict. A missing, non-numeric or implausible value
  raises ``OpenApiCharacterError``; nothing is guessed or defaulted, because a
  wrong exp silently corrupts the ranking (over-statement is not tolerated).
* ``world`` / ``image`` / ``job`` are best-effort. A missing value becomes an
  empty string and is never a reason to reject the character.
* ``common.totalExp`` is deliberately ignored: it is a different quantity from
  our ``totalExpFrom240`` (which ``level_exp.py`` derives from level + exp).

Stored job columns: ``job_code`` holds the Open API ``jobName`` ("Shadower",
"Arch Mage F/P") and ``class_code`` holds ``className`` ("Thief"). Both flow
through ``job_names.format_job_name`` at export time exactly like the legacy
``JobCode_*`` strings did, so ``mvp_export.py`` needs no change.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from models import SnapshotRow

MIN_LEVEL = 225  # the ranking population is Lv225+


class OpenApiCharacterError(ValueError):
    """The response cannot be used for a strict field (exp / level / identity)."""


@dataclass(frozen=True)
class OpenApiCharacter:
    asset_key: str
    name: str
    level: int
    exp: int
    class_code: str  # Open API className
    job_code: str  # Open API jobName
    image_url: str
    world_id: str  # Open API world.name ("Ain", "Fang", ...); "" if absent


def _strict_int(value: Any, field: str) -> int:
    if isinstance(value, bool) or value is None:
        raise OpenApiCharacterError(f"{field} missing or not numeric: {value!r}")
    if isinstance(value, int):
        return value
    if isinstance(value, str):
        text = value.strip()
        # digits only: no float round-trip, so 13-digit exp never loses precision
        if text.isascii() and text.isdigit():
            return int(text)
    raise OpenApiCharacterError(f"{field} missing or not an integer: {value!r}")


def _best_effort_text(container: Any, *path: str) -> str:
    cur = container
    for part in path:
        if not isinstance(cur, dict):
            return ""
        cur = cur.get(part)
    if isinstance(cur, str):
        return cur.strip()
    return ""


def parse_character_response(
    payload: Any, *, expected_asset_key: str | None = None
) -> OpenApiCharacter:
    """Validate and flatten one response body (already ``json.loads``-ed)."""
    if not isinstance(payload, dict):
        raise OpenApiCharacterError("response is not a JSON object")
    data = payload.get("data")
    character = data.get("character") if isinstance(data, dict) else None
    if not isinstance(character, dict):
        raise OpenApiCharacterError("response has no data.character")

    asset_key = character.get("assetKey")
    if not isinstance(asset_key, str) or not asset_key.strip():
        raise OpenApiCharacterError("data.character.assetKey missing")
    asset_key = asset_key.strip()
    if expected_asset_key is not None and asset_key != expected_asset_key:
        raise OpenApiCharacterError(
            f"assetKey mismatch: requested {expected_asset_key!r}, got {asset_key!r}"
        )

    common = character.get("common")
    if not isinstance(common, dict):
        raise OpenApiCharacterError("data.character.common missing")

    level = _strict_int(common.get("level"), "common.level")
    exp = _strict_int(common.get("exp"), "common.exp")
    if level <= 0:
        raise OpenApiCharacterError(f"common.level out of range: {level}")
    if exp < 0:
        raise OpenApiCharacterError(f"common.exp negative: {exp}")

    name = common.get("name")
    if not isinstance(name, str) or not name.strip():
        raise OpenApiCharacterError("common.name missing")

    return OpenApiCharacter(
        asset_key=asset_key,
        name=name.strip(),
        level=level,
        exp=exp,
        class_code=_best_effort_text(common, "job", "className"),
        job_code=_best_effort_text(common, "job", "jobName"),
        image_url=_best_effort_text(character, "image", "imageUrl"),
        world_id=_best_effort_text(common, "world", "name"),
    )


def to_snapshot_row(
    character: OpenApiCharacter,
    *,
    snapshot_date: str,
    rank: int,
    rank_fluctuation: int,
) -> SnapshotRow:
    """``rank`` / ``rank_fluctuation`` are computed by the caller (not in the API)."""
    return SnapshotRow(
        snapshot_date=snapshot_date,
        rank=rank,
        rank_fluctuation=rank_fluctuation,
        character_name=character.name,
        class_code=character.class_code,
        job_code=character.job_code,
        level=character.level,
        exp=character.exp,
        image_url=character.image_url,
        character_asset_key=character.asset_key,
    )
