from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import ingest_roster  # noqa: E402
import scan_discovery  # noqa: E402


def _roster(fetched_at: str = "2026-11-30T00:00:00Z") -> dict:
    g = {"group": {"equipLevelType": "L", "equipType": "T", "equipPartType": "P"}}
    return scan_discovery.build_roster([g], [[{"itemId": "1", "itemName": "x", "weekCount": 2}]], fetched_at=fetched_at)


def _run(argv, monkeypatch, data: bytes | None = None) -> int:
    if data is not None:
        import io

        class S:
            buffer = io.BytesIO(data)

        monkeypatch.setattr(sys, "stdin", S())
    return ingest_roster.main(argv)


def test_valid_roster_replaces_file_and_prints_one_json_line(tmp_path, monkeypatch, capsys):
    out = tmp_path / "r.json"
    out.write_text("old")
    rc = _run(["--out", str(out)], monkeypatch, json.dumps(_roster()).encode())
    assert rc == 0
    lines = capsys.readouterr().out.strip().splitlines()
    assert json.loads(lines[0]) == {"groupCount": 1, "itemCount": 1, "fetchedAt": "2026-11-30T00:00:00Z"}
    assert len(lines) == 1
    assert scan_discovery.load_roster(out)["groupCount"] == 1
    assert not list(tmp_path.glob("*.incoming"))


@pytest.mark.parametrize("data", [b"", b"  \n", b"{not json", b"[]", json.dumps({**_roster(), "groups": []}).encode(),
                                  json.dumps({**_roster(), "itemCount": 9}).encode()])
def test_bad_input_leaves_existing_roster_unchanged(tmp_path, monkeypatch, capsys, data):
    out = tmp_path / "r.json"
    out.write_text("KEEP")
    rc = _run(["--out", str(out)], monkeypatch, data)
    assert rc != 0
    assert out.read_text() == "KEEP"
    assert capsys.readouterr().out == ""
    assert not list(tmp_path.glob("*.incoming"))


def test_bad_input_creates_no_file_when_none_existed(tmp_path, monkeypatch):
    out = tmp_path / "r.json"
    assert _run(["--out", str(out)], monkeypatch, b"garbage") != 0
    assert not out.exists()


def test_file_option(tmp_path, monkeypatch):
    src = tmp_path / "in.json"
    src.write_text(json.dumps(_roster()))
    out = tmp_path / "r.json"
    assert _run(["--file", str(src), "--out", str(out)], monkeypatch) == 0
    assert out.is_file()
