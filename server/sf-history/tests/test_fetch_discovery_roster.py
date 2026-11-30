from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "ops"))

import fetch_discovery_roster as fdr  # noqa: E402
import scan_discovery  # noqa: E402
from test_scan_discovery import FakeResponse, FakeSession, _group  # noqa: E402

KEY_A = ("RANGE_200_TO_209", "SET_A", "CAP")
KEY_B = ("RANGE_200_TO_209", "SET_A", "GLOVES")


def _session(items_b: list[dict[str, Any]] | None = None, *, fail_b: bool = False) -> FakeSession:
    items = {
        KEY_A: [{"itemId": "1", "itemName": "A1", "weekCount": 7, "extra": {"x": 1}}],
        KEY_B: items_b if items_b is not None else [{"itemId": "2", "itemName": "B1", "weekCount": 3}],
    }
    s = FakeSession(groups=[_group(*KEY_A), _group(*KEY_B)], items_by_group_key=items, steps_by_item_id={})
    if fail_b:
        orig = s.get

        def get(url: str, params: dict[str, Any], timeout: float) -> FakeResponse:
            if url == scan_discovery.ENHANCE_GROUP_ITEMS_URL and params["equipPartType"] == "GLOVES":
                return FakeResponse(500, None)
            return orig(url, params, timeout)

        s.get = get  # type: ignore[method-assign]
    return s


@pytest.fixture(autouse=True)
def _no_real_ssh(monkeypatch: pytest.MonkeyPatch) -> list[Any]:
    calls: list[Any] = []

    def boom(*a: Any, **k: Any) -> Any:
        calls.append(a)
        raise AssertionError("ssh must not run")

    monkeypatch.setattr(fdr, "deliver", boom)
    monkeypatch.setattr(fdr.fetcher_mod.time, "sleep", lambda s: None)
    monkeypatch.setattr(scan_discovery.time, "sleep", lambda s: None)
    monkeypatch.delenv("SF_ROSTER_SSH_KEY", raising=False)
    return calls


def test_incomplete_roster_is_not_written_or_sent(tmp_path: Path, _no_real_ssh: list[Any], monkeypatch: pytest.MonkeyPatch) -> None:
    out = tmp_path / "r.json"
    key = tmp_path / "k"
    key.write_text("x")
    monkeypatch.setenv("SF_ROSTER_SSH_KEY", str(key))
    rc = fdr.main(["--out", str(out)], session=_session(fail_b=True))
    assert rc != 0
    assert not out.exists()
    assert not list(tmp_path.glob("*.tmp"))
    assert _no_real_ssh == []


def test_failed_run_leaves_the_previous_roster_untouched(tmp_path: Path) -> None:
    out = tmp_path / "r.json"
    assert fdr.main(["--out", str(out), "--no-deliver"], session=_session()) == 0
    before = out.read_bytes()
    assert fdr.main(["--out", str(out), "--no-deliver"], session=_session(fail_b=True)) != 0
    assert out.read_bytes() == before


def test_roster_is_loadable_by_scan_discovery_and_keeps_raw_items(tmp_path: Path) -> None:
    out = tmp_path / "r.json"
    assert fdr.main(["--out", str(out), "--no-deliver"], session=_session()) == 0
    roster = scan_discovery.load_roster(out)
    assert roster["groupCount"] == 2 and roster["itemCount"] == 2
    assert roster["groups"][0]["members"][0] == {"itemId": "1", "itemName": "A1", "weekCount": 7, "extra": {"x": 1}}
    assert roster["groups"][0]["group"]["equipPartType"] == "CAP"


def test_diff_is_printed_before_replacing(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    out = tmp_path / "r.json"
    fdr.main(["--out", str(out), "--no-deliver"], session=_session())
    assert "初回" in capsys.readouterr().out
    new_items = [{"itemId": "2", "itemName": "B1"}, {"itemId": "3", "itemName": "NewHat"}]
    fdr.main(["--out", str(out), "--no-deliver"], session=_session(items_b=new_items))
    text = capsys.readouterr().out
    assert "装備追加: itemId=3 NewHat" in text
    assert "消滅" not in text


def test_no_key_saves_but_reports_not_delivered_and_exits_nonzero(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    out = tmp_path / "r.json"
    rc = fdr.main(["--out", str(out)], session=_session())
    assert rc == fdr.EXIT_NOT_DELIVERED
    assert out.is_file()
    assert "送信していません" in capsys.readouterr().out


def test_dry_run_fetches_nothing(tmp_path: Path) -> None:
    out = tmp_path / "r.json"
    s = _session()
    assert fdr.main(["--out", str(out), "--dry-run"], session=s) == 0
    assert not out.exists() and not s.get_calls and not s.post_calls


def test_delivery_uses_roster_key_and_nonzero_ssh_is_a_failure(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    key = tmp_path / "k"
    key.write_text("x")
    monkeypatch.setenv("SF_ROSTER_SSH_KEY", str(key))
    monkeypatch.setenv("SF_DELIVER_SSH_KEY", "/price/key")
    seen: list[tuple] = []

    class P:
        returncode = 255
        stdout = ""
        stderr = "denied"

    monkeypatch.setattr(fdr, "deliver", lambda path, k, t: (seen.append((path, k, t)), P())[1])
    rc = fdr.main(["--out", str(tmp_path / "r.json")], session=_session())
    assert rc == fdr.EXIT_DELIVER_FAILED
    assert seen[0][1] == str(key)
